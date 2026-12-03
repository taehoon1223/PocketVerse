import { execFileSync, spawn } from 'node:child_process';
import { appendFile, mkdir, readdir, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { engineData, integrationData, phase3Data } from './paths.mjs';

const mode = process.argv[2];
const integration = mode === 'int';
const phase3 = mode === 'phase3' || mode === 'phase3-browser';
const output = phase3 ? phase3Data : integration ? integrationData : engineData;
const testFile = {
    int: 'int-performance.spec.ts',
    phase3: 'phase3-performance.spec.ts',
    'phase3-browser': 'phase3.spec.ts|sandbox.spec.ts|int-integration.spec.ts',
}[mode] ?? 'benchmark.spec.ts';

const lock = resolve('D:/Side_project/PocketVerse/.data/locks/gpu-benchmark');
const owner = join(lock, 'owner.txt');
const log = join(output, 'nvidia-smi.log');
await mkdir(output, { recursive: true });
await mkdir(resolve(lock, '..'), { recursive: true });

while (true) {
    try {
        await mkdir(lock);
        break;
    } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const details = await Promise.all([stat(lock), readdir(lock)]).catch((error) => {
            if (error.code === 'ENOENT') return undefined;
            throw error;
        });
        if (!details) continue;
        const [info, children] = details;
        const age = Date.now() - info.mtimeMs;
        if (age > 60 * 60 * 1000 && children.every((name) => name === 'owner.txt')) {
            await appendFile(log, `Stale GPU lock removed at ${new Date().toISOString()} (age ${age} ms)\n`);
            if (children.includes('owner.txt')) await unlink(owner);
            await rmdir(lock);
        } else {
            console.log('GPU benchmark lock held; waiting 30 seconds.');
            await delay(30000);
        }
    }
}

const started = new Date().toISOString();
const recordGpu = (phase) => appendFile(log, `\n${phase} ${new Date().toISOString()}\n${execFileSync('nvidia-smi', { encoding: 'utf8' })}`);
try {
    await writeFile(owner, `${phase3 ? 'P3-ENGINE' : integration ? 'P1-INT' : 'P1-ENGINE'}\n${started}\n`);
    await recordGpu('START');
    const keepDisplayAwake = (integration || phase3) && process.platform === 'win32';
    const executable = keepDisplayAwake ? 'powershell.exe' : process.execPath;
    const args = keepDisplayAwake
        ? ['-NoProfile', '-File', 'scripts/int-playwright.ps1', '-Node', process.execPath, '-TestFile', testFile]
        : ['node_modules/@playwright/test/cli.js', 'test', testFile];
    const child = spawn(executable, args, {
        env: {
            ...process.env,
            POCKETVERSE_ENGINE_BENCHMARK: phase3 ? mode : integration ? 'int' : '1',
            ...(phase3 ? { POCKETVERSE_ENGINE_PHASE3_OUTPUT: '1' } : {}),
        },
        stdio: 'inherit',
        windowsHide: true,
    });
    const stop = () => child.kill();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    try {
        process.exitCode = await new Promise((done, fail) => {
            child.once('error', fail);
            child.once('exit', (code) => done(code ?? 1));
        });
    } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
    }
} finally {
    try {
        await recordGpu('END');
    } finally {
        await unlink(owner).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
        });
        await rmdir(lock);
    }
}
