import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { engineData } from '../../scripts/paths.mjs';
import { fixtureCounts } from '../../scripts/make-fixtures.mjs';
import type { WorldStats } from '../../src/index.js';

interface Measurement {
    objectCount: number;
    gaussiansPerObject: number;
    gaussianCount: number;
    stats: WorldStats;
    sampleMs: number;
    frames: number;
    averageFps: number;
    onePercentLowFps: number;
    meanFrameMs: number;
    p99FrameMs: number;
}

test('measure RTX 5060 during 16 fixture scenes and resource release', async ({ page, browser }) => {
    test.setTimeout(12 * 60 * 1000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto('/sandbox/?measure');
    const device = await page.evaluate(async () => {
        const { canvas } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const gl = canvas.getContext('webgl2')!;
        const ext = gl.getExtension('WEBGL_debug_renderer_info')!;
        return {
            vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) as string,
            renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string,
            version: gl.getParameter(gl.VERSION) as string,
            width: canvas.width,
            height: canvas.height,
            dpr: devicePixelRatio,
            visibility: document.visibilityState,
        };
    });
    expect(device.renderer).toMatch(/RTX 5060/i);
    expect(device.renderer).not.toMatch(/SwiftShader|WARP|Microsoft Basic Render/i);
    expect(device.visibility).toBe('visible');
    expect([device.width, device.height]).toEqual([1280, 720]);
    console.log(device);

    const resourceRelease = await page.evaluate(async () => {
        const { addFixtureScene, world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const wait = () => new Promise((resolve) => setTimeout(resolve, 1800));
        const removeAll = () => {
            for (const object of world.getWorldState().objects) world.removeObject(object.instanceId);
        };
        await wait();
        const baseline = world.getStats();
        await addFixtureScene(10, 32768, true);
        await wait();
        const populated = world.getStats();
        removeAll();
        await wait();
        const released = world.getStats();
        return { baseline, populated, released };
    });
    console.log('Resource release', JSON.stringify(resourceRelease));
    expect(resourceRelease.populated.assetCount).toBe(10);
    expect(resourceRelease.released.objectCount).toBe(0);
    expect(resourceRelease.released.assetCount).toBe(0);

    const measurements: Measurement[] = [];
    const samples: { objectCount: number; gaussiansPerObject: number; frameMs: number[] }[] = [];
    const metadata = { device, browser: `Chrome ${browser.version()}`, warmupMs: 2000, measurementMs: 10000, orbitDegPerSec: 36 };
    await mkdir(engineData, { recursive: true });
    const save = async () => {
        await writeFile(join(engineData, 'benchmark.json'),
            JSON.stringify({ ...metadata, resourceRelease, measurements, consoleErrors: errors }, null, 2) + '\n');
        await writeFile(join(engineData, 'frame-times.json'), JSON.stringify(samples) + '\n');
    };
    await save();
    for (const gaussiansPerObject of fixtureCounts) {
        for (const objectCount of [1, 3, 5, 10]) {
            const result = await page.evaluate(async ({ objectCount, gaussiansPerObject }) => {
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
                        if (elapsed >= 2000) {
                            sampleStart ??= now;
                            if (previous !== undefined) frames.push(now - previous);
                            previous = now;
                            if (now - sampleStart >= 10000) {
                                resolve(now - sampleStart);
                                return;
                            }
                        }
                        requestAnimationFrame(next);
                    };
                    requestAnimationFrame(next);
                });
                return { frames, sampleMs, stats: world.getStats() };
            }, { objectCount, gaussiansPerObject });
            const sorted = [...result.frames].sort((a, b) => a - b);
            const worst = sorted.slice(-Math.ceil(sorted.length * 0.01));
            const mean = (values: number[]) => values.reduce((sum, x) => sum + x, 0) / values.length;
            const measurement: Measurement = {
                objectCount, gaussiansPerObject, sampleMs: result.sampleMs,
                gaussianCount: result.stats.gaussianCount, stats: result.stats,
                frames: sorted.length,
                averageFps: 1000 * sorted.length / result.sampleMs,
                onePercentLowFps: 1000 / mean(worst),
                meanFrameMs: mean(sorted),
                p99FrameMs: sorted[Math.ceil(sorted.length * 0.99) - 1],
            };
            expect(result.stats.assetCount).toBe(objectCount);
            expect(result.stats.gaussianCount).toBe(objectCount * gaussiansPerObject);
            samples.push({ objectCount, gaussiansPerObject, frameMs: result.frames });
            measurements.push(measurement);
            console.log(`${objectCount} × ${gaussiansPerObject}: ${measurement.averageFps.toFixed(2)} FPS, ${measurement.onePercentLowFps.toFixed(2)} 1% low`);
            await save();
        }
    }
    expect(errors).toEqual([]);
});
