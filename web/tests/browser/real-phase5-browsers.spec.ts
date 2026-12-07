import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { evidenceDir } from '../../playwright.config';
import type { AssetSummary } from '../../src/contracts';
import type { EditorRenderFrame } from '../../src/editor/engine';
import { canvas, createWorld, editor, inspector, saveButton, setNumber, state, transformDeltas } from './world-browser-helpers';
import { captureScreen, loginReviewAccount, ownerAuth, prefix, renderDevice, writeEvidence } from './phase5-real-helpers';

test.use({ trace: 'off', reducedMotion: 'reduce' });

declare global {
    interface Window {
        __pocketverseFirstEditorFrameForTest?: { render: EditorRenderFrame; png: string };
    }
}

const readRender = (page: Page) => page.evaluate(() => window.__pocketverseReadEditorRenderForTest!());

async function waitForEditorFrame(page: Page, instanceIds: string[]) {
    let observed = await readRender(page);
    const after = observed.frame;
    await expect.poll(async () => {
        observed = await readRender(page);
        return {
            loaded: [...observed.loadedInstanceIds].sort(),
            ready: observed.readyFrame > after && observed.readyFrame === observed.frame && observed.loadingCount === 0,
        };
    }, { timeout: 15_000, message: 'all editor instances loaded and a new sorted Splat frame rendered' })
        .toEqual({ loaded: [...instanceIds].sort(), ready: true });
    return observed;
}

function changedPixels(visible: PNG, hidden: PNG) {
    expect([hidden.width, hidden.height]).toEqual([visible.width, visible.height]);
    let changed = 0;
    for (let i = 0; i < visible.data.length; i += 4) {
        const difference = Math.abs(visible.data[i] - hidden.data[i]) +
            Math.abs(visible.data[i + 1] - hidden.data[i + 1]) + Math.abs(visible.data[i + 2] - hidden.data[i + 2]);
        if (difference > 35) changed++;
    }
    return changed;
}

test('P5-INT core browser flow renders the three environments and opens the anonymous share', async ({ page, browser }, info) => {
    test.setTimeout(240_000);
    const consoleLog: { type: string; text: string }[] = [];
    const record = (type: string, text: string) => consoleLog.push({
        type, text: text.replace(/(?:blob:)?https?:\/\/[^\s"'<>]+|eyJ[\w.-]+/g, '<redacted>'),
    });
    page.on('pageerror', (error) => record('pageerror', error.message));
    page.on('console', (message) => {
        if (['warning', 'error'].includes(message.type())) record(message.type(), message.text());
    });
    if (info.project.name === 'firefox') {
        await page.addInitScript(() => {
            window.__pocketverseOnEditorFrameForTest = (element, render) => {
                if (render.loadedInstanceIds.length !== 5) return;
                window.__pocketverseFirstEditorFrameForTest = { render, png: element.toDataURL() };
                delete window.__pocketverseOnEditorFrameForTest;
            };
        });
    }
    await loginReviewAccount(page);
    const { headers } = await ownerAuth(page);
    const result = await page.request.get(prefix + '/assets', { headers });
    expect(result.status()).toBe(200);
    const { items } = await result.json() as { items: AssetSummary[] };
    expect(items).toHaveLength(4);
    await page.goto('/assets/' + items[0].assetId);
    await expect(page.getByRole('button', { name: '자동 회전 시작' })).toBeVisible({ timeout: 20_000 });
    const renderer = await renderDevice(page, '3D 오브젝트 보기');
    await captureScreen(page, info.project.name + '-preview');
    const environments = [];
    const worlds: string[] = [];
    let editorClosedCleanly = true;
    try {
        for (const [id, label] of [['room', '방'], ['desk', '책상'], ['gallery', '전시장']]) {
            await page.goto('/worlds');
            await createWorld(page, 'P5 브라우저 ' + label, label);
            const worldUrl = page.url();
            const worldApi = prefix + new URL(worldUrl).pathname;
            worlds.push(worldApi);
            for (const [index, asset] of [...items, items[0]].entries()) {
                await editor(page).getByRole('button', { name: asset.name + ' 추가', exact: true }).click();
                await expect(editor(page).locator('.editor-status')).toContainText(`${index + 1}/64`);
            }
            const placed = (await state(page)).objects.at(-1)!;
            await setNumber(inspector(page).getByRole('spinbutton', { name: '위치 X' }), placed.position[0] + 0.05);
            await saveButton(page).click();
            await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
            const saved = await state(page);
            await page.reload();
            await expect(saveButton(page)).toBeEnabled({ timeout: 15_000 });
            const restored = await state(page);
            const deltas = transformDeltas(saved, restored);
            expect(Math.max(...Object.values(deltas))).toBeLessThanOrEqual(1e-4);
            expect(restored.environmentId).toBe('env.' + id);
            expect(restored.objects).toHaveLength(5);
            const labelPrefix = `${info.project.name}-real-${id}`;
            const instanceIds = restored.objects.map(({ instanceId }) => instanceId);
            const observation = {
                id, count: restored.objects.length, deltas, renderer: await renderDevice(page, '월드 3D 뷰포트'),
                beforeCheck: await readRender(page), firstFrame: null as EditorRenderFrame | null,
                ready: null as EditorRenderFrame | null, last: null as EditorRenderFrame | null,
                differences: [] as { instanceId: string; changed: number; hidden: EditorRenderFrame; shown: EditorRenderFrame }[],
            };
            environments.push(observation);
            try {
                observation.ready = await waitForEditorFrame(page, instanceIds);
                const viewport = canvas(page);
                await editor(page).getByRole('tab', { name: /계층/ }).click();
                for (const [index, object] of restored.objects.entries()) {
                    const row = editor(page).locator('.editor-hierarchy li').nth(index);
                    await row.getByRole('button', { name: object.name + ' 숨기기', exact: true }).click();
                    const hidden = await waitForEditorFrame(page, instanceIds);
                    const hiddenPng = PNG.sync.read(await viewport.screenshot());
                    await row.getByRole('button', { name: object.name + ' 표시하기', exact: true }).click();
                    const shown = await waitForEditorFrame(page, instanceIds);
                    const shownPng = PNG.sync.read(await viewport.screenshot());
                    observation.differences.push({ instanceId: object.instanceId, hidden, shown, changed: changedPixels(shownPng, hiddenPng) });
                }
                await captureScreen(page, labelPrefix);
                for (const { instanceId, changed } of observation.differences) {
                    expect(changed, `${labelPrefix} instance ${instanceId} visible pixels`).toBeGreaterThan(100);
                }
            } finally {
                observation.last = await readRender(page).catch(() => null);
                if (info.project.name === 'firefox' && id === 'room') {
                    const first = await page.evaluate(() => window.__pocketverseFirstEditorFrameForTest);
                    if (first) {
                        observation.firstFrame = first.render;
                        const folder = join(evidenceDir, 'screens');
                        await mkdir(folder, { recursive: true });
                        await writeFile(join(folder, labelPrefix + '-first-frame.png'),
                            Buffer.from(first.png.slice('data:image/png;base64,'.length), 'base64'));
                    }
                }
            }
            if (info.project.name === 'firefox' && id === 'gallery') {
                // Firefox's Playwright tab-close protocol skips DOM unload handlers.
                const [closing] = await Promise.all([
                    page.waitForEvent('popup'),
                    page.evaluate((url) => { window.open(url, '_blank'); }, worldUrl),
                ]);
                await expect(canvas(closing)).toBeVisible();
                await expect(saveButton(closing)).toBeEnabled({ timeout: 15_000 });
                // The closing tab can lose its Playwright console channel before unload finishes.
                // Observe the synchronous notification from a surviving tab on the same origin.
                const marker = await closing.evaluate(() => {
                    const marker = 'p5-int-editor-close:' + crypto.randomUUID();
                    const original = console.debug;
                    console.debug = (...args) => {
                        if (args[0] === 'PocketVerse editor engine destroyed') localStorage.setItem(marker + ':destroyed', 'true');
                        original(...args);
                    };
                    window.addEventListener('pagehide', ({ persisted }) => localStorage.setItem(marker + ':pagehide', String(persisted)));
                    return marker;
                });
                const started = Date.now();
                const closed = closing.waitForEvent('close', { timeout: 20_000 });
                await closing.evaluate(() => { setTimeout(() => window.close(), 0); });
                await closed;
                const closedMs = Date.now() - started;
                const events = await page.evaluate((key) => {
                    const result = { destroyed: localStorage.getItem(key + ':destroyed') === 'true',
                        pagehidePersisted: localStorage.getItem(key + ':pagehide') };
                    localStorage.removeItem(key + ':destroyed');
                    localStorage.removeItem(key + ':pagehide');
                    return result;
                }, marker);
                await writeEvidence('firefox-editor-close', { closedMs, ...events });
                editorClosedCleanly = events.destroyed && events.pagehidePersisted === 'false';
            }
        }
        await page.goto('/worlds');
    } finally {
        await writeEvidence(info.project.name + '-real-browser', { renderer, environments, console: consoleLog });
        for (const world of worlds) {
            const removed = await page.request.delete(world, { headers });
            expect(removed.status()).toBe(204);
        }
    }

    const anonymous = await browser.newContext();
    try {
        const viewer = await anonymous.newPage();
        await viewer.goto((await readFile(join(evidenceDir, 'review-share-url.txt'), 'utf8')).trim());
        await expect(viewer.getByText(/드래그하여 회전/)).toBeVisible({ timeout: 30_000 });
        expect((await state(viewer)).objects).toHaveLength(4);
        await expect(viewer.getByRole('navigation')).toHaveCount(0);
        await captureScreen(viewer, info.project.name + '-real-shared');
        await viewer.goto('about:blank');
    } finally {
        await anonymous.close();
    }
    expect(editorClosedCleanly).toBe(true);
});

test('P5-INT matches the named WebGL2 failure in real preview, editor and viewer', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'chrome', 'Chrome covers the contract message');
    const requests: { screen: string; path: string }[] = [];
    let screen = 'login';
    page.on('request', (request) => { requests.push({ screen, path: new URL(request.url()).pathname }); });
    await loginReviewAccount(page, '/login');
    screen = 'library';
    await page.goto('/assets');
    const heading = page.getByRole('link', { name: /fig-explorer/ });
    await expect(heading).toBeVisible();
    const assetUrl = await heading.getAttribute('href');
    screen = 'worlds';
    await page.goto('/worlds');
    await expect(page.getByRole('link', { name: 'Phase 4 통합 검증 월드 최신본' })).toBeVisible();
    const world = JSON.parse(await readFile(join(evidenceDir, 'review-world.json'), 'utf8')) as { worldId: string };
    const enginePath = /playcanvas|pocketverse_engine|engine\/dist/i;
    expect(requests.filter(({ path }) => enginePath.test(path))).toEqual([]);
    await writeEvidence('real-lazy-network', requests);
    await context.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, ...args: unknown[]) {
            return id === 'webgl2' ? null : Reflect.apply(original, this, [id, ...args]);
        } as typeof original;
    });
    for (const [name, path] of [
        ['preview', assetUrl!], ['editor', '/worlds/' + world.worldId],
        ['viewer', (await readFile(join(evidenceDir, 'review-share-url.txt'), 'utf8')).trim()],
    ]) {
        screen = name;
        await page.goto(path);
        await expect(page.getByRole('alert')).toContainText('이 브라우저에서는 3D 화면을 표시할 수 없어요.', { timeout: 15_000 });
        await expect(page.getByRole('button', { name: '다시 불러오기' })).toBeVisible();
        await captureScreen(page, 'chrome-real-webgl2-' + name);
    }
    expect(requests.some(({ screen, path }) => screen === 'preview' && enginePath.test(path))).toBe(true);
    await writeEvidence('real-lazy-network', requests.map((request) => ({
        ...request, path: request.path.replace(/\/s\/[^/]+|\/shared\/[^/]+/g, '/shared/<token>'),
    })));
});
