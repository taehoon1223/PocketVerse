import { AppBase } from 'playcanvas';
import { ENVIRONMENTS, PocketWorld, type GizmoMode, type ResolvedAsset, type Vec3Tuple, type WorldDocument } from '../src/index.js';
import { IDOL_AXIS_CORRECTION, identityTransform } from '../src/state.js';
import type { IntegrationAsset } from './int-asset.js';

const canvas = document.querySelector<HTMLCanvasElement>('#world')!;
const overlay = document.querySelector<HTMLElement>('#controls')!;
const status = document.querySelector<HTMLElement>('#status')!;
const stats = document.querySelector<HTMLElement>('#stats')!;
const selection = document.querySelector<HTMLElement>('#selection')!;
const snapCheckbox = document.querySelector<HTMLInputElement>('#snap')!;
const environmentSelect = document.querySelector<HTMLSelectElement>('#environment')!;
const objectSelect = document.querySelector<HTMLSelectElement>('#object')!;
const visibleCheckbox = document.querySelector<HTMLInputElement>('#visible')!;
const lockedCheckbox = document.querySelector<HTMLInputElement>('#locked')!;
const undoButton = document.querySelector<HTMLButtonElement>('#undo')!;
const redoButton = document.querySelector<HTMLButtonElement>('#redo')!;
const restoreButton = document.querySelector<HTMLButtonElement>('#restore')!;
const params = new URLSearchParams(location.search);
const legacyView = params.has('phase1');
const storageKey = params.has('manifest') ? 'pocketverse-engine:int' : `pocketverse-engine:${params.getAll('ply').join('\n')}`;
const assets = new Map<string, ResolvedAsset>();
let integrationAssets: IntegrationAsset[] = [];
let selected: string | null = null;
let propertyTarget: string | null = null;
let mode: GizmoMode = 'translate';
let busy = false;
for (const { id, name } of ENVIRONMENTS) environmentSelect.add(new Option(name, id));

async function assetId(key: string): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
    const uuid = digest.slice(0, 16);
    uuid[6] = (uuid[6] & 15) | 64;
    uuid[8] = (uuid[8] & 63) | 128;
    const hex = Array.from(uuid, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function fixtureUrl(count: number): string {
    const dir = params.has('phase3') ? 'phase3/engine' : 'phase1/int';
    return `/data/${dir}/fixtures/idol-fixture-${count}.ply`;
}

function scenePosition(index: number, count: number): Vec3Tuple {
    if (count === 1) return [0, 0, 0];
    const radius = count <= 5 ? 1.12 : 1.65;
    const angle = index * 2 * Math.PI / count;
    return [radius * Math.sin(angle), 0, radius * Math.cos(angle)];
}

function updateSelection(): void {
    const { objects } = world.getWorldState();
    const object = objects.find(({ instanceId }) => instanceId === propertyTarget);
    objectSelect.replaceChildren(new Option('None', ''), ...objects.map(({ name, instanceId }) => new Option(name, instanceId)));
    objectSelect.value = object?.instanceId ?? '';
    visibleCheckbox.checked = object?.visible ?? false;
    lockedCheckbox.checked = object?.locked ?? false;
    visibleCheckbox.disabled = lockedCheckbox.disabled = busy || !object;
    selection.textContent = `${mode[0].toUpperCase() + mode.slice(1)} · ${objects.find(({ instanceId }) => instanceId === selected)?.name ?? 'none selected'}`;
}

function showError(error: unknown): void {
    status.textContent = String(error);
    console.error(error);
}

async function addFixtureScene(count: number, quality: number, uniqueAssets = false, axisOnly = false, defaultPlacement = false): Promise<void> {
    const entries = await Promise.all(Array.from({ length: count }, async (_, index) => {
        const url = fixtureUrl(quality);
        const key = `${url}:${uniqueAssets ? index : 'shared'}:${axisOnly}`;
        const id = await assetId(key);
        assets.set(id, { url, normalization: axisOnly ? { ...identityTransform(), rotation: [...IDOL_AXIS_CORRECTION] } : undefined });
        const transform = defaultPlacement ? undefined : { position: scenePosition(index, count), scale: [1, 1, 1] as Vec3Tuple };
        return { assetId: id, name: `Idol fixture ${quality} · ${index + 1}`, transform };
    }));
    if (defaultPlacement) {
        for (const entry of entries) await world.addObject(entry);
    } else await Promise.all(entries.map((entry) => world.addObject(entry)));
}

async function addIntegrationScene(): Promise<void> {
    if (!integrationAssets.length) throw new Error('Open the sandbox with ?manifest to load integration assets');
    if (legacyView) {
        await Promise.all(integrationAssets.map(({ assetId, name }, index) => world.addObject({
            assetId, name, transform: { position: scenePosition(index, integrationAssets.length), scale: [1, 1, 1] },
        })));
    } else {
        for (const { assetId, name } of integrationAssets) await world.addObject({ assetId, name });
    }
}

async function loadView(doc: WorldDocument): Promise<void> {
    await world.loadWorldState(doc);
    snapCheckbox.checked = doc.settings.snap.enabled;
}

function saveToStorage(): void {
    localStorage.setItem(storageKey, JSON.stringify(world.getWorldState()));
    status.textContent = 'Saved to this browser.';
}

async function restoreFromStorage(): Promise<boolean> {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return false;
    await loadView(JSON.parse(saved) as WorldDocument);
    status.textContent = 'Restored saved world.';
    return true;
}

function downloadJson(): void {
    const url = URL.createObjectURL(new Blob([JSON.stringify(world.getWorldState(), null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pocketverse-world.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

const world = await PocketWorld.create({
    canvas,
    resolveAsset(id) {
        const asset = assets.get(id);
        if (!asset) throw new Error(`Missing sandbox asset ${id}`);
        return asset;
    },
});

world.on('selectionChanged', (id) => {
    selected = id;
    const object = world.getWorldState().objects.find(({ instanceId }) => instanceId === propertyTarget);
    if (id || object?.visible !== false) propertyTarget = id;
    updateSelection();
});
world.on('historyChanged', ({ canUndo, canRedo, busy: replaying }) => {
    busy = replaying;
    undoButton.disabled = busy || !canUndo;
    redoButton.disabled = busy || !canRedo;
    environmentSelect.disabled = restoreButton.disabled = busy;
    updateSelection();
});
world.on('worldChanged', ({ reason }) => {
    if (reason !== 'settings') {
        environmentSelect.value = world.getWorldState().environmentId;
        updateSelection();
    }
});
environmentSelect.value = world.getWorldState().environmentId;
world.on('stats', ({ fps, objectCount, gaussianCount }) => {
    stats.textContent = `${Math.round(fps)} FPS · ${objectCount} objects · ${gaussianCount.toLocaleString('en-US')} Gaussians`;
});

document.querySelector('#save')!.addEventListener('click', saveToStorage);
restoreButton.addEventListener('click', () => {
    void restoreFromStorage().then((restored) => {
        if (!restored) status.textContent = 'No saved world in this browser.';
    }).catch(showError);
});
function replay(direction: 'undo' | 'redo'): void {
    void world[direction]().catch(showError);
}
undoButton.addEventListener('click', () => replay('undo'));
redoButton.addEventListener('click', () => replay('redo'));
environmentSelect.addEventListener('change', () => world.setEnvironment(environmentSelect.value));
objectSelect.addEventListener('change', () => {
    const id = objectSelect.value || null;
    world.select(id);
    propertyTarget = id;
    updateSelection();
});
visibleCheckbox.addEventListener('change', () => { if (propertyTarget) world.updateObject(propertyTarget, { visible: visibleCheckbox.checked }); });
lockedCheckbox.addEventListener('change', () => { if (propertyTarget) world.updateObject(propertyTarget, { locked: lockedCheckbox.checked }); });
document.querySelector('#export')!.addEventListener('click', downloadJson);
snapCheckbox.addEventListener('change', () => {
    world.setSnap({ ...world.getWorldState().settings.snap, enabled: snapCheckbox.checked });
});

const keys: Record<string, GizmoMode> = { KeyW: 'translate', KeyE: 'rotate', KeyR: 'scale' };
const editKey = (event: KeyboardEvent): boolean =>
    event.code === 'Delete' || (event.ctrlKey && !event.altKey && ['KeyD', 'KeyZ', 'KeyY'].includes(event.code)) ||
    (!event.ctrlKey && !event.altKey && Boolean(keys[event.code]));
window.addEventListener('keydown', (event) => {
    if (!editKey(event)) return;
    event.stopImmediatePropagation();
    if (event.repeat) { event.preventDefault(); return; }
    if (event.ctrlKey && ['KeyZ', 'KeyY'].includes(event.code)) {
        event.preventDefault();
        if (!busy) replay(event.code === 'KeyY' || event.shiftKey ? 'redo' : 'undo');
    } else if (busy) {
        event.preventDefault();
    } else if (event.ctrlKey && !event.altKey && event.code === 'KeyD') {
        event.preventDefault();
        if (selected) void world.duplicateObject(selected).then((id) => world.select(id)).catch(showError);
    } else if (event.code === 'Delete' && selected) {
        try { world.removeObject(selected); } catch (error) { status.textContent = String(error); }
    } else if (!event.ctrlKey && !event.altKey && keys[event.code]) {
        mode = keys[event.code];
        world.setGizmoMode(mode);
        updateSelection();
    }
}, true);
window.addEventListener('keyup', (event) => {
    if (editKey(event)) event.stopImmediatePropagation();
}, true);
window.addEventListener('pagehide', (event) => {
    if (!event.persisted) world.destroy();
});

const external = params.getAll('ply');
const initial = await Promise.all(external.map(async (url, index) => {
    const id = await assetId(url);
    assets.set(id, { url });
    const transform = legacyView ? { position: scenePosition(index, external.length), scale: [1, 1, 1] as Vec3Tuple } : undefined;
    return { assetId: id, name: `External PLY ${index + 1}`, transform };
}));
const defaultUrl = fixtureUrl(32768);
assets.set(await assetId(`${defaultUrl}:shared:false`), { url: defaultUrl });

try {
    if (legacyView) {
        const doc = world.getWorldState();
        doc.environmentId = 'env.phase1';
        doc.camera = { position: [2.5, 1.8, 3], target: [0, 0.6, 0], fovDeg: 55 };
        await world.loadWorldState(doc);
    }
    if (params.has('manifest')) {
        const response = await fetch('/int-manifest');
        if (!response.ok) throw new Error(await response.text());
        integrationAssets = await response.json() as IntegrationAsset[];
        for (const asset of integrationAssets) assets.set(asset.assetId, asset);
    }
    if (params.has('measure')) {
        overlay.hidden = true;
    } else if (!(await restoreFromStorage())) {
        if (params.has('manifest')) {
            if (legacyView) world.setCamera({ position: [0, 2.7, 4.7], target: [0, 0.45, 0], fovDeg: 55 });
            await addIntegrationScene();
        } else if (initial.length) await Promise.all(initial.map((entry) => world.addObject(entry)));
        else await addFixtureScene(5, 32768, false, false, !legacyView);
    }
} catch (error) {
    showError(error);
}

export { addFixtureScene, addIntegrationScene, canvas, integrationAssets, world };
export function selectedId(): string | null { return selected; }
export function sandboxApplication() { return AppBase.getApplication(canvas.id)!; }
