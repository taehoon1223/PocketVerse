import type { WorldDocument } from '@pocketverse/engine';
import type { Api, AssetDetail, SharedAsset, WorldInput, WorldRecord } from './contracts';
import { authorization, expireSession } from './auth';
import { defaultCamera, environments } from './environments';
import { ApiError } from './errors';

const key = 'pocketverse:mock:worlds';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function readWorlds(): WorldRecord[] {
    const records: WorldRecord[] = JSON.parse(localStorage.getItem(key) ?? '[]');
    return records.map((record) => ({ ...record, revision: record.revision ?? 1, share: record.share ?? null }));
}

function writeWorlds(records: WorldRecord[]) {
    localStorage.setItem(key, JSON.stringify(records));
}

function requireWorld(records: WorldRecord[], id: string) {
    const record = uuid.test(id) && records.find(({ world }) => world.worldId === id);
    if (!record) throw new ApiError('NOT_FOUND');
    return record;
}

function validateName(name: string) {
    if (!name.trim() || Array.from(name).length > 80) throw new ApiError('VALIDATION_ERROR');
}

function requireEnvironment({ environmentId }: WorldInput) {
    const environment = environments.find(({ id }) => id === environmentId);
    if (!environment) throw new ApiError('VALIDATION_ERROR');
    return environment;
}

function validateDocument(id: string, world: WorldDocument) {
    validateName(world.name);
    requireEnvironment(world);
    const { camera, settings: { grid, snap, background }, objects } = world;
    const numbers = (tuple: number[], size: number) => tuple.length === size && Array.from(tuple).every(Number.isFinite);
    const positive = (value: number) => Number.isFinite(value) && value > 0;
    if (world.schemaVersion !== 1 || world.worldId !== id || !numbers(camera.position, 3) || !numbers(camera.target, 3) ||
        !positive(camera.fovDeg) || camera.fovDeg > 179 || !/^#[0-9a-f]{6}$/i.test(background) ||
        typeof grid.visible !== 'boolean' || typeof snap.enabled !== 'boolean' ||
        ![grid.size, snap.translate, snap.rotateDeg, snap.scale].every(positive) || objects.length > 64 ||
        new Set(objects.map(({ instanceId }) => instanceId)).size !== objects.length ||
        new TextEncoder().encode(JSON.stringify(world)).length > 1_000_000) {
        throw new ApiError('VALIDATION_ERROR');
    }
    for (const object of objects) {
        validateName(object.name);
        if (!uuid.test(object.instanceId) || !uuid.test(object.assetId) || !numbers(object.position, 3) ||
            !numbers(object.rotation, 4) || !numbers(object.scale, 3) ||
            typeof object.visible !== 'boolean' || typeof object.locked !== 'boolean') {
            throw new ApiError('VALIDATION_ERROR');
        }
    }
}

export function assertMockAssetUnused(assetId: string) {
    const worlds = readWorlds().filter(({ world }) => world.objects.some((object) => object.assetId === assetId))
        .map(({ world: { worldId, name } }) => ({ worldId, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.worldId.localeCompare(b.worldId));
    if (worlds.length) throw new ApiError('ASSET_IN_USE', { worlds });
}

function requireSharedWorld(token: string) {
    const record = readWorlds().find(({ share }) => share?.token === token);
    if (!record) throw new ApiError('NOT_FOUND');
    return record.world;
}

export function mockWorldApi(getAsset: (id: string) => AssetDetail | undefined): Pick<Api,
    'listWorlds' | 'createWorld' | 'getWorld' | 'saveWorld' | 'renameWorld' | 'deleteWorld' |
    'createShare' | 'revokeShare' | 'getSharedWorld' | 'getSharedFile'> {
    const simulatedFailures = new Set<string>();
    return {
        async listWorlds(signal) {
            if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('mock') === 'world-list-loading') {
                await new Promise((resolve) => setTimeout(resolve, 1_500));
            }
            signal?.throwIfAborted();
            const items = readWorlds().reverse().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 50)
                .map(({ world: { worldId, name, environmentId, objects }, createdAt, updatedAt }) => ({
                    worldId, name, environmentId, objectCount: objects.length, createdAt, updatedAt,
                }));
            return { items };
        },
        async createWorld(input) {
            validateName(input.name);
            const environment = requireEnvironment(input);
            const now = new Date().toISOString();
            const record: WorldRecord = {
                world: {
                    schemaVersion: 1, worldId: crypto.randomUUID(), name: input.name, environmentId: environment.id,
                    camera: defaultCamera(environment),
                    settings: {
                        background: environment.background, grid: { visible: true, size: 0.1 },
                        snap: { enabled: false, translate: 0.1, rotateDeg: 15, scale: 0.1 },
                    },
                    objects: [],
                },
                createdAt: now, updatedAt: now, revision: 1, share: null,
            };
            writeWorlds([...readWorlds(), record]);
            return record;
        },
        async getWorld(id, signal) {
            signal?.throwIfAborted();
            return requireWorld(readWorlds(), id);
        },
        async saveWorld(id, world, revision) {
            const records = readWorlds();
            const record = requireWorld(records, id);
            const scenario = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('mock');
            const simulation = scenario + ':' + id;
            if (scenario === 'world-save-unauthorized' && !simulatedFailures.has(simulation)) {
                simulatedFailures.add(simulation);
                expireSession((await authorization()).epoch);
                throw new ApiError('UNAUTHORIZED');
            }
            if (scenario === 'world-conflict' && !simulatedFailures.has(simulation)) {
                simulatedFailures.add(simulation);
                record.revision++;
                record.updatedAt = new Date().toISOString();
                writeWorlds(records);
            }
            if (revision !== record.revision) throw new ApiError('WORLD_CONFLICT', { revision: record.revision });
            validateDocument(id, world);
            const missing = [...new Set(world.objects.map(({ assetId }) => assetId))].filter((assetId) => !getAsset(assetId));
            if (missing.length) throw new ApiError('VALIDATION_ERROR', { missingAssetIds: missing });
            if (scenario === 'world-save-failure' && !simulatedFailures.has(simulation)) {
                simulatedFailures.add(simulation);
                throw new ApiError('INTERNAL');
            }
            record.world = world;
            record.revision++;
            record.updatedAt = new Date().toISOString();
            writeWorlds(records);
            return record;
        },
        async renameWorld(id, name) {
            const records = readWorlds();
            const record = requireWorld(records, id);
            validateName(name);
            record.world.name = name;
            record.revision++;
            record.updatedAt = new Date().toISOString();
            writeWorlds(records);
            return record;
        },
        async deleteWorld(id) {
            const records = readWorlds();
            const record = requireWorld(records, id);
            writeWorlds(records.filter((item) => item !== record));
        },
        async createShare(id) {
            const records = readWorlds();
            const record = requireWorld(records, id);
            if (!record.share) {
                const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
                record.share = { token, url: '/s/' + token };
                writeWorlds(records);
            }
            return record.share;
        },
        async revokeShare(id) {
            const records = readWorlds();
            requireWorld(records, id).share = null;
            writeWorlds(records);
        },
        async getSharedFile(path, signal) {
            signal.throwIfAborted();
            const match = /^\/api\/v1\/shared\/([\w-]+)\/assets\/([\w-]+)\/(ply|preview|thumbnail)$/.exec(path);
            if (!match) throw new ApiError('NOT_FOUND');
            const [, token, id, kind] = match;
            const world = requireSharedWorld(token);
            const detail = world.objects.some(({ assetId }) => assetId === id) && getAsset(id);
            if (!detail) throw new ApiError('NOT_FOUND');
            const response = await fetch(detail.urls[kind as keyof SharedAsset['urls']], { signal });
            if (!response.ok) throw new ApiError('INTERNAL');
            return response.blob();
        },
        async getSharedWorld(token, signal) {
            signal?.throwIfAborted();
            const world = requireSharedWorld(token);
            const assets: Record<string, SharedAsset> = {};
            for (const { assetId } of world.objects) {
                if (assets[assetId]) continue;
                const detail = getAsset(assetId);
                if (!detail) throw new ApiError('NOT_FOUND');
                const { asset } = detail;
                const base = `/api/v1/shared/${token}/assets/${assetId}`;
                assets[assetId] = { name: asset.name, normalization: asset.normalization,
                    urls: { ply: base + '/ply', preview: base + '/preview', thumbnail: base + '/thumbnail' } };
            }
            return { world, assets };
        },
    };
}
