const threeDecimalPlaces = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3, useGrouping: false });

export function displayNumber(value: number, rounded: boolean): string {
    return Number(rounded ? threeDecimalPlaces.format(value) : value.toPrecision(9)).toString();
}

export function editedNumber(draft: string | undefined, value: number, displayed: string, positive: boolean): number | undefined {
    if (!draft?.trim()) return;
    const next = Number(draft);
    if (Number.isFinite(next) && next !== value && next !== Number(displayed) && (!positive || next > 0)) return next;
}
