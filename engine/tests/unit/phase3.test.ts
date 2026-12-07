import { readFileSync } from 'node:fs';
import { Entity, Vec3, type AppBase } from 'playcanvas';
import { describe, expect, it, vi } from 'vitest';
import { createWorldDocument, ENVIRONMENTS, PocketWorld, WorldLoadError, type ObjectInstance, type WorldDocument } from '../../src/index.js';
import { AssetPool } from '../../src/asset-pool.js';
import { defaultPlacement } from '../../src/environments.js';
import { History } from '../../src/history.js';
import { identityTransform, type Vec3Tuple } from '../../src/state.js';

describe('environment defaults', () => {
    it('keeps five room placements apart for one-metre Idol footprints', () => {
        const positions: Vec3Tuple[] = [];
        for (let i = 0; i < 5; i++) {
            const { position, scale } = defaultPlacement('env.room', positions);
            for (const other of positions) {
                expect(Math.hypot(position[0] - other[0], position[2] - other[2])).toBeGreaterThan(Math.SQRT2 * scale[0]);
            }
            positions.push(position);
        }
    });

    const catalog = JSON.parse(readFileSync(new URL('../../../shared/environments.json', import.meta.url), 'utf8'));
    it('matches the canonical catalog and creates independent documents', () => {
        expect(ENVIRONMENTS).toEqual(catalog.environments);
        for (const info of ENVIRONMENTS) {
            const doc = createWorldDocument('world', info.id, 'Fixture world');
            expect(doc).toMatchObject({
                worldId: 'world', name: 'Fixture world', environmentId: info.id, camera: info.camera, objects: [],
                settings: { background: info.background, grid: { visible: true, size: 0.1 }, snap: { enabled: false } },
            });
            doc.camera.position[0] += 1;
            expect(doc.camera.position).not.toEqual(info.camera.position);
        }
    });

    it.each(ENVIRONMENTS)('fills the first free placement in $id', ({ id }) => {
        const positions: Vec3Tuple[] = [];
        const expected = ({
            'env.room': { position: [0, 0, 0], scale: [0.9, 0.9, 0.9] },
            'env.desk': { position: [0, 0.78, 0.19], scale: [0.29, 0.29, 0.29] },
            'env.gallery': { position: [0, 0.89, 0.32], scale: [0.75, 0.75, 0.75] },
        })[id];
        expect(defaultPlacement(id, [])).toEqual(expected);
        for (let i = 0; i < 64; i++) positions.push(defaultPlacement(id, positions).position);
        expect(new Set(positions.map(String)).size).toBe(64);
        expect(defaultPlacement(id, positions.slice(1)).position).toEqual(positions[0]);
        const nearby = [...positions[0]] as Vec3Tuple;
        nearby[0] += 0.04;
        expect(defaultPlacement(id, [nearby]).position).toEqual(positions[1]);
    });
});

it('rejects with WebGL2UnavailableError when the canvas cannot open WebGL2', async () => {
    const getContext = vi.fn().mockReturnValue(null);
    const canvas = { getContext } as unknown as HTMLCanvasElement;
    await expect(PocketWorld.create({ canvas, resolveAsset: vi.fn() })).rejects.toMatchObject({
        name: 'WebGL2UnavailableError',
        cause: expect.any(Error),
    });
    expect(getContext).toHaveBeenCalledWith('webgl2', expect.any(Object));
});

it('caps history at 100, clears redo on new records, and keeps rejected replays retryable', async () => {
    const history = new History(vi.fn());
    const replay = () => history.replay('undo', vi.fn());
    const removed: number[] = [];
    for (let i = 0; i < 105; i++) history.record({ undo: () => { removed.push(i); }, redo: vi.fn() });
    for (let i = 0; i < 100; i++) expect(await replay()).toBe(true);
    expect(removed).toEqual(Array.from({ length: 100 }, (_, i) => 104 - i));
    expect(await replay()).toBe(false);
    const undo = vi.fn().mockRejectedValueOnce(new Error('Fixture failure')).mockResolvedValueOnce(undefined);
    history.record({ undo, redo: vi.fn() });
    expect(await history.replay('redo', vi.fn())).toBe(false);
    await expect(replay()).rejects.toThrow('Fixture failure');
    expect(await replay()).toBe(true);
    history.clear();
    expect(await history.replay('redo', vi.fn())).toBe(false);
});

function mockWorld() {
    const mockApp = {} as AppBase;
    const worldChanged = vi.fn();
    const historyChanged = vi.fn();
    const camera = new Entity('Mock camera', mockApp);
    Object.assign(camera, { camera: { fov: 50 } });
    const document = createWorldDocument('fixture-world', 'env.desk', 'Fixture world');
    const gizmo = { detach: vi.fn(), attach: vi.fn(), setShapeEnabled: vi.fn() };
    let pending: Promise<void> | undefined;
    const world = Object.assign(Object.create(PocketWorld.prototype), {
        options: { preview: false }, document, camera,
        controls: { focusPoint: new Vec3(), reset: vi.fn() },
        history: new History(historyChanged),
        assets: new AssetPool(async (id: string) => {
            if (id.startsWith('missing')) throw new Error(id);
            await pending;
            return { normalization: identityTransform() };
        }, vi.fn()),
        pendingAdds: 0, worldRevision: 0, selectionRevision: 0, mode: 'translate', gridSize: 0,
        instances: new Map(), root: new Entity('Mock root', mockApp), selected: null, disposeEnvironment: vi.fn(),
        listeners: {
            objectLoaded: new Set(), objectError: new Set(), selectionChanged: new Set(),
            transformChanged: new Set(), worldChanged: new Set([worldChanged]), historyChanged: new Set([historyChanged]),
        },
        gizmos: { translate: gizmo, rotate: gizmo, scale: gizmo },
        makeInstance(data: ObjectInstance) {
            const entity = new Entity(data.instanceId, mockApp);
            entity.setLocalPosition(...data.position);
            entity.setLocalRotation(...data.rotation);
            entity.setLocalScale(...data.scale);
            return { data, entity };
        },
    }) as PocketWorld;
    // Swap the mount with a document-only stand-in. Depth and disposal are tested in Chrome.
    vi.spyOn(world as unknown as { replaceEnvironment(id: string, background: string): void }, 'replaceEnvironment')
        .mockImplementation((id, background) => { document.environmentId = id; document.settings.background = background; });
    return { world, gizmo, worldChanged, historyChanged, waitForAsset: (promise: Promise<void>) => { pending = promise; } };
}

it('records edits, preserves placement/order/properties, and leaves selection, camera, grid and snap out of history', async () => {
    const { world, gizmo, worldChanged } = mockWorld();
    const first = await world.addObject({ assetId: 'fixture-first' });
    const middle = await world.addObject({ assetId: 'fixture-middle' });
    const third = await world.addObject({ assetId: 'fixture-last' });
    world.select(middle);
    world.setTransform(middle, { position: [2, 1, 0] });
    world.updateObject(middle, { name: 'Renamed fixture', locked: true });
    expect(gizmo.detach).toHaveBeenCalled();
    expect(() => world.setTransform(middle, { position: [3, 0, 0] })).toThrow('locked');
    expect(() => world.removeObject(middle)).toThrow('locked');
    world.select(null);
    gizmo.attach.mockClear();
    world.select(middle);
    expect(gizmo.attach).not.toHaveBeenCalled();
    world.updateObject(middle, { locked: false, visible: false });
    const beforeRemove = world.getWorldState().objects;
    world.removeObject(middle);
    world.setGrid({ visible: false, size: 0.2 });
    const snap = { enabled: true, translate: 0.25, rotateDeg: 15, scale: 0.1 };
    world.setSnap(snap);
    const camera: WorldDocument['camera'] = { position: [2, 2, 2], target: [0, 1, 0], fovDeg: 45 };
    world.setCamera(camera);
    expect(await world.undo()).toBe(true);
    expect(world.getWorldState().objects).toEqual(beforeRemove);
    expect(world.getWorldState().objects.map((o) => o.instanceId)).toEqual([first, middle, third]);
    expect(await world.undo()).toBe(true);
    expect(world.getWorldState().objects[1]).toMatchObject({ visible: true, locked: true, name: 'Renamed fixture' });
    expect(await world.undo()).toBe(true);
    expect(await world.undo()).toBe(true);
    expect(world.getWorldState().objects[1].position).toEqual([-0.48, 0.78, 0.19]);
    const copied = await world.duplicateObject(middle);
    expect(world.getWorldState().objects.at(-1)).toMatchObject({ instanceId: copied, position: [-0.48 + 0.25, 0.78, 0.19] });
    expect(await world.redo()).toBe(false);
    world.setEnvironment('env.room');
    expect(await world.undo()).toBe(true);
    expect(world.getWorldState()).toMatchObject({
        environmentId: 'env.desk', camera, settings: { grid: { visible: false, size: 0.2 }, snap },
    });
    expect(worldChanged.mock.calls.flatMap(([event]) => event.reason)).toEqual([
        'add', 'add', 'add', 'transform', 'update', 'update', 'remove', 'settings', 'settings', 'settings',
        'undo', 'undo', 'undo', 'undo', 'add', 'environment', 'undo',
    ]);
});

it('rejects edits while undo is restoring an asset and aggregates all failed instances atomically', async () => {
    const { world, historyChanged, waitForAsset } = mockWorld();
    const first = await world.addObject({ assetId: 'fixture-existing' });
    const removed = await world.addObject({ assetId: 'fixture-removed' });
    world.removeObject(removed);
    let release!: () => void;
    waitForAsset(new Promise<void>((resolve) => { release = resolve; }));
    const undone = world.undo();
    expect(historyChanged).toHaveBeenLastCalledWith({ busy: true, canUndo: true, canRedo: false });
    for (const edit of [
        () => world.removeObject(first), () => world.updateObject(first, { visible: false }),
        () => world.setTransform(first, {}), () => world.setEnvironment('env.gallery'),
    ]) expect(edit).toThrow('Undo or redo is in progress');
    await expect(world.addObject({ assetId: 'fixture-new' })).rejects.toThrow('Undo or redo is in progress');
    await expect(world.duplicateObject(first)).rejects.toThrow('Undo or redo is in progress');
    release();
    expect(await undone).toBe(true);
    expect(historyChanged).toHaveBeenLastCalledWith({ busy: false, canUndo: true, canRedo: true });
    const before = world.getWorldState();
    const misses = ['missing-1', 'missing-2', 'missing-1'].map((assetId, i) => ({ ...before.objects[0], assetId, instanceId: String(i) }));
    const failed = world.loadWorldState({ ...before, objects: [...misses, ...before.objects] });
    await expect(failed).rejects.toBeInstanceOf(WorldLoadError);
    await expect(failed).rejects.toMatchObject({ failures: misses.map(({ assetId, instanceId }) => ({ assetId, instanceId, error: expect.any(Error) })) });
    expect(world.getWorldState()).toEqual(before);
    expect(await world.redo()).toBe(true);
    await world.loadWorldState(before);
    expect(await world.undo()).toBe(false);
    expect(await world.redo()).toBe(false);
});

it('groups a full gizmo drag into one transform and publishes it after the last move', async () => {
    const { world, worldChanged } = mockWorld();
    const id = await world.addObject({ assetId: 'fixture-drag' });
    const [before] = world.getWorldState().objects;
    const probe = world as unknown as {
        instances: Map<string, { entity: Entity }>;
        drag: { instanceId: string; before: typeof before };
        finishDrag(): void;
    };
    probe.drag = { instanceId: id, before };
    const { entity } = probe.instances.get(id)!;
    entity.setLocalPosition(1, 0, 0);
    entity.setLocalPosition(2, 0, 0);
    expect(world.getWorldState().objects[0].position).toEqual(before.position);
    expect(worldChanged.mock.calls).toEqual([[{ reason: 'add' }]]);
    probe.finishDrag();
    expect(worldChanged.mock.calls).toEqual([[{ reason: 'add' }], [{ reason: 'transform' }]]);
    expect(world.getWorldState().objects[0].position).toEqual([2, 0, 0]);
    expect(await world.undo()).toBe(true);
    expect(world.getWorldState().objects[0].position).toEqual(before.position);
    expect(await world.undo()).toBe(true);
    expect(world.getWorldState().objects).toHaveLength(0);
});
