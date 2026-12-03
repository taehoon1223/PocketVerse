import { expect, it } from 'vitest';
import { displayNumber, editedNumber } from '../../src/editor/number-field';

it('rounds the transform display to three decimals without changing the source', () => {
    expect([0.88999, 1.201762, -1.201762, -0.0002, 1.2345].map((value) => displayNumber(value, true)))
        .toEqual(['0.89', '1.202', '-1.202', '0', '1.235']);
});

it('commits only changed numeric values and keeps the typed precision', () => {
    const original = 1.201762;
    const shown = displayNumber(original, true);
    for (const draft of [undefined, '', '1.2020', String(original), 'Infinity']) {
        expect(editedNumber(draft, original, shown, false)).toBeUndefined();
    }
    expect(editedNumber('1.253456', original, shown, false)).toBe(1.253456);
    expect(editedNumber('0', original, shown, false)).toBe(0);
    expect(editedNumber('0', original, shown, true)).toBeUndefined();
});
