import type { Vec3Tuple, WorldDocument } from './state.js';

export interface EnvironmentInfo {
    id: string;
    name: string;
    description: string;
    camera: WorldDocument['camera'];
    background: string;
}

export const ENVIRONMENTS: readonly EnvironmentInfo[] = [
    {
        id: 'env.room', name: '방', description: '벽 두 면과 바닥이 있는 아늑한 방 한쪽 구석',
        camera: { position: [3.2, 2.2, 3.6], target: [0, 0.5, 0], fovDeg: 55 },
        background: '#1a1520',
    },
    {
        id: 'env.desk', name: '책상', description: '작은 소품을 올려 두는 책상 위 공간',
        camera: { position: [1.6, 1.7, 1.9], target: [0, 0.85, 0], fovDeg: 50 },
        background: '#14121a',
    },
    {
        id: 'env.gallery', name: '전시장', description: '받침대가 줄지어 선 조용한 전시 공간',
        camera: { position: [0, 2.0, 5.2], target: [0, 0.9, 0], fovDeg: 55 },
        background: '#101318',
    },
];

export function requireEnvironment(id: string): EnvironmentInfo {
    const environment = ENVIRONMENTS.find((entry) => entry.id === id);
    if (!environment) throw new Error(`Unknown environment ${id}`);
    return environment;
}

const layouts: Record<string, { scale: number; points: Vec3Tuple[] }> = {
    'env.room': {
        scale: 0.9,
        points: [[0, 0, 0], [-0.45, 0, 1.23], [1.35, 0, -0.25], [-1.82, 0, 0.92], [1.14, 0, -1.74]],
    },
    'env.desk': {
        scale: 0.29,
        points: [[0, 0.78, 0.19], [-0.48, 0.78, 0.19], [0.48, 0.78, 0.19], [-0.28, 0.78, -0.2], [0.28, 0.78, -0.2]],
    },
    'env.gallery': {
        scale: 0.75,
        points: [[0, 0.89, 0.32], [-1, 0.66, 0.04], [1, 0.66, 0.04], [-1.95, 0.48, -0.32], [1.95, 0.48, -0.32]],
    },
};

export const galleryPedestals = layouts['env.gallery'].points;

export function defaultPlacement(id: string, occupied: readonly Vec3Tuple[]): { position: Vec3Tuple; scale: Vec3Tuple } {
    const { points, scale } = layouts[id] ?? layouts['env.desk'];
    const vacant = ([x, y, z]: Vec3Tuple) =>
        occupied.every(([ox, oy, oz]) => Math.hypot(x - ox, y - oy, z - oz) >= 0.08);
    const point = points.find(vacant);
    if (point) return { position: [...point], scale: [scale, scale, scale] };

    // Continue along rows on the floor after the featured surfaces fill up.
    for (let i = 0; ; i++) {
        const position: Vec3Tuple = [(i % 9 - 4) * 0.42, 0, 1.1 - Math.floor(i / 9) * 0.42];
        if (vacant(position)) return { position, scale: [scale, scale, scale] };
    }
}
