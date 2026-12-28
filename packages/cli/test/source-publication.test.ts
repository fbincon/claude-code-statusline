import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { definition, emptyObservation, parseObservation, sourceView } from '@fbincon/statusline-core/extensions/model';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { atomicWrite } from '@fbincon/statusline-platform/files';
import { revision } from '@fbincon/statusline-platform/hash';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { ConfigurationService } from '../src/config/service.js';
import { SourceService } from '../src/sources/service.js';
import { SourceObservations } from '../src/sources/observations.js';
import { agentConfig } from './render-support.js';

test('an explicit unsupported command result withdraws its previous amount, including on a later failure', t => {
    const root = mkdtempSync(join(tmpdir(), 'source withdrawal '));
    t.after(() => removeTree(root));
    const scope = { project: null, session: null, agent: null };
    const source = definition({
        id: 'cost', name: 'Cost', kind: 'command', scope, ttl_seconds: 120, enabled: true, revision: 'first',
        settings: { executable: process.execPath, args: [], cwd: root, input: { session: 'session', project: 'project' } },
    });
    const cache = new SourceObservations(root);
    const context = { project: root, session: 's', branch: null, head: null, agent: null };
    const other = { ...context, project: join(root, 'other') };
    const output = (state: string, value: number | null, target = context) =>
        parseObservation({ version: 1, source_id: source.id, scope, observed_at: new Date().toISOString(),
            state, value, unit: 'USD' }, source, target, true);
    const first = output('valid', 7);
    cache.publish(source, context, first);
    cache.publish(source, other, output('valid', 12, other));
    const timeout = emptyObservation(source, context, 'timeout');
    cache.publish(source, context, timeout);
    assert.equal(cache.viewSource(source, context).value, 7);
    const withdrawn = output('unsupported', null);
    // Older writers could leave an earlier success in the same snapshot.
    assert.equal(sourceView(source, context, withdrawn, first, Date.now()).value, null);
    assert.equal(cache.publish(source, context, withdrawn).good, null);
    assert.equal(cache.viewSource(source, context).state, 'unsupported');
    assert.equal(cache.viewSource(source, context).value, null);
    cache.publish(source, context, timeout);
    assert.equal(cache.viewSource(source, context).value, null);
    assert.equal(cache.viewSource(source, other).value, 12);
    cache.publish(source, context, output('valid', 0));
    assert.equal(cache.viewSource(source, context).value, 0);
});

// Pause at the same point in both versions, after the real bounded reader has
// sampled the source and closed its descriptor.
const preload = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const { openSync, closeSync, writeFileSync, existsSync } = fs;
const { SOURCE_TEST_INPUT, SOURCE_TEST_HELD, SOURCE_TEST_RELEASE } = process.env;
const signal = new Int32Array(new SharedArrayBuffer(4));
let sourceFd;
let paused = false;
fs.openSync = (path, ...args) => {
    const fd = openSync(path, ...args);
    if (!paused && path === SOURCE_TEST_INPUT) sourceFd = fd;
    return fd;
};
fs.closeSync = fd => {
    closeSync(fd);
    if (paused || fd !== sourceFd) return;
    paused = true;
    writeFileSync(SOURCE_TEST_HELD, '');
    const end = Date.now() + 15000;
    while (!existsSync(SOURCE_TEST_RELEASE)) {
        if (Date.now() > end) throw new Error('Test did not release the source reader');
        Atomics.wait(signal, 0, 0, 10);
    }
};
syncBuiltinESMExports();
`;

for (const scenario of ['render', 'worker', 'source failure', 'definition edit', 'legacy transition'] as const) {
    test(`a delayed JSON read preserves another process's newer good value during ${scenario}`, async t => {
        const root = mkdtempSync(join(tmpdir(), 'source publication 中文 '));
        t.after(() => removeTree(root));
        const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
        const configuration = new ConfigurationService({
            configDir: root, launch: { executable: process.execPath, args: [entry] }, hostVersion: () => null,
        });
        // Run the actual worker entry in the child below, with its read gated.
        const sources = new SourceService(configuration, Date.now, () => {});
        const path = join(root, 'value.json'), id = 'queue', scope = { project: null, session: null, agent: null };
        const context = { ...scope, branch: null, head: null };
        const change = (action: string, fields = {}) => sources.mutate({ action, id, expected_revision: sources.read().revision, ...fields });
        const specification = { kind: 'json', name: 'Queue', scope, ttl_seconds: 300, settings: { path } };
        const enable = () => change('enable', { review_revision: sources.review(id).review_revision });
        change('add', { source: specification });
        enable();
        const display = agentConfig([], { enabled: true });
        const node = newInstance('external-value', []);
        node.source = change('bind').binding!;
        display.subagents.instances = [node];
        writeFileSync(join(root, CONFIG_FILENAME), JSON.stringify(display));

        const input = JSON.stringify({ cwd: root, columns: 120, session_id: 'source-test',
            tasks: [{ id: 'agent', name: 'Agent', cwd: root, status: 'running' }] });
        const env = { ...process.env, CLAUDE_CONFIG_DIR: root, CLAUDE_STATUSLINE_RUNTIME_DIR: join(root, 'runtime') };
        const renderArgs = ['render-subagents'];
        const render = () => {
            const result = spawnSync(process.execPath, [entry, ...renderArgs], { input, env, encoding: 'utf8', timeout: 10000 });
            assert.ifError(result.error);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stderr, '');
            const row = JSON.parse(result.stdout);
            assert.equal(row.id, 'agent');
            return row.content as string;
        };
        const observed_at = scenario === 'worker' ? '2026-01-01T00:00:00Z' : undefined;
        const provide = (value: number) => atomicWrite(path, JSON.stringify({ value, observed_at }));
        const cacheDir = join(root, 'statusline_runtime', 'sources', 'observations');
        provide(7);
        assert.equal(sources.view(node.source, context, false).value, 7);
        assert.equal(existsSync(cacheDir), false);
        assert.equal(existsSync(join(sources.root, 'observations.lock')), false);
        assert.match(render(), /Queue: 7/u);
        const files = readdirSync(cacheDir);
        assert.equal(files.length, 1);
        const cachePath = join(cacheDir, files[0]!);
        const cache = () => JSON.parse(readFileSync(cachePath, 'utf8'));
        // Exercise the existing v1 envelope without any publication metadata.
        const { version, current, good } = cache();
        atomicWrite(cachePath, JSON.stringify({ version, current, good }));
        const legacyPath = join(cacheDir, id + '-' + revision(context) + '.json');
        const legacy = scenario === 'legacy transition';
        const legacyBytes = legacy ? readFileSync(cachePath) : null;
        const legacyMode = legacy ? statSync(cachePath).mode : null;
        if (legacy) {
            assert.notEqual(cachePath, legacyPath);
            renameSync(cachePath, legacyPath);
        }

        provide(21);
        const job = scenario === 'worker' ? sources.start(id, context, 'source-test') : null;
        const held = join(root, 'held'), release = join(root, 'release');
        const args = job ? ['source', '_worker', job.id] : renderArgs;
        const older = spawn(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'), entry, ...args], {
            env: { ...env, SOURCE_TEST_INPUT: path, SOURCE_TEST_HELD: held, SOURCE_TEST_RELEASE: release },
            stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000,
        });
        const closed = once(older, 'close');
        let stderr = '';
        older.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
        older.stdout.resume();
        older.stdin.end(job ? '' : input);
        try {
            const end = Date.now() + 10000;
            while (!existsSync(held) && older.exitCode === null && Date.now() < end) await delay(10);
            assert(existsSync(held), stderr || 'The old reader never reached the test barrier');
            if (scenario === 'definition edit') {
                const prior = sources.review(id).review_revision;
                change('edit', { source: specification });
                enable();
                assert.notEqual(sources.review(id).review_revision, prior);
            }
            provide(42);
            assert.match(render(), /Queue: 42/u);
            assert.equal(cache().current.value, 42);
            assert.equal(cache().good.value, 42);
            if (scenario === 'source failure') atomicWrite(path, '{"value":');
        } finally {
            writeFileSync(release, '');
            const [code] = await closed;
            assert.equal(code, 0, stderr);
            assert.equal(stderr, '');
        }
        if (job) assert.equal(sources.job(job.id).state, 'completed');
        assert.equal(cache().current.value, scenario === 'source failure' ? null : 42);
        assert.equal(cache().good.value, 42);
        assert.equal(cache().good.source_revision, sources.review(id).review_revision);
        if (legacy) {
            assert.deepEqual(readFileSync(legacyPath), legacyBytes);
            assert.equal(statSync(legacyPath).mode, legacyMode);
        }

        atomicWrite(path, '{"value":');
        const before = readFileSync(cachePath), mode = statSync(cachePath).mode;
        const readOnly = sources.view(node.source, context, false);
        assert.equal(readOnly.state, 'error');
        assert.equal(readOnly.value, 42);
        assert.deepEqual(readFileSync(cachePath), before);
        assert.equal(statSync(cachePath).mode, mode);
        assert.match(render(), /\[error\].*Queue: 42/u);
        assert.equal(cache().current.state, 'error');
        assert.equal(cache().good.value, 42);
        assert.equal(cache().good.observed_at, observed_at ? '2026-01-01T00:00:00.000Z' : null);
    });
}
