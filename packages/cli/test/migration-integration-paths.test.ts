import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FILE_RULES, PRODUCT_ROOT, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import type { SourceJob } from '@fbincon/statusline-core/contracts/ui';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { mirrorState, newRecord } from '@fbincon/statusline-core/runtime/tasks/model';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { assertBridgeQuiescent, prepare, readResult, requestGuard, writeResult } from '@fbincon/statusline-platform/terminal/bridge';
import { ConfigurationService } from '../src/config/service.js';
import { addSession, readEvidence, saveEvidence } from '../src/integration/agent-row-evidence.js';
import { AGENT_ROW_EVIDENCE_FILE } from '../src/integration/agent-row-paths.js';
import { EditorObservations } from '../src/integration/editor-observations.js';
import { runtimeSessionPath } from '../src/runtime/artifact.js';
import { runtimeContext } from '../src/runtime/context.js';
import { writeAutomatic } from '../src/sources/automatic-state.js';
import { claimSourceJob } from '../src/sources/job-claim.js';
import { SourceJobDirectory } from '../src/sources/job-directory.js';
import { sourceLockPath } from '../src/sources/locks.js';
import { assertSourcesQuiescent, sourceMigrationDisposition } from '../src/sources/migration.js';
import { SourceService } from '../src/sources/service.js';
import { TERMINAL_JOBS_INDEX } from '../src/sources/storage.js';

const launch = { executable: process.execPath, args: [] };

function fixture(t: TestContext): string {
    const parent = realpathSync(process.env.STATUSLINE_TEST_STORAGE_ROOT ?? tmpdir());
    const root = mkdtempSync(join(parent, 'layout 交接 $ '));
    t.after(() => {
        removeTree(root);
        assert.equal(existsSync(root), false);
    });
    return root;
}

function put(path: string, bytes: string | Buffer) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, bytes, { mode: 0o600 });
}

function fileState(path: string) {
    return { bytes: readFileSync(path), mode: statSync(path).mode };
}

test('[migration-source-claim] active and unverifiable source jobs prevent migration preflight', t => {
    const root = fixture(t), now = Date.now();
    assertSourcesQuiescent(root, now);
    assert.deepEqual(readdirSync(root), []);
    const jobs = join(root, roleRelative('source-jobs', 'legacy'));
    const id = 'reviewed-job', path = join(jobs, id + '.json'), claim = path + '.claim';
    const record = { version: 4, id, state: 'running', deadline_at: new Date(now + 1000).toISOString() };
    put(path, JSON.stringify(record));
    const reserved = fileState(path);
    assert.throws(() => assertSourcesQuiescent(root, now), /source job is still pending/iu);
    assert.deepEqual(fileState(path), reserved);

    const later = now + 4000;
    const release = claimSourceJob(root, path, id);
    assert(release);
    const owner = join(claim, 'owner.json'), ownerBefore = fileState(owner);
    assert.throws(() => assertSourcesQuiescent(root, later), /no confirmed exit/iu);
    assert.deepEqual(fileState(owner), ownerBefore);
    release();
    assert.equal(existsSync(claim), false);
    assertSourcesQuiescent(root, later);

    mkdirSync(claim, { mode: 0o700 });
    assert.throws(() => assertSourcesQuiescent(root, later), /no confirmed exit/iu);
    assert.deepEqual(readdirSync(claim), []);
    put(owner, JSON.stringify({ schema_version: 1, id, pid: process.pid, token: 'different-process-identity' }));
    const stopped = fileState(owner);
    assertSourcesQuiescent(root, later);
    assert.deepEqual(fileState(owner), stopped);
    assert.deepEqual(fileState(path), reserved);
    assert.equal(sourceMigrationDisposition('jobs/' + id + '.json'), 'copy');
    assert.equal(sourceMigrationDisposition('jobs/' + id + '.json.claim/owner.json'), 'retain');
    assert.equal(sourceMigrationDisposition('observations.lock'), 'retain');
    assert.equal(sourceMigrationDisposition('terminal-jobs.json'), 'retain');
    assert.equal(sourceMigrationDisposition('user-notes.txt'), null);

    writeAutomatic(root, { version: 1, schedules: [], leases: [{ id: 'a'.repeat(64), session: 's', epoch: 'e',
        seq: 1, expires: later + 2000, closed: false, keys: [] }] });
    const automatic = join(root, roleRelative('source-state', 'legacy'), 'automatic.json');
    const before = fileState(automatic);
    assert.throws(() => assertSourcesQuiescent(root, later), /Claude session is still refreshing/iu);
    assert.deepEqual(fileState(automatic), before);
    assertSourcesQuiescent(root, later + 3000);
});

test('[migration-editor-lease] migration checks both editor bridge roots and preserves unconfirmed handoff files', t => {
    const root = fixture(t), now = Date.now();
    assertBridgeQuiescent(root);
    assert.deepEqual(readdirSync(root), []);
    const old = prepare(root, launch, root, now), current = prepare(root, launch, root, now, 'current');
    const [oldBefore, currentBefore] = [fileState(old.path), fileState(current.path)];
    assert.throws(() => assertBridgeQuiescent(root), /Editor invocation has no confirmed exit/u);
    assert.deepEqual(fileState(old.path), oldBefore);
    assert.deepEqual(fileState(current.path), currentBefore);
    const stoppedParent = (invocation: typeof old) => put(invocation.path,
        JSON.stringify({ ...invocation.request, parent_token: 'released-parent-identity' }));
    stoppedParent(old);
    assert.throws(() => assertBridgeQuiescent(root), /Editor invocation has no confirmed exit/u);
    const guard = requestGuard(root, current.path, current.request.nonce, launch, now);
    guard();
    const result = { outcome: 'updated', exit_code: 0, message: 'Saved' } as const;
    writeResult(current.result, root, result);
    assert.deepEqual(readResult(current.result, root), { schema_version: 1, ...result });
    stoppedParent(current);
    const started = join(current.directory, 'started.json');
    assert.throws(() => assertBridgeQuiescent(root), /Editor invocation has no confirmed exit/u);
    put(started, JSON.stringify({ schema_version: 1, nonce: current.request.nonce, pid: process.pid, token: 'released-editor-identity' }));
    const states = [old.path, current.path, started, current.result].map(fileState);
    assertBridgeQuiescent(root);
    assert.deepEqual([old.path, current.path, started, current.result].map(fileState), states);
});

test('source writes and authorization use the selected layout and preserve conflicts', t => {
    const root = fixture(t);
    const local = join(root, 'fixture value.json');
    put(local, JSON.stringify({ value: 0, observed_at: new Date().toISOString() }));
    claimLayoutRoot(root, 'current');
    const service = new SourceService(new ConfigurationService({ configDir: root, launch, hostVersion: () => null }),
        Date.now, () => assert.fail('A conflicting source must not dispatch a worker'));
    const scope = { project: null, session: null, agent: null }, id = 'local';
    const mutate = (action: string, data: object = {}) =>
        service.mutate({ action, id, expected_revision: service.read().revision, ...data });
    mutate('add', { source: { kind: 'json', name: 'Local', scope, ttl_seconds: 300, settings: { path: local } } });
    const reviewed = service.review(id).review_revision;
    mutate('enable', { review_revision: reviewed });
    const { binding } = mutate('bind'), context = { ...scope, branch: null, head: null };
    assert.equal(service.view(binding, context).value, 0);
    assert.equal(service.source(id).revision, reviewed);
    assert.deepEqual(readdirSync(root).sort(), [PRODUCT_ROOT, 'fixture value.json'].sort());
    assert.equal(readdirSync(join(root, roleRelative('source-observations', 'current'))).length, 1);
    assert(existsSync(sourceLockPath(root, 'observations')));
    const current = join(root, roleRelative('sources', 'current')), legacy = join(root, FILE_RULES.sources.path);
    const before = fileState(current);
    const rollback = JSON.parse(before.bytes.toString());
    rollback.sources[0].enabled = false;
    put(legacy, JSON.stringify(rollback));
    const conflict = fileState(legacy);
    assert.equal(service.source(id).enabled, true);
    assert.throws(() => service.start(id, context, 'reader'), { code: 'configuration_conflict' });
    assert.throws(() => mutate('disable'), { code: 'configuration_conflict' });
    assert.equal(existsSync(join(root, roleRelative('source-jobs', 'current'))), false);
    assert.deepEqual(fileState(current), before);
    assert.deepEqual(fileState(legacy), conflict);
});

test('the current source store rebuilds its terminal index while retaining the old index', t => {
    const root = fixture(t);
    claimLayoutRoot(root, 'current');
    const index = (layout: 'legacy' | 'current') => join(root, roleRelative('source-state', layout), TERMINAL_JOBS_INDEX);
    put(index('legacy'), 'retained index from the former path\n');
    const original = fileState(index('legacy'));
    const now = Date.now(), iso = new Date(now).toISOString();
    const job: SourceJob = { version: 4, id: 'completed-job', state: 'completed', reason: 'valid', trigger: 'manual',
        source_id: 'local', source_revision: 'reviewed', owner: 'reader', consumers: [], identity: 'a'.repeat(64),
        context: { project: null, session: null, agent: null, branch: null, head: null }, started_at: iso, deadline_at: iso, result: null };
    put(join(root, roleRelative('source-jobs', 'current'), job.id + '.json'), JSON.stringify(job));
    const configuration = new ConfigurationService({ configDir: root, launch, hostVersion: () => null });
    configuration.io.lock(root, () => {
        const history = new SourceJobDirectory(root, id => {
            assert.equal(id, job.id);
            return job;
        }, () => now, undefined, write => write());
        assert.equal(history.latest(job.identity, null)?.state, 'completed');
    });
    assert.equal(JSON.parse(readFileSync(index('current'), 'utf8')).rows[0].id, job.id);
    assert.deepEqual(fileState(index('legacy')), original);
});

test('an inactive source job blocks external dispatch even when it has a different job ID', t => {
    const root = fixture(t), now = Date.now();
    claimLayoutRoot(root, 'current');
    let dispatches = 0;
    const configuration = new ConfigurationService({ configDir: root, launch, hostVersion: () => null });
    const service = new SourceService(configuration, () => now, () => { dispatches++; });
    const scope = { project: null, session: null, agent: null }, id = 'command-source';
    const context = { ...scope, branch: null, head: null };
    service.mutate({ action: 'add', id, expected_revision: service.read().revision,
        source: { name: 'Command', kind: 'command', scope, ttl_seconds: 300, settings: {
            executable: process.execPath, cwd: root, args: [], input: {}, output: 'text', timeout_ms: 5000,
        } } });
    const sourceRevision = service.review(id).review_revision;
    service.mutate({ action: 'enable', id, expected_revision: service.read().revision, review_revision: sourceRevision });
    const old = { version: 4, id: 'legacy-job', state: 'running', deadline_at: new Date(now + 8000).toISOString() };
    const path = join(root, roleRelative('source-jobs', 'legacy'), old.id + '.json');
    put(path, JSON.stringify(old));
    const before = fileState(path);
    assert.throws(() => service.start(id, context, 'reader'), { code: 'busy' });
    assert.equal(dispatches, 0);
    assert.deepEqual(service.jobs(), []);
    assert.deepEqual(fileState(path), before);

    put(path, JSON.stringify({ ...old, state: 'completed' }));
    const created = service.start(id, context, 'reader');
    assert.equal(created.state, 'running');
    assert.notEqual(created.id, old.id);
    assert.equal(dispatches, 1);
});

test('Agent Rows keep the selected session evidence when an old writer changes its copy', t => {
    const root = fixture(t);
    claimLayoutRoot(root, 'current');
    const installationId = randomUUID(), identity = { session_id: 's', host_version: '2.1.332',
        backend_version: '3.18.0', installation_id: installationId, cwd: root };
    const evidence = readEvidence(root, installationId), now = Date.now();
    addSession(evidence, identity, now);
    saveEvidence(root, evidence);
    const current = join(root, roleRelative('agent-evidence', 'current')), legacy = join(root, AGENT_ROW_EVIDENCE_FILE);
    assert.equal(existsSync(legacy), false);
    put(legacy, JSON.stringify({ ...evidence, sessions: [] }));
    const before = [fileState(current), fileState(legacy)];
    assert.deepEqual(readEvidence(root, installationId), evidence);
    assert.throws(() => saveEvidence(root, evidence), { code: 'configuration_conflict' });
    assert.deepEqual([fileState(current), fileState(legacy)], before);
});

test('the editor observer reads task state under both the new layout and an explicitly selected runtime directory', async t => {
    for (const overridden of [false, true]) {
        const configDir = fixture(t);
        claimLayoutRoot(configDir, 'current');
        const label = overridden ? 'explicit runtime directory' : 'current product layout';
        const selected = runtimeContext(configDir, overridden
            ? { CLAUDE_STATUSLINE_RUNTIME_DIR: join(configDir, 'external state') } : {});
        // The stored update and requested capture share a fixture clock.
        // Native wall time and Date.now() need not agree at the same millisecond.
        let now = 4_000;
        const runtime = { ...selected, nowMs: () => now,
            sample: () => ({ wall_ns: BigInt(now) * 1_000_000n, boot_ns: null, boot_id: null }) };
        const observer = new EditorObservations({ configDir, launch, hostVersion: () => null }, runtime);
        try {
            const turn = newRecord('saved-turn', { wall_ns: 1_000_000_000n, boot_ns: null, boot_id: null });
            Object.assign(turn, { status: 'completed', ended_wall_ns: 5_000_000_000n, updated_wall_ns: 5_000_000_000n,
                duration_ns: 4_000_000_000n });
            const record = mirrorState('editor-session', { schema: 4, session_id: 'editor-session',
                current_prompt_id: turn.prompt_id, turns: [turn], updated_wall_ns: 5_000_000_000n });
            const path = runtimeSessionPath(runtime, 'turns', 'editor-session');
            put(path, pythonJson(record));
            const before = fileState(path);
            const payload = { session_id: 'editor-session', prompt_id: turn.prompt_id };
            const early = await observer.read('task_details', payload);
            assert.equal(early.evidence[0]?.status, 'newer_than_input', label);
            assert.equal(early.elapsed_seconds, null, label);
            now = 6_000;
            const result = await observer.read('task_details', payload);
            assert.equal(result.captured_at, new Date(now).toISOString(), label);
            assert.equal(result.prompt_id, turn.prompt_id, label);
            assert.equal(result.evidence[0]?.status, 'observed', label);
            assert.equal(result.status, 'completed', label);
            assert.equal(result.elapsed_seconds, 4, label);
            assert.deepEqual(fileState(path), before, label);
        } finally { await observer.close(); }
    }
});
