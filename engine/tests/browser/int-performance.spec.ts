import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';
import { fixtureCounts } from '../../scripts/make-fixtures.mjs';
import { integrationData } from '../../scripts/paths.mjs';
import { displayThrottling } from '../display-throttling.js';

const sizes = [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }];
const scenes = [
    { name: 'idol-medium', count: 65536, actual: true },
    ...fixtureCounts.map((count) => ({ name: `fixture-${count}`, count, actual: false })),
];
const warmupMs = 2000;
const sampleMs = 10000;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const percentile = (sorted: number[], p: number) => sorted[Math.ceil(sorted.length * p) - 1];
const median = (values: number[]) => percentile([...values].sort((a, b) => a - b), 0.5);

async function verifyDevice(page: Page, size: { width: number; height: number }) {
    const device = await page.evaluate(async () => {
        const { canvas, integrationAssets } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        if (integrationAssets.length !== 5 || integrationAssets.some((asset) => asset.normalization?.rotation[3] !== 0)) {
            throw new Error('Expected five P1-INT assets with DATA_MODEL v2 metadata');
        }
        const gl = canvas.getContext('webgl2')!;
        const info = gl.getExtension('WEBGL_debug_renderer_info')!;
        return {
            renderer: gl.getParameter(info.UNMASKED_RENDERER_WEBGL) as string,
            vendor: gl.getParameter(info.UNMASKED_VENDOR_WEBGL) as string,
            version: gl.getParameter(gl.VERSION) as string,
            width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, dpr: devicePixelRatio,
            timer: Boolean(gl.getExtension('EXT_disjoint_timer_query_webgl2')),
            visible: document.visibilityState === 'visible',
        };
    });
    expect(device.renderer).toMatch(/RTX 5060/);
    expect(device.renderer).not.toMatch(/SwiftShader|WARP/i);
    expect(device).toMatchObject({ ...size, timer: true, visible: true, dpr: 1 });
    return device;
}

test('measure 60 Hz FPS and WebGL GPU time for five assets', async ({ baseURL }, testInfo) => {
    test.setTimeout(14 * 60 * 1000);
    await mkdir(integrationData, { recursive: true });
    const errors: string[] = [];
    const devices: Awaited<ReturnType<typeof verifyDevice>>[] = [];
    const runs = [];
    const medians = [];
    const controls = [];
    const discarded = [];
    const metadata = { browser: '', disabledVsync: [] as string[], warmupMs, sampleMs, repeatCount: 3, orbitDegPerSec: 36 };

    // Use fresh headed windows to avoid the observed long-lived Chrome 1 Hz compositor state.
    async function inWindow<T>(size: typeof sizes[number], action: (page: Page) => Promise<T>): Promise<T> {
        const browser = await chromium.launch({ ...testInfo.project.use.launchOptions, channel: 'chrome', headless: false });
        try {
            if (!metadata.browser) {
                const session = await browser.newBrowserCDPSession();
                const commandLine = await session.send('Browser.getBrowserCommandLine');
                await session.detach();
                metadata.disabledVsync = commandLine.arguments.filter((argument) =>
                    ['--disable-frame-rate-limit', '--disable-gpu-vsync'].includes(argument));
                expect(metadata.disabledVsync).toEqual([]);
                metadata.browser = `Chrome ${browser.version()}`;
            }
            const page = await browser.newPage({ baseURL, viewport: size, deviceScaleFactor: 1 });
            page.on('pageerror', (error) => errors.push(error.message));
            page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
            await page.goto('/sandbox/?phase1&manifest&measure');
            await page.bringToFront();
            await page.mouse.move(8, 8);
            return await action(page);
        } finally {
            await browser.close();
        }
    }

    for (const size of sizes) {
        const control = await inWindow(size, async (page) => {
            const device = await verifyDevice(page, size);
            devices.push(device);
            console.log(device);
            return page.evaluate(async () => {
                const { canvas, sandboxApplication, world } =
                    await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                const { sampleFrames } =
                    await import('/sandbox/' + 'frame-sampling.ts') as typeof import('../../sandbox/frame-sampling.js');
                return sampleFrames(sandboxApplication(), world, canvas.getContext('webgl2')!, 1000, 2000);
            });
        });
        const controlStats = {
            ...size, averageFps: 1000 * control.frameMs.length / control.elapsedMs,
            gpuP95Ms: percentile([...control.gpuMs].sort((a, b) => a - b), 0.95),
        };
        controls.push(controlStats);
        await writeFile(join(integrationData, `${size.height}p-empty-control.json`), JSON.stringify(control) + '\n');
        console.log('Empty scene control', controlStats);
        expect(controlStats.averageFps, 'Empty scene must run on the 60 Hz display').toBeGreaterThan(58);
        for (const scene of scenes) {
            const trials = [];
            for (let repeat = 1; repeat <= 3; repeat++) {
                const label = `${size.height}p-${scene.name}-${repeat}`;
                for (let attempt = 1; ; attempt++) {
                    const result = await inWindow(size, (page) => page.evaluate(async ({ scene, warmupMs, sampleMs }) => {
                        const { addFixtureScene, addIntegrationScene, canvas, sandboxApplication, world } =
                            await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                        const { sampleFrames } =
                            await import('/sandbox/' + 'frame-sampling.ts') as typeof import('../../sandbox/frame-sampling.js');
                        if (scene.actual) await addIntegrationScene();
                        else await addFixtureScene(5, scene.count, true);
                        const stats = world.getStats();
                        const samples = await sampleFrames(sandboxApplication(), world, canvas.getContext('webgl2')!, warmupMs, sampleMs);
                        return { stats, samples };
                    }, { scene, warmupMs, sampleMs }));
                    const { frameMs, gpuMs, droppedDisjoint, unresolved, elapsedMs, hiddenFrames } = result.samples;
                    expect(result.stats).toMatchObject({ objectCount: 5, gaussianCount: 5 * scene.count, assetCount: 5 });
                    expect(unresolved).toBe(0);
                    expect(gpuMs.length + droppedDisjoint).toBe(frameMs.length);
                    const { oneHzFrames, throttled } = displayThrottling(frameMs);
                    if (hiddenFrames || throttled) {
                        const failure = { label, attempt, hiddenFrames, oneHzFrames, frameCount: frameMs.length };
                        discarded.push(failure);
                        await writeFile(join(integrationData, `${label}-discarded-${attempt}.json`),
                            JSON.stringify({ ...failure, ...result.samples }) + '\n');
                        console.log('Discarded display-throttled trial', failure);
                        expect(attempt, 'Repeated display throttling across fresh Chrome windows').toBeLessThan(3);
                        continue;
                    }
                    expect(gpuMs.length).toBeGreaterThan(frameMs.length * 0.9);
                    expect(Math.min(...gpuMs)).toBeGreaterThan(0);
                    const sortedFrames = [...frameMs].sort((a, b) => a - b);
                    const sortedGpu = [...gpuMs].sort((a, b) => a - b);
                    const trial = {
                        ...size, scene: scene.name, repeat, gaussians: result.stats.gaussianCount, sampleMs: elapsedMs,
                        averageFps: 1000 * frameMs.length / elapsedMs,
                        onePercentLow: 1000 / mean(sortedFrames.slice(-Math.ceil(frameMs.length * 0.01))),
                        gpuMeanMs: mean(gpuMs), gpuP95Ms: percentile(sortedGpu, 0.95), gpuP99Ms: percentile(sortedGpu, 0.99),
                        frameCount: frameMs.length, gpuSampleCount: gpuMs.length, droppedDisjoint,
                    };
                    expect(trial.averageFps, 'Default 60 Hz Chrome must not run uncapped').toBeLessThan(61.5);
                    trials.push(trial);
                    runs.push(trial);
                    await writeFile(join(integrationData, `${label}.json`), JSON.stringify({ ...trial, frameMs, gpuMs }) + '\n');
                    console.log(`${label}: ${trial.averageFps.toFixed(2)} FPS, low ${trial.onePercentLow.toFixed(2)}, GPU p95 ${trial.gpuP95Ms.toFixed(2)} ms, disjoint ${droppedDisjoint}`);
                    break;
                }
            }
            medians.push({
                ...size, scene: scene.name, gaussianCount: 5 * scene.count,
                averageFps: median(trials.map((trial) => trial.averageFps)),
                onePercentLow: median(trials.map((trial) => trial.onePercentLow)),
                gpuMeanMs: median(trials.map((trial) => trial.gpuMeanMs)),
                gpuP95Ms: median(trials.map((trial) => trial.gpuP95Ms)),
                gpuP99Ms: median(trials.map((trial) => trial.gpuP99Ms)),
            });
            await writeFile(join(integrationData, 'performance.json'),
                JSON.stringify({ ...metadata, devices, controls, medians, runs, discarded, consoleErrors: errors }, null, 2) + '\n');
        }
    }
    expect(errors).toEqual([]);
});
