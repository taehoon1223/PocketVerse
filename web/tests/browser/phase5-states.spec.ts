import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { PNG } from 'pngjs';
import { evidenceDir } from '../../playwright.config';
import { createWorld, mockSession } from './world-browser-helpers';

const assetId = '4a372159-093e-4b96-a7f0-a99f2a07add1';

async function screenshot(page: Page, name: string) {
    const directory = join(evidenceDir, 'screenshots', test.info().project.name);
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: join(directory, `phase5-${name}.png`), animations: 'disabled' });
}

test('loads login, library and world list without PlayCanvas, and recovers from a network failure', async ({ page, context }) => {
    const requests: { screen: string; url: string; type: string }[] = [];
    let screen = 'login';
    context.on('request', (request) => requests.push({ screen, url: request.url(), type: request.resourceType() }));
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
    await page.getByLabel('이메일', { exact: true }).fill('mock-phase5@example.test');
    await page.getByLabel('비밀번호', { exact: true }).fill('mock-password');
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page.getByRole('heading', { name: '이미지 업로드' })).toBeVisible();
    screen = 'library';
    await page.goto('/assets?mock=network');
    await expect(page.getByRole('alert')).toContainText('서버에 연결하지 못했어요');
    await screenshot(page, 'network-error');
    await page.evaluate(() => history.replaceState(history.state, '', '/assets'));
    await page.getByRole('button', { name: '다시 불러오기' }).click();
    await expect(page.getByRole('heading', { name: '아직 오브젝트가 없어요' })).toBeVisible();
    await screenshot(page, 'library-empty');
    await page.goto('/assets?mock=service-unavailable');
    await expect(page.getByRole('alert')).toContainText('잠시 서버 구성 요소에 연결하지 못했어요');
    await screenshot(page, 'service-unavailable');
    screen = 'worlds';
    await page.goto('/worlds');
    await expect(page.getByRole('heading', { name: '아직 월드가 없어요' })).toBeVisible();
    await page.waitForLoadState('load');
    const engineRequests = () => requests.filter(({ url }) => /playcanvas|pocketverse_engine|engine\/dist/i.test(url));
    expect(engineRequests()).toEqual([]);
    screen = 'editor';
    await createWorld(page, 'MOCK 지연 로딩', '방');
    expect(engineRequests().some((request) => request.screen === 'editor')).toBe(true);
    await writeFile(join(evidenceDir, `${test.info().project.name}-mock-lazy-requests.json`), JSON.stringify(requests, null, 2));
    await page.getByRole('button', { name: '공유', exact: true }).click();
    await page.getByRole('button', { name: '링크 만들기' }).click();
    await page.goto(await page.getByLabel('공유 링크').inputValue());
    await expect(page.getByRole('status')).toContainText('아직 배치한 오브젝트가 없어요.');
    await expect(page.getByText(/드래그하여 회전/)).toBeVisible();
    await screenshot(page, 'viewer-empty');
});

test.describe('authenticated Mock states', () => {
    test.use({ storageState: mockSession });

    test('searches names and shows a recoverable WebGL2 failure on all three viewports', async ({ page }) => {
        await page.addInitScript(() => {
            const getContext = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, ...args: unknown[]) {
                return id === 'webgl2' ? null : Reflect.apply(getContext, this, [id, ...args]);
            } as typeof getContext;
        });
        await page.goto('/assets');
        await page.evaluate((id) => {
            localStorage.setItem('pocketverse:mock:jobs', JSON.stringify([{
                id: 'mock-search', resultId: id, submittedAt: Date.now() - 90_000, scenario: 'success',
                params: { name: 'MOCK 달빛 세라믹', mode: 'real', quality: 'low', seed: 42 },
            }]));
        }, assetId);
        await page.reload();
        const search = page.getByRole('searchbox', { name: '오브젝트 검색' });
        await search.fill('  mock 달빛 ');
        await expect(page.getByRole('link', { name: /MOCK 달빛 세라믹/ })).toBeVisible();
        await search.fill('별자리');
        await expect(page.getByRole('heading', { name: '검색 결과가 없어요' })).toBeVisible();
        await screenshot(page, 'search-empty');
        await page.getByRole('button', { name: '검색 지우기' }).click();
        await expect(search).toHaveValue('');
        await page.getByRole('link', { name: /MOCK 달빛 세라믹/ }).click();
        const unavailable = '이 브라우저에서는 3D 화면을 표시할 수 없어요';
        await expect(page.getByRole('alert')).toContainText(unavailable);
        await expect(page.getByRole('button', { name: '다시 불러오기' })).toBeVisible();
        await screenshot(page, 'preview-webgl2-unavailable');

        await page.goto('/worlds');
        await page.getByRole('button', { name: '새 월드' }).click();
        await page.getByLabel('월드 이름').fill('MOCK 빈 월드');
        await page.getByRole('button', { name: '월드 만들기' }).click();
        await expect(page.getByRole('alert')).toContainText(unavailable);
        await expect(page.getByRole('link', { name: '목록으로' }).last()).toBeVisible();
        await screenshot(page, 'editor-webgl2-unavailable');
        await page.getByRole('button', { name: '공유', exact: true }).click();
        await page.getByRole('button', { name: '링크 만들기' }).click();
        await page.goto(await page.getByLabel('공유 링크').inputValue());
        await expect(page.getByRole('alert')).toContainText(unavailable);
        await expect(page.getByRole('button', { name: '다시 불러오기' })).toBeVisible();
        await screenshot(page, 'viewer-webgl2-unavailable');
    });

    test('ends a lost-worker job and returns the retained browser photo for retry', async ({ page }) => {
        await page.goto('/?mock=worker-lost');
        const png = new PNG({ width: 256, height: 256 });
        png.data.fill(155);
        await page.getByLabel('사진 파일').setInputFiles({
            name: 'mock-worker-lost.png', mimeType: 'image/png', buffer: PNG.sync.write(png),
        });
        await expect(page.getByText('원본 사진은 생성이 끝나면 서버에서 삭제돼요')).toBeVisible();
        await page.getByRole('checkbox', { name: '이 사진을 사용할 권리가 있어요' }).check();
        await page.getByRole('button', { name: '3D 오브젝트 만들기' }).click();
        await expect(page.getByRole('alert')).toContainText('생성 중에 GPU 작업기가 멈췄어요', { timeout: 15_000 });
        await expect(page.getByRole('heading', { name: '생성을 마치지 못했어요' })).toBeVisible();
        await screenshot(page, 'worker-lost');
        await page.getByRole('button', { name: '다시 시도', exact: true }).click();
        await expect(page.getByAltText('업로드할 사진 미리보기')).toBeVisible();
        await expect(page.getByRole('checkbox', { name: '이 사진을 사용할 권리가 있어요' })).not.toBeChecked();
    });
});
