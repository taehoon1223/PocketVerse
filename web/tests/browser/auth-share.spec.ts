import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { PNG } from 'pngjs';
import { assertHardwareWebGlRenderer } from '../../../scripts/tests/hardware-webgl.js';
import { evidenceDir } from '../../playwright.config';
import { cameraDelta, createWorld, drag, frames, mockSession, saveButton, state, toolbar } from './world-browser-helpers';

async function screenshot(page: Page, name: string) {
    const directory = join(evidenceDir, 'screenshots', test.info().project.name);
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: join(directory, 'phase4-' + name + '.png'), animations: 'disabled' });
}

async function login(page: Page) {
    await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
    await page.getByLabel('이메일', { exact: true }).fill('mock-editor@example.test');
    await page.getByLabel('비밀번호', { exact: true }).fill('mock-password');
    await page.getByRole('button', { name: '로그인', exact: true }).click();
}

function pixelChanges(before: Buffer, after: Buffer) {
    const a = PNG.sync.read(before).data;
    const b = PNG.sync.read(after).data;
    let changed = 0;
    for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 45) changed++;
    }
    return changed;
}

test('logs in, checks upload rights, shares the saved world with an anonymous viewer and revokes the link',
    async ({ page, context, browser, browserName }) => {
        if (browser.browserType().name() === 'chromium') await context.grantPermissions(['clipboard-write']);
        await page.goto('/?mock=success#create');
        await expect(page).toHaveURL(/\/login$/);
        await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
        await screenshot(page, 'login');
        await page.getByRole('link', { name: '이메일로 가입' }).click();
        await expect(page.getByRole('heading', { name: '가입' })).toBeVisible();
        await screenshot(page, 'signup');
        await page.getByRole('link', { name: '로그인', exact: true }).click();
        await login(page);
        await expect(page).toHaveURL(/\?mock=success#create$/);
        await expect(page.getByText('mock-editor', { exact: true })).toBeVisible();
        const png = new PNG({ width: 256, height: 256 });
        png.data.fill(180);
        const file = { name: 'mock-rights.png', mimeType: 'image/png', buffer: PNG.sync.write(png) };
        const rights = page.getByRole('checkbox', { name: '이 사진을 사용할 권리가 있어요' });
        const generate = page.getByRole('button', { name: '3D 오브젝트 만들기' });
        await page.getByLabel('사진 파일').setInputFiles(file);
        await expect(rights).toBeEnabled();
        await expect(generate).toBeDisabled();
        await rights.check();
        await expect(generate).toBeEnabled();
        await page.getByLabel('사진 파일').setInputFiles({ ...file, name: 'mock-rights-replacement.png' });
        await expect(rights).toBeEnabled();
        await expect(rights).not.toBeChecked();
        await expect(generate).toBeDisabled();
        await rights.check();
        await page.getByLabel('이름 선택').fill('MOCK 공유 소품');
        await generate.click();
        await expect(page.getByRole('link', { name: '360° 미리보기' })).toBeVisible({ timeout: 22_000 });
        await page.getByRole('link', { name: '라이브러리', exact: true }).first().click();
        await expect(page.getByRole('heading', { name: 'MOCK 공유 소품' })).toBeVisible();

        await page.getByRole('link', { name: '월드', exact: true }).click();
        await createWorld(page, '달빛 전시장', '전시장');
        await page.getByRole('button', { name: 'MOCK 공유 소품 추가' }).click();
        await expect(saveButton(page)).toBeEnabled();
        await toolbar(page).getByRole('button', { name: '포커스' }).click();
        const savedCamera = (await state(page)).camera;
        await saveButton(page).click();
        await expect(page.getByText('저장됨', { exact: true })).toBeVisible();
        await page.getByLabel('월드 이름').fill('저장하지 않은 이름');
        await page.getByRole('button', { name: '공유', exact: true }).click();
        const share = page.getByRole('dialog', { name: '월드 공유' });
        await expect(share).toContainText('변경을 공유하려면 먼저 저장해 주세요');
        await share.getByRole('button', { name: '링크 만들기' }).click();
        const link = await share.getByLabel('공유 링크').inputValue();
        expect(new URL(link).pathname).toMatch(/^\/s\/[a-zA-Z0-9_-]+$/);
        await page.evaluate(() => {
            // Observe the completed native write without relying on the shared Windows clipboard afterward.
            const write = navigator.clipboard.writeText.bind(navigator.clipboard);
            navigator.clipboard.writeText = async (value) => {
                await write(value);
                (window as Window & { mockCopiedShareLink?: string }).mockCopiedShareLink = value;
            };
        });
        await share.getByRole('button', { name: '링크 복사' }).click();
        await expect(share.getByRole('button', { name: '복사했어요' })).toBeVisible();
        expect(await page.evaluate(() =>
            (window as Window & { mockCopiedShareLink?: string }).mockCopiedShareLink)).toBe(link);
        await screenshot(page, 'share');

        const anonymousState = await context.storageState();
        for (const origin of anonymousState.origins) {
            origin.localStorage = origin.localStorage.filter(({ name }) => name !== 'pocketverse:mock:session');
        }
        const anonymous = await browser.newContext({ storageState: anonymousState, viewport: { width: 1440, height: 960 } });
        try {
            const viewer = await anonymous.newPage();
            let plyReads = 0;
            await viewer.route('**/mock-fixtures/*.ply', (route) => { plyReads++; return route.continue(); });
            await viewer.goto(link);
            await expect(viewer.getByRole('heading', { name: '달빛 전시장' })).toBeVisible();
            await expect(viewer.getByText('PocketVerse로 만든 미니월드')).toBeVisible();
            await expect(viewer.getByText('MOCK 데이터', { exact: true })).toBeVisible();
            await expect(viewer.getByRole('navigation')).toHaveCount(0);
            await expect(viewer.getByRole('region', { name: '월드 에디터' })).toHaveCount(0);
            await expect(viewer.getByRole('button', { name: '저장', exact: true })).toHaveCount(0);
            await expect(viewer.getByText(/드래그하여 회전/)).toBeVisible();
            expect(plyReads).toBe(1);
            const canvas = viewer.getByLabel('공유 월드 3D 뷰어');
            const renderer = await canvas.evaluate((element: HTMLCanvasElement) => {
                const gl = element.getContext('webgl2')!;
                const debug = gl.getExtension('WEBGL_debug_renderer_info')!;
                (window as Window & { mockSharedContext?: WebGL2RenderingContext }).mockSharedContext = gl;
                return String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
            });
            assertHardwareWebGlRenderer(renderer, browserName);
            await frames(viewer);
            const initial = await canvas.screenshot();
            const pixels = PNG.sync.read(initial);
            const colors = new Set<string>();
            for (let i = 0; i < pixels.data.length; i += 4) colors.add(pixels.data.subarray(i, i + 3).toString('hex'));
            expect(colors.size).toBeGreaterThan(100);
            await screenshot(viewer, 'viewer');
            const bounds = (await canvas.boundingBox())!;
            const x = bounds.x + bounds.width / 2;
            const y = bounds.y + bounds.height / 2;
            const beforePan = (await state(viewer)).camera;
            expect(cameraDelta(savedCamera, beforePan)).toBeLessThanOrEqual(1e-4);
            await viewer.mouse.click(x, y);
            await viewer.mouse.move(x, y);
            await viewer.mouse.down({ button: 'middle' });
            await viewer.mouse.move(x + 55, y + 40, { steps: 8 });
            await viewer.mouse.up({ button: 'middle' });
            await frames(viewer);
            const panCameraDelta = cameraDelta(beforePan, (await state(viewer)).camera);
            expect(panCameraDelta).toBeLessThanOrEqual(1e-4);
            await drag(viewer, x, y, 160, 65);
            await expect.poll(async () => pixelChanges(initial, await canvas.screenshot())).toBeGreaterThan(1_000);
            const orbited = await canvas.screenshot();
            await viewer.mouse.wheel(0, -500);
            await expect.poll(async () => pixelChanges(orbited, await canvas.screenshot())).toBeGreaterThan(1_000);
            await viewer.getByRole('link', { name: 'PocketVerse 홈' }).click();
            await expect(viewer).toHaveURL(/\/login$/);
            await expect.poll(() => viewer.evaluate(() =>
                (window as Window & { mockSharedContext?: WebGL2RenderingContext }).mockSharedContext?.isContextLost())).toBe(true);
            await writeFile(join(evidenceDir, test.info().project.name + '-mock-viewer-webgl.json'), JSON.stringify({ renderer, colors: colors.size, panCameraDelta, savedCamera }, null, 2));
        } finally {
            await anonymous.close();
        }

        await share.getByRole('button', { name: '링크 폐기' }).click();
        await expect(share.getByLabel('공유 링크')).toHaveCount(0);
        await share.getByRole('button', { name: '닫기' }).click();
        page.once('dialog', (dialog) => dialog.accept());
        await page.getByRole('button', { name: '로그아웃' }).click();
        await expect(page).toHaveURL(/\/login$/);
        await page.goto(link);
        await expect(page.getByRole('heading', { name: '링크가 없거나 더 이상 공유되지 않아요' })).toBeVisible();
        await screenshot(page, 'revoked');
    });

test.describe('authenticated Mock failure cases', () => {
    test.use({ storageState: mockSession });

    test('warns before a 401, logs in again and restores the original editor URL', async ({ page }) => {
        await page.goto('/worlds');
        await createWorld(page, '저장된 월드', '방');
        const url = page.url() + '?mock=world-save-unauthorized#editor';
        await page.goto(url);
        await expect(saveButton(page)).toBeEnabled();
        await page.getByLabel('월드 이름').fill('세션 만료 전에 바꾼 이름');
        const warning = page.waitForEvent('dialog');
        await Promise.all([saveButton(page).click(), warning.then(async (dialog) => {
            expect(dialog.type()).toBe('alert');
            expect(dialog.message()).toContain('저장하지 않은 월드 변경');
            await dialog.accept();
        })]);
        await expect(page).toHaveURL(/\/login$/);
        await expect(page.getByRole('alert')).toContainText('다시 로그인해 주세요');
        await screenshot(page, 'unauthorized');
        await login(page);
        await expect(page).toHaveURL(url);
        await expect(page.getByLabel('월드 이름')).toHaveValue('저장된 월드');
    });

    test('keeps edits on conflict until the user confirms reloading the latest world', async ({ page }) => {
        await page.goto('/worlds');
        await createWorld(page, '저장된 월드', '방');
        await page.goto(page.url() + '?mock=world-conflict');
        await expect(saveButton(page)).toBeEnabled();
        await page.getByLabel('월드 이름').fill('저장하지 않은 이름');
        await saveButton(page).click();
        await expect(page.getByRole('alert')).toContainText('다른 곳에서 먼저 저장됐어요');
        await expect(saveButton(page)).toBeDisabled();
        await screenshot(page, 'conflict');
        const reload = page.getByRole('button', { name: '최신으로 다시 불러오기' });
        const prompt = page.getByRole('alertdialog', { name: '최신 월드를 불러올까요?' });
        await reload.click();
        await expect(prompt).toContainText('저장하지 않은 변경이 사라져요');
        await prompt.getByRole('button', { name: '계속 편집' }).click();
        await expect(page.getByLabel('월드 이름')).toHaveValue('저장하지 않은 이름');
        await reload.click();
        await prompt.getByRole('button', { name: '변경 버리고 불러오기' }).click();
        await expect(page.getByLabel('월드 이름')).toHaveValue('저장된 월드');
        await expect(saveButton(page)).toBeEnabled();
        await saveButton(page).click();
        await expect(page.getByText('저장됨', { exact: true })).toBeVisible();
    });
});
