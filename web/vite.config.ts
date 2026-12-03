import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import { fixtureCounts, makeFixture } from '../engine/scripts/make-fixtures.mjs';

const fixtures = new Map<number, Buffer>();
const serveMockPly: Connect.NextHandleFunction = (request, response, next) => {
    const pathname = (request.url ?? '').split('?')[0];
    const match = /^\/mock-fixtures\/idol-fixture-(\d+)\.ply$/.exec(pathname);
    if (!match) return next();
    const count = Number(match[1]);
    if (!fixtureCounts.includes(count) || !['GET', 'HEAD'].includes(request.method ?? '')) {
        response.writeHead(404).end();
        return;
    }
    let ply = fixtures.get(count);
    if (!ply) {
        ply = makeFixture(count).ply;
        fixtures.set(count, ply);
    }
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': ply.length });
    response.end(request.method === 'HEAD' ? undefined : ply);
};

const mockPlyPlugin: Plugin = {
    name: 'pocketverse-mock-ply',
    configureServer(server) { server.middlewares.use(serveMockPly); },
    configurePreviewServer(server) { server.middlewares.use(serveMockPly); },
};

export default defineConfig(({ mode }) => {
    const mock = (process.env.VITE_API_MODE ?? loadEnv(mode, process.cwd()).VITE_API_MODE) === 'mock';
    return {
        plugins: [react(), tailwindcss(), ...(mock ? [mockPlyPlugin] : [])],
        server: {
            host: '127.0.0.1',
            port: 5173,
            strictPort: true,
            proxy: { '/api': 'http://127.0.0.1:8000' },
        },
        preview: { host: '127.0.0.1' },
    };
});
