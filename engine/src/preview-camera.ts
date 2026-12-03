import { BoundingBox, Vec3 } from 'playcanvas';

export function frameDistance(bounds: BoundingBox, fovDeg: number, aspect: number): number {
    const vertical = fovDeg * Math.PI / 360;
    const horizontal = Math.atan(Math.tan(vertical) * aspect);
    // Fit a bounding sphere so that the object stays in frame throughout the orbit.
    const radius = Math.max(bounds.halfExtents.length(), 0.02);
    return 1.15 * radius / Math.sin(Math.min(vertical, horizontal));
}

export function orbitPosition(position: Vec3, target: Vec3, seconds: number): Vec3 {
    const angle = seconds * Math.PI / 8;
    const x = position.x - target.x;
    const z = position.z - target.z;
    return new Vec3(
        target.x + x * Math.cos(angle) + z * Math.sin(angle),
        position.y,
        target.z + z * Math.cos(angle) - x * Math.sin(angle),
    );
}
