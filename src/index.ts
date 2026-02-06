import { v2 as webdav } from 'webdav-server';

const server = new webdav.WebDAVServer({
    port: 1900,
});

server.beforeRequest((ctx, next) => {
    if (ctx.request.method !== 'GET') {
        next();
        return;
    }

    ctx.getResource((err, resource) => {
        if (err) {
            console.error(err);
            next();
            return;
        }

        resource?.type((typeErr, resourceType) => {
            if (typeErr || !resourceType?.isDirectory) {
                // ディレクトリでなければスキップ
                next();
                return;
            }

            const propfindMethod = ctx.server.methods['propfind'];
            if (propfindMethod && propfindMethod.unchunked) {
                propfindMethod.unchunked(ctx, Buffer.alloc(0), ctx.exit);
            } else {
                next();
            }
        })
    })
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
