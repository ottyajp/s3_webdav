# s3_webdav

バックエンドとしてS3を使う、WebDAVサーバを起動するやつ

## つかいかた

```bash
$ AWS_S3_BUCKET_NAME='hoge-bucket' \
  AWS_ACCESS_KEY='AKIA...' \
  AWS_SECRET_ACCESS_KEY='......' \
  npm run watch
```

あとはlocalhost:1900にWebDAVで接続だ！
