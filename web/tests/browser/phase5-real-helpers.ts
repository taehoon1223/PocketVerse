import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { evidenceDir } from '../../playwright.config';

export const repo = process.env.POCKETVERSE_INT_REPO!;
export const prefix = '/api/v1';
export const origin = 'http://127.0.0.1:5173';

export async function loginReviewAccount(page: Page, path = '/assets') {
    const account = JSON.parse(await readFile(join(repo, '.data/int-review-account.json'), 'utf8')) as {
        email: string; password: string;
    };
    await page.goto(path);
    await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
    await page.getByLabel('이메일', { exact: true }).fill(account.email);
    await page.getByLabel('비밀번호', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page.getByText(account.email.split('@')[0], { exact: true })).toBeVisible();
    await expect(page.getByText('MOCK 데이터', { exact: true })).toHaveCount(0);
}

export async function ownerAuth(page: Page) {
    const { owner, token } = await page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => /^sb-.+-auth-token$/.test(name));
        if (!key) throw new Error('Missing local Auth session');
        const session = JSON.parse(localStorage.getItem(key)!);
        return { owner: session.user.id as string, token: session.access_token as string };
    });
    return { owner, headers: { Authorization: 'Bearer ' + token } };
}

export async function captureScreen(page: Page, name: string) {
    const directory = join(evidenceDir, 'screens');
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: join(directory, name + '.png'), animations: 'disabled' });
}

export async function writeEvidence(name: string, data: unknown) {
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(join(evidenceDir, name + '.json'), JSON.stringify(data, null, 2) + '\n');
}

export async function renderDevice(page: Page, label: string) {
    const renderer = await page.getByLabel(label).evaluate((element: HTMLCanvasElement) => {
        const gl = element.getContext('webgl2');
        const debug = gl?.getExtension('WEBGL_debug_renderer_info');
        return debug ? String(gl!.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : '';
    });
    expect(renderer).toBeTruthy();
    expect(renderer).not.toMatch(/SwiftShader|llvmpipe|software|basic render/i);
    return renderer;
}
