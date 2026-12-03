import catalog from '../../shared/environments.json';
import type { WorldDocument } from '@pocketverse/engine';

export const environments = catalog.environments;

export function environmentName(id: string) {
    return environments.find((item) => item.id === id)?.name ?? id;
}

export function defaultCamera(environment: typeof environments[number]): WorldDocument['camera'] {
    const { position, target, fovDeg } = environment.camera;
    return { position: [position[0], position[1], position[2]], target: [target[0], target[1], target[2]], fovDeg };
}
