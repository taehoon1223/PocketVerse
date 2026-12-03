import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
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
    expect(fetchRequest).toHaveBeenNthCalledWith(2, '/api/v1/assets/asset', { method: 'DELETE' });
});
