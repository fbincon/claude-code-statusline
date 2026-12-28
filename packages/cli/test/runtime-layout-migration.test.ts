import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as fs from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { FILE_RULES, PRODUCT_ROOT, layoutRelative, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { WORKER_START_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { sessionTokenCounts } from '@fbincon/statusline-core/runtime/usage';
import { atomicWrite, fileIdentity, lock, privateDirectory } from '@fbincon/statusline-platform/files';
import { inspectOwnedFile } from '@fbincon/statusline-platform/file-access';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot, migrationBackup } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { contentStamp } from '../src/config/layout.js';
import { runtimeContext, type RuntimeContext } from '../src/runtime/context.js';
import { runtimeLockPath, runtimePath, runtimeSessionLock } from '../src/runtime/artifact.js';
import { TaskService } from '../src/runtime/tasks/service.js';
import { LiveStore } from '../src/runtime/live/store.js';
import { UsageCollector } from '../src/runtime/usage.js';
import { GitCollector } from '../src/runtime/git.js';
import { assertRuntimeReplaysDrained, runtimeMigrationEntry, runtimeMigrationName, withRuntimeMigrationLocks } from '../src/runtime/migration.js';
import { REPLAY_FILE, REPLAY_QUEUE_FILE } from '../src/runtime/usage-replay.js';
import { allFiles, observation, writeLines } from './runtime-support.js';

function fixture(t: TestContext) {
    const temporary = fs.mkdtempSync(join(tmpdir(), 'statusline-runtime-migration-'));
    t.after(() => removeTree(temporary));
    // Windows runners can supply a short spelling of the temporary directory.
    // Git resolves the selected configuration root before building cache paths.
    const parent = fs.realpathSync.native(temporary);
    const root = join(parent, '配置 & workspace');
    privateDirectory(root);
    return { parent, root: fs.realpathSync.native(root) };
}

function identityAndMode(path: string) {
    const stat = fs.lstatSync(path, { bigint: true });
    const { dev, ino } = fileIdentity(path, stat);
    return { dev, ino, mode: stat.mode };
}

function runtimeFixture(context: RuntimeContext) {
    const tasks = new TaskService(context), live = new LiveStore(context);
    let sequence = 0;
    return {
        context, task: tasks.store, live,
        write(prompt: string) {
            tasks.handle({ session_id: 'session', prompt_id: prompt, hook_event_name: 'UserPromptSubmit' });
            live.observe([observation('heartbeat', sequence++, 1000, { session: 'session' })]);
        },
    };
}

function selectCurrent(root: string, files: readonly string[]) {
    const layout = claimLayoutRoot(root, 'current'), id = 'migrate-' + randomUUID();
    const baseline = files.map(file => {
        const name = relative(root, file).replaceAll('\\', '/');
        const bytes = fs.readFileSync(file);
        const mode = inspectOwnedFile(file, FILE_RULES.usage.maxBytes)!.mode;
        atomicWrite(join(root, layoutRelative('current', name)), bytes);
        return [name, contentStamp(sha256(bytes), mode)];
    });
    const inactive = Buffer.from(JSON.stringify(Object.fromEntries(baseline)));
    atomicWrite(join(migrationBackup(root, id), 'inactive.json'), inactive);
    atomicWrite(join(root, FILE_RULES.layout.path), JSON.stringify({
        ...layout, legacy_locks: true, baseline: { id, sha256: sha256(inactive) },
    }));
}

test('[runtime-layout-paths] default runtime writes and locks use the new product tree while explicit overrides preserve their names', t => {
    const { parent, root } = fixture(t);
    claimLayoutRoot(root, 'current');
    const runtime = runtimeFixture(runtimeContext(root, {}));
    runtime.write('fresh');
    const current = runtime.context, collector = new UsageCollector(current), cache = new GitCollector(current);
    assert.equal(runtime.task.directory(), join(root, PRODUCT_ROOT, 'state/sessions/turns'));
    assert.equal(runtime.live.directory(), join(root, PRODUCT_ROOT, 'state/live-observations'));
    assert.equal(collector.path(), join(root, PRODUCT_ROOT, 'state/usage/ledger.json'));
    assert.equal(cache.directory(), join(root, PRODUCT_ROOT, 'cache/git'));
    assert.equal(runtime.task.state('session')?.prompt_id, 'fresh');
    assert.equal(runtime.live.load('session')?.session_id, 'session');
    assert.deepEqual(fs.readdirSync(root), [PRODUCT_ROOT]);
    const taskLock = runtimeSessionLock(current, 'turns', basename(runtime.task.path('session')));
    assert(taskLock.startsWith(join(root, roleRelative('runtime-locks', 'current'), 'turns')));
    assert(fs.existsSync(taskLock));

    const override = join(parent, 'separate storage');
    const custom = runtimeFixture(runtimeContext(root, { CLAUDE_STATUSLINE_RUNTIME_DIR: override }));
    custom.write('override');
    assert.equal(custom.task.directory(), join(override, 'turns'));
    assert.equal(new UsageCollector(custom.context).path(), join(override, 'statusline_usage_v2/state.json'));
    assert.equal(custom.task.state('session')?.prompt_id, 'override');
    assert.equal(runtime.task.state('session')?.prompt_id, 'fresh');
    assert.equal(runtimePath(runtimeContext(root, { CLAUDE_STATUSLINE_RUNTIME_DIR: root }), 'live'), join(root, 'live'));
});

test('[runtime-migration-locks] migration drains existing writers and a resumed old worker cannot publish to superseded paths', t => {
    const { root } = fixture(t);
    const legacy = runtimeFixture(runtimeContext(root, {}));
    legacy.write('before');
    const oldPath = legacy.task.path('session'), oldLock = runtimeSessionLock(legacy.context, 'turns', basename(oldPath));
    const before = allFiles(root), oldBytes = fs.readFileSync(oldPath);
    const oldState = identityAndMode(oldPath), lockIdentity = identityAndMode(oldLock);
    const release = lock(oldLock);
    try {
        assert.throws(() => withRuntimeMigrationLocks(root, () => assert.fail('A writer still owns the old lock')),
            /Cannot reserve runtime storage/u);
    } finally { release(); }
    // Windows applies the byte-range lock to reads of the lock file as well.
    assert.deepEqual(allFiles(root), before);
    assert.deepEqual(identityAndMode(oldPath), oldState);
    assert.deepEqual(identityAndMode(oldLock), lockIdentity);

    withRuntimeMigrationLocks(root, () => selectCurrent(root, [oldPath, legacy.live.path('session')]));
    const selected = runtimeFixture(runtimeContext(root, {}));
    assert.equal(runtimeSessionLock(selected.context, 'turns', basename(oldPath)), oldLock);
    assert.equal(selected.task.state('session')?.prompt_id, 'before');
    assert.equal(selected.live.load('session')?.session_id, 'session');
    assert.throws(() => legacy.write('stale'), (error: unknown) =>
        error instanceof ConfigError && error.key === 'migration.changed' && error.code === 'configuration_conflict');
    assert.deepEqual(fs.readFileSync(oldPath), oldBytes);
    assert.deepEqual(identityAndMode(oldPath), oldState);
    selected.write('after');
    assert.deepEqual(identityAndMode(oldLock), lockIdentity);
    assert.equal(selected.task.state('session')?.prompt_id, 'after');
    fs.appendFileSync(oldPath, '\n');
    const latest = fs.readFileSync(selected.task.path('session'));
    assert.throws(() => selected.write('diverged'), (error: unknown) =>
        error instanceof ConfigError && error.key === 'migration.conflict' && error.params.path === oldPath);
    assert.deepEqual(fs.readFileSync(selected.task.path('session')), latest);
    assert.equal(selected.task.state('session')?.prompt_id, 'after');
});

test('[runtime-migration-usage-conflict] a diverged inactive page blocks accounting without changing the active ledger or page', t => {
    const { root, parent } = fixture(t);
    const legacy = runtimeContext(root, {}), source = new UsageCollector(legacy), transcript = join(parent, '回放 & sample.jsonl');
    const row = (input_tokens: number) => ({ type: 'assistant', message: { id: 'retained', usage: { input_tokens } } });
    writeLines(transcript, [row(1)]);
    const payload = { session_id: 's', transcript_path: transcript };
    assert.equal(sessionTokenCounts(source.collect(payload)![4])?.input_tokens, 1n);
    const bucket = sha256('s'), directory = runtimePath(legacy, 'usage', bucket);
    const pages = fs.readdirSync(directory).map(name => join(directory, name));
    const diverged = pages.find(path => basename(path).startsWith('b-'));
    assert(diverged);
    selectCurrent(root, [source.path(), ...pages]);
    const context = runtimeContext(root, {}), active = new UsageCollector(context), ledger = fs.readFileSync(active.path());
    const current = runtimePath(context, 'usage', bucket), snapshots = allFiles(current), oldMode = fs.statSync(diverged).mode;
    assert.equal(runtimeLockPath(context, 'usage', 'state.json.lock'), source.path() + '.lock');
    assert.equal(sessionTokenCounts(active.collect(payload)![4])?.input_tokens, 1n);
    assert.deepEqual(allFiles(current), snapshots);
    fs.appendFileSync(diverged, '\n');
    const divergentBytes = fs.readFileSync(diverged);
    writeLines(transcript, [row(2)], true);
    assert.throws(() => active.collect(payload), (error: unknown) =>
        error instanceof ConfigError && error.key === 'migration.conflict' && error.params.path === diverged);
    assert.deepEqual(fs.readFileSync(active.path()), ledger);
    assert.deepEqual(allFiles(current), snapshots);
    assert.deepEqual(fs.readFileSync(diverged), divergentBytes);
    assert.equal(fs.statSync(diverged).mode, oldMode);
});

test('[runtime-migration-replay] replay reservations and queues can be reviewed without altering either layout', t => {
    const { root, parent } = fixture(t);
    const context = runtimeContext(root, {}), at = Date.now();
    const pending = runtimePath(context, 'usage', REPLAY_FILE), queue = runtimePath(context, 'usage', REPLAY_QUEUE_FILE);
    atomicWrite(pending, JSON.stringify({ version: 1, session: 's', path: join(parent, 'session.jsonl'), at, accounting: true }));
    atomicWrite(queue, JSON.stringify({ version: 1, requests: [{ session: sha256('s'), key: sha256('request'), at, accounting: true }] }));
    const snapshot = allFiles(root);
    assert.throws(() => assertRuntimeReplaysDrained(root, [], at), /pending transcript replay/u);
    assert.throws(() => assertRuntimeReplaysDrained(root, [], at + WORKER_START_MS), /queued transcript replays/u);
    assert.doesNotThrow(() => assertRuntimeReplaysDrained(root, [], at + 60_000));
    assert.deepEqual(allFiles(root), snapshot);
    assert.equal(fs.existsSync(join(root, PRODUCT_ROOT)), false);
    assert.equal(runtimeMigrationEntry('usage', 'state.json.lock', 'file', 'legacy'), 'lock');
    assert.equal(runtimeMigrationEntry('usage', REPLAY_FILE, 'file', 'legacy'), 'derived');
    assert.equal(runtimeMigrationEntry('usage', sha256('s') + '/b-' + sha256('page') + '.json', 'file', 'legacy'), 'data');
    assert.equal(runtimeMigrationEntry('usage', sha256('s') + '/notes.json', 'file', 'legacy'), 'unknown');
    assert.equal(runtimeMigrationEntry('git-cache', 'display-' + sha256('worktree') + '.json', 'file', 'legacy'), 'derived');
    assert.equal(runtimeMigrationName('usage', 'state.json', 'current'), 'ledger.json');
    assert.equal(runtimeMigrationName('usage', 'ledger.json', 'legacy'), 'state.json');
});
