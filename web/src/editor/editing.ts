import type { GizmoMode, QuatTuple, Vec3Tuple, WorldDocument } from '@pocketverse/engine';

const radians = Math.PI / 180;

export function eulerToQuaternion([x, y, z]: Vec3Tuple): QuatTuple {
    const [sx, sy, sz] = [x, y, z].map((angle) => Math.sin(angle * radians / 2));
    const [cx, cy, cz] = [x, y, z].map((angle) => Math.cos(angle * radians / 2));
    return [sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz,
        cx * cy * sz - sx * sy * cz, cx * cy * cz + sx * sy * sz];
}

export function quaternionToEuler(rotation: QuatTuple): Vec3Tuple {
    const norm = Math.hypot(...rotation);
    if (norm === 0) return [0, 0, 0];
    const [x, y, z, w] = rotation.map((value) => value / norm);
    const m00 = 1 - 2 * (y * y + z * z);
    const m10 = 2 * (x * y + w * z);
    const cosPitch = Math.hypot(m00, m10);
    const pitch = Math.atan2(2 * (w * y - x * z), cosPitch) / radians;
    if (cosPitch < 1e-10) return [Math.atan2(2 * (w * x - y * z), 1 - 2 * (x * x + z * z)) / radians, pitch, 0];
    return [Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + y * y)) / radians,
        pitch, Math.atan2(m10, m00) / radians];
}

export function hasWorldChanges(saved: WorldDocument, current: WorldDocument): boolean {
    // A stored transform can round at the last significant digits on its way through Postgres.
    const sameVector = (a: number[], b: number[]) => a.every((value, index) =>
        Math.abs(value - b[index]) <= 1e-12 * Math.max(1, Math.abs(value), Math.abs(b[index])));
    const a = saved.settings;
    const b = current.settings;
    return saved.name !== current.name || saved.environmentId !== current.environmentId ||
        a.background !== b.background || a.grid.visible !== b.grid.visible || a.grid.size !== b.grid.size ||
        a.snap.enabled !== b.snap.enabled || a.snap.translate !== b.snap.translate ||
        a.snap.rotateDeg !== b.snap.rotateDeg || a.snap.scale !== b.snap.scale ||
        saved.objects.length !== current.objects.length || saved.objects.some((object, index) => {
            const next = current.objects[index];
            return object.instanceId !== next.instanceId || object.assetId !== next.assetId || object.name !== next.name ||
                object.visible !== next.visible || object.locked !== next.locked || !sameVector(object.position, next.position) ||
                !sameVector(object.rotation, next.rotation) || !sameVector(object.scale, next.scale);
        });
}

const gizmoKeys = { w: 'translate', e: 'rotate', r: 'scale' } satisfies Record<string, GizmoMode>;
type Command = GizmoMode | 'undo' | 'redo' | 'duplicate' | 'remove' | 'focus' | 'save' | 'deselect';

export function shortcutCommand(event: Pick<KeyboardEvent,
    'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'repeat' | 'isComposing' | 'defaultPrevented' | 'target'>): Command | undefined {
    if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"], [role="dialog"], [role="alertdialog"]')) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey) {
        if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
        if (event.shiftKey) return;
        if (key === 'y') return 'redo';
        if (key === 'd') return 'duplicate';
        if (key === 's') return 'save';
        return;
    }
    if (event.shiftKey) return;
    if (Object.hasOwn(gizmoKeys, key)) return gizmoKeys[key as keyof typeof gizmoKeys];
    if (key === 'delete') return 'remove';
    if (key === 'f') return 'focus';
    if (key === 'escape') return 'deselect';
}
