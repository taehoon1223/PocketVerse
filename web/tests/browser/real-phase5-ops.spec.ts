import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { dataDir, evidenceDir } from '../../playwright.config';
import type { InputMode, Job, Quality } from '../../src/contracts';
import { captureScreen, loginReviewAccount, ownerAuth, prefix, repo, writeEvidence } from './phase5-real-helpers';

test.use({ trace: 'off' });

const manifestPath = join(dataDir, 'phase1/ai/outputs/p1-int-manifest.json');
const inputs = join(dataDir, 'phase1/ai/inputs');
const photo = 'food-donut.png';
const control = fileURLToPath(new URL('./phase5-ops.ps1', import.meta.url));
const adminScript = fileURLToPath(new URL('./phase4-admin.py', import.meta.url));
const backendPython = () => join(repo, 'backend/.venv/Scripts/python.exe');

function operation(action: string, service?: string) {
    const log = openSync(join(evidenceDir, ['operation', action, service].filter(Boolean).join('-') + '.log'), 'a');
    try {
        execFileSync('powershell.exe', [
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', control, '-Repo', repo, '-Evidence', evidenceDir, '-Action', action,
            ...(service ? ['-Service', service] : []),
        ], { cwd: repo, stdio: ['ignore', log, log], timeout: 220_000 });
    } finally {
        closeSync(log);
    }
}

function admin<T>(action: string, ...params: string[]) {
    return JSON.parse(execFileSync(backendPython(), [adminScript, action, ...params], { cwd: repo, encoding: 'utf8' })) as T;
}

async function prepare(page: Page, label: string, quality: Quality) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { inputFile: string; mode: InputMode }[];
    const mode = manifest.find((entry) => basename(entry.inputFile) === photo)!.mode;
    await page.goto('/');
    await page.getByLabel('사진 파일').setInputFiles(join(inputs, photo));
    await page.locator(`input[name="mode"][value="${mode}"]`).check();
    await page.locator(`input[name="quality"][value="${quality}"]`).check();
    await page.getByLabel('이름 선택').fill(label);
    await page.getByLabel('시드 선택').fill('42');
    await page.getByRole('checkbox', { name: '이 사진을 사용할 권리가 있어요' }).check();
}

async function submit(page: Page, label: string, quality: Quality = 'medium') {
    await prepare(page, label, quality);
    const response = page.waitForResponse((item) => new URL(item.url()).pathname === prefix + '/generations' &&
        item.request().method() === 'POST');
    await page.getByRole('button', { name: '3D 오브젝트 만들기' }).click();
    const result = await response;
    expect(result.status()).toBe(202);
    const { jobId } = await result.json() as { jobId: string };
    await expect(page).toHaveURL(new RegExp('/jobs/' + jobId + '$'));
    return jobId;
}

type Cleanup = { uploads: { count: number; ids: string[] }; orphan_assets: { count: number; ids: string[] } };
function cleanup(apply = false): Cleanup {
    return JSON.parse(execFileSync(backendPython(), ['-m', 'backend.cleanup', ...(apply ? ['--apply'] : [])],
        { cwd: repo, encoding: 'utf8', timeout: 30_000 }));
}

test('P5-INT handles timeout, cancellation, worker loss, restart and Storage cleanup', async ({ page }, info) => {
    test.setTimeout(1_500_000);
    const lock = join(dataDir, 'locks/gpu-benchmark');
    const ownerFile = join(lock, 'owner.txt');
    let held = false;
    async function acquire() {
        await mkdir(lock);
        held = true;
        await writeFile(ownerFile, 'P5-INT-ops\n' + new Date().toISOString());
    }
    async function release() {
        if (!held) return;
        await unlink(ownerFile);
        await rmdir(lock);
        held = false;
    }
    await acquire();
    const created: { owner: string; jobId: string }[] = [];
    try {
        await loginReviewAccount(page);
        const { owner, headers } = await ownerAuth(page);
        const register = async (tab: Page, label: string, quality?: Quality) => {
            const jobId = await submit(tab, label, quality);
            created.push({ owner, jobId });
            await writeEvidence('ops-jobs', created);
            return jobId;
        };
        const get = async (id: string) => {
            const response = await page.request.get(prefix + '/generations/' + id, { headers });
            expect(response.status()).toBe(200);
            return response.json() as Promise<Job>;
        };
        async function wait(id: string, expected: Job['status'], timeout = 200_000) {
            await expect.poll(async () => (await get(id)).status, { timeout, intervals: [500, 1000] }).toBe(expected);
            return get(id);
        }
        const uploads = (id: string) => admin<string[]>('uploads', owner, id);
        const failedAlerts = page.getByRole('alert');
        try {
            operation('timeout');
            const timeoutId = await register(page, 'P5 INT timeout');
            const timedOut = await wait(timeoutId, 'failed');
            expect(timedOut.error?.code).toBe('JOB_TIMEOUT');
            await expect(failedAlerts).toContainText('생성 시간이 초과됐어요.');
            const objects = uploads(timeoutId);
            await writeEvidence('uploads-timeout', { jobId: timeoutId, code: timedOut.error?.code, objects });
            expect(objects).toEqual([]);
            await captureScreen(page, 'real-job-timeout');
        } finally {
            operation('default');
        }

        const queued = await page.context().newPage();
        const activeId = await register(page, 'P5 INT active cancellation control');
        await wait(activeId, 'sampling');
        const canceledId = await register(queued, 'P5 INT canceled', 'low');
        expect(uploads(canceledId)).toHaveLength(1);
        await queued.getByRole('button', { name: '대기 취소' }).click();
        await expect(queued.getByRole('heading', { name: '작업이 취소됐어요' })).toBeVisible();
        const canceledObjects = uploads(canceledId);
        await writeEvidence('uploads-canceled', { jobId: canceledId, objects: canceledObjects });
        expect(canceledObjects).toEqual([]);
        await captureScreen(queued, 'real-job-canceled');
        await wait(activeId, 'succeeded');

        const lostId = await register(page, 'P5 INT killed worker');
        await wait(lostId, 'sampling');
        const pendingId = await register(queued, 'P5 INT recovered queue', 'low');
        expect((await get(pendingId)).status).toBe('queued');
        const staging = join(dataDir, 'gpu-staging');
        const before = { utc: new Date().toISOString(), originals: uploads(lostId), folders: await readdir(staging) };
        expect(before.originals).toHaveLength(1);
        expect(admin('job-state', owner, lostId)).toMatchObject({ status: 'started' });
        await writeEvidence('worker-loss-before', { lostId, pendingId, before });
        operation('kill-worker');
        const killed = Date.now();
        const [[lost, apiAt], uiAt] = await Promise.all([
            wait(lostId, 'failed', 60_000).then((job) => [job, Date.now()] as const),
            expect(failedAlerts).toContainText('생성 중에 GPU 작업기가 멈췄어요.', { timeout: 60_000 }).then(() => Date.now()),
        ]);
        expect(lost.error?.code).toBe('WORKER_LOST');
        expect(apiAt - killed).toBeLessThanOrEqual(60_000);
        expect(uiAt - killed).toBeLessThanOrEqual(60_000);
        await captureScreen(page, 'real-worker-lost');
        await expect(page.getByRole('button', { name: '다시 시도', exact: true })).toBeVisible();
        for (const stream of ['out','err']) {
            const source = await readFile(join(repo, `.data/logs/gpu-worker.${stream}.log`));
            await writeFile(join(evidenceDir, `worker-before-kill.${stream}.log`), source);
        }
        await release();
        operation('start');
        await acquire();
        const recovered = { utc: new Date().toISOString(), originals: uploads(lostId), folders: await readdir(staging),
            rq: admin('job-state', owner, lostId) };
        expect(recovered.originals).toEqual([]);
        for (const folder of before.folders) expect(recovered.folders).not.toContain(folder);
        expect((await get(lostId)).error?.code).toBe('WORKER_LOST');
        expect(recovered.rq).toEqual({ status: 'failed', errorCode: 'WORKER_LOST' });
        const continued = await wait(pendingId, 'succeeded');
        expect(uploads(pendingId)).toEqual([]);
        await writeEvidence('worker-loss', {
            lostId, pendingId, before, recovered, continued: continued.finishedAt,
            killed: new Date(killed).toISOString(), api: new Date(apiAt).toISOString(),
            ui: new Date(uiAt).toISOString(), apiMs: apiAt - killed, uiMs: uiAt - killed,
        });
        await queued.close();

        const orphan = randomUUID();
        admin('seed-orphan', owner, orphan);
        const dry = cleanup();
        expect(dry.orphan_assets.ids).toContain(orphan);
        await writeEvidence('cleanup-dry', dry);
        const activeCleanup = await register(page, 'P5 INT active during cleanup');
        await wait(activeCleanup, 'sampling');
        expect(uploads(activeCleanup)).toHaveLength(1);
        expect(admin('age-upload', owner, activeCleanup)).toBe(1);
        const applied = cleanup(true);
        expect(applied.orphan_assets.ids).toContain(orphan);
        expect(applied.uploads.ids).not.toContain(activeCleanup);
        expect(uploads(activeCleanup)).toHaveLength(1);
        const done = await wait(activeCleanup, 'succeeded');
        const publication = admin<{ assetRows: number; objects: string[]; uploads: string[] }>('asset', owner, done.assetId!, activeCleanup);
        expect(publication.assetRows).toBe(1);
        expect(publication.objects).toHaveLength(5);
        expect(publication.uploads).toEqual([]);
        const after = cleanup();
        expect(after.orphan_assets.ids).not.toContain(orphan);
        for (const jobId of applied.uploads.ids) expect(after.uploads.ids).not.toContain(jobId);
        for (const assetId of applied.orphan_assets.ids) expect(after.orphan_assets.ids).not.toContain(assetId);
        await writeEvidence('cleanup-applied', { dry, activeCleanup, applied, after, publication });

        for (const id of [(await get(activeId)).assetId, continued.assetId, done.assetId]) {
            const deleted = await page.request.delete(prefix + '/assets/' + id, { headers });
            expect(deleted.status()).toBe(204);
        }
        info.annotations.push({ type: 'evidence', description: 'worker-loss.json and cleanup-applied.json' });
    } finally {
        await release();
    }
});

test('P5-INT reports real queue, Storage and database outages and recovers', async ({ page }) => {
    test.setTimeout(300_000);
    await loginReviewAccount(page);
    const { headers } = await ownerAuth(page);
    const observations = [];
    for (const [dockerService, service, path] of [
        ['redis','queue','/'], ['storage','storage','/assets'], ['db','database','/worlds'],
    ]) {
        const route = dockerService === 'redis' ? '/generations' : path;
        try {
            operation('stop', dockerService);
            if (dockerService === 'redis') {
                const library = await page.request.get(prefix + '/assets', { headers });
                expect(library.status()).toBe(200);
                await prepare(page, 'P5 INT queue down', 'medium');
            }
            const observed = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + route,
                { timeout: 55_000 });
            if (dockerService === 'redis') await page.getByRole('button', { name: '3D 오브젝트 만들기' }).click();
            else await page.goto(path);
            const response = await observed;
            expect(response.status()).toBe(503);
            const body = await response.json();
            expect(body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', details: { service } });
            await expect(page.getByRole('alert')).toContainText('잠시 서버 구성 요소에 연결하지 못했어요.');
            await captureScreen(page, 'real-503-' + service);
            observations.push({ dockerService, service, status: response.status(), ...(service === 'queue' ? { library: 200 } : {}) });
        } finally {
            operation('resume', dockerService);
            const check = route === '/generations' ? '/system/gpu' : route;
            await expect.poll(async () => (await page.request.get(prefix + check, { headers, timeout: 4000 }).catch(() => null))?.status(),
                { timeout: 60_000 }).toBe(200);
        }
    }
    await writeEvidence('outages', observations);
});
