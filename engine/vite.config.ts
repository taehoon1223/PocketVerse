import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { defineConfig } from 'vite';
import { dataRoot } from './scripts/paths.mjs';

function inside(root: string, path: string): boolean {
    const subpath = relative(root, path);
    return subpath !== '' && subpath !== '..' && !/^\.\.[\\/]/.test(subpath) && !isAbsolute(subpath);
}

export default defineConfig({
    server: { host: '127.0.0.1' },
    plugins: [{
        name: 'pocketverse-local-ply',
        configureServer(server) {
            server.middlewares.use('/data', async (request, response) => {
                try {
                    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
                    const path = resolve(dataRoot, '.' + decodeURIComponent(pathname));
                    if (!['GET', 'HEAD'].includes(request.method ?? '') ||
                        extname(path).toLowerCase() !== '.ply' || !inside(dataRoot, path)) {
                        response.writeHead(404).end();
                        return;
                    }
                    const [realRoot, realFile] = await Promise.all([realpath(dataRoot), realpath(path)]);
                    const file = await stat(realFile);
                    if (!file.isFile() || !inside(realRoot, realFile) || extname(realFile).toLowerCase() !== '.ply') {
                        response.writeHead(404).end();
                        return;
                    }
                    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.size });
                    if (request.method === 'HEAD') {
                        response.end();
                    } else {
                        const stream = createReadStream(realFile);
                        stream.on('error', () => response.destroy());
                        response.on('close', () => stream.destroy());
                        stream.pipe(response);
                    }
                } catch {
                    response.writeHead(404).end();
                }
            });
        },
    }],
});
