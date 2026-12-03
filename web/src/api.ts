import type { Api } from './contracts';
import { ApiError } from './errors';
import { mockApi } from './mock-api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
        response = await fetch('/api/v1' + path, init);
    } catch (error) {
        if (init?.signal?.aborted) throw error;
        throw new ApiError('NETWORK');
    }
    if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new ApiError(body?.error?.code ?? (response.status === 404 ? 'NOT_FOUND' : 'INTERNAL'));
    }
    return response.status === 204 ? undefined as T : response.json();
}

const generationPath = (id: string) => '/generations/' + encodeURIComponent(id);
const assetPath = (id: string) => '/assets/' + encodeURIComponent(id);

const realApi: Api = {
    generate(input, signal) {
        const body = new FormData();
        body.set('image', input.image);
        body.set('mode', input.mode);
        body.set('quality', input.quality);
        if (input.seed !== undefined) body.set('seed', String(input.seed));
        if (input.name) body.set('name', input.name);
        return request('/generations', { method: 'POST', body, signal });
    },
    getJob: (id, signal) => request(generationPath(id), { signal }),
    cancelJob: (id) => request(generationPath(id), { method: 'DELETE' }),
    getGpu: (signal) => request('/system/gpu', { signal }),
    listAssets: (signal) => request('/assets?limit=50', { signal }),
    getAsset: (id, signal) => request(assetPath(id), { signal }),
    renameAsset: (id, name) => request(assetPath(id), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    }),
    deleteAsset: (id) => request(assetPath(id), { method: 'DELETE' }),
};

export const isMock = import.meta.env.VITE_API_MODE === 'mock';
export const api = isMock ? mockApi : realApi;
