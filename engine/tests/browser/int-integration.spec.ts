import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import { Quat, Vec3, type Entity } from 'playcanvas';
import { PNG } from 'pngjs';
import { requireHardwareWebGl } from '../../../scripts/tests/hardware-webgl.js';
import { integrationData, integrationManifest } from '../../scripts/paths.mjs';
import type { Vec3Tuple, WorldDocument, WorldEvents } from '../../src/index.js';
import { drag, expectTransformClose, state, waitForFrames, watchErrors } from './world-helpers.js';

const evidence = join(integrationData, 'evidence');
const names = ['fig-explorer', 'food-donut', 'obj-stand-mixer', 'fur-trunk-steamer', 'obj-watering-can'];

async function project(page: Page, points: Vec3Tuple[]) {
    return page.evaluate(async (points) => {
        const { sandboxApplication } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const camera = sandboxApplication().root.findByName('Orbit camera') as Entity;
        const position = camera.getPosition().clone();
        return points.map((point) => {
            const { x, y } = camera.camera!.worldToScreen(position.set(...point));
            return { x, y };
        });
    }, points);
}

async function selected(page: Page) {
    return page.evaluate(async () => {
        const { selectedId } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        return selectedId();
    });
}

function positionBounds(bytes: Buffer, count: number) {
    const endHeader = Buffer.from('end_header\n');
    const end = bytes.indexOf(endHeader);
    expect(end).toBeGreaterThan(0);
    let offset = end + endHeader.length;
    expect(bytes.length - offset).toBe(count * 68);
    const min: Vec3Tuple = [Infinity, Infinity, Infinity];
    const max: Vec3Tuple = [-Infinity, -Infinity, -Infinity];
    for (; offset < bytes.length; offset += 68) {
        for (let axis = 0; axis < 3; axis++) {
            const value = bytes.readFloatLE(offset + 4 * axis);
            min[axis] = Math.min(min[axis], value);
            max[axis] = Math.max(max[axis], value);
        }
    }
    return { min, max };
}

test('verifies five real Idol PLY downloads, floor pivots, selection and world editing', async ({ page }) => {
    test.setTimeout(60000);
    const errors = watchErrors(page);
    const downloads = new Map<string, Promise<Buffer>>();
    page.on('response', (response) => {
        const path = new URL(response.url()).pathname;
        if (response.ok() && path.endsWith('.ply')) downloads.set(path, response.body());
    });
    await mkdir(evidence, { recursive: true });
    await page.goto('/sandbox/?phase1&manifest');
    await expect(page.locator('#stats')).toContainText('5 objects · 327,680 Gaussians');
    await waitForFrames(page);
    const initial = await state(page);
    expect(initial.objects.map(({ name }) => name).sort()).toEqual([...names].sort());

    const pivots = await page.evaluate(async () => {
        const { integrationAssets, sandboxApplication, world } =
            await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const app = sandboxApplication();
        return integrationAssets.map((asset) => {
            const { min, max } = asset.bounds;
            const object = world.getWorldState().objects.find(({ assetId }) => assetId === asset.assetId)!;
            const entity = app.root.findByName(object.instanceId)!;
            const splat = entity.findByName('Splat')!;
            const center = splat.getLocalPosition().clone().set((min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2);
            const local = splat.getLocalTransform().transformPoint(center);
            const placed = splat.getWorldTransform().transformPoint(center);
            return { asset, object, local: [local.x, local.y, local.z], placed: [placed.x, placed.y, placed.z] };
        });
    });
    const hashes = [];
    for (const { asset, object, local, placed } of pivots) {
        const bytes = await downloads.get(asset.url);
        expect(bytes, asset.name).toBeDefined();
        const actualSha256 = createHash('sha256').update(bytes!).digest('hex');
        expect(actualSha256, asset.name).toBe(asset.sha256);
        const bounds = positionBounds(bytes!, asset.gaussianCount);
        expect(bounds).toEqual(asset.bounds);
        expect(Math.max(...local.map(Math.abs))).toBeLessThan(1e-6);
        expect(placed[1]).toBeCloseTo(0, 6);
        expect(placed[0]).toBeCloseTo(object.position[0], 6);
        expect(placed[2]).toBeCloseTo(object.position[2], 6);
        hashes.push({ name: asset.name, expectedSha256: asset.sha256, actualSha256, bytes: bytes!.length, bounds, local, placed });
    }
    await writeFile(join(evidence, 'integrity-pivots.json'), JSON.stringify(hashes, null, 2) + '\n');
    await expect(page.locator('#stats')).toHaveText(/^[1-9]\d* FPS/);
    await page.screenshot({ path: join(evidence, 'world-five.png') });

    // Each candidate is projected from the central vertical region of an actual placed asset.
    for (const { asset, object } of pivots) {
        await page.mouse.click(1180, 62);
        await expect.poll(() => selected(page)).toBe(null);
        const height = asset.bounds.max[1] - asset.bounds.min[1];
        const width = asset.bounds.max[0] - asset.bounds.min[0];
        const [x, , z] = object.position;
        const points = await project(page, [0.48, 0.3, 0.65, 0.18, 0.82].flatMap((h) =>
            [0, -0.18, 0.18].map((dx): Vec3Tuple => [x + dx * width, h * height, z])));
        let hit = false;
        for (const point of points) {
            await page.mouse.click(point.x, point.y);
            await waitForFrames(page);
            if (await selected(page) === object.instanceId) { hit = true; break; }
            await page.mouse.click(1180, 62);
            await waitForFrames(page);
        }
        expect(hit, asset.name).toBe(true);
        console.log(`Matched shader pick to ${asset.name}`);
    }

    const editId = (await selected(page))!;
    const original = initial.objects.find(({ instanceId }) => instanceId === editId)!;
    await page.evaluate(async () => {
        const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const transforms: WorldEvents['transformChanged'][] = [];
        Object.assign(window, { transforms });
        world.on('transformChanged', (event) => transforms.push(event));
    });
    const view: WorldDocument['camera'] = {
        position: [original.position[0], 1.75, original.position[2] + 4.9],
        target: [original.position[0], 0.42, original.position[2]], fovDeg: 55,
    };
    await page.evaluate(async (view) => {
        const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        world.setCamera(view);
    }, view);
    await page.locator('#snap').check();
    await page.keyboard.press('KeyW');
    await waitForFrames(page);
    let [pivot] = await project(page, [original.position]);
    await drag(page, { x: pivot.x + 45, y: pivot.y }, { x: pivot.x + 95, y: pivot.y });
    const current = async () => (await state(page)).objects.find(({ instanceId }) => instanceId === editId)!;
    const moved = await current();
    expect(moved.position[0]).toBeGreaterThan(original.position[0] + 0.1);

    await page.keyboard.press('KeyE');
    await waitForFrames(page);
    [pivot] = await project(page, [moved.position]);
    await drag(page, { x: pivot.x + 42, y: pivot.y + 42 }, { x: pivot.x - 28, y: pivot.y + 52 });
    const rotated = await current();
    expect(Math.abs(rotated.rotation[3])).toBeLessThan(0.99);

    await page.keyboard.press('KeyR');
    await waitForFrames(page);
    await drag(page, pivot, { x: pivot.x + 45, y: pivot.y - 45 });
    const scaled = await current();
    for (const scale of scaled.scale) expect(scale).toBeGreaterThan(1.1);
    const events = await page.evaluate(() =>
        (window as unknown as { transforms: WorldEvents['transformChanged'][] }).transforms);
    expect(events.map(({ instanceId }) => instanceId)).toEqual([editId, editId, editId]);
    for (const [index, before] of [original, moved, rotated].entries()) expectTransformClose(events[index].before, before);
    for (const [index, after] of [moved, rotated, scaled].entries()) expectTransformClose(events[index].after, after);

    await page.keyboard.press('Control+d');
    await expect(page.locator('#stats')).toContainText('6 objects');
    const duplicate = (await state(page)).objects.find(({ instanceId }) => !initial.objects.some((o) => o.instanceId === instanceId))!;
    expect(duplicate.assetId).toBe(original.assetId);
    expectTransformClose(duplicate, { ...scaled, position: [scaled.position[0] + 0.1, scaled.position[1], scaled.position[2]] });
    await page.keyboard.press('Delete');
    await expect(page.locator('#stats')).toContainText('5 objects');
    expect((await state(page)).objects.some(({ instanceId }) => instanceId === duplicate.instanceId)).toBe(false);
    await page.locator('#save').click();
    const saved = await state(page);
    await page.reload();
    await expect(page.locator('#status')).toHaveText('Restored saved world.');
    const restored = await state(page);
    expect(restored.worldId).toBe(saved.worldId);
    expect(restored.objects.map(({ instanceId }) => instanceId)).toEqual(saved.objects.map(({ instanceId }) => instanceId));
    for (const [index, object] of saved.objects.entries()) expectTransformClose(restored.objects[index], object);
    expect(errors).toEqual([]);
    console.log('SHA-256 and ground pivots matched for five assets; three gizmo drags, duplicate/delete and reload passed.');
});

function nonBackgroundPixels(buffer: Buffer) {
    const { data } = PNG.sync.read(buffer);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - 20) + Math.abs(data[i + 1] - 18) + Math.abs(data[i + 2] - 26) > 36) count++;
    }
    return count;
}

test('captures the input and normalized Idol PLY at +Z and the decoded camera', async ({ page, browser, browserName }) => {
    test.setTimeout(60000);
    const errors = watchErrors(page);
    await mkdir(evidence, { recursive: true });
    await page.setViewportSize({ width: 640, height: 640 });
    await page.goto('/sandbox/?phase1&manifest&measure');
    const manifest = JSON.parse(await readFile(integrationManifest, 'utf8')) as { plyPath: string }[];
    const assets = await page.evaluate(async () => {
        const { integrationAssets, world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const doc = world.getWorldState();
        doc.settings.grid.visible = false;
        await world.loadWorldState(doc);
        return integrationAssets;
    });
    expect(assets.map(({ name }) => name)).toEqual(names);
    const comparison = await browser.newPage({ viewport: { width: 1180, height: 470 }, deviceScaleFactor: 1 });
    const observations = [];
    try {
        await requireHardwareWebGl(comparison, browserName);
        for (const [index, asset] of assets.entries()) {
            const dir = dirname(manifest[index].plyPath);
            const name = basename(manifest[index].plyPath, '.ply');
            expect(name).toBe(asset.name);
            const camera = JSON.parse(await readFile(join(dir, `${name}_camera.json`), 'utf8')) as {
                yaw: number; pitch: number; radius: number; fov: number;
            };
            const input = await readFile(join(dir, `${name}_input.png`));
            // Invert camera.py's atan2(dx,dy) and asin(dz), then apply save_ply's (x,-z,y).
            const { yaw, pitch, radius, fov } = camera;
            const direction: Vec3Tuple = [Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
            const normalization = asset.normalization!;
            const rotated = new Quat(...normalization.rotation).transformVector(new Vec3(...direction));
            if (Math.cos(pitch) >= 0.25) {
                expect(rotated.x).toBeCloseTo(0, 6);
                expect(rotated.y).toBeCloseTo(Math.sin(pitch), 6);
                expect(rotated.z).toBeCloseTo(Math.cos(pitch), 6);
            }
            const target = normalization.position;
            const decodedPosition = rotated.mulScalar(radius).add(new Vec3(...target)).toArray() as Vec3Tuple;
            const clips = { near: Math.max(0.01, radius / 100), far: Math.max(100, radius + 10) };
            await page.evaluate(async ({ assetId, target, radius, fov, clips }) => {
                const { sandboxApplication, world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                for (const object of world.getWorldState().objects) world.removeObject(object.instanceId);
                const camera = (sandboxApplication().root.findByName('Orbit camera') as Entity).camera!;
                camera.nearClip = clips.near;
                camera.farClip = clips.far;
                await world.addObject({ assetId, transform: { position: [0, 0, 0], scale: [1, 1, 1] } });
                world.setCamera({ position: [target[0], target[1], target[2] + radius], target, fovDeg: fov });
            }, { assetId: asset.assetId, target, radius, fov, clips });
            await page.bringToFront();
            await waitForFrames(page);
            const front = await page.locator('canvas').screenshot();
            await page.evaluate(async ({ position, target, fov }) => {
                const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                world.setCamera({ position, target, fovDeg: fov });
            }, { position: decodedPosition, target, fov });
            await waitForFrames(page);
            const decoded = await page.locator('canvas').screenshot();
            const frontPixels = nonBackgroundPixels(front);
            const decodedPixels = nonBackgroundPixels(decoded);
            expect(frontPixels).toBeGreaterThan(5000);
            expect(decodedPixels).toBeGreaterThan(5000);

            const rows = [['Idol input', input], ['+Z · normalized', front], ['Decoded input camera', decoded]] as const;
            await comparison.setContent(`
                <style>
                  body{margin:18px;background:#14121a;color:#eee;font:16px system-ui}
                  h1{font-size:20px;margin:0 0 12px}main{display:flex;gap:12px}
                  figure{margin:0}figcaption{margin-bottom:6px}img{width:370px;height:370px;object-fit:contain}
                </style>
                <h1>${name}</h1><main>${rows.map(([label, bytes]) =>
                    `<figure><figcaption>${label}</figcaption><img src="data:image/png;base64,${bytes.toString('base64')}"/></figure>`
                ).join('')}</main>`);
            await comparison.locator('img').evaluateAll((images: HTMLImageElement[]) => Promise.all(images.map((img) => img.decode())));
            await comparison.bringToFront();
            await comparison.screenshot({ path: join(evidence, `${index + 1}-${name}.png`) });
            observations.push({ name, ...camera, normalization, target, decodedPosition, direction, frontPixels, decodedPixels });
        }
    } finally {
        await comparison.close();
    }
    await writeFile(join(evidence, 'camera-views.json'), JSON.stringify(observations, null, 2) + '\n');
    expect(errors).toEqual([]);
    console.log('Captured five original-input, +Z and decoded-camera comparisons.');
});
