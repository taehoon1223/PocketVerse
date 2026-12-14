import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { evidenceDir } from '../../playwright.config';
import { createWorld, saveButton } from './world-browser-helpers';

test.use({ trace: 'off' });

type TestAccount = { email: string; password: string };

async function newAccount(): Promise<TestAccount> {
    const email = 'p4-web-' + randomUUID() + '@example.test';
    await mkdir(evidenceDir, { recursive: true });
    await appendFile(join(evidenceDir, 'test-accounts.log'), email + '\n');
    return { email, password: randomUUID() };
}

async function submit(page: Page, { email, password }: TestAccount, action: '가입' | '로그인') {
    await expect(page.getByRole('heading', { name: action, exact: true })).toBeVisible();
    await page.getByLabel('이메일', { exact: true }).fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await page.getByRole('button', { name: action, exact: true }).click();
}

test('phase4-real-auth: signs up, signs out, signs in and refreshes the session on reload', async ({ page }) => {
    const account = await newAccount();
    const displayName = account.email.split('@')[0];
    await page.goto('/signup');
    await submit(page, account, '가입');
    await expect(page.getByText(displayName, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '로그아웃' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('status')).toContainText('로그아웃했어요.');
    await submit(page, account, '로그인');
    await expect(page.getByText(displayName, { exact: true })).toBeVisible();
    await page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => /^sb-.+-auth-token$/.test(name));
        if (!key) throw new Error('Supabase session missing from localStorage');
        const session = JSON.parse(localStorage.getItem(key)!);
        session.expires_at = Math.floor(Date.now() / 1000) - 1;
        localStorage.setItem(key, JSON.stringify(session));
    });
    const [refreshed] = await Promise.all([
        page.waitForResponse((response) => response.url().includes('/auth/v1/token?grant_type=refresh_token')),
        page.reload(),
    ]);
    expect(refreshed.status()).toBe(200);
    await expect(page.getByText(displayName, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '로그아웃' }).click();
    await expect(page).toHaveURL(/\/login$/);
});

test('phase4-real-auth-share: saves, handles conflict, shares anonymously and recovers from 401', async ({ page, browser, context }) => {
    const account = await newAccount();
    const name = 'Phase 4 인증 검증 ' + account.email.slice(7, 15);
    const savedName = name + ' 저장됨';
    await page.goto('/signup');
    await submit(page, account, '가입');
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole('button', { name: '로그아웃' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/worlds');
    await expect(page).toHaveURL(/\/login$/);
    await submit(page, account, '로그인');
    await expect(page).toHaveURL(/\/worlds$/);
    await page.reload();
    await expect(page.getByText(account.email.split('@')[0], { exact: true })).toBeVisible();
    await createWorld(page, name, '전시장');
    const worldUrl = page.url();
    const endpoint = new URL('/api/v1' + new URL(worldUrl).pathname, worldUrl).href;
    const title = (tab: Page) => tab.getByLabel('월드 이름', { exact: true });
    const savedResponse = (tab: Page) => tab.waitForResponse((response) =>
        response.url() === endpoint && response.request().method() === 'PUT');
    let currentStoredName = name;
    try {
        const stale = await context.newPage();
        try {
            await stale.goto(worldUrl);
            await expect(saveButton(stale)).toBeEnabled();
            await title(page).fill(savedName);
            const [saved] = await Promise.all([savedResponse(page), saveButton(page).click()]);
            expect(saved.status()).toBe(200);
            currentStoredName = savedName;
            await expect(page.getByText('저장됨', { exact: true })).toBeVisible();

            await title(stale).fill(name + ' 충돌');
            const [conflict] = await Promise.all([savedResponse(stale), saveButton(stale).click()]);
            expect(conflict.status()).toBe(409);
            await expect(stale.getByRole('alert')).toContainText('다른 곳에서 먼저 저장됐어요');
            await stale.getByRole('button', { name: '최신으로 다시 불러오기' }).click();
            await stale.getByRole('alertdialog').getByRole('button', { name: '변경 버리고 불러오기' }).click();
            await expect(title(stale)).toHaveValue(savedName);
        } finally {
            await stale.close();
        }

        await page.getByRole('button', { name: '공유', exact: true }).click();
        const share = page.getByRole('dialog', { name: '월드 공유' });
        await share.getByRole('button', { name: '링크 만들기' }).click();
        const url = await share.getByLabel('공유 링크').inputValue();
        const anonymous = await browser.newContext();
        try {
            const viewer = await anonymous.newPage();
            await viewer.goto(url);
            await expect(viewer.getByRole('heading', { name: savedName })).toBeVisible();
            await expect(viewer.getByText(/드래그하여 회전/)).toBeVisible();
            await expect(viewer.getByRole('navigation')).toHaveCount(0);
            await share.getByRole('button', { name: '링크 폐기' }).click();
            await expect(share.getByLabel('공유 링크')).toHaveCount(0);
            await viewer.reload();
            await expect(viewer.getByRole('heading', { name: '링크가 없거나 더 이상 공유되지 않아요' })).toBeVisible();
        } finally {
            await anonymous.close();
        }
        await share.getByRole('button', { name: '닫기' }).click();

        // Send an invalid credential to the actual backend and let it issue the 401.
        await page.route(endpoint, (route) => route.continue({
            headers: { ...route.request().headers(), authorization: 'Bearer invalid-p4-web-test-token' },
        }), { times: 1 });
        await title(page).fill(name + ' 만료');
        const [unauthorized] = await Promise.all([
            savedResponse(page),
            saveButton(page).click(),
            page.waitForEvent('dialog').then(async (dialog) => {
                expect(dialog.message()).toContain('저장하지 않은 월드 변경');
                await dialog.accept();
            }),
        ]);
        expect(unauthorized.status()).toBe(401);
        await expect(page.getByRole('alert')).toContainText('다시 로그인해 주세요');
        await submit(page, account, '로그인');
        await expect(page).toHaveURL(worldUrl);
        await expect(title(page)).toHaveValue(savedName);
    } finally {
        await page.goto('/worlds');
        await page.getByRole('button', { name: currentStoredName + ' 삭제', exact: true }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: '월드 삭제' }).click();
        await expect(page.getByRole('link', { name: currentStoredName, exact: true })).toHaveCount(0);
    }
});
