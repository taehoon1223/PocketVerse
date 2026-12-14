import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Page, type Response } from '@playwright/test';
import { test } from './hardware-test.js';
import type { WorldDocument } from '@pocketverse/engine';
import { dataDir, evidenceDir } from '../../playwright.config';
import type { AssetDetail, GpuStatus, WorldRecord } from '../../src/contracts';
import { cameraDelta, canvas, createWorld, drag, editor, frames, inspector, pivot, saveButton, setNumber, state, status, toolbar, transformDeltas } from './world-browser-helpers';

const api = '/api/v1';
const assetDirectory = join(dataDir, 'storage', 'assets', 'local');
const worldDirectory = join(dataDir, 'storage', 'worlds', 'local');
const screenshotDirectory = join(evidenceDir, 'screenshots');
const limit = 1e-4;
const environments = [['env.room', '방'], ['env.desk', '책상'], ['env.gallery', '전시장']] as const;
const worldPath = (id: string) => '/worlds/' + id;
const listed = (name: string) => 'P3-INT ' + name;

type GeneratedAsset = { name: string; assetId: string; jobId: string; status: 'succeeded' };

test.use({ viewport: { width: 1920, height: 1080 }, actionTimeout: 15_000 });

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
    const response = await request.get(api + path);
    expect(response.status(), path).toBe(200);
    return response.json() as Promise<T>;
}

async function writeEvidence(name: string, data: unknown) {
    await writeFile(join(evidenceDir, name + '.json'), JSON.stringify(data, null, 2) + '\n');
}

function screenshot(page: Page, name: string) {
    return page.screenshot({ path: join(screenshotDirectory, name + '.png'), animations: 'disabled', fullPage: true });
}

async function realEditor(page: Page) {
    await expect(page.getByText('MOCK 데이터', { exact: true })).toHaveCount(0);
    await expect(saveButton(page)).toBeEnabled();
    await expect.poll(() => page.evaluate(() => typeof window.__pocketverseReadWorldForTest)).toBe('function');
}

async function save(page: Page, id: string) {
    const written = page.waitForResponse((response) => matches(response, 'PUT', worldPath(id)));
    await saveButton(page).click();
    expect((await written).status()).toBe(200);
    await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
}

function matches(response: Response, method: string, path: string) {
    return response.request().method() === method && new URL(response.url()).pathname === api + path;
}

function compare(before: WorldDocument, after: WorldDocument, compareCamera = false) {
    const { objects: beforeObjects, camera: beforeCamera, ...beforeFields } = before;
    const { objects: afterObjects, camera: afterCamera, ...afterFields } = after;
    expect(afterObjects).toHaveLength(beforeObjects.length);
    expect(afterFields).toEqual(beforeFields);
    const deltas = transformDeltas(before, after);
    expect(Math.max(...Object.values(deltas))).toBeLessThanOrEqual(limit);
    const camera = compareCamera ? cameraDelta(beforeCamera, afterCamera) : undefined;
    if (camera !== undefined) expect(camera).toBeLessThanOrEqual(limit);
    return { ...deltas, camera };
}

async function diskRecord(id: string): Promise<WorldRecord> {
    return JSON.parse(await readFile(join(worldDirectory, id + '.json'), 'utf8')) as WorldRecord;
}

async function addAsset(page: Page, asset: GeneratedAsset, count: number) {
    await editor(page).getByRole('button', { name: asset.name + ' 추가', exact: true }).click();
    await expect(status(page)).toContainText(`${count}/64`);
    await expect(saveButton(page)).toBeEnabled();
}

test('real-worlds: real assets, editing, restore, recovery, WebGL release and referential integrity', async ({ page }) => {
    test.setTimeout(360_000);
    await mkdir(screenshotDirectory, { recursive: true });
    const generation: GeneratedAsset[] = JSON.parse(await readFile(join(evidenceDir, 'asset-generation.json'), 'utf8'));
    expect(generation).toHaveLength(6);
    for (const row of generation) {
        expect(row.status).toBe('succeeded');
        const detail = await get<AssetDetail>(page.request, '/assets/' + row.assetId);
        expect(detail.asset).toMatchObject({ assetId: row.assetId, name: row.name, source: { quality: 'medium' }, ply: { gaussianCount: 65536 } });
    }
    const assets = generation.slice(0, 5);
    const reference = generation[5];
    const owner = await get<GpuStatus>(page.request, '/system/gpu');
    expect(owner.worker.state).toBe('ready');
    const retained: WorldDocument[] = [];
    const temporary = new Set<string>();
    const journal = { retainedWorldIds: [] as string[], removedWorldIds: [] as string[], removedAssetId: null as string | null };
    let keepEnvironments = false;

    try {
        await test.step('create and save the three populated environments', async () => {
            const observations = [];
            await page.goto('/worlds');
            await expect(page.getByText('MOCK 데이터', { exact: true })).toHaveCount(0);
            for (const [environmentId, label] of environments) {
                const name = listed(label);
                await createWorld(page, name, label);
                await realEditor(page);
                const id = (await state(page)).worldId;
                temporary.add(id);
                for (const [index, asset] of assets.entries()) await addAsset(page, asset, index + 1);
                await expect(status(page)).toContainText('327,680');
                const world = await state(page);
                expect(world.environmentId).toBe(environmentId);
                expect(world.objects.map(({ assetId }) => assetId)).toEqual(assets.map(({ assetId }) => assetId));
                expect(new Set(world.objects.map(({ position }) => position.join(','))).size).toBe(5);
                await save(page, id);
                await page.keyboard.press('Escape');
                await frames(page);
                const device = await canvas(page).evaluate((element: HTMLCanvasElement) => {
                    const gl = element.getContext('webgl2')!;
                    const info = gl.getExtension('WEBGL_debug_renderer_info')!;
                    return { renderer: String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)), width: gl.drawingBufferWidth, height: gl.drawingBufferHeight };
                });
                expect(device.renderer).toMatch(/RTX 5060/);
                const hud = status(page).locator('span').filter({ hasText: /^FPS/ });
                await expect(hud).toContainText(/FPS\s+[1-9]\d*/);
                const fps = [];
                for (let sample = 0; sample < 6; sample++) {
                    fps.push(Number(await hud.locator('b').textContent()));
                    await page.waitForTimeout(270);
                }
                const saved = (await get<WorldRecord>(page.request, worldPath(id))).world;
                retained.push(saved);
                observations.push({ environmentId, world: saved, device, fps, viewport: page.viewportSize() });
                await screenshot(page, 'real-' + environmentId);
                await page.getByRole('link', { name: '목록으로' }).click();
                await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
            }
            await screenshot(page, 'real-world-list');
            await writeEvidence('real-editor-environments', observations);
        });

        const gallery = retained[2];
        const created = await page.request.post(api + '/worlds', { data: { name: listed('편집 검증'), environmentId: gallery.environmentId } });
        expect(created.status()).toBe(201);
        const copy = await created.json() as WorldRecord;
        const editId = copy.world.worldId;
        temporary.add(editId);
        const initial = { ...gallery, worldId: editId, name: copy.world.name };
        expect((await page.request.put(api + worldPath(editId), { data: initial })).status()).toBe(200);
        await page.goto(worldPath(editId));
        await realEditor(page);

        await test.step('edit with three gizmos, Inspector, duplicate, delete, visibility, lock and environment', async () => {
            const before = await state(page);
            const snapshots = [{ edit: 'start', document: before }];
            const undo = toolbar(page).getByRole('button', { name: '실행 취소' });
            const redo = toolbar(page).getByRole('button', { name: '다시 실행' });
            const addSnapshot = async (edit: string) => {
                const document = await state(page);
                expect(document, edit).not.toEqual(snapshots.at(-1)!.document);
                snapshots.push({ edit, document });
                return document;
            };
            await editor(page).getByRole('tab', { name: /계층/ }).click();
            const first = editor(page).getByRole('tabpanel', { name: /계층/ }).getByRole('button', { name: assets[0].name, exact: true });
            await first.click();
            await expect(undo).toBeDisabled();
            await page.keyboard.press('KeyW');
            await frames(page);
            let point = await pivot(page, before.objects[0].position);
            await drag(page, point.x + 45 * point.unit, point.y, 57 * point.unit, 0);
            const moved = await addSnapshot('translate gizmo');
            expect(moved.objects[0].position[0]).toBeGreaterThan(before.objects[0].position[0] + 0.1);

            await page.keyboard.press('KeyE');
            await frames(page);
            point = await pivot(page, moved.objects[0].position);
            await drag(page, point.x, point.y, 60 * point.unit, 40 * point.unit);
            const rotated = await addSnapshot('rotate gizmo');
            expect(rotated.objects[0].rotation).not.toEqual(moved.objects[0].rotation);

            await page.keyboard.press('KeyR');
            await frames(page);
            await drag(page, point.x, point.y, 46 * point.unit, -46 * point.unit);
            const scaled = await addSnapshot('scale gizmo');
            expect(scaled.objects[0].scale).not.toEqual(rotated.objects[0].scale);

            const y = inspector(page).getByRole('spinbutton', { name: '위치 Y' });
            await setNumber(y, 1.201762);
            await expect(y).toHaveValue('1.202');
            const edited = await addSnapshot('Inspector high-precision position');
            expect(edited.objects[0].position[1]).toBe(1.201762);
            await y.focus();
            await y.press('Tab');
            compare(edited, await state(page));
            await undo.click();
            await expect(saveButton(page)).toBeEnabled();
            compare(scaled, await state(page));
            await redo.click();
            await expect(saveButton(page)).toBeEnabled();
            compare(edited, await state(page));

            await toolbar(page).getByRole('button', { name: '복제' }).click();
            await expect(status(page)).toContainText('6/64');
            await expect(saveButton(page)).toBeEnabled();
            const duplicated = await addSnapshot('duplicate');
            expect(duplicated.objects[5].assetId).toBe(assets[0].assetId);
            await toolbar(page).getByRole('button', { name: '삭제' }).click();
            await expect(status(page)).toContainText('5/64');
            await addSnapshot('delete duplicate');

            await first.click();
            await inspector(page).getByRole('switch', { name: '표시', exact: true }).click();
            expect((await addSnapshot('hide')).objects[0].visible).toBe(false);
            await editor(page).getByRole('button', { name: assets[0].name + ' 표시하기', exact: true }).click();
            expect((await addSnapshot('show')).objects[0].visible).toBe(true);
            await first.click();
            await inspector(page).getByRole('switch', { name: '잠금' }).check();
            await expect(y).toBeDisabled();
            await expect(toolbar(page).getByRole('button', { name: '삭제' })).toBeDisabled();
            expect((await addSnapshot('lock')).objects[0].locked).toBe(true);
            await first.click();
            await page.keyboard.press('Escape');
            await inspector(page).getByRole('combobox', { name: '환경' }).selectOption('env.room');
            const last = await addSnapshot('change environment');
            expect(last.environmentId).toBe('env.room');
            await screenshot(page, 'real-edit-final');

            const undoDocuments = [];
            for (let i = snapshots.length - 2; i >= 0; i--) {
                await undo.click();
                await expect(saveButton(page)).toBeEnabled();
                const actual = await state(page);
                undoDocuments.push({ document: actual, delta: compare(snapshots[i].document, actual) });
            }
            await expect(undo).toBeDisabled();
            const redoDocuments = [];
            for (const expected of snapshots.slice(1)) {
                await redo.click();
                await expect(saveButton(page)).toBeEnabled();
                const actual = await state(page);
                redoDocuments.push({ document: actual, delta: compare(expected.document, actual) });
            }
            await expect(redo).toBeDisabled();
            await writeEvidence('real-edit-history', { snapshots, undo: undoDocuments, redo: redoDocuments });
        });

        await test.step('compare the editor, real HTTP document, disk and restored editor', async () => {
            const before = await state(page);
            await save(page, editId);
            const record = await get<WorldRecord>(page.request, worldPath(editId));
            const disk = await diskRecord(editId);
            expect(disk).toEqual(record);
            const savedDelta = compare(before, record.world, true);
            await page.reload();
            await realEditor(page);
            await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
            const restored = await state(page);
            const restoredDelta = compare(before, restored, true);
            await writeEvidence('real-world-restore', { before, record, disk, restored, savedDelta, restoredDelta });
        });

        await test.step('expose a disk-prepared missing Asset and save only the recovered document', async () => {
            const worldId = randomUUID();
            const missing = { ...gallery.objects[4], name: listed('없는 원본'), assetId: randomUUID() };
            const now = new Date().toISOString();
            const prepared: Pick<WorldRecord, 'createdAt' | 'updatedAt' | 'world'> = { createdAt: now, updatedAt: now, world: {
                ...gallery, worldId, name: listed('불러오기 복구'), objects: [gallery.objects[0], missing],
            } };
            const path = join(worldDirectory, worldId + '.json');
            await writeFile(path, JSON.stringify(prepared), { flag: 'wx' });
            temporary.add(worldId);
            const found = await get<WorldRecord>(page.request, worldPath(worldId));
            expect(found.world).toEqual(prepared.world);
            expect(Date.parse(found.createdAt)).toBe(Date.parse(now));
            expect(Date.parse(found.updatedAt)).toBe(Date.parse(now));
            expect((await page.request.get(api + '/assets/' + missing.assetId)).status()).toBe(404);
            await page.goto(worldPath(worldId));
            const notice = editor(page).getByRole('list', { name: '불러오지 못한 오브젝트' });
            await expect(notice.getByRole('listitem')).toHaveCount(1);
            await expect(notice).toContainText(missing.name);
            await expect(notice).toContainText(missing.assetId);
            await screenshot(page, 'real-world-missing');
            await page.getByRole('button', { name: '빠진 오브젝트를 빼고 열기' }).click();
            await realEditor(page);
            await expect(editor(page).getByText('저장하지 않은 변경', { exact: true })).toBeVisible();
            expect((await diskRecord(worldId)).world.objects).toHaveLength(2);
            await save(page, worldId);
            const recovered = await get<WorldRecord>(page.request, worldPath(worldId));
            expect(recovered.world.objects).toEqual([gallery.objects[0]]);
            expect(await diskRecord(worldId)).toEqual(recovered);
            await writeEvidence('real-world-recovery', { preparedPath: path, prepared, recovered });
        });

        await test.step('release five WebGL contexts on editor to list transitions', async () => {
            await page.goto(worldPath(gallery.worldId));
            await realEditor(page);
            const released = [];
            for (let visit = 1; visit <= 5; visit++) {
                await canvas(page).evaluate((element: HTMLCanvasElement) => {
                    const scope = window as Window & { realWorldContexts?: WebGL2RenderingContext[] };
                    (scope.realWorldContexts ??= []).push(element.getContext('webgl2')!);
                });
                await page.getByRole('link', { name: '목록으로' }).click();
                await expect(canvas(page)).toHaveCount(0);
                const count = () => page.evaluate(() => (window as Window & { realWorldContexts?: WebGL2RenderingContext[] })
                    .realWorldContexts?.filter((context) => context.isContextLost()).length ?? 0);
                await expect.poll(count).toBe(visit);
                released.push(await count());
                await page.getByRole('link', { name: gallery.name, exact: true }).click();
                await realEditor(page);
            }
            await writeEvidence('real-world-webgl', { worldId: gallery.worldId, released });
        });

        await test.step('block deletion of the sixth real Asset until the World stops referencing it', async () => {
            await page.goto('/worlds');
            const name = listed('참조 무결성');
            await createWorld(page, name, '방');
            await realEditor(page);
            const id = (await state(page)).worldId;
            temporary.add(id);
            await addAsset(page, reference, 1);
            await save(page, id);
            const library = page.getByRole('navigation').getByRole('link', { name: '라이브러리' });
            await library.click();
            const remove = page.getByRole('button', { name: reference.name + ' 오브젝트 삭제', exact: true });
            await remove.click();
            const dialog = page.getByRole('alertdialog');
            const assetPath = '/assets/' + reference.assetId;
            const disk = join(assetDirectory, reference.assetId);
            const rejected = page.waitForResponse((response) => matches(response, 'DELETE', assetPath));
            await dialog.getByRole('button', { name: '오브젝트 삭제' }).click();
            const conflict = await rejected;
            expect(conflict.status()).toBe(409);
            const error = await conflict.json();
            expect(error.error).toMatchObject({ code: 'ASSET_IN_USE', details: { worlds: [{ worldId: id, name }] } });
            expect((await stat(disk)).isDirectory()).toBe(true);
            const using = dialog.getByRole('link', { name, exact: true });
            await expect(using).toHaveAttribute('href', worldPath(id));
            await screenshot(page, 'real-asset-in-use');
            await using.click();
            await realEditor(page);
            await editor(page).getByRole('tab', { name: /계층/ }).click();
            await editor(page).getByRole('button', { name: reference.name, exact: true }).click();
            await toolbar(page).getByRole('button', { name: '삭제' }).click();
            await expect(status(page)).toContainText('0/64');
            await save(page, id);
            await library.click();
            await remove.click();
            const accepted = page.waitForResponse((response) => matches(response, 'DELETE', assetPath));
            await dialog.getByRole('button', { name: '오브젝트 삭제' }).click();
            expect((await accepted).status()).toBe(204);
            journal.removedAssetId = reference.assetId;
            await expect(remove).toHaveCount(0);
            await expect(stat(disk)).rejects.toMatchObject({ code: 'ENOENT' });
            expect((await page.request.get(api + assetPath)).status()).toBe(404);
            await writeEvidence('real-reference-integrity', { assetId: reference.assetId, worldId: id, conflict: error, deleted: 204, disk });
        });

        expect((await get<GpuStatus>(page.request, '/system/gpu')).worker.state).toBe('ready');
        keepEnvironments = true;
    } finally {
        if (keepEnvironments) for (const world of retained) {
            temporary.delete(world.worldId);
            journal.retainedWorldIds.push(world.worldId);
        }
        for (const id of temporary) {
            const response = await page.request.delete(api + worldPath(id));
            if (response.status() === 204) journal.removedWorldIds.push(id);
            expect(response.status(), `remove temporary world ${id}`).toBe(204);
        }
        await writeEvidence('real-world-cleanup', journal);
    }
});
