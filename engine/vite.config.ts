import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { defineConfig } from 'vite';
import { dataRoot, integrationManifest, phase5Data } from './scripts/paths.mjs';
import type { IntegrationAsset } from './sandbox/int-asset.js';

function inside(root: string, path: string): boolean {
    const subpath = relative(root, path);
    return subpath !== '' && subpath !== '..' && !/^\.\.[\\/]/.test(subpath) && !isAbsolute(subpath);
}

export default defineConfig({
    server: { host: '127.0.0.1' },
    plugins: [{
        name: 'pocketverse-local-ply',
        configureServer(server) {
            const review = process.env.POCKETVERSE_ENGINE_BENCHMARK?.startsWith('phase5-');
            const reviewDir = resolve(phase5Data, 'sog');
            const isAsset = (path: string, sogDir = reviewDir) => extname(path).toLowerCase() === '.ply' ||
                (review && inside(sogDir, path) && /^[a-f\d-]{36}\.sog$/.test(path.split(/[\\/]/).at(-1)!));
            if (review) {
                server.middlewares.use('/sog-review', async (request, response) => {
                    if (request.method !== 'GET' || request.url !== '/conversion.json') {
                        response.writeHead(404).end();
                        return;
                    }
                    try {
                        const file = await readFile(resolve(reviewDir, 'conversion.json'));
                        response.writeHead(200, { 'Content-Length': file.length, 'Cache-Control': 'no-store',
                            'Content-Type': 'application/json' });
                        response.end(file);
                    } catch {
                        response.writeHead(404).end();
                    }
                });
            }
            server.middlewares.use('/int-manifest', async (request, response) => {
                if (request.method !== 'GET') {
                    response.writeHead(405).end();
                    return;
                }
                try {
                    const root = await realpath(dataRoot);
                    const manifest = JSON.parse(await readFile(integrationManifest, 'utf8')) as {
                        plyPath: string; metaPath: string; sha256: string; gaussianCount: number;
                    }[];
                    const assets = await Promise.all(manifest.map(async ({ plyPath, metaPath, sha256, gaussianCount }) => {
                        const [ply, meta] = await Promise.all([realpath(plyPath), realpath(metaPath)]);
                        if (!inside(root, ply) || !inside(root, meta) || extname(ply).toLowerCase() !== '.ply') {
                            throw new Error('Integration assets must be within the data directory');
                        }
                        const { assetId, name, normalization, bounds, ply: metadata } =
                            JSON.parse(await readFile(meta, 'utf8')) as IntegrationAsset & {
                                ply: { sha256: string; gaussianCount: number };
                            };
                        if (!normalization || sha256 !== metadata.sha256 || gaussianCount !== metadata.gaussianCount) {
                            throw new Error('Integration manifest and asset metadata disagree');
                        }
                        const url = '/data/' + relative(root, ply).split(/[\\/]/).map(encodeURIComponent).join('/');
                        return { assetId, name, url, normalization, bounds, sha256, gaussianCount } satisfies IntegrationAsset;
                    }));
                    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                    response.end(JSON.stringify(assets));
                } catch {
                    response.writeHead(500).end('Could not read the P1-INT manifest and metadata');
                }
            });
            server.middlewares.use('/data', async (request, response) => {
                try {
                    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
                    const path = resolve(dataRoot, '.' + decodeURIComponent(pathname));
                    if (!['GET', 'HEAD'].includes(request.method ?? '') ||
                        !isAsset(path) || !inside(dataRoot, path)) {
                        response.writeHead(404).end();
                        return;
                    }
                    const [realRoot, realFile] = await Promise.all([realpath(dataRoot), realpath(path)]);
                    const file = await stat(realFile);
                    const realReviewDir = resolve(realRoot, 'phase5/engine/sog');
                    if (!file.isFile() || !inside(realRoot, realFile) || !isAsset(realFile, realReviewDir)) {
                        response.writeHead(404).end();
                        return;
                    }
                    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.size,
                        ...(review && { 'Cache-Control': 'no-store' }) });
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
