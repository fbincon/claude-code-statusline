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
