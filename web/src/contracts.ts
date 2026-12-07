import type { Normalization, WorldDocument } from '@pocketverse/engine';

export type InputMode = 'real' | 'synthetic';
export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export const qualities = {
    low: { label: '낮음', mb: '2.2', count: 32768 },
    medium: { label: '보통', mb: '4.5', count: 65536 },
    high: { label: '높음', mb: '8.9', count: 131072 },
    ultra: { label: '최고', mb: '17.8', count: 262144 },
} satisfies Record<Quality, { label: string; mb: string; count: number }>;

export const stages = [
    { key: 'queued', label: '대기' },
    { key: 'preprocessing', label: '전처리' },
    { key: 'encoding', label: '인코딩' },
    { key: 'sampling', label: '샘플링' },
    { key: 'decoding', label: '디코딩' },
    { key: 'saving', label: '저장' },
] as const;

type ActiveStatus = typeof stages[number]['key'];
export type JobStatus = ActiveStatus | 'succeeded' | 'failed' | 'canceled';
export type GenerationInput = { image: File; mode: InputMode; quality: Quality; seed?: number; name?: string };

export interface Job {
    jobId: string;
    status: JobStatus;
    stage: Exclude<ActiveStatus, 'queued'> | null;
    progress: number;
    position: number | null;
    params: { mode: InputMode; quality: Quality; seed: number; name: string };
    assetId: string | null;
    error: { code: string; message: string } | null;
    queuedAt: string;
    startedAt: string | null;
    finishedAt: string | null;
}

export interface GpuStatus {
    worker: { state: 'offline' | 'loading' | 'ready' | 'busy' | 'error'; error?: { code: string } | null };
    queue: { queued: number; max: number };
}

export interface AssetSummary {
    assetId: string;
    name: string;
    createdAt: string;
    quality: Quality;
    gaussianCount: number;
    fileSizeBytes: number;
    thumbnailUrl: string;
    urlsExpireAt?: string;
}

export interface AssetFiles {
    urls: { ply: string; preview: string; thumbnail: string };
    urlsExpireAt: string;
}

export interface AssetDetail extends AssetFiles {
    asset: {
        assetId: string;
        name: string;
        createdAt: string;
        source: { quality: Quality; seed: number };
        ply: { gaussianCount: number; fileSizeBytes: number };
        normalization?: Normalization;
        metrics?: { totalSeconds?: number };
    };
}

export type WorldInput = Pick<WorldDocument, 'name' | 'environmentId'>;
export type WorldShare = { token: string; url: string };
export interface WorldRecord {
    world: WorldDocument;
    createdAt: string;
    updatedAt: string;
    revision: number;
    share: WorldShare | null;
}
export interface SharedAsset extends Pick<AssetFiles, 'urls'> {
    name: string;
    normalization?: Normalization;
}
export interface SharedWorld {
    world: WorldDocument;
    assets: Record<string, SharedAsset>;
}
export interface WorldSummary extends WorldInput {
    worldId: string;
    objectCount: number;
    createdAt: string;
    updatedAt: string;
}

export interface Api {
    generate(input: GenerationInput, signal?: AbortSignal): Promise<{ jobId: string; status: 'queued'; position: number }>;
    getJob(id: string, signal?: AbortSignal): Promise<Job>;
    cancelJob(id: string): Promise<void>;
    getGpu(signal?: AbortSignal): Promise<GpuStatus>;
    listAssets(signal?: AbortSignal): Promise<{ items: AssetSummary[] }>;
    getAsset(id: string, signal?: AbortSignal): Promise<AssetDetail>;
    renameAsset(id: string, name: string): Promise<AssetDetail>;
    deleteAsset(id: string): Promise<void>;
    listWorlds(signal?: AbortSignal): Promise<{ items: WorldSummary[] }>;
    createWorld(input: WorldInput): Promise<WorldRecord>;
    getWorld(id: string, signal?: AbortSignal): Promise<WorldRecord>;
    saveWorld(id: string, world: WorldDocument, revision: number): Promise<WorldRecord>;
    renameWorld(id: string, name: string): Promise<WorldRecord>;
    deleteWorld(id: string): Promise<void>;
    createShare(id: string): Promise<WorldShare>;
    revokeShare(id: string): Promise<void>;
    getSharedFile(path: string, signal: AbortSignal): Promise<Blob>;
    getSharedWorld(token: string, signal?: AbortSignal): Promise<SharedWorld>;
}
