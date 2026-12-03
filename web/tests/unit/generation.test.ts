import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job, JobStatus } from '../../src/contracts';
import { ApiError, messageForCode } from '../../src/errors';
import { pollJob } from '../../src/polling';
import { maxImageBytes, parseSeed, validateImage } from '../../src/validation';

function job(status: JobStatus): Job {
    return {
        jobId: 'job', status, progress: 0, position: 0, stage: null, assetId: null, error: null,
        params: { mode: 'real', quality: 'medium', seed: 1, name: 'fixture' },
        queuedAt: '2026-12-03T00:00:00Z', startedAt: null, finishedAt: null,
    };
}

describe('generation polling', () => {
    afterEach(() => vi.useRealTimers());

    it.each(['succeeded', 'failed', 'canceled'] as const)('stops at %s', async (terminal) => {
        vi.useFakeTimers();
        const load = vi.fn().mockResolvedValueOnce(job('queued')).mockResolvedValueOnce(job(terminal));
        const onJob = vi.fn();
        const stop = pollJob(load, onJob, vi.fn());
        await vi.advanceTimersByTimeAsync(1499);
        expect(load).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(onJob).toHaveBeenLastCalledWith(job(terminal));
        await vi.advanceTimersByTimeAsync(6000);
        expect(load).toHaveBeenCalledTimes(2);
        stop();
    });

    it('retries after a transient error and stops at a missing id', async () => {
        vi.useFakeTimers();
        const load = vi.fn()
            .mockRejectedValueOnce(new ApiError('NETWORK'))
            .mockRejectedValueOnce(new ApiError('NOT_FOUND'));
        const onError = vi.fn();
        pollJob(load, vi.fn(), onError);
        await vi.advanceTimersByTimeAsync(6000);
        expect(load).toHaveBeenCalledTimes(2);
        expect(onError.mock.calls.map(([error]) => error.code)).toEqual(['NETWORK', 'NOT_FOUND']);
    });

    it('aborts an in-flight read and suppresses its late result', async () => {
        vi.useFakeTimers();
        let finish!: (value: Job) => void;
        const load = vi.fn((signal: AbortSignal) => new Promise<Job>((resolve) => {
            expect(signal.aborted).toBe(false);
            finish = resolve;
        }));
        const onJob = vi.fn();
        const stop = pollJob(load, onJob, vi.fn());
        stop();
        expect(load.mock.calls[0][0].aborted).toBe(true);
        finish(job('queued'));
        await vi.advanceTimersByTimeAsync(6000);
        expect(onJob).not.toHaveBeenCalled();
        expect(load).toHaveBeenCalledTimes(1);
    });
});

describe('code-specific errors', () => {
    it.each([
        ['IMAGE_INVALID_FORMAT', 'JPG 또는 PNG'], ['IMAGE_TOO_LARGE', '20 MB'], ['IMAGE_RESOLUTION', '256 px'],
        ['VALIDATION_ERROR', '입력값'], ['QUEUE_FULL', '대기열'], ['GPU_OOM', 'GPU 메모리'],
        ['MODEL_UNAVAILABLE', '생성 모델'], ['JOB_TIMEOUT', '초과'], ['INPUT_INVALID', '사진을 읽지'],
        ['INTERNAL', '처리 중'], ['NOT_FOUND', '찾을 수'], ['JOB_NOT_CANCELABLE', '취소할 수'],
    ])('maps %s to Korean guidance', (code, text) => {
        expect(messageForCode(code)).toContain(text);
    });

    it('returns safe Korean guidance for unknown codes', () => {
        expect(messageForCode('new_internal_error')).toBe(messageForCode('INTERNAL'));
        expect(messageForCode('toString')).toBe(messageForCode('INTERNAL'));
    });
});

const pngMagic = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const jpegMagic = Uint8Array.of(255, 216, 255);
const decoder = (width: number, height: number) => vi.fn(async () => ({ width, height, close: vi.fn() }));

describe('upload validation', () => {
    it('uses signatures and ignores mismatched filenames and MIME types', async () => {
        expect(await validateImage(new File([pngMagic], 'fixture.jpg', { type: 'image/jpeg' }), decoder(256, 8192)))
            .toEqual({ width: 256, height: 8192, type: 'image/png' });
        expect(await validateImage(new Blob([jpegMagic]), decoder(8192, 256)))
            .toEqual({ width: 8192, height: 256, type: 'image/jpeg' });
        expect(await validateImage(new File(['GIF89a'], 'fixture.png', { type: 'image/png' }), decoder(256, 256)))
            .toEqual({ code: 'IMAGE_INVALID_FORMAT' });
        expect(await validateImage(new Blob([pngMagic]), vi.fn().mockRejectedValue(new Error('corrupt'))))
            .toEqual({ code: 'IMAGE_INVALID_FORMAT' });
    });

    it('validates the exact 20,000,000 byte limit before decoding', async () => {
        const decode = decoder(512, 512);
        const exact = new Uint8Array(maxImageBytes);
        exact.set(pngMagic);
        expect(await validateImage(new Blob([exact]), decode)).toMatchObject({ width: 512 });
        expect(await validateImage(new Blob([exact, 'x']), decode)).toEqual({ code: 'IMAGE_TOO_LARGE' });
        expect(decode).toHaveBeenCalledTimes(1);
    });

    it.each([[255, 8192], [8193, 256], [400, 255], [256, 8193]])('rejects %i x %i', async (width, height) => {
        expect(await validateImage(new Blob([pngMagic]), decoder(width, height))).toEqual({ code: 'IMAGE_RESOLUTION' });
    });

    it('accepts a blank seed and checks the inclusive integer range', () => {
        expect(parseSeed('')).toBeUndefined();
        expect(parseSeed('0')).toBe(0);
        expect(parseSeed('2147483647')).toBe(2147483647);
        for (const input of ['-1', '2147483648', '1.5', '1e3']) expect(parseSeed(input)).toBeNaN();
    });
});
