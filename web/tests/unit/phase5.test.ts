import { afterEach, expect, it, vi } from 'vitest';
import { searchAssets } from '../../src/asset-search';
import { messageForCode, errorMessages } from '../../src/errors';
import type { AssetSummary } from '../../src/contracts';
import { createViewportEngine, ViewportInitError } from '../../src/viewport-engine';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@pocketverse/engine', () => ({ PocketWorld: { create }, WorldLoadError: Error }));

afterEach(() => create.mockReset());

it('shows the contract copy for an unavailable service', () => {
    expect(messageForCode('SERVICE_UNAVAILABLE')).toBe('잠시 서버 구성 요소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

it('shows the contract copy for a lost worker', () => {
    expect(messageForCode('WORKER_LOST')).toBe('생성 중에 GPU 작업기가 멈췄어요. 다시 시도해 주세요.');
});

it.each(['FUTURE_CODE', 'constructor'])('uses INTERNAL copy for unknown code %s', (code) => {
    expect(messageForCode(code)).toBe(errorMessages.INTERNAL);
});

it('matches a trimmed and case-insensitive substring of an asset name', () => {
    const items = [{ name: 'MOCK 달빛 세라믹' }, { name: '창가 소품' }] as AssetSummary[];
    expect(searchAssets(items, '  mock 달빛 ')).toEqual([items[0]]);
    expect(searchAssets(items, '  ')).toEqual(items);
    expect(searchAssets(items, '별자리')).toEqual([]);
});

it('converts a named WebGL2 initialization failure to the browser guidance', async () => {
    const failure = new Error('Mock WebGL2 unavailable');
    failure.name = 'WebGL2UnavailableError';
    create.mockRejectedValueOnce(failure);
    const result = createViewportEngine({ canvas: {} as HTMLCanvasElement, resolveAsset: () => ({ url: '' }) },
        new AbortController().signal);
    await expect(result).rejects.toBeInstanceOf(ViewportInitError);
    await expect(result).rejects.toThrow('이 브라우저에서는 3D 화면을 표시할 수 없어요.');
});

it('preserves other engine initialization failures', async () => {
    const failure = new Error('Mock engine initialization failure');
    create.mockRejectedValueOnce(failure);
    await expect(createViewportEngine({ canvas: {} as HTMLCanvasElement, resolveAsset: () => ({ url: '' }) },
        new AbortController().signal)).rejects.toBe(failure);
});

it('does not create an engine after the viewport closes', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(createViewportEngine({ canvas: {} as HTMLCanvasElement, resolveAsset: () => ({ url: '' }) },
        controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(create).not.toHaveBeenCalled();
});
