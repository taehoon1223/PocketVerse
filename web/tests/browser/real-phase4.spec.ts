import type { SharedWorld } from '../../src/contracts';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { PNG } from 'pngjs';
import type { WorldDocument } from '@pocketverse/engine';
import { dataDir, evidenceDir } from '../../playwright.config';
import type { AssetDetail, AssetSummary, GpuStatus, InputMode, Job, Quality, WorldRecord } from '../../src/contracts';
import { cameraDelta, createWorld, editor, frames, inspector, saveButton, setNumber, state, toolbar, transformDeltas } from './world-browser-helpers';

test.use({ trace: 'off', reducedMotion: 'reduce' });

const prefix = '/api/v1';
const phase5Repo = process.env.POCKETVERSE_INT_REPO;
const newAccount = (label: 'a' | 'b') => ({
    email: `${phase5Repo ? 'p5' : 'p4'}-int-${label}-${randomUUID()}@example.test`, password: randomUUID(),
});
type Account = ReturnType<typeof newAccount>;
type Session = { access_token: string; user: { id: string } };
type StoredSession = Session & { expires_at: number };
const adminPath = fileURLToPath(new URL('./phase4-admin.py', import.meta.url));
const pythonPath = phase5Repo ? join(phase5Repo, 'backend/.venv/Scripts/python.exe') :
    fileURLToPath(new URL('../../../backend/.venv/Scripts/python.exe', import.meta.url));

function admin<T>(action: string, ...ids: string[]) {
    return JSON.parse(execFileSync(pythonPath, [adminPath, action, ...ids], { encoding: 'utf8' })) as T;
}

async function artifact(name: string, value: unknown) {
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(join(evidenceDir, name + '.json'), JSON.stringify(value, null, 2) + '\n');
}

async function screenshot(page: Page, name: string) {
    const directory = join(evidenceDir, phase5Repo ? 'screens' : 'screenshots');
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: join(directory, name + '.png'), animations: 'disabled', fullPage: true });
}

function settingsSession(page: Page, invalidate = false) {
    return page.evaluate((change) => {
        const key = Object.keys(localStorage).find((name) => /^sb-.+-auth-token$/.test(name));
        if (!key) throw new Error('Supabase session is missing');
        const session = JSON.parse(localStorage.getItem(key)!) as StoredSession;
        if (change) {
            const parts = session.access_token.split('.');
            parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
            session.access_token = parts.join('.');
            localStorage.setItem(key, JSON.stringify(session));
        }
        return { access_token: session.access_token, user: { id: session.user.id } };
    }, invalidate);
}

function bearer(session: Session) {
    return { Authorization: 'Bearer ' + session.access_token };
}

async function authenticate(page: Page, account: Account, action: '가입' | '로그인') {
    await expect(page.getByRole('heading', { name: action, exact: true })).toBeVisible();
    await page.getByLabel('이메일', { exact: true }).fill(account.email);
    await page.getByLabel('비밀번호', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: action, exact: true }).click();
    await expect(page.getByText(account.email.split('@')[0], { exact: true })).toBeVisible();
    await expect(page.getByText('MOCK 데이터', { exact: true })).toHaveCount(0);
}

async function json<T>(response: APIResponse, expected = 200): Promise<T> {
    expect(response.status()).toBe(expected);
    return response.json();
}

async function awaitJob(request: APIRequestContext, session: Session, id: string) {
    let job: Job | undefined;
    await expect.poll(async () => {
        job = await json<Job>(await request.get(prefix + '/generations/' + id, { headers: bearer(session) }));
        return ['failed', 'canceled', 'succeeded'].includes(job.status);
    }, { timeout: 300_000, intervals: [1000, 2000] }).toBe(true);
    expect(job?.status, job?.error?.code ?? 'generation terminal status').toBe('succeeded');
    expect(job?.assetId).toMatch(/^[\da-f-]{36}$/i);
    return job!;
}

const worldName = (page: Page) => editor(page).getByLabel('월드 이름', { exact: true });

async function save(page: Page, expected = 200) {
    const response = page.waitForResponse((item) => item.request().method() === 'PUT' &&
        new URL(item.url()).pathname === prefix + new URL(page.url()).pathname);
    await saveButton(page).click();
    const result = await response;
    expect(result.status()).toBe(expected);
    if (expected === 200) await expect(editor(page).getByText('저장됨', { exact: true })).toBeVisible();
    return result;
}

function compareWorld(actual: WorldDocument, expected: WorldDocument) {
    const { camera: actualCamera, objects: _actualObjects, ...actualFields } = actual;
    const { camera: expectedCamera, objects: _expectedObjects, ...expectedFields } = expected;
    expect(actualFields).toEqual(expectedFields);
    const camera = cameraDelta(expectedCamera, actualCamera);
    const transforms = transformDeltas(expected, actual);
    expect(camera).toBeLessThanOrEqual(1e-4);
    expect(Math.max(...Object.values(transforms))).toBeLessThanOrEqual(1e-4);
    return { camera, transforms };
}

function pixelCount(png: PNG) {
    let visible = 0;
    for (let y = 65; y < png.height - 65; y++) {
        for (let x = 25; x < png.width - 25; x++) {
            const i = (y * png.width + x) * 4;
            if (Math.abs(png.data[i] - 20) + Math.abs(png.data[i + 1] - 18) + Math.abs(png.data[i + 2] - 26) > 45) visible++;
        }
    }
    return visible;
}

async function hardware(page: Page, label: string) {
    const canvas = page.getByLabel(label);
    const renderer = await canvas.evaluate((element: HTMLCanvasElement) => {
        const gl = element.getContext('webgl2');
        const debug = gl?.getExtension('WEBGL_debug_renderer_info');
        return debug ? String(gl!.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : '';
    });
    expect(renderer).toBeTruthy();
    expect(renderer).not.toMatch(/SwiftShader|llvmpipe|software|basic render/i);
    return { canvas, renderer };
}

test('P4-INT real service: two owners, generation, revision, sharing and isolation', async ({ page, context, browser }) => {
    test.setTimeout(1_350_000);
    const aAccount = newAccount('a');
    const bAccount = newAccount('b');
    const jobs: Record<string, object> = {};
    const expectedCalls: { actor: string; method: string; path: string; expected: string; actual: number }[] = [];
    const http = page.request;
    const phase1 = join(dataDir, 'phase1/ai');
    const manifest = JSON.parse(await readFile(join(phase1, 'outputs/p1-int-manifest.json'), 'utf8')) as {
        inputFile: string; mode: InputMode;
    }[];
    const mode = (name: string) => manifest.find((entry) => basename(entry.inputFile) === name + '.png')!.mode;
    const capture = async (actor: string, method: string, path: string, response: APIResponse, expected: number | number[]) => {
        const allowed = Array.isArray(expected) ? expected : [expected];
        expectedCalls.push({ actor, method, path, expected: allowed.join('/'), actual: response.status() });
        await artifact('isolation-calls', expectedCalls);
        expect(allowed, `${actor} ${method} ${path}`).toContain(response.status());
    };

    await page.goto('/signup');
    await expect(page.getByRole('heading', { name: '가입' })).toBeVisible();
    await screenshot(page, '01-signup');
    await authenticate(page, aAccount, '가입');
    const signup = await settingsSession(page);
    await artifact('accounts', { a: signup.user.id });
    await page.reload();
    await expect(page.getByText(aAccount.email.split('@')[0], { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '로그아웃' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/assets');
    await expect(page).toHaveURL(/\/login$/);
    await authenticate(page, aAccount, '로그인');
    await expect(page).toHaveURL(/\/assets$/);
    await settingsSession(page, true);
    const invalid = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + '/assets' && response.status() === 401);
    await page.reload();
    await invalid;
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('alert')).toContainText('다시 로그인해 주세요');
    await authenticate(page, aAccount, '로그인');
    await expect(page).toHaveURL(/\/assets$/);
    const a = await settingsSession(page);
    if (phase5Repo) await writeFile(join(phase5Repo, '.data/int-review-account.json'), JSON.stringify(aAccount));
    await screenshot(page, '02-reauthenticated');

    const fig = 'fig-explorer';
    const donut = 'food-donut';
    const mixer = 'obj-stand-mixer';
    const watering = 'obj-watering-can';
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '이미지 업로드' })).toBeVisible();
    await page.getByLabel('사진 파일').setInputFiles(join(phase1, 'inputs', fig + '.png'));
    await expect(page.getByAltText('업로드할 사진 미리보기')).toBeVisible();
    await page.locator(`input[name="mode"][value="${mode(fig)}"]`).check();
    await expect(page.locator('input[name="quality"][value="medium"]')).toBeChecked();
    await page.getByLabel('이름 선택').fill(fig);
    await page.getByLabel('시드 선택').fill('42');
    const generate = page.getByRole('button', { name: '3D 오브젝트 만들기' });
    await expect(generate).toBeDisabled();
    await page.getByRole('checkbox', { name: '이 사진을 사용할 권리가 있어요' }).check();
    await expect(generate).toBeEnabled();
    const submitted = page.waitForResponse((response) => response.request().method() === 'POST' &&
        new URL(response.url()).pathname === prefix + '/generations');
    const clickedAt = Date.now();
    await generate.click();
    const accepted = await submitted;
    expect(accepted.status()).toBe(202);
    const { jobId } = await accepted.json() as { jobId: string };
    await artifact('queued-web-job', { jobId });
    await expect(page).toHaveURL(new RegExp('/jobs/' + jobId + '$'));
    await screenshot(page, '03-generation');
    const figJob = await awaitJob(http, a, jobId);
    await expect.poll(async () =>
        (await json<GpuStatus>(await http.get(prefix + '/system/gpu', { headers: bearer(a) }))).worker.state).toBe('ready');
    const vram = execFileSync('nvidia-smi', ['--query-gpu=timestamp,name,memory.used,memory.total', '--format=csv'], { encoding: 'utf8' });
    await writeFile(join(evidenceDir, 'resident-vram.csv'), vram);
    await page.getByRole('link', { name: '360° 미리보기' }).click();
    await expect(page.getByRole('button', { name: /자동 회전/ })).toBeVisible({ timeout: 20_000 });
    const { canvas, renderer } = await hardware(page, '3D 오브젝트 보기');
    let pixels = 0;
    await expect.poll(async () => {
        pixels = pixelCount(PNG.sync.read(await canvas.screenshot()));
        return pixels;
    }, { timeout: 20_000 }).toBeGreaterThan(1000);
    const firstPixelsAt = Date.now();
    const figure = await json<AssetDetail & { asset: { ply: { sha256: string } } }>(
        await http.get(prefix + '/assets/' + figJob.assetId, { headers: bearer(a) }));
    const ply = await http.get(figure.urls.ply);
    expect(ply.status()).toBe(200);
    expect(createHash('sha256').update(await ply.body()).digest('hex')).toBe(figure.asset.ply.sha256);
    jobs[fig] = { ...figJob, clickToFirstPixelsSeconds: (firstPixelsAt - clickedAt) / 1000, pixels, renderer };
    await artifact('generation', jobs);
    await screenshot(page, '04-preview');
    await page.goto('/worlds');

    const create = async (client: APIRequestContext, session: Session, name: string, quality: Quality, label = name) => {
        const queued = await json<{ jobId: string }>(await client.post(prefix + '/generations', {
            headers: bearer(session), multipart: {
                image: { name: name + '.png', mimeType: 'image/png', buffer: await readFile(join(phase1, 'inputs', name + '.png')) },
                mode: mode(name), quality, name: label, seed: '42',
            },
        }), 202);
        const job = await awaitJob(client, session, queued.jobId);
        jobs[label] = job;
        await artifact('generation', jobs);
        return job;
    };
    const donutJob = await create(http, a, donut, 'medium');
    const mixerJob = await create(http, a, mixer, 'medium');

    const bContext = await browser.newContext();
    const bPage = await bContext.newPage();
    await bPage.goto(new URL('/signup', page.url()).href);
    await authenticate(bPage, bAccount, '가입');
    const b = await settingsSession(bPage);
    await artifact('accounts', { a: a.user.id, b: b.user.id });
    if (phase5Repo) {
        let resume!: () => void;
        const wait = new Promise<void>((resolve) => { resume = resolve; });
        await bPage.route(/\/api\/v1\/assets\?limit=/, async (route) => {
            await wait;
            await route.continue();
        }, { times: 1 });
        try {
            await bPage.goto(new URL('/assets', page.url()).href);
            await expect(bPage.getByRole('status', { name: '' }).filter({ hasText: '라이브러리를 불러오는 중…' })).toBeVisible();
            await screenshot(bPage, 'B-library-loading');
        } finally {
            resume();
        }
        await expect(bPage.getByRole('heading', { name: '아직 오브젝트가 없어요' })).toBeVisible();
        await screenshot(bPage, 'B-library-empty');
        await bPage.goto(new URL('/worlds', page.url()).href);
        await expect(bPage.getByRole('heading', { name: '아직 월드가 없어요' })).toBeVisible();
        await screenshot(bPage, 'B-worlds-empty');
    }
    const bJob = await create(http, b, watering, 'low');
    const extra = 'obj-watering-can Medium';
    const ultra = 'food-donut Ultra';
    const extraJob = phase5Repo ? await create(http, a, watering, 'medium', extra) : undefined;
    const ultraJob = phase5Repo ? await create(http, a, donut, 'ultra', ultra) : undefined;
    const additional = phase5Repo ? [extra, ultra] : [];
    const sharedJobs = [figJob, donutJob, ...(extraJob && ultraJob ? [extraJob, ultraJob] : [])];
    const allA = [...sharedJobs, mixerJob].map((job) => job.assetId!);
    if (phase5Repo) {
        const successUploads = [...sharedJobs, mixerJob, bJob].map((job) => ({
            jobId: job.jobId,
            objects: admin<string[]>('uploads', job === bJob ? b.user.id : a.user.id, job.jobId),
        }));
        await artifact('uploads-success', successUploads);
        for (const { objects } of successUploads) expect(objects).toEqual([]);
    }

    await createWorld(page, 'Phase 4 통합 검증 월드', '방');
    const worldUrl = page.url();
    const path = new URL(worldUrl).pathname;
    const worldId = path.split('/').at(-1)!;
    const worldApi = prefix + path;
    const getWorld = () => http.get(worldApi, { headers: bearer(a) });
    await artifact('review-world', { worldId });
    for (const name of [fig, donut, mixer, ...additional]) {
        await editor(page).getByRole('button', { name: name + ' 추가', exact: true }).click();
        await expect(saveButton(page)).toBeEnabled();
    }
    await setNumber(inspector(page).getByRole('spinbutton', { name: '위치 Z' }), 0.4);
    await setNumber(inspector(page).getByRole('spinbutton', { name: '회전 (°) Y' }), 32);
    await setNumber(inspector(page).getByRole('spinbutton', { name: '크기 X' }), 0.45);
    const before = await state(page);
    await artifact('world-before-save', before);
    await save(page);
    await screenshot(page, '05-editor');
    const response = await getWorld();
    const stored = await json<WorldRecord>(response);
    const storedEtag = response.headers().etag;
    expect(storedEtag).toBe(`"${stored.revision}"`);
    const savedDeltas = compareWorld(stored.world, before);
    const db = admin<{ world: {
        id: string; owner_id: string; name: string; environment_id: string;
        camera: WorldDocument['camera']; settings: WorldDocument['settings']; revision: number;
    }; objects: { asset_id: string; instance_id: string; sort_order: number }[] }>('world', worldId);
    expect(db.world).toEqual({ id: worldId, owner_id: a.user.id, name: stored.world.name, environment_id: stored.world.environmentId,
        camera: stored.world.camera, settings: stored.world.settings, revision: stored.revision });
    expect(db.objects).toEqual(stored.world.objects.map(({ assetId, instanceId, ...object }, index) => ({
        ...object, asset_id: assetId, instance_id: instanceId, sort_order: index,
    })));
    await page.reload();
    await expect(saveButton(page)).toBeEnabled();
    const restored = await state(page);
    const restoredDeltas = compareWorld(restored, stored.world);
    await artifact('world-document-comparison', { before, stored, storedEtag, restored, db, savedDeltas, restoredDeltas });

    const second = await context.newPage();
    await second.goto(worldUrl);
    await expect(saveButton(second)).toBeEnabled();
    const latestName = 'Phase 4 통합 검증 월드 최신본';
    await worldName(page).fill(latestName);
    await save(page);
    await worldName(second).fill('동시에 쓰는 이름');
    await save(second, 409);
    await expect(second.getByRole('alert')).toContainText('다른 곳에서 먼저 저장됐어요');
    await screenshot(second, '06-conflict');
    await second.getByRole('button', { name: '최신으로 다시 불러오기' }).click();
    await second.getByRole('alertdialog').getByRole('button', { name: '변경 버리고 불러오기' }).click();
    await expect(saveButton(second)).toBeEnabled();
    await expect(worldName(second)).toHaveValue(latestName);
    const latestResponse = await getWorld();
    const latest = await json<WorldRecord>(latestResponse);
    expect(latest.revision).toBe(stored.revision + 1);
    const conflicts = await Promise.all([
        http.put(worldApi, { headers: bearer(a), data: latest.world }),
        http.put(worldApi, { headers: { ...bearer(a), 'If-Match': storedEtag }, data: latest.world }),
    ]);
    await capture('A', 'PUT', path + ' (no If-Match)', conflicts[0], 422);
    await capture('A', 'PUT', path + ' (old revision)', conflicts[1], 409);
    const conflict = await conflicts[1].json();
    expect(conflict.error).toMatchObject({ code: 'WORLD_CONFLICT', details: { revision: latest.revision } });
    const reloadedDeltas = compareWorld(await state(second), latest.world);
    await artifact('conflict', { stale: stored.revision, latest: latest.revision, latestEtag: latestResponse.headers().etag, reloadedDeltas });
    await second.close();

    const hierarchy = editor(page).getByRole('tabpanel', { name: /계층/ });
    await editor(page).getByRole('tab', { name: /계층/ }).click();
    await hierarchy.getByRole('button', { name: mixer, exact: true }).click();
    await toolbar(page).getByRole('button', { name: '삭제', exact: true }).click();
    await save(page);
    const afterRemoval = await json<WorldRecord>(await getWorld());
    await context.grantPermissions(['clipboard-write']);
    await page.getByRole('button', { name: '공유', exact: true }).click();
    const share = page.getByRole('dialog', { name: '월드 공유' });
    await share.getByRole('button', { name: '링크 만들기' }).click();
    const shareUrl = await share.getByLabel('공유 링크').inputValue();
    await page.bringToFront();
    await share.getByRole('button', { name: '링크 복사' }).click();
    await expect(share.getByRole('button', { name: '복사했어요' })).toBeVisible();
    const token = new URL(shareUrl).pathname.split('/').at(-1)!;
    const anonymous = await browser.newContext();
    const viewer = await anonymous.newPage();
    let recordViewerRequests = true;
    const viewerFiles: { route: string; status: number }[] = [];
    let viewerStorageRequests = 0;
    viewer.on('request', (request) => {
        if (recordViewerRequests && new URL(request.url()).port === '54321') viewerStorageRequests++;
    });
    viewer.on('response', (response) => {
        const route = new URL(response.url()).pathname;
        if (recordViewerRequests && route.includes('/assets/') && route.startsWith(prefix + '/')) {
            viewerFiles.push({ route: route.replace(token, '<token>'), status: response.status() });
        }
    });
    await viewer.goto(shareUrl);
    await expect(viewer.getByRole('heading', { name: latestName })).toBeVisible();
    await expect(viewer.getByText(/드래그하여 회전/)).toBeVisible();
    await expect(viewer.getByRole('toolbar')).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: '저장', exact: true })).toHaveCount(0);
    const viewerHardware = await hardware(viewer, '공유 월드 3D 뷰어');
    expect((await state(viewer)).objects).toHaveLength(sharedJobs.length);
    expect(viewerStorageRequests).toBe(0);
    expect(viewerFiles).toEqual(expect.arrayContaining(sharedJobs.map(({ assetId }) => ({
        route: `${prefix}/shared/<token>/assets/${assetId}/ply`, status: 200,
    }))));
    expect(viewerFiles).toHaveLength(sharedJobs.length);
    recordViewerRequests = false;
    await screenshot(viewer, '07-anonymous-viewer');
    const sharedPath = new URL(prefix + '/shared/' + token, page.url()).href;
    const sharedResponse = await anonymous.request.get(sharedPath);
    const shared = await json<SharedWorld>(sharedResponse);
    expect(JSON.stringify(shared)).not.toMatch(/"ownerId"|"owner_id"|"urlsExpireAt"|@example\.test/i);
    expect(JSON.stringify(shared)).not.toContain(a.user.id);
    expect(Object.keys(shared.assets).sort()).toEqual(sharedJobs.map((job) => job.assetId).sort());
    expect(shared.assets[mixerJob.assetId!]).toBeUndefined();
    expect(shared.world).toEqual(afterRemoval.world);
    for (const [id, { urls }] of Object.entries(shared.assets)) {
        expect(urls).toEqual(Object.fromEntries(['ply', 'preview', 'thumbnail'].map((kind) =>
            [kind, `${prefix}/shared/${token}/assets/${id}/${kind}`])));
    }
    const checks = [a.user.id, 'owner_id', aAccount.email, 'storage/v1', '/object/', '54321'];
    const leakCounts = Object.fromEntries(checks.map((search, index) =>
        [`check${index + 1}`, Number(JSON.stringify([shared, sharedResponse.headers()]).includes(search))]));
    const sharedFiles = [];
    const renderedDifferences = [];
    if (phase5Repo) {
        await frames(viewer);
        const original = PNG.sync.read(await viewerHardware.canvas.screenshot());
        for (const { instanceId } of shared.world.objects) {
            await viewer.route(sharedPath, async (route) => {
                const response = await route.fetch();
                await route.fulfill({ response, json: { ...shared, world: { ...shared.world,
                    objects: shared.world.objects.map((object) =>
                        object.instanceId === instanceId ? { ...object, visible: false } : object),
                } } });
            });
            try {
                await viewer.reload();
                await expect(viewer.getByText(/드래그하여 회전/)).toBeVisible({ timeout: 30_000 });
                await frames(viewer);
                const hidden = PNG.sync.read(await viewerHardware.canvas.screenshot());
                let changed = 0;
                for (let index = 0; index < original.data.length; index += 4) {
                    const difference = Math.abs(original.data[index] - hidden.data[index]) +
                        Math.abs(original.data[index + 1] - hidden.data[index + 1]) +
                        Math.abs(original.data[index + 2] - hidden.data[index + 2]);
                    if (difference > 35) changed++;
                }
                expect(changed).toBeGreaterThan(100);
                renderedDifferences.push({ instanceId, changed });
            } finally {
                await viewer.unroute(sharedPath);
            }
        }
    }
    const digests = [];
    for (const [assetId, { urls }] of Object.entries(shared.assets)) {
        for (const [kind, url] of Object.entries(urls)) {
            const file = await anonymous.request.get(new URL(url, sharedPath).href, { maxRedirects: 0 });
            expect(file.status()).toBe(200);
            const headers = file.headers();
            expect(headers['cache-control']).toBe('no-store');
            expect(headers['content-type']).toBe({
                ply: 'application/octet-stream', preview: 'image/png', thumbnail: 'image/webp',
            }[kind]);
            for (const [index, search] of checks.entries()) {
                leakCounts[`check${index + 1}`] += Number(JSON.stringify(headers).includes(search));
            }
            const body = await file.body();
            expect(Number(headers['content-length'])).toBe(body.length);
            if (kind === 'ply' && phase5Repo) {
                const owner = await http.get(prefix + '/assets/' + assetId + '/ply', { headers: bearer(a), maxRedirects: 0 });
                expect(owner.status()).toBe(302);
                const digest = createHash('sha256').update(body).digest('hex');
                expect(headers.etag).toBe(owner.headers().etag);
                expect(headers['x-content-sha256']).toBe(digest);
                expect(owner.headers()['x-content-sha256']).toBe(digest);
                expect(admin('storage-sha', a.user.id, assetId)).toBe(digest);
                if (assetId === ultraJob?.assetId) expect(body.length).toBeGreaterThan(17_000_000);
                digests.push({ assetId, bytes: body.length, contentLength: Number(headers['content-length']), sha256: digest });
            }
            if (assetId === figJob.assetId) sharedFiles.push({ kind, url: new URL(url, sharedPath).href });
            await file.dispose();
        }
    }
    expect(Object.values(leakCounts)).toEqual(checks.map(() => 0));
    for (const [method, endpoint] of [['PUT', path], ['GET', '/assets/' + figJob.assetId]]) {
        const response = await anonymous.request.fetch(new URL(prefix + endpoint, page.url()).href, { method });
        await capture('anonymous', method, endpoint, response, 401);
    }
    await share.getByRole('button', { name: '링크 폐기' }).click();
    await expect(share.getByLabel('공유 링크')).toHaveCount(0);
    await viewer.reload();
    await expect(viewer.getByRole('heading', { name: '링크가 없거나 더 이상 공유되지 않아요' })).toBeVisible();
    await screenshot(viewer, '08-revoked');
    await capture('anonymous', 'GET', '/shared/<revoked>', await anonymous.request.get(sharedPath), 404);
    const revoked = {};
    for (const { kind, url } of sharedFiles) {
        const file = await anonymous.request.get(url);
        await capture('anonymous', 'GET', `/shared/<revoked>/assets/<asset>/${kind}`, file, 404);
        Object.assign(revoked, { [kind]: file.status() });
    }
    await artifact('share-evidence', {
        assetIds: Object.keys(shared.assets), leakCounts, digests, revoked, viewerFiles, viewerStorageRequests, renderedDifferences,
        renderer: viewerHardware.renderer,
    });
    await anonymous.close();
    await share.getByRole('button', { name: '닫기' }).click();

    await bPage.getByRole('button', { name: '로그아웃' }).click();
    await expect(bPage).toHaveURL(/\/login$/);
    await bPage.goto(new URL('/assets', page.url()).href);
    await authenticate(bPage, bAccount, '로그인');
    const bSession = await settingsSession(bPage);
    await expect(bPage.getByRole('heading', { name: watering })).toBeVisible();
    for (const name of [fig, donut, mixer, ...additional]) await expect(bPage.getByRole('heading', { name, exact: true })).toHaveCount(0);
    await screenshot(bPage, '09-B-library');
    await bPage.goto(new URL('/worlds', worldUrl).href);
    await expect(bPage.getByRole('heading', { name: '아직 월드가 없어요' })).toBeVisible();
    await screenshot(bPage, '10-B-world-list');
    await bPage.goto(worldUrl);
    await expect(bPage.getByRole('heading', { name: '월드를 찾을 수 없어요' })).toBeVisible();
    const ab = '/assets/' + figJob.assetId;
    const generation = '/generations/' + figJob.jobId;
    const beforeIsolation = await json<WorldRecord>(await getWorld());
    for (const [method, endpoint, payload] of [
        ['GET', ab], ['PATCH', ab, { name: 'foreign update' }], ['DELETE', ab],
        ['GET', ab + '/ply'], ['GET', ab + '/preview'], ['GET', ab + '/thumbnail'],
        ['GET', path], ['PUT', path, beforeIsolation.world], ['DELETE', path],
        ['POST', path + '/share'], ['DELETE', path + '/share'], ['GET', generation], ['DELETE', generation],
    ] as [string, string, object?][]) {
        const response = await http.fetch(prefix + endpoint, { method, headers: {
            ...bearer(bSession), 'If-Match': `"${beforeIsolation.revision}"`,
        }, data: payload, maxRedirects: 0 });
        await capture('B', method, endpoint, response, 404);
    }
    const own = await json<WorldRecord>(await http.post(prefix + '/worlds', {
        headers: bearer(bSession), data: { name: 'B 참조 거부 검증', environmentId: 'env.room' },
    }), 201);
    const bWorld = '/worlds/' + own.world.worldId;
    const mixed = await http.put(prefix + bWorld, {
        headers: { ...bearer(bSession), 'If-Match': `"${own.revision}"` },
        data: { ...own.world, objects: [beforeIsolation.world.objects[0]] },
    });
    await capture('B', 'PUT', bWorld + ' (A Asset)', mixed, 422);
    expect((await mixed.json()).error.code).toBe('VALIDATION_ERROR');
    expect(await json<WorldRecord>(await getWorld())).toEqual(beforeIsolation);
    const aAssets = await json<{ items: AssetSummary[] }>(await http.get(prefix + '/assets', { headers: bearer(a) }));
    expect(aAssets.items.map(({ assetId }) => assetId).sort()).toEqual(allA.sort());
    expect(aAssets.items.find(({ assetId }) => assetId === figJob.assetId)?.name).toBe(fig);
    expect((await json<Job>(await http.get(prefix + generation, { headers: bearer(a) }))).assetId).toBe(figJob.assetId);

    const publicEnv = await readFile(fileURLToPath(new URL('../../../web/.env.local', import.meta.url)), 'utf8');
    const env = new Map(publicEnv.split(/\r?\n/).filter((line) => line.includes('=')).map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1)];
    }));
    const supabase = env.get('VITE_SUPABASE_URL')!;
    const apiKey = env.get('VITE_SUPABASE_ANON_KEY')!;
    const storageHeaders = { apikey: apiKey, ...bearer(bSession) };
    const objectKey = `${a.user.id}/${figJob.assetId}/model.ply`;
    for (const [method, endpoint, data] of [
        ['GET', '/storage/v1/object/authenticated/assets/' + objectKey],
        ['GET', '/storage/v1/object/public/assets/' + objectKey],
        ['POST', '/storage/v1/object/sign/assets/' + objectKey, { expiresIn: 600 }],
        ['POST', `/storage/v1/object/assets/${a.user.id}/${figJob.assetId}/p4-int-denied.bin`, Buffer.from('denied-test-upload')],
    ] as [string, string, object?][]) {
        const result = await http.fetch(supabase + endpoint, { method, headers: storageHeaders, data, maxRedirects: 0 });
        await capture('B Storage', method, endpoint, result, [400, 401, 403, 404]);
    }
    const listing = await http.post(supabase + '/storage/v1/object/list/assets', {
        headers: storageHeaders, data: { prefix: a.user.id + '/', limit: 50 },
    });
    await capture('B Storage', 'POST', '/storage/v1/object/list/assets (empty or rejected)', listing, [200, 400, 401, 403, 404]);
    if (listing.status() === 200) expect(await listing.json()).toEqual([]);
    for (const endpoint of ['/rest/v1/', '/graphql/v1']) {
        await capture('B Gateway', 'GET', endpoint, await http.get(supabase + endpoint, { headers: storageHeaders }), 404);
    }

    const forged = a.access_token.replace(/\.([^.]*)$/, (_match, signature: string) =>
        '.' + (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1));
    const expired = admin<string>('expired', a.user.id);
    for (const [actor, tokenValue] of [['missing token', ''], ['forged signature', forged], ['expired signature', expired]]) {
        const result = await http.get(prefix + '/assets', { headers: tokenValue ? { Authorization: 'Bearer ' + tokenValue } : {} });
        await capture(actor, 'GET', '/assets', result, 401);
        expect((await result.json()).error.code).toBe('UNAUTHORIZED');
    }

    await editor(page).getByRole('tab', { name: '라이브러리', exact: true }).click();
    await editor(page).getByRole('button', { name: mixer + ' 추가', exact: true }).click();
    await expect(saveButton(page)).toBeEnabled();
    await save(page);
    const usage = page.waitForResponse((item) => item.request().method() === 'DELETE' && item.status() === 409);
    await editor(page).getByRole('button', { name: mixer + ' 오브젝트 삭제', exact: true }).click();
    const deletion = page.getByRole('alertdialog', { name: '오브젝트를 삭제할까요?' });
    await deletion.getByRole('button', { name: '오브젝트 삭제' }).click();
    const blocked = await usage;
    expect((await blocked.json()).error.code).toBe('ASSET_IN_USE');
    await expect(deletion.getByRole('link', { name: latestName })).toHaveAttribute('href', path);
    await screenshot(page, '11-asset-in-use');
    await deletion.getByRole('button', { name: '취소' }).click();
    type Counts = { assetRows: number; objects: { name: string }[]; uploads: { name: string }[] };
    const inUse = admin<Counts>('asset', a.user.id, mixerJob.assetId!, mixerJob.jobId);
    expect(inUse.assetRows).toBe(1);
    expect(inUse.objects).toHaveLength(5);
    await toolbar(page).getByRole('button', { name: '삭제', exact: true }).click();
    await save(page);
    await editor(page).getByRole('button', { name: mixer + ' 오브젝트 삭제', exact: true }).click();
    const deleted = page.waitForResponse((item) => item.request().method() === 'DELETE' && item.status() === 204);
    await deletion.getByRole('button', { name: '오브젝트 삭제' }).click();
    await deleted;
    const afterDelete = admin<Counts>('asset', a.user.id, mixerJob.assetId!, mixerJob.jobId);
    expect(afterDelete.assetRows).toBe(0);
    expect(afterDelete.objects).toEqual([]);
    const uploadsCleaned = admin('remove-upload', a.user.id, mixerJob.jobId);
    expect((await http.delete(prefix + '/assets/' + bJob.assetId, { headers: bearer(bSession) })).status()).toBe(204);
    const bCleanup = admin('remove-b', b.user.id, bJob.jobId);
    await artifact('cleanup', { inUse, afterDelete, uploadsCleaned, bCleanup });
    await bContext.close();

    await page.getByRole('button', { name: '공유', exact: true }).click();
    await share.getByRole('button', { name: '링크 만들기' }).click();
    const reviewShare = await share.getByLabel('공유 링크').inputValue();
    await writeFile(join(evidenceDir, 'review-share-url.txt'), reviewShare + '\n');
    await artifact('review-world', { worldId, retainedAssetIds: sharedJobs.map((job) => job.assetId) });
});
