import { BoxGeometry, Color, Entity, Mesh, MeshInstance, StandardMaterial, type Application } from 'playcanvas';
import { galleryPedestals } from './environments.js';
import type { Vec3Tuple } from './state.js';

type Box = [position: Vec3Tuple, size: Vec3Tuple, color: string];
const floor = (width: number, length: number, color: string): Box => [[0, -0.081, 0], [width, 0.16, length], color];

const scenery: Record<string, { ambient: string; key: string; boxes: Box[] }> = {
    'env.room': {
        ambient: '#a59691', key: '#ffe3c5',
        boxes: [
            floor(5.8, 5.2, '#9b7466'),
            [[0, 1.13, -2.6], [5.8, 2.26, 0.12], '#806774'],
            [[-2.9, 1.13, 0], [0.12, 2.26, 5.2], '#b3847a'],
            [[0, 0.06, -2.51], [5.8, 0.12, 0.05], '#be9183'],
            [[-2.81, 0.06, 0], [0.05, 0.12, 5.2], '#be9183'],
        ],
    },
    'env.desk': {
        ambient: '#a0a6a7', key: '#fff3db',
        boxes: [
            floor(7, 7, '#536261'),
            [[0, 0.735, 0], [1.48, 0.09, 0.84], '#b59373'],
            ...[-0.63, 0.63].flatMap((x) => [-0.32, 0.32].map((z): Box =>
                [[x, 0.345, z], [0.075, 0.69, 0.075], '#343d40'])),
        ],
    },
    'env.gallery': {
        ambient: '#828da4', key: '#dce8ff',
        boxes: [
            floor(6.7, 6.3, '#424a58'),
            [[0, 1.55, -3.15], [6.7, 3.1, 0.14], '#353c4b'],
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
