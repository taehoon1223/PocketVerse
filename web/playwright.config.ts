import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const realE2E = process.env.POCKETVERSE_E2E_REAL === '1';
export const dataDir = resolve(process.env.POCKETVERSE_DATA_DIR ?? 'D:/Side_project/PocketVerse/.data');
export const evidenceDir = resolve(
    process.env.POCKETVERSE_E2E_EVIDENCE_DIR ?? resolve(dataDir, realE2E ? 'phase2/int' : 'phase3/web'),
);

export default defineConfig({
    testDir: './tests/browser',
    testMatch: realE2E ? ['real.spec.ts', 'real-worlds.spec.ts'] : ['studio.spec.ts', 'worlds.spec.ts'],
    outputDir: resolve(evidenceDir, 'playwright-results'),
    workers: 1,
    timeout: 90_000,
    use: {
        baseURL: 'http://127.0.0.1:5173',
        browserName: 'chromium',
        channel: 'chrome',
        headless: false,
        navigationTimeout: 15_000,
        trace: 'retain-on-failure',
        viewport: { width: 1440, height: 960 },
        deviceScaleFactor: 1,
        launchOptions: {
            args: [
                '--disable-software-rasterizer',
                '--disable-features=CalculateNativeWinOcclusion,ApplyNativeOcclusionToCompositor,ThrottleRepeatedNoDamageFrames',
            ],
        },
    },
    webServer: realE2E ? undefined : {
        command: 'npm run dev',
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: false,
        env: { VITE_API_MODE: 'mock', VITE_WORLD_EDITOR_TEST: '1' },
    },
});
