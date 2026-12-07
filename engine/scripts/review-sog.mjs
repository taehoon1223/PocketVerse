import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { dataRoot } from './paths.mjs';

const out = join(dataRoot, 'phase5/engine/sog');
await mkdir(out, { recursive: true });
const phase3 = JSON.parse(await readFile(join(dataRoot, 'phase3/int/real-assets-manifest.json'), 'utf8'));
const qualityRun = join(dataRoot, 'phase1/ai/outputs/20261202T062853823128Z/opt-0-offload-0-cap-0');
const inputs = [...phase3.map(entry => entry.metaPath), ...['005-warm-food-donut-low', '007-warm-food-donut-high',
    '008-warm-food-donut-ultra'].map(folder => join(qualityRun, folder, 'meta.json'))];
const results = [];
for (const metaPath of inputs) {
    const meta = JSON.parse(await readFile(metaPath, 'utf8'));
    const plyPath = join(dirname(metaPath), basename(meta.files.ply));
    const ply = await readFile(plyPath);
    if (createHash('sha256').update(ply).digest('hex') !== meta.ply.sha256) throw Error('Invalid PLY: ' + plyPath);
    const sogPath = join(out, meta.assetId + '.sog');
    const start = performance.now();
    execFileSync(process.execPath, ['node_modules/@playcanvas/splat-transform/bin/cli.mjs', '-g', 'cpu', '-w', plyPath, sogPath], { stdio: 'inherit' });
    const convertMs = performance.now() - start;
    results.push({ id: meta.assetId, name: meta.name, quality: meta.source.quality, count: meta.ply.gaussianCount,
        normalization: meta.normalization, sha256: meta.ply.sha256, plyBytes: ply.length, sogBytes: (await stat(sogPath)).size,
        convertMs, ply: relative(dataRoot, plyPath).replaceAll('\\', '/'), sog: relative(dataRoot, sogPath).replaceAll('\\', '/') });
    await writeFile(join(out, 'conversion.json'), JSON.stringify(results, null, 2));
}
