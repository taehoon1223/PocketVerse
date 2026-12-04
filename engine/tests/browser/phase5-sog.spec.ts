import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { phase5Data } from '../../scripts/paths.mjs';
import type { ReviewAsset } from '../../sandbox/sog-review.js';
import { waitForFrames } from './world-helpers.js';

const out = join(phase5Data, 'sog');
const view = { position: [0.12, 1.0, 1.95], target: [0, 0.35, 0], fovDeg: 50 } satisfies import('../../src/index.js').WorldDocument['camera'];

function compare(ply: PNG, sog: PNG, blank: PNG) {
    const pair = new PNG({ width: ply.width * 2, height: ply.height });
    PNG.bitblt(ply, pair, 0, 0, ply.width, ply.height, 0, 0);
    PNG.bitblt(sog, pair, 0, 0, sog.width, sog.height, ply.width, 0);
    let pixels = 0;
    let squareError = 0;
    let absoluteError = 0;
    for (let i = 0; i < ply.data.length; i += 4) {
        const channels = [0, 1, 2].map(c => i + c);
        if (!channels.some(c => Math.abs(ply.data[c] - blank.data[c]) > 12 || Math.abs(sog.data[c] - blank.data[c]) > 12)) continue;
        pixels++;
        for (const c of channels) {
            const error = ply.data[c] - sog.data[c];
            squareError += error * error;
            absoluteError += Math.abs(error);
        }
    }
    return { pair, pixels, psnrDb: 10 * Math.log10(255 ** 2 / (squareError / (pixels * 3))),
        meanAbsoluteError: absoluteError / (pixels * 3) };
}

test('compares equal camera frames and cold first-frame latency for PLY and SOG', async ({ browser, baseURL }) => {
    test.setTimeout(300000);
    const assets: ReviewAsset[] = JSON.parse(await readFile(join(out, 'conversion.json'), 'utf8'));
    await mkdir(join(out, 'compare'), { recursive: true });
    const results = [];
    for (const asset of assets) {
        const captures: PNG[] = [];
        const timings = [];
        for (const format of ['ply', 'sog'] as const) {
            for (let repeat = 1; repeat <= 3; repeat++) {
                const page = await browser.newPage({ baseURL, viewport: { width: 900, height: 600 } });
                const errors: string[] = [];
                page.on('pageerror', error => errors.push(error.message));
                page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
                try {
                    await page.goto('/sandbox/lazy.html');
                    const sample = await page.evaluate(async ({ asset, format, view }) => {
                        const sandbox = await import('/sandbox/' + 'sog-review.ts') as typeof import('../../sandbox/sog-review.js');
                        const canvas = document.querySelector('canvas')!;
                        const { app, world } = await sandbox.createReviewWorld(canvas, [asset], format);
                        const loading = await sandbox.addReviewAssets(world, app, [asset], 'env.room', view);
                        (window as Window & { hideAsset?: () => void }).hideAsset = () =>
                            world.updateObject(world.getWorldState().objects[0].instanceId, { visible: false });
                        return { ...loading, stats: world.getStats(), bounds: sandbox.normalizedBounds(app, asset) };
                    }, { asset, format, view });
                    timings.push({ format, repeat, ...sample, errors });
                    expect(sample.stats.gaussianCount).toBe(asset.count);
                    expect(sample.network).toHaveLength(1);
                    expect(sample.network[0].transferSize).toBeGreaterThan(300);
                    expect(sample.downloadToFirstFrameMs).toBeGreaterThan(0);
                    if (repeat === 1) {
                        await waitForFrames(page);
                        captures.push(PNG.sync.read(await page.locator('canvas').screenshot()));
                        if (format === 'sog') {
                            await page.evaluate(() => (window as Window & { hideAsset?: () => void }).hideAsset!());
                            await waitForFrames(page);
                            captures.push(PNG.sync.read(await page.locator('canvas').screenshot()));
                        }
                    }
                    expect(errors).toEqual([]);
                } finally {
                    await page.close();
                }
            }
        }
        const { pair, ...visual } = compare(captures[0], captures[1], captures[2]);
        expect(visual.pixels).toBeGreaterThan(1000);
        await writeFile(join(out, 'compare', asset.id + '.png'), PNG.sync.write(pair));
        results.push({ asset, visual, timings });
        await writeFile(join(out, 'browser-review.json'), JSON.stringify({ browser: browser.version(), view, results }, null, 2));
    }
});
