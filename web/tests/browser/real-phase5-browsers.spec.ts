import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { evidenceDir } from '../../playwright.config';
import type { AssetSummary } from '../../src/contracts';
import { canvas, createWorld, editor, inspector, saveButton, setNumber, state, transformDeltas } from './world-browser-helpers';
import { captureScreen, loginReviewAccount, ownerAuth, prefix, renderDevice, writeEvidence } from './phase5-real-helpers';

test.use({ trace: 'off', reducedMotion: 'reduce' });

test('P5-INT core browser flow renders the three environments and opens the anonymous share', async ({ page, browser }, info) => {
    test.setTimeout(240_000);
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
            await setNumber(inspector(page).getByRole('spinbutton', { name: '위치 X' }), 1.6);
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
            await captureScreen(page, `${info.project.name}-real-${id}`);
            environments.push({ id, count: restored.objects.length, deltas, renderer: await renderDevice(page, '월드 3D 뷰포트') });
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
    await writeEvidence(info.project.name + '-real-browser', { renderer, environments });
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
