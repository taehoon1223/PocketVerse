import { BoundingBox, Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';
import { frameDistance, orbitPosition } from '../../src/preview-camera.js';

describe('preview camera', () => {
    it('fits the entire bounding sphere in horizontal and vertical fields of view', () => {
        const bounds = new BoundingBox(new Vec3(8, 3, -4), new Vec3(0.8, 1.2, 0.5));
        for (const aspect of [0.5, 1, 2]) {
            const distance = frameDistance(bounds, 55, aspect);
            const angularRadius = Math.asin(bounds.halfExtents.length() / distance);
            const halfVertical = 55 * Math.PI / 360;
            expect(angularRadius).toBeLessThan(halfVertical);
            expect(angularRadius).toBeLessThan(Math.atan(Math.tan(halfVertical) * aspect));
        }
        expect(frameDistance(new BoundingBox(new Vec3(), new Vec3()), 55, 1)).toBeGreaterThan(0);
    });

    it('orbits the target while preserving height and radius, and completes a full revolution', () => {
        const target = new Vec3(2, 3, -5);
        const start = new Vec3(2, 4, -2);
        const quarter = orbitPosition(start, target, 4);
        expect(quarter.equalsApprox(new Vec3(5, 4, -5))).toBe(true);
        expect(quarter.distance(target)).toBeCloseTo(start.distance(target));
        expect(orbitPosition(start, target, 16).equalsApprox(start)).toBe(true);
    });
});
