import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';
import { engineData, integrationData, phase3Data, phase5Data } from './scripts/paths.mjs';

const benchmark = process.env.POCKETVERSE_ENGINE_BENCHMARK;
const integration = benchmark === 'int' || process.env.POCKETVERSE_ENGINE_INTEGRATION === '1';
const phase3 = benchmark === 'phase3' || benchmark === 'phase3-browser';
const phase5 = benchmark?.startsWith('phase5-');
const headless = (!benchmark || benchmark === 'phase3-browser') && process.env.POCKETVERSE_TEST_HEADED !== '1';

export default defineConfig({
    testDir: './tests/browser',
    workers: 1,
    outputDir: resolve(phase5 ? resolve(phase5Data, benchmark!) : phase3 ? phase3Data : integration ? integrationData : engineData,
        benchmark === 'phase3' ? 'benchmark-results' : 'playwright-results'),
    use: {
        baseURL: 'http://127.0.0.1:4173',
        browserName: 'chromium',
        channel: 'chrome',
        headless,
        viewport: { width: 1280, height: 720 },
        deviceScaleFactor: 1,
        launchOptions: {
            args: [
                '--disable-software-rasterizer',
                ...(headless ? ['--enable-gpu'] : []),
                ...(benchmark === '1' ? [
                    '--enable-automation',
                    '--disable-frame-rate-limit',
                    '--disable-gpu-vsync',
                    '--window-size=1920,1080',
                ] : []),
                ...(integration || phase3 || phase5 ? [
                    '--enable-automation',
                    ...(headless ? [] : ['--start-maximized']),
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
