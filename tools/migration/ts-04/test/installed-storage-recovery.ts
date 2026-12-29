import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { BackupRestoreReview, StorageActionResult, StorageEntry, StorageInventory } from '@fbincon/statusline-core/contracts/storage';
import { storageRecoveryFixture } from '../../../acceptance/editor-usability/storage-recovery-fixture.js';
import { snapshot } from '../../../acceptance/editor-usability/terminal.js';
import { invokeInstalled, runInstalled, type InstalledCommandFixture } from '../../../acceptance/installed-commands.js';

export function installedStorageRecovery(installed: InstalledCommandFixture, config: string) {
    const run = (args: string[], input?: string) => runInstalled(installed, args, config, input);
    const fixture = storageRecoveryFixture(config, run);
    const args = (...options: string[]) => ['storage', ...options, '--config-dir', config, '--json'];
    const read = <R>(...options: string[]): R => JSON.parse(run(args(...options)));
    const refusal = (options: string[], key: string) => {
        const result = invokeInstalled(installed, args(...options), config);
        assert.equal(result.error, undefined);
        assert.equal(result.status, 2, result.stdout + result.stderr);
        const error = JSON.parse(result.stdout).error;
        assert.equal(error.code, 'configuration_conflict');
        assert.equal(error.localization.key, key);
        return error.code as string;
    };
    const backup = fixture.backup.id, cache = fixture.cache.id;
    const preview = () => read<BackupRestoreReview>('restore', backup, '--dry-run');
    const apply = (revision: string) => ['restore', backup, '--apply', '--expected-revision', revision];
    const reviewCleanup = () => read<StorageEntry>('cleanup', cache, '--dry-run');
    const remove = (revision: string) => ['cleanup', cache, '--apply', '--expected-revision', revision];

    const initial = fixture.state();
    const inventory = read<StorageInventory>('--id', cache);
    assert.equal(inventory.config_dir, config);
    assert.equal(inventory.total, 1);
    assert.deepEqual(inventory.rows, [fixture.cache]);
    assert(fixture.cache.bytes !== null && inventory.reclaimable_bytes >= fixture.cache.bytes);
    assert(inventory.total_bytes >= inventory.reclaimable_bytes);
    const staleRestore = preview();
    assert.equal(staleRestore.files.find(file => file.role === 'display')?.action, 'replace');
    assert.deepEqual(fixture.state(), initial, 'The installation inventory and restore preview are read-only');

    fixture.setTheme('ocean');
    const concurrent = fixture.state();
    const restoreRefusal = refusal(apply(staleRestore.revision), 'storage.restore.changed');
    assert.deepEqual(fixture.state(), concurrent, 'The stale CLI restore changed the installation');
    const current = preview();
    assert.notEqual(current.revision, staleRestore.revision);
    const restored = read<StorageActionResult>(...apply(current.revision));
    assert.equal(restored.action, 'restore');
    assert.equal(restored.id, backup);
    assert.equal(restored.changed, true);
    assert(restored.backup_dir);
    const afterRestore = fixture.state();
    assert.deepEqual(afterRestore.display, fixture.original);
    assert.deepEqual(afterRestore.originalBackup, initial.originalBackup);
    assert.equal(afterRestore.backups.length, concurrent.backups.length + 1);
    assert.deepEqual(snapshot(join(restored.backup_dir, fixture.beforeName))?.bytes, concurrent.display?.bytes);
    fixture.unchangedFiles();
    const noChange = preview();
    assert.equal(noChange.files.find(file => file.role === 'display')?.action, 'unchanged');
    assert.deepEqual(read<StorageActionResult>(...apply(noChange.revision)), {
        version: 1, action: 'restore', id: backup, changed: false, backup_dir: null,
    });
    assert.deepEqual(fixture.state(), afterRestore, 'Reapplying the restored state must not create another backup');

    const staleCleanup = reviewCleanup();
    assert.deepEqual(staleCleanup, fixture.cache);
    const foreign = read<StorageEntry>('cleanup', fixture.foreign.id, '--dry-run');
    assert.deepEqual(foreign, fixture.foreign);
    const protectedRefusal = refusal(['cleanup', foreign.id, '--apply', '--expected-revision', foreign.revision], 'storage.error.protected');
    assert.deepEqual(fixture.state(), afterRestore, 'The cleanup preview is read-only');
    fixture.writeCache(1);
    const changedCache = fixture.state();
    const cleanupRefusal = refusal(remove(staleCleanup.revision), 'storage.error.conflict');
    assert.deepEqual(fixture.state(), changedCache, 'The stale CLI cleanup removed the replaced cache');
    const reviewedCleanup = reviewCleanup();
    assert.notEqual(reviewedCleanup.revision, staleCleanup.revision);
    assert.deepEqual(read<StorageActionResult>(...remove(reviewedCleanup.revision)), {
        version: 1, action: 'cleanup', id: cache, changed: true, backup_dir: null,
    });
    assert.equal(read<StorageInventory>('--id', cache).total, 0);
    refusal(remove(reviewedCleanup.revision), 'storage.error.conflict');
    assert.deepEqual(fixture.state(), { ...changedCache, cache: null });

    return { layout: backup.startsWith('current:') ? 'current' : 'legacy', restore_refusal: restoreRefusal,
        cleanup_refusal: cleanupRefusal, protected_refusal: protectedRefusal,
        reviewed_bytes: inventory.total_bytes, reclaimable_bytes: inventory.reclaimable_bytes,
        restore_preserved_other_files: true, repeat_restore_without_backup: true, selected_cache_removed: true };
}
