import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { PACKAGE_COMPATIBILITY } from '@fbincon/statusline-core/management/compatibility';
import type { PackageIdentity } from '@fbincon/statusline-core/management/package';
import { PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { atomicWrite, isLinkOrReparse, lock, privateDirectory } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { globalPackageRoot, productIdentity } from '@fbincon/statusline-platform/npm';
import { processToken } from '@fbincon/statusline-platform/processes';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { normalizedPath } from '@fbincon/statusline-platform/commands';
import { ConfigurationService } from '../src/config/service.js';
import { detachExecution, executionFolder, writeExecution, type ExecutionRecord } from '../src/management/execution.js';
import { guardHistoryRemoval, historyMaterial } from '../src/management/history-material.js';
import { cleanupHistory, cleanupPackageStorage, reviewHistory, reviewPackageStorage } from '../src/management/history.js';
import {
    editorReservationPath, finishOperation, operationPath, pendingPath, recordInstallation, saveOperation, startOperation,
} from '../src/management/store.js';
import { cleanupStorage, storageInventory } from '../src/recovery/inventory.js';

const REGISTRY = 'https://registry.npmjs.org/';

function fakePackage(root: string, version: string, build: string): number {
    const files = {
        'package.json': JSON.stringify({ name: PACKAGE_NAME, version, bin: { 'claude-statusline': 'bin/claude-statusline.js' } }),
        'bin/claude-statusline.js': '// launcher: ' + build,
        'node_modules/@fbincon/statusline-cli/dist/src/entry.js': '// entry',
        'node_modules/@fbincon/statusline-core/dist/src/release.js': '// release',
    };
    const inventory = Object.fromEntries(Object.entries(files).map(([path, value]) => [path, sha256(value)]));
    const manifest = JSON.stringify({ schema_version: 1, name: PACKAGE_NAME, version, application_version: version, files: inventory });
    let size = 0;
    for (const [name, contents] of Object.entries({ ...files, 'candidate.json': manifest })) {
        atomicWrite(join(root, name), contents);
        size += Buffer.byteLength(contents);
    }
    return size;
}

function fixture(t: TestContext) {
    const parent = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), '状态栏 package storage & ')));
    t.after(() => removeTree(parent));
    const configDir = join(parent, 'Claude 配置'), prefix = join(parent, 'npm prefix');
    const root = globalPackageRoot(prefix), entry = join(root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    privateDirectory(configDir);
    privateDirectory(prefix);
    const context = { configDir, origin: entry, hostVersion: () => null };
    const identity = (version: string, build: string): PackageIdentity => ({
        version, root, entry, prefix, registry: REGISTRY, integrity: null, inventory_sha256: build.repeat(64),
    });
    const complete = (after: PackageIdentity, before: PackageIdentity | null = null, publish = false) => {
        const operation = startOperation(configDir, prefix, after.version, REGISTRY, before, 'update');
        operation.after = after;
        operation.results = { package: true, integration: true };
        if (publish) recordInstallation(operation);
        finishOperation(operation);
        return operation;
    };
    const listed = (id: string, selected: string | null = prefix) => {
        const row = reviewPackageStorage(context, selected).rows.find(record => record.id === id);
        assert(row);
        return row;
    };
    return { configDir, prefix, root, entry, context, identity, complete, listed };
}

function failedExecution(f: ReturnType<typeof fixture>, transaction: string, backup: string | null, withKnownExit: boolean) {
    const id = 'execution-00000000-0000-4000-8000-000000000001';
    const folder = executionFolder(f.configDir, id), now = new Date().toISOString();
    const record: ExecutionRecord = {
        schema_version: 1, configDir: f.configDir, owner: 'tester', origin: f.entry,
        // A different process identity at this live PID proves the worker is
        // gone without depending on an unused PID on any platform.
        pid: withKnownExit ? process.pid : null, token: withKnownExit ? 'former-worker-identity' : null,
        request: { action: 'update', backup_id: backup, channel: null, expected_integrity: null, expected_revision: 'a'.repeat(64),
            prefix: f.prefix, target: '3.18.0' },
        review: { action: 'update', current: '3.17.0', target: '3.18.0', prefix: f.prefix, entry: f.entry,
            config_dir: f.configDir, channel: null, registry: REGISTRY, integrity: null, node_engine: '>=22', host: null,
            artifact_verified: true, compatible: true, reasons: [], configuration_conflicts: [], backup_id: null, files: [] },
        value: {
            version: 1, id, transaction_id: transaction, action: 'update', prefix: f.prefix, state: 'failed',
            stage: 'integrating', started_at: now, updated_at: now, finished_at: now, error: 'integration_failed',
            running: false, results: { package: true, integration: false, configuration: null },
            control: { executable: process.execPath, config_dir: f.configDir, args: [join(folder, 'runner', 'bin', 'claude-statusline.js')] },
        },
    };
    const runnerBytes = fakePackage(join(folder, 'runner'), '3.18.0', 'execution');
    writeExecution(record);
    detachExecution(f.configDir, id, 'tester');
    return { id, folder, record, runnerBytes };
}

test('[storage-package-identity] only the recorded installation disambiguates duplicate transactions for the installed build', t => {
    const f = fixture(t);
    fakePackage(f.root, '3.18.0', 'same inventory');
    const build = productIdentity(f.root, f.prefix);
    assert(build?.inventory_sha256);
    const old = f.complete(build);
    const unknown = f.listed(old.id);
    assert(unknown.reasons.includes('current'));
    assert(!unknown.removable);
    const previous = f.complete(f.identity('3.17.0', 'b'), null, true);
    const current = f.complete(build, previous.after, true);
    assert(f.listed(current.id).reasons.includes('current'));
    assert(f.listed(previous.id).reasons.includes('previous'));
    const duplicate = f.listed(old.id);
    assert(duplicate.removable);
    assert.throws(() => cleanupPackageStorage(f.context, f.prefix, old.id, unknown.revision), { code: 'conflict' });
    cleanupPackageStorage(f.context, f.prefix, old.id, duplicate.revision);
    assert(!fs.existsSync(dirname(operationPath(old))));
    assert(fs.existsSync(operationPath(previous)));
    assert(fs.existsSync(operationPath(current)));
    assert.deepEqual(productIdentity(f.root, f.prefix), build);
});

test('[storage-package-protection] inventory counts historical archives and runners in both layouts and protects current, previous and referenced material', t => {
    const f = fixture(t);
    const previous = f.complete(f.identity('3.17.0', 'a'), null, true);
    const old = f.complete(f.identity('3.16.0', 'b'));
    const folder = dirname(operationPath(old)), archive = Buffer.from('retained archive');
    const runnerBytes = fakePackage(join(folder, 'recovery-runner'), old.version, 'history');
    old.target = { version: old.version, registry: REGISTRY, integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64'),
        nodeEngine: '>=22', compatibility: PACKAGE_COMPATIBILITY, legacy: false };
    old.archive = 'target.tgz';
    const backup = join(f.configDir, roleRelative('backups', 'legacy'), 'cli-install-20261229-010000');
    old.results!.integration_progress = { files: [], plugins: [], backups: [backup] };
    atomicWrite(join(folder, old.archive), archive);
    saveOperation(old);
    const journal = fs.readFileSync(operationPath(old)), journalMode = fs.statSync(operationPath(old)).mode;
    claimLayoutRoot(f.configDir, 'current');
    const current = f.complete(f.identity('3.18.0', 'c'), previous.after, true);

    const read = reviewPackageStorage(f.context, f.prefix);
    assert.equal(read.uncertain, false);
    assert.deepEqual(read.backupReferences.get(normalizedPath(backup)), [old.id]);
    assert(read.rows.find(row => row.id === current.id)?.reasons.includes('current'));
    assert(read.rows.find(row => row.id === previous.id)?.reasons.includes('previous'));
    assert(read.rows.some(row => row.kind === 'package-installation' && row.reasons.includes('recorded')));
    assert(f.listed(old.id, null).reasons.includes('other-prefix'));
    const review = f.listed(old.id);
    assert.equal(review.bytes, journal.length + archive.length + runnerBytes);
    assert.equal(review.path, folder);
    assert.equal(review.removable, true);
    assert.equal(fs.statSync(operationPath(old)).mode, journalMode);
    assert.deepEqual(fs.readFileSync(operationPath(old)), journal);

    const extra = join(folder, 'recovery-runner', 'node_modules', 'foreign.txt');
    atomicWrite(extra, 'leave user material');
    const protectedReview = f.listed(old.id);
    assert.equal(protectedReview.removable, false);
    assert(protectedReview.reasons.includes('unrecognized'));
    assert.throws(() => cleanupPackageStorage(f.context, f.prefix, old.id, review.revision), { code: 'conflict' });
    assert.equal(fs.readFileSync(extra, 'utf8'), 'leave user material');
    assert.deepEqual(fs.readFileSync(operationPath(old)), journal);
    removeTree(extra);
    assert(!fs.existsSync(extra));

    const selected = f.listed(old.id);
    assert.deepEqual(cleanupPackageStorage(f.context, f.prefix, old.id, selected.revision),
        { path: folder, bytes: journal.length + archive.length + runnerBytes });
    assert(!fs.existsSync(folder));
    assert.throws(() => cleanupPackageStorage(f.context, f.prefix, old.id, selected.revision), { code: 'conflict' });
    assert(fs.existsSync(operationPath(current)));
    assert(fs.existsSync(operationPath(previous)));
});

test('[storage-package-cleanup] a detached failed execution becomes removable only after exit and durable package reconciliation', t => {
    const f = fixture(t);
    assert(processToken(process.pid));
    const older = f.complete(f.identity('3.16.0', 'a'));
    const operation = startOperation(f.configDir, f.prefix, '3.18.0', REGISTRY, f.identity('3.17.0', 'b'), 'update');
    operation.stage = 'uncertain';
    saveOperation(operation);
    const worker = failedExecution(f, operation.id, older.id, false);
    const unknown = f.listed(worker.id);
    assert(unknown.reasons.includes('running'));
    assert(unknown.reasons.includes('unresolved'));
    assert(f.listed(older.id).references.includes(worker.id));
    assert.equal(unknown.needsRecovery, false);

    worker.record.pid = process.pid;
    worker.record.token = 'former-worker-identity';
    writeExecution(worker.record);
    const unresolved = f.listed(worker.id);
    assert(!unresolved.reasons.includes('running'));
    assert(unresolved.reasons.includes('unresolved'));
    assert.throws(() => cleanupPackageStorage(f.context, f.prefix, worker.id, unresolved.revision), { code: 'conflict' });

    fakePackage(f.root, '3.18.0', 'installed');
    operation.after = productIdentity(f.root, f.prefix);
    assert(operation.after);
    operation.results = { package: true, integration: true };
    recordInstallation(operation);
    finishOperation(operation);
    const recovered = operation.after;
    fakePackage(f.root, '3.18.1', 'next');
    const next = productIdentity(f.root, f.prefix);
    assert(next);
    f.complete(next, recovered, true);
    fakePackage(f.root, '3.18.2', 'current');
    const current = productIdentity(f.root, f.prefix);
    assert(current);
    f.complete(current, next, true);
    // Keep the recovered journal until the failed receipt no longer needs
    // it to prove the outcome, even after two subsequent installations.
    assert(f.listed(operation.id).reasons.includes('referenced'));
    const reservation = editorReservationPath(f.prefix);
    atomicWrite(reservation, JSON.stringify({ owner: 'claude-code-statusline', schema_version: 1,
        configDir: f.configDir, id: worker.id }) + '\n');
    const reserved = f.listed(worker.id);
    assert.equal(reserved.removable, false);
    assert(reserved.reasons.includes('reservation'));
    assert(reserved.needsRecovery);
    removeTree(reservation);
    assert(!fs.existsSync(reservation));
    const reviewed = f.listed(worker.id);
    assert.equal(reviewed.removable, true);
    assert(reviewed.bytes! > worker.runnerBytes);
    assert(reviewPackageStorage({ ...f.context, origin: worker.record.value.control.args[0]! }, f.prefix).rows
        .find(row => row.id === worker.id)?.reasons.includes('attached'));
    assert.throws(() => cleanupPackageStorage(f.context, f.prefix, worker.id, unknown.revision), { code: 'conflict' });
    const release = lock(join(f.prefix, FILE_RULES['prefix-lock'].path), true);
    try { assert.throws(() => cleanupPackageStorage(f.context, f.prefix, worker.id, reviewed.revision)); }
    finally { release(); }
    assert(f.listed(worker.id).removable);
    assert.deepEqual(cleanupPackageStorage(f.context, f.prefix, worker.id, reviewed.revision), { path: worker.folder, bytes: reviewed.bytes });
    assert(!fs.existsSync(worker.folder));
    assert(fs.existsSync(operationPath(operation)));
    assert(f.listed(operation.id).removable);
    assert(fs.existsSync(operationPath(older)));
});

test('a package reservation points to recovery only for the selected journal after executor exit', t => {
    const f = fixture(t), archive = Buffer.from('retained archive');
    const target = { version: '3.18.0', registry: REGISTRY,
        integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64'),
        nodeEngine: '>=22', compatibility: PACKAGE_COMPATIBILITY, legacy: false };
    const operation = startOperation(f.configDir, f.prefix, target.version, REGISTRY, null, 'install', target);
    operation.archive = 'target.tgz';
    operation.stage = 'uncertain';
    atomicWrite(join(dirname(operationPath(operation)), operation.archive), archive);
    const token = processToken(process.pid);
    assert(token);
    operation.executors = [{ pid: process.pid, token }];
    saveOperation(operation);
    assert.equal(f.listed(operation.id).resumeCommand, null);
    operation.executors = [{ pid: process.pid, token: 'previous-process-identity' }];
    saveOperation(operation);
    assert.deepEqual(f.listed(operation.id).resumeCommand, [
        'recover', '--package', '--prefix', f.prefix, '--config-dir', f.configDir, '--dry-run',
    ]);
    assert(f.listed(operation.id).needsRecovery);
    assert.equal(f.listed(operation.id, null).resumeCommand, null);
    atomicWrite(pendingPath(f.prefix), '{"invalid":true}\n');
    const review = reviewPackageStorage(f.context, f.prefix);
    assert(review.uncertain);
    assert.equal(review.rows.find(row => row.id === operation.id)?.resumeCommand, null);
    assert.equal(review.blockedRecovery[0]?.path, pendingPath(f.prefix));
});

test('tree removal refuses an item added after the locked review without deleting the new file', t => {
    const f = fixture(t), operation = f.complete(f.identity('3.17.0', 'a'));
    const path = operationPath(operation), folder = dirname(path);
    const protectedPath = join(folder, 'z-unreviewed.txt'), before = fs.readFileSync(path);
    const review = f.listed(operation.id);
    assert(review.removable);
    const readdir = fs.readdirSync;
    t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
        if (args[0] === folder) atomicWrite(protectedPath, 'keep');
        return readdir(...args);
    });
    syncBuiltinESMExports();
    try {
        assert.throws(() => cleanupPackageStorage(f.context, f.prefix, operation.id, review.revision), { code: 'conflict' });
        assert.equal(fs.readFileSync(protectedPath, 'utf8'), 'keep');
        assert.deepEqual(fs.readFileSync(path), before);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
});

function rejectReplacementDuringLeafCheck(t: TestContext, configDir: string, folder: string, replace: () => void): string {
    const material = historyMaterial(configDir, folder, { remaining: 32 });
    const guard = guardHistoryRemoval(configDir, folder, material);
    assert(material.safe);
    const observation = { firstLeaf: '', checking: false, replaced: false };
    const lstat = fs.lstatSync;
    t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof fs.lstatSync>) => {
        if (args[0] === folder && observation.checking && !observation.replaced) {
            observation.replaced = true;
            replace();
        }
        return lstat(...args);
    });
    syncBuiltinESMExports();
    try {
        assert.throws(() => removeTree(folder, (path, stat, removing) => {
            if (removing && !stat.isDirectory() && !observation.firstLeaf) {
                observation.firstLeaf = basename(path);
                observation.checking = true;
            }
            try { guard(path, stat, removing); }
            finally { observation.checking = false; }
        }), { code: 'conflict' });
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
    assert(observation.replaced, 'the replacement must occur inside the first leaf guard');
    assert(observation.firstLeaf);
    return observation.firstLeaf;
}

test('tree removal refuses a directory linked back to its original tree during the first leaf check', t => {
    const f = fixture(t), operation = f.complete(f.identity('3.17.0', 'a'));
    const journal = operationPath(operation), folder = dirname(journal), ancestor = dirname(folder);
    const moved = join(dirname(ancestor), 'transactions moved during cleanup');
    const movedFolder = join(moved, basename(folder));
    atomicWrite(join(folder, 'target.tgz'), 'retained archive');
    const names = fs.readdirSync(folder).sort();
    const saved = names.map(name => {
        const path = join(folder, name);
        return { name, bytes: fs.readFileSync(path), mode: fs.statSync(path).mode };
    });
    const first = rejectReplacementDuringLeafCheck(t, f.configDir, folder, () => {
        // The ancestor has been checked. The deeper directory and its leaf
        // still resolve to the same identities once the junction is in place.
        fs.renameSync(ancestor, moved);
        fs.symlinkSync(moved, ancestor, process.platform === 'win32' ? 'junction' : 'dir');
    });
    assert(fs.existsSync(join(movedFolder, first)), 'cleanup deleted the first reviewed leaf');
    assert(isLinkOrReparse(ancestor));
    assert.deepEqual(fs.readdirSync(movedFolder).sort(), names);
    for (const { name, bytes, mode } of saved) {
        const path = join(movedFolder, name);
        assert.deepEqual(fs.readFileSync(path), bytes);
        assert.equal(fs.statSync(path).mode, mode);
    }
});

test('tree removal preserves a same-path replacement published during the leaf check', t => {
    const f = fixture(t), operation = f.complete(f.identity('3.17.0', 'a'));
    const journal = operationPath(operation), folder = dirname(journal);
    const moved = join(f.configDir, 'retained original operation.json');
    const original = fs.readFileSync(journal), mode = fs.statSync(journal).mode;
    const replacement = Buffer.from('replacement content');
    let replacementMode: number | undefined;
    assert.equal(rejectReplacementDuringLeafCheck(t, f.configDir, folder, () => {
        // The removal adapter already sampled the leaf. Replacing it must
        // leave both the original bytes and the new inode intact.
        fs.renameSync(journal, moved);
        fs.writeFileSync(journal, replacement, { flag: 'wx', mode: 0o600 });
        replacementMode = fs.statSync(journal).mode;
    }), basename(journal));
    assert.deepEqual(fs.readFileSync(journal), replacement);
    assert.equal(fs.statSync(journal).mode, replacementMode);
    assert.deepEqual(fs.readFileSync(moved), original);
    assert.equal(fs.statSync(moved).mode, mode);
});

test('locked package cleanup uses two tree samples and refuses a change during content verification', t => {
    const f = fixture(t), operation = f.complete(f.identity('3.17.0', 'a'));
    const journal = operationPath(operation), folder = dirname(journal), bytes = Buffer.from('retained archive');
    operation.target = { version: operation.version, registry: REGISTRY,
        integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
        nodeEngine: '>=22', compatibility: PACKAGE_COMPATIBILITY, legacy: false };
    operation.archive = 'target.tgz';
    const archive = join(folder, operation.archive);
    atomicWrite(archive, bytes);
    const runner = join(folder, 'recovery-runner');
    fakePackage(runner, operation.version, 'verified');
    saveOperation(operation);
    const review = f.listed(operation.id);
    assert(review.removable);
    const unreviewed = join(runner, 'bin', 'foreign.txt'), journalBefore = fs.readFileSync(journal);
    const open = fs.openSync, opendir = fs.opendirSync;
    let sampled = 0, injected = false;
    t.mock.method(fs, 'opendirSync', (...args: Parameters<typeof fs.opendirSync>) => {
        if (args[0] === folder) sampled++;
        return opendir(...args);
    });
    t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
        if (args[0] === archive && !injected) {
            atomicWrite(unreviewed, 'keep');
            injected = true;
        }
        return open(...args);
    });
    syncBuiltinESMExports();
    try {
        assert.throws(() => cleanupPackageStorage(f.context, f.prefix, operation.id, review.revision), { code: 'conflict' });
        assert(injected);
        assert.equal(sampled, 2);
        assert.deepEqual(fs.readFileSync(archive), bytes);
        assert.deepEqual(fs.readFileSync(journal), journalBefore);
        assert.equal(fs.readFileSync(unreviewed, 'utf8'), 'keep');
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
});

test('[storage-package-partial] storage reports an unknown result if package cleanup removes reviewed material before a guard failure', t => {
    const f = fixture(t), operation = f.complete(f.identity('3.17.0', 'a'));
    const journal = operationPath(operation), folder = dirname(journal), bytes = Buffer.from('retained archive');
    operation.target = { version: operation.version, registry: REGISTRY,
        integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
        nodeEngine: '>=22', compatibility: PACKAGE_COMPATIBILITY, legacy: false };
    operation.archive = 'target.tgz';
    const archive = join(folder, operation.archive);
    atomicWrite(archive, bytes);
    saveOperation(operation);
    const before = fs.readFileSync(journal), mode = fs.statSync(journal).mode;
    const service = new ConfigurationService({ configDir: f.configDir,
        launch: { executable: process.execPath, args: [f.entry] }, hostVersion: f.context.hostVersion });
    const [review] = storageInventory(service, f.prefix, 0, operation.id).rows;
    assert(review?.removable);

    const protectedPath = join(folder, 'unreviewed.txt'), readdir = fs.readdirSync;
    t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
        if (args[0] !== folder) return readdir(...args);
        atomicWrite(protectedPath, 'keep');
        // Traversal uses a stack. Remove the reviewed archive before
        // encountering the new file, and leave the journal behind it.
        return [basename(journal), basename(protectedPath), basename(archive)];
    });
    syncBuiltinESMExports();
    try {
        assert.throws(() => cleanupStorage(service, f.prefix, operation.id, review.revision), { code: 'io_error' });
        assert(!fs.existsSync(archive));
        assert.equal(fs.readFileSync(protectedPath, 'utf8'), 'keep');
        assert.deepEqual(fs.readFileSync(journal), before);
        assert.equal(fs.statSync(journal).mode, mode);
        const remaining = storageInventory(service, f.prefix, 0, operation.id);
        assert.notEqual(remaining.absent_id, operation.id);
        assert.equal(remaining.rows[0]?.removable, false);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
});

test('[storage-package-batch] legacy batch cleanup reports an I/O failure if another reviewed item changes after the first removal', t => {
    const f = fixture(t), first = f.complete(f.identity('3.16.0', 'a')), second = f.complete(f.identity('3.17.0', 'b'));
    const firstFolder = dirname(operationPath(first)), secondJournal = operationPath(second);
    const protectedPath = join(dirname(secondJournal), 'unreviewed.txt'), before = fs.readFileSync(secondJournal);
    const review = reviewHistory(f.context, f.prefix);
    assert(review.rows.some(row => row.id === first.id && row.removable));
    assert(review.rows.some(row => row.id === second.id && row.removable));
    const rmdir = fs.rmdirSync;
    t.mock.method(fs, 'rmdirSync', (...args: Parameters<typeof fs.rmdirSync>) => {
        rmdir(...args);
        if (args[0] === firstFolder) atomicWrite(protectedPath, 'keep');
    });
    syncBuiltinESMExports();
    try {
        assert.throws(() => cleanupHistory(f.context, f.prefix, review.revision, [first.id, second.id]), { code: 'io_error' });
        assert(!fs.existsSync(firstFolder));
        assert.equal(fs.readFileSync(protectedPath, 'utf8'), 'keep');
        assert.deepEqual(fs.readFileSync(secondJournal), before);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
});

for (const replacement of ['link', 'directory'] as const) {
    test('tree removal preserves the reviewed journal when its parent is replaced by a ' + replacement, t => {
        const f = fixture(t), operation = f.complete(f.identity('3.17.0', 'a'));
        const path = operationPath(operation), folder = dirname(path), parent = dirname(folder);
        const moved = join(dirname(parent), 'relocated-transactions');
        const before = fs.readFileSync(path), mode = fs.statSync(path).mode;
        const review = f.listed(operation.id);
        assert(review.removable);
        const readdir = fs.readdirSync;
        let relocated = false;
        t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
            if (args[0] === folder && !relocated) {
                fs.renameSync(parent, moved);
                if (replacement === 'link') {
                    fs.symlinkSync(moved, parent, process.platform === 'win32' ? 'junction' : 'dir');
                } else {
                    privateDirectory(parent);
                    fs.renameSync(join(moved, basename(folder)), folder);
                }
                relocated = true;
            }
            return readdir(...args);
        });
        syncBuiltinESMExports();
        try {
            assert.throws(() => cleanupPackageStorage(f.context, f.prefix, operation.id, review.revision), { code: 'conflict' });
            assert(relocated);
            const retained = replacement === 'link' ? join(moved, basename(folder), basename(path)) : path;
            assert.deepEqual(fs.readFileSync(retained), before);
            assert.equal(fs.statSync(retained).mode, mode);
        } finally {
            t.mock.restoreAll();
            syncBuiltinESMExports();
        }
    });
}
