import type { GizmoMode, ObjectInstance, SnapSettings, Transform, WorldDocument, WorldEvents, WorldStats } from '@pocketverse/engine';
import { createPlyResolver, loadOwnedPly } from '../asset-files';
import type { AssetSummary } from '../contracts';
import { createViewportEngine } from '../viewport-engine';

interface EngineListeners {
    changed(document: WorldDocument): void;
    selected(instanceId: string | null): void;
    stats(stats: WorldStats): void;
    history(state: WorldEvents['historyChanged']): void;
}

export type LoadFailure = Pick<ObjectInstance, 'instanceId' | 'assetId'>;
export type HistoryState = WorldEvents['historyChanged'];
export type ObjectPatch = Partial<Pick<ObjectInstance, 'name' | 'visible' | 'locked'>>;
export type GridSettings = WorldDocument['settings']['grid'];

export interface EditorRenderFrame {
    loadedInstanceIds: string[];
    frame: number;
    readyFrame: number;
    loadingCount: number | null;
}

declare global {
    interface Window {
        __pocketverseReadWorldForTest?: () => WorldDocument;
        __pocketverseReadEditorRenderForTest?: () => EditorRenderFrame;
        __pocketverseOnEditorFrameForTest?: (canvas: HTMLCanvasElement, frame: EditorRenderFrame) => void;
    }
}

export async function createEditorEngine(canvas: HTMLCanvasElement, signal: AbortSignal, listeners: EngineListeners) {
    const ply = createPlyResolver(signal, (id) => loadOwnedPly(id, signal));
    const { world, WorldLoadError } = await createViewportEngine({ canvas, resolveAsset: ply.resolveAsset }, signal);
    const release = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    const destroy = () => {
        world.destroy();
        if (import.meta.env.DEV && import.meta.env.VITE_WORLD_EDITOR_TEST === '1') {
            console.debug('PocketVerse editor engine destroyed');
        }
        queueMicrotask(() => release?.loseContext());
    };
    if (signal.aborted) {
        destroy();
        signal.throwIfAborted();
    }
    signal.addEventListener('abort', destroy, { once: true });

    if (import.meta.env.DEV && import.meta.env.VITE_WORLD_EDITOR_TEST === '1') {
        window.__pocketverseReadWorldForTest = () => world.getWorldState();
        // Keep PlayCanvas frame instrumentation behind the editor's test-only hook.
        const app = world['app'];
        const loaded = new Set<string>();
        let frame = 0;
        let readyFrame = 0;
        let loadingCount: number | null = null;
        let splatsReady = false;
        const readRender = (): EditorRenderFrame => ({ frame, readyFrame, loadingCount, loadedInstanceIds: [...loaded] });
        world.on('objectLoaded', ({ instanceId }) => loaded.add(instanceId));
        world.on('worldChanged', ({ reason }) => {
            if (reason === 'load') loaded.clear();
        });
        app.systems.gsplat.on('frame:ready', (_camera: unknown, _layer: unknown, ready: boolean, pending: number) => {
            loadingCount = pending;
            splatsReady = ready && pending === 0;
        });
        app.on('postrender', () => {
            frame++;
            if (splatsReady) readyFrame = frame;
            splatsReady = false;
            window.__pocketverseOnEditorFrameForTest?.(canvas, readRender());
        });
        window.__pocketverseReadEditorRenderForTest = readRender;
        signal.addEventListener('abort', () => {
            delete window.__pocketverseReadWorldForTest;
            delete window.__pocketverseReadEditorRenderForTest;
        }, { once: true });
    }

    const changed = () => listeners.changed(world.getWorldState());
    world.on('selectionChanged', listeners.selected);
    world.on('worldChanged', ({ reason }) => {
        // Camera motion also emits settings events. Grid and Snap publish directly below.
        if (reason !== 'settings') changed();
    });
    world.on('historyChanged', listeners.history);
    world.on('stats', listeners.stats);
    world.on('objectLoaded', ({ assetId }) => ply.release(assetId));
    world.on('objectError', ({ assetId }) => ply.release(assetId));

    return {
        read: () => world.getWorldState(),
        async load(document: WorldDocument): Promise<LoadFailure[]> {
            try {
                await world.loadWorldState(document);
            } catch (error) {
                if (error instanceof WorldLoadError) return error.failures.map(({ instanceId, assetId }) => ({ instanceId, assetId }));
                throw error;
            } finally {
                ply.releaseAll();
            }
            listeners.stats(world.getStats());
            return [];
        },
        async add(asset: AssetSummary) {
            const id = await world.addObject({ assetId: asset.assetId, name: asset.name });
            signal.throwIfAborted();
            world.select(id);
        },
        async duplicate(id: string) {
            const copy = await world.duplicateObject(id);
            signal.throwIfAborted();
            world.select(copy);
        },
        remove: (id: string) => world.removeObject(id),
        select: (id: string | null) => world.select(id),
        setTransform: (id: string, transform: Partial<Transform>) => world.setTransform(id, transform),
        setMode: (mode: GizmoMode) => world.setGizmoMode(mode),
        setSnap(settings: SnapSettings) { world.setSnap(settings); changed(); },
        setGrid(grid: GridSettings) { world.setGrid(grid); changed(); },
        setEnvironment: (id: string) => world.setEnvironment(id),
        update: (id: string, patch: ObjectPatch) => world.updateObject(id, patch),
        focus: (id: string) => world.focusObject(id),
        undo: () => world.undo(),
        redo: () => world.redo(),
    };
}

export type EditorEngine = Awaited<ReturnType<typeof createEditorEngine>>;
