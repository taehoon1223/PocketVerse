import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { PNG } from 'pngjs';
import { evidenceDir } from '../../playwright.config';
import { mockSession } from './world-browser-helpers';

test.use({ storageState: mockSession });

const fixtureName = 'mock-ceramic-orbit.png';

function mockPhoto() {
    const png = new PNG({ width: 640, height: 480 });
    for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
            const sphere = ((x - 325) / 107) ** 2 + ((y - 209) / 116) ** 2;
            const stand = ((x - 320) / 176) ** 2 + ((y - 352) / 34) ** 2 < 1;
            const paper = 1 - Math.hypot(x - 270, y - 160) / 620;
            const light = sphere < 1 ? 0.55 + 0.45 * Math.sqrt(1 - sphere) + (320 - x) / 510 : 0;
            const stripe = sphere < 1 && (Math.floor((y + (x - 325) ** 2 / 360) / 21) % 5 === 0);
            const tint = stripe ? [181, 99, 166] : [244, 178, 143];
            const channels = sphere < 1 ? tint.map((value) => value * light)
                : stand ? [107, 74, 126] : [36 + 56 * paper, 23 + 38 * paper, 56 + 57 * paper];
            const offset = (y * png.width + x) * 4;
            png.data.set([...channels, 255], offset);
        }
    }
    return { name: fixtureName, mimeType: 'image/png', buffer: PNG.sync.write(png) };
}

const fixture = mockPhoto();

async function screenshot(page: Page, name: string) {
    const screenshotDir = join(evidenceDir, 'screenshots', test.info().project.name);
    await mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, name + '.png'), fullPage: true, animations: 'disabled' });
}

async function generate(page: Page, path: string, name: string, useDrop = false) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('MOCK 데이터', { exact: true })).toBeVisible();
    if (useDrop) {
        const data = await page.evaluateHandle(({ name, base64 }) => {
            const transfer = new DataTransfer();
            transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type: 'image/png' }));
            return transfer;
        }, { name: fixture.name, base64: fixture.buffer.toString('base64') });
        await page.locator('.dropzone').dispatchEvent('drop', { dataTransfer: data });
        await data.dispose();
    } else {
        await page.getByLabel('사진 파일').setInputFiles(fixture);
    }
    await expect(page.getByAltText('업로드할 사진 미리보기')).toBeVisible();
    await page.getByLabel('이름 선택').fill(name);
    await page.getByLabel('시드 선택').fill('42');
    await page.getByRole('checkbox', { name: '이 사진을 사용할 권리가 있어요' }).check();
    if (useDrop) await screenshot(page, '01-create-uploaded');
    await page.getByRole('button', { name: '3D 오브젝트 만들기' }).click();
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]+$/);
    await expect(page.getByText('MOCK 데이터', { exact: true })).toBeVisible();
}

function changedPixels(a: PNG, b: PNG) {
    let count = 0;
    for (let index = 0; index < a.data.length; index += 4) {
        if (Math.abs(a.data[index] - b.data[index]) + Math.abs(a.data[index + 1] - b.data[index + 1]) +
            Math.abs(a.data[index + 2] - b.data[index + 2]) > 45) count++;
    }
    return count;
}

test('renders the uploaded object on hardware and releases five WebGL contexts on library navigation', async ({ page }) => {
    await page.goto('/assets', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '아직 오브젝트가 없어요' })).toBeVisible();
    await screenshot(page, '04-library-empty');
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '이미지 업로드' })).toBeVisible();
    await screenshot(page, '01-create-empty');
    await generate(page, '/', '달빛 세라믹', true);
    await expect(page.getByText('1번째')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: '생성 진행 상태' })).toBeVisible();
    await expect(page.locator('[aria-current="step"]')).toHaveText('샘플링', { timeout: 12_000 });
    await screenshot(page, '02-job-running');
    const openPreview = page.getByRole('link', { name: '360° 미리보기' });
    await expect(openPreview).toBeVisible({ timeout: 18_000 });
    await expect(page.getByText('작업 대기 중', { exact: true })).toBeVisible();
    await screenshot(page, '02-job-completed');
    await openPreview.click();
    await expect(page.getByText('MOCK 데이터', { exact: true })).toBeVisible();
    await expect(page.getByText('65,536', { exact: true })).toBeVisible();
    await expect(page.getByText('4.5 MB', { exact: true })).toBeVisible();
    await expect(page.getByText('42', { exact: true })).toBeVisible();
    await expect(page.getByAltText('생성에 사용한 사진')).toBeVisible();
    const canvas = page.getByLabel('3D 오브젝트 보기');
    const stopAuto = page.getByRole('button', { name: '자동 회전 멈추기' });
    const startAuto = page.getByRole('button', { name: '자동 회전 시작' });
    await expect(stopAuto).toBeVisible();
    const renderer = await canvas.evaluate((element: HTMLCanvasElement) => {
        const gl = element.getContext('webgl2')!;
        const debug = gl.getExtension('WEBGL_debug_renderer_info')!;
        return String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
    });
    expect(renderer).toBeTruthy();
    expect(renderer).not.toMatch(/SwiftShader|llvmpipe|software|basic render/i);

    let rendered!: PNG;
    let objectPixels = 0;
    await expect.poll(async () => {
        rendered = PNG.sync.read(await canvas.screenshot());
        objectPixels = 0;
        for (let y = 70; y < rendered.height - 70; y++) {
            for (let x = 25; x < rendered.width - 25; x++) {
                const offset = (y * rendered.width + x) * 4;
                if (Math.max(rendered.data[offset], rendered.data[offset + 1], rendered.data[offset + 2]) > 100) objectPixels++;
            }
        }
        return objectPixels;
    }).toBeGreaterThan(1000);
    let autoChangedPixels = 0;
    await expect.poll(async () => {
        autoChangedPixels = changedPixels(rendered, PNG.sync.read(await canvas.screenshot()));
        return autoChangedPixels;
    }).toBeGreaterThan(1000);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(startAuto).toBeVisible();
    const beforeDrag = PNG.sync.read(await canvas.screenshot());
    await page.mouse.move(box.x + box.width / 2 + 95, box.y + box.height / 2, { steps: 12 });
    // Camera controls sample pressed buttons and pointer deltas at frame boundaries.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.mouse.up();
    await expect(startAuto).toBeVisible();
    let dragChangedPixels = 0;
    await expect.poll(async () => {
        dragChangedPixels = changedPixels(beforeDrag, PNG.sync.read(await canvas.screenshot()));
        return dragChangedPixels;
    }).toBeGreaterThan(1000);
    await screenshot(page, '03-preview');

    for (let visit = 0; visit < 5; visit++) {
        await expect(visit === 0 ? startAuto : stopAuto).toBeVisible();
        await canvas.evaluate((element: HTMLCanvasElement) => {
            const scope = window as Window & { mockContexts?: WebGL2RenderingContext[] };
            (scope.mockContexts ??= []).push(element.getContext('webgl2')!);
        });
        await page.getByRole('main').getByRole('link', { name: '라이브러리', exact: true }).click();
        await expect(page).toHaveURL(/\/assets$/);
        await expect(canvas).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => {
            const scope = window as Window & { mockContexts?: WebGL2RenderingContext[] };
            return scope.mockContexts?.filter((gl) => gl.isContextLost()).length ?? 0;
        })).toBe(visit + 1);
        const assetLink = page.getByRole('link', { name: /달빛 세라믹/ });
        await expect(assetLink).toBeVisible();
        if (visit === 0) await screenshot(page, '04-library');
        await assetLink.click();
    }
    await writeFile(join(evidenceDir, test.info().project.name + '-mock-webgl-evidence.json'), JSON.stringify({
        renderer, canvasWidth: rendered.width, canvasHeight: rendered.height,
        objectPixels, autoChangedPixels, dragChangedPixels, releasedContexts: 5,
    }, null, 2) + '\n');

    await page.getByRole('button', { name: '이름 변경' }).click();
    await page.getByLabel('오브젝트 이름').fill('달빛 소품');
    await page.getByRole('button', { name: '저장' }).click();
    await expect(page.getByRole('heading', { name: '달빛 소품' })).toBeVisible();
    await page.route('**/mock-fixtures/*.ply', (route) => route.fulfill({ body: 'not a PLY', contentType: 'application/octet-stream' }));
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('3D 오브젝트를 불러오지 못했어요');
    await screenshot(page, '03-preview-ply-error');
    await page.unroute('**/mock-fixtures/*.ply');
    await page.getByRole('button', { name: '다시 불러오기' }).click();
    await expect(stopAuto).toBeVisible();
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: '취소' }).click();
    await expect(page.getByRole('heading', { name: '달빛 소품' })).toBeVisible();
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    await confirm.getByRole('button', { name: '오브젝트 삭제' }).click();
    await expect(page.getByRole('heading', { name: '아직 오브젝트가 없어요' })).toBeVisible();
});

test('maps Mock GPU OOM to Korean and restores the upload draft for retry', async ({ page }) => {
    await generate(page, '/?mock=oom', '실패 경로 픽스처');
    await expect(page.getByRole('alert')).toContainText('GPU 메모리가 부족해', { timeout: 15_000 });
    await expect(page.getByRole('link', { name: '360° 미리보기' })).toHaveCount(0);
    await screenshot(page, '02-job-failed');
    await page.getByRole('button', { name: '다시 시도' }).click();
    await expect(page.getByLabel('이름 선택')).toHaveValue('실패 경로 픽스처');
    await expect(page.getByAltText('업로드할 사진 미리보기')).toBeVisible();
    await page.goto('/assets');
    await expect(page.getByRole('heading', { name: '아직 오브젝트가 없어요' })).toBeVisible();
});

test('shows offline and loading workers and cancels a queued job', async ({ page }) => {
    await generate(page, '/?mock=offline', '오프라인 픽스처');
    await expect(page.getByText('GPU 작업기가 꺼져 있음')).toBeVisible();
    await expect(page.locator('.status-panel code')).toHaveText("powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/start-pocketverse.ps1'");
    await screenshot(page, '02-job-offline');
    await page.getByRole('button', { name: '대기 취소' }).click();
    await expect(page.getByRole('heading', { name: '작업이 취소됐어요' })).toBeVisible();
    await generate(page, '/?mock=loading', '로딩 픽스처');
    await expect(page.getByText('모델 불러오는 중(약 1~2분)')).toBeVisible();
    await screenshot(page, '02-job-model-loading');
});

test('shows invalid uploads and fits the creator on narrow screens', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByLabel('사진 파일').setInputFiles({
        name: 'mock-incorrect.png', mimeType: 'image/png', buffer: Buffer.from('not a png'),
    });
    await expect(page.getByRole('alert')).toContainText('JPG 또는 PNG');
    await expect(page.getByRole('button', { name: '3D 오브젝트 만들기' })).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)).toBe(true);
    await screenshot(page, '01-create-mobile-validation');
});
