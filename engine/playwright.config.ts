import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import { engineData } from './scripts/paths.mjs';

const benchmark = process.env.POCKETVERSE_ENGINE_BENCHMARK === '1';

export default defineConfig({
    testDir: './tests/browser',
    workers: 1,
    outputDir: resolve(engineData, 'playwright-results'),
    use: {
        baseURL: 'http://127.0.0.1:4173',
        browserName: 'chromium',
        channel: 'chrome',
        headless: false,
        viewport: { width: 1280, height: 720 },
        deviceScaleFactor: 1,
        launchOptions: {
            args: [
                '--disable-software-rasterizer',
                ...(benchmark ? [
                    '--enable-automation',
                    '--disable-frame-rate-limit',
                    '--disable-gpu-vsync',
                    '--window-size=1920,1080',
                ] : []),
            ],
        },
    },
    webServer: {
        command: 'npm run dev:test',
        url: 'http://127.0.0.1:4173/sandbox/',
        reuseExistingServer: false,
    },
});
