import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { PNG } from 'pngjs';
import { dataDir, evidenceDir } from '../../playwright.config';
import type { AssetDetail, AssetSummary, GpuStatus, Job } from '../../src/contracts';

const api = '/api/v1';
const imagePath = join(dataDir, 'phase1/ai/inputs/obj-stand-mixer.png');
const assetsDir = join(dataDir, 'storage/assets/local');
const uploadsDir = join(dataDir, 'storage/uploads/local');
const screenshots = join(evidenceDir, 'screenshots');
const generationTimeout = 240_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function jsonFile(name: string, value: unknown) {
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(join(evidenceDir, name + '.json'), JSON.stringify(value, null, 2) + '\n');
}

async function screen(page: Page, name: string) {
    await mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' });
}

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
    const response = await request.get(api + path);
    expect(response.ok(), path).toBe(true);
    return response.json();
}

const getJob = (request: APIRequestContext, id: string) => get<Job>(request, '/generations/' + id);
const getGpu = (request: APIRequestContext) => get<GpuStatus & { worker: { pid?: number } }>(request, '/system/gpu');
const getAssets = (request: APIRequestContext) => get<{ items: AssetSummary[] }>(request, '/assets?limit=200');
const assertReal = (page: Page) => expect(page.getByText('MOCK 데이터', { exact: true })).toHaveCount(0);

async function prepare(page: Page, name: string, file: string | { name: string; mimeType: string; buffer: Buffer } = imagePath) {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '이미지 업로드' })).toBeVisible();
    await assertReal(page);
    await expect(page.locator('input[name="mode"][value="real"]')).toBeChecked();
    await expect(page.locator('input[name="quality"][value="medium"]')).toBeChecked();
    await page.getByLabel('사진 파일').setInputFiles(file);
    await expect(page.getByAltText('업로드할 사진 미리보기')).toBeVisible();
    await page.getByLabel('이름 선택').fill(name);
    await page.getByLabel('시드 선택').fill('42');
}

async function submit(page: Page) {
    const accepted = page.waitForResponse((response) => response.request().method() === 'POST' &&
        new URL(response.url()).pathname === api + '/generations');
    const clickedAt = Date.now();
    await page.getByRole('checkbox', { name: '이 사진을 사용할 권리가 있어요' }).check();
    await page.getByRole('button', { name: '3D 오브젝트 만들기' }).click();
    const response = await accepted;
    return { clickedAt, receivedAt: Date.now(), response };
}

async function submitJob(page: Page, name: string) {
    await prepare(page, name);
    const { clickedAt, receivedAt, response } = await submit(page);
    expect(response.status()).toBe(202);
    const accepted = await response.json() as { jobId: string; status: 'queued' };
    expect(accepted.jobId).toMatch(uuid);
    expect(accepted.status).toBe('queued');
    await expect(page).toHaveURL(new RegExp('/jobs/' + accepted.jobId + '$'));
    await assertReal(page);
    return { ...accepted, clickedAt, receivedAt };
}

async function waitForSuccess(page: Page, id: string) {
    const completed = page.getByRole('link', { name: '360° 미리보기' });
    const failed = page.getByRole('heading', { name: '생성을 마치지 못했어요' });
    await expect(completed.or(failed)).toBeVisible({ timeout: generationTimeout });
    const job = await getJob(page.request, id);
    if (job.status === 'failed') {
        await screen(page, 'unexpected-job-failure-' + id);
        await jsonFile('unexpected-job-failure-' + id, job);
    }
    expect(job.status, JSON.stringify(job.error)).toBe('succeeded');
    expect(job.assetId).toMatch(uuid);
    return job;
}

function gpuSnapshot(phase: string) {
    const csv = execFileSync('nvidia-smi', [
        '--query-gpu=timestamp,name,memory.used,memory.total,utilization.gpu', '--format=csv',
    ], { encoding: 'utf8' }).trim();
    return { phase, observedAt: new Date().toISOString(), csv };
}

function pixelsFromBackground(image: PNG, reference?: PNG) {
    let count = 0;
    for (let y = 65; y < image.height - 65; y++) {
        for (let x = 25; x < image.width - 25; x++) {
            const index = (y * image.width + x) * 4;
            const rgb = reference ? reference.data.subarray(index, index + 3) : [20, 18, 26];
            const delta = Math.abs(image.data[index] - rgb[0]) + Math.abs(image.data[index + 1] - rgb[1]) +
                Math.abs(image.data[index + 2] - rgb[2]);
            if (delta > 45) count++;
        }
    }
    return count;
}

function jobKeys() {
    const rootFile = (name: string) => fileURLToPath(new URL('../../../' + name, import.meta.url));
    return execFileSync('docker', ['compose', '--env-file', rootFile('.env.example'), '-f', rootFile('infra/docker-compose.yml'),
        'exec', '-T', 'redis', 'redis-cli', '-n', '0', '--scan', '--pattern', 'rq:job:*'], { encoding: 'utf8' })
        .trim().split(/\r?\n/).filter(Boolean).sort();
}

async function directories(path: string) {
    const names = await readdir(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    return names.sort();
}

async function removeOwnResult(request: APIRequestContext, assetId: string, name: string) {
    const detail = await get<AssetDetail>(request, '/assets/' + assetId);
    expect(detail.asset.name).toBe(name);
    const response = await request.delete(api + '/assets/' + assetId);
    expect(response.status()).toBe(204);
    await expect(stat(join(assetsDir, assetId))).rejects.toMatchObject({ code: 'ENOENT' });
}

test('real-invalid: browser accepts image, API rejects it without enqueueing', async ({ page }) => {
    const original = await readFile(imagePath);
    const iend = original.lastIndexOf(Buffer.from('0000000049454e44ae426082', 'hex'));
    expect(iend).toBeGreaterThan(8);
    // PNG retains its image data. Pillow verify checks this trailing ancillary CRC.
    const comment = Buffer.from('Comment\0P2-INT format validation');
    const chunk = Buffer.alloc(12 + comment.length);
    chunk.writeUInt32BE(comment.length, 0);
    chunk.write('tEXt', 4, 'ascii');
    comment.copy(chunk, 8);
    const name = 'P2-INT 잘못된 PNG';
    const before = { jobs: jobKeys(), uploads: await directories(uploadsDir), assets: (await getAssets(page.request)).items };
    await prepare(page, name, { name: 'p2-int-bad-ancillary-crc.png', mimeType: 'image/png',
        buffer: Buffer.concat([original.subarray(0, iend), chunk, original.subarray(iend)]) });
    const { response } = await submit(page);
    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('IMAGE_INVALID_FORMAT');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('읽을 수 있는 JPG 또는 PNG 사진을 선택해 주세요');
    await expect(page).toHaveURL(/\/$/);
    const after = { jobs: jobKeys(), uploads: await directories(uploadsDir), assets: (await getAssets(page.request)).items };
    expect(after).toEqual(before);
    await screen(page, 'failure-invalid-image');
    await jsonFile('invalid-image', { status: response.status(), body, message: await alert.textContent(), before, after });
});

test('real-success: real Idol generation, queued cancellation, WebGL, hashes and library', async ({ page, context }) => {
    test.setTimeout(330_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const observed: (Pick<Job, 'jobId' | 'status' | 'progress' | 'stage'> & { observedAt: string })[] = [];
    page.on('response', async (response) => {
        if (response.request().method() !== 'GET' || !response.ok() ||
            !new URL(response.url()).pathname.startsWith(api + '/generations/')) return;
        const job = await response.json().catch(() => null) as Job | null;
        if (job) observed.push({ jobId: job.jobId, status: job.status, progress: job.progress, stage: job.stage,
            observedAt: new Date().toISOString() });
    });
    const title = 'P2-INT 스탠드 믹서 ' + Date.now();
    const before = await getGpu(page.request);
    expect(before.worker.state).toBe('ready');
    const accepted = await submitJob(page, title);
    await expect(page.getByRole('heading', { name: '생성 진행 상태' })).toBeVisible();
    await expect(page.locator('.worker-status')).toHaveText(/^(작업 대기 중|오브젝트 생성 중)$/);
    await expect(page.locator('[aria-current="step"]')).toHaveText('샘플링', { timeout: generationTimeout });
    const generationGpu = gpuSnapshot('sampling');
    await screen(page, 'generation-sampling');
    const beforeReload = page.url();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(beforeReload);
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await assertReal(page);

    await test.step('Cancel a second job while the first job is sampling', async () => {
        await expect(page.getByRole('button', { name: '대기 취소' })).toHaveCount(0);
        const second = await context.newPage();
        const secondTitle = title + ' 대기 취소';
        try {
            const queued = await submitJob(second, secondTitle);
            await expect(second.getByText('1번째')).toBeVisible();
            const active = await getJob(page.request, accepted.jobId);
            expect(active.status).toBe('sampling');
            const canceled = second.waitForResponse((response) => response.request().method() === 'DELETE' &&
                new URL(response.url()).pathname === api + '/generations/' + queued.jobId);
            await second.getByRole('button', { name: '대기 취소' }).click();
            expect((await canceled).status()).toBe(204);
            const label = second.getByRole('heading', { name: '작업이 취소됐어요' });
            await expect(label).toBeVisible();
            const job = await getJob(second.request, queued.jobId);
            expect(job).toMatchObject({ status: 'canceled', assetId: null, startedAt: null });
            expect((await getAssets(second.request)).items.some(({ name }) => name === secondTitle)).toBe(false);
            await screen(second, 'failure-queued-canceled');
            await jsonFile('queued-canceled', { active, canceled: job, cancelHttpStatus: 204,
                runningCancelButton: false, message: await label.textContent(), canceledAssetInLibrary: false });
        } finally {
            await second.close();
        }
    });

    const job = await waitForSuccess(page, accepted.jobId);
    const assetId = job.assetId!;
    const progress = [{ jobId: job.jobId, status: accepted.status, progress: 0, stage: null,
        observedAt: new Date(accepted.receivedAt).toISOString() }, ...observed];
    expect(progress.findIndex(({ status }) => status === 'sampling')).toBeGreaterThan(0);
    expect(progress.at(-1)?.status).toBe('succeeded');
    expect(progress.every((entry, index) => index === 0 || entry.progress >= progress[index - 1].progress)).toBe(true);
    await jsonFile('generation-progress', { job, accepted, beforeReload, progress, generationGpu });
    await screen(page, 'generation-succeeded');
    await page.getByRole('link', { name: '360° 미리보기' }).click();
    await assertReal(page);

    const canvas = page.getByLabel('3D 오브젝트 보기');
    await expect(page.getByRole('button', { name: '자동 회전 시작' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('65,536', { exact: true })).toBeVisible();
    await expect(page.getByAltText('생성에 사용한 사진')).toBeVisible();
    const renderer = await canvas.evaluate((element: HTMLCanvasElement) => {
        const gl = element.getContext('webgl2')!;
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL) as string;
    });
    expect(renderer).toMatch(/NVIDIA/);
    let front!: PNG;
    let foreground = 0;
    await expect.poll(async () => {
        front = PNG.sync.read(await canvas.screenshot());
        foreground = pixelsFromBackground(front);
        return foreground;
    }).toBeGreaterThan(1000);
    const firstPixelsAt = Date.now();
    const previewGpu = gpuSnapshot('rendering');
    await screen(page, 'preview-front');
    await page.getByRole('button', { name: '자동 회전 시작' }).click();
    // The engine's orbit period is 16 seconds. Capture the side after a quarter turn.
    await page.waitForTimeout(4000);
    const side = PNG.sync.read(await canvas.screenshot());
    const changed = pixelsFromBackground(side, front);
    expect(changed).toBeGreaterThan(1000);
    await screen(page, 'preview-side');
    await jsonFile('webgl', { renderer, foreground, changed, width: front.width, height: front.height,
        clickedAt: new Date(accepted.clickedAt).toISOString(), firstPixelsAt: new Date(firstPixelsAt).toISOString(),
        clickToFirstPixelsSeconds: (firstPixelsAt - accepted.clickedAt) / 1000, gpu: [generationGpu, previewGpu] });

    const diskPath = join(assetsDir, assetId, 'model.ply');
    const metadata = JSON.parse(await readFile(join(assetsDir, assetId, 'meta.json'), 'utf8'));
    const ply = await page.request.get(api + '/assets/' + assetId + '/ply');
    expect(ply.status()).toBe(200);
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    const downloaded = hash(await ply.body());
    const hashes = { downloaded, responseHeader: ply.headers()['x-content-sha256'], metadata: metadata.ply.sha256,
        disk: hash(await readFile(diskPath)) };
    expect(Object.values(hashes)).toEqual([downloaded, downloaded, downloaded, downloaded]);
    expect(metadata.ply.gaussianCount).toBe(65_536);
    await jsonFile('asset-sha256', { assetId, diskPath, hashes, normalization: metadata.normalization, bounds: metadata.bounds });

    await page.getByRole('main').getByRole('link', { name: '라이브러리', exact: true }).click();
    await assertReal(page);
    const tile = page.getByRole('link', { name: new RegExp(title) });
    await expect(tile).toBeVisible();
    await expect.poll(() => tile.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await screen(page, 'library-thumbnail');
    await tile.click();
    await expect(page).toHaveURL(new RegExp('/assets/' + assetId + '$'));
    await page.getByRole('button', { name: '이름 변경' }).click();
    const renamed = title + ' 이름 변경';
    await page.getByLabel('오브젝트 이름').fill(renamed);
    await page.getByRole('button', { name: '저장' }).click();
    await expect(page.getByRole('heading', { name: renamed })).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: renamed })).toBeVisible();
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('button', { name: '오브젝트 삭제' }).click();
    await expect(page).toHaveURL(/\/assets$/);
    await expect(page.getByRole('link', { name: new RegExp(renamed) })).toHaveCount(0);
    expect((await getAssets(page.request)).items.some((item) => item.assetId === assetId)).toBe(false);
    await expect(stat(join(assetsDir, assetId))).rejects.toMatchObject({ code: 'ENOENT' });
    await screen(page, 'library-after-delete');
    await jsonFile('asset-lifecycle', { assetId, title, renamed, renameSurvivedReload: true, removedFromLibrary: true, diskDirectoryRemoved: true });
});

test('real-timeout: a five-second RQ job fails visibly', async ({ page }) => {
    test.setTimeout(90_000);
    const before = await getGpu(page.request);
    expect(before.worker.state).toBe('ready');
    expect(before.worker.pid).toBeGreaterThan(0);
    const title = 'P2-INT 타임아웃 ' + Date.now();
    const accepted = await submitJob(page, title);
    const label = page.getByRole('alert');
    await expect(label).toContainText('생성 시간이 초과됐어요', { timeout: 60_000 });
    await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
    await expect(page.getByRole('link', { name: '360° 미리보기' })).toHaveCount(0);
    const job = await getJob(page.request, accepted.jobId);
    expect(job).toMatchObject({ status: 'failed', assetId: null, error: { code: 'JOB_TIMEOUT' } });
    expect((await getAssets(page.request)).items.some(({ name }) => name === title)).toBe(false);
    await screen(page, 'failure-job-timeout');
    await jsonFile('job-timeout', { workerPid: before.worker.pid, job, message: await label.textContent() });
});

test('real-recovery: the same worker succeeds with the default timeout restored', async ({ page }) => {
    test.setTimeout(270_000);
    const { workerPid } = JSON.parse(await readFile(join(evidenceDir, 'job-timeout.json'), 'utf8'));
    expect((await getGpu(page.request)).worker.pid).toBe(workerPid);
    const title = 'P2-INT 타임아웃 재시도 ' + Date.now();
    const accepted = await submitJob(page, title);
    const job = await waitForSuccess(page, accepted.jobId);
    expect((await getGpu(page.request)).worker.pid).toBe(workerPid);
    await screen(page, 'timeout-recovery-succeeded');
    await jsonFile('timeout-recovery', { workerPid, job });
    await removeOwnResult(page.request, job.assetId!, title);
});

test('real-offline: with the worker stopped, the page explains how to start it', async ({ page }) => {
    const gpu = await getGpu(page.request);
    expect(gpu.worker.state).toBe('offline');
    const name = 'P2-INT 작업기 재시작 대기 ' + Date.now();
    const accepted = await submitJob(page, name);
    const label = page.getByText('GPU 작업기가 꺼져 있음', { exact: true });
    await expect(label).toBeVisible();
    await expect(page.locator('.status-panel code')).toHaveText("powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/start-pocketverse.ps1'");
    const job = await getJob(page.request, accepted.jobId);
    expect(job).toMatchObject({ status: 'queued', assetId: null, startedAt: null });
    await screen(page, 'failure-worker-offline');
    await jsonFile('worker-offline', { job, gpu, message: await label.textContent() });
});

test('real-resume: the queued job survives a worker restart and completes', async ({ page }) => {
    test.setTimeout(330_000);
    const saved = JSON.parse(await readFile(join(evidenceDir, 'worker-offline.json'), 'utf8')) as { job: Job };
    expect(saved.job.jobId).toMatch(uuid);
    await page.goto('/jobs/' + saved.job.jobId, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(saved.job.params.name, { exact: true })).toBeVisible();
    await assertReal(page);
    const job = await waitForSuccess(page, saved.job.jobId);
    const gpu = await getGpu(page.request);
    expect(gpu.worker.pid).toBeGreaterThan(0);
    await screen(page, 'worker-restarted-succeeded');
    await jsonFile('worker-resumed', { priorJobId: saved.job.jobId, gpu, job });
    await removeOwnResult(page.request, job.assetId!, saved.job.params.name);
});
