import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createWorld } from './world-browser-helpers';

function newAccount() {
    return { email: 'p4-web-' + randomUUID() + '@example.test', password: randomUUID() };
}

async function submit(page: Page, { email, password }: ReturnType<typeof newAccount>, action: '가입' | '로그인') {
    await page.getByLabel('이메일', { exact: true }).fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await page.getByRole('button', { name: action, exact: true }).click();
}

test('phase4-real-auth: signs up, signs out, signs in and refreshes the session on reload', async ({ page }) => {
    const account = newAccount();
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

test('phase4-real-auth-share: signs in and opens a stored world anonymously', async ({ page, browser }) => {
    const account = newAccount();
    const name = 'Phase 4 인증 검증 ' + account.email.slice(7, 15);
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
    try {
        await page.getByRole('button', { name: '공유', exact: true }).click();
        const share = page.getByRole('dialog', { name: '월드 공유' });
        await share.getByRole('button', { name: '링크 만들기' }).click();
        const url = await share.getByLabel('공유 링크').inputValue();
        const anonymous = await browser.newContext();
        try {
            const viewer = await anonymous.newPage();
            await viewer.goto(url);
            await expect(viewer.getByRole('heading', { name })).toBeVisible();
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
    } finally {
        await page.goto('/worlds');
        await page.getByRole('button', { name: name + ' 삭제', exact: true }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: '월드 삭제' }).click();
        await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
    }
});
