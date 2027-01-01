import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { library, nativeApi } from '@fbincon/statusline-platform/native';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { frozenReplayFile, takeTestFile } from '../test-workers.js';

test('nested replay consumes only available slots and remains runnable on one CPU', () => {
    for (const file of [frozenReplayFile, frozenReplayFile.replaceAll('/', '\\')]) {
        const replay = { file }, other = { file: 'other.test.js' };
        const jobs = [other, replay];
        assert.deepEqual(takeTestFile(jobs, 10, 0), { job: replay, workers: Math.min(5, availableParallelism()) });
        assert.deepEqual(jobs, [other]);
        jobs.unshift(replay);
        assert.deepEqual(takeTestFile(jobs, 1, 1), { job: other, workers: 1 });
        assert.equal(takeTestFile(jobs, 1, 1), undefined);
        assert.deepEqual(takeTestFile(jobs, 1, 0), { job: replay, workers: 1 });
        assert.deepEqual(jobs, []);
    }
});

function holdWindowsRead(path: string): () => void {
    const kernel = library('kernel32.dll');
    const open = kernel.func('void *CreateFileW(const char16_t *path, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)');
    const handle = open(path, 0x80000000, 1, null, 3, 0x80, null); // Read sharing only.
    assert(handle && nativeApi().address(handle) !== 0xffffffffffffffffn);
    return () => { assert(kernel.func('bool CloseHandle(void *handle)')(handle)); };
}

test('a locked Windows test home allows the next file to run and is removed before success', {
    skip: process.platform !== 'win32' && 'Windows delete sharing', timeout: 30_000,
}, async () => {
    const root = mkdtempSync(join(tmpdir(), 'source-home-'));
    const ready = join(root, 'ready'), release = join(root, 'release'), next = join(root, 'next');
    const report = join(root, 'groups.json');
    const jobModule = new URL('../../migration/ts-04/test/windows-pty.js', import.meta.url).href;
    const fixture = `
        import { spawn } from 'node:child_process';
        import { existsSync, writeFileSync } from 'node:fs';
        import { homedir } from 'node:os';
        import { join } from 'node:path';
        import test from 'node:test';
        import { setTimeout as delay } from 'node:timers/promises';
        import { attachConsoleTestJob } from ${JSON.stringify(jobModule)};
        test('private home', async () => {
            const log = join(homedir(), 'log.txt');
            writeFileSync(log, 'worker');
            if (import.meta.url.endsWith('a.test.js')) {
                attachConsoleTestJob();
                const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {
                    stdio: 'ignore', windowsHide: true,
                });
                helper.unref();
                writeFileSync('helper', String(helper.pid));
                writeFileSync('ready', log);
                while (!existsSync('release')) await delay(10);
            } else writeFileSync('next', log);
        });
    `;
    const scratch = join(root, 'tmp');
    for (const dir of ['tmp', 'packages/core/dist', 'packages/platform/dist', 'packages/cli/dist', 'packages/tui/dist', 'dist/typescript']) {
        mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    for (const name of ['a', 'b']) writeFileSync(join(root, 'packages/core/dist', name + '.test.js'), fixture);
    const run = new Promise<string>((resolveOutput, reject) => {
        execFile(process.execPath, [resolve('tools/typescript/test.mjs')], {
            cwd: root, timeout: 25_000,
            env: { ...process.env, NODE_TEST_CONTEXT: undefined, STATUSLINE_TEST_WORKERS: '1',
                TMP: scratch, TEMP: scratch, TMPDIR: scratch,
                STATUSLINE_PRODUCT_GRANT: join(root, 'workers'), TS05_SOURCE_GROUP_REPORT: report },
        }, (error, stdout) => { if (error) reject(error); else resolveOutput(stdout); });
    });
    void run.catch(() => {});
    async function marker(path: string) {
        const deadline = performance.now() + 10_000;
        while ((!existsSync(path) || !readFileSync(path, 'utf8')) && performance.now() < deadline) await delay(20);
        return readFileSync(path, 'utf8');
    }
    try {
        const log = await marker(ready);
        const close = holdWindowsRead(log);
        const kernel = library('kernel32.dll');
        const helper = kernel.func('void *OpenProcess(uint32_t access, bool inherit, uint32_t pid)')(
            0x100000, false, Number(readFileSync(join(root, 'helper'), 'utf8')));
        try {
            assert(helper);
            const wait = kernel.func('uint32_t WaitForSingleObject(void *handle, uint32_t timeout)');
            assert.equal(wait(helper, 0), 258);
            writeFileSync(release, '');
            assert.notEqual(await marker(next), log);
            assert.equal(wait(helper, 5000), 0, 'The helper outlived the first test worker');
            const progress = join(root, 'workers-state.json');
            const deadline = performance.now() + 5000;
            while (performance.now() < deadline && JSON.parse(readFileSync(progress, 'utf8')).running) await delay(20);
            assert.equal(JSON.parse(readFileSync(progress, 'utf8')).running, 0);
            assert.equal(readFileSync(log, 'utf8'), 'worker');
            assert(!existsSync(report));
        } finally {
            close();
            if (helper) kernel.func('bool CloseHandle(void *handle)')(helper);
        }
        assert.match(await run, /^ℹ pass 2$/mu);
        assert.equal(JSON.parse(readFileSync(report, 'utf8'))[0].files, 2);
        assert(!existsSync(log));
        assert.deepEqual(readdirSync(scratch), []);
    } finally {
        if (!existsSync(release)) writeFileSync(release, '');
        await run.catch(() => {});
        removeTree(root);
        assert(!existsSync(root));
    }
});

test('source tests acquire new slots and publish isolated file coverage while the suite is running', { timeout: 30_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), 'statusline-source-workers-'));
    const files = ['a', 'b', 'c'].map(name => 'packages/core/dist/' + name + '.test.js');
    const path = join(root, 'workers'), progress = join(root, 'workers-state.json');
    const reportPath = join(root, 'source-groups.json');
    const release = join(root, 'release');
    const runner = resolve('tools/typescript/test.mjs');
    const fixture = `
        import assert from 'node:assert/strict';
        import { existsSync, writeFileSync } from 'node:fs';
        import { homedir, tmpdir } from 'node:os';
        import { join } from 'node:path';
        import test from 'node:test';
        import { setTimeout as delay } from 'node:timers/promises';
        test('isolated fixture', async () => {
            const home = homedir(), privateDirectories = [home, tmpdir()];
            assert.equal(process.env.CLAUDE_CONFIG_DIR, join(home, '.claude'));
            assert.equal(process.env.npm_config_cache, join(home, '.npm'));
            assert.equal(process.env.PATH, ${JSON.stringify(process.env.PATH)});
            if (process.platform === 'win32') {
                const prefix = join(home, 'npm-prefix');
                assert.equal(process.env.npm_config_prefix, prefix);
                assert.equal(process.env.npm_config_userconfig, join(home, '.npmrc'));
                assert.equal(process.env.npm_config_globalconfig, join(prefix, 'etc', 'npmrc'));
                assert.equal(process.env.APPDATA, join(home, 'AppData', 'Roaming'));
                assert.equal(process.env.LOCALAPPDATA, join(home, 'AppData', 'Local'));
                assert.equal(process.env.HOMEDRIVE + process.env.HOMEPATH, home);
                privateDirectories.push(process.env.APPDATA, process.env.LOCALAPPDATA);
            }
            for (const path of privateDirectories) writeFileSync(join(path, 'private'), '', { flag: 'wx' });
            while (!existsSync(${JSON.stringify(release)})) await delay(10);
        });
    `;
    function grant(generation: number, workers: number) {
        const draft = path + '.draft';
        writeFileSync(draft, JSON.stringify({ generation, workers }), { flag: 'wx', mode: 0o600 });
        renameSync(draft, path);
    }
    async function reached(expected: { generation: number; workers: number; running: number; remaining: number }) {
        const deadline = Date.now() + 6000;
        while (Date.now() < deadline) {
            if (existsSync(progress)) {
                // Grant generation and state are published as one atomic record.
                const current = JSON.parse(readFileSync(progress, 'utf8'));
                if (current.generation === expected.generation) {
                    assert.deepEqual(current, expected);
                    return;
                }
            }
            await delay(20);
        }
        assert.fail('Source tests did not publish worker state');
    }
    for (const directory of ['packages/core/dist', 'packages/platform/dist', 'packages/cli/dist', 'packages/tui/dist']) {
        mkdirSync(join(root, directory), { recursive: true });
    }
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    for (const file of files) writeFileSync(join(root, file), fixture);
    const installed = join(root, 'dist/typescript/tools/migration/ts-04/test/installed.test.js');
    mkdirSync(dirname(installed), { recursive: true });
    writeFileSync(installed, 'throw new Error("Separately supervised installed tests must not run here");');
    const parentNpm = process.platform === 'win32'
        ? Object.fromEntries(['CACHE', 'PREFIX', 'USERCONFIG', 'GLOBALCONFIG'].map(key => ['NPM_CONFIG_' + key, join(root, key)]))
        : {};
    const run = new Promise<string>((resolve, reject) => {
        execFile(process.execPath, [runner], {
            cwd: root, timeout: 25_000,
            env: { ...process.env, ...parentNpm, NODE_TEST_CONTEXT: undefined, STATUSLINE_TEST_WORKERS: '1',
                STATUSLINE_PRODUCT_GRANT: path, TS05_SOURCE_GROUP_REPORT: reportPath },
        }, (error, stdout) => { if (error) reject(error); else resolve(stdout); });
    });
    void run.catch(() => {});
    try {
        const initial = { generation: 0, workers: 1, running: 1, remaining: 2 };
        await reached(initial);
        const closeProgress = process.platform === 'win32' ? holdWindowsRead(progress) : undefined;
        const draftExists = () => readdirSync(root).some(name => /^workers-state\.json\.\d+\.tmp$/u.test(name));
        try {
            grant(1, 2);
            if (closeProgress) {
                const deadline = Date.now() + 6000;
                while (!draftExists() && Date.now() < deadline) await delay(20);
                assert(draftExists(), 'Worker did not stage a replacement while the old snapshot was open');
                assert.deepEqual(JSON.parse(readFileSync(progress, 'utf8')), initial);
            }
        } finally {
            closeProgress?.();
        }
        await reached({ generation: 1, workers: 2, running: 2, remaining: 1 });
        grant(2, 1);
        await reached({ generation: 2, workers: 1, running: 2, remaining: 1 });
        writeFileSync(release, '');
        const stdout = await run;
        assert.match(stdout, /^ℹ tests 3$/mu);
        assert.match(stdout, /^ℹ pass 3$/mu);
        const [report] = JSON.parse(readFileSync(reportPath, 'utf8'));
        assert.equal(report.max_running, 2);
        assert.equal(report.maximum_grant_seen, 2);
        assert.deepEqual(report.test_files, files);
        assert.deepEqual(Object.keys(report.file_durations_ms), files);
        assert.deepEqual(JSON.parse(readFileSync(progress, 'utf8')), { generation: 2, workers: 1, running: 0, remaining: 0 });
        assert(!draftExists(), 'Worker retained a progress draft');
    } finally {
        writeFileSync(release, '');
        await run.catch(() => {});
        removeTree(root);
        assert(!existsSync(root));
    }
});
