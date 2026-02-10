import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import type { Readable, Writable } from 'node:stream';
import { v2 as webdav } from 'webdav-server';

class MyS3FileSystem extends webdav.FileSystem {
    private client: S3Client;

    constructor() {
        super();
        this.client = new S3Client({
            region: 'ap-northeast-1',
            credentials: {
                accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
                secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
            },
        });
    }

    /**
     * パスに対応するロックマネージャを返す
     */
    protected _lockManager(path: webdav.Path, ctx: webdav.LockManagerInfo, callback: webdav.ReturnCallback<webdav.ILockManager>): void {
        
    }

    /**
     * パスに対応するプロパティマネージャを返す
     */
    protected _propertyManager(path: webdav.Path, ctx: webdav.PropertyManagerInfo, callback: webdav.ReturnCallback<webdav.IPropertyManager>): void {
        
    }

    /**
     * リクエストされたパスがどういうものなのか（ファイルなのか、ディレクトリなのか、無いのか）を確認して返す
     */
    protected _type(path: webdav.Path, ctx: webdav.TypeInfo, callback: webdav.ReturnCallback<webdav.ResourceType>): void {
        
    }

    protected _openReadStream(path: webdav.Path, ctx: webdav.OpenReadStreamInfo, callback: webdav.ReturnCallback<Readable>): void {
        // GetObjectでcreateReadStream()を返す
    }

    protected _openWriteStream(path: webdav.Path, ctx: webdav.OpenWriteStreamInfo, callback: webdav.ReturnCallback<Writable>): void {
        // PutObject/マルチパートアプロード用のWritableストリームを返す
    }

    protected _size(path: webdav.Path, ctx: webdav.SizeInfo, callback: webdav.ReturnCallback<number>): void {
        // HeadObject / ListObjectsV2などでContentLengthを返す
    }

    protected _create(path: webdav.Path, ctx: webdav.CreateInfo, callback: webdav.SimpleCallback): void {
        // コレクション（ディレクトリ）を作る場合は（S3にはディレクトリの概念が無いので）ダミーの0バイトオブジェクトを作る
    }

    protected _delete(path: webdav.Path, ctx: webdav.DeleteInfo, callback: webdav.SimpleCallback): void {
        // シンプルにDeleteObject（ディレクトリの削除なら、ListObjectsV2でprefixを列挙し、一括削除orループ削除する）
    }

    protected _move(pathFrom: webdav.Path, pathTo: webdav.Path, ctx: webdav.MoveInfo, callback: webdav.ReturnCallback<boolean>): void {
        // S3にはrenameがないので、CopyObject→DeleteObject
    }

    protected _copy(pathFrom: webdav.Path, pathTo: webdav.Path, ctx: webdav.CopyInfo, callback: webdav.ReturnCallback<boolean>): void {
        // CopyObject
    }

    protected _readDir(path: webdav.Path, ctx: webdav.ReadDirInfo, callback: webdav.ReturnCallback<string[] | webdav.Path[]>): void {
        // ListObjectsV2で指定prefix配下を列挙
    }

    protected _fastExistCheck(ctx: webdav.RequestContext, path: webdav.Path, callback: (exists: boolean) => void): void {
        // HeadObjectで存在チェック
    }
}

export const s3fs = new MyS3FileSystem();
