import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import type { StorageEntry } from '@fbincon/statusline-core/contracts/storage';
import { atomicWrite, lock, privateDirectory } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot, directoryIdentity, migrationBackup } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { assertRuntimeOverrideWritable, runtimeOverrideLockRoot, sameRuntimeRoot } from '../src/config/layout.js';
import { createStorage } from '../src/config/storage.js';
import { separateRuntime } from '../src/migration/inventory.js';
import { cleanupCache, reviewCaches } from '../src/recovery/cache.js';
import { runtimeContext, type RuntimeContext } from '../src/runtime/context.js';
import { GitCollector } from '../src/runtime/git.js';
import { displayGit, refreshGit } from '../src/runtime/git-display.js';
import { gitCacheContext, gitDisplayLocation, type GitQuery } from '../src/runtime/git-display-snapshot.js';
import { renderRuntimeIO } from '../src/runtime/io.js';
import { UsageCollector } from '../src/runtime/usage.js';
import { readUsageDisplay, usageDisplayPath } from '../src/runtime/usage-display.js';
import { REPLAY_QUEUE_FILE } from '../src/runtime/usage-replay.js';
import { assistantLine, promptLine } from './lifecycle-support.js';
import { allFiles, writeLines } from './runtime-support.js';

function fixture(t: TestContext) {
    const base = fs.realpathSync.native(process.env.STATUSLINE_TEST_STORAGE_ROOT ?? tmpdir());
    const temporary = fs.mkdtempSync(join(base, 'statusline-cache-review-'));
    t.after(() => { removeTree(temporary); assert.equal(fs.existsSync(temporary), false); });
    const parent = fs.realpathSync.native(temporary), configDir = join(parent, '配置 & workspace');
    privateDirectory(configDir);
    const context = (env: NodeJS.ProcessEnv = {}) => runtimeContext(configDir, env);
    const review = (env: NodeJS.ProcessEnv = {}) => reviewCaches(configDir, env);
    const apply = (row: StorageEntry, env: NodeJS.ProcessEnv = {}) =>
        createStorage().lock(configDir, () => cleanupCache(configDir, row.id, row.revision, env));
    return { parent, configDir, context, review, apply };
}

function find(rows: StorageEntry[], path: string): StorageEntry {
    const row = rows.find(candidate => candidate.path === path);
    assert(row, 'Missing inventory row ' + path);
    return row;
}

function mode(path: string) { return fs.lstatSync(path).mode; }

function reserveGit(context: RuntimeContext, cwd = context.configDir) {
    const query: GitQuery = { cwd, status: true, diff: false, base: null, branchOnly: true };
    let id: string | undefined;
    displayGit(context, query, action => action(), (_directory, _query, reservation) => { id = reservation; });
    assert(id, 'Expected a Git refresh reservation');
    return { query, id, ...gitDisplayLocation(context, query) };
}

function seedGit(context: RuntimeContext, cwd?: string) {
    const reservation = reserveGit(context, cwd);
    assert(refreshGit(context, reservation.query, reservation.id, () => ({
        checked: context.nowMs(), status: { kind: 'branch', branch: 'topic' }, diff: null,
    })));
    return reservation;
}

test('[storage-cache-cleanup] selected Git and usage snapshots are released and both real writers can rebuild them', t => {
    const f = fixture(t);
    claimLayoutRoot(f.configDir, 'current');
    const context = f.context(), git = seedGit(context);
    const transcript = join(f.parent, '历史 & chat.jsonl');
    writeLines(transcript, [promptLine('prompt', 1), { ...assistantLine(2), message: {
        role: 'assistant', id: 'reply', model: 'demo', usage: { input_tokens: 17, output_tokens: 2 },
    } }]);
    const input = { session_id: 'session', transcript_path: transcript };
    const usage = new UsageCollector(context, renderRuntimeIO(), { pruneHistory: 'on-create', display: true });
    assert(usage.collect(input));
    const usageView = usageDisplayPath(context, 'session');
    const ledger = fs.readFileSync(usage.path()), ledgerMode = mode(usage.path());
    const before = allFiles(f.configDir), gitBytes = fs.readFileSync(git.path), gitMode = mode(git.path);
    const scan = f.review();
    assert.equal(scan.incomplete, false);
    const gitRow = find(scan.rows, git.path), usageRow = find(scan.rows, usageView);
    assert(gitRow.removable);
    assert(usageRow.removable);
    assert.equal(usageRow.kind, 'cache');
    assert.equal(gitRow.owner, f.configDir);
    assert.equal(gitRow.bytes, gitBytes.length);
    assert(gitRow.created_at);
    assert.deepEqual(usageRow.references, [usage.path()]);
    assert.equal(find(scan.rows, usage.path()).removable, false);
    assert.deepEqual(allFiles(f.configDir), before);
    assert.deepEqual(fs.readFileSync(git.path), gitBytes);
    assert.equal(mode(git.path), gitMode);
    assert(f.apply(gitRow));
    assert(!fs.existsSync(git.path));
    assert.equal(f.apply(gitRow), false);
    // An unrelated cache removal does not invalidate the usage item.
    assert(f.apply(usageRow));
    assert(!fs.existsSync(usageView));
    assert.equal(readUsageDisplay(context, renderRuntimeIO(), input, true), null);
    assert.deepEqual(fs.readFileSync(usage.path()), ledger);
    assert.equal(mode(usage.path()), ledgerMode);

    assert.equal(seedGit(context).path, git.path);
    assert(usage.collect(input));
    assert(fs.existsSync(git.path));
    assert(readUsageDisplay(context, renderRuntimeIO(), input, true));
    assert.deepEqual(fs.readFileSync(usage.path()), ledger);
});

test('[storage-cache-refusal] active reservations, busy writers, changed snapshots and unknown files stay intact', t => {
    const f = fixture(t), context = f.context();
    const pendingContext = { ...context, nowMs: () => Date.now() + 60_000 };
    const pending = reserveGit(pendingContext, f.parent);
    fs.utimesSync(pending.path, 1, 1);
    const pendingMode = mode(pending.path), pendingBytes = fs.readFileSync(pending.path);
    new GitCollector(context).prune(0n, 0);
    assert.deepEqual(fs.readFileSync(pending.path), pendingBytes);
    assert.equal(mode(pending.path), pendingMode);
    const pendingRow = find(f.review().rows, pending.path);
    assert(pendingRow.reasons.includes('active_work'));
    assert.deepEqual(pendingRow.references, [pending.id]);
    const git = seedGit(context);
    const unknown = join(dirname(git.path), '第三方 & file.json');
    const badProjection = join(dirname(git.path), 'display-' + 'f'.repeat(64) + '.json');
    atomicWrite(unknown, Buffer.from('{ "content": "user data" }'));
    atomicWrite(badProjection, Buffer.from('{"version":1,"pending":null,"sample":null,"key":"other"}'));
    const origin = fs.readFileSync(git.path), originMode = mode(git.path);
    const reviewed = find(f.review().rows, git.path);
    assert(reviewed.removable);
    const release = lock(git.lock, true);
    try { assert.throws(() => f.apply(reviewed), { code: 'configuration_conflict' }); }
    finally { release(); }
    assert.deepEqual(fs.readFileSync(git.path), origin);
    assert.equal(mode(git.path), originMode);

    const amended = Buffer.from(origin.toString() + '\n');
    atomicWrite(git.path, amended);
    assert.throws(() => f.apply(reviewed), { code: 'configuration_conflict' });
    assert.deepEqual(fs.readFileSync(git.path), amended);
    assert.equal(mode(git.path), originMode);
    assert.deepEqual(fs.readFileSync(pending.path), pendingBytes);
    const scan = f.review();
    for (const path of [unknown, badProjection, pending.path]) {
        const row = find(scan.rows, path), bytes = fs.readFileSync(path), previous = mode(path);
        assert(!row.removable);
        assert.throws(() => f.apply(row), { code: 'configuration_conflict' });
        assert.deepEqual(fs.readFileSync(path), bytes);
        assert.equal(mode(path), previous);
    }
});

test('[storage-cache-replay] an active or unreadable usage replay queue protects display snapshots and accounting files', t => {
    const f = fixture(t), context = f.context();
    const path = join(f.parent, 'chat.jsonl');
    writeLines(path, [promptLine('prompt', 1)]);
    const usage = new UsageCollector(context, renderRuntimeIO(), { pruneHistory: 'on-create', display: true });
    const input = { session_id: 'session', transcript_path: path };
    assert(usage.collect(input));
    const view = usageDisplayPath(context, input.session_id), ledger = fs.readFileSync(usage.path());
    const reviewed = find(f.review().rows, view);
    assert(reviewed.removable);
    const queue = join(dirname(view), REPLAY_QUEUE_FILE);
    for (const [content, reason] of [
        [JSON.stringify({ version: 1, requests: [
            { session: 'a'.repeat(64), key: 'b'.repeat(64), at: Date.now() + 60_000, accounting: true },
        ] }), 'active_work'],
        ['unreadable queue', 'unreadable'],
    ] as const) {
        atomicWrite(queue, Buffer.from(content));
        const read = find(f.review().rows, view);
        assert(read.reasons.includes(reason));
        assert(read.references.includes(queue));
        assert.throws(() => f.apply(reviewed), { code: 'configuration_conflict' });
        assert.equal(fs.readFileSync(queue, 'utf8'), content);
        assert.deepEqual(fs.readFileSync(usage.path()), ledger);
        assert(fs.existsSync(view));
    }
});

test('[storage-cache-layout] an external override uses reserved writer locks, retains the old root and counts same-place aliases once', t => {
    const f = fixture(t), layout = claimLayoutRoot(f.configDir, 'current');
    const source = join(f.parent, '旧运行 storage'), target = join(f.parent, '新运行 storage');
    privateDirectory(source);
    privateDirectory(target);
    const oldEnv = { CLAUDE_STATUSLINE_RUNTIME_DIR: source };
    const newEnv = { CLAUDE_STATUSLINE_RUNTIME_DIR: target };
    const old = seedGit(f.context(oldEnv));
    const id = 'migrate-' + randomUUID(), baseline = Buffer.from('{}');
    atomicWrite(join(migrationBackup(f.configDir, id), 'inactive.json'), baseline);
    atomicWrite(join(f.configDir, FILE_RULES.layout.path), JSON.stringify({
        ...layout,
        runtime: { source, sourceIdentity: directoryIdentity(source), target, targetIdentity: directoryIdentity(target),
            baseline: { id, sha256: sha256(baseline) }, prior: [] },
    }));
    const active = seedGit(f.context(newEnv));
    assert.equal(active.lock, old.lock);
    const scan = f.review(newEnv);
    const protectedOld = find(scan.rows, old.path);
    assert(protectedOld.reasons.includes('retired_runtime'));
    assert.equal(scan.rows.filter(row => row.path === old.path).length, 1);
    assert.equal(scan.rows.filter(row => row.path === active.path).length, 1);
    assert.throws(() => f.apply(protectedOld, newEnv), { code: 'configuration_conflict' });
    const live = find(scan.rows, active.path);
    assert(live.removable);
    assert(f.apply(live, newEnv));
    assert(!fs.existsSync(active.path));
    assert(fs.existsSync(old.path));

    const defaultLayout = seedGit(f.context());
    const alias = { CLAUDE_STATUSLINE_RUNTIME_DIR: f.configDir };
    const legacy = seedGit(f.context(alias));
    const selected = f.review(alias);
    assert.equal(selected.rows.filter(row => row.path === legacy.path).length, 1);
    assert(find(selected.rows, legacy.path).removable);
    assert(find(selected.rows, defaultLayout.path).reasons.includes('inactive_layout'));
});

test('[storage-cache-case-identity] unreadable cache names retain distinct inventory IDs on directories that distinguish case', t => {
    const f = fixture(t), git = seedGit(f.context());
    const folder = dirname(git.path);
    const upper = join(folder, 'Review.json'), lower = join(folder, 'review.json');
    atomicWrite(upper, 'original');
    const initial = find(f.review().rows, upper);
    const sensitive = !fs.existsSync(lower);
    if (sensitive) fs.linkSync(upper, lower);
    else fs.linkSync(upper, join(folder, 'additional-link'));

    const { rows, incomplete } = f.review();
    assert(incomplete);
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
    const protectedRow = find(rows, upper);
    assert.equal(protectedRow.id, initial.id, 'Readback must still identify the protected replacement');
    assert.equal(protectedRow.bytes, null);
    assert(!protectedRow.removable);
    if (sensitive) {
        const other = find(rows, lower);
        assert.notEqual(other.id, protectedRow.id);
        assert.equal(other.bytes, null);
        assert(!other.removable);
    }
});

test('[storage-cache-ownership] do not traverse links, collapse unknown bytes to zero, or select unowned hard links', t => {
    const f = fixture(t), git = seedGit(f.context());
    const unknownDirectory = join(dirname(git.path), '另一应用');
    privateDirectory(unknownDirectory);
    atomicWrite(join(unknownDirectory, 'own.data'), Buffer.from('hello'));
    const hardlink = join(dirname(git.path), 'hardlink.json');
    fs.linkSync(git.path, hardlink);
    const external = join(f.parent, 'external');
    privateDirectory(external);
    const unrelated = join(external, 'contents');
    atomicWrite(unrelated, Buffer.from('outside'));
    const alias = join(dirname(git.path), 'alias');
    fs.symlinkSync(external, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const scan = f.review();
    assert(scan.incomplete);
    assert.equal(find(scan.rows, unknownDirectory).bytes, 5);
    assert.equal(find(scan.rows, unknownDirectory).removable, false);
    assert.equal(find(scan.rows, alias).bytes, null);
    assert.equal(find(scan.rows, git.path).removable, false);
    assert(!scan.rows.some(row => row.path === join(alias, 'contents')));
    const original = fs.readFileSync(git.path);
    const hardlinkRow = find(scan.rows, hardlink);
    assert.equal(hardlinkRow.bytes, null);
    assert.throws(() => f.apply(hardlinkRow), { code: 'configuration_conflict' });
    assert.deepEqual(fs.readFileSync(git.path), original);
    assert.deepEqual(fs.readFileSync(hardlink), original);
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'outside');
    assert(!fs.existsSync(join(f.configDir, roleRelative('layout', 'current'))));
});

test('[storage-cache-aliased-parent] a Git worker and inventory resolve the same current cache under a parent-directory alias', t => {
    const f = fixture(t);
    claimLayoutRoot(f.configDir, 'current');
    const alias = join(f.parent, 'alias');
    fs.symlinkSync(f.parent, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const configAlias = join(alias, basename(f.configDir));
    const context = runtimeContext(configAlias, {});
    const git = seedGit(context);
    const worker = new GitCollector(gitCacheContext(context, git.root));
    assert.equal(worker.directory(), dirname(git.path));
    const row = reviewCaches(configAlias, {}).rows.filter(entry => entry.name === basename(git.path));
    assert.equal(row.length, 1);
    assert(row[0]?.removable);
    assert.equal(row[0]?.bytes, fs.statSync(git.path).size);
});

test('[storage-cache-case-alias] case aliases share the original lock and retain one physical inventory result', t => {
    const f = fixture(t), layout = claimLayoutRoot(f.configDir, 'current');
    const source = join(f.parent, 'RetiredVolume'), sourceAlias = join(f.parent, 'retiredvolume');
    const target = join(f.parent, 'ActiveVolume'), targetAlias = join(f.parent, 'activevolume');
    const env = (path: string) => ({ CLAUDE_STATUSLINE_RUNTIME_DIR: path });
    privateDirectory(source);
    privateDirectory(target);
    const actual = fs.existsSync(sourceAlias) ? 'insensitive' : 'sensitive';
    t.diagnostic('Runtime directory is case-' + actual);
    if (process.env.STATUSLINE_TEST_STORAGE_CASE)
        assert.equal(actual, process.env.STATUSLINE_TEST_STORAGE_CASE);

    const retired = seedGit(f.context(env(source)));
    const id = 'migrate-' + randomUUID(), baseline = Buffer.from('{}');
    atomicWrite(join(migrationBackup(f.configDir, id), 'inactive.json'), baseline);
    atomicWrite(join(f.configDir, FILE_RULES.layout.path), JSON.stringify({
        ...layout,
        runtime: { source, sourceIdentity: directoryIdentity(source), target, targetIdentity: directoryIdentity(target),
            baseline: { id, sha256: sha256(baseline) }, prior: [] },
    }));

    const original = fs.readFileSync(retired.path), originalMode = mode(retired.path);
    if (actual === 'insensitive') {
        assert.equal(directoryIdentity(source), directoryIdentity(sourceAlias));
        assert(sameRuntimeRoot(source, sourceAlias));
        assert.throws(() => separateRuntime(f.configDir, source, sourceAlias), { key: 'migration.runtime_target' });
        assert.equal(runtimeOverrideLockRoot(f.configDir, sourceAlias), source);
        assert.throws(() => assertRuntimeOverrideWritable(f.configDir, sourceAlias, 'git_cache'), { key: 'migration.runtime' });
        const oldRows = f.review(env(sourceAlias)).rows.filter(row => row.name === basename(retired.path));
        assert.equal(oldRows.length, 1);
        assert(oldRows[0]?.reasons.includes('retired_runtime'));
        assert.throws(() => f.apply(oldRows[0]!, env(sourceAlias)), { code: 'configuration_conflict' });
        assert.equal(runtimeOverrideLockRoot(f.configDir, targetAlias), source);
        const active = seedGit(f.context(env(targetAlias)), f.parent);
        assert.equal(dirname(active.lock), dirname(retired.lock));
        const activeRows = f.review(env(targetAlias)).rows.filter(row => row.name === basename(active.path));
        assert.equal(activeRows.length, 1);
        assert(activeRows[0]?.removable);
        assert(f.apply(activeRows[0]!, env(targetAlias)));
        assert(!fs.existsSync(active.path));
    } else {
        assert(!sameRuntimeRoot(source, sourceAlias));
        assert.equal(runtimeOverrideLockRoot(f.configDir, targetAlias), targetAlias);
        assert(!fs.existsSync(targetAlias));
        privateDirectory(sourceAlias);
        assert.notEqual(directoryIdentity(source), directoryIdentity(sourceAlias));
        assert(!sameRuntimeRoot(source, sourceAlias));
        assert.equal(runtimeOverrideLockRoot(f.configDir, sourceAlias), sourceAlias);
        const another = seedGit(f.context(env(sourceAlias)));
        const equallyNamed = f.review(env(sourceAlias)).rows.filter(row => row.name === basename(retired.path));
        assert.equal(equallyNamed.length, 2);
        assert(find(equallyNamed, retired.path).reasons.includes('retired_runtime'));
        const active = find(equallyNamed, another.path);
        assert(active.removable);
        assert(f.apply(active, env(sourceAlias)));
        assert(!fs.existsSync(another.path));
    }
    assert.deepEqual(fs.readFileSync(retired.path), original);
    assert.equal(mode(retired.path), originalMode);

    // The old lock path becoming unavailable cannot give the same retired
    // directory a fresh lock or turn its cache into an eligible candidate.
    const moved = join(f.parent, 'RenamedRetiredVolume');
    fs.renameSync(source, moved);
    assert(!fs.existsSync(source));
    assert.throws(() => runtimeOverrideLockRoot(f.configDir, moved), { key: 'migration.ownership' });
    assert.throws(() => assertRuntimeOverrideWritable(f.configDir, moved, 'git_cache'), { key: 'migration.runtime' });
    const retained = find(f.review(env(moved)).rows, join(moved, 'git_cache', basename(retired.path)));
    assert(retained.reasons.includes('retired_runtime'));
    assert(!retained.removable);
    assert.deepEqual(fs.readFileSync(retained.path), original);
    assert.equal(mode(retained.path), originalMode);
    assert(!fs.existsSync(source));
});
