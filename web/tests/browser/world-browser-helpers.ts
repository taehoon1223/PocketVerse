import { expect, type Locator, type Page } from '@playwright/test';
import type { PNG } from 'pngjs';
import type { Vec3Tuple, WorldDocument } from '@pocketverse/engine';

export const editor = (page: Page) => page.getByRole('region', { name: '월드 에디터' });
export const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
export const toolbar = (page: Page) => page.getByRole('toolbar', { name: '월드 편집 도구' });
export const canvas = (page: Page) => page.getByLabel('월드 3D 뷰포트');
export const saveButton = (page: Page) => editor(page).getByRole('button', { name: '저장', exact: true });
export const status = (page: Page) => editor(page).locator('.editor-status');

export function changedPixels(visible: PNG, hidden: PNG) {
    expect([hidden.width, hidden.height]).toEqual([visible.width, visible.height]);
    let changed = 0;
    for (let i = 0; i < visible.data.length; i += 4) {
        const difference = Math.abs(visible.data[i] - hidden.data[i]) +
            Math.abs(visible.data[i + 1] - hidden.data[i + 1]) + Math.abs(visible.data[i + 2] - hidden.data[i + 2]);
        if (difference > 35) changed++;
    }
    return changed;
}

export const mockSession = {
    cookies: [],
    origins: [{ origin: 'http://127.0.0.1:5173',
        localStorage: [{ name: 'pocketverse:mock:session', value: 'mock-editor@example.test' }] }],
};

export async function createWorld(page: Page, name: string, environment: string) {
    await page.getByRole('button', { name: '새 월드' }).click();
    const dialog = page.getByRole('dialog', { name: '새 월드 만들기' });
    await dialog.getByLabel('월드 이름').fill(name);
    await dialog.getByRole('radio', { name: new RegExp(`^${environment}`) }).check();
    await dialog.getByRole('button', { name: '월드 만들기' }).click();
    await expect(page).toHaveURL(/\/worlds\/[a-f0-9-]+$/);
    // The first editor visit also downloads and initializes the PlayCanvas chunk.
    await expect(saveButton(page)).toBeEnabled({ timeout: 15_000 });
    await expect(editor(page).getByLabel('월드 이름')).toHaveValue(name);
    await expect(page.getByText('왼쪽 라이브러리에서 오브젝트를 추가해 보세요.')).toBeVisible();
}

export async function state(page: Page) {
    return page.evaluate(() => window.__pocketverseReadWorldForTest!());
}

export async function frames(page: Page) {
    await page.evaluate(() => new Promise<void>((resolve) => {
        let left = 5;
        function next() { if (--left === 0) resolve(); else requestAnimationFrame(next); }
        requestAnimationFrame(next);
    }));
}

export async function setNumber(field: Locator, value: number, key = 'Enter') {
    await field.fill(String(value));
    await field.press(key);
}

export async function pivot(page: Page, point: Vec3Tuple) {
    const { camera } = await state(page);
    const box = (await canvas(page).boundingBox())!;
    const normalize = (v: Vec3Tuple) => v.map((value) => value / Math.hypot(...v)) as Vec3Tuple;
    const cross = ([x, y, z]: Vec3Tuple, [a, b, c]: Vec3Tuple): Vec3Tuple => [y * c - z * b, z * a - x * c, x * b - y * a];
    const dot = ([x, y, z]: Vec3Tuple, [a, b, c]: Vec3Tuple) => x * a + y * b + z * c;
    const fromCamera = ([a, b, c]: Vec3Tuple): Vec3Tuple => [a - camera.position[0], b - camera.position[1], c - camera.position[2]];
    const forward = normalize(fromCamera(camera.target));
    const right = normalize(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);
    const delta = fromCamera(point);
    const pixels = box.height / (2 * Math.tan(camera.fovDeg * Math.PI / 360) * dot(delta, forward));
    return {
        x: box.x + box.width / 2 + pixels * dot(delta, right),
        y: box.y + box.height / 2 - pixels * dot(delta, up),
        unit: box.height / 720,
    };
}

export async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 12 });
    await page.mouse.up();
    await frames(page);
}

export function transformDeltas(before: WorldDocument, after: WorldDocument) {
    const differences = { position: 0, rotation: 0, scale: 0 };
    expect(after.objects.map(({ position, rotation, scale, ...object }) => object))
        .toEqual(before.objects.map(({ position, rotation, scale, ...object }) => object));
    for (const [index, object] of before.objects.entries()) {
        for (const key of ['position', 'rotation', 'scale'] as const) {
            differences[key] = Math.max(differences[key], ...object[key].map((value, axis) => Math.abs(value - after.objects[index][key][axis])));
        }
    }
    return differences;
}

export function cameraDelta(before: WorldDocument['camera'], after: WorldDocument['camera']) {
    expect(after.fovDeg).toBe(before.fovDeg);
    return Math.max(...(['position', 'target'] as const).flatMap((key) =>
        before[key].map((value, index) => Math.abs(value - after[key][index]))));
}
