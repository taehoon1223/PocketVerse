import { expect, it } from 'vitest';
import type { Vec3Tuple, WorldDocument } from '@pocketverse/engine';
import { eulerToQuaternion, hasWorldChanges, quaternionToEuler, shortcutCommand } from '../../src/editor/editing';

it.each<[Vec3Tuple]>([
    [[0, 0, 0]], [[23, -42, 77]], [[158, 100, -212]], [[47, 89.9999, 20]], [[-52, -89.9999, -38]],
    [[30, 90, 20]], [[30, -90, 20]], [[47, 90.0001, 20]],
])('preserves orientation across an XYZ Euler round trip for %j degrees', (angles) => {
    const rotation = eulerToQuaternion(angles);
    const roundTrip = eulerToQuaternion(quaternionToEuler(rotation));
    const positive = Math.hypot(...rotation.map((value, index) => value - roundTrip[index]));
    const negative = Math.hypot(...rotation.map((value, index) => value + roundTrip[index]));
    expect(Math.min(positive, negative)).toBeLessThan(1e-8);
});

it('compares the saved editing fields in document order and ignores camera-only changes', () => {
    const instance = {
        instanceId: '1', assetId: 'asset', name: '작은 소품', position: [0, 0, 0], rotation: [0, 0, 0, 1],
        scale: [1, 1, 1], visible: true, locked: false,
    } satisfies WorldDocument['objects'][number];
    const saved: WorldDocument = {
        schemaVersion: 1, worldId: 'world', name: '모형', environmentId: 'env.desk',
        camera: { position: [1, 1, 1], target: [0, 0, 0], fovDeg: 45 },
        settings: { background: '#16131e', grid: { visible: true, size: 0.1 }, snap: { enabled: false, translate: 0.1, rotateDeg: 15, scale: 0.1 } },
        objects: [instance, { ...instance, instanceId: '2' }],
    };
    const camera = structuredClone(saved);
    camera.camera = { position: [2, 1, 1], target: [1, 0, 0], fovDeg: 55 };
    expect(hasWorldChanges(saved, camera)).toBe(false);
    const rounded = structuredClone(saved);
    saved.objects[0].rotation = [0, 0.27563735581699916, 0, 0.9612616959383189];
    rounded.objects[0].rotation = [0, 0.275637355816999, 0, 0.961261695938319];
    expect(hasWorldChanges(saved, rounded)).toBe(false);
    for (const edit of [
        (doc: WorldDocument) => { doc.name = '변경한 이름'; },
        (doc: WorldDocument) => { doc.environmentId = 'env.room'; },
        (doc: WorldDocument) => { doc.settings.background = '#14121a'; },
        (doc: WorldDocument) => { doc.settings.grid.size = 0.2; },
        (doc: WorldDocument) => { doc.settings.snap.rotateDeg = 30; },
        (doc: WorldDocument) => { doc.objects[0].visible = false; },
        (doc: WorldDocument) => { doc.objects[0].locked = true; },
        (doc: WorldDocument) => { doc.objects[0].position[0] = 0.1; },
        (doc: WorldDocument) => { doc.objects[0].position[0] = 1e-6; },
        (doc: WorldDocument) => { doc.objects.reverse(); },
    ]) {
        const current = structuredClone(saved);
        edit(current);
        expect(hasWorldChanges(saved, current)).toBe(true);
    }
});

const keyboard = (key: string, options: Partial<Parameters<typeof shortcutCommand>[0]> = {}) => shortcutCommand({
    key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, repeat: false,
    isComposing: false, defaultPrevented: false, target: null, ...options,
});

it('routes editor commands and ignores editable fields and composed keystrokes', () => {
    expect(['w', 'e', 'r', 'Delete', 'F', 'Escape'].map((key) => keyboard(key)))
        .toEqual(['translate', 'rotate', 'scale', 'remove', 'focus', 'deselect']);
    expect(['z', 'y', 'd', 's'].map((key) => keyboard(key, { ctrlKey: true }))).toEqual(['undo', 'redo', 'duplicate', 'save']);
    expect(keyboard('Z', { ctrlKey: true, shiftKey: true })).toBe('redo');
    expect(keyboard('W', { ctrlKey: true })).toBeUndefined();
    expect(keyboard('r', { target: Object.assign(new EventTarget(), { isContentEditable: true }) })).toBeUndefined();
    expect(keyboard('s', { ctrlKey: true, target: Object.assign(new EventTarget(), { closest: () => ({ tagName: 'INPUT' }) }) })).toBeUndefined();
    expect(keyboard('e', { isComposing: true })).toBeUndefined();
    expect(keyboard('d', { ctrlKey: true, repeat: true })).toBeUndefined();
});
