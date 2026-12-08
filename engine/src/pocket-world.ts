import {
    Application, Asset, BoundingBox, Color, Entity, Gizmo, GSplatComponent, Layer, Picker, RESOLUTION_AUTO,
    RotateGizmo, ScaleGizmo, TransformGizmo, TranslateGizmo, Vec3, WebglGraphicsDevice,
    type GSplatResourceBase,
} from 'playcanvas';
import { CameraControls } from 'playcanvas/scripts/esm/camera-controls.mjs';
import { AssetPool } from './asset-pool.js';
import { mountEnvironment } from './environment-scene.js';
import { defaultPlacement, requireEnvironment } from './environments.js';
import { History, type HistoryState } from './history.js';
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
    /** Viewer input supports orbit and zoom only. Grid, selection, and gizmos are disabled. */
    readOnly?: boolean;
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
    frameRendered: { frame: number; splatsReady: boolean; loadingCount: number | null };
    historyChanged: HistoryState;
    worldChanged: { reason: 'add' | 'remove' | 'transform' | 'update' | 'environment' | 'settings' | 'load' | 'undo' | 'redo' };
}

type AssetFailure = { instanceId: string; assetId: string; error: unknown };

export class WorldLoadError extends Error {
    constructor(readonly failures: AssetFailure[]) {
        super(`Could not load ${failures.length} world instance(s)`);
        this.name = 'WorldLoadError';
    }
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
    normalizationOverride?: Normalization;
}

type CameraState = WorldDocument['camera'];
type ObjectPatch = Partial<Pick<ObjectInstance, 'name' | 'visible' | 'locked'>>;
type Listener<K extends keyof WorldEvents> = (event: WorldEvents[K]) => void;
const gridColor = new Color(0.76, 0.72, 0.68, 0.24);
const transformKeys = ['position', 'rotation', 'scale'] as const;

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
    private readonly gizmos?: { translate: TranslateGizmo; rotate: RotateGizmo; scale: ScaleGizmo };
    private readonly assets: AssetPool<LoadedAsset>;
    private readonly lifetime = new AbortController();
    private readonly instances = new Map<string, Instance>();
    private readonly listeners: { [K in keyof WorldEvents]: Set<Listener<K>> } = {
        selectionChanged: new Set(), transformChanged: new Set(), objectLoaded: new Set(),
        objectError: new Set(), autoRotateChanged: new Set(), stats: new Set(),
        historyChanged: new Set(), worldChanged: new Set(), frameRendered: new Set(),
    };
    private readonly history = new History((state) => this.emit('historyChanged', state));
    private document = createWorldDocument(crypto.randomUUID(), 'env.desk', 'PocketVerse');
    private disposeEnvironment?: () => void;
    private picker?: Picker;
    private selecting = false;
    private selected: string | null = null;
    private selectionRevision = 0;
    private mode: GizmoMode = 'translate';
    private pointer?: { id: number; x: number; y: number };
    private drag?: { instanceId: string; before: Transform };
    private cameraOverride?: CameraState;
    private lastCamera?: CameraState;
    private autoRotate = false;
    private gridLines: Vec3[] = [];
    private gridSize = 0;
    private nextStats = 0;
    private pendingAdds = 0;
    private worldRevision = 0;
    private loadingWorld = false;
    private replayingHistory = false;
    private destroyed = false;

    static async create(options: PocketWorldOptions): Promise<PocketWorld> {
        let device: WebglGraphicsDevice;
        try {
            device = new WebglGraphicsDevice(options.canvas, {
                antialias: false, alpha: false, powerPreference: 'high-performance',
                xrCompatible: typeof navigator !== 'undefined' && 'xr' in navigator && Boolean(navigator.xr),
            });
        } catch (cause) {
            const error = new Error('Could not initialize the WebGL2 graphics device', { cause });
            error.name = 'WebGL2UnavailableError';
            throw error;
        }
        return new PocketWorld(options, device);
    }

    private constructor(private readonly options: PocketWorldOptions, graphicsDevice: WebglGraphicsDevice) {
        const { canvas } = options;
        this.app = new Application(canvas, {
            devtools: false,
            graphicsDevice,
        });
        this.app.setCanvasResolution(RESOLUTION_AUTO);
        this.app.scene.gsplat.enableIds = !options.readOnly;
        this.root = new Entity('PocketVerse instances', this.app);
        this.app.root.addChild(this.root);
        this.camera = new Entity('Orbit camera', this.app);
        this.camera.addComponent('camera', { nearClip: 0.01, farClip: 100 });
        this.camera.setPosition(...this.document.camera.position);
        this.app.root.addChild(this.camera);
        this.camera.addComponent('script');
        this.controls = this.camera.script!.create(CameraControls)!;
        this.controls.leftButton = options.preview || options.readOnly ? 'orbit' : 'none';
        if (options.preview || options.readOnly) this.controls.enableFly = false;
        if (options.readOnly) this.controls.enablePan = false;
        this.controls.rightButton = 'orbit';
        this.controls.focusDamping = 0;

        this.gridLayer = new Layer({ name: 'PocketVerse grid' });
        const layers = this.app.scene.layers;
        layers.insertTransparent(this.gridLayer, layers.getTransparentIndex(this.app.defaultLayerWorld));
        this.camera.camera!.layers = [...this.camera.camera!.layers, this.gridLayer.id];
        if (!options.readOnly) {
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
        }

        this.assets = new AssetPool(
            (id) => this.loadAsset(id),
            ({ asset }) => this.disposeAsset(asset),
        );
        this.applySettings();
        this.replaceEnvironment(this.document.environmentId, this.document.settings.background);
        this.applyCamera(this.document.camera);
        canvas.addEventListener('pointerdown', this.pointerDown);
        canvas.addEventListener('wheel', this.stopAutoRotate, { passive: true });
        canvas.addEventListener('pointerup', this.pointerUp);
        canvas.addEventListener('pointercancel', this.pointerCancel);
        canvas.addEventListener('contextmenu', this.preventContextMenu);
        this.app.on('update', this.update);
        this.trackRenderedFrames();
        this.app.start();
    }

    private trackRenderedFrames(): void {
        let frame = 0;
        let ready: boolean | undefined;
        let loadingCount: number | null = null;
        const gsplat = this.app.systems.gsplat!.on('frame:ready', (_camera, _layer, sorted: boolean, pending: number) => {
            ready = ready !== false && sorted && pending === 0;
            loadingCount = pending;
        });
        const rendered = this.app.on('postrender', () => {
            frame++;
            if (this.listeners.frameRendered.size) {
                this.emit('frameRendered', { frame, splatsReady: ready === true, loadingCount });
            }
            ready = undefined;
        });
        this.lifetime.signal.addEventListener('abort', () => {
            gsplat.off();
            rendered.off();
        }, { once: true });
    }

    private ensureAlive(): void {
        if (this.destroyed) throw new Error('PocketWorld has been destroyed');
    }

    private assertEditable(): void {
        this.ensureAlive();
        this.history.assertIdle();
        if (this.loadingWorld) throw new Error('A world document is loading');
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
            return { data, entity, splat, bounds: aabb, count: loaded.count, normalizationOverride: loaded.normalizationOverride ?? normalization };
        } catch (error) {
            entity.destroy();
            throw error;
        }
    }

    private insert(instance: Instance, index = this.instances.size): void {
        const entry = [instance.data.instanceId, instance] as const;
        if (index === this.instances.size) {
            this.instances.set(...entry);
        } else {
            const entries = [...this.instances];
            entries.splice(index, 0, [...entry]);
            this.instances.clear();
            for (const [id, value] of entries) this.instances.set(id, value);
        }
        this.root.addChild(instance.entity);
        instance.entity.enabled = instance.data.visible;
    }

    private requireInstance(id: string): Instance {
        const found = this.instances.get(id);
        if (!found) throw new Error(`Unknown instance ${id}`);
        return found;
    }

    async addObject(input: AddObjectInput): Promise<string> {
        this.assertEditable();
        if (this.instances.size + this.pendingAdds >= MAX_OBJECTS) throw new Error('World is full');
        const transform = structuredClone(input.transform);
        const data: ObjectInstance = {
            ...identityTransform(),
            assetId: input.assetId,
            instanceId: crypto.randomUUID(),
            name: input.name ?? input.assetId,
            visible: true,
            locked: false,
        };
        const normalization = input.normalization && structuredClone(input.normalization);
        const revision = this.worldRevision;
        this.pendingAdds++;
        let instance: Instance;
        try {
            const loaded = await this.acquireAsset(data);
            try {
                this.assertEditable();
                if (revision !== this.worldRevision) throw new Error('The running world was replaced');
                if (this.instances.size >= MAX_OBJECTS) throw new Error('World is full');
                const placement = this.options.preview ? identityTransform() : defaultPlacement(
                    this.document.environmentId,
                    [...this.instances.values()].map(({ entity }) => tuple(entity.getLocalPosition())),
                );
                data.position = transform?.position ?? placement.position;
                data.rotation = transform?.rotation ?? data.rotation;
                data.scale = transform?.scale ?? placement.scale;
                if (normalization) {
                    const active = Array.from(this.instances.values()).some(({ data: obj }) => obj.assetId === data.assetId);
                    const previous = loaded.normalizationOverride ?? (active ? loaded.normalization : undefined);
                    if (previous && transformKeys.some((key) => previous[key].some((value, i) => value !== normalization[key][i]))) {
                        throw new Error(`Normalization must be consistent for asset ${data.assetId}`);
                    }
                }
                instance = this.makeInstance(data, loaded, normalization);
                if (normalization) loaded.normalizationOverride = normalization;
            } catch (error) {
                this.assets.release(data.assetId);
                throw error;
            }
            this.completeDrag();
            const index = this.instances.size;
            this.insert(instance);
            const { instanceId } = data;
            const snapshot = structuredClone(data);
            const { normalizationOverride } = instance;
            this.history.record({
                undo: () => this.deleteInstance(instanceId),
                redo: () => this.restoreInstance(snapshot, index, normalizationOverride),
            });
        } finally {
            this.pendingAdds--;
        }
        this.emit('worldChanged', { reason: 'add' });
        this.emit('objectLoaded', { instanceId: data.instanceId, assetId: data.assetId });
        return data.instanceId;
    }

    private releaseInstance(instance: Instance): void {
        instance.entity.destroy();
        this.assets.release(instance.data.assetId);
    }

    removeObject(id: string): void {
        this.assertEditable();
        const instance = this.instances.get(id);
        if (!instance) return;
        if (instance.data.locked) throw new Error(`Instance ${id} is locked`);
        this.completeDrag();
        const index = [...this.instances.keys()].indexOf(id);
        const data = { ...instance.data, ...readTransform(instance.entity) };
        const { normalizationOverride } = instance;
        this.deleteInstance(id);
        this.history.record({
            undo: () => this.restoreInstance(data, index, normalizationOverride),
            redo: () => this.deleteInstance(id),
        });
        this.emit('worldChanged', { reason: 'remove' });
    }

    private deleteInstance(id: string): void {
        const instance = this.requireInstance(id);
        this.instances.delete(id);
        if (this.selected === id) this.select(null);
        this.releaseInstance(instance);
    }

    private async restoreInstance(data: ObjectInstance, index: number, normalization?: Normalization): Promise<void> {
        const loaded = await this.acquireAsset(data);
        let instance: Instance;
        try {
            this.ensureAlive();
            instance = this.makeInstance(structuredClone(data), loaded, normalization);
            if (normalization) loaded.normalizationOverride = normalization;
        } catch (error) {
            this.assets.release(data.assetId);
            throw error;
        }
        this.insert(instance, index);
        this.emit('objectLoaded', { instanceId: data.instanceId, assetId: data.assetId });
    }

    async duplicateObject(id: string): Promise<string> {
        this.assertEditable();
        const { data, entity } = this.requireInstance(id);
        const transform = readTransform(entity);
        const snap = this.document.settings.snap;
        transform.position[0] += snap.enabled ? snap.translate : 0.1;
        return this.addObject({ assetId: data.assetId, name: data.name, transform });
    }

    select(id: string | null): void {
        if (this.options.readOnly) return;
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
        this.assertEditable();
        const { data, entity } = this.requireInstance(id);
        if (data.locked) throw new Error(`Instance ${id} is locked`);
        this.completeDrag();
        const before = readTransform(entity);
        writeTransform(entity, transform);
        this.recordTransform(id, before, readTransform(entity));
    }

    updateObject(id: string, patch: ObjectPatch): void {
        this.assertEditable();
        const { name, visible, locked } = this.requireInstance(id).data;
        const before = { name, visible, locked };
        const after = { name: patch.name ?? name, visible: patch.visible ?? visible, locked: patch.locked ?? locked };
        if (after.name === name && after.visible === visible && after.locked === locked) return;
        this.completeDrag();
        this.applyObjectPatch(id, after);
        this.history.record({
            undo: () => this.applyObjectPatch(id, before),
            redo: () => this.applyObjectPatch(id, after),
        });
        this.emit('worldChanged', { reason: 'update' });
    }

    private applyObjectPatch(id: string, values: Required<ObjectPatch>): void {
        const { data, entity } = this.requireInstance(id);
        Object.assign(data, values);
        entity.enabled = values.visible;
        if (this.selected !== id) return;
        if (!values.visible) this.select(null);
        else if (values.locked) this.detachGizmo();
        else this.attachGizmo();
    }

    setEnvironment(environmentId: string): void {
        this.assertEditable();
        const { background } = requireEnvironment(environmentId);
        const before = this.document.environmentId;
        const previousBackground = this.document.settings.background;
        if (before === environmentId && previousBackground === background) return;
        this.completeDrag();
        this.replaceEnvironment(environmentId, background);
        this.history.record({
            undo: () => this.replaceEnvironment(before, previousBackground),
            redo: () => this.replaceEnvironment(environmentId, background),
        });
        this.emit('worldChanged', { reason: 'environment' });
    }

    private replaceEnvironment(id: string, background: string): void {
        if (!this.options.preview && (!this.disposeEnvironment || this.document.environmentId !== id)) {
            const dispose = mountEnvironment(this.app, id);
            this.disposeEnvironment?.();
            this.disposeEnvironment = dispose;
            this.selectionRevision++;
        }
        this.document.environmentId = id;
        this.document.settings.background = background;
        this.camera.camera!.clearColor = new Color().fromString(background);
    }

    undo(): Promise<boolean> {
        return this.replay('undo');
    }

    redo(): Promise<boolean> {
        return this.replay('redo');
    }

    private async replay(direction: 'undo' | 'redo'): Promise<boolean> {
        this.assertEditable();
        this.detachGizmo();
        this.replayingHistory = true;
        try {
            return await this.history.replay(direction, () => this.emit('worldChanged', { reason: direction }));
        } finally {
            this.replayingHistory = false;
            if (!this.destroyed) this.attachGizmo();
        }
    }

    setGizmoMode(mode: GizmoMode): void {
        if (mode === this.mode) return;
        this.detachGizmo();
        this.mode = mode;
        this.attachGizmo();
    }

    setSnap(settings: SnapSettings): void {
        const previous = this.document.settings.snap;
        if (settings.enabled === previous.enabled && settings.translate === previous.translate &&
            settings.rotateDeg === previous.rotateDeg && settings.scale === previous.scale) return;
        this.applySnapSettings(settings);
        this.emit('worldChanged', { reason: 'settings' });
    }

    private applySnapSettings(settings: SnapSettings): void {
        this.document.settings.snap = { ...settings };
        if (!this.gizmos) return;
        const { translate, rotate, scale } = this.gizmos;
        applySnap(settings, translate, rotate, scale);
        // The free-rotate sphere bypasses angle snapping. Axis and view rings remain available.
        rotate.setShapeEnabled('xyz', !settings.enabled);
    }

    private attachGizmo(): void {
        if (!this.gizmos || !this.selected || this.replayingHistory || this.loadingWorld) return;
        const { data, entity } = this.requireInstance(this.selected);
        if (data.locked) return;
        this.gizmos[this.mode].attach([entity]);
        this.gizmos[this.mode].enabled = true;
    }

    private detachGizmo(): void {
        if (!this.gizmos) return;
        this.finishDrag();
        this.gizmos[this.mode].detach();
        this.gizmos[this.mode].enabled = false;
    }

    private completeDrag(): void {
        if (!this.drag) return;
        this.detachGizmo();
        this.attachGizmo();
    }

    private finishDrag(): void {
        if (!this.drag) return;
        const { instanceId, before } = this.drag;
        this.drag = undefined;
        const after = readTransform(this.requireInstance(instanceId).entity);
        if (transformKeys.some((key) => after[key].some((value, index) => value !== before[key][index]))) {
            this.recordTransform(instanceId, before, after);
        }
    }

    private recordTransform(instanceId: string, before: Transform, after: Transform): void {
        this.history.record({
            undo: () => writeTransform(this.requireInstance(instanceId).entity, before),
            redo: () => writeTransform(this.requireInstance(instanceId).entity, after),
        });
        if (transformKeys.some((key) => after[key].some((value, index) => value !== before[key][index]))) {
            this.emit('transformChanged', structuredClone({ instanceId, before, after }));
            this.emit('worldChanged', { reason: 'transform' });
        }
    }

    private pointerDown = (event: PointerEvent): void => {
        this.stopAutoRotate();
        if (this.options.preview || this.options.readOnly || event.button !== 0 || this.drag) return;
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
        const before = this.readCamera();
        this.applyCamera(camera);
        if (this.cameraChanged(before, camera)) this.emit('worldChanged', { reason: 'settings' });
    }

    private applyCamera(camera: CameraState): void {
        this.cameraOverride = structuredClone(camera);
        this.lastCamera = this.cameraOverride;
        const target = new Vec3(...camera.target);
        const position = new Vec3(...camera.position);
        this.camera.setPosition(position);
        this.camera.lookAt(target);
        this.camera.camera!.fov = camera.fovDeg;
        this.controls.reset(target, position);
    }

    private readCamera(): CameraState {
        return this.cameraOverride ?? {
            position: tuple(this.camera.getPosition()),
            target: tuple(this.controls.focusPoint),
            fovDeg: this.camera.camera!.fov,
        };
    }

    private cameraChanged(before: CameraState, after: CameraState): boolean {
        return before.fovDeg !== after.fovDeg ||
            (['position', 'target'] as const).some((key) =>
                before[key].some((value, i) => Math.abs(after[key][i] - value) > 1e-6));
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
        this.frameBounds(combined);
        return true;
    }

    focusObject(id: string): void {
        this.ensureAlive();
        const { bounds, splat } = this.requireInstance(id);
        const transformed = new BoundingBox();
        transformed.setFromTransformedAabb(bounds, splat.getWorldTransform());
        this.frameBounds(transformed);
    }

    private frameBounds(combined: BoundingBox): void {
        const { canvas } = this.options;
        const camera = this.camera.camera!;
        const aspect = canvas.clientWidth && canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : 1;
        const distance = frameDistance(combined, camera.fov, aspect);
        const { x, y, z } = combined.center;
        camera.nearClip = Math.min(0.01, distance / 100);
        camera.farClip = Math.max(100, distance + combined.halfExtents.length() * 2);
        this.setCamera({ target: [x, y, z], position: [x, y, z + distance], fovDeg: camera.fov });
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
            camera: structuredClone(this.readCamera()),
            objects: Array.from(this.instances.values(), ({ data, entity }) => ({
                ...data, ...(this.drag?.instanceId === data.instanceId ? structuredClone(this.drag.before) : readTransform(entity)),
            })),
        };
    }

    async loadWorldState(document: WorldDocument): Promise<void> {
        this.assertEditable();
        const next = structuredClone(document);
        if (next.schemaVersion !== 1 || next.objects.length > MAX_OBJECTS ||
            new Set(next.objects.map(({ instanceId }) => instanceId)).size !== next.objects.length) {
            throw new Error('Invalid world document version, size, or instance IDs');
        }
        this.detachGizmo();
        this.loadingWorld = true;
        const prepared: Instance[] = [];
        const acquired: string[] = [];
        try {
            const results = await Promise.allSettled(next.objects.map(async (data) => {
                const loaded = await this.acquireAsset(data);
                acquired.push(data.assetId);
                this.ensureAlive();
                return this.makeInstance(data, loaded);
            }));
            const failures: AssetFailure[] = [];
            for (const [i, result] of results.entries()) {
                if (result.status === 'fulfilled') prepared.push(result.value);
                else {
                    const { instanceId, assetId } = next.objects[i];
                    failures.push({ instanceId, assetId, error: result.reason });
                }
            }
            if (failures.length) throw new WorldLoadError(failures);
            this.ensureAlive();
            this.worldRevision++;
            this.select(null);
            for (const instance of this.instances.values()) this.releaseInstance(instance);
            this.instances.clear();
            this.replaceEnvironment(next.environmentId, next.settings.background);
            this.document = { ...next, objects: [] };
            this.applySettings();
            this.applyCamera(next.camera);
            for (const instance of prepared) this.insert(instance);
            prepared.length = 0;
            acquired.length = 0;
        } finally {
            for (const { entity } of prepared) entity.destroy();
            for (const id of acquired) this.assets.release(id);
            this.loadingWorld = false;
            if (!this.destroyed) this.attachGizmo();
        }
        this.history.clear();
        this.emit('worldChanged', { reason: 'load' });
        for (const { assetId, instanceId } of next.objects) this.emit('objectLoaded', { assetId, instanceId });
    }

    setGrid(grid: WorldDocument['settings']['grid']): void {
        const previous = this.document.settings.grid;
        if (grid.visible === previous.visible && grid.size === previous.size) return;
        this.applyGrid(grid);
        this.emit('worldChanged', { reason: 'settings' });
    }

    private applySettings(): void {
        const { settings } = this.document;
        this.applySnapSettings(settings.snap);
        this.applyGrid(settings.grid);
    }

    private applyGrid(grid: WorldDocument['settings']['grid']): void {
        this.document.settings.grid = { ...grid };
    }

    private drawGrid(distance: number): void {
        const { size } = this.document.settings.grid;
        if (!Number.isFinite(size) || size <= 0) return;
        // At grazing angles render major grid lines, keeping them aligned to the document grid.
        const spacing = size * 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(0.07, distance * 0.055)) - Math.log2(size)));
        if (spacing !== this.gridSize) {
            this.gridSize = spacing;
            this.gridLines = [];
            const edge = 2.5;
            const steps = Math.floor(edge / spacing);
            for (let i = -steps; i <= steps; i++) {
                const n = i * spacing;
                this.gridLines.push(new Vec3(n, 0.004, -edge), new Vec3(n, 0.004, edge),
                    new Vec3(-edge, 0.004, n), new Vec3(edge, 0.004, n));
            }
        }
        this.app.drawLines(this.gridLines, gridColor, true, this.gridLayer);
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
        const camera = this.readCamera();
        if (this.lastCamera && this.cameraChanged(this.lastCamera, camera)) {
            this.lastCamera = camera;
            this.emit('worldChanged', { reason: 'settings' });
        }
        if (!this.options.preview && !this.options.readOnly && this.document.settings.grid.visible) {
            this.drawGrid(this.camera.getPosition().distance(this.controls.focusPoint));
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
        this.app.off('update', this.update);
        const { canvas } = this.options;
        canvas.removeEventListener('pointerdown', this.pointerDown);
        canvas.removeEventListener('wheel', this.stopAutoRotate);
        canvas.removeEventListener('pointerup', this.pointerUp);
        canvas.removeEventListener('pointercancel', this.pointerCancel);
        canvas.removeEventListener('contextmenu', this.preventContextMenu);
        for (const listeners of Object.values(this.listeners)) listeners.clear();
        if (this.gizmos) for (const gizmo of Object.values(this.gizmos)) gizmo.destroy();
        for (const instance of this.instances.values()) this.releaseInstance(instance);
        this.instances.clear();
        this.picker?.destroy();
        this.picker = undefined;
        this.disposeEnvironment?.();
        if (this.options.preview || this.options.readOnly) {
            // AppBase may defer disposal until the current frame has finished.
            const releaseContext = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
            this.app.once('destroy', () => queueMicrotask(() => releaseContext?.loseContext()));
        }
        this.app.destroy();
    }
}
