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

function isPublicSupabaseKey(key: string) {
    if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) return true;
    const parts = key.split('.');
    if (parts.length !== 3) return false;
    try {
        return JSON.parse(Buffer.from(parts[1], 'base64url').toString()).role === 'anon';
    } catch {
        return false;
    }
}

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd());
    const mock = env.VITE_API_MODE === 'mock';
    if (env.VITE_SUPABASE_ANON_KEY && !isPublicSupabaseKey(env.VITE_SUPABASE_ANON_KEY)) {
        throw new Error('VITE_SUPABASE_ANON_KEY에는 anon 또는 publishable 공개 키를 사용해 주세요.');
    }
    return {
        plugins: [react(), tailwindcss(), ...(mock ? [mockPlyPlugin] : [])],
        server: {
            host: '127.0.0.1',
            port: 5173,
            strictPort: true,
            proxy: { '/api': 'http://127.0.0.1:8000' },
        },
        build: {
            rolldownOptions: {
                output: {
                    codeSplitting: {
                        groups: [
                            { name: 'supabase', test: /[\\/]@supabase[\\/]/ },
                            { name: 'radix', test: /[\\/](?:@radix-ui|radix-ui)[\\/]/ },
                        ],
                    },
                },
            },
        },
        preview: { host: '127.0.0.1' },
    };
});
