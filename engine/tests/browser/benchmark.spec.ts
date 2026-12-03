import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { engineData } from '../../scripts/paths.mjs';
import { fixtureCounts } from '../../scripts/make-fixtures.mjs';

const resolutions = [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }];
const warmupMs = 2000;
const measurementMs = 10000;

async function readDevice(page: Page) {
    return page.evaluate(async () => {
        const { canvas } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const gl = canvas.getContext('webgl2')!;
        const ext = gl.getExtension('WEBGL_debug_renderer_info')!;
        return {
            vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) as string,
            renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string,
            version: gl.getParameter(gl.VERSION) as string,
            width: gl.drawingBufferWidth,
            height: gl.drawingBufferHeight,
            dpr: devicePixelRatio,
            visibility: document.visibilityState,
            timerQuerySupported: Boolean(gl.getExtension('EXT_disjoint_timer_query_webgl2')),
        };
    });
}

async function measureResourceRelease(page: Page) {
    return page.evaluate(async () => {
        const { addFixtureScene, world, sandboxApplication } =
            await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const dynamicBuffers = sandboxApplication().graphicsDevice.dynamicBuffers;
        // In PlayCanvas 2.24.3, WebglDynamicBuffers keeps size-indexed pools for reuse across frames.
        const pool = dynamicBuffers as typeof dynamicBuffers & { free: Map<number, unknown[]> };
        const allocations: { round: number; size: number; stack: string[] }[] = [];
        const wait = () => new Promise((resolve) => setTimeout(resolve, 1800));
        const snapshot = () => ({
            ...world.getStats(),
            uniformPool: Array.from(pool.free, ([size, buffers]) => ({ size, count: buffers.length }))
                .sort((a, b) => a.size - b.size),
        });
        let round = 0;
        const originalAlloc = pool.alloc;
        await wait();
        const baseline = snapshot();
        pool.alloc = function (allocation, size) {
            if (!(this.free.get(size)?.length)) {
                const stack = (new Error().stack ?? '').split('\n').slice(2, 8).map((line) => line.trim());
                allocations.push({ round, size, stack });
            }
            originalAlloc.call(this, allocation, size);
        };
        const rounds: { round: number; populated: ReturnType<typeof snapshot>; released: ReturnType<typeof snapshot> }[] = [];
        try {
            for (round = 1; round <= 5; round++) {
                await addFixtureScene(10, 32768, true);
                await wait();
                const populated = snapshot();
                for (const object of world.getWorldState().objects) world.removeObject(object.instanceId);
                await wait();
                rounds.push({ round, populated, released: snapshot() });
            }
        } finally {
            pool.alloc = originalAlloc;
        }
        return { baseline, rounds, allocations };
    });
}

async function measureScene(page: Page, objectCount: number, gaussiansPerObject: number) {
    return page.evaluate(async ({ objectCount, gaussiansPerObject, warmupMs, measurementMs }) => {
        const { addFixtureScene, world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        for (const object of world.getWorldState().objects) world.removeObject(object.instanceId);
        await addFixtureScene(objectCount, gaussiansPerObject, true);
        const frames: number[] = [];
        const target: [number, number, number] = [0, 0.46, 0];
        const radius = 4.7;
        const start = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        let sampleStart: number | undefined;
        let previous: number | undefined;
        const sampleMs = await new Promise<number>((resolve) => {
            const next = (now: number) => {
                const elapsed = now - start;
                const angle = elapsed * 2 * Math.PI / 10000;
                world.setCamera({
                    position: [radius * Math.sin(angle), 2.1, radius * Math.cos(angle)],
                    target, fovDeg: 55,
                });
                if (elapsed >= warmupMs) {
                    sampleStart ??= now;
                    if (previous !== undefined) frames.push(now - previous);
                    previous = now;
                    if (now - sampleStart >= measurementMs) {
                        resolve(now - sampleStart);
                        return;
                    }
                }
                requestAnimationFrame(next);
            };
            requestAnimationFrame(next);
        });
        return { frames, sampleMs, stats: world.getStats() };
    }, { objectCount, gaussiansPerObject, warmupMs, measurementMs });
}

test('measure 32 uncapped RTX 5060 fixture scenes and five resource release rounds', async ({ page, browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

    const session = await browser.newBrowserCDPSession();
    const commandLine = await session.send('Browser.getBrowserCommandLine');
    await session.detach();
    const flags = commandLine.arguments.filter((arg) => arg === '--disable-frame-rate-limit' || arg === '--disable-gpu-vsync');
    expect(flags).toEqual(expect.arrayContaining(['--disable-frame-rate-limit', '--disable-gpu-vsync']));
    console.log('Chrome flags', flags);

    const metadata = { browser: `Chrome ${browser.version()}`, flags, warmupMs, measurementMs, orbitDegPerSec: 36 };
    const devices: Awaited<ReturnType<typeof readDevice>>[] = [];
    let resourceRelease: Awaited<ReturnType<typeof measureResourceRelease>> | undefined;
    const measurements = [];
    const samples = [];
    await mkdir(engineData, { recursive: true });
    for (const resolution of resolutions) {
        await page.setViewportSize(resolution);
        await page.goto('/sandbox/?phase1&measure');
        const device = await readDevice(page);
        expect(device.renderer).toMatch(/RTX 5060/i);
        expect(device.renderer).not.toMatch(/SwiftShader|WARP|Microsoft Basic Render/i);
        expect(device.visibility).toBe('visible');
        expect(device.dpr).toBe(1);
        expect([device.width, device.height]).toEqual([resolution.width, resolution.height]);
        devices.push(device);
        console.log(device);

        for (const gaussiansPerObject of fixtureCounts) {
            for (const objectCount of [1, 3, 5, 10]) {
                const result = await measureScene(page, objectCount, gaussiansPerObject);
                const sorted = [...result.frames].sort((a, b) => a - b);
                const worst = sorted.slice(-Math.ceil(sorted.length * 0.01));
                const mean = (values: number[]) => values.reduce((sum, x) => sum + x, 0) / values.length;
                const combination = { ...resolution, objectCount, gaussiansPerObject };
                const sample = {
                    ...combination, sampleMs: result.sampleMs,
                    gaussianCount: result.stats.gaussianCount, stats: result.stats, frames: sorted.length,
                    averageFps: 1000 * sorted.length / result.sampleMs,
                    onePercentLowFps: 1000 / mean(worst),
                    meanFrameMs: mean(sorted),
                    p99FrameMs: sorted[Math.ceil(sorted.length * 0.99) - 1],
                };
                expect(result.stats.assetCount).toBe(objectCount);
                expect(result.stats.gaussianCount).toBe(objectCount * gaussiansPerObject);
                samples.push({ ...combination, frameMs: result.frames });
                measurements.push(sample);
                console.log(`${resolution.width}×${resolution.height} ${objectCount} × ${gaussiansPerObject}: ${sample.averageFps.toFixed(2)} FPS, ${sample.onePercentLowFps.toFixed(2)} 1% low`);
                await writeFile(join(engineData, 'benchmark-uncapped.json'),
                    JSON.stringify({ ...metadata, devices, resourceRelease, measurements, consoleErrors: errors }, null, 2) + '\n');
                await writeFile(join(engineData, 'frame-times-uncapped.json'), JSON.stringify(samples) + '\n');
                if (gaussiansPerObject === fixtureCounts[0] && objectCount === 1) {
                    expect(sample.averageFps, '1× Low must exceed the previous 60 FPS ceiling').toBeGreaterThan(60.5);
                }
            }
        }
    }
    await page.setViewportSize(resolutions[0]);
    await page.goto('/sandbox/?phase1&measure');
    resourceRelease = await measureResourceRelease(page);
    console.log('Resource release', JSON.stringify(resourceRelease));
    for (const round of resourceRelease.rounds) {
        expect(round.populated.assetCount).toBe(10);
        expect(round.released.objectCount).toBe(0);
        expect(round.released.assetCount).toBe(0);
    }
    await writeFile(join(engineData, 'benchmark-uncapped.json'),
        JSON.stringify({ ...metadata, devices, resourceRelease, measurements, consoleErrors: errors }, null, 2) + '\n');
    expect(errors).toEqual([]);
});
