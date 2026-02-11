import { v2 as webdav } from 'webdav-server';
import { s3fs } from './s3fs';

const server = new webdav.WebDAVServer({
    port: 1900,
    rootFileSystem: s3fs,
});

server.afterRequest((arg, next) => {
    console.log('>>', arg.request.method, arg.requested.uri, '>', arg.response.statusCode, arg.response.statusMessage);
    next();
});

server.start(() => console.log('READY'));
