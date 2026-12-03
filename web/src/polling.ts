import type { Job, JobStatus } from './contracts';
import { ApiError } from './errors';

export const pollIntervalMs = 1500;

export function isTerminal(status: JobStatus): boolean {
    return status === 'succeeded' || status === 'failed' || status === 'canceled';
}

export function pollJob(
    load: (signal: AbortSignal) => Promise<Job>,
    onJob: (job: Job) => void,
    onError: (error: unknown) => void,
): () => void {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
        try {
            const job = await load(controller.signal);
            if (controller.signal.aborted) return;
            onJob(job);
            if (isTerminal(job.status)) return;
        } catch (error) {
            if (controller.signal.aborted) return;
            onError(error);
            if (error instanceof ApiError && error.code === 'NOT_FOUND') return;
        }
        if (!controller.signal.aborted) timer = setTimeout(tick, pollIntervalMs);
    }
    void tick();
    return () => {
        controller.abort();
        clearTimeout(timer);
    };
}
