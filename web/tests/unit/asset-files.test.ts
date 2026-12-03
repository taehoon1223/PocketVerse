import { afterEach, expect, it, vi } from 'vitest';
import { fetchSignedPly, needsFreshUrl } from '../../src/asset-files';

afterEach(() => vi.unstubAllGlobals());

it('refreshes unknown, expired and near-expiry URLs at the 30-second margin', () => {
    const now = Date.parse('2026-12-03T00:00:00Z');
    expect(needsFreshUrl(undefined, now)).toBe(true);
    expect(needsFreshUrl('invalid', now)).toBe(true);
    expect(needsFreshUrl('2026-12-02T23:59:59Z', now)).toBe(true);
    expect(needsFreshUrl('2026-12-03T00:00:30Z', now)).toBe(true);
    expect(needsFreshUrl('2026-12-03T00:00:31Z', now)).toBe(false);
});

const file = (ply: string, remaining = 600_000) => ({
    urls: { ply, preview: '', thumbnail: '' }, urlsExpireAt: new Date(Date.now() + remaining).toISOString(),
});

it('refreshes before fetching a near-expiry PLY', async () => {
    const fetchRequest = vi.fn().mockResolvedValue(new Response('fixture'));
    vi.stubGlobal('fetch', fetchRequest);
    const refresh = vi.fn().mockResolvedValue(file('/fixture/fresh.ply'));
    const signal = new AbortController().signal;
    const { blob } = await fetchSignedPly(file('/fixture/old.ply', 10_000), refresh, signal);
    expect(await blob.text()).toBe('fixture');
    expect(fetchRequest).toHaveBeenCalledExactlyOnceWith('/fixture/fresh.ply', { signal });
    expect(refresh).toHaveBeenCalledTimes(1);
});

it('refreshes a rejected signature once and surfaces a second failure', async () => {
    const fetchRequest = vi.fn()
        .mockResolvedValueOnce(new Response(null, { status: 400 }))
        .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetchRequest);
    const refresh = vi.fn().mockResolvedValue(file('/fixture/fresh.ply'));
    const signal = new AbortController().signal;
    await expect(fetchSignedPly(file('/fixture/old.ply'), refresh, signal)).rejects.toThrow('PLY');
    expect(fetchRequest.mock.calls.map(([url]) => url)).toEqual(['/fixture/old.ply', '/fixture/fresh.ply']);
    expect(refresh).toHaveBeenCalledTimes(1);
});
