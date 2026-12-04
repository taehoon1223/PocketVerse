export const errorMessages = {
    IMAGE_INVALID_FORMAT: '읽을 수 있는 JPG 또는 PNG 사진을 선택해 주세요.',
    IMAGE_TOO_LARGE: '사진 용량이 20 MB를 넘어요. 더 작은 사진을 선택해 주세요.',
    IMAGE_RESOLUTION: '사진의 짧은 변은 256 px 이상, 긴 변은 8,192 px 이하여야 해요.',
    VALIDATION_ERROR: '입력값을 확인한 뒤 다시 시도해 주세요.',
    QUEUE_FULL: '대기열이 가득 찼어요. 잠시 후 다시 시도해 주세요.',
    GPU_OOM: 'GPU 메모리가 부족해 생성을 마치지 못했어요. 잠시 후 다시 시도해 주세요.',
    MODEL_UNAVAILABLE: '생성 모델을 불러오지 못했어요. GPU 작업기의 상태를 확인해 주세요.',
    JOB_TIMEOUT: '생성 시간이 초과됐어요. 다시 시도해 주세요.',
    INPUT_INVALID: 'GPU 작업기가 사진을 읽지 못했어요. 다른 사진으로 시도해 주세요.',
    SERVICE_UNAVAILABLE: '잠시 서버 구성 요소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.',
    WORKER_LOST: '생성 중에 GPU 작업기가 멈췄어요. 다시 시도해 주세요.',
    INTERNAL: '처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.',
    NOT_FOUND: '요청한 항목을 찾을 수 없어요.',
    UNAUTHORIZED: '다시 로그인해 주세요',
    WORLD_CONFLICT: '다른 곳에서 먼저 저장됐어요',
    JOB_NOT_CANCELABLE: '이미 시작됐거나 끝난 작업이라 취소할 수 없어요.',
    ASSET_IN_USE: '월드에서 사용 중인 오브젝트는 삭제할 수 없어요.',
    NETWORK: '서버에 연결하지 못했어요. 서버를 확인하고 다시 시도해 주세요.',
} as const;

export type ErrorCode = keyof typeof errorMessages;

export class ApiError extends Error {
    constructor(readonly code: string, readonly details?: unknown) {
        super(messageForCode(code));
    }
}

export function messageForCode(code: string): string {
    return Object.hasOwn(errorMessages, code) ? errorMessages[code as ErrorCode] : errorMessages.INTERNAL;
}

export function messageForError(error: unknown): string {
    return messageForCode(error instanceof ApiError ? error.code : 'INTERNAL');
}

export function missingAssetIds(error: unknown): string[] {
    if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') return [];
    const ids = (error.details as { missingAssetIds?: unknown } | null)?.missingAssetIds;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

export function assetUsage(error: unknown): { worldId: string; name: string }[] {
    if (!(error instanceof ApiError) || error.code !== 'ASSET_IN_USE') return [];
    const worlds = (error.details as { worlds?: unknown } | null)?.worlds;
    return Array.isArray(worlds) ? worlds.filter((world) =>
        typeof world?.worldId === 'string' && typeof world?.name === 'string') : [];
}
