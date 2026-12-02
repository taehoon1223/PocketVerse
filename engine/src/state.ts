export type Vec3Tuple = [number, number, number];
export type QuatTuple = [number, number, number, number];

export interface Transform {
    position: Vec3Tuple;
    rotation: QuatTuple;
    scale: Vec3Tuple;
}

export type Normalization = Transform;
export type GizmoMode = 'translate' | 'rotate' | 'scale';

export interface ObjectInstance extends Transform {
    instanceId: string;
    assetId: string;
    name: string;
    visible: boolean;
    locked: boolean;
}

export interface WorldDocument {
    schemaVersion: 1;
    worldId: string;
    name: string;
    environmentId: string;
    camera: { position: Vec3Tuple; target: Vec3Tuple; fovDeg: number };
    settings: {
        grid: { visible: boolean; size: number };
        snap: { enabled: boolean; translate: number; rotateDeg: number; scale: number };
        background: string;
    };
    objects: ObjectInstance[];
}

export type SnapSettings = WorldDocument['settings']['snap'];
export const IDOL_AXIS_CORRECTION = Object.freeze([0, 0, 0, 1] as const);
export const MAX_OBJECTS = 64;

export function identityTransform(): Transform {
    return { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
}

export function createWorldDocument(worldId: string): WorldDocument {
    return {
        schemaVersion: 1,
        worldId,
        name: 'PocketVerse',
        environmentId: 'env.desk',
        camera: { position: [2.5, 1.8, 3], target: [0, 0.6, 0], fovDeg: 55 },
        settings: {
            grid: { visible: true, size: 0.1 },
            snap: { enabled: false, translate: 0.1, rotateDeg: 15, scale: 0.1 },
            background: '#14121a',
        },
        objects: [],
    };
}
