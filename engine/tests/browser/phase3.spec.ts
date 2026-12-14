import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './hardware-test.js';
import type { Entity } from 'playcanvas';
import { PNG } from 'pngjs';
import { phase3Data } from '../../scripts/paths.mjs';
import { ENVIRONMENTS, type WorldDocument } from '../../src/index.js';
import { expectTransformClose, state, waitForFrames, watchErrors } from './world-helpers.js';

async function openOnGpu(page: Page, measure = true) {
    await page.goto(measure ? '/sandbox/?phase3&measure' : '/sandbox/?phase3');
    const renderer = await page.evaluate(async () => {
        const { canvas } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const gl = canvas.getContext('webgl2')!;
        const info = gl.getExtension('WEBGL_debug_renderer_info')!;
        return gl.getParameter(info.UNMASKED_RENDERER_WEBGL) as string;
    });
    expect(renderer).toMatch(/RTX 5060/);
}

function changedPixels(a: Buffer, b: Buffer): number {
    const first = PNG.sync.read(a);
    const second = PNG.sync.read(b);
    let count = 0;
    for (let i = 0; i < first.data.length; i += 4) {
        if ([0, 1, 2].reduce((difference, c) => difference + Math.abs(first.data[i + c] - second.data[i + c]), 0) > 50) count++;
    }
    return count;
}

for (const environment of ENVIRONMENTS) {
    test(`renders five Medium fixtures in ${environment.id} with the catalog camera`, async ({ page }) => {
        test.setTimeout(60000);
        const errors = watchErrors(page);
        await openOnGpu(page);
        const result = await page.evaluate(async (id) => {
            const { world, addFixtureScene } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
            const { createWorldDocument } = await import('/src/' + 'index.ts') as typeof import('../../src/index.js');
            await world.loadWorldState(createWorldDocument(crypto.randomUUID(), id, 'Medium fixture scene'));
            await addFixtureScene(5, 65536, true, false, true);
            return { stats: world.getStats(), objects: world.getWorldState().objects };
        }, environment.id);
        expect(result.stats).toMatchObject({ objectCount: 5, assetCount: 5, gaussianCount: 327680 });
        expect(new Set(result.objects.map(({ position }) => String(position))).size).toBe(5);
        await mkdir(phase3Data, { recursive: true });
        await waitForFrames(page);
        const canvas = page.locator('canvas');
        const full = await canvas.screenshot({ path: join(phase3Data, `${environment.id}.png`) });
        const visibilityPixels = [];
        for (const { instanceId } of result.objects) {
            await page.evaluate(async (id) => {
                const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                world.updateObject(id, { visible: false });
            }, instanceId);
            await waitForFrames(page);
            visibilityPixels.push(changedPixels(full, await canvas.screenshot()));
            await page.evaluate(async (id) => {
                const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
                world.updateObject(id, { visible: true });
            }, instanceId);
        }
        await writeFile(join(phase3Data, `${environment.id}-pixels.json`), JSON.stringify({ ...result, visibilityPixels }, null, 2));
        for (const count of visibilityPixels) expect(count).toBeGreaterThan(75);
        expect(errors).toEqual([]);
    });
}

test('restores every edit and replays it in order, with one document event per command', async ({ page }) => {
    const errors = watchErrors(page);
    await openOnGpu(page);
    const result = await page.evaluate(async () => {
        const { world, addFixtureScene } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        await addFixtureScene(1, 65536, false, false, true);
        const scene = world.getWorldState();
        const [{ assetId }] = scene.objects;
        await world.loadWorldState(scene);
        const reasons: string[] = [];
        world.on('worldChanged', ({ reason }) => { if (reason !== 'settings') reasons.push(reason); });
        const states = [world.getWorldState()];
        const id = await world.addObject({ assetId, name: 'Edit fixture' });
        states.push(world.getWorldState());
        world.setTransform(id, { position: [0.6, 1, 0] });
        states.push(world.getWorldState());
        world.setTransform(id, { rotation: [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)] });
        states.push(world.getWorldState());
        world.setTransform(id, { scale: [0.34, 0.34, 0.34] });
        states.push(world.getWorldState());
        const duplicate = await world.duplicateObject(id);
        states.push(world.getWorldState());
        world.removeObject(id);
        states.push(world.getWorldState());
        world.updateObject(duplicate, { name: 'Hidden fixture', visible: false, locked: true });
        states.push(world.getWorldState());
        world.setEnvironment('env.gallery');
        states.push(world.getWorldState());
        const undo = [];
        while (await world.undo()) undo.push(world.getWorldState());
        const redo = [];
        while (await world.redo()) redo.push(world.getWorldState());
        return { states, undo, redo, reasons };
    });
    const sameWorld = (actual: WorldDocument, expected: WorldDocument) => {
        const { objects, ...props } = actual;
        const { objects: targetObjects, ...targetProps } = expected;
        expect(props).toEqual(targetProps);
        expect(objects.map(({ instanceId, assetId, visible, locked, name }) => [instanceId, assetId, visible, locked, name]))
            .toEqual(targetObjects.map(({ instanceId, assetId, visible, locked, name }) => [instanceId, assetId, visible, locked, name]));
        for (const [i, object] of objects.entries()) expectTransformClose(object, targetObjects[i]);
    };
    expect(result.undo).toHaveLength(8);
    expect(result.redo).toHaveLength(8);
    for (const [i, doc] of result.undo.entries()) sameWorld(doc, result.states[7 - i]);
    for (const [i, doc] of result.redo.entries()) sameWorld(doc, result.states[i + 1]);
    expect(result.reasons).toEqual([
        'add', 'transform', 'transform', 'transform', 'add', 'remove', 'update', 'environment',
        ...Array(8).fill('undo'), ...Array(8).fill('redo'),
    ]);
    expect(errors).toEqual([]);
});

test('preserves the current world, selection, and history after a failed load', async ({ page }) => {
    const errors = watchErrors(page);
    await openOnGpu(page);
    const result = await page.evaluate(async () => {
        const { world, addFixtureScene, selectedId } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        const { WorldLoadError } = await import('/src/' + 'index.ts') as typeof import('../../src/index.js');
        await addFixtureScene(1, 65536, false, false, true);
        const before = world.getWorldState();
        world.select(before.objects[0].instanceId);
        const first = { ...before.objects[0], assetId: crypto.randomUUID(), instanceId: crypto.randomUUID() };
        const second = { ...first, instanceId: crypto.randomUUID() };
        try {
            await world.loadWorldState({ ...before, environmentId: 'env.room', objects: [first, ...before.objects, second] });
        } catch (error) {
            if (!(error instanceof WorldLoadError)) throw error;
            return {
                expected: [first.instanceId, second.instanceId], failures: error.failures.map(({ instanceId }) => instanceId),
                before, after: world.getWorldState(), selected: selectedId(), undo: await world.undo(),
            };
        }
        throw new Error('Expected the mixed document to fail');
    });
    expect(result.failures).toEqual(result.expected);
    expect(result.after).toEqual(result.before);
    expect(result.selected).toBe(result.before.objects[0].instanceId);
    expect(result.undo).toBe(true);
    expect(errors).toEqual([]);
});

test('sandbox controls can switch environments and edit locked and hidden fixtures', async ({ page }) => {
    await page.goto('/sandbox/');
    await expect(page.locator('#stats')).toContainText('5 objects');
    const id = (await state(page)).objects[0].instanceId;
    await page.locator('#object').selectOption(id);
    await page.locator('#locked').check();
    expect((await state(page)).objects[0].locked).toBe(true);
    await page.keyboard.press('Control+z');
    expect((await state(page)).objects[0].locked).toBe(false);
    await page.keyboard.press('Control+Shift+z');
    expect((await state(page)).objects[0].locked).toBe(true);
    await page.locator('#visible').uncheck();
    expect((await state(page)).objects[0].visible).toBe(false);
    await page.locator('#visible').check();
    expect((await state(page)).objects[0].visible).toBe(true);
    await page.locator('#environment').selectOption('env.room');
    await page.locator('#undo').click();
    expect((await state(page)).environmentId).toBe('env.desk');
    await page.keyboard.press('Control+y');
    expect((await state(page)).environmentId).toBe('env.room');
});

test('focus frames one instance from +Z and leaves history empty', async ({ page }) => {
    await openOnGpu(page);
    const result = await page.evaluate(async () => {
        const { world, addFixtureScene } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        await addFixtureScene(2, 65536, false, false, true);
        const doc = world.getWorldState();
        await world.loadWorldState(doc);
        world.frameObjects();
        const all = world.getWorldState().camera;
        world.focusObject(doc.objects[1].instanceId);
        return { all, single: world.getWorldState().camera, undo: await world.undo() };
    });
    expect(result.single.position[0]).toBeCloseTo(result.single.target[0], 6);
    expect(result.single.position[1]).toBeCloseTo(result.single.target[1], 6);
    expect(result.single.position[2]).toBeGreaterThan(result.single.target[2]);
    expect(result.single.position[2] - result.single.target[2]).toBeLessThan(result.all.position[2] - result.all.target[2]);
    expect(result.undo).toBe(false);
});

test('opaque desk and pedestal occlude splats and reject clicks on the obstructed object', async ({ page }) => {
    const errors = watchErrors(page);
    await openOnGpu(page);
    await mkdir(phase3Data, { recursive: true });
    const observations = [];
    for (const id of ['env.desk', 'env.gallery']) {
        const instanceId = await page.evaluate(async (id) => {
            const { world, addFixtureScene } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
            const doc = world.getWorldState();
            await world.loadWorldState({ ...doc, environmentId: id, objects: [] });
            await addFixtureScene(1, 65536, true, false, true);
            const [object] = world.getWorldState().objects;
            world.setGrid({ visible: false, size: 0.1 });
            world.setCamera(id === 'env.desk'
                ? { position: [0, 2.5, 1.1], target: [0, 0.45, 0], fovDeg: 47 }
                : { position: [0, 0.48, 3.6], target: [0, 0.48, 0], fovDeg: 50 });
            if (id === 'env.gallery') world.setTransform(object.instanceId, { position: [0, 0.02, 0.95] });
            return object.instanceId;
        }, id);
        const canvas = page.locator('canvas');
        await waitForFrames(page);
        const front = await canvas.screenshot({ path: join(phase3Data, `${id}-occlusion-front.png`) });
        const point = await page.evaluate(async ({ instanceId, id }) => {
            const { world, sandboxApplication } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
            const position = id === 'env.desk' ? [0, 0.12, 0] as const : [0, 0.02, -0.48] as const;
            world.setTransform(instanceId, { position: [...position] });
            const { camera } = sandboxApplication().root.findByName('Orbit camera') as Entity;
            const target = camera!.entity.getPosition().clone().set(position[0], position[1] + 0.15, position[2]);
            const { x, y } = camera!.worldToScreen(target);
            world.updateObject(instanceId, { locked: true });
            world.select(instanceId);
            return { x, y };
        }, { instanceId, id });
        await waitForFrames(page);
        await page.mouse.click(point.x, point.y);
        await expect.poll(() => page.evaluate(async () => {
            const { selectedId } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
            return selectedId();
        })).toBe(null);
        await waitForFrames(page);
        const behind = await canvas.screenshot({ path: join(phase3Data, `${id}-occlusion-behind.png`) });
        await page.evaluate(async (instanceId) => {
            const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
            world.updateObject(instanceId, { visible: false });
        }, instanceId);
        await waitForFrames(page);
        const hidden = await canvas.screenshot({ path: join(phase3Data, `${id}-occlusion-hidden.png`) });
        observations.push({ environment: id, frontPixels: changedPixels(front, hidden), occludedPixels: changedPixels(behind, hidden) });
    }
    await writeFile(join(phase3Data, 'occlusion.json'), JSON.stringify(observations, null, 2));
    for (const { frontPixels, occludedPixels } of observations) {
        expect(frontPixels).toBeGreaterThan(1000);
        expect(occludedPixels).toBeLessThan(8);
    }
    expect(errors).toEqual([]);
});

test('GPU allocations stabilize after ten environment swaps', async ({ page }) => {
    const errors = watchErrors(page);
    await openOnGpu(page);
    const { baseline, samples } = await page.evaluate(async () => {
        const { world, addFixtureScene } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        await addFixtureScene(5, 65536, true, false, true);
        const snapshot = async (environmentId: string) => {
            world.setEnvironment(environmentId);
            await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            return { environmentId, ...world.getStats().gpuBytes };
        };
        const ids = ['env.room', 'env.gallery', 'env.desk'];
        for (const id of ids) await snapshot(id);
        const baseline = [];
        for (const id of ids) baseline.push(await snapshot(id));
        const samples = [];
        for (let i = 0; i < 10; i++) samples.push(await snapshot(ids[i % ids.length]));
        return { baseline, samples };
    });
    await writeFile(join(phase3Data, 'memory.json'), JSON.stringify({ baseline, samples }, null, 2));
    for (const sample of samples) expect(sample).toEqual(baseline.find(({ environmentId }) => environmentId === sample.environmentId));
    expect(errors).toEqual([]);
});
