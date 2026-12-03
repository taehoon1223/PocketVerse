import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

export const evidenceDir = resolve(process.env.POCKETVERSE_DATA_DIR ?? 'D:/Side_project/PocketVerse/.data', 'phase2/web');

export default defineConfig({
    testDir: './tests/browser',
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
    webServer: {
        command: 'npm run dev',
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: false,
        env: { VITE_API_MODE: 'mock' },
    },
});
