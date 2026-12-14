import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { createWorldDocument } from '@pocketverse/engine';
import { PNG } from 'pngjs';
import { evidenceDir } from '../../playwright.config';
import type { WorldRecord } from '../../src/contracts';
import { cameraDelta, canvas, changedPixels, createWorld, drag, editor, frames, inspector, mockSession, pivot, saveButton, setNumber, state, status, toolbar, transformDeltas } from './world-browser-helpers';

test.use({ storageState: mockSession });

const mockAssetId = '4a372159-093e-4b96-a7f0-a99f2a07add1';
const mockAssetName = 'MOCK 세라믹';
const mockThumb = 'data:image/svg+xml,' + encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80">
      <defs><radialGradient id="light" cx=".3" cy=".28" r=".76"><stop stop-color="#f7c6a2"/><stop offset="1" stop-color="#89507b"/></radialGradient></defs>
      <path fill="#3f2b52" d="M0 0h100v80H0z"/><ellipse fill="#20192e" cx="50" cy="66" rx="32" ry="7"/>
      <circle fill="url(#light)" cx="50" cy="42" r="23"/><path fill="none" stroke="#813965" stroke-opacity=".45" stroke-width="4" d="M29 35q19 8 43 3M29 48q20 8 41 4"/>
    </svg>`);

async function screenshot(page: Page, name: string) {
    const screenshotDir = join(evidenceDir, 'screenshots', test.info().project.name);
    await mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, `worlds-${name}.png`), fullPage: true, animations: 'disabled' });
}

async function seedMockAsset(page: Page, assetName = mockAssetName) {
    await page.evaluate(({ id, name, preview }) => {
        localStorage.setItem('pocketverse:mock:jobs', JSON.stringify([{
            id: '0ff7f199-2763-4cc6-8e20-d439e479a37a', resultId: id, submittedAt: Date.now() - 90_000,
            params: { mode: 'synthetic', quality: 'low', seed: 42, name }, preview, scenario: 'success',
        }]));
    }, { id: mockAssetId, name: assetName, preview: mockThumb });
}

test('fits long object names and all hierarchy actions within the panel', async ({ page }, info) => {
    const unbrokenName = 'MockWateringCanWithAnUnbrokenNameForHierarchyLayoutReview';
    const spacedName = 'Mock bronze watering can with a very long display name';
    const dimensions = (element: Locator) => element.evaluate((node) => ({
        clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, scrollLeft: node.scrollLeft,
    }));
    const fits = async (element: Locator) => {
        const box = await dimensions(element);
        expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
        expect(box.scrollLeft).toBe(0);
        return box;
    };
    const ellipsized = async (element: Locator) => {
        await expect(element).toHaveCSS('text-overflow', 'ellipsis');
        const box = await dimensions(element);
        expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
    };

    await page.goto('/assets');
    await seedMockAsset(page, unbrokenName);
    await page.reload();
    const assetHeading = page.getByRole('heading', { name: unbrokenName, exact: true });
    await ellipsized(assetHeading);
    const library = await fits(page.locator('.asset-card'));

    const world = createWorldDocument(crypto.randomUUID(), 'env.room', unbrokenName);
    world.objects = [unbrokenName, spacedName].map((name, index) => ({
        instanceId: crypto.randomUUID(), assetId: mockAssetId, name,
        position: [index - 0.5, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false,
    }));
    const now = new Date().toISOString();
    await page.evaluate((record) => {
        localStorage.setItem('pocketverse:mock:worlds', JSON.stringify([record]));
    }, { world, createdAt: now, updatedAt: now, revision: 1, share: null } satisfies WorldRecord);
    await page.goto('/worlds/' + world.worldId);
    await expect(saveButton(page)).toBeEnabled();
    await expect(status(page)).toContainText('2/64');
    await expect.poll(() => page.evaluate(() => {
        const render = window.__pocketverseReadEditorRenderForTest?.();
        return !!render && render.loadedInstanceIds.length === 2 && render.readyFrame > 0;
    })).toBe(true);
    const panel = page.getByRole('complementary', { name: '라이브러리 및 계층' });
    const tile = panel.getByRole('button', { name: `${unbrokenName} 추가`, exact: true });
    await ellipsized(tile.getByText(unbrokenName, { exact: true }));
    const editorLibrary = await fits(panel.getByRole('tabpanel', { name: '라이브러리' }));
    await panel.getByRole('tab', { name: /계층/ }).click();
    const hierarchy = panel.getByRole('tabpanel', { name: /계층/ });
    const rows = hierarchy.getByRole('listitem');
    const second = rows.nth(1);
    const captureSizes = async () => {
        const pane = await fits(hierarchy);
        const sidebar = await fits(panel);
        const geometry = await hierarchy.evaluate((pane) => Array.from(pane.querySelectorAll(':scope > ul > li'), (row) => {
            const bounds = row.getBoundingClientRect();
            const [name, ...actions] = Array.from(row.children, (child) => child.getBoundingClientRect());
            return {
                actionCount: actions.filter((action) => action.width > 0 && action.right <= bounds.right).length,
                nameFits: name.left >= bounds.left && name.right <= actions[0].left,
            };
        }));
        expect(geometry).toEqual(Array(2).fill({ actionCount: 3, nameFits: true }));
        return { pane, sidebar, rows: geometry };
    };
    const rename = (name: string) => second.getByRole('textbox', { name: `${name} 이름 바꾸기` });
    for (const name of [unbrokenName, spacedName]) {
        const object = hierarchy.getByRole('button', { name, exact: true });
        await expect(object).toHaveAttribute('title', name);
        await ellipsized(object.getByText(name, { exact: true }));
    }
    await screenshot(page, 'hierarchy-long-before');
    const before = await captureSizes();

    const captureReadyFrame = async (name: string) => {
        const png = await page.evaluate(() => new Promise<string>((resolve) => {
            const after = window.__pocketverseReadEditorRenderForTest!().frame;
            window.__pocketverseOnEditorFrameForTest = (element, render) => {
                if (render.readyFrame !== render.frame || render.frame <= after || render.loadedInstanceIds.length !== 2) return;
                delete window.__pocketverseOnEditorFrameForTest;
                resolve(element.toDataURL());
            };
        }));
        const bytes = Buffer.from(png.slice('data:image/png;base64,'.length), 'base64');
        await writeFile(join(evidenceDir, 'screenshots', info.project.name, name + '.png'), bytes);
        return PNG.sync.read(bytes);
    };
    const visible = await captureReadyFrame('mock-object-visible');
    await rows.first().getByRole('button', { name: `${unbrokenName} 숨기기` }).click();
    const hidden = await captureReadyFrame('mock-object-hidden');
    expect(changedPixels(visible, hidden)).toBeGreaterThan(100);
    await second.getByRole('button', { name: `${spacedName} 잠그기` }).click();
    await expect(rows.first().getByRole('button', { name: `${unbrokenName} 표시하기` })).toBeVisible();
    await expect(second.getByRole('button', { name: `${spacedName} 잠금 해제` })).toBeVisible();
    await screenshot(page, 'hierarchy-long-after');
    const after = await captureSizes();

    await second.getByRole('button', { name: `${spacedName} 이름 변경` }).click();
    await expect(rename(spacedName)).toHaveValue(spacedName);
    await screenshot(page, 'hierarchy-long-editing');
    const editing = await captureSizes();
    await page.setViewportSize({ width: 390, height: 844 });
    const narrowEditing = await captureSizes();
    const renamed = spacedName + ' edited';
    await rename(spacedName).fill(renamed);
    await rename(spacedName).press('Enter');
    await expect(second.getByRole('button', { name: renamed, exact: true })).toHaveAttribute('title', renamed);
    const narrow = await captureSizes();
    await saveButton(page).click();
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: '목록으로' }).click();
    await expect(page.getByRole('link', { name: unbrokenName, exact: true })).toBeVisible();
    await fits(page.getByRole('heading', { name: unbrokenName, exact: true }));
    const worldList = await fits(page.locator('.world-card'));
    await writeFile(join(evidenceDir, `${info.project.name}-hierarchy-layout.json`),
        JSON.stringify({ library, editorLibrary, before, after, editing, narrowEditing, narrow, worldList }, null, 2));
});

test('creates all three environments and manages worlds from the list', async ({ page }) => {
    await page.goto('/worlds?mock=world-list-loading');
    await expect(page.getByRole('status').filter({ hasText: '월드 목록을 불러오는 중' })).toBeVisible();
    await screenshot(page, 'list-loading');
    await expect(page.getByRole('heading', { name: '아직 월드가 없어요' })).toBeVisible();
    await expect(page.getByText('MOCK 데이터', { exact: true })).toBeVisible();
    await screenshot(page, 'list-empty');
    await page.getByRole('button', { name: '새 월드' }).click();
    await expect(page.getByText('받침대가 줄지어 선 조용한 전시 공간')).toBeVisible();
    await screenshot(page, 'create');
    await page.getByRole('button', { name: '취소' }).click();

    for (const [name, label, id] of [
        ['나의 작은 방', '방', 'room'], ['창가 책상', '책상', 'desk'], ['저녁 전시장', '전시장', 'gallery'],
    ]) {
        await createWorld(page, name, label);
        expect((await state(page)).environmentId).toBe(`env.${id}`);
        if (test.info().project.name === 'chrome') await expect(status(page)).toContainText(/FPS\s+[1-9]\d*/);
        await screenshot(page, `editor-${id}`);
        await page.getByRole('link', { name: '목록으로' }).click();
        await expect(page.getByRole('link', { name })).toBeVisible();
    }
    await expect(page.getByText('책상 · 오브젝트 0개')).toBeVisible();
    await expect(page.locator('time')).toHaveCount(3);
    await screenshot(page, 'list');

    await page.getByRole('button', { name: '창가 책상 이름 변경' }).click();
    await page.getByRole('dialog').getByLabel('월드 이름').fill('햇빛이 드는 책상');
    await page.getByRole('button', { name: '이름 저장' }).click();
    await expect(page.getByRole('link', { name: '햇빛이 드는 책상' })).toBeVisible();
    await page.getByRole('button', { name: '나의 작은 방 삭제' }).click();
    let confirm = page.getByRole('alertdialog', { name: '월드를 삭제할까요?' });
    await confirm.getByRole('button', { name: '취소' }).click();
    await expect(page.getByRole('link', { name: '나의 작은 방' })).toBeVisible();
    await page.getByRole('button', { name: '나의 작은 방 삭제' }).click();
    confirm = page.getByRole('alertdialog', { name: '월드를 삭제할까요?' });
    await confirm.getByRole('button', { name: '월드 삭제' }).click();
    await page.reload();
    await expect(page.getByRole('link', { name: '햇빛이 드는 책상' })).toBeVisible();
    await expect(page.getByRole('link', { name: '나의 작은 방' })).toHaveCount(0);
    const snapshot = await page.evaluate(() => {
        const key = 'pocketverse:mock:worlds';
        const data = localStorage.getItem(key)!;
        localStorage.setItem(key, '{');
        return data;
    });
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('처리 중 문제가 생겼어요.');
    await screenshot(page, 'list-error');
    await page.evaluate((data) => localStorage.setItem('pocketverse:mock:worlds', data), snapshot);
    await page.getByRole('button', { name: '다시 불러오기' }).click();
    await expect(page.getByRole('link', { name: '햇빛이 드는 책상' })).toBeVisible();
});

test('renders five objects, edits with gizmos and Inspector, restores the saved document and releases contexts', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/worlds');
    await seedMockAsset(page);
    await createWorld(page, '오브젝트 전시장', '전시장');
    const search = editor(page).getByRole('searchbox', { name: '오브젝트 검색' });
    await search.fill('찾을 수 없는 이름');
    await expect(page.getByText('검색 결과가 없어요.')).toBeVisible();
    await search.fill(mockAssetName);
    await search.press('KeyE');
    await expect(toolbar(page).getByRole('button', { name: '이동' })).toHaveAttribute('aria-pressed', 'true');
    await search.fill(mockAssetName);
    for (let index = 0; index < 5; index++) {
        await editor(page).getByRole('button', { name: `${mockAssetName} 추가` }).click();
        await expect(status(page)).toContainText(`${index + 1}/64`);
    }
    expect(new Set((await state(page)).objects.map(({ position }) => position.join(','))).size).toBe(5);
    await expect(status(page)).toContainText('163,840');
    if (test.info().project.name === 'chrome') await expect(status(page)).toContainText(/FPS\s+[1-9]\d*/);
    await editor(page).getByRole('tab', { name: /계층/ }).click();
    const objects = editor(page).getByRole('tabpanel', { name: /계층/ }).getByRole('button', { name: mockAssetName, exact: true });
    await expect(objects).toHaveCount(5);
    await objects.first().click();
    const initial = (await state(page)).objects[0];
    await page.keyboard.press('KeyW');
    await frames(page);
    let center = await pivot(page, initial.position);
    await drag(page, center.x + 45 * center.unit, center.y, 57 * center.unit, 0);
    const moved = (await state(page)).objects[0];
    expect(moved.position[0]).toBeGreaterThan(initial.position[0] + 0.1);

    await page.keyboard.press('KeyE');
    await frames(page);
    center = await pivot(page, moved.position);
    await drag(page, center.x, center.y, 60 * center.unit, 40 * center.unit);
    const rotated = (await state(page)).objects[0];
    expect(rotated.rotation).not.toEqual(moved.rotation);

    await page.keyboard.press('KeyR');
    await frames(page);
    await drag(page, center.x, center.y, 46 * center.unit, -46 * center.unit);
    const scaled = (await state(page)).objects[0];
    expect(scaled.scale).not.toEqual(rotated.scale);

    const depth = inspector(page).getByRole('spinbutton', { name: '위치 Z' });
    await setNumber(depth, 0.654321, 'Tab');
    await expect(depth).toHaveValue('0.654');
    await depth.focus();
    await depth.press('Tab');
    await setNumber(inspector(page).getByRole('spinbutton', { name: '회전 (°) Y' }), 32);
    await inspector(page).getByRole('switch', { name: '비율 고정' }).uncheck();
    await setNumber(inspector(page).getByRole('spinbutton', { name: '크기 X' }), 0.45);
    const edited = (await state(page)).objects[0];
    expect(edited.position[2]).toBeCloseTo(0.654321, 6);
    expect(edited.rotation).not.toEqual(scaled.rotation);
    expect(edited.scale[0]).toBeCloseTo(0.45, 6);
    expect(edited.scale.slice(1)).toEqual(scaled.scale.slice(1));
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await state(page)).objects[0].scale).toEqual(scaled.scale);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await state(page)).objects[0].scale).toEqual(edited.scale);
    await toolbar(page).getByRole('button', { name: 'Snap' }).click();
    await page.keyboard.press('Control+d');
    await expect(status(page)).toContainText('6/64');
    await page.keyboard.press('Delete');
    await expect(status(page)).toContainText('5/64');
    await objects.first().click();
    await screenshot(page, 'editor-five');

    // Save reads the live camera on a later frame, so wait for orbit damping to settle.
    await expect.poll(async () => {
        const { camera } = await state(page);
        await frames(page);
        return cameraDelta(camera, (await state(page)).camera);
    }, { timeout: 15_000 }).toBeLessThanOrEqual(1e-12);
    const beforeSave = await state(page);
    await page.keyboard.press('Control+s');
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    const saved = await page.evaluate((id) => {
        const records: WorldRecord[] = JSON.parse(localStorage.getItem('pocketverse:mock:worlds')!);
        return records.find(({ world }) => world.worldId === id)!.world;
    }, beforeSave.worldId);
    expect({ ...saved, camera: beforeSave.camera }).toEqual(beforeSave);
    expect(cameraDelta(beforeSave.camera, saved.camera)).toBeLessThanOrEqual(1e-12);
    await page.reload();
    await expect(saveButton(page)).toBeEnabled();
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    const restored = await state(page);
    const { objects: savedObjects, camera: savedCamera, ...savedFields } = saved;
    const { objects: restoredObjects, camera: restoredCamera, ...restoredFields } = restored;
    expect(savedObjects).toHaveLength(restoredObjects.length);
    expect(restoredFields).toEqual(savedFields);
    const maxCameraDelta = cameraDelta(savedCamera, restoredCamera);
    expect(maxCameraDelta).toBeLessThanOrEqual(1e-4);
    const maxTransformDelta = transformDeltas(saved, restored);
    expect(Math.max(...Object.values(maxTransformDelta))).toBeLessThanOrEqual(1e-4);

    async function expectAssetConflict(recordScreenshot = false) {
        const confirm = page.getByRole('alertdialog', { name: '오브젝트를 삭제할까요?' });
        await confirm.getByRole('button', { name: '오브젝트 삭제' }).click();
        await expect(confirm.getByRole('alert')).toContainText('월드에서 사용 중인 오브젝트는 삭제할 수 없어요.');
        await expect(confirm.getByRole('link', { name: '오브젝트 전시장' })).toHaveAttribute('href', '/worlds/' + saved.worldId);
        if (recordScreenshot) await screenshot(page, 'asset-in-use');
        await confirm.getByRole('button', { name: '취소' }).click();
    }

    await editor(page).getByRole('button', { name: `${mockAssetName} 오브젝트 삭제` }).click();
    await expectAssetConflict(true);
    const renderer = await canvas(page).evaluate((element: HTMLCanvasElement) => {
        const gl = element.getContext('webgl2')!;
        const debug = gl.getExtension('WEBGL_debug_renderer_info')!;
        return String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
    });
    expect(renderer).toBeTruthy();
    expect(renderer).not.toMatch(/SwiftShader|llvmpipe|software|basic render/i);
    for (let visit = 1; visit <= 5; visit++) {
        await canvas(page).evaluate((element: HTMLCanvasElement) => {
            const scope = window as Window & { mockEditorContexts?: WebGL2RenderingContext[] };
            (scope.mockEditorContexts ??= []).push(element.getContext('webgl2')!);
        });
        await page.getByRole('link', { name: '목록으로' }).click();
        await expect(canvas(page)).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => {
            const scope = window as Window & { mockEditorContexts?: WebGL2RenderingContext[] };
            return scope.mockEditorContexts?.filter((gl) => gl.isContextLost()).length;
        })).toBe(visit);
        await page.getByRole('link', { name: '오브젝트 전시장' }).click();
        await expect(saveButton(page)).toBeEnabled();
    }
    await page.getByRole('navigation').getByRole('link', { name: '라이브러리' }).click();
    await page.getByRole('button', { name: `${mockAssetName} 오브젝트 삭제` }).click();
    await expectAssetConflict();
    await page.getByRole('link', { name: new RegExp(mockAssetName) }).click();
    await page.getByRole('main').getByRole('button', { name: '삭제', exact: true }).click();
    await expectAssetConflict();
    expect(errors).toEqual([]);
    await writeFile(join(evidenceDir, test.info().project.name + '-mock-world-restore.json'), JSON.stringify({
        renderer, beforeSave, saved, restored, maxTransformDelta, maxCameraDelta, releasedContexts: 5,
    }, null, 2) + '\n');
});

test('retries a Mock save failure and guards unsaved changes on navigation and beforeunload', async ({ page }) => {
    await page.goto('/worlds');
    await createWorld(page, '저장 확인 월드', '방');
    await page.goto(page.url() + '?mock=world-save-failure');
    await expect(saveButton(page)).toBeEnabled();
    const name = editor(page).getByRole('textbox', { name: '월드 이름' });
    await name.fill('저장 시도 월드');
    await saveButton(page).click();
    await expect(editor(page).getByText('저장 실패', { exact: true })).toBeVisible();
    await screenshot(page, 'save-error');
    await editor(page).getByRole('button', { name: '다시 시도' }).click();
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    await name.fill('아직 저장하지 않은 월드');
    await page.getByRole('link', { name: '목록으로' }).click();
    const confirm = page.getByRole('alertdialog', { name: '저장하지 않은 변경이 있어요' });
    await expect(confirm).toBeVisible();
    await screenshot(page, 'navigation-confirm');
    await confirm.getByRole('button', { name: '계속 편집' }).click();
    await expect(name).toHaveValue('아직 저장하지 않은 월드');
    const closed = page.waitForEvent('dialog');
    await page.close({ runBeforeUnload: true });
    const beforeUnload = await closed;
    expect(beforeUnload.type()).toBe('beforeunload');
    await beforeUnload.dismiss();
    await page.getByRole('link', { name: '목록으로' }).click();
    await confirm.getByRole('button', { name: '저장하지 않고 이동' }).click();
    await expect(page.getByRole('link', { name: '저장 시도 월드' })).toBeVisible();
    await expect(page.getByRole('link', { name: '아직 저장하지 않은 월드' })).toHaveCount(0);
});

test('reports a missing Asset when a different tab deletes an unsaved reference', async ({ page, context }) => {
    await page.goto('/worlds');
    await seedMockAsset(page);
    await createWorld(page, '초안 월드', '책상');
    await page.getByRole('button', { name: `${mockAssetName} 추가` }).click();
    await expect(status(page)).toContainText('1/64');
    const library = await context.newPage();
    await library.goto('/assets');
    await library.getByRole('button', { name: `${mockAssetName} 오브젝트 삭제` }).click();
    await library.getByRole('alertdialog').getByRole('button', { name: '오브젝트 삭제' }).click();
    await expect(library.getByRole('heading', { name: '아직 오브젝트가 없어요' })).toBeVisible();
    await library.close();
    await saveButton(page).click();
    await expect(editor(page).getByText('저장 실패', { exact: true })).toBeVisible();
    await expect(editor(page).getByText('다음 오브젝트의 원본을 찾을 수 없어요.', { exact: false })).toBeVisible();
    await expect(editor(page).getByText(mockAssetId, { exact: true })).toBeVisible();
    await screenshot(page, 'missing-asset-save');
    await toolbar(page).getByRole('button', { name: '삭제' }).click();
    await editor(page).getByRole('button', { name: '다시 시도' }).click();
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
});

test('applies world settings, history, visibility, locking, and camera focus', async ({ page }) => {
    await page.goto('/worlds');
    await seedMockAsset(page);
    await createWorld(page, '환경을 바꾸는 월드', '방');
    const settings = inspector(page);
    const tools = toolbar(page);
    const undo = tools.getByRole('button', { name: '실행 취소' });
    const redo = tools.getByRole('button', { name: '다시 실행' });
    await settings.getByRole('switch', { name: '그리드 표시' }).uncheck();
    await setNumber(settings.getByRole('spinbutton', { name: '그리드 간격 (m)' }), 0.25);
    await settings.getByRole('switch', { name: 'Snap' }).check();
    await setNumber(settings.getByRole('spinbutton', { name: '이동 간격 (m)' }), 0.2);
    await setNumber(settings.getByRole('spinbutton', { name: '회전 간격 (°)' }), 30);
    await setNumber(settings.getByRole('spinbutton', { name: '크기 간격' }), 0.05);
    await expect(undo).toBeDisabled();
    expect((await state(page)).settings).toMatchObject({
        grid: { visible: false, size: 0.25 }, snap: { enabled: true, translate: 0.2, rotateDeg: 30, scale: 0.05 },
    });
    const initialCamera = (await state(page)).camera;
    const environment = settings.getByRole('combobox', { name: '환경' });
    await environment.selectOption('env.desk');
    await expect(environment).toHaveValue('env.desk');
    expect((await state(page)).settings.background).toBe('#14121a');
    expect((await state(page)).camera).toEqual(initialCamera);
    await undo.click();
    await expect(environment).toHaveValue('env.room');
    await page.keyboard.press('Control+y');
    await expect(environment).toHaveValue('env.desk');
    await expect(redo).toBeDisabled();

    await page.getByRole('button', { name: `${mockAssetName} 추가` }).click();
    await expect(status(page)).toContainText('1/64');
    const first = (await state(page)).objects[0];
    await editor(page).getByRole('tab', { name: /계층/ }).click();
    const hierarchy = editor(page).getByRole('tabpanel', { name: /계층/ });
    await hierarchy.getByRole('button', { name: `${mockAssetName} 이름 변경` }).click();
    const rename = hierarchy.getByRole('textbox', { name: `${mockAssetName} 이름 바꾸기` });
    await rename.fill('첫 번째 장식');
    await rename.press('Enter');
    const select = hierarchy.getByRole('button', { name: '첫 번째 장식', exact: true });
    await expect(select).toBeVisible();
    await hierarchy.getByRole('button', { name: '첫 번째 장식 잠그기' }).click();
    await expect(settings.getByRole('switch', { name: '잠금' })).toBeChecked();
    await expect(settings.getByRole('spinbutton', { name: '위치 X' })).toBeDisabled();
    await expect(tools.getByRole('button', { name: '삭제' })).toBeDisabled();
    await page.keyboard.press('Delete');
    expect((await state(page)).objects[0]).toMatchObject({ instanceId: first.instanceId, locked: true });
    await screenshot(page, 'editor-locked');

    await settings.getByRole('switch', { name: '표시', exact: true }).click();
    await expect(select).toBeDisabled();
    await expect(settings.getByRole('heading', { name: '월드 설정' })).toBeVisible();
    await expect.poll(async () => (await state(page)).objects[0].visible).toBe(false);
    await undo.click();
    await expect(select).toBeEnabled();
    await redo.click();
    await expect(select).toBeDisabled();
    await hierarchy.getByRole('button', { name: '첫 번째 장식 표시하기' }).click();
    await select.click();
    await saveButton(page).click();
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    const cameraBeforeFocus = (await state(page)).camera;
    await page.keyboard.press('KeyF');
    const focused = (await state(page)).camera;
    expect(focused).not.toEqual(cameraBeforeFocus);
    expect(focused.position[2]).toBeGreaterThan(focused.target[2]);
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    await saveButton(page).click();
    await page.reload();
    await expect(saveButton(page)).toBeEnabled();
    expect(cameraDelta(focused, (await state(page)).camera)).toBeLessThanOrEqual(1e-4);
    expect((await state(page)).objects[0]).toMatchObject({ name: '첫 번째 장식', locked: true, visible: true });
    await expect(undo).toBeDisabled();
    await page.getByRole('link', { name: '목록으로' }).click();
    await expect(page.getByRole('link', { name: '환경을 바꾸는 월드' })).toBeVisible();
});

test('lists all failed instances and removes them only after the user chooses recovery', async ({ page }) => {
    await page.goto('/worlds');
    await seedMockAsset(page);
    await createWorld(page, '복구하는 월드', '전시장');
    await page.getByRole('button', { name: `${mockAssetName} 추가` }).click();
    await expect(status(page)).toContainText('1/64');
    await saveButton(page).click();
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    const head = (await state(page)).objects[0];
    const matchId = (await state(page)).worldId;
    await page.evaluate((id) => {
        const key = 'pocketverse:mock:worlds';
        const records: WorldRecord[] = JSON.parse(localStorage.getItem(key)!);
        const { world } = records.find((record) => record.world.worldId === id)!;
        const [valid] = world.objects;
        const mockMissingAssetId = crypto.randomUUID();
        for (const name of ['MOCK 빠진 화분', 'MOCK 빠진 조명']) {
            world.objects.push({ ...valid, assetId: mockMissingAssetId, instanceId: crypto.randomUUID(), name });
        }
        localStorage.setItem(key, JSON.stringify(records));
    }, matchId);
    let releasePly!: () => void;
    const pendingPly = new Promise<void>((resolve) => { releasePly = resolve; });
    const mockPlyPath = '**/mock-fixtures/*.ply';
    await page.route(mockPlyPath, async (route) => { await pendingPly; await route.continue(); });
    try {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(editor(page).getByText('3D 월드를 불러오는 중…')).toBeVisible();
        await screenshot(page, 'editor-loading');
    } finally {
        releasePly();
    }
    const missing = editor(page).getByRole('list', { name: '불러오지 못한 오브젝트' });
    await expect(missing.getByRole('listitem')).toHaveCount(2);
    await page.unroute(mockPlyPath);
    await expect(missing).toContainText('MOCK 빠진 화분');
    await expect(missing).toContainText('MOCK 빠진 조명');
    await expect(saveButton(page)).toBeDisabled();
    await screenshot(page, 'load-error');
    await editor(page).getByRole('region', { name: '뷰포트' }).getByRole('link', { name: '목록으로' }).click();
    await expect(page.getByText('전시장 · 오브젝트 3개')).toBeVisible();
    await page.getByRole('link', { name: '복구하는 월드' }).click();
    await expect(missing.getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: '빠진 오브젝트를 빼고 열기' }).click();
    await expect(status(page)).toContainText('1/64');
    await expect(editor(page).getByText('저장하지 않은 변경', { exact: true })).toBeVisible();
    expect((await state(page)).objects).toEqual([head]);
    await saveButton(page).click();
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    await page.reload();
    await expect(saveButton(page)).toBeEnabled();
    expect((await state(page)).objects).toEqual([head]);
});

test('blocks library additions and duplication at the 64 object limit', async ({ page }) => {
    await page.goto('/worlds');
    await seedMockAsset(page);
    await createWorld(page, '한도가 찬 월드', '방');
    const worldId = (await state(page)).worldId;
    await page.evaluate(({ id, assetId }) => {
        const key = 'pocketverse:mock:worlds';
        const records: WorldRecord[] = JSON.parse(localStorage.getItem(key)!);
        const { world } = records.find((record) => record.world.worldId === id)!;
        world.objects = Array.from({ length: 64 }, (_, index) => ({
            instanceId: crypto.randomUUID(), assetId, name: `MOCK 배치 ${index + 1}`,
            position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [0.25, 0.25, 0.25], visible: index === 0, locked: false,
        }));
        localStorage.setItem(key, JSON.stringify(records));
    }, { id: worldId, assetId: mockAssetId });
    await page.reload();
    await expect(saveButton(page)).toBeEnabled();
    await expect(status(page)).toContainText('64/64');
    await expect(editor(page).getByText('오브젝트가 64개에 도달했어요.', { exact: false })).toBeVisible();
    const add = editor(page).getByRole('button', { name: `${mockAssetName} 추가` });
    await expect(add).toBeDisabled();
    await screenshot(page, 'editor-limit');
    await editor(page).getByRole('tab', { name: /계층/ }).click();
    await editor(page).getByRole('button', { name: 'MOCK 배치 1', exact: true }).click();
    await expect(toolbar(page).getByRole('button', { name: '복제' })).toBeDisabled();
    await toolbar(page).getByRole('button', { name: '삭제' }).click();
    await expect(status(page)).toContainText('63/64');
    await editor(page).getByRole('tab', { name: '라이브러리' }).click();
    await expect(add).toBeEnabled();
});
