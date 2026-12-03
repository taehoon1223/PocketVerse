import type { ResolvedAsset, Vec3Tuple } from '../src/index.js';

export interface IntegrationAsset extends ResolvedAsset {
    assetId: string;
    name: string;
    sha256: string;
    gaussianCount: number;
    bounds: { min: Vec3Tuple; max: Vec3Tuple };
}
