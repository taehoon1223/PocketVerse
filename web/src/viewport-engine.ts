import type { PocketWorldOptions } from '@pocketverse/engine';

export class ViewportInitError extends Error {
    constructor(cause: unknown) {
        super('이 브라우저에서는 3D 화면을 표시할 수 없어요. 최신 Chrome, Edge, Firefox를 사용해 주세요.', { cause });
    }
}

export async function createViewportEngine(options: PocketWorldOptions, signal: AbortSignal) {
    const { PocketWorld, WorldLoadError } = await import('@pocketverse/engine');
    signal.throwIfAborted();
    try {
        return { world: await PocketWorld.create(options), WorldLoadError };
    } catch (error) {
        if (error instanceof Error && error.name === 'WebGL2UnavailableError') throw new ViewportInitError(error);
        throw error;
    }
}
