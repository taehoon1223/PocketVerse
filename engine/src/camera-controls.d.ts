declare module 'playcanvas/scripts/esm/camera-controls.mjs' {
    import { Script, Vec3 } from 'playcanvas';

    export class CameraControls extends Script {
        enableFly: boolean;
        enablePan: boolean;
        leftButton: 'orbit' | 'pan' | 'look' | 'none';
        rightButton: 'orbit' | 'pan' | 'look' | 'none';
        focusDamping: number;
        readonly focusPoint: Vec3;
        reset(focus: Vec3, position: Vec3): void;
    }
}
