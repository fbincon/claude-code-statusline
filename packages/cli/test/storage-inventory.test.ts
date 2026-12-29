import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { STORAGE_PAGE_SIZE, type StorageEntry } from '@fbincon/statusline-core/contracts/storage';
import { withLock } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { rolePath } from '../src/config/layout.js';
import { ConfigurationService } from '../src/config/service.js';
import { artifact, createStorage } from '../src/config/storage.js';
import { finishOperation, startOperation } from '../src/management/store.js';
import { cleanupStorage, storageInventory } from '../src/recovery/inventory.js';
import { base, hash, persist, type FileJournal } from '../src/recovery/journal.js';

function fixture(t: TestContext) {
    const configDir = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'statusline inventory 空间 & ')));
    t.after(() => {
        removeTree(configDir);
        assert.equal(fs.existsSync(configDir), false);
    });
    const io = createStorage(() => new Date('2026-12-29T07:00:00.000Z'));
    const service = new ConfigurationService({
        configDir, launch: { executable: process.execPath, args: [] },
        hostVersion() { throw new Error('Inventory must not launch a host probe'); },
    }, io);
    return { configDir, io, service };
}

function save(path: string, bytes: string | Buffer): void {
    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path, bytes, { mode: 0o600 });
}

function saveDisplayBackup(service: ConfigurationService, raw = Buffer.from('{}\n')): string {
    const { configDir } = service.context;
    return service.io.lock(configDir, () =>
        service.io.backup(configDir, 'config-save', [artifact(rolePath(configDir, 'display'), raw, FILE_RULES.display.path)]));
}

function exactRow(service: ConfigurationService, id: string, prefix: string | null = null): StorageEntry {
    const result = storageInventory(service, prefix, 0, id);
    assert.equal(result.total, 1);
    assert.equal(result.rows[0]?.id, id);
    return result.rows[0]!;
}

function snapshot(directory: string): unknown {
    return fs.readdirSync(directory).sort().map(name => {
        const path = join(directory, name);
        const mode = fs.lstatSync(path);
        return [name, mode.mode, mode.isDirectory() ? snapshot(path) : fs.readFileSync(path)];
    });
}

test('[storage-cleanup-review] both layouts keep logical bytes, item identities and pagination on a read', t => {
    const { configDir, service } = fixture(t);
    const older = saveDisplayBackup(service);
    claimLayoutRoot(configDir, 'current');
    const current = Array.from({ length: STORAGE_PAGE_SIZE }, () => saveDisplayBackup(service));
    assert.equal(basename(older), basename(current[0]!));
    const unknown = join(configDir, roleRelative('backups', 'current'), 'my archive');
    save(unknown, 'user-owned archive\n');
    const before = snapshot(configDir);

    const first = storageInventory(service, null);
    const next = storageInventory(service, null, STORAGE_PAGE_SIZE);
    assert.equal(first.rows.length, STORAGE_PAGE_SIZE);
    assert.ok(first.total >= STORAGE_PAGE_SIZE + 2);
    assert.equal(next.rows.length, Math.min(STORAGE_PAGE_SIZE, first.total - STORAGE_PAGE_SIZE));
    assert.equal(next.revision, first.revision);
    assert.equal(next.total_bytes, first.total_bytes);
    const archived = exactRow(service, 'legacy:' + basename(older));
    const active = exactRow(service, 'current:' + basename(current[0]!));
    assert.equal(archived.path, older);
    assert.equal(active.path, current[0]);
    assert.ok(archived.removable && active.restorable);
    const unknownRow = [...first.rows, ...next.rows].find(row => row.path === unknown);
    assert.ok(unknownRow);
    assert.equal(unknownRow.kind, 'unknown');
    assert.deepEqual(unknownRow.reasons, ['unrecognized']);
    assert.equal(unknownRow.removable, false);
    assert.equal(unknownRow.bytes, Buffer.byteLength('user-owned archive\n'));
    const expected = [...first.rows, ...next.rows].filter(row => row.kind === 'backup')
        .reduce((sum, row) => sum + row.bytes!, 0);
    assert.equal(first.reclaimable_bytes, expected);
    assert.ok(first.total_bytes >= expected + unknownRow.bytes!);
    assert.deepEqual(first.recovery, []);
    assert.deepEqual(snapshot(configDir), before);
});

test('[storage-cleanup-budget] capacity stays stable when a page or exact ID receives more review', t => {
    const { configDir, service } = fixture(t);
    const backups = Array.from({ length: STORAGE_PAGE_SIZE + 3 }, (_, index) =>
        saveDisplayBackup(service, Buffer.alloc(index ? 2048 : 1, 'x')));
    const smallest = exactRow(service, 'legacy:' + basename(backups[0]!));
    const limits = {
        metadataEntries: 128,
        background: { bytes: smallest.bytes!, entries: 8, backups: 1 },
        page: { bytes: 4096, entries: 8, backups: 1 },
    };
    const before = snapshot(configDir);
    const first = storageInventory(service, null, 0, undefined, limits);
    const second = storageInventory(service, null, STORAGE_PAGE_SIZE, undefined, limits);
    assert.ok(first.total >= backups.length);
    assert.deepEqual(new Set([...first.rows, ...second.rows].filter(row => row.kind === 'backup').map(row => row.path)),
        new Set(backups));
    assert.equal(first.incomplete, true);
    assert.equal(first.reclaimable_bytes, smallest.bytes);
    assert.ok(first.total_bytes > first.reclaimable_bytes);
    assert.ok(second.rows.some(row => row.removable));
    const unverified = first.rows.find(row => row.reasons.includes('review_required') && row.bytes !== null);
    assert.ok(unverified);
    assert.equal(unverified.removable, false);
    assert.equal(unverified.restorable, false);
    const exact = storageInventory(service, null, 0, unverified.id, limits);
    assert.equal(exact.total, 1);
    assert.equal(exact.rows[0]?.removable, true);
    assert.equal(exact.rows[0]?.bytes, unverified.bytes);
    assert.notEqual(exact.rows[0]?.revision, unverified.revision);
    const missing = storageInventory(service, null, 0, 'legacy:missing', limits);
    assert.equal(missing.total, 0);
    assert.equal(missing.absent_id, undefined);
    for (const result of [second, exact, missing]) {
        assert.equal(result.revision, first.revision);
        assert.equal(result.total_bytes, first.total_bytes);
        assert.equal(result.reclaimable_bytes, first.reclaimable_bytes);
        assert.equal(result.incomplete, first.incomplete);
    }
    const skippedEstimate = storageInventory(service, null, 0, unverified.id, { ...limits, metadataEntries: 0 });
    assert.equal(skippedEstimate.incomplete, true);
    assert.equal(skippedEstimate.rows[0]?.revision, exact.rows[0]?.revision);
    assert.deepEqual(snapshot(configDir), before);
    assert.throws(() => cleanupStorage(service, null, unverified.id, unverified.revision),
        (error: unknown) => error instanceof ConfigError && error.code === 'configuration_conflict');
    assert.equal(cleanupStorage(service, null, unverified.id, exact.rows[0]!.revision).changed, true);
    assert.equal(fs.existsSync(unverified.path), false);
    assert.ok(backups.filter(path => path !== unverified.path).every(path => fs.existsSync(path)));
    const removed = storageInventory(service, null, 0, unverified.id, limits);
    assert.equal(removed.incomplete, true);
    assert.equal(removed.total, 0);
    assert.equal(removed.absent_id, unverified.id);
    save(unverified.path, 'replacement outside the backup format');
    const replaced = storageInventory(service, null, 0, unverified.id, limits);
    assert.equal(replaced.total, 1);
    assert.equal(replaced.rows[0]?.removable, false);
    assert.equal(replaced.absent_id, undefined);
    assert.equal(fs.readFileSync(unverified.path, 'utf8'), 'replacement outside the backup format');
});

test('[storage-cleanup-legacy] a fresh current layout coordinates the legacy backup lock and retains migration baselines', t => {
    const { configDir, io, service } = fixture(t);
    const older = saveDisplayBackup(service);
    const current = claimLayoutRoot(configDir, 'current');
    const id = 'migrate-00000000-0000-4000-8000-000000000001';
    const inactive = Buffer.from('{}\n');
    const baseline = join(configDir, roleRelative('backups', 'current'), id);
    save(join(baseline, 'inactive.json'), inactive);
    save(join(configDir, FILE_RULES.layout.path), JSON.stringify({ ...current, baseline: { id, sha256: sha256(inactive) } }));
    saveDisplayBackup(service);
    const backup = exactRow(service, 'legacy:' + basename(older));
    const kept = storageInventory(service, null).rows.find(row => row.path === baseline);
    assert.ok(kept);
    assert.deepEqual(kept.reasons, ['migration_baseline']);
    assert.equal(kept.removable, false);
    assert.throws(() => cleanupStorage(service, null, kept.id, kept.revision),
        (error: unknown) => error instanceof ConfigError && error.key === 'storage.error.protected');

    // A new independently reviewed backup must not stale this selection.
    const newer = saveDisplayBackup(service);
    assert.equal(exactRow(service, backup.id).revision, backup.revision);
    const legacyLock = join(configDir, roleRelative('config-lock', 'legacy'));
    const guarded = new ConfigurationService(service.context, { ...io,
        lock(directory, action) {
            assert.throws(() => withLock(legacyLock, () => undefined, true), /Recursive acquisition/u);
            return io.lock(directory, action);
        },
    });
    const result = cleanupStorage(guarded, null, backup.id, backup.revision);
    assert.equal(result.changed, true);
    assert.equal(fs.existsSync(older), false);
    assert.equal(fs.existsSync(newer), true);
    assert.deepEqual(fs.readFileSync(join(baseline, 'inactive.json')), inactive);
    assert.equal(storageInventory(service, null, 0, backup.id).total, 0);
    const after = snapshot(configDir);
    assert.throws(() => cleanupStorage(service, null, backup.id, backup.revision),
        (error: unknown) => error instanceof ConfigError && error.code === 'configuration_conflict');
    assert.deepEqual(snapshot(configDir), after);
});

test('[storage-cleanup-refusal] cleanup rereads the selected tree while holding its write lock', t => {
    const { configDir, io, service } = fixture(t);
    const root = saveDisplayBackup(service);
    const row = exactRow(service, 'legacy:' + basename(root));
    const unknown = join(root, 'unrelated notes.txt');
    const original = snapshot(root);
    const originalConfig = snapshot(configDir);
    const guarded = new ConfigurationService(service.context, { ...io,
        lock(directory, action) {
            return io.lock(directory, () => {
                save(unknown, 'independent file\n');
                return action();
            });
        },
    });
    assert.throws(() => cleanupStorage(guarded, null, row.id, row.revision),
        (error: unknown) => error instanceof ConfigError && error.code === 'configuration_conflict');
    assert.equal(fs.readFileSync(unknown, 'utf8'), 'independent file\n');
    const pending = exactRow(service, row.id);
    assert.deepEqual(pending.reasons, ['unreadable']);
    assert.equal(pending.removable, false);
    removeTree(unknown);
    assert.equal(fs.existsSync(unknown), false);
    assert.deepEqual(snapshot(root), original);
    assert.deepEqual(snapshot(configDir), originalConfig);
    assert.throws(() => cleanupStorage(service, null, '../foreign', row.revision),
        (error: unknown) => error instanceof ConfigError && error.code === 'invalid_request');
});

test('[storage-cleanup-recovery] an active file checkpoint protects its ordinary backup and an unreadable journal blocks cleanup', t => {
    const { configDir, service, io } = fixture(t);
    const original = Buffer.from('{}\n'), changed = Buffer.from('{"version":2}\n');
    const backup = saveDisplayBackup(service, original);
    const initial = exactRow(service, 'legacy:' + basename(backup));
    const physical = roleRelative('display', 'legacy');
    const backupPath = roleRelative('backups', 'legacy') + '/' + basename(backup);
    save(join(configDir, physical), changed);
    const journal: FileJournal = {
        ...base(configDir, 'config-save', 'files'), kind: 'files', backup: backupPath,
        phase: 'applying', progress: 1,
        entries: [{ path: physical, snapshot: backupPath + '/' + FILE_RULES.display.path + '.before',
            before: hash(original), after: hash(changed), mode: process.platform === 'win32' ? null : 0o600 }],
    };
    persist(journal);
    const review = storageInventory(service, null);
    const row = review.rows.find(entry => entry.id === initial.id)!;
    assert.equal(row.removable, false);
    assert.deepEqual(row.references, [journal.id]);
    assert.ok(row.reasons.includes('pending'));
    assert.equal(review.recovery[0]?.kind, 'file');
    assert.deepEqual(review.recovery[0]?.reasons, ['running']);
    assert.equal(review.recovery[0]?.blocked, true);
    assert.deepEqual(review.recovery[0]?.args, []);

    // The PID is still in use but no longer matches the journal identity.
    persist({ ...journal, process: { ...journal.process, token: journal.process.token + '-old' } });
    const stopped = storageInventory(service, null).recovery[0]!;
    assert.equal(stopped.blocked, false);
    assert.deepEqual(stopped.args, ['recover', '--config-dir', configDir, '--dry-run']);
    const malformed = join(configDir, roleRelative('transactions', 'legacy'), 'unreadable.json');
    save(malformed, 'invalid JSON');
    const unsafe = storageInventory(service, null);
    assert.ok(unsafe.incomplete);
    assert.ok(unsafe.recovery.some(item => item.kind === 'unknown' && item.blocked && !item.args.length));
    const before = snapshot(configDir);
    assert.throws(() => cleanupStorage(service, null, initial.id, initial.revision),
        (error: unknown) => error instanceof ConfigError && error.code === 'configuration_conflict');
    assert.deepEqual(snapshot(configDir), before);
    assert.deepEqual(io.read(join(configDir, physical)), changed);
});

test('[storage-cleanup-package-reference] completed package evidence can still retain an ordinary backup without a selected prefix', t => {
    const { configDir, service } = fixture(t);
    const backup = saveDisplayBackup(service);
    const initial = exactRow(service, 'legacy:' + basename(backup));
    const prefix = join(configDir, 'fixture-prefix');
    fs.mkdirSync(prefix, { mode: 0o700 });
    const operation = startOperation(configDir, prefix, '3.18.0', 'https://registry.npmjs.org', null);
    operation.results = { package: true, integration: true,
        integration_progress: { backups: [backup], files: [], plugins: [] } };
    finishOperation(operation);

    const protectedBackup = exactRow(service, initial.id);
    assert.equal(protectedBackup.removable, false);
    assert.deepEqual(protectedBackup.references, [operation.id]);
    assert.ok(protectedBackup.reasons.includes('referenced'));
    const before = snapshot(configDir);
    assert.throws(() => cleanupStorage(service, null, initial.id, initial.revision),
        (error: unknown) => error instanceof ConfigError && error.code === 'configuration_conflict');
    assert.deepEqual(snapshot(configDir), before);
    const id = 'pkg-00000000-0000-4000-8000-000000000001';
    const folder = join(configDir, roleRelative('package-state', 'legacy'), 'transactions', id);
    assert.equal(storageInventory(service, null, 0, id).absent_id, id);
    save(join(folder, 'operation.json'), 'unknown retained material');
    const displaced = storageInventory(service, null, 0, id);
    assert.equal(displaced.total, 0);
    assert.equal(displaced.absent_id, undefined, 'an existing but unrecognized package folder is not an absence proof');
});
