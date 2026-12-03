import type { ErrorCode } from './errors';

export const maxImageBytes = 20_000_000;

export function decodeImage(file: Blob): Promise<ImageBitmap> {
    return createImageBitmap(file);
}

export async function validateImage(
    file: Blob,
    decode: (value: Blob) => Promise<Pick<ImageBitmap, 'width' | 'height' | 'close'>> = decodeImage,
): Promise<{ code: ErrorCode } | { width: number; height: number; type: 'image/png' | 'image/jpeg' }> {
    const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
    const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!png && !jpg) return { code: 'IMAGE_INVALID_FORMAT' };
    if (file.size > maxImageBytes) return { code: 'IMAGE_TOO_LARGE' };
    const image = await decode(file).catch(() => null);
    if (!image) return { code: 'IMAGE_INVALID_FORMAT' };
    const { width, height } = image;
    image.close();
    if (Math.min(width, height) < 256 || Math.max(width, height) > 8192) return { code: 'IMAGE_RESOLUTION' };
    return { width, height, type: png ? 'image/png' : 'image/jpeg' };
}

export function parseSeed(value: string): number | undefined {
    if (value.trim() === '') return undefined;
    if (!/^\d+$/.test(value.trim()) || Number(value) > 2_147_483_647) return NaN;
    return Number(value);
}
