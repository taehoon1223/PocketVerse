export function displayThrottling(frameMs: readonly number[]) {
    const oneHzFrames = frameMs.filter((ms) => ms >= 900 && ms <= 1100).length;
    return { oneHzFrames, throttled: oneHzFrames >= 2 };
}
