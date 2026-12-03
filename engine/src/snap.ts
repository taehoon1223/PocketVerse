import type { RotateGizmo, ScaleGizmo, TranslateGizmo } from 'playcanvas';
import type { SnapSettings } from './state.js';

export function applySnap(
    settings: SnapSettings,
    translate: Pick<TranslateGizmo, 'snap' | 'snapIncrement'>,
    rotate: Pick<RotateGizmo, 'snap' | 'snapAngleIncrement'>,
    scale: Pick<ScaleGizmo, 'snap' | 'snapIncrement'>,
): void {
    translate.snap = rotate.snap = scale.snap = settings.enabled;
    translate.snapIncrement = settings.translate;
    rotate.snapAngleIncrement = settings.rotateDeg;
    scale.snapIncrement = settings.scale;
}
