import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Vec3 } from 'playcanvas';
import { PNG } from 'pngjs';
import { engineData } from '../../scripts/paths.mjs';
import type { Transform, Vec3Tuple, WorldDocument, WorldEvents } from '../../src/index.js';

const evidence = join(engineData, 'evidence');
type Point = { x: number; y: number };

function project(point: Vec3Tuple, camera: WorldDocument['camera']): Point {
    const position = new Vec3(...camera.position);
    const forward = new Vec3(...camera.target).sub(position).normalize();
    const right = new Vec3().cross(forward, Vec3.UP).normalize();
    const up = new Vec3().cross(right, forward);
    const delta = new Vec3(...point).sub(position);
    const zoom = 360 / (Math.tan(camera.fovDeg * Math.PI / 360) * delta.dot(forward));
    return { x: 640 + zoom * delta.dot(right), y: 360 - zoom * delta.dot(up) };
}

async function waitForFrames(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>((resolve) => {
        let left = 8;
        function next() {
            if (--left === 0) resolve();
            else requestAnimationFrame(next);
        }
        requestAnimationFrame(next);
    }));
}

function watchErrors(page: Page): string[] {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    return errors;
}

async function state(page: Page): Promise<WorldDocument> {
    return page.evaluate(async () => {
        const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        return world.getWorldState();
    });
}

async function drag(page: Page, from: Point, to: Point): Promise<void> {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await waitForFrames(page);
}

function markerPixels(buffer: Buffer) {
    const { data, width } = PNG.sync.read(buffer);
    const pixels = {
        red: { count: 0, x: 0, y: 0 }, green: { count: 0, x: 0, y: 0 },
        blue: { count: 0, x: 0, y: 0 }, white: { count: 0, x: 0, y: 0 },
    };
    for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = data.subarray(i, i + 3);
        const color = r > 145 && r > 2 * Math.max(g, b) ? 'red'
            : g > 145 && g > 2 * Math.max(r, b) ? 'green'
            : b > 145 && b > 2 * Math.max(r, g) ? 'blue'
            : Math.min(r, g, b) > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 22 ? 'white'
            : null;
        if (color) {
            const entry = pixels[color];
            entry.count++;
            entry.x += (i / 4) % width;
            entry.y += Math.floor(i / 4 / width);
        }
    }
    for (const entry of Object.values(pixels)) {
        if (entry.count) {
            entry.x /= entry.count;
            entry.y /= entry.count;
        }
    }
    return pixels;
}

function expectTransformClose(actual: Transform, expected: Transform): void {
    for (const key of ['position', 'rotation', 'scale'] as const) {
        for (const [i, value] of actual[key].entries()) {
            expect(Math.abs(value - expected[key][i])).toBeLessThanOrEqual(1e-4);
        }
    }
}

test('loads five fixtures, picks and transforms with gizmos, duplicates, deletes and restores', async ({ page }) => {
    const errors = watchErrors(page);
    await mkdir(evidence, { recursive: true });
    await page.goto('/sandbox/');
    await expect(page.locator('#stats')).toContainText('5 objects · 163,840 Gaussians');
    await expect(page.locator('#stats')).toHaveText(/^[1-9]\d* FPS/);
    await waitForFrames(page);
    const initial = await state(page);
    expect(initial.objects).toHaveLength(5);
    expect(new Set(initial.objects.map(({ assetId }) => assetId)).size).toBe(1);
    const screenshot = await page.locator('canvas').screenshot({ path: join(evidence, 'sandbox-five.png') });
    const pixels = markerPixels(screenshot);
    for (const marker of [pixels.red, pixels.green, pixels.blue]) expect(marker.count).toBeGreaterThan(1000);

    const camera = { position: [0, 1.75, 4.9] as Vec3Tuple, target: [0, 0.42, 0] as Vec3Tuple, fovDeg: 55 };
    await page.evaluate(async (view) => {
        const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const transforms: WorldEvents['transformChanged'][] = [];
        Object.assign(window, { transforms });
        world.on('transformChanged', (event) => transforms.push(event));
        world.setCamera(view);
    }, camera);
    await waitForFrames(page);
    const front = initial.objects.find(({ position }) => position[2] === 1.12)!;
    const green = project([-0.06, 0.81, 1.105], camera);
    await page.mouse.click(green.x, green.y);
    await expect.poll(() => page.evaluate(async () => {
        const { selectedId } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        return selectedId();
    })).toBe(front.instanceId);

    await page.locator('#snap').check();
    await page.keyboard.press('KeyW');
    let pivot = project(front.position, camera);
    await drag(page, { x: pivot.x + 45, y: pivot.y }, { x: pivot.x + 95, y: pivot.y });
    const moved = (await state(page)).objects.find(({ instanceId }) => instanceId === front.instanceId)!;
    expect(moved.position[0]).toBeGreaterThan(front.position[0] + 0.1);
    expect(moved.position[0] / 0.1).toBeCloseTo(Math.round(moved.position[0] / 0.1), 6);
    expect(moved.position[1]).toBeCloseTo(front.position[1], 6);
    expect(moved.position[2]).toBeCloseTo(front.position[2], 6);

    await page.keyboard.press('KeyE');
    await expect(page.locator('#selection')).toContainText('Rotate');
    await waitForFrames(page);
    pivot = project(moved.position, camera);
    await drag(page, { x: pivot.x + 42, y: pivot.y + 42 }, { x: pivot.x - 28, y: pivot.y + 52 });
    const rotated = (await state(page)).objects.find(({ instanceId }) => instanceId === front.instanceId)!;
    const degrees = 2 * Math.acos(Math.abs(rotated.rotation[3])) * 180 / Math.PI;
    expect(degrees).toBeGreaterThan(14);
    expect(degrees / 15).toBeCloseTo(Math.round(degrees / 15), 5);

    await page.keyboard.press('KeyR');
    await expect(page.locator('#selection')).toContainText('Scale');
    await waitForFrames(page);
    await drag(page, pivot, { x: pivot.x + 45, y: pivot.y - 45 });
    const scaled = (await state(page)).objects.find(({ instanceId }) => instanceId === front.instanceId)!;
    for (const factor of scaled.scale) {
        expect(factor).toBeGreaterThan(1.1);
        expect(factor / 0.1).toBeCloseTo(Math.round(factor / 0.1), 6);
    }
    const transforms = await page.evaluate(() => (window as unknown as { transforms: WorldEvents['transformChanged'][] }).transforms);
    expect(transforms).toHaveLength(3);
    for (const [i, transform] of [front, moved, rotated].entries()) expectTransformClose(transforms[i].before, transform);
    for (const [i, transform] of [moved, rotated, scaled].entries()) expectTransformClose(transforms[i].after, transform);
    expect(transforms.every(({ instanceId }) => instanceId === front.instanceId)).toBe(true);

    await page.keyboard.press('Control+d');
    await expect(page.locator('#stats')).toContainText('6 objects · 196,608 Gaussians');
    const duplicate = (await state(page)).objects.find(({ instanceId }) => !initial.objects.some((object) => object.instanceId === instanceId))!;
    expect(duplicate.assetId).toBe(front.assetId);
    expectTransformClose(duplicate, scaled);
    await page.keyboard.press('Delete');
    await expect(page.locator('#stats')).toContainText('5 objects · 163,840 Gaussians');
    expect((await state(page)).objects.some(({ instanceId }) => instanceId === duplicate.instanceId)).toBe(false);

    await page.locator('#save').click();
    const saved = await state(page);
    const downloaded = page.waitForEvent('download');
    await page.locator('#export').click();
    const exportDoc = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'));
    expect(exportDoc.objects).toEqual(saved.objects);

    await page.reload();
    await expect(page.locator('#status')).toHaveText('Restored saved world.');
    const restored = await state(page);
    expect(restored.worldId).toBe(saved.worldId);
    expect(restored.settings).toEqual(saved.settings);
    expect(restored.objects.map(({ instanceId }) => instanceId)).toEqual(saved.objects.map(({ instanceId }) => instanceId));
    for (const [i, object] of restored.objects.entries()) expectTransformClose(object, saved.objects[i]);
    for (const key of ['position', 'target'] as const) {
        for (const [i, value] of restored.camera[key].entries()) {
            expect(Math.abs(value - saved.camera[key][i])).toBeLessThanOrEqual(1e-4);
        }
    }
    expect(restored.camera.fovDeg).toBe(saved.camera.fovDeg);
    expect(errors).toEqual([]);
    console.log('Five fixtures rendered and picked; three snapped gizmo drags, duplicate/delete, JSON download and reload passed.');
});

test('identity rendering preserves positive Y, X and Z in the asymmetric fixture', async ({ page }) => {
    const errors = watchErrors(page);
    await mkdir(evidence, { recursive: true });
    await page.goto('/sandbox/?measure');
    await page.evaluate(async () => {
        const { addFixtureScene, world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        await addFixtureScene(1, 32768, false, true);
        const doc = world.getWorldState();
        doc.settings.grid.visible = false;
        doc.camera = { position: [0, 0, 2.25], target: [0, 0, 0], fovDeg: 40 };
        await world.loadWorldState(doc);
    });
    expectTransformClose((await state(page)).objects[0], { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    await waitForFrames(page);
    const front = markerPixels(await page.locator('canvas').screenshot({ path: join(evidence, 'axis-front.png') }));

    await page.evaluate(async () => {
        const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        world.setCamera({ position: [0, 0, -2.25], target: [0, 0, 0], fovDeg: 40 });
    });
    await waitForFrames(page);
    const back = markerPixels(await page.locator('canvas').screenshot({ path: join(evidence, 'axis-back.png') }));
    for (const marker of Object.values(front)) expect(marker.count).toBeGreaterThan(1000);
    expect(front.green.y).toBeLessThan(front.white.y - 100);
    expect(front.red.x).toBeGreaterThan(front.white.x + 100);
    expect(back.red.x).toBeLessThan(back.white.x - 100);
    expect(front.blue.count).toBeGreaterThan(2 * back.blue.count);
    await writeFile(join(evidence, 'axis-pixels.json'), JSON.stringify({ front, back }, null, 2) + '\n');
    expect(errors).toEqual([]);
    console.log('Axis marker pixels', JSON.stringify({ front, back }));
});

test('accepts multiple explicit PLY URLs and orbits, pans and zooms', async ({ page }) => {
    const errors = watchErrors(page);
    const urls = new URLSearchParams();
    for (const count of [32768, 65536]) urls.append('ply', `/data/phase1/engine/fixtures/idol-fixture-${count}.ply`);
    await page.goto(`/sandbox/?${urls}`);
    await expect(page.locator('#stats')).toContainText('2 objects · 98,304 Gaussians');
    const initial = (await state(page)).camera;

    await page.mouse.move(800, 350);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(865, 365, { steps: 9 });
    await page.mouse.up({ button: 'right' });
    await waitForFrames(page);
    const orbited = (await state(page)).camera;
    expect(new Vec3(...orbited.position).distance(new Vec3(...initial.position))).toBeGreaterThan(0.1);
    expect(new Vec3(...orbited.target).distance(new Vec3(...initial.target))).toBeLessThan(1e-4);

    await page.mouse.move(800, 350);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(855, 327, { steps: 9 });
    await page.mouse.up({ button: 'middle' });
    await waitForFrames(page);
    const panned = (await state(page)).camera;
    expect(new Vec3(...panned.target).distance(new Vec3(...orbited.target))).toBeGreaterThan(0.1);

    await page.mouse.wheel(0, -200);
    await waitForFrames(page);
    const zoomed = (await state(page)).camera;
    expect(new Vec3(...zoomed.position).distance(new Vec3(...zoomed.target)))
        .toBeLessThan(new Vec3(...panned.position).distance(new Vec3(...panned.target)));
    expect(errors).toEqual([]);
});
