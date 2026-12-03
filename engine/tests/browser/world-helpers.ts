import { expect, type Page } from '@playwright/test';
import type { Transform, WorldDocument } from '../../src/index.js';

export type Point = { x: number; y: number };

export async function waitForFrames(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>((resolve) => {
        let left = 8;
        function next() {
            if (--left === 0) resolve();
            else requestAnimationFrame(next);
        }
        requestAnimationFrame(next);
    }));
}

export function watchErrors(page: Page): string[] {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    return errors;
}

export async function state(page: Page): Promise<WorldDocument> {
    return page.evaluate(async () => {
        const { world } = await import('/sandbox/' + 'main.ts') as typeof import('../../sandbox/main.js');
        return world.getWorldState();
    });
}

export async function drag(page: Page, from: Point, to: Point): Promise<void> {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await waitForFrames(page);
}

export function expectTransformClose(actual: Transform, expected: Transform): void {
    for (const key of ['position', 'rotation', 'scale'] as const) {
        for (const [i, value] of actual[key].entries()) {
            expect(Math.abs(value - expected[key][i])).toBeLessThanOrEqual(1e-4);
        }
    }
}
