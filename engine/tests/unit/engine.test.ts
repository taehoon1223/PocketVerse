import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { FormatsPlugin } from 'ajv-formats';
import { DragGizmo, Entity, EventHandler, Quat, RotateGizmo, Vec3, type AppBase } from 'playcanvas';
import { describe, expect, it, vi } from 'vitest';
import { AssetPool } from '../../src/asset-pool.js';
import { createWorldDocument, PocketWorld, type Normalization, type ObjectInstance } from '../../src/index.js';
import { History } from '../../src/history.js';
import { applySnap } from '../../src/snap.js';
import { defaultIdolNormalization, identityTransform } from '../../src/state.js';
import { fixtureCounts, makeFixture } from '../../scripts/make-fixtures.mjs';

const addFormats: FormatsPlugin = createRequire(import.meta.url)('ajv-formats');

it('reports readiness across all splat layers for each rendered frame until destruction', () => {
    const gsplat = new EventHandler();
    const app = Object.assign(new EventHandler(), { systems: { gsplat }, destroy: vi.fn() });
    const world = Object.assign(Object.create(PocketWorld.prototype), {
        app, lifetime: new AbortController(), options: { canvas: new EventTarget() },
        instances: new Map(), listeners: { frameRendered: new Set() },
    }) as PocketWorld;
    world['trackRenderedFrames']();
    const received = vi.fn();
    world.on('frameRendered', received);
    app.fire('postrender');
    gsplat.fire('frame:ready', {}, {}, false, 0);
    gsplat.fire('frame:ready', {}, {}, true, 0);
    app.fire('postrender');
    gsplat.fire('frame:ready', {}, {}, true, 2);
    app.fire('postrender');
    gsplat.fire('frame:ready', {}, {}, true, 0);
    app.fire('postrender');
    app.fire('postrender');
    world.destroy();
    expect(gsplat.hasEvent('frame:ready')).toBe(false);
    expect(app.hasEvent('postrender')).toBe(false);
    app.fire('postrender');
    expect(received.mock.calls.flat()).toEqual([
        { frame: 1, splatsReady: false, loadingCount: null },
        { frame: 2, splatsReady: false, loadingCount: 0 },
        { frame: 3, splatsReady: false, loadingCount: 2 },
        { frame: 4, splatsReady: true, loadingCount: 0 },
        { frame: 5, splatsReady: false, loadingCount: 0 },
    ]);
});

describe('World document', () => {
    it('round-trips transformed instances as schema-valid JSON', () => {
        const ajv = new Ajv2020();
        addFormats(ajv);
        const schema = JSON.parse(readFileSync(new URL('../../../shared/schemas/world.schema.json', import.meta.url), 'utf8'));
        const validate = ajv.compile(schema);
        const document = createWorldDocument(crypto.randomUUID(), 'env.desk', 'Fixture world');
        const assetId = crypto.randomUUID();
        document.objects = [
            { ...identityTransform(), instanceId: crypto.randomUUID(), assetId, name: 'fixture 1', visible: false, locked: true },
            {
                ...identityTransform(), instanceId: crypto.randomUUID(), assetId, name: 'fixture 2', visible: true, locked: false,
                position: [-2, 0.54, 3.2], rotation: [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)], scale: [0.6, 0.8, 1.1],
            },
        ];
        const restored: unknown = JSON.parse(JSON.stringify(document));
        expect(validate(restored), JSON.stringify(validate.errors)).toBe(true);
        expect(restored).toEqual(document);
    });
});

describe('asset reference counting', () => {
    it('shares concurrent callers, unloads once on last release, and reloads after eviction', async () => {
        const mockLoad = vi.fn(async (id: string) => ({ id }));
        const mockDispose = vi.fn();
        const pool = new AssetPool(mockLoad, mockDispose);
        const [first, second] = await Promise.all([pool.acquire('a'), pool.acquire('a')]);
        expect(second).toBe(first);
        expect(mockLoad).toHaveBeenCalledTimes(1);
        pool.release('a');
        expect(mockDispose).not.toHaveBeenCalled();
        pool.release('a');
        expect(pool.size).toBe(0);
        expect(mockDispose).toHaveBeenCalledExactlyOnceWith(first);
        expect(await pool.acquire('a')).not.toBe(first);
        expect(mockLoad).toHaveBeenCalledTimes(2);
        pool.release('a');
    });

    it('allows a retry once all callers release a failed load', async () => {
        const mockLoad = vi.fn<(id: string) => Promise<string>>()
            .mockRejectedValueOnce(new Error('fixture load failed'))
            .mockResolvedValueOnce('fixture loaded');
        const mockDispose = vi.fn();
        const pool = new AssetPool(mockLoad, mockDispose);
        await expect(pool.acquire('a')).rejects.toThrow('fixture load failed');
        pool.release('a');
        expect(mockDispose).not.toHaveBeenCalled();
        await expect(pool.acquire('a')).resolves.toBe('fixture loaded');
        pool.release('a');
    });

    it('accepts a different normalization once the last instance releases the asset', async () => {
        // Exercise the real add/remove methods and reference pool with a renderer double.
        const mockLoad = vi.fn(async () => ({ normalization: identityTransform() }));
        const mockDispose = vi.fn();
        const world = Object.assign(Object.create(PocketWorld.prototype), {
            options: { preview: true },
            history: new History(vi.fn()),
            assets: new AssetPool(mockLoad, mockDispose),
            instances: new Map(),
            listeners: { objectLoaded: new Set(), worldChanged: new Set() },
            pendingAdds: 0,
            worldRevision: 0,
            root: { addChild: vi.fn() },
            makeInstance: (data: ObjectInstance) => ({ data, entity: new Entity(data.instanceId, {} as AppBase), count: 1 }),
        }) as PocketWorld;
        const assetId = crypto.randomUUID();
        const normalization = identityTransform();
        const changed: Normalization = { ...identityTransform(), position: [0, 0.75, 0] };
        const first = await world.addObject({ assetId, normalization });
        const second = await world.addObject({ assetId });
        world.removeObject(first);
        await expect(world.addObject({ assetId, normalization: changed })).rejects.toThrow('Normalization must be consistent');
        expect(mockLoad).toHaveBeenCalledTimes(1);
        expect(mockDispose).not.toHaveBeenCalled();
        world.removeObject(second);
        expect(mockDispose).toHaveBeenCalledTimes(1);
        await expect(world.addObject({ assetId, normalization: changed })).resolves.toEqual(expect.any(String));
        expect(mockLoad).toHaveBeenCalledTimes(2);
    });
});

it('applies snap increments to the PlayCanvas delta, angle and factor calculations', () => {
    type SnapProbe = { snap: boolean; snapIncrement: number; snapAngleIncrement: number;
        _snapVector(vec: Vec3, increment: number): Vec3; _snapAngle(degrees: number): number };
    // Run the installed Gizmo methods on headless test doubles without creating a graphics device.
    const mockTranslate = Object.create(DragGizmo.prototype) as SnapProbe;
    const mockRotate = Object.create(RotateGizmo.prototype) as SnapProbe;
    const mockScale = Object.create(DragGizmo.prototype) as SnapProbe;
    const settings = { enabled: true, translate: 0.25, rotateDeg: 15, scale: 0.1 };
    const apply = () => applySnap(settings, mockTranslate, mockRotate, mockScale);
    apply();
    expect(mockTranslate._snapVector(new Vec3(0.37, -0.39, 0.02), mockTranslate.snapIncrement).toArray()).toEqual([0.25, -0.5, 0]);
    expect(mockRotate._snapAngle(38)).toBe(45);
    expect(mockScale._snapVector(new Vec3(1.23, 1, 0.86), mockScale.snapIncrement).x).toBeCloseTo(1.2);
    settings.enabled = false;
    apply();
    expect(mockRotate._snapAngle(38)).toBe(38);
});

describe('Idol-format fixture bytes', () => {
    it.each(fixtureCounts)('has the canonical header and %i little-endian vertices', (count) => {
        const { header, ply } = makeFixture(count);
        const props = ['x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity',
            'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
        expect(header.toString('ascii').split('\n')).toEqual([
            'ply', 'format binary_little_endian 1.0', `element vertex ${count}`,
            ...props.map((name) => `property float ${name}`), 'end_header', '',
        ]);
        expect(ply.subarray(0, header.length).equals(header)).toBe(true);
        expect(ply.length - header.length).toBe(count * 68);
        const first = props.map((_, index) => ply.readFloatLE(header.length + index * 4));
        expect(first.slice(3, 6)).toEqual([0, 0, 0]);
        expect(first[6] * 0.28209479177387814 + 0.5).toBeCloseTo(0.9);
        expect(1 / (1 + Math.exp(-first[9]))).toBeCloseTo(0.68);
        expect(Math.exp(first[10])).toBeCloseTo(0.008 * Math.cbrt(32768 / count), 6);
        expect(first[13]).toBeCloseTo(Math.SQRT1_2, 6);
        expect(first[14]).toBeCloseTo(Math.SQRT1_2, 6);
        expect(first.slice(15)).toEqual([0, 0]);
        expect(first[1]).toBeGreaterThan(0.44);
        expect(ply.readFloatLE(header.length + 2 * 68 + 4)).toBeLessThan(0);
        expect(ply.readFloatLE(header.length + 4 * 68 + 8)).toBeLessThan(0);
        let maxCoord = 0;
        for (let offset = header.length; offset < ply.length; offset += 68) {
            for (let axis = 0; axis < 3; axis++) maxCoord = Math.max(maxCoord, Math.abs(ply.readFloatLE(offset + axis * 4)));
        }
        expect(maxCoord).toBeLessThanOrEqual(0.5);
    });
});

it('normalizes y-down Idol bounds and places their bottom center at the instance pivot', () => {
    const centers = Float32Array.of(-0.5, -0.5, -0.125, 0.25, 0.375, 0.5);
    const fallback = defaultIdolNormalization(centers);
    expect(fallback).toEqual({
        position: [0.125, 0.375, 0.1875], rotation: [1, 0, 0, 0], scale: [1, 1, 1],
    });
    const rotation = new Quat(...fallback.rotation);
    const position = new Vec3(...fallback.position);
    expect(rotation.transformVector(new Vec3(-0.125, 0.375, 0.1875)).add(position).toArray()).toEqual([0, 0, 0]);
    expect(rotation.transformVector(new Vec3(0, -0.5, 0)).add(position).y).toBe(0.875);
});
