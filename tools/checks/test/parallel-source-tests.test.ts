import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { library, nativeApi } from '@fbincon/statusline-platform/native';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { frozenReplayFile, takeTestFile, testFileQueue } from '../test-workers.js';

function writeInventory(root: string, files: string[], excluded: string[] = []): void {
    const build = join(root, 'dist/typescript');
    mkdirSync(build, { recursive: true });
    writeFileSync(join(build, 'test-inventory.json'), JSON.stringify({
        schema: 1,
        outputs: [...new Set([...files, ...excluded].map(file => dirname(file).replaceAll('\\', '/')))].sort(),
        tests: [...files, ...excluded].map(output => ({
            source: output.replace(/\/dist\//u, '/test/').replace(/\.js$/u, '.ts'),
            output, groups: excluded.includes(output) ? ['installed'] : ['source', 'runtime'],
        })),
    }));
}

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

test('source identity reserves nested replay after moving the output directory', () => {
    const replay = { file: 'relocated/replay.test.js', source: 'tools/migration/ts-03/test/replay.test.ts' };
    const regular = Array.from({ length: 4097 }, (_, index) => ({ file: `renderer/test-${index}.test.js` }));
    const queue = testFileQueue([replay, ...regular]);
    assert.equal(queue.length, 4098);
    assert.deepEqual(queue.take(1, 1), { job: regular[0], workers: 1 });
    assert.deepEqual(queue.take(10, 0), { job: replay, workers: Math.min(5, availableParallelism()) });
    for (const job of regular.slice(1)) assert.deepEqual(queue.take(1, 0), { job, workers: 1 });
    assert.equal(queue.take(1, 0), undefined);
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
    writeInventory(root, ['packages/core/dist/a.test.js', 'packages/core/dist/b.test.js']);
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
    writeInventory(root, files, ['dist/typescript/tools/migration/ts-04/test/installed.test.js']);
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

interface SourceTestEvent {
    event: 'start' | 'case' | 'suite_skip' | 'end';
    file: string;
    name?: string;
    id?: string;
    reason?: string;
    reason_source?: 'node' | 'unspecified';
    line?: number;
    column?: number;
    status?: string;
    counts?: Record<string, number>;
    duration_ms?: number;
}

async function runSourceFixture(root: string, elastic: boolean, { args = [], events = true }: {
    args?: string[], events?: boolean,
} = {}) {
    const child = spawn(process.execPath, [resolve('tools/typescript/test.mjs'), ...args], {
        cwd: root, stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000,
        env: { ...process.env, NODE_TEST_CONTEXT: undefined, STATUSLINE_TEST_WORKERS: '2',
            STATUSLINE_PRODUCT_GRANT: elastic ? join(root, 'workers') : undefined,
            STATUSLINE_TEST_EVENTS: events ? join(root, 'case-events.ndjson') : undefined },
    });
    let tail = '', errors = '', stdoutBytes = 0;
    child.stdout.on('data', (chunk: Buffer) => {
        stdoutBytes += chunk.length;
        tail = (tail + chunk.toString('utf8')).slice(-2048);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { errors += chunk; });
    const code = await new Promise<number | null>((resolveExit, reject) => {
        child.once('error', reject);
        child.once('close', resolveExit);
    });
    return { tail, errors, stdoutBytes, code };
}

function sourceEvents(root: string): SourceTestEvent[] {
    const text = readFileSync(join(root, 'case-events.ndjson'), 'utf8');
    assert(text.endsWith('\n'));
    return text.trimEnd().split('\n').map(line => JSON.parse(line));
}

test('the source runner follows the compiled inventory and records real cases while streaming large output', {
    timeout: 30_000,
}, async () => {
    for (const elastic of [true, false]) {
        const root = mkdtempSync(join(tmpdir(), 'source-events-'));
        try {
            const file = 'packages/renderer/out/layout.test.js';
            mkdirSync(join(root, dirname(file)), { recursive: true });
            writeFileSync(join(root, 'package.json'), '{"type":"module"}');
            writeInventory(root, [file]);
            writeFileSync(join(root, file), `
                import { writeFileSync } from 'node:fs';
                import { describe, test } from 'node:test';
                if (process.env.STATUSLINE_SOURCE_FILE || process.env.STATUSLINE_SOURCE_FILE_EVENTS || process.env.STATUSLINE_TEST_EVENTS)
                    throw Error('Test evidence configuration leaked into a case');
                writeFileSync('ran-once', '', { flag: 'wx' });
                describe.skip('skipped suite', () => test('inside skipped suite', () => {}));
                describe('suite', () => {
                    test('same name', () => {});
                    test('same name', { skip: 'conditional fixture skip' }, () => {});
                    test('outer', async context => { await context.test('inner', () => {}); });
                });
                test('implicit skip', { skip: true }, () => {});
                test('large log and apparent result', () => {
                    process.stdout.write(Buffer.alloc(17 * 1024 ** 2, 'a'));
                    console.log('');
                    console.log('ℹ tests 700\\nℹ suites 0\\nℹ pass 700\\nℹ fail 0');
                });
            `);
            const result = await runSourceFixture(root, elastic);
            assert.equal(result.code, 0, result.errors + result.tail);
            assert(result.stdoutBytes > 16 * 1024 ** 2);
            const rows = sourceEvents(root);
            assert(rows.every(row => row.file === file));
            assert.equal(rows[0]?.event, 'start');
            assert.equal(rows.at(-1)?.event, 'end');
            const cases = rows.filter(row => row.event === 'case');
            assert.equal(cases.length, 6);
            assert.equal(new Set(cases.map(row => row.id)).size, cases.length);
            assert.equal(cases.filter(row => row.name === 'same name').length, 2);
            assert(cases.some(row => row.reason === 'conditional fixture skip' && row.status === 'skip' &&
                row.reason_source === 'node' && (row.line ?? 0) > 0 && (row.column ?? 0) > 0));
            assert(cases.some(row => row.name === 'implicit skip' && row.status === 'skip' && row.reason_source === 'unspecified'));
            assert(rows.some(row => row.event === 'suite_skip' && row.name === 'skipped suite' && row.reason_source === 'unspecified'));
            assert(cases.some(row => row.name === 'inner' && row.status === 'pass'));
            assert.deepEqual(rows.at(-1)?.counts, {
                tests: 6, suites: 2, pass: 4, fail: 0, cancelled: 0, skipped: 2, todo: 0,
            });
            assert((rows.at(-1)?.duration_ms ?? -1) >= 0);
            if (elastic) {
                assert.deepEqual(JSON.parse(readFileSync(join(root, 'workers-state.json'), 'utf8')), {
                    generation: 0, workers: 2, running: 0, remaining: 0, work: { phase: 'source', active: 0, completed: 1 },
                });
            }
        } finally {
            removeTree(root);
        }
    }
});

test('ordinary source and runtime commands use the inventory without a scheduler', async () => {
    const root = mkdtempSync(join(tmpdir(), 'source-events-runtime-'));
    try {
        const file = 'renderer/out/layout.test.js', core = 'packages/core/dist/layout.test.js';
        mkdirSync(join(root, dirname(file)), { recursive: true });
        mkdirSync(join(root, dirname(core)), { recursive: true });
        writeFileSync(join(root, 'package.json'), '{"type":"module"}');
        writeFileSync(join(root, file), "import test from 'node:test'; test('layout exists', () => {});");
        writeFileSync(join(root, core), "import test from 'node:test'; test('core layout exists', () => {});");
        writeInventory(root, [file, core]);
        const complete = await runSourceFixture(root, false, { events: false });
        assert.equal(complete.code, 0, complete.errors + complete.tail);
        assert.match(complete.tail, /core layout exists/u);
        assert.match(complete.tail, /\bserial\b/u);
        const path = join(root, 'dist/typescript/test-inventory.json');
        const inventory = JSON.parse(readFileSync(path, 'utf8'));
        inventory.unmapped = [{ source: 'tools/other/new.test.ts', reason: 'not-in-build' }];
        writeFileSync(path, JSON.stringify(inventory));
        const full = await runSourceFixture(root, false, { events: false });
        assert.notEqual(full.code, 0);
        assert.match(full.errors, /tools\/other\/new\.test\.ts.*not-in-build/u);
        const runtime = await runSourceFixture(root, false, { args: ['--runtime'], events: false });
        assert.equal(runtime.code, 0, runtime.errors + runtime.tail);
        assert.match(runtime.tail, /layout exists/u);
        assert.match(runtime.tail, /core layout exists/u);
        assert.match(runtime.tail, /ℹ pass 1/u);
        assert(!existsSync(join(root, 'case-events.ndjson')));
        inventory.workspaces = ['renderer'];
        inventory.unmapped.push({ source: 'renderer/test/missing.test.ts', reason: 'not-in-build' });
        writeFileSync(path, JSON.stringify(inventory));
        const incompleteRuntime = await runSourceFixture(root, false, { args: ['--runtime'], events: false });
        assert.notEqual(incompleteRuntime.code, 0);
        assert.match(incompleteRuntime.errors, /renderer\/test\/missing\.test\.ts.*not-in-build/u);
        assert(!incompleteRuntime.errors.includes('tools/other/new.test.ts'));
    } finally {
        removeTree(root);
    }
});

test('an inapplicable static group can be skipped while other groups complete', async () => {
    const root = mkdtempSync(join(tmpdir(), 'source-events-platform-'));
    try {
        const files = ['packages/core/dist/layout.test.js', 'packages/tui/dist/layout.test.js'];
        writeFileSync(join(root, 'package.json'), '{"type":"module"}');
        writeInventory(root, files);
        for (const file of files) mkdirSync(join(root, dirname(file)), { recursive: true });
        writeFileSync(join(root, files[0]!), "import test from 'node:test'; test('core layout', () => {});");
        writeFileSync(join(root, files[1]!), "import { describe, test } from 'node:test'; describe('terminal layout', { skip: 'Host transport unavailable' }, () => test('child', () => {}));");
        const result = await runSourceFixture(root, false);
        assert.equal(result.code, 0, result.errors + result.tail);
        const rows = sourceEvents(root);
        assert(rows.some(row => row.file === files[0] && row.status === 'pass'));
        assert(rows.some(row => row.file === files[1] && row.event === 'suite_skip' && row.reason === 'Host transport unavailable'));
        assert.deepEqual(rows.find(row => row.file === files[1] && row.event === 'end')?.counts,
            { tests: 0, suites: 1, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 });
    } finally {
        removeTree(root);
    }
});

test('empty files and failures cannot attest a passing source test', async () => {
    const root = mkdtempSync(join(tmpdir(), 'source-events-failed-'));
    try {
        const files = ['renderer/compiled/empty.test.js', 'renderer/compiled/failing.test.js'];
        mkdirSync(join(root, dirname(files[0]!)), { recursive: true });
        writeFileSync(join(root, 'package.json'), '{"type":"module"}');
        writeInventory(root, files);
        writeFileSync(join(root, files[0]!), 'export {};');
        writeFileSync(join(root, files[1]!), `
            import test from 'node:test';
            test('actual assertion failure', () => { throw new Error('deliberate failure'); });
        `);
        const result = await runSourceFixture(root, true);
        assert.notEqual(result.code, 0);
        const rows = sourceEvents(root);
        assert(!rows.some(row => row.file === files[0] && row.status === 'pass'));
        assert(rows.some(row => row.file === files[1] && row.status === 'fail'));
        assert.match(result.errors + result.tail, /deliberate failure/u);
        writeInventory(root, [files[0]!]);
        const ordinary = await runSourceFixture(root, false, { events: false });
        assert.notEqual(ordinary.code, 0);
        assert.match(ordinary.errors, /No test cases registered.*renderer\/compiled\/empty\.test\.js/u);
    } finally {
        removeTree(root);
    }
});
