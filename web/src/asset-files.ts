import type { Normalization } from '@pocketverse/engine';
import { ApiError } from './errors';
import { api } from './api';
import type { AssetFiles, SharedWorld } from './contracts';

const refreshMarginMs = 30_000;

export function needsFreshUrl(expiresAt: string | undefined, now = Date.now()) {
    const expiry = expiresAt ? Date.parse(expiresAt) : NaN;
    return !Number.isFinite(expiry) || expiry - now <= refreshMarginMs;
}

export async function loadOwnedPly(id: string, signal: AbortSignal) {
    const { asset, urls, urlsExpireAt } = await api.getAsset(id, signal);
    return { urls, urlsExpireAt, normalization: asset.normalization };
}

type PlyFile = AssetFiles & { normalization?: Normalization };

export async function fetchSignedPly(initial: PlyFile, refresh: () => Promise<PlyFile>, signal: AbortSignal) {
    const read = (file: PlyFile) => fetch(file.urls.ply, { signal });
    let file = needsFreshUrl(initial.urlsExpireAt) ? await refresh() : initial;
    let response = await read(file);
    // Storage may report an expired signature as a bad request or an authorization error.
    if ([400, 401, 403].includes(response.status)) {
        await response.body?.cancel();
        file = await refresh();
        response = await read(file);
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error('PLY 파일을 읽지 못했어요.');
    }
    return { blob: await response.blob(), normalization: file.normalization };
}

export function createPlyResolver(signal: AbortSignal, load: (id: string) => Promise<PlyFile>,
    refresh: (id: string) => Promise<PlyFile> = load) {
    return blobResolver(signal, async (id) => fetchSignedPly(await load(id), () => refresh(id), signal));
}

export function createSharedPlyResolver(assets: SharedWorld['assets'], signal: AbortSignal) {
    return blobResolver(signal, async (id) => {
        if (!Object.hasOwn(assets, id)) throw new ApiError('NOT_FOUND');
        const { urls, normalization } = assets[id];
        return { blob: await api.getSharedFile(urls.ply, signal), normalization };
    });
}

function blobResolver(signal: AbortSignal, read: (id: string) => Promise<{ blob: Blob; normalization?: Normalization }>) {
    const urls = new Map<string, string>();
    function release(id: string) {
        const url = urls.get(id);
        if (url) URL.revokeObjectURL(url);
        urls.delete(id);
    }
    signal.addEventListener('abort', () => { for (const id of urls.keys()) release(id); }, { once: true });
    return {
        async resolveAsset(id: string) {
            const { blob, normalization } = await read(id);
            signal.throwIfAborted();
            const url = URL.createObjectURL(blob);
            urls.set(id, url);
            return { url, normalization };
        },
        release,
        releaseAll() { for (const id of urls.keys()) release(id); },
    };
}
