import { qualities, type Api, type AssetDetail, type GenerationInput, type Job } from './contracts';
import { ApiError } from './errors';
import { decodeImage } from './validation';
import { assertMockAssetUnused, mockWorldApi } from './mock-world-api';

type MockScenario = 'success' | 'oom' | 'worker-lost' | 'offline' | 'loading';
interface MockJob {
    id: string;
    resultId: string;
    params: Job['params'];
    preview: string;
    scenario: MockScenario;
    submittedAt: number;
    canceledAt?: number;
    assetName?: string;
    deleted?: boolean;
}

const mockJobsKey = 'pocketverse:mock:jobs';
const queueMax = 5;
const duration = 10_500;
const failureAt = 5_200;
const iso = (time: number) => new Date(time).toISOString();

function scenarioForLocation(): MockScenario {
    const scenario = new URLSearchParams(location.search).get('mock');
    return scenario === 'oom' || scenario === 'worker-lost' || scenario === 'offline' || scenario === 'loading' ? scenario : 'success';
}

function readMockJobs(): MockJob[] {
    return JSON.parse(localStorage.getItem(mockJobsKey) ?? '[]');
}

function writeMockJobs(jobs: MockJob[]): void {
    localStorage.setItem(mockJobsKey, JSON.stringify(jobs));
}

function mockSnapshots(jobs: MockJob[], now = Date.now()) {
    let available = 0;
    let position = 0;
    return jobs.map((mock) => {
        const { id, scenario, submittedAt, canceledAt, params, resultId } = mock;
        const delay = scenario === 'loading' ? 7_500 : 3_100;
        const start = scenario === 'offline' ? Infinity : Math.max(submittedAt + delay, available);
        const failed = scenario === 'oom' || scenario === 'worker-lost';
        const finish = start + (failed ? failureAt : duration);
        const elapsed = now - start;
        const job: Job = {
            jobId: id, params, status: 'queued', stage: null, progress: 0, position: null,
            queuedAt: iso(submittedAt), startedAt: null, finishedAt: null, assetId: null, error: null,
        };
        if (canceledAt !== undefined) {
            job.status = 'canceled';
            job.finishedAt = iso(canceledAt);
            return { mock, job };
        }
        if (Number.isFinite(finish)) available = finish;
        if (elapsed < 0) {
            job.position = position++;
            return { mock, job };
        }
        job.startedAt = iso(start);
        job.stage = elapsed < 1800 ? 'preprocessing' : elapsed < 3600 ? 'encoding' :
            elapsed < 7000 ? 'sampling' : elapsed < 8800 ? 'decoding' : 'saving';
        job.status = job.stage;
        job.progress = Math.min(1, elapsed / duration);
        if (now >= finish) {
            job.finishedAt = iso(finish);
            if (failed) {
                job.status = 'failed';
                job.progress = failureAt / duration;
                job.stage = 'sampling';
                job.error = scenario === 'worker-lost' ? { code: 'WORKER_LOST', message: 'MOCK: worker lost' } :
                    { code: 'GPU_OOM', message: 'MOCK: simulated GPU memory exhaustion' };
            } else {
                job.status = 'succeeded';
                job.assetId = resultId;
            }
        }
        return { mock, job };
    });
}

async function makeMockThumbnail(file: File): Promise<string> {
    const image = await decodeImage(file);
    try {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 320 / Math.max(image.width, image.height));
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/webp', 0.78);
    } finally {
        image.close();
    }
}

function mockAsset({ mock, job }: ReturnType<typeof mockSnapshots>[number]): AssetDetail {
    const { quality, seed, name } = mock.params;
    const count = qualities[quality].count;
    return {
        asset: {
            assetId: mock.resultId, name: mock.assetName ?? name, createdAt: job.finishedAt!,
            source: { quality, seed },
            // The procedural engine fixture has 17 float32 fields and a count-dependent header.
            ply: { gaussianCount: count, fileSizeBytes: count * 68 + 410 + String(count).length },
            metrics: { totalSeconds: duration / 1000 },
        },
        urls: {
            ply: '/mock-fixtures/idol-fixture-' + count + '.ply',
            preview: mock.preview,
            thumbnail: mock.preview,
        },
        urlsExpireAt: iso(Date.now() + 600_000),
    };
}

function findMockAsset(id: string, jobs: MockJob[]) {
    const found = mockSnapshots(jobs).find(({ mock, job }) => job.assetId === id && !mock.deleted);
    if (!found) throw new ApiError('NOT_FOUND');
    return found;
}

export const mockApi: Api = {
    ...mockWorldApi((id) => {
        const found = mockSnapshots(readMockJobs()).find(({ mock, job }) => job.assetId === id && !mock.deleted);
        return found && mockAsset(found);
    }),
    async generate(input: GenerationInput, signal) {
        const scenario = scenarioForLocation();
        const preview = await makeMockThumbnail(input.image);
        signal?.throwIfAborted();
        const jobs = readMockJobs();
        const submittedAt = Date.now();
        const position = mockSnapshots(jobs, submittedAt).filter(({ job }) => job.status === 'queued').length;
        if (position >= queueMax) throw new ApiError('QUEUE_FULL');
        const id = crypto.randomUUID();
        const filename = input.image.name.replace(/\.[^.]+$/, '');
        jobs.push({
            id, resultId: crypto.randomUUID(), submittedAt, preview, scenario,
            params: {
                mode: input.mode, quality: input.quality, seed: input.seed ?? crypto.getRandomValues(new Uint32Array(1))[0] >>> 1,
                name: input.name ?? (Array.from(filename.trim()).slice(0, 80).join('') || '새 오브젝트'),
            },
        });
        writeMockJobs(jobs);
        return { jobId: id, position, status: 'queued' };
    },
    async getJob(id) {
        const found = mockSnapshots(readMockJobs()).find(({ job }) => job.jobId === id);
        if (!found) throw new ApiError('NOT_FOUND');
        return found.job;
    },
    async cancelJob(id) {
        const jobs = readMockJobs();
        const now = Date.now();
        const found = mockSnapshots(jobs, now).find(({ job }) => job.jobId === id);
        if (!found) throw new ApiError('NOT_FOUND');
        if (found.job.status !== 'queued') throw new ApiError('JOB_NOT_CANCELABLE');
        found.mock.canceledAt = now;
        writeMockJobs(jobs);
    },
    async getGpu() {
        const jobs = mockSnapshots(readMockJobs());
        const queued = jobs.filter(({ job }) => job.status === 'queued');
        const newest = queued.at(-1)?.mock.scenario;
        const busy = jobs.some(({ job }) => job.startedAt && !job.finishedAt);
        const state = busy ? 'busy' : newest === 'offline' ? 'offline' : newest === 'loading' ? 'loading' : 'ready';
        return { worker: { state }, queue: { queued: queued.length, max: queueMax } };
    },
    async listAssets() {
        const scenario = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('mock');
        if (scenario === 'network') throw new ApiError('NETWORK');
        if (scenario === 'service-unavailable') {
            throw new ApiError('SERVICE_UNAVAILABLE', { service: 'database' });
        }
        const items = mockSnapshots(readMockJobs())
            .filter(({ job, mock }) => job.status === 'succeeded' && !mock.deleted)
            .reverse().slice(0, 50).map(mockAsset).map(({ asset, urls, urlsExpireAt }) => ({
                assetId: asset.assetId, name: asset.name, createdAt: asset.createdAt, quality: asset.source.quality,
                thumbnailUrl: urls.thumbnail, urlsExpireAt, ...asset.ply,
            }));
        return { items };
    },
    async getAsset(id) { return mockAsset(findMockAsset(id, readMockJobs())); },
    async renameAsset(id, name) {
        const jobs = readMockJobs();
        const found = findMockAsset(id, jobs);
        found.mock.assetName = name;
        writeMockJobs(jobs);
        return mockAsset(found);
    },
    async deleteAsset(id) {
        const jobs = readMockJobs();
        const { mock } = findMockAsset(id, jobs);
        assertMockAssetUnused(id);
        mock.deleted = true;
        writeMockJobs(jobs);
    },
};
