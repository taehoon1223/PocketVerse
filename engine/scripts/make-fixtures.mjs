import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { integrationData, phase3Data } from './paths.mjs';

export const fixtureCounts = [32768, 65536, 131072, 262144];
const properties = 'x y z nx ny nz f_dc_0 f_dc_1 f_dc_2 opacity scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3'.split(' ');
// Internal z-up markers face -Y. The SDK export makes up -Y and front -Z in PLY space.
const markers = [
    { center: [0, 0, -0.472], radii: [0.35, 0.35, 0.027], color: [0.9, 0.9, 0.9] },
    { center: [0, 0, -0.14], radii: [0.22, 0.19, 0.29], color: [0.83, 0.83, 0.83] },
    { center: [-0.06, 0.015, 0.331], radii: [0.145, 0.133, 0.156], color: [0.04, 0.88, 0.1] },
    { center: [0.342, 0.075, 0.02], radii: [0.147, 0.133, 0.131], color: [0.9, 0.05, 0.045] },
    { center: [-0.08, -0.317, -0.138], radii: [0.125, 0.15, 0.125], color: [0.045, 0.1, 0.94] },
];

export function makeFixture(count) {
    const header = Buffer.from([
        'ply', 'format binary_little_endian 1.0', `element vertex ${count}`,
        ...properties.map((property) => `property float ${property}`),
        'end_header', '',
    ].join('\n'), 'ascii');
    const vertices = Buffer.allocUnsafe(count * properties.length * 4);
    let seed = 137;
    function random() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    }

    const logScale = Math.log(0.008 * Math.cbrt(32768 / count));
    const logitOpacity = Math.log(0.68 / (1 - 0.68));
    let offset = 0;
    for (let i = 0; i < count; i++) {
        const { center, radii, color } = markers[i % markers.length];
        const azimuth = 2 * Math.PI * random();
        const z = 2 * random() - 1;
        const radius = Math.cbrt(random());
        const ring = Math.sqrt(1 - z * z);
        const point = [ring * Math.cos(azimuth), ring * Math.sin(azimuth), z];
        const [x, y, up] = point.map((unit, axis) => center[axis] + unit * radius * radii[axis]);
        const values = [
            x, -up, y,
            0, 0, 0,
            ...color.map((channel) => (channel - 0.5) / 0.28209479177387814),
            logitOpacity, logScale, logScale, logScale,
            // SDK export quaternion (wxyz) left-multiplied by the internal identity.
            Math.SQRT1_2, Math.SQRT1_2, 0, 0,
        ];
        for (const value of values) offset = vertices.writeFloatLE(value, offset);
    }
    return { header, ply: Buffer.concat([header, vertices]) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const output = join(process.argv[2] === 'phase3' ? phase3Data : integrationData, 'fixtures');
    await mkdir(output, { recursive: true });
    const manifest = [];
    for (const count of fixtureCounts) {
        const name = `idol-fixture-${count}.ply`;
        const { header, ply } = makeFixture(count);
        await writeFile(join(output, name), ply);
        const sha256 = createHash('sha256').update(ply).digest('hex');
        manifest.push({ name, count, bytes: ply.length, sha256, header: header.toString('ascii') });
        console.log(`${name} ${ply.length} bytes SHA-256 ${sha256}\n${header}`);
    }
    await writeFile(join(output, 'fixture-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}
