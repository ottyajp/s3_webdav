import { v2 as webdav } from 'webdav-server';
import { s3fs } from './s3fs';

const server = new webdav.WebDAVServer({
    port: 1900,
    rootFileSystem: s3fs,
});

server.afterRequest((arg, next) => {
    console.log('>>', arg.request.method, arg.requested.uri, '>', arg.response.statusCode, arg.response.statusMessage);
    // console.log(arg.responseBody);
    next();
});

server.rootFileSystem().addSubTree(server.createExternalContext(), {
    'folder1': {
        'file1.txt': webdav.ResourceType.File,
        'file2.txt': webdav.ResourceType.File,
        'folder2': {
            'file3.txt': webdav.ResourceType.File,
            'file4.txt': webdav.ResourceType.File,
        },
        'file0.txt': webdav.ResourceType.File,
    },
}, (err) => {
    if (err) {
        console.error(err);
    }
});

server.start(() => console.log('READY'));
