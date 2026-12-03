import { resolve } from 'node:path';

export const dataRoot = resolve(process.env.POCKETVERSE_DATA_DIR ?? 'D:/Side_project/PocketVerse/.data');
export const engineData = resolve(dataRoot, 'phase1/engine');
export const integrationData = resolve(dataRoot, 'phase1/int');
export const integrationManifest = resolve(dataRoot, 'phase1/ai/outputs/p1-int-manifest.json');
