import type { GizmoMode, SnapSettings, Transform, WorldDocument, WorldStats } from '@pocketverse/engine';
import { api } from '../api';
import type { AssetSummary } from '../contracts';

interface EngineListeners {
    changed(document: WorldDocument): void;
    selected(instanceId: string | null): void;
    stats(stats: WorldStats): void;
}

export async function createEditorEngine(canvas: HTMLCanvasElement, signal: AbortSignal, listeners: EngineListeners) {
    const { PocketWorld } = await import('@pocketverse/engine');
    signal.throwIfAborted();
    const world = await PocketWorld.create({
        canvas,
        async resolveAsset(id) {
            const { asset, urls } = await api.getAsset(id, signal);
            return { url: urls.ply, normalization: asset.normalization };
        },
    });
    const release = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    const destroy = () => {
        world.destroy();
        queueMicrotask(() => release?.loseContext());
    };
    if (signal.aborted) {
        destroy();
        signal.throwIfAborted();
    }
    signal.addEventListener('abort', destroy, { once: true });

    const changed = () => listeners.changed(world.getWorldState());
    world.on('selectionChanged', listeners.selected);
    world.on('transformChanged', changed);
    world.on('stats', listeners.stats);

    return {
        read: () => world.getWorldState(),
        async load(document: WorldDocument) {
            await world.loadWorldState(document);
            changed();
            listeners.stats(world.getStats());
        },
        async add(asset: AssetSummary) {
            const id = await world.addObject({ assetId: asset.assetId, name: asset.name });
            signal.throwIfAborted();
            world.select(id);
            changed();
        },
        async duplicate(id: string) {
            const copy = await world.duplicateObject(id);
            signal.throwIfAborted();
            world.select(copy);
            changed();
        },
        remove(id: string) { world.removeObject(id); changed(); },
        select: (id: string | null) => world.select(id),
        setTransform: (id: string, transform: Partial<Transform>) => world.setTransform(id, transform),
        setMode: (mode: GizmoMode) => world.setGizmoMode(mode),
        setSnap(settings: SnapSettings) { world.setSnap(settings); changed(); },
    };
}

export type EditorEngine = Awaited<ReturnType<typeof createEditorEngine>>;
