import { afterEach, expect, it, vi } from 'vitest';
import type { WorldRecord } from '../../src/contracts';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
});

it('sends World API operations to /api/v1 and keeps structured validation errors', async () => {
    vi.stubEnv('VITE_API_MODE', '');
    const record = { world: { worldId: 'id', name: '테스트', environmentId: 'env.room' } } as WorldRecord;
    const fetchRequest = vi.fn()
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockResolvedValueOnce(Response.json(record, { status: 201 }))
        .mockResolvedValueOnce(Response.json(record))
        .mockResolvedValueOnce(Response.json(record))
        .mockResolvedValueOnce(Response.json({ error: { code: 'VALIDATION_ERROR', details: { missingAssetIds: ['asset'] } } }, { status: 422 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchRequest);
    const { api } = await import('../../src/api');
    const { missingAssetIds, messageForError } = await import('../../src/errors');
    const signal = new AbortController().signal;
    expect(await api.listWorlds(signal)).toEqual({ items: [] });
    const input = { name: '테스트', environmentId: 'env.room' };
    expect(await api.createWorld(input)).toEqual(record);
    expect(await api.getWorld('id', signal)).toEqual(record);
    expect(await api.renameWorld('id', '새 이름')).toEqual(record);
    const error: unknown = await api.saveWorld('id', record.world).catch((cause: unknown) => cause);
    expect(missingAssetIds(error)).toEqual(['asset']);
    expect(messageForError(error)).toBe('입력값을 확인한 뒤 다시 시도해 주세요.');
    await expect(api.deleteWorld('id')).resolves.toBeUndefined();
    expect(fetchRequest.mock.calls.map(([path, options]) => [path, options.method, options.body && JSON.parse(options.body)])).toEqual([
        ['/api/v1/worlds?limit=50', undefined, undefined], ['/api/v1/worlds', 'POST', input],
        ['/api/v1/worlds/id', undefined, undefined], ['/api/v1/worlds/id', 'PATCH', { name: '새 이름' }],
        ['/api/v1/worlds/id', 'PUT', record.world], ['/api/v1/worlds/id', 'DELETE', undefined],
    ]);
    expect(fetchRequest.mock.calls[0][1].signal).toBe(signal);
    expect(fetchRequest.mock.calls[4][1].headers).toEqual({ 'Content-Type': 'application/json' });
});

it('persists Mock worlds, simulates retry and enforces saved Asset references', async () => {
    vi.stubEnv('VITE_API_MODE', 'mock');
    vi.stubGlobal('location', { search: '?mock=world-save-failure' });
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
    });
    const assetId = '4a372159-093e-4b96-a7f0-a99f2a07add1';
    store.set('pocketverse:mock:jobs', JSON.stringify([{
        id: 'mock-job', resultId: assetId, params: { name: 'MOCK 소품', quality: 'low' },
        preview: '', scenario: 'success', submittedAt: Date.now() - 60_000,
    }]));
    const { api, isMock } = await import('../../src/api');
    const { assetUsage, messageForError } = await import('../../src/errors');
    expect(isMock).toBe(true);
    const { world } = await api.createWorld({ name: '가상 전시', environmentId: 'env.gallery' });
    const { worldId } = world;
    expect(world.camera).toEqual({ position: [0, 2, 5.2], target: [0, 0.9, 0], fovDeg: 55 });
    expect(world.settings.grid).toEqual({ visible: true, size: 0.1 });
    world.objects.push({
        instanceId: 'cc105185-ab37-4589-afae-b5a6ac2293ea', assetId, name: 'MOCK 소품',
        position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false,
    });
    await expect(api.saveWorld(worldId, world)).rejects.toMatchObject({ code: 'INTERNAL' });
    await expect(api.saveWorld(worldId, world)).resolves.toMatchObject({ world });
    const conflict: unknown = await api.deleteAsset(assetId).catch((error: unknown) => error);
    expect(assetUsage(conflict)).toEqual([{ worldId, name: world.name }]);
    expect(messageForError(conflict)).toBe('월드에서 사용 중인 오브젝트는 삭제할 수 없어요.');
    await api.renameWorld(worldId, '새 전시장');
    expect((await api.listWorlds()).items).toMatchObject([{ worldId, objectCount: 1, name: '새 전시장' }]);
    vi.resetModules();
    const { api: restored } = await import('../../src/api');
    expect((await restored.getWorld(worldId)).world).toEqual({ ...world, name: '새 전시장' });
    world.objects[0].position[0] = Infinity;
    await expect(restored.saveWorld(worldId, world)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    world.objects[0].position[0] = 0;
    await restored.deleteWorld(worldId);
    await restored.deleteAsset(assetId);
    await expect(restored.saveWorld(worldId, world)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const empty = (await restored.createWorld({ name: '새 월드', environmentId: 'env.room' })).world;
    await expect(restored.saveWorld(empty.worldId, { ...empty, objects: world.objects }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR', details: { missingAssetIds: [assetId] } });
    await expect(restored.listWorlds()).resolves.toMatchObject({ items: [{ worldId: empty.worldId, objectCount: 0 }] });
});
