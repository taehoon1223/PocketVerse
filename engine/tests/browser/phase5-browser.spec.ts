import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, firefox, expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { phase5Data } from '../../scripts/paths.mjs';
import { ENVIRONMENTS } from '../../src/index.js';
import { waitForFrames } from './world-helpers.js';

for (const browserName of ['chrome', 'msedge', 'firefox']) {
    test(`renders five actual Medium PLYs on ${browserName}`, async ({ baseURL }, testInfo) => {
        test.setTimeout(90000);
        const browser = browserName === 'firefox' ? await firefox.launch({ headless: false, channel: undefined, args: [] }) :
            await chromium.launch({ ...testInfo.project.use.launchOptions, headless: false, channel: browserName });
        const out = join(phase5Data, 'screenshots', browserName);
        const consoleLog: { type: string; text: string }[] = [];
        const scenes = [];
        await mkdir(out, { recursive: true });
        try {
            const page = await browser.newPage({ baseURL, viewport: { width: 1280, height: 720 } });
            page.on('pageerror', error => consoleLog.push({ type: 'pageerror', text: error.message }));
            page.on('console', message => consoleLog.push({ type: message.type(), text: message.text() }));
            await page.goto('/sandbox/?phase3&measure&manifest');
            await page.bringToFront();
            for (const env of ENVIRONMENTS) {
                const scene = await page.evaluate(async (id) => {
                    const engine = await import('/src/' + 'index.ts') as typeof import('../../src/index.js');
                    const { addIntegrationScene, world, canvas } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                    await world.loadWorldState(engine.createWorldDocument(crypto.randomUUID(), id, id));
                    await addIntegrationScene();
                    const gl = canvas.getContext('webgl2')!;
                    const info = gl.getExtension('WEBGL_debug_renderer_info');
                    return { renderer: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), browser: navigator.userAgent,
                        stats: world.getStats(), objects: world.getWorldState().objects };
                }, env.id);
                await waitForFrames(page);
                const canvas = page.locator('#world');
                const full = PNG.sync.read(await canvas.screenshot({ path: join(out, env.id + '.png') }));
                const visiblePixels = [];
                for (const object of scene.objects) {
                    const setVisible = ({ id, visible }: { id: string; visible: boolean }) =>
                        page.evaluate(async ({ id, visible }) => {
                            const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                            world.updateObject(id, { visible });
                        }, { id, visible });
                    await setVisible({ id: object.instanceId, visible: false });
                    await waitForFrames(page);
                    const hidden = PNG.sync.read(await canvas.screenshot());
                    let changed = 0;
                    for (let i = 0; i < full.data.length; i += 4) {
                        if (Math.abs(full.data[i] - hidden.data[i]) + Math.abs(full.data[i + 1] - hidden.data[i + 1]) +
                            Math.abs(full.data[i + 2] - hidden.data[i + 2]) > 45) changed++;
                    }
                    visiblePixels.push(changed);
                    await setVisible({ id: object.instanceId, visible: true });
                    await waitForFrames(page);
                }
                scenes.push({ id: env.id, ...scene, visiblePixels });
                expect(scene.stats).toMatchObject({ objectCount: 5, gaussianCount: 327680, assetCount: 5 });
                expect(Math.min(...visiblePixels)).toBeGreaterThan(100);
            }
            expect(consoleLog.filter(({ type }) => ['pageerror', 'error'].includes(type))).toEqual([]);
        } finally {
            await writeFile(join(out, 'browser.json'), JSON.stringify({ version: browser.version(), console: consoleLog, scenes }, null, 2));
            await browser.close();
        }
    });
}

test('dynamically imports the engine before creating a world', async ({ page }) => {
    await page.goto('/sandbox/lazy.html');
    expect(await page.evaluate(async () => {
        const canvas = document.querySelector('canvas')!;
        const globals = Object.getOwnPropertyNames(window);
        const { PocketWorld } = await import('/dist/' + 'index.js') as typeof import('../../src/index.js');
        const addedGlobals = Object.getOwnPropertyNames(window).filter(key => !globals.includes(key));
        const canvasUntouched = Boolean(canvas.getContext('2d'));
        const world = await PocketWorld.create({ canvas: document.createElement('canvas'), resolveAsset() { throw Error('No assets'); } });
        const stats = world.getStats();
        world.destroy();
        return { addedGlobals, canvasUntouched, objectCount: stats.objectCount };
    })).toEqual({ addedGlobals: [], canvasUntouched: true, objectCount: 0 });
});
