import type { AppBase } from 'playcanvas';
import type { PocketWorld } from '../src/index.js';

export async function sampleFrames(
    app: AppBase, world: PocketWorld, gl: WebGL2RenderingContext, warmupMs: number, sampleMs: number,
    view = (angle: number): ReturnType<PocketWorld['getWorldState']>['camera'] => ({
        position: [4.7 * Math.sin(angle), 2.7, 4.7 * Math.cos(angle)],
        target: [0, 0.45, 0], fovDeg: 55,
    }),
) {
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!timer || app.graphicsDevice.gpuProfiler.enabled) throw new Error('Expected an exclusive WebGL2 timer query');
    const frameMs: number[] = [];
    const gpuMs: number[] = [];
    const pending: WebGLQuery[] = [];
    let active: WebGLQuery | null = null;
    let droppedDisjoint = 0;
    let elapsed = 0;
    let measured = 0;
    let hiddenFrames = 0;
    let armed = false;
    let include = false;
    let drainStarted: number | undefined;
    let failure: Error | undefined;
    let done!: () => void;
    const finished = new Promise<void>((resolve) => { done = resolve; });

    const hooks = [
        app.on('frameupdate', (delta: number) => {
            elapsed += delta;
            include = armed && measured < sampleMs;
            if (elapsed >= warmupMs) armed = true;
            if (include) {
                frameMs.push(delta);
                measured += delta;
                if (document.visibilityState !== 'visible') hiddenFrames++;
            }
        }),
        app.on('update', () => {
            if (drainStarted !== undefined) return;
            const angle = elapsed * 2 * Math.PI / 10000;
            world.setCamera(view(angle));
        }),
        app.on('prerender', () => {
            if (!include) return;
            active = gl.createQuery();
            if (active) gl.beginQuery(timer.TIME_ELAPSED_EXT, active);
            else failure = new Error('WebGL could not allocate a timer query');
        }),
        app.on('postrender', () => {
            if (!active) return;
            gl.endQuery(timer.TIME_ELAPSED_EXT);
            // Submit the closing marker before Chrome can defer the batch to the next refresh.
            gl.flush();
            pending.push(active);
            active = null;
        }),
        app.on('frameend', () => {
            // A disjoint invalidates every query outstanding at the time of the check.
            if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
                droppedDisjoint += pending.length;
                for (const query of pending.splice(0)) gl.deleteQuery(query);
            } else {
                while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
                    const query = pending.shift()!;
                    gpuMs.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
                    gl.deleteQuery(query);
                }
            }
            if (measured >= sampleMs) {
                drainStarted ??= elapsed;
                if (!pending.length || elapsed - drainStarted >= 2000) done();
            }
            if (failure) done();
        }),
    ];
    try {
        await finished;
        if (failure) throw failure;
        return { frameMs, gpuMs, droppedDisjoint, unresolved: pending.length, elapsedMs: measured, hiddenFrames };
    } finally {
        for (const hook of hooks) hook.off();
        for (const query of pending) gl.deleteQuery(query);
    }
}
