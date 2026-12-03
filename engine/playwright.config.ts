import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import { engineData, integrationData, phase3Data } from './scripts/paths.mjs';

const benchmark = process.env.POCKETVERSE_ENGINE_BENCHMARK;
const integration = benchmark === 'int' || process.env.POCKETVERSE_ENGINE_INTEGRATION === '1';
const phase3 = benchmark === 'phase3' || benchmark === 'phase3-browser';

export default defineConfig({
    testDir: './tests/browser',
    workers: 1,
    outputDir: resolve(phase3 ? phase3Data : integration ? integrationData : engineData,
        benchmark === 'phase3' ? 'benchmark-results' : 'playwright-results'),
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
                ...(benchmark === '1' ? [
                    '--enable-automation',
                    '--disable-frame-rate-limit',
                    '--disable-gpu-vsync',
                    '--window-size=1920,1080',
                ] : []),
                ...(integration || phase3 ? [
                    '--enable-automation',
                    '--start-maximized',
                    '--disable-features=CalculateNativeWinOcclusion,ApplyNativeOcclusionToCompositor,ThrottleRepeatedNoDamageFrames',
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
