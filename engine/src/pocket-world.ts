import {
    Application, Asset, BoundingBox, Color, Entity, Gizmo, GSplatComponent, Layer, Picker, RESOLUTION_AUTO,
    RotateGizmo, ScaleGizmo, TransformGizmo, TranslateGizmo, Vec3,
    type GSplatResourceBase,
} from 'playcanvas';
import { CameraControls } from 'playcanvas/scripts/esm/camera-controls.mjs';
import { AssetPool } from './asset-pool.js';
import { frameDistance, orbitPosition } from './preview-camera.js';
import { applySnap } from './snap.js';
import {
    createWorldDocument, defaultIdolNormalization, identityTransform, MAX_OBJECTS,
    type GizmoMode, type Normalization, type ObjectInstance, type SnapSettings,
    type Transform, type Vec3Tuple, type WorldDocument,
} from './state.js';

export interface ResolvedAsset {
    url: string;
    normalization?: Normalization;
}

export interface PocketWorldOptions {
    canvas: HTMLCanvasElement;
    resolveAsset(assetId: string): ResolvedAsset | Promise<ResolvedAsset>;
    /** Enables left-drag orbit and suppresses grid and click selection. Use a fresh canvas for each preview. */
    preview?: boolean;
}

export interface AddObjectInput {
    assetId: string;
    normalization?: Normalization;
    name?: string;
    transform?: Partial<Transform>;
}

export interface WorldStats {
    fps: number;
    objectCount: number;
    gaussianCount: number;
    assetCount: number;
    gpuBytes: { total: number; texture: number; vertex: number; index: number; uniform: number; storage: number };
}

export interface WorldEvents {
    selectionChanged: string | null;
    transformChanged: { instanceId: string; before: Transform; after: Transform };
    objectLoaded: { instanceId: string; assetId: string };
    objectError: { instanceId: string; assetId: string; error: unknown };
    autoRotateChanged: boolean;
    stats: WorldStats;
}

interface LoadedAsset {
    asset: Asset;
    normalization: Normalization;
    normalizationOverride?: Normalization;
    count: number;
}

interface Instance {
    data: ObjectInstance;
    entity: Entity;
    count: number;
    splat: Entity;
    bounds: BoundingBox;
}

type CameraState = WorldDocument['camera'];
type Listener<K extends keyof WorldEvents> = (event: WorldEvents[K]) => void;
const gridColor = new Color(0.25, 0.24, 0.29);

function tuple(v: Vec3): Vec3Tuple {
    return [v.x, v.y, v.z];
}

function readTransform(entity: Entity): Transform {
    const q = entity.getLocalRotation();
    return {
        position: tuple(entity.getLocalPosition()),
        rotation: [q.x, q.y, q.z, q.w],
        scale: tuple(entity.getLocalScale()),
    };
}

function writeTransform(entity: Entity, transform: Partial<Transform>): void {
    if (transform.position) entity.setLocalPosition(...transform.position);
    if (transform.rotation) entity.setLocalRotation(...transform.rotation);
    if (transform.scale) entity.setLocalScale(...transform.scale);
}

export class PocketWorld {
    private readonly app: Application;
    private readonly root: Entity;
    private readonly camera: Entity;
    private readonly controls: CameraControls;
    private readonly gridLayer: Layer;
    private readonly gizmos: { translate: TranslateGizmo; rotate: RotateGizmo; scale: ScaleGizmo };
    private readonly assets: AssetPool<LoadedAsset>;
    private readonly lifetime = new AbortController();
    private readonly instances = new Map<string, Instance>();
    private readonly listeners: { [K in keyof WorldEvents]: Set<Listener<K>> } = {
        selectionChanged: new Set(), transformChanged: new Set(), objectLoaded: new Set(),
        objectError: new Set(), autoRotateChanged: new Set(), stats: new Set(),
    };
    private document = createWorldDocument(crypto.randomUUID());
    private picker?: Picker;
    private selecting = false;
    private selected: string | null = null;
    private selectionRevision = 0;
    private mode: GizmoMode = 'translate';
    private pointer?: { id: number; x: number; y: number };
    private drag?: { instanceId: string; before: Transform };
    private cameraOverride?: CameraState;
    private autoRotate = false;
    private gridLines: Vec3[] = [];
    private gridSize = 0;
    private nextStats = 0;
    private pendingAdds = 0;
    private worldRevision = 0;
    private loadingWorld = false;
    private destroyed = false;

    static async create(options: PocketWorldOptions): Promise<PocketWorld> {
        return new PocketWorld(options);
    }

    private constructor(private readonly options: PocketWorldOptions) {
        const { canvas } = options;
        this.app = new Application(canvas, {
            devtools: false,
            graphicsDeviceOptions: { antialias: false, powerPreference: 'high-performance' },
        });
        this.app.setCanvasResolution(RESOLUTION_AUTO);
        this.app.scene.gsplat.enableIds = true;
        this.root = new Entity('PocketVerse instances', this.app);
        this.app.root.addChild(this.root);
        this.camera = new Entity('Orbit camera', this.app);
        this.camera.addComponent('camera', { nearClip: 0.01, farClip: 100 });
        this.camera.setPosition(...this.document.camera.position);
        this.app.root.addChild(this.camera);
        this.camera.addComponent('script');
        this.controls = this.camera.script!.create(CameraControls)!;
        this.controls.leftButton = options.preview ? 'orbit' : 'none';
        if (options.preview) this.controls.enableFly = false;
        this.controls.rightButton = 'orbit';
        this.controls.focusDamping = 0;

        this.gridLayer = new Layer({ name: 'PocketVerse grid' });
        const layers = this.app.scene.layers;
        layers.insertTransparent(this.gridLayer, layers.getTransparentIndex(this.app.defaultLayerWorld));
        this.camera.camera!.layers = [...this.camera.camera!.layers, this.gridLayer.id];
        const layer = Gizmo.createLayer(this.app);
        const translate = new TranslateGizmo(this.camera.camera!, layer);
        const rotate = new RotateGizmo(this.camera.camera!, layer);
        const scale = new ScaleGizmo(this.camera.camera!, layer);
        this.gizmos = { translate, rotate, scale };
        for (const gizmo of Object.values(this.gizmos)) {
            gizmo.enabled = false;
            gizmo.mouseButtons[1] = gizmo.mouseButtons[2] = false;
            gizmo.on(TransformGizmo.EVENT_TRANSFORMSTART, () => {
                this.pointer = undefined;
                if (this.selected) {
                    this.drag = { instanceId: this.selected, before: readTransform(this.requireInstance(this.selected).entity) };
                }
            });
            gizmo.on(TransformGizmo.EVENT_TRANSFORMEND, () => this.finishDrag());
        }

        this.assets = new AssetPool(
            (id) => this.loadAsset(id),
            ({ asset }) => this.disposeAsset(asset),
        );
        this.applySettings();
        this.setCamera(this.document.camera);
        canvas.addEventListener('pointerdown', this.pointerDown);
        canvas.addEventListener('wheel', this.stopAutoRotate, { passive: true });
        canvas.addEventListener('pointerup', this.pointerUp);
        canvas.addEventListener('pointercancel', this.pointerCancel);
        canvas.addEventListener('contextmenu', this.preventContextMenu);
        this.app.on('update', this.update);
        this.app.start();
    }

    private ensureAlive(): void {
        if (this.destroyed) throw new Error('PocketWorld has been destroyed');
    }

    private async loadAsset(id: string): Promise<LoadedAsset> {
        const { url: resolved, normalization } = await this.options.resolveAsset(id);
        this.ensureAlive();
        const url = new URL(resolved, document.baseURI);
        // The loader caches by URL. A fragment gives each asset its own cache key without changing the HTTP request.
        url.hash = id;
        const asset = new Asset(id, 'gsplat', { url: url.href, filename: 'model.ply' });
        this.app.assets.add(asset);
        try {
            await new Promise<void>((resolve, reject) => {
                const signal = this.lifetime.signal;
                const abort = () => {
                    cleanup();
                    reject(signal.reason);
                };
                const cleanup = () => {
                    loaded.off();
                    errored.off();
                    signal.removeEventListener('abort', abort);
                };
                const loaded = asset.once('load', () => {
                    cleanup();
                    resolve();
                });
                const errored = asset.once('error', (error: unknown) => {
                    cleanup();
                    reject(error);
                });
                signal.addEventListener('abort', abort, { once: true });
                this.app.assets.load(asset);
            });
            this.ensureAlive();
            const resource = asset.resource as GSplatResourceBase;
            return {
                asset,
                normalization: normalization ? structuredClone(normalization) : defaultIdolNormalization(resource.centers),
                count: resource.numSplats,
            };
        } catch (error) {
            this.disposeAsset(asset);
            throw error;
        }
    }

    private disposeAsset(asset: Asset): void {
        if (this.destroyed) return;
        asset.unload();
        this.app.assets.remove(asset);
    }

    private async acquireAsset(data: ObjectInstance): Promise<LoadedAsset> {
        try {
            return await this.assets.acquire(data.assetId);
        } catch (error) {
            this.assets.release(data.assetId);
            if (!this.destroyed) this.emit('objectError', { instanceId: data.instanceId, assetId: data.assetId, error });
            throw error;
        }
    }

    private makeInstance(data: ObjectInstance, loaded: LoadedAsset, normalization?: Normalization): Instance {
        const entity = new Entity(data.instanceId, this.app);
        try {
            entity.enabled = false;
            writeTransform(entity, data);
            const splat = new Entity('Splat', this.app);
            entity.addChild(splat);
            writeTransform(splat, normalization ?? loaded.normalizationOverride ?? loaded.normalization);
            splat.addComponent('gsplat', { asset: loaded.asset, unified: true });
            const { aabb } = loaded.asset.resource as GSplatResourceBase;
            return { data, entity, splat, bounds: aabb, count: loaded.count };
        } catch (error) {
            entity.destroy();
            throw error;
        }
    }

    private insert(instance: Instance): void {
        this.instances.set(instance.data.instanceId, instance);
        this.root.addChild(instance.entity);
        instance.entity.enabled = instance.data.visible;
    }

    private requireInstance(id: string): Instance {
        const found = this.instances.get(id);
        if (!found) throw new Error(`Unknown instance ${id}`);
        return found;
    }

    async addObject(input: AddObjectInput): Promise<string> {
        this.ensureAlive();
        if (this.loadingWorld) throw new Error('A world document is loading');
        if (this.instances.size + this.pendingAdds >= MAX_OBJECTS) throw new Error('World is full');
        const data: ObjectInstance = structuredClone({
            ...identityTransform(),
            ...input.transform,
            assetId: input.assetId,
            instanceId: crypto.randomUUID(),
            name: input.name ?? input.assetId,
            visible: true,
            locked: false,
        });
        const normalization = input.normalization && structuredClone(input.normalization);
        const revision = this.worldRevision;
        this.pendingAdds++;
        let instance: Instance;
        try {
            const loaded = await this.acquireAsset(data);
            try {
                this.ensureAlive();
                if (revision !== this.worldRevision) throw new Error('The running world was replaced');
                if (normalization) {
                    const active = Array.from(this.instances.values()).some(({ data: obj }) => obj.assetId === data.assetId);
                    const previous = loaded.normalizationOverride ?? (active ? loaded.normalization : undefined);
                    const keys = ['position', 'rotation', 'scale'] as const;
                    if (previous && keys.some((key) => previous[key].some((value, i) => value !== normalization[key][i]))) {
                        throw new Error(`Normalization must be consistent for asset ${data.assetId}`);
                    }
                }
                instance = this.makeInstance(data, loaded, normalization);
                if (normalization) loaded.normalizationOverride = normalization;
            } catch (error) {
                this.assets.release(data.assetId);
                throw error;
            }
            this.insert(instance);
        } finally {
            this.pendingAdds--;
        }
        this.emit('objectLoaded', { instanceId: data.instanceId, assetId: data.assetId });
        return data.instanceId;
    }

    private releaseInstance(instance: Instance): void {
        instance.entity.destroy();
        this.assets.release(instance.data.assetId);
    }

    removeObject(id: string): void {
        const instance = this.instances.get(id);
        if (!instance) return;
        if (this.selected === id) this.select(null);
        this.instances.delete(id);
        this.releaseInstance(instance);
    }

    duplicateObject(id: string): Promise<string> {
        const { data, entity } = this.requireInstance(id);
        return this.addObject({ assetId: data.assetId, name: data.name, transform: readTransform(entity) });
    }

    select(id: string | null): void {
        this.selectionRevision++;
        const instance = id === null ? undefined : this.requireInstance(id);
        const next = instance?.data.visible ? id : null;
        if (next === this.selected) return;
        this.detachGizmo();
        this.selected = next;
        this.attachGizmo();
        this.emit('selectionChanged', next);
    }

    setTransform(id: string, transform: Partial<Transform>): void {
        const { entity } = this.requireInstance(id);
        const before = readTransform(entity);
        writeTransform(entity, transform);
        this.emitTransform(id, before);
    }

    setGizmoMode(mode: GizmoMode): void {
        if (mode === this.mode) return;
        this.detachGizmo();
        this.mode = mode;
        this.attachGizmo();
    }

    setSnap(settings: SnapSettings): void {
        this.document.settings.snap = { ...settings };
        const { translate, rotate, scale } = this.gizmos;
        applySnap(settings, translate, rotate, scale);
        // The free-rotate sphere bypasses angle snapping. Axis and view rings remain available.
        rotate.setShapeEnabled('xyz', !settings.enabled);
    }

    private attachGizmo(): void {
        if (!this.selected) return;
        const { data, entity } = this.requireInstance(this.selected);
        if (data.locked) return;
        this.gizmos[this.mode].attach([entity]);
        this.gizmos[this.mode].enabled = true;
    }

    private detachGizmo(): void {
        this.finishDrag();
        this.gizmos[this.mode].detach();
        this.gizmos[this.mode].enabled = false;
    }

    private finishDrag(): void {
        if (!this.drag) return;
        const { instanceId, before } = this.drag;
        this.drag = undefined;
        this.emitTransform(instanceId, before);
    }

    private emitTransform(instanceId: string, before: Transform): void {
        const after = readTransform(this.requireInstance(instanceId).entity);
        const keys = ['position', 'rotation', 'scale'] as const;
        if (keys.some((key) => after[key].some((value, index) => value !== before[key][index]))) {
            this.emit('transformChanged', { instanceId, before, after });
        }
    }

    private pointerDown = (event: PointerEvent): void => {
        this.stopAutoRotate();
        if (this.options.preview || event.button !== 0 || this.drag) return;
        this.pointer = { id: event.pointerId, x: event.offsetX, y: event.offsetY };
    };

    private pointerUp = (event: PointerEvent): void => {
        if (event.pointerId !== this.pointer?.id) return;
        const { x, y } = this.pointer;
        this.pointer = undefined;
        if (Math.hypot(event.offsetX - x, event.offsetY - y) <= 4) {
            void this.pick(event.offsetX, event.offsetY).catch((error) => console.error(error));
        }
    };

    private pointerCancel = (): void => { this.pointer = undefined; };

    private preventContextMenu = (event: MouseEvent): void => event.preventDefault();

    private stopAutoRotate = (): void => this.setAutoRotate(false);

    private async pick(x: number, y: number): Promise<void> {
        const { canvas } = this.options;
        if (this.selecting || !canvas.clientWidth || !canvas.clientHeight) return;
        this.selecting = true;
        const revision = this.selectionRevision;
        try {
            this.picker ??= new Picker(this.app, canvas.width, canvas.height, true);
            this.picker.resize(canvas.width, canvas.height);
            this.picker.prepare(this.camera.camera!, this.app.scene, [this.app.defaultLayerWorld]);
            const [hit] = await this.picker.getSelectionAsync(
                x * canvas.width / canvas.clientWidth,
                y * canvas.height / canvas.clientHeight,
            );
            if (this.destroyed || revision !== this.selectionRevision) return;
            const id = hit instanceof GSplatComponent ? hit.entity.parent?.name : undefined;
            this.select(id && this.instances.has(id) ? id : null);
        } finally {
            this.selecting = false;
        }
    }

    setCamera(camera: CameraState): void {
        this.ensureAlive();
        this.cameraOverride = structuredClone(camera);
        const target = new Vec3(...camera.target);
        const position = new Vec3(...camera.position);
        this.camera.setPosition(position);
        this.camera.lookAt(target);
        this.camera.camera!.fov = camera.fovDeg;
        this.controls.reset(target, position);
    }

    /** Frames all visible instances from +Z. Returns false for an empty or hidden scene. */
    frameObjects(): boolean {
        this.ensureAlive();
        let combined: BoundingBox | undefined;
        for (const { data, splat, bounds } of this.instances.values()) {
            if (!data.visible) continue;
            const transformed = new BoundingBox();
            transformed.setFromTransformedAabb(bounds, splat.getWorldTransform());
            if (combined) combined.add(transformed);
            else combined = transformed;
        }
        if (!combined) return false;
        const { canvas } = this.options;
        const camera = this.camera.camera!;
        const aspect = canvas.clientWidth && canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : 1;
        const distance = frameDistance(combined, camera.fov, aspect);
        const { x, y, z } = combined.center;
        camera.nearClip = Math.min(0.01, distance / 100);
        camera.farClip = Math.max(100, distance + combined.halfExtents.length() * 2);
        this.setCamera({ target: [x, y, z], position: [x, y, z + distance], fovDeg: camera.fov });
        return true;
    }

    /** Orbits the current focus once per 16 seconds, until pointer or wheel input. */
    setAutoRotate(enabled: boolean): void {
        this.ensureAlive();
        if (this.autoRotate === enabled) return;
        this.autoRotate = enabled;
        this.emit('autoRotateChanged', enabled);
    }

    getWorldState(): WorldDocument {
        this.ensureAlive();
        return {
            ...structuredClone(this.document),
            camera: this.cameraOverride ? structuredClone(this.cameraOverride) : {
                position: tuple(this.camera.getPosition()),
                target: tuple(this.controls.focusPoint),
                fovDeg: this.camera.camera!.fov,
            },
            objects: Array.from(this.instances.values(), ({ data, entity }) => ({ ...data, ...readTransform(entity) })),
        };
    }

    async loadWorldState(document: WorldDocument): Promise<void> {
        this.ensureAlive();
        if (this.loadingWorld) throw new Error('A world document is already loading');
        const next = structuredClone(document);
        if (next.schemaVersion !== 1 || next.objects.length > MAX_OBJECTS ||
            new Set(next.objects.map(({ instanceId }) => instanceId)).size !== next.objects.length) {
            throw new Error('Invalid world document version, size, or instance IDs');
        }
        this.loadingWorld = true;
        const prepared: Instance[] = [];
        const acquired: { data: ObjectInstance; loaded: LoadedAsset }[] = [];
        try {
            const results = await Promise.allSettled(next.objects.map(async (data) => {
                const loaded = await this.acquireAsset(data);
                return { data, loaded };
            }));
            for (const result of results) if (result.status === 'fulfilled') acquired.push(result.value);
            const failed = results.find((result) => result.status === 'rejected');
            if (failed) throw failed.reason;
            this.ensureAlive();
            for (const { data, loaded } of acquired) prepared.push(this.makeInstance(data, loaded));
            this.worldRevision++;
            this.select(null);
            for (const id of this.instances.keys()) this.removeObject(id);
            this.document = { ...next, objects: [] };
            this.applySettings();
            this.setCamera(next.camera);
            for (const instance of prepared) this.insert(instance);
            prepared.length = 0;
            acquired.length = 0;
            for (const { assetId, instanceId } of next.objects) this.emit('objectLoaded', { assetId, instanceId });
        } finally {
            for (const { entity } of prepared) entity.destroy();
            for (const { data } of acquired) this.assets.release(data.assetId);
            this.loadingWorld = false;
        }
    }

    private applySettings(): void {
        const { settings } = this.document;
        this.setSnap(settings.snap);
        this.camera.camera!.clearColor = new Color().fromString(settings.background);
        if (settings.grid.size !== this.gridSize) {
            this.gridSize = settings.grid.size;
            this.gridLines = [];
            const edge = 40 * this.gridSize;
            for (let i = -40; i <= 40; i++) {
                const n = i * this.gridSize;
                this.gridLines.push(new Vec3(n, 0, -edge), new Vec3(n, 0, edge),
                    new Vec3(-edge, 0, n), new Vec3(edge, 0, n));
            }
        }
    }

    getStats(): WorldStats {
        this.ensureAlive();
        const stats = this.app.stats;
        let gaussianCount = 0;
        for (const { count } of this.instances.values()) gaussianCount += count;
        return {
            fps: stats.fps,
            objectCount: this.instances.size,
            gaussianCount,
            assetCount: this.assets.size,
            gpuBytes: {
                total: stats.vramTotalBytes,
                texture: stats.vramTextureBytes,
                vertex: stats.vramVertexBufferBytes,
                index: stats.vramIndexBufferBytes,
                uniform: stats.vramUniformBufferBytes,
                storage: stats.vramStorageBufferBytes,
            },
        };
    }

    private update = (dt: number): void => {
        this.cameraOverride = undefined;
        if (this.autoRotate) {
            const target = this.controls.focusPoint.clone();
            const position = orbitPosition(this.camera.getPosition(), target, dt);
            this.camera.setPosition(position);
            this.camera.lookAt(target);
            this.controls.reset(target, position);
        }
        if (!this.options.preview && this.document.settings.grid.visible) {
            this.app.drawLines(this.gridLines, gridColor, true, this.gridLayer);
        }
        if (performance.now() >= this.nextStats) {
            this.nextStats = performance.now() + 250;
            this.emit('stats', this.getStats());
        }
    };

    on<K extends keyof WorldEvents>(event: K, listener: Listener<K>): () => void {
        this.listeners[event].add(listener);
        return () => { this.listeners[event].delete(listener); };
    }

    private emit<K extends keyof WorldEvents>(event: K, value: WorldEvents[K]): void {
        for (const listener of this.listeners[event]) listener(value);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.lifetime.abort();
        const { canvas } = this.options;
        canvas.removeEventListener('pointerdown', this.pointerDown);
        canvas.removeEventListener('wheel', this.stopAutoRotate);
        canvas.removeEventListener('pointerup', this.pointerUp);
        canvas.removeEventListener('pointercancel', this.pointerCancel);
        canvas.removeEventListener('contextmenu', this.preventContextMenu);
        for (const listeners of Object.values(this.listeners)) listeners.clear();
        for (const gizmo of Object.values(this.gizmos)) gizmo.destroy();
        for (const instance of this.instances.values()) this.releaseInstance(instance);
        this.instances.clear();
        this.picker?.destroy();
        this.picker = undefined;
        if (this.options.preview) {
            // AppBase may defer disposal until the current frame has finished.
            const releaseContext = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
            this.app.once('destroy', () => queueMicrotask(() => releaseContext?.loseContext()));
        }
        this.app.destroy();
    }
}
