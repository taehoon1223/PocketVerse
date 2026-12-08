import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import { ENVIRONMENTS } from '../../src/index.js';
import { phase3Data, phase5Data } from '../../scripts/paths.mjs';
import { displayThrottling } from '../display-throttling.js';

const resolution = { width: 1920, height: 1080 };
const warmupMs = 2000;
const sampleMs = 10000;
const repeats = 3;
const sweepDegrees = 18;
const phase5 = process.env.POCKETVERSE_ENGINE_BENCHMARK === 'phase5-performance';
const sog = phase5 && process.env.POCKETVERSE_ENGINE_SOG === '1';
const realAssets = sog || Boolean(process.env.POCKETVERSE_ENGINE_ASSET_MANIFEST);
const mean = (values: number[]) => values.reduce((total, n) => total + n, 0) / values.length;
const ordered = (values: number[]) => [...values].sort((a, b) => a - b);
const percentile = (sorted: number[], p: number) => sorted[Math.ceil(sorted.length * p) - 1];

test('measure the three environments at 1080p and 60 Hz on the RTX 5060', async ({ baseURL }, testInfo) => {
    test.setTimeout((phase5 ? 10 : 5) * 60 * 1000);
    const out = phase5 ? join(phase5Data, sog ? 'sog/performance' : 'performance') : join(phase3Data, 'performance');
    await mkdir(out, { recursive: true });
    const write = (name: string, data: unknown) => writeFile(join(out, `${name}.json`), JSON.stringify(data, null, 2) + '\n');
    const errors: string[] = [];
    const summaries = [];

    // Fresh headed Chrome for each trial. Keep the camera on the open side of the scene.
    for (const environment of ENVIRONMENTS) {
        const trials: (Record<'averageFps' | 'onePercentLow' | 'gpuMeanMs' | 'gpuP95Ms' | 'gpuP99Ms', number> & {
            environment: string; repeat: number; attempt: number;
        })[] = [];
        let total = repeats;
        for (let repeat = 1; repeat <= total; repeat++) {
            const label = `${environment.id}-${repeat}`;
            for (let attempt = 1; ; attempt++) {
                const browser = await chromium.launch({ ...testInfo.project.use.launchOptions, channel: 'chrome', headless: false });
                let result;
                let device;
                try {
                    const cdp = await browser.newBrowserCDPSession();
                    const { arguments: flags } = await cdp.send('Browser.getBrowserCommandLine');
                    await cdp.detach();
                    expect(flags).not.toContain('--disable-frame-rate-limit');
                    expect(flags).not.toContain('--disable-gpu-vsync');
                    const page = await browser.newPage({ baseURL, viewport: resolution, deviceScaleFactor: 1 });
                    page.on('pageerror', (error) => errors.push(error.message));
                    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
                    await page.goto(sog ? '/sandbox/lazy.html' : '/sandbox/?phase3&measure' + (realAssets ? '&manifest' : ''));
                    await page.bringToFront();
                    await page.mouse.move(8, 8);
                    result = await page.evaluate(async ({ environment, warmupMs, sampleMs, sweepDegrees, realAssets, sog }) => {
                        const { createWorldDocument } = await import('/src/' + 'index.ts') as typeof import('../../src/index.js');
                        const { sampleFrames } = await import('/sandbox/' + 'frame-sampling.ts') as typeof import('../../sandbox/frame-sampling.js');
                        const canvas = document.querySelector('canvas')!;
                        let app, world;
                        if (sog) {
                            const { createReviewWorld, addReviewAssets } = await import('/sandbox/' + 'sog-review.ts') as typeof import('../../sandbox/sog-review.js');
                            const response = await fetch('/sog-review/conversion.json');
                            const assets = (await response.json() as import('../../sandbox/sog-review.js').ReviewAsset[]).filter(asset => asset.quality === 'medium');
                            ({ app, world } = await createReviewWorld(canvas, assets, 'sog'));
                            await addReviewAssets(world, app, assets, environment.id);
                        } else {
                            const sandbox = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                            world = sandbox.world;
                            app = sandbox.sandboxApplication();
                            await world.loadWorldState(createWorldDocument(crypto.randomUUID(), environment.id,
                                realAssets ? 'Medium real Asset benchmark' : 'Medium fixture benchmark'));
                            if (realAssets) await sandbox.addIntegrationScene();
                            else await sandbox.addFixtureScene(5, 65536, true, false, true);
                        }
                        const gl = canvas.getContext('webgl2')!;
                        const info = gl.getExtension('WEBGL_debug_renderer_info')!;
                        const device = {
                            renderer: gl.getParameter(info.UNMASKED_RENDERER_WEBGL) as string,
                            width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, dpr: devicePixelRatio,
                            timer: Boolean(gl.getExtension('EXT_disjoint_timer_query_webgl2')),
                            visible: document.visibilityState === 'visible',
                        };
                        const { position: [x, y, z], target, fovDeg } = environment.camera;
                        const dx = x - target[0];
                        const dz = z - target[2];
                        const result = await sampleFrames(app, world, gl, warmupMs, sampleMs, (phase) => {
                            const angle = Math.sin(phase) * sweepDegrees * Math.PI / 180;
                            const s = Math.sin(angle);
                            const c = Math.cos(angle);
                            return { position: [target[0] + dx * c + dz * s, y, target[2] + dz * c - dx * s], target, fovDeg };
                        });
                        return { device, stats: world.getStats(), objects: world.getWorldState().objects, ...result };
                    }, { environment, warmupMs, sampleMs, sweepDegrees, realAssets, sog });
                    device = { ...result.device, browser: browser.version() };
                    expect(device.renderer).toMatch(/RTX 5060/);
                    expect(device).toMatchObject({ ...resolution, timer: true, visible: true, dpr: 1 });
                } finally {
                    await browser.close();
                }
                const { frameMs, gpuMs, elapsedMs, droppedDisjoint, unresolved, hiddenFrames, stats } = result;
                const { oneHzFrames, throttled } = displayThrottling(frameMs);
                const trial = {
                    environment: environment.id, repeat, attempt, device, elapsedMs, droppedDisjoint, unresolved, hiddenFrames, oneHzFrames,
                    frames: frameMs.length, gpuSamples: gpuMs.length,
                    averageFps: 1000 * frameMs.length / elapsedMs,
                    onePercentLow: 1000 / mean(ordered(frameMs).slice(-Math.ceil(frameMs.length / 100))),
                    gpuMeanMs: mean(gpuMs), gpuP95Ms: percentile(ordered(gpuMs), 0.95), gpuP99Ms: percentile(ordered(gpuMs), 0.99),
                };
                await write(`${label}-attempt-${attempt}`, { ...result, ...trial });
                if (hiddenFrames || throttled || unresolved || gpuMs.length <= frameMs.length * 0.9) {
                    console.log('Discarded display or GPU query trial', trial);
                    expect(attempt).toBeLessThan(3);
                    continue;
                }
                expect(stats).toMatchObject({ objectCount: 5, gaussianCount: 327680, assetCount: 5 });
                expect(gpuMs.length + droppedDisjoint).toBe(frameMs.length);
                expect(Math.min(...gpuMs)).toBeGreaterThan(0);
                expect(trial.averageFps).toBeLessThan(61.5);
                trials.push(trial);
                console.log(`${label}: ${trial.averageFps.toFixed(2)} FPS, 1% low ${trial.onePercentLow.toFixed(2)} FPS, GPU p95 ${trial.gpuP95Ms.toFixed(3)} ms`);
                break;
            }
            if (phase5 && repeat === repeats && trials.some(trial => trial.onePercentLow < 55 || trial.gpuP95Ms > 10)) total += 5;
        }
        const median = (key: 'averageFps' | 'onePercentLow' | 'gpuMeanMs' | 'gpuP95Ms' | 'gpuP99Ms') =>
            percentile(ordered(trials.map((trial) => trial[key])), 0.5);
        summaries.push({
            environment: environment.id, gaussianCount: 327680, averageFps: median('averageFps'),
            onePercentLow: median('onePercentLow'), gpuMeanMs: median('gpuMeanMs'),
            gpuP95Ms: median('gpuP95Ms'), gpuP99Ms: median('gpuP99Ms'), trials,
        });
        await write('summary', { ...resolution, realAssets, warmupMs, sampleMs, repeats, sweepDegrees, summaries, errors });
    }
    for (const summary of summaries) {
        if (phase5) {
            const assessed = summary.trials.length > repeats ? summary.trials.slice(repeats) : summary.trials;
            for (const trial of assessed) {
                expect(trial.onePercentLow, summary.environment).toBeGreaterThanOrEqual(55);
                expect(trial.gpuP95Ms, summary.environment).toBeLessThanOrEqual(10);
            }
        }
        expect(summary.onePercentLow, summary.environment).toBeGreaterThanOrEqual(55);
        expect(summary.gpuP95Ms, summary.environment).toBeLessThanOrEqual(10);
    }
    expect(errors).toEqual([]);
});
