import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const phase4E2E = process.env.POCKETVERSE_E2E_REAL === 'phase4';
const realE2E = phase4E2E || process.env.POCKETVERSE_E2E_REAL === '1';
const authOnly = realE2E && process.env.POCKETVERSE_E2E_AUTH_ONLY === '1';
export const dataDir = resolve(process.env.POCKETVERSE_DATA_DIR ?? 'D:/Side_project/PocketVerse/.data');
export const evidenceDir = resolve(
    process.env.POCKETVERSE_E2E_EVIDENCE_DIR ?? resolve(dataDir, realE2E && !phase4E2E ? 'phase2/int' : realE2E ? 'phase4/web' : 'phase5/web'),
);

const chromiumArgs = authOnly ? ['--disable-gpu'] : [
    '--disable-software-rasterizer',
    '--disable-features=CalculateNativeWinOcclusion,ApplyNativeOcclusionToCompositor,ThrottleRepeatedNoDamageFrames',
];
const chromium = { browserName: 'chromium', launchOptions: { args: chromiumArgs } } as const;

export default defineConfig({
    testDir: './tests/browser',
    testMatch: phase4E2E ? 'real-auth-share.spec.ts' : realE2E ? ['real.spec.ts', 'real-worlds.spec.ts', 'real-phase4.spec.ts'] :
        ['studio.spec.ts', 'worlds.spec.ts', 'auth-share.spec.ts', 'phase5-states.spec.ts'],
    outputDir: resolve(evidenceDir, 'playwright-results'),
    workers: 1,
    timeout: 90_000,
    use: {
        baseURL: 'http://127.0.0.1:5173',
        headless: authOnly,
        navigationTimeout: 15_000,
        trace: 'retain-on-failure',
        viewport: { width: 1440, height: 960 },
        deviceScaleFactor: 1,
    },
    projects: [
        { name: 'chrome', use: { ...chromium, channel: 'chrome' } },
        ...(!realE2E ? [
            { name: 'edge', use: { ...chromium, channel: 'msedge' } },
            { name: 'firefox', use: { browserName: 'firefox' as const } },
        ] : []),
    ],
    webServer: realE2E && !phase4E2E ? undefined : {
        command: 'npm run dev',
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: false,
        env: { VITE_API_MODE: realE2E ? 'real' : 'mock', VITE_WORLD_EDITOR_TEST: '1' },
    },
});
