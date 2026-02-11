import { S3Client, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, DeleteObjectCommand, CopyObjectCommand } from '@aws-sdk/client-s3';
import type { Readable, Writable } from 'node:stream';
import { PassThrough } from 'stream';
import { v2 as webdav } from 'webdav-server';
import { LocalLockManager } from './lockManager';
import { LocalPropertyManager } from './propertyManager';

class MyS3FileSystem extends webdav.FileSystem {
    private client: S3Client;
    private bucketName: string;
    // パスごとのLockManagerとPropertyManagerのインスタンスをキャッシュ
    private lockManagerCache: Map<string, webdav.ILockManager> = new Map();
    private propertyManagerCache: Map<string, webdav.IPropertyManager> = new Map();

    constructor() {
        // FileSystemのコンストラクタにはFileSystemSerializerが必要だが、
        // S3用FileSystemではシリアライズ不要なので、ダミーシリアライザーを渡して無効化する
        super({
            uid: () => 's3-filesystem',
            serialize: (fs, callback) => callback(undefined, {}),
            unserialize: (data, callback) => callback(undefined, new MyS3FileSystem()),
        } as webdav.FileSystemSerializer);
        // シリアライズを無効化
        this.doNotSerialize();
        this.bucketName = process.env.AWS_S3_BUCKET_NAME || '';
        if (!this.bucketName) {
            throw new Error('AWS_S3_BUCKET_NAME environment variable is required');
        }
        this.client = new S3Client({
            region: 'ap-northeast-1',
            credentials: {
                accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
                secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
            },
        });
    }

    /**
     * WebDAVパスをS3キーに変換する
     * 例: "/folder/file.txt" -> "folder/file.txt"
     *     "/" -> ""
     */
    private pathToS3Key(path: webdav.Path): string {
        const pathStr = path.toString();
        // 先頭の "/" を削除
        return pathStr.startsWith('/') ? pathStr.slice(1) : pathStr;
    }

    /**
     * パスに対応するロックマネージャを返す
     */
    protected _lockManager(path: webdav.Path, ctx: webdav.LockManagerInfo, callback: webdav.ReturnCallback<webdav.ILockManager>): void {
        // パスを文字列に変換してキーとして使用
        const pathKey = path.toString();

        // キャッシュに存在する場合はそれを返す
        let lockManager = this.lockManagerCache.get(pathKey);
        if (!lockManager) {
            // 存在しない場合は新規作成してキャッシュに保存
            lockManager = new LocalLockManager();
            this.lockManagerCache.set(pathKey, lockManager);
        }

        callback(undefined, lockManager);
    }

    /**
     * パスに対応するプロパティマネージャを返す
     */
    protected _propertyManager(path: webdav.Path, ctx: webdav.PropertyManagerInfo, callback: webdav.ReturnCallback<webdav.IPropertyManager>): void {
        // パスを文字列に変換してキーとして使用
        const pathKey = path.toString();

        // キャッシュに存在する場合はそれを返す
        let propertyManager = this.propertyManagerCache.get(pathKey);
        if (!propertyManager) {
            // 存在しない場合は新規作成してキャッシュに保存
            propertyManager = new LocalPropertyManager();
            this.propertyManagerCache.set(pathKey, propertyManager);
        }

        callback(undefined, propertyManager);
    }

    /**
     * リクエストされたパスがどういうものなのか（ファイルなのか、ディレクトリなのか、無いのか）を確認して返す
     */
    protected _type(path: webdav.Path, ctx: webdav.TypeInfo, callback: webdav.ReturnCallback<webdav.ResourceType>): void {
        const s3Key = this.pathToS3Key(path);
        
        // ルートパスの場合はディレクトリとして扱う
        if (s3Key === '') {
            return callback(undefined, webdav.ResourceType.Directory);
        }

        // まずHeadObjectでオブジェクトが存在するか確認
        const headCommand = new HeadObjectCommand({
            Bucket: this.bucketName,
            Key: s3Key,
        });

        this.client.send(headCommand)
            .then(() => {
                // オブジェクトが存在する場合
                // キーが "/" で終わっている、またはサイズが0の場合はディレクトリとして扱う
                // （S3ではディレクトリマーカーとして0バイトオブジェクトを作成することがある）
                if (s3Key.endsWith('/') || s3Key === '') {
                    callback(undefined, webdav.ResourceType.Directory);
                } else {
                    callback(undefined, webdav.ResourceType.File);
                }
            })
            .catch((err: any) => {
                // オブジェクトが存在しない場合
                // 404エラーの場合は、そのプレフィックスで始まるオブジェクトがあるか確認
                if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
                    // ListObjectsV2でプレフィックスとして検索
                    // ディレクトリの場合は末尾に "/" を付けて検索
                    const prefix = s3Key.endsWith('/') ? s3Key : s3Key + '/';
                    const listCommand = new ListObjectsV2Command({
                        Bucket: this.bucketName,
                        Prefix: prefix,
                        MaxKeys: 1, // 1件でも見つかればディレクトリ
                    });

                    this.client.send(listCommand)
                        .then((response) => {
                            // プレフィックスで始まるオブジェクトが存在する場合はディレクトリ
                            if (response.Contents && response.Contents.length > 0) {
                                callback(undefined, webdav.ResourceType.Directory);
                            } else {
                                // 存在しない
                                callback(undefined, webdav.ResourceType.NoResource);
                            }
                        })
                        .catch((listErr) => {
                            // エラーが発生した場合は存在しないとして扱う
                            callback(undefined, webdav.ResourceType.NoResource);
                        });
                } else {
                    // その他のエラー
                    callback(err);
                }
            });
    }

    protected _openReadStream(path: webdav.Path, ctx: webdav.OpenReadStreamInfo, callback: webdav.ReturnCallback<Readable>): void {
        const s3Key = this.pathToS3Key(path);
        
        const getObjectCommand = new GetObjectCommand({
            Bucket: this.bucketName,
            Key: s3Key,
        });

        this.client.send(getObjectCommand)
            .then((response) => {
                if (response.Body) {
                    // BodyはReadableStreamなので、そのまま返す
                    callback(undefined, response.Body as Readable);
                } else {
                    callback(new Error('No body in S3 response'));
                }
            })
            .catch((err: any) => {
                if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
                    callback(webdav.Errors.ResourceNotFound);
                } else {
                    callback(err);
                }
            });
    }

    protected _openWriteStream(path: webdav.Path, ctx: webdav.OpenWriteStreamInfo, callback: webdav.ReturnCallback<Writable>): void {
        const s3Key = this.pathToS3Key(path);
        
        // PassThroughストリームを作成して、データをバッファリングしてからS3にアップロード
        const stream = new PassThrough();
        const chunks: Buffer[] = [];

        // ストリームからデータを読み取ってバッファに蓄積
        stream.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
        });

        // ストリームが終了したらS3にアップロード
        stream.on('end', () => {
            const buffer = Buffer.concat(chunks);
            const putCommand = new PutObjectCommand({
                Bucket: this.bucketName,
                Key: s3Key,
                Body: buffer,
            });

            this.client.send(putCommand)
                .then(() => {
                    // アップロード成功
                })
                .catch((err) => {
                    stream.emit('error', err);
                });
        });

        callback(undefined, stream);
    }

    protected _size(path: webdav.Path, ctx: webdav.SizeInfo, callback: webdav.ReturnCallback<number>): void {
        const s3Key = this.pathToS3Key(path);
        
        // ディレクトリの場合はサイズ0を返す
        if (s3Key === '' || s3Key.endsWith('/')) {
            return callback(undefined, 0);
        }

        const headCommand = new HeadObjectCommand({
            Bucket: this.bucketName,
            Key: s3Key,
        });

        this.client.send(headCommand)
            .then((response) => {
                const size = response.ContentLength ?? 0;
                callback(undefined, size);
            })
            .catch((err: any) => {
                if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
                    callback(webdav.Errors.ResourceNotFound);
                } else {
                    callback(err);
                }
            });
    }

    protected _create(path: webdav.Path, ctx: webdav.CreateInfo, callback: webdav.SimpleCallback): void {
        const s3Key = this.pathToS3Key(path);
        
        // ディレクトリ（コレクション）を作成する場合
        if (ctx.type.isDirectory) {
            // S3にはディレクトリの概念がないため、ディレクトリマーカーとして
            // 末尾に "/" を付けた0バイトオブジェクトを作成
            const dirKey = s3Key.endsWith('/') ? s3Key : s3Key + '/';
            
            const putCommand = new PutObjectCommand({
                Bucket: this.bucketName,
                Key: dirKey,
                Body: Buffer.alloc(0), // 0バイトのボディ
            });

            this.client.send(putCommand)
                .then(() => {
                    callback(undefined);
                })
                .catch((err) => {
                    callback(err);
                });
        } else {
            // ファイルの場合は、実際の書き込みは_openWriteStreamで行われるため
            // ここでは何もしない（またはエラーを返す）
            // ファイルの作成は通常_openWriteStream経由で行われる
            callback(undefined);
        }
    }

    protected _delete(path: webdav.Path, ctx: webdav.DeleteInfo, callback: webdav.SimpleCallback): void {
        const s3Key = this.pathToS3Key(path);
        
        // まずリソースのタイプを確認
        this.type(ctx.context, path, (err, resourceType) => {
            if (err) {
                return callback(err);
            }

            if (resourceType === webdav.ResourceType.NoResource) {
                return callback(webdav.Errors.ResourceNotFound);
            }

            if (resourceType === webdav.ResourceType.Directory) {
                // ディレクトリの削除: プレフィックスで始まるすべてのオブジェクトを削除
                this.deleteDirectory(s3Key, callback);
            } else {
                // ファイルの削除: 単一オブジェクトを削除
                const deleteCommand = new DeleteObjectCommand({
                    Bucket: this.bucketName,
                    Key: s3Key,
                });

                this.client.send(deleteCommand)
                    .then(() => {
                        callback(undefined);
                    })
                    .catch((err) => {
                        callback(err);
                    });
            }
        });
    }

    /**
     * ディレクトリ配下のすべてのオブジェクトを削除する
     */
    private deleteDirectory(prefix: string, callback: webdav.SimpleCallback): void {
        const dirPrefix = prefix.endsWith('/') ? prefix : prefix + '/';
        const objectsToDelete: string[] = [];

        // まずディレクトリマーカーを削除対象に追加
        objectsToDelete.push(dirPrefix);

        // ListObjectsV2でプレフィックス配下のすべてのオブジェクトを取得
        const listCommand = new ListObjectsV2Command({
            Bucket: this.bucketName,
            Prefix: dirPrefix,
        });

        const listAllObjects = async (): Promise<void> => {
            let continuationToken: string | undefined;
            
            do {
                const command = continuationToken
                    ? new ListObjectsV2Command({
                          Bucket: this.bucketName,
                          Prefix: dirPrefix,
                          ContinuationToken: continuationToken,
                      })
                    : listCommand;

                const response = await this.client.send(command);
                
                if (response.Contents) {
                    for (const obj of response.Contents) {
                        if (obj.Key) {
                            objectsToDelete.push(obj.Key);
                        }
                    }
                }

                continuationToken = response.NextContinuationToken;
            } while (continuationToken);

            // すべてのオブジェクトを削除
            // S3のDeleteObjectsは最大1000件までなので、バッチ処理
            for (let i = 0; i < objectsToDelete.length; i += 1000) {
                const batch = objectsToDelete.slice(i, i + 1000);
                // DeleteObjectsコマンドを使う方が効率的だが、ここでは個別削除で実装
                // より効率的にするにはDeleteObjectsCommandを使用可能
                for (const key of batch) {
                    await this.client.send(new DeleteObjectCommand({
                        Bucket: this.bucketName,
                        Key: key,
                    }));
                }
            }
        };

        listAllObjects()
            .then(() => {
                callback(undefined);
            })
            .catch((err) => {
                callback(err);
            });
    }

    protected _move(pathFrom: webdav.Path, pathTo: webdav.Path, ctx: webdav.MoveInfo, callback: webdav.ReturnCallback<boolean>): void {
        const fromKey = this.pathToS3Key(pathFrom);
        const toKey = this.pathToS3Key(pathTo);

        // まずリソースのタイプを確認
        this.type(ctx.context, pathFrom, (err, resourceType) => {
            if (err) {
                return callback(err);
            }

            if (resourceType === webdav.ResourceType.NoResource) {
                return callback(webdav.Errors.ResourceNotFound);
            }

            // 移動先が既に存在するか確認
            this.type(ctx.context, pathTo, (err2, toType) => {
                if (err2 && err2 !== webdav.Errors.ResourceNotFound) {
                    return callback(err2);
                }

                const overwrite = toType !== webdav.ResourceType.NoResource;
                
                if (overwrite && !ctx.overwrite) {
                    return callback(webdav.Errors.ResourceAlreadyExists);
                }

                if (resourceType === webdav.ResourceType.Directory) {
                    // ディレクトリの移動: プレフィックスで始まるすべてのオブジェクトをコピーして削除
                    this.moveDirectory(fromKey, toKey, overwrite, callback);
                } else {
                    // ファイルの移動: CopyObject → DeleteObject
                    this.moveFile(fromKey, toKey, overwrite, callback);
                }
            });
        });
    }

    /**
     * ファイルを移動する
     */
    private moveFile(fromKey: string, toKey: string, overwrite: boolean, callback: webdav.ReturnCallback<boolean>): void {
        const copySource = `${this.bucketName}/${fromKey}`;
        
        const copyCommand = new CopyObjectCommand({
            Bucket: this.bucketName,
            CopySource: copySource,
            Key: toKey,
        });

        this.client.send(copyCommand)
            .then(() => {
                // コピー成功後、元のオブジェクトを削除
                const deleteCommand = new DeleteObjectCommand({
                    Bucket: this.bucketName,
                    Key: fromKey,
                });

                return this.client.send(deleteCommand);
            })
            .then(() => {
                callback(undefined, overwrite);
            })
            .catch((err) => {
                callback(err);
            });
    }

    /**
     * ディレクトリを移動する
     */
    private moveDirectory(fromPrefix: string, toPrefix: string, overwrite: boolean, callback: webdav.ReturnCallback<boolean>): void {
        const fromDirPrefix = fromPrefix.endsWith('/') ? fromPrefix : fromPrefix + '/';
        const toDirPrefix = toPrefix.endsWith('/') ? toPrefix : toPrefix + '/';

        // まずコピーを実行
        this.copyDirectory(fromDirPrefix, toDirPrefix, overwrite, (err) => {
            if (err) {
                return callback(err);
            }

            // コピー成功後、元のディレクトリを削除
            this.deleteDirectory(fromDirPrefix, (err2) => {
                if (err2) {
                    return callback(err2);
                }
                callback(undefined, overwrite);
            });
        });
    }

    /**
     * ディレクトリをコピーする（moveDirectoryから使用）
     */
    private copyDirectory(fromPrefix: string, toPrefix: string, overwrite: boolean, callback: webdav.SimpleCallback): void {
        const listCommand = new ListObjectsV2Command({
            Bucket: this.bucketName,
            Prefix: fromPrefix,
        });

        const copyAllObjects = async (): Promise<void> => {
            let continuationToken: string | undefined;
            
            do {
                const command = continuationToken
                    ? new ListObjectsV2Command({
                          Bucket: this.bucketName,
                          Prefix: fromPrefix,
                          ContinuationToken: continuationToken,
                      })
                    : listCommand;

                const response = await this.client.send(command);
                
                if (response.Contents) {
                    for (const obj of response.Contents) {
                        if (obj.Key) {
                            const relativeKey = obj.Key.slice(fromPrefix.length);
                            const newKey = toPrefix + relativeKey;
                            
                            const copyCommand = new CopyObjectCommand({
                                Bucket: this.bucketName,
                                CopySource: `${this.bucketName}/${obj.Key}`,
                                Key: newKey,
                            });

                            await this.client.send(copyCommand);
                        }
                    }
                }

                continuationToken = response.NextContinuationToken;
            } while (continuationToken);
        };

        copyAllObjects()
            .then(() => {
                callback(undefined);
            })
            .catch((err) => {
                callback(err);
            });
    }

    protected _copy(pathFrom: webdav.Path, pathTo: webdav.Path, ctx: webdav.CopyInfo, callback: webdav.ReturnCallback<boolean>): void {
        const fromKey = this.pathToS3Key(pathFrom);
        const toKey = this.pathToS3Key(pathTo);

        // まずリソースのタイプを確認
        this.type(ctx.context, pathFrom, (err, resourceType) => {
            if (err) {
                return callback(err);
            }

            if (resourceType === webdav.ResourceType.NoResource) {
                return callback(webdav.Errors.ResourceNotFound);
            }

            // コピー先が既に存在するか確認
            this.type(ctx.context, pathTo, (err2, toType) => {
                if (err2 && err2 !== webdav.Errors.ResourceNotFound) {
                    return callback(err2);
                }

                const overwrite = toType !== webdav.ResourceType.NoResource;
                
                if (overwrite && !ctx.overwrite) {
                    return callback(webdav.Errors.ResourceAlreadyExists);
                }

                if (resourceType === webdav.ResourceType.Directory) {
                    // ディレクトリのコピー: プレフィックスで始まるすべてのオブジェクトをコピー
                    const fromPrefix = fromKey.endsWith('/') ? fromKey : fromKey + '/';
                    const toPrefix = toKey.endsWith('/') ? toKey : toKey + '/';
                    this.copyDirectory(fromPrefix, toPrefix, overwrite, (err3) => {
                        if (err3) {
                            return callback(err3);
                        }
                        callback(undefined, overwrite);
                    });
                } else {
                    // ファイルのコピー: CopyObject
                    const copySource = `${this.bucketName}/${fromKey}`;
                    
                    const copyCommand = new CopyObjectCommand({
                        Bucket: this.bucketName,
                        CopySource: copySource,
                        Key: toKey,
                    });

                    this.client.send(copyCommand)
                        .then(() => {
                            callback(undefined, overwrite);
                        })
                        .catch((err) => {
                            callback(err);
                        });
                }
            });
        });
    }

    protected _readDir(path: webdav.Path, ctx: webdav.ReadDirInfo, callback: webdav.ReturnCallback<string[] | webdav.Path[]>): void {
        const s3Key = this.pathToS3Key(path);
        const prefix = s3Key === '' ? '' : (s3Key.endsWith('/') ? s3Key : s3Key + '/');
        
        const children = new Set<string>();
        const seenDirs = new Set<string>();

        const listCommand = new ListObjectsV2Command({
            Bucket: this.bucketName,
            Prefix: prefix,
            Delimiter: '/', // ディレクトリ区切り文字を使用して効率的に列挙
        });

        const listAll = async (): Promise<void> => {
            let continuationToken: string | undefined;
            
            do {
                const command = continuationToken
                    ? new ListObjectsV2Command({
                          Bucket: this.bucketName,
                          Prefix: prefix,
                          Delimiter: '/',
                          ContinuationToken: continuationToken,
                      })
                    : listCommand;

                const response = await this.client.send(command);
                
                // CommonPrefixes: ディレクトリ（プレフィックス）
                if (response.CommonPrefixes) {
                    for (const commonPrefix of response.CommonPrefixes) {
                        if (commonPrefix.Prefix) {
                            // プレフィックスから親ディレクトリ部分を除去して名前を取得
                            const relativePath = commonPrefix.Prefix.slice(prefix.length);
                            const dirName = relativePath.slice(0, -1); // 末尾の "/" を除去
                            if (dirName && !seenDirs.has(dirName)) {
                                children.add(dirName);
                                seenDirs.add(dirName);
                            }
                        }
                    }
                }

                // Contents: ファイル
                if (response.Contents) {
                    for (const obj of response.Contents) {
                        if (obj.Key) {
                            // ディレクトリマーカー（0バイトで "/" で終わる）は除外
                            if (obj.Key === prefix || obj.Key.endsWith('/')) {
                                continue;
                            }
                            
                            const relativePath = obj.Key.slice(prefix.length);
                            // ファイル名を取得（サブディレクトリ内のファイルは除外）
                            if (relativePath && !relativePath.includes('/')) {
                                children.add(relativePath);
                            }
                        }
                    }
                }

                continuationToken = response.NextContinuationToken;
            } while (continuationToken);
        };

        listAll()
            .then(() => {
                callback(undefined, Array.from(children));
            })
            .catch((err) => {
                callback(err);
            });
    }

    protected _fastExistCheck(ctx: webdav.RequestContext, path: webdav.Path, callback: (exists: boolean) => void): void {
        const s3Key = this.pathToS3Key(path);
        
        // ルートパスは常に存在する
        if (s3Key === '') {
            return callback(true);
        }

        const headCommand = new HeadObjectCommand({
            Bucket: this.bucketName,
            Key: s3Key,
        });

        this.client.send(headCommand)
            .then(() => {
                // オブジェクトが存在する
                callback(true);
            })
            .catch((err: any) => {
                // 404エラーの場合は存在しない
                if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
                    // ディレクトリの可能性もあるので、プレフィックス検索を試す
                    const prefix = s3Key.endsWith('/') ? s3Key : s3Key + '/';
                    const listCommand = new ListObjectsV2Command({
                        Bucket: this.bucketName,
                        Prefix: prefix,
                        MaxKeys: 1,
                    });

                    this.client.send(listCommand)
                        .then((response) => {
                            // プレフィックスで始まるオブジェクトがあれば存在する
                            callback(!!(response.Contents && response.Contents.length > 0));
                        })
                        .catch(() => {
                            // エラーが発生した場合は存在しないと判断
                            callback(false);
                        });
                } else {
                    // その他のエラーは存在しないと判断（高速チェックなので）
                    callback(false);
                }
            });
    }
}

export const s3fs = new MyS3FileSystem();
