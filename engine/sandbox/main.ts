import { AppBase } from 'playcanvas';
import { PocketWorld, type GizmoMode, type ResolvedAsset, type Vec3Tuple, type WorldDocument } from '../src/index.js';
import { IDOL_AXIS_CORRECTION, identityTransform } from '../src/state.js';
import type { IntegrationAsset } from './int-asset.js';

const canvas = document.querySelector<HTMLCanvasElement>('#world')!;
const overlay = document.querySelector<HTMLElement>('#controls')!;
const status = document.querySelector<HTMLElement>('#status')!;
const stats = document.querySelector<HTMLElement>('#stats')!;
const selection = document.querySelector<HTMLElement>('#selection')!;
const snapCheckbox = document.querySelector<HTMLInputElement>('#snap')!;
const params = new URLSearchParams(location.search);
const storageKey = params.has('manifest') ? 'pocketverse-engine:int' : `pocketverse-engine:${params.getAll('ply').join('\n')}`;
const assets = new Map<string, ResolvedAsset>();
let integrationAssets: IntegrationAsset[] = [];
let selected: string | null = null;
let mode: GizmoMode = 'translate';

async function assetId(key: string): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
    const uuid = digest.slice(0, 16);
    uuid[6] = (uuid[6] & 15) | 64;
    uuid[8] = (uuid[8] & 63) | 128;
    const hex = Array.from(uuid, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function fixtureUrl(count: number): string {
    return `/data/phase1/int/fixtures/idol-fixture-${count}.ply`;
}

function scenePosition(index: number, count: number): Vec3Tuple {
    if (count === 1) return [0, 0, 0];
    const radius = count <= 5 ? 1.12 : 1.65;
    const angle = index * 2 * Math.PI / count;
    return [radius * Math.sin(angle), 0, radius * Math.cos(angle)];
}

function updateSelection(): void {
    const object = world.getWorldState().objects.find(({ instanceId }) => instanceId === selected);
    selection.textContent = `${mode[0].toUpperCase() + mode.slice(1)} · ${object?.name ?? 'none selected'}`;
}

function showError(error: unknown): void {
    status.textContent = String(error);
    console.error(error);
}

async function addFixtureScene(count: number, quality: number, uniqueAssets = false, axisOnly = false): Promise<void> {
    const entries = await Promise.all(Array.from({ length: count }, async (_, index) => {
        const url = fixtureUrl(quality);
        const key = `${url}:${uniqueAssets ? index : 'shared'}:${axisOnly}`;
        const id = await assetId(key);
        assets.set(id, { url, normalization: axisOnly ? { ...identityTransform(), rotation: [...IDOL_AXIS_CORRECTION] } : undefined });
        return { assetId: id, name: `Idol fixture ${quality} · ${index + 1}`, transform: { position: scenePosition(index, count) } };
    }));
    await Promise.all(entries.map((entry) => world.addObject(entry)));
}

async function addIntegrationScene(): Promise<void> {
    if (!integrationAssets.length) throw new Error('Open the sandbox with ?manifest to load P1-INT assets');
    await Promise.all(integrationAssets.map(({ assetId, name }, index) => world.addObject({
        assetId, name, transform: { position: scenePosition(index, integrationAssets.length) },
    })));
}

function loadView(doc: WorldDocument): Promise<void> {
    snapCheckbox.checked = doc.settings.snap.enabled;
    return world.loadWorldState(doc);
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
    updateSelection();
});
world.on('stats', ({ fps, objectCount, gaussianCount }) => {
    stats.textContent = `${Math.round(fps)} FPS · ${objectCount} objects · ${gaussianCount.toLocaleString('en-US')} Gaussians`;
});

document.querySelector('#save')!.addEventListener('click', saveToStorage);
document.querySelector('#restore')!.addEventListener('click', () => {
    void restoreFromStorage().then((restored) => {
        if (!restored) status.textContent = 'No saved world in this browser.';
    }).catch(showError);
});
document.querySelector('#export')!.addEventListener('click', downloadJson);
snapCheckbox.addEventListener('change', () => {
    world.setSnap({ ...world.getWorldState().settings.snap, enabled: snapCheckbox.checked });
});

const keys: Record<string, GizmoMode> = { KeyW: 'translate', KeyE: 'rotate', KeyR: 'scale' };
const editKey = (event: KeyboardEvent): boolean =>
    event.code === 'Delete' || (event.ctrlKey && !event.altKey && event.code === 'KeyD') ||
    (!event.ctrlKey && !event.altKey && Boolean(keys[event.code]));
window.addEventListener('keydown', (event) => {
    if (!editKey(event)) return;
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (event.ctrlKey && !event.altKey && event.code === 'KeyD') {
        event.preventDefault();
        if (selected) void world.duplicateObject(selected).then((id) => world.select(id)).catch(showError);
    } else if (event.code === 'Delete' && selected) {
        world.removeObject(selected);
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
    return { assetId: id, name: `External PLY ${index + 1}`, transform: { position: scenePosition(index, external.length) } };
}));
const defaultUrl = fixtureUrl(32768);
assets.set(await assetId(`${defaultUrl}:shared:false`), { url: defaultUrl });

try {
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
            world.setCamera({ position: [0, 2.7, 4.7], target: [0, 0.45, 0], fovDeg: 55 });
            await addIntegrationScene();
        } else if (initial.length) await Promise.all(initial.map((entry) => world.addObject(entry)));
        else await addFixtureScene(5, 32768);
    }
} catch (error) {
    showError(error);
}

export { addFixtureScene, addIntegrationScene, canvas, integrationAssets, world };
export function selectedId(): string | null { return selected; }
export function sandboxApplication() { return AppBase.getApplication(canvas.id)!; }
