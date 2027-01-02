import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { familyEnvelopeMs, SCOPED_COMMAND_MS } from '../impact-budget.js';

test('local CI supervisors follow live grants and retain a failed file with every sibling receipt', { timeout: 60_000 }, async () => {
    const fixture = fs.mkdtempSync(join(tmpdir(), 'local-scoped-files-'));
    const grantPath = join(fixture, 'workers'), progress = join(fixture, 'workers-state.json');
    const reportPath = join(fixture, 'check'), release = join(fixture, 'release');
    const files = Array.from({ length: 14 }, (_, index) => join(fixture, `file-${index}.test.cjs`));
    const evidence = join(fixture, 'seen');
    fs.mkdirSync(evidence);
    for (const [index, file] of files.entries()) fs.writeFileSync(file, `
        const assert = require('node:assert/strict'), fs = require('node:fs');
        const { homedir, tmpdir } = require('node:os'), { join } = require('node:path');
        const sleep = require('node:timers/promises').setTimeout;
        require('node:test')('fixture ${index}', async () => {
            assert.equal(process.env.STATUSLINE_CI_GRANT, undefined);
            assert.equal(process.env.STATUSLINE_PRODUCT_GRANT, undefined);
            assert.equal(process.env.TS05_PHASE_EVENTS, undefined);
            assert.equal(process.env.CLAUDE_CONFIG_DIR, join(homedir(), '.claude'));
            assert.equal(process.env.npm_config_cache, join(homedir(), '.npm'));
            if (process.platform === 'win32') {
                assert.equal(process.env.npm_config_prefix, join(homedir(), 'npm-prefix'));
                assert.equal(process.env.APPDATA, join(homedir(), 'AppData', 'Roaming'));
            }
            assert.equal(process.env.STATUSLINE_TEST_WORKERS, '1');
            for (const path of [homedir(), tmpdir()]) fs.writeFileSync(join(path, 'private'), '', { flag: 'wx' });
            fs.writeFileSync(join(${JSON.stringify(evidence)}, '${index}'), '', { flag: 'wx' });
            while (!fs.existsSync(${JSON.stringify(release)})) await sleep(10);
            if (${index} === 0) throw Error('deliberate local CI assertion failure');
        });
    `);
    function grant(generation: number, workers: number) {
        const draft = grantPath + '.new';
        fs.writeFileSync(draft, JSON.stringify({ generation, workers }), { flag: 'wx', mode: 0o600 });
        fs.renameSync(draft, grantPath);
    }
    async function reach(generation: number, workers: number, running: number, remaining: number) {
        const deadline = Date.now() + 12_000;
        while (Date.now() < deadline) {
            if (fs.existsSync(progress)) {
                const state = JSON.parse(fs.readFileSync(progress, 'utf8'));
                if (state.generation === generation) {
                    assert.deepEqual(state, { generation, workers, running, remaining });
                    return;
                }
            }
            await delay(25);
        }
        assert.fail('Local CI worker state did not update');
    }
    const executor = new URL('../impact-local-files.js', import.meta.url).href;
    const args = ['--trace-warnings', '--input-type=module', '-e', `
        import { runLocalScopedTestFiles } from ${JSON.stringify(executor)};
        try {
            await runLocalScopedTestFiles(${JSON.stringify(files)}, ${JSON.stringify(reportPath)},
                ${JSON.stringify(grantPath)}, process.env);
        } catch (error) {
            console.error(error.message);
            process.exitCode = 1;
        }
    `];
    const parentNpm = process.platform === 'win32'
        ? { NPM_CONFIG_CACHE: join(fixture, 'cache'), NPM_CONFIG_PREFIX: join(fixture, 'prefix') }
        : {};
    const child = new Promise<{ code: number | string; stderr: string }>((resolve, reject) => {
        execFile(process.execPath, args, {
            timeout: 48_000,
            env: { ...process.env, ...parentNpm, NODE_TEST_CONTEXT: undefined, STATUSLINE_TEST_WORKERS: '1',
                STATUSLINE_CI_GRANT: grantPath, STATUSLINE_PRODUCT_GRANT: grantPath },
        }, (error, _stdout, stderr) => {
            if (error && (error.killed || error.code === undefined)) reject(error);
            else resolve({ code: error?.code ?? 0, stderr });
        });
    });
    void child.catch(() => {});
    try {
        await reach(0, 1, 1, 13);
        grant(1, 12);
        await reach(1, 12, 12, 2);
        grant(2, 1);
        await reach(2, 1, 12, 2);
        fs.writeFileSync(release, '');
        const result = await child;
        assert.equal(result.code, 1);
        assert.match(result.stderr, /Local scoped test failed: .*file-0\.test\.cjs/u);
        assert.doesNotMatch(result.stderr, /MaxListenersExceededWarning/u);
        assert.equal(fs.readdirSync(evidence).length, files.length);
        assert.deepEqual(JSON.parse(fs.readFileSync(progress, 'utf8')), { generation: 2, workers: 1, running: 0, remaining: 0 });
        const report = JSON.parse(fs.readFileSync(reportPath + '.phases.json', 'utf8'));
        assert.equal(report.status, 'fail');
        assert.equal(report.budget_ms, familyEnvelopeMs(files.length));
        assert.equal(report.max_running, 12);
        assert.equal(report.maximum_grant_seen, 12);
        assert.deepEqual(report.file_reports.map((row: { name: string }) => row.name), files);
        for (const [index, row] of report.file_reports.entries()) {
            const proof = JSON.parse(fs.readFileSync(join(reportPath + '.files', row.report), 'utf8'));
            assert.equal(proof.status, index === 0 ? 'fail' : 'pass');
            assert.equal(proof.fixture_removed, true);
            assert.deepEqual(proof.phases, [{ name: files[index], budgetMs: SCOPED_COMMAND_MS }]);
            assert.deepEqual(proof.events.map((event: { event: string }) => event.event),
                ['start', index === 0 ? 'fail' : 'end']);
        }
    } finally {
        fs.writeFileSync(release, '');
        await child.catch(() => {});
        removeTree(fixture);
        assert(!fs.existsSync(fixture));
    }
});

test('versioned local CI files bind actual cases and retain the empty file failure', { timeout: 30_000 }, async t => {
    const fixture = fs.mkdtempSync(join(tmpdir(), 'impact-cases-'));
    t.after(() => { removeTree(fixture); assert(!fs.existsSync(fixture)); });
    const files = ['normal.test.cjs', 'empty.test.cjs', 'skipped-suite.test.cjs'];
    fs.writeFileSync(join(fixture, files[0]!), `
        const test = require('node:test');
        test('runs one actual check', () => require('node:assert/strict').equal(2 + 2, 4));
        test('has a platform condition', { skip: 'fixture skip reason' }, () => {});
    `);
    fs.writeFileSync(join(fixture, files[1]!), 'module.exports = {};');
    fs.writeFileSync(join(fixture, files[2]!), `
        const { suite, test } = require('node:test');
        suite('host restriction', { skip: 'fixture host unavailable' }, () => test('not applicable', () => {}));
    `);
    const reportPath = join(fixture, 'check.source'), grant = join(fixture, 'workers');
    fs.writeFileSync(grant, JSON.stringify({ generation: 1, workers: 2 }), { mode: 0o600 });
    const executor = new URL('../impact-local-files.js', import.meta.url).href;
    const child = await new Promise<{ code: number | string; stderr: string }>((resolve, reject) => {
        execFile(process.execPath, ['--input-type=module', '-e', `
            import { runLocalScopedTestFiles } from ${JSON.stringify(executor)};
            await runLocalScopedTestFiles(${JSON.stringify(files)}, ${JSON.stringify(reportPath)}, ${JSON.stringify(grant)},
                process.env, { phase: 'source', sourcesByOutput: new Map() });
        `], { cwd: fixture, env: { ...process.env, NODE_TEST_CONTEXT: undefined, STATUSLINE_TEST_WORKERS: '2' }, timeout: 22_000 },
        (error, _stdout, stderr) => {
            if (error && (error.killed || error.code === undefined)) reject(error);
            else resolve({ code: error?.code ?? 0, stderr });
        });
    });
    assert.equal(child.code, 1);
    assert.match(child.stderr, /Local scoped test failed: empty\.test\.cjs/u);
    const receipt = JSON.parse(fs.readFileSync(reportPath + '.phases.json', 'utf8'));
    assert.equal(receipt.status, 'fail');
    assert.equal(receipt.file_reports, undefined);
    const raw = fs.readFileSync(join(fixture, 'check.source.file-reports.ndjson'));
    const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
    assert.deepEqual(receipt.file_reports_attachment, { rows: 3, sha256: sha(raw), file: 'check.source.file-reports.ndjson' });
    const rows = raw.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const normal = rows.find(row => row.name === files[0]);
    const empty = rows.find(row => row.name === files[1]);
    assert.equal(normal.status, 'pass');
    assert.equal(empty.status, 'fail');
    const skipped = rows.find(row => row.name === files[2]);
    assert.equal(skipped.status, 'pass');
    const suiteCases = fs.readFileSync(join(reportPath + '.files', skipped.cases.file), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    assert(suiteCases.some(row => row.event === 'suite_skip' && row.reason === 'fixture host unavailable'));
    const caseBytes = fs.readFileSync(join(reportPath + '.files', normal.cases.file));
    assert.equal(normal.cases.sha256, sha(caseBytes));
    assert.deepEqual(normal.cases.counts, { tests: 2, suites: 0, pass: 1, fail: 0, cancelled: 0, skipped: 1, todo: 0 });
    const cases = caseBytes.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(cases.filter(row => row.event === 'case').map(row => [row.name, row.status]), [
        ['runs one actual check', 'pass'], ['has a platform condition', 'skip'],
    ]);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(fixture, 'workers-state.json'), 'utf8')), {
        generation: 1, workers: 2, running: 0, remaining: 0, work: { phase: 'source', active: 0, completed: 3 },
    });
});
