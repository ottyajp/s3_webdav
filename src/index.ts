import { v2 as webdav } from 'webdav-server';
import { s3fs } from './s3fs';

setInterval(() => {
    const { rss,heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
    const rssMiB = Math.trunc(rss / 1024 / 1024);
    const heapUsedMiB = Math.trunc(heapUsed / 1024 / 1024);
    const heapTotalMiB = Math.trunc(heapTotal / 1024 / 1024);
    const externalMiB = Math.trunc(external / 1024 / 1024);
    const arrayBuffersMiB = Math.trunc(arrayBuffers / 1024 / 1024);
    console.debug(`RSS: ${rssMiB}MiB, HeapUsed: ${heapUsedMiB}MiB, HeapTotal: ${heapTotalMiB}MiB, External: ${externalMiB}MiB, ArrayBuffers: ${arrayBuffersMiB}MiB`);
}, 1000);

const server = new webdav.WebDAVServer({
    port: 1900,
    rootFileSystem: s3fs,
});

server.afterRequest((arg, next) => {
    console.log('>>', arg.request.method, arg.requested.uri, '>', arg.response.statusCode, arg.response.statusMessage);
    next();
});

server.start(() => console.log('READY'));
