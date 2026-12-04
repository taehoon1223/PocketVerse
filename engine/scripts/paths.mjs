import { resolve } from 'node:path';

export const dataRoot = resolve(process.env.POCKETVERSE_DATA_DIR ?? 'D:/Side_project/PocketVerse/.data');
export const phase3Data = resolve(process.env.POCKETVERSE_ENGINE_PHASE3_OUTPUT_DIR ?? resolve(dataRoot, 'phase3/engine'));
export const phase5Data = resolve(dataRoot, 'phase5/engine');
const phase3Output = process.env.POCKETVERSE_ENGINE_PHASE3_OUTPUT === '1';
export const engineData = phase3Output ? resolve(phase3Data, 'regression/sandbox') : resolve(dataRoot, 'phase1/engine');
export const integrationData = phase3Output ? resolve(phase3Data, 'regression/integration') : resolve(dataRoot, 'phase1/int');
export const integrationManifest = resolve(process.env.POCKETVERSE_ENGINE_ASSET_MANIFEST ??
    resolve(dataRoot, 'phase1/ai/outputs/p1-int-manifest.json'));
