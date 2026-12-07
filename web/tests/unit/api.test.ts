import { afterEach, expect, it, vi } from 'vitest';

const { expireSession } = vi.hoisted(() => ({ expireSession: vi.fn() }));
vi.mock('../../src/auth', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../src/auth')>(),
    authorization: async () => ({ token: 'fixture-access-token', epoch: 5 }),
    expireSession,
}));

afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
});

it('uses the real API by default and preserves optional multipart fields', async () => {
    vi.stubEnv('VITE_API_MODE', '');
    const fetchRequest = vi.fn().mockResolvedValue(Response.json({ jobId: 'id', status: 'queued', position: 0 }, { status: 202 }));
    vi.stubGlobal('fetch', fetchRequest);
    const { api, isMock } = await import('../../src/api');
    expect(isMock).toBe(false);
    const image = new File(['fixture'], 'fixture.png');
    const signal = new AbortController().signal;
    expect(await api.generate({ image, mode: 'synthetic', quality: 'high', seed: 0 }, signal)).toEqual({
        jobId: 'id', status: 'queued', position: 0,
    });
    const [url, init] = fetchRequest.mock.calls[0];
    expect(url).toBe('/api/v1/generations');
    expect(init).toMatchObject({ method: 'POST', signal });
    expect(init.headers.get('Authorization')).toBe('Bearer fixture-access-token');
    expect(Object.fromEntries(init.body.entries())).toEqual({ image, mode: 'synthetic', quality: 'high', seed: '0' });
});

it('propagates contract errors and accepts bodyless delete responses', async () => {
    vi.stubEnv('VITE_API_MODE', '');
    const fetchRequest = vi.fn()
        .mockResolvedValueOnce(Response.json({ error: { code: 'JOB_NOT_CANCELABLE', message: 'private detail' } }, { status: 409 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchRequest);
    const { api } = await import('../../src/api');
    await expect(api.cancelJob('job')).rejects.toMatchObject({ code: 'JOB_NOT_CANCELABLE', message: expect.stringContaining('취소') });
    await expect(api.deleteAsset('asset')).resolves.toBeUndefined();
    expect(fetchRequest).toHaveBeenNthCalledWith(2, '/api/v1/assets/asset', expect.objectContaining({ method: 'DELETE' }));
});

it('handles protected 401s centrally and opens shared worlds without credentials', async () => {
    const fetchRequest = vi.fn()
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(Response.json({ world: {}, assets: {} }));
    vi.stubGlobal('fetch', fetchRequest);
    const { api } = await import('../../src/api');
    await expect(api.getWorld('id')).rejects.toMatchObject({ code: 'UNAUTHORIZED', message: '다시 로그인해 주세요' });
    expect(expireSession).toHaveBeenCalledExactlyOnceWith(5);
    expect(fetchRequest.mock.calls[0][1].headers.get('Authorization')).toBe('Bearer fixture-access-token');
    await expect(api.getSharedWorld('fixture/+')).resolves.toEqual({ world: {}, assets: {} });
    const [path, options] = fetchRequest.mock.calls[1];
    expect(path).toBe('/api/v1/shared/fixture%2F%2B');
    expect(options.headers.has('Authorization')).toBe(false);
    expect(options.cache).toBe('no-store');
});

it('uses the shared PLY path verbatim and surfaces revocation without refreshing', async () => {
    vi.stubEnv('VITE_API_MODE', '');
    const url = '/api/v1/shared/mock-token/assets/mock-id/ply';
    const shared = { world: {}, assets: { 'mock-id': { name: 'MOCK', urls: { ply: url, preview: '', thumbnail: '' } } } };
    const request = vi.fn()
        .mockResolvedValueOnce(Response.json(shared))
        .mockResolvedValueOnce(new Response('fixture PLY'))
        .mockResolvedValueOnce(Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404 }));
    vi.stubGlobal('fetch', request);
    const { api } = await import('../../src/api');
    const { createSharedPlyResolver } = await import('../../src/asset-files');
    const controller = new AbortController();
    const { assets } = await api.getSharedWorld('mock-token', controller.signal);
    const resolver = createSharedPlyResolver(assets, controller.signal);
    expect(await resolver.resolveAsset('mock-id')).toMatchObject({ url: expect.stringMatching(/^blob:/) });
    resolver.release('mock-id');
    await expect(resolver.resolveAsset('mock-id')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(resolver.resolveAsset('unknown')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(request).toHaveBeenCalledTimes(3);
    for (const call of [2, 3]) expect(request).toHaveBeenNthCalledWith(call, url, {
        signal: controller.signal, cache: 'no-store', credentials: 'omit',
    });
    expect(expireSession).not.toHaveBeenCalled();
});
