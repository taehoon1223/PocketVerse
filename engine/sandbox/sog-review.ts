import { AppBase, GSplatComponentSystem, Vec3, Quat, type Asset, type GSplatResourceBase } from 'playcanvas';
import { PocketWorld, createWorldDocument, type Normalization, type WorldDocument } from '../src/index.js';

export interface ReviewAsset {
    id: string;
    name: string;
    quality: string;
    count: number;
    normalization: Normalization;
    ply: string;
    sog: string;
}

export async function createReviewWorld(canvas: HTMLCanvasElement, assets: ReviewAsset[], format: 'ply' | 'sog') {
    const urls = new Map(assets.map(asset => [asset.id, {
        url: '/data/' + (format === 'sog' ? asset.sog : asset.ply),
        normalization: asset.normalization,
    }]));
    const world = await PocketWorld.create({ canvas, resolveAsset: id => urls.get(id)! });
    const app = AppBase.getApplication(canvas.id)!;
    if (format === 'sog') {
        // ResourceLoader uses asset.file.filename to select GSplatHandler's parser.
        app.assets.on('add', (asset: Asset) => {
            if (asset.type === 'gsplat' && asset.file && 'filename' in asset.file) asset.file.filename = 'model.sog';
        });
    }
    return { world, app };
}

export async function addReviewAssets(
    world: PocketWorld, app: AppBase, assets: ReviewAsset[], env: string, view?: WorldDocument['camera'],
) {
    const doc = createWorldDocument(crypto.randomUUID(), env, 'Idol SOG review');
    if (view) doc.camera = view;
    await world.loadWorldState(doc);
    const start = performance.now();
    const finished = new Promise<number>(resolve => {
        const hook = app.systems.gsplat!.on(GSplatComponentSystem.EVENT_FRAMEREADY, (_camera, _layer, ready: boolean) => {
            if (!ready || world.getStats().objectCount !== assets.length) return;
            hook.off();
            app.once('postrender', () => resolve(performance.now() - start));
        });
    });
    for (const asset of assets) {
        await world.addObject({ assetId: asset.id, name: asset.name,
            ...(view && { transform: { position: [0, 0, 0], scale: [1, 1, 1] } }) });
    }
    const firstFrameMs = await finished;
    const network = performance.getEntriesByType('resource')
        .filter((entry): entry is PerformanceResourceTiming => entry instanceof PerformanceResourceTiming)
        .filter(entry => /\.(ply|sog)(#|$)/.test(entry.name))
        .map(({ name, fetchStart, responseEnd, transferSize }) => ({ name, fetchStart, responseEnd, transferSize }));
    const firstFrameAt = start + firstFrameMs;
    return { firstFrameMs, downloadToFirstFrameMs: firstFrameAt - Math.min(...network.map(entry => entry.fetchStart)), network };
}

export function normalizedBounds(app: AppBase, asset: ReviewAsset) {
    const { centers } = app.assets.find(asset.id, 'gsplat')!.resource as GSplatResourceBase;
    const { position, scale, rotation } = asset.normalization;
    const offset = new Vec3(...position);
    const orientation = new Quat(...rotation);
    const point = new Vec3();
    const min = new Vec3(Infinity, Infinity, Infinity);
    const max = new Vec3(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < centers.length; i += 3) {
        point.set(centers[i] * scale[0], centers[i + 1] * scale[1], centers[i + 2] * scale[2]);
        orientation.transformVector(point, point).add(offset);
        min.min(point);
        max.max(point);
    }
    return { min: min.toArray(), max: max.toArray() };
}
