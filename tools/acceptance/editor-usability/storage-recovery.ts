import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { BackupRestoreReview, StorageActionResult, StorageEntry, StorageInventory } from '@fbincon/statusline-core/contracts/storage';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { sha256 } from '../../build/files.js';
import type { StorageRecoveryFixture } from './storage-recovery-fixture.js';
import { back, captureWhen, down, enter, home, snapshot, type EditorJourney } from './terminal.js';

// A single-item verification can complete without replacing the visible page.
function currentPage(j: EditorJourney, after = 0): StorageInventory | undefined {
    return j.requests().slice(after).findLast(event => event.operation === 'storage_inventory' &&
        !event.payload?.id && event.phase === 'complete' && event.status === 0)?.result;
}

async function visibleInventory(j: EditorJourney, after = 0) {
    await j.until(screen => {
        const page = currentPage(j, after);
        return !!page?.rows.some(row => screen.includes(row.name.slice(0, 18)));
    }, 'a refreshed inventory page is visible');
}

function focused(j: EditorJourney, label: string): boolean {
    return j.selected(label) || j.read().split('\n').some(line => line.includes('›') && line.includes(label));
}

async function seek(j: EditorJourney, label: string, limit = 40, hasFocus = () => focused(j, label)): Promise<void> {
    if (hasFocus()) return;
    await j.key(home, 'start of the visible choices');
    for (let index = 0; index < limit && !hasFocus(); index++) await j.key(down, 'find ' + label);
    await j.until(hasFocus, label + ' has focus');
}

async function openEntry(j: EditorJourney, fixture: StorageRecoveryFixture, entry: StorageEntry): Promise<void> {
    const label = entry.kind === 'cache' ? entry.name.slice(0, 24) : entry.name;
    const hasFocus = () => j.read().split('\n').some(line => {
        const start = line.indexOf(label);
        // Two real backups made in the same second can differ only by the
        // numeric suffix. Do not match the requested backup as a substring.
        return line.includes('›') && start >= 0 &&
            (entry.kind === 'cache' || !/[\p{L}\p{N}_-]/u.test(line.charAt(start + label.length)));
    });
    const { offset } = fixture.locate(entry.path, currentPage(j)?.prefix);
    for (let step = 0; step < 8; step++) {
        const current = currentPage(j);
        assert(current, 'The editor has not read the inventory');
        if (current.offset === offset) {
            await seek(j, label, 64, hasFocus);
            await j.key(enter, 'open ' + label);
            return;
        }
        const direction = t('storage.ui.' + (current.offset < offset ? 'next_page' : 'previous_page'), j.language);
        await seek(j, direction);
        await j.key(enter, direction);
        await j.until(() => currentPage(j)?.offset !== current.offset, direction + ' displayed a new inventory page');
    }
    throw new Error('Could not find the reviewed inventory record ' + label);
}

export async function storageRecoveryJourney(j: EditorJourney, fixture: StorageRecoveryFixture): Promise<void> {
    const tr = (key: string) => t(key, j.language);
    const title = tr('native.ui.client.draw.configure_status_line');
    const packageEntry = tr('settings.package-management'), storageEntry = tr('storage.ui.open');
    const cancel = tr('ui.hints.cancel');
    const initial = fixture.state();
    const beforeReview = fixture.restoreReview();
    const lastWrite = (operation: string) => j.requests().findLast(event => event.operation === operation && event.phase === 'complete');

    const openAction = async (entry: StorageEntry, label: string, confirm: string) => {
        await openEntry(j, fixture, entry);
        await seek(j, label);
        await j.key(enter, label);
        await j.until(screen => screen.includes(confirm) && focused(j, cancel), 'the completed confirmation starts on Cancel');
    };
    const reviewedBackup = () => {
        const result = lastWrite('backup_review')?.result as BackupRestoreReview | undefined;
        assert(result);
        assert.equal(result.id, fixture.backup.id);
        return result;
    };
    const confirmAction = async (label: string, operation: string, entry: StorageEntry, revision: string, status: number) => {
        const start = j.requestCount(operation);
        // Home and End page through the facts in confirmation views. Down
        // moves the choice independently of that scroll position.
        for (let step = 0; step < 10 && !focused(j, label); step++) await j.key(down, 'select ' + label);
        await j.until(() => focused(j, label), label + ' has focus');
        await j.key(enter, label);
        await j.until(() => j.requestCount(operation) === start + 1 && lastWrite(operation)?.status === status,
            operation + ' completed with status ' + status);
        const submitted = j.requests().findLast(event => event.operation === operation && event.phase === 'request');
        assert(submitted?.payload);
        assert.equal(submitted.payload.id, entry.id);
        assert.equal(submitted.payload.revision, revision, 'The editor commits only the revision the user reviewed');
        const reply = lastWrite(operation)!;
        const completed = j.requests().findLastIndex(event => event.operation === operation && event.phase === 'complete');
        await visibleInventory(j, completed + 1);
        return reply;
    };
    const cancelAction = async (operation: string, action: string) => {
        const before = fixture.state(), requests = j.requestCount(operation);
        await j.key(enter, 'accept the default cancellation');
        await j.until(() => focused(j, action), 'focus returned to the action that opened the confirmation');
        assert.equal(j.requestCount(operation), requests, 'Cancellation must not request execution');
        assert.deepEqual(fixture.state(), before, 'Cancellation must preserve the files, permissions and backups');
        await j.key(back, 'return to the inventory');
    };

    await j.key(j.external ? '\x04' : 'd', 'duplicate the selected component as an unsaved edit');
    await captureWhen(j, 'unsaved-draft', title + ' *');
    assert.deepEqual(fixture.state(), initial);
    await j.key(j.external ? '\t\t\t' : '4', 'open settings');
    await seek(j, packageEntry, 70);
    await j.key(enter, 'open Version and installation');
    await seek(j, storageEntry);
    await j.key(enter, 'open Backups and storage');
    await visibleInventory(j);

    const reviewRestore = tr('storage.ui.review_restore'), keepAndRestore = tr('storage.ui.confirm_keep_draft');
    await openAction(fixture.backup, reviewRestore, keepAndRestore);
    j.frame('restore-cancel-focused');
    await cancelAction('backup_restore', reviewRestore);
    assert.deepEqual(fixture.state(), initial);

    await openAction(fixture.backup, reviewRestore, keepAndRestore);
    const oldReview = reviewedBackup();
    fixture.setTheme('ocean');
    const concurrent = fixture.state();
    assert.notDeepEqual(concurrent.display, initial.display, 'The independent installed CLI wrote a new display');
    assert.equal(concurrent.backups.length, initial.backups.length + 1);
    const staleRestore = await confirmAction(keepAndRestore, 'backup_restore', fixture.backup, oldReview.revision, 2);
    assert.equal(staleRestore.error_code, 'configuration_conflict');
    await captureWhen(j, 'restore-refused', tr('storage.ui.changed'));
    assert.deepEqual(fixture.state(), concurrent, 'The stale restore must preserve the independently saved configuration');

    const refreshed = fixture.restoreReview();
    assert.notEqual(refreshed.revision, beforeReview.revision);
    await openAction(fixture.backup, reviewRestore, keepAndRestore);
    const nextReview = reviewedBackup();
    assert.notEqual(nextReview.revision, oldReview.revision);
    const restored = (await confirmAction(keepAndRestore, 'backup_restore', fixture.backup, nextReview.revision, 0)).result as StorageActionResult;
    assert.equal(restored.action, 'restore');
    assert.equal(restored.id, fixture.backup.id);
    assert.equal(restored.changed, true);
    assert(restored.backup_dir);
    const afterRestore = fixture.state();
    assert.deepEqual(afterRestore.display, fixture.original, 'Restore must publish the original display bytes and mode');
    assert.deepEqual(afterRestore.originalBackup, concurrent.originalBackup);
    assert.deepEqual(snapshot(join(restored.backup_dir, fixture.beforeName))?.bytes, concurrent.display?.bytes);
    assert.equal(afterRestore.backups.length, concurrent.backups.length + 1);
    fixture.unchangedFiles();
    await captureWhen(j, 'restored', tr('storage.ui.restored'));

    if (j.external) j.resize(64, 18);
    const reviewCleanup = tr('storage.ui.review_cleanup'), remove = tr('storage.ui.confirm_cleanup');
    await openAction(fixture.cache, reviewCleanup, remove);
    j.frame('cache-cancel-focused');
    await cancelAction('storage_cleanup', reviewCleanup);

    await openAction(fixture.cache, reviewCleanup, remove);
    const firstCacheRevision = fixture.locate(fixture.cache.path).row.revision;
    fixture.writeCache(1);
    const changedCache = fixture.state();
    assert(changedCache.cache);
    assert.notDeepEqual(changedCache.cache.bytes, afterRestore.cache?.bytes);
    const staleCleanup = await confirmAction(remove, 'storage_cleanup', fixture.cache, firstCacheRevision, 2);
    assert.equal(staleCleanup.error_code, 'configuration_conflict');
    await captureWhen(j, 'cleanup-refused', tr('storage.ui.changed'));
    assert.deepEqual(fixture.state(), changedCache, 'The stale cleanup must keep the replaced cache');

    await openAction(fixture.cache, reviewCleanup, remove);
    const nextCacheRevision = fixture.locate(fixture.cache.path).row.revision;
    assert.notEqual(nextCacheRevision, firstCacheRevision);
    const cleaned = (await confirmAction(remove, 'storage_cleanup', fixture.cache, nextCacheRevision, 0)).result as StorageActionResult;
    assert.equal(cleaned.action, 'cleanup');
    assert.equal(cleaned.id, fixture.cache.id);
    assert.equal(cleaned.changed, true);
    await captureWhen(j, 'cache-removed', tr('storage.ui.removed'));
    assert.deepEqual(fixture.state(), { ...changedCache, cache: null }, 'Cleanup must physically delete only the reviewed cache');
    fixture.unchangedFiles();

    await j.key(back, 'return to the installation manager');
    await j.until(() => focused(j, storageEntry), 'the storage entry regained focus');
    await j.key(back, 'return to the draft after the installation change');
    await captureWhen(j, 'draft-comparison', tr('history.title'), tr('history.comparison.1'));
    await j.key(back, 'keep the draft and close the comparison');
    // The settings footer also names the history shortcut after the panel closes.
    await j.until(screen => focused(j, packageEntry) && screen.includes(title + ' *'),
        'focus returned to Version and installation with the original draft');
    await captureWhen(j, 'draft-retained', title + ' *');
    assert.equal(j.requestCount('apply'), 0, 'Managing stored data cannot implicitly save the display draft');

    if (j.external) {
        await j.key('\x1b', 'review closing the retained draft');
        await j.until(screen => screen.includes(tr('ui.exit.unsaved')) && j.selected(tr('ui.exit.keep')), 'keep editing is selected');
        await j.key(down, 'choose to discard the acceptance draft');
        await j.key(enter, 'discard and close the external editor');
    } else {
        await j.key('q', 'review closing the retained Native draft');
        await captureWhen(j, 'close-review', tr('native.close.title'), tr('native.close.loss.display'));
        await j.key('d', 'discard and close the Native editor');
        await j.until(screen => !screen.includes(title) && screen.includes('❯'), 'the Native editor closed to the host prompt');
    }
    assert.deepEqual(fixture.state(), { ...changedCache, cache: null });
    j.evidence('storage-recovery', {
        backup: fixture.backup.id, cache: fixture.cache.id, initial_revision: beforeReview.revision, reviewed_revision: refreshed.revision,
        cancelled: ['backup_restore', 'storage_cleanup'], conflicts: [staleRestore.error_code, staleCleanup.error_code],
        restored_sha256: sha256(fixture.original.bytes), restored_mode: fixture.original.mode,
        rollback_backup: restored.backup_dir, cache_replaced_before_review: true, selected_cache_removed: true,
        unrelated_files_preserved: true, configuration_draft_saved: false,
    });
}
