import { requireEnvironment } from './environments.js';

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
export const IDOL_AXIS_CORRECTION = Object.freeze([1, 0, 0, 0] as const);
export const MAX_OBJECTS = 64;

export function identityTransform(): Transform {
    return { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
}

export function defaultIdolNormalization(centers: Float32Array): Normalization {
    let minX = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < centers.length; i += 3) {
        minX = Math.min(minX, centers[i]);
        maxX = Math.max(maxX, centers[i]);
        maxY = Math.max(maxY, centers[i + 1]);
        minZ = Math.min(minZ, centers[i + 2]);
        maxZ = Math.max(maxZ, centers[i + 2]);
    }
    return {
        position: [-(minX + maxX) / 2, maxY, (minZ + maxZ) / 2],
        rotation: [...IDOL_AXIS_CORRECTION],
        scale: [1, 1, 1],
    };
}

export function createWorldDocument(worldId: string, environmentId: string, name: string): WorldDocument {
    const environment = requireEnvironment(environmentId);
    return {
        schemaVersion: 1,
        worldId,
        name,
        environmentId,
        camera: structuredClone(environment.camera),
        settings: {
            grid: { visible: true, size: 0.1 },
            snap: { enabled: false, translate: 0.1, rotateDeg: 15, scale: 0.1 },
            background: environment.background,
        },
        objects: [],
    };
}
