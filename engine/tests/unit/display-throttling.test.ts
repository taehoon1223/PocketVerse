import { expect, it } from 'vitest';
import { displayThrottling } from '../display-throttling.js';

it.each([
    { stalls: [950, 1000, 1017], throttled: true },
    { stalls: [1000], throttled: false },
    { stalls: [250], throttled: false },
    { stalls: [250, 1500], throttled: false },
])('classifies synthetic frame intervals with $stalls ms stalls', ({ stalls, throttled }) => {
    expect(displayThrottling([...Array(402).fill(16.7), ...stalls]).throttled).toBe(throttled);
});
