import { BoxGeometry, Color, Entity, Mesh, MeshInstance, StandardMaterial, type Application } from 'playcanvas';
import { galleryPedestals } from './environments.js';
import type { Vec3Tuple } from './state.js';

type Box = [position: Vec3Tuple, size: Vec3Tuple, color: string];
const floor = (width: number, length: number, color: string): Box => [[0, -0.081, 0], [width, 0.16, length], color];

const scenery: Record<string, { ambient: string; key: string; boxes: Box[] }> = {
    'env.room': {
        ambient: '#a79d9c', key: '#ffe6c7',
        boxes: [
            floor(5.8, 5.2, '#765646'),
            [[0, 1.13, -2.6], [5.8, 2.26, 0.12], '#5e4854'],
            [[-2.9, 1.13, 0], [0.12, 2.26, 5.2], '#957770'],
            // Recessed-looking window, evening glass, mullion and projecting sill.
            [[-2.82, 1.36, -0.4], [0.08, 1.19, 1.78], '#463535'],
            [[-2.76, 1.36, -0.4], [0.05, 1.06, 1.65], '#8faeb3'],
            [[-2.72, 1.36, -0.4], [0.04, 1.06, 0.045], '#594645'],
            [[-2.72, 1.48, -0.4], [0.04, 0.045, 1.65], '#594645'],
            [[-2.72, 0.76, -0.4], [0.24, 0.07, 1.91], '#af866a'],
            [[0.7, 1.19, -2.39], [1.58, 0.07, 0.35], '#a98161'],
            ...['#888d79', '#b89b77', '#704b50', '#90989b'].map((color, i): Box =>
                [[0.15 + 0.13 * i, 1.37 + 0.025 * i, -2.38], [0.12, 0.29 + 0.05 * i, 0.19], color]),
            [[0, 0.06, -2.51], [5.8, 0.12, 0.05], '#be9183'],
            [[-2.81, 0.06, 0], [0.05, 0.12, 5.2], '#be9183'],
        ],
    },
    'env.desk': {
        ambient: '#868f98', key: '#ffe4bc',
        boxes: [
            floor(7, 7, '#41454b'),
            [[0, 0.735, 0], [1.48, 0.09, 0.84], '#a57c58'],
            [[0, 0.65, 0], [1.36, 0.08, 0.71], '#624c44'],
            // Rear-corner reading lamp with a brass stem and a cream diffuser.
            [[-0.63, 0.795, -0.30], [0.16, 0.03, 0.16], '#373c41'],
            [[-0.63, 1.04, -0.30], [0.023, 0.48, 0.023], '#c09a69'],
            [[-0.54, 1.29, -0.30], [0.25, 0.07, 0.13], '#465150'],
            [[-0.54, 1.25, -0.30], [0.22, 0.012, 0.11], '#ffdda5'],
            ...[-0.63, 0.63].flatMap((x) => [-0.32, 0.32].map((z): Box =>
                [[x, 0.345, z], [0.075, 0.69, 0.075], '#343d40'])),
        ],
    },
    'env.gallery': {
        ambient: '#85909b', key: '#f1e5d3',
        boxes: [
            floor(6.7, 6.3, '#424a58'),
            [[0, 1.55, -3.15], [6.7, 3.1, 0.14], '#353c4b'],
            ...[-2.25, 0, 2.25].flatMap((x): Box[] => [
                [[x, 1.62, -3.035], [2.02, 2.74, 0.08], '#495260'],
                [[x, 2.88, -2.965], [1.66, 0.034, 0.08], '#e9d8ae'],
            ]),
            ...galleryPedestals.flatMap(([x, y, z], i): Box[] => [
                [[x, (y - 0.05) / 2, z], [i === 0 ? 0.83 : 0.72, y - 0.05, 0.68], '#626f85'],
                [[x, y - 0.025, z], [i === 0 ? 0.87 : 0.76, 0.05, 0.72], '#8793aa'],
            ]),
        ],
    },
};

export function mountEnvironment(app: Application, id: string): () => void {
    const scene = scenery[id];
    if (!scene) return () => {};
    const root = new Entity(id, app);
    const mesh = Mesh.fromGeometry(app.graphicsDevice, new BoxGeometry());
    const materials = new Map<string, StandardMaterial>();
    for (const [position, size, color] of scene.boxes) {
        let material = materials.get(color);
        if (!material) {
            material = new StandardMaterial();
            material.diffuse.fromString(color);
            material.shininess = 10;
            material.update();
            materials.set(color, material);
        }
        const entity = new Entity('Environment surface', app);
        entity.setLocalPosition(...position);
        entity.setLocalScale(...size);
        // Mesh hits are treated as empty space by PocketWorld, while their depth occludes splat picking.
        entity.addComponent('render', { meshInstances: [new MeshInstance(mesh, material, entity)], castShadows: false });
        root.addChild(entity);
    }
    const key = new Entity('Environment light', app);
    key.addComponent('light', { type: 'directional', color: new Color().fromString(scene.key), intensity: 1.45 });
    key.setLocalEulerAngles(49, 27, -29);
    root.addChild(key);
    app.scene.ambientLight.fromString(scene.ambient);
    app.root.addChild(root);
    return () => {
        root.destroy();
        for (const material of materials.values()) material.destroy();
    };
}
