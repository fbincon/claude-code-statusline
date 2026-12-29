import type { StorageEntry } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { graphemes } from '../unicode/index.js';
import type { EditorLine } from './hints.js';
import type { PackageCommand, PackageManager, PackagePage } from './package-manager.js';
import { packageCanChangeStorage } from './package-manager.js';
import { actionableStorage, changedBackupFiles, selectedStorage, STORAGE_ROWS_PER_PAGE, type StoragePage } from './storage-manager.js';
import { recoveryCommand, restoreAction, storageAge, storageBytes, storageKind, storageReason, storageRole } from './storage-format.js';

const titles: Record<StoragePage, string> = {
    storage: 'open', 'storage-item': 'item_title', 'storage-restore': 'restore_title', 'storage-cleanup': 'cleanup_title',
};

export const STORAGE_NATIVE_ROWS = 24;
const MAX_NATIVE_LINE_UNITS = 192;

export function isStoragePage(page: PackagePage): page is StoragePage {
    return Object.hasOwn(titles, page);
}

export function storagePageTitle(page: PackagePage, language: Language): string | null {
    return isStoragePage(page) ? t('storage.ui.' + titles[page], language) : null;
}

/** Control serialized text independently of cell width, including dense
 * graphemes and terminals tall enough to expose hundreds of detail lines. */
export function nativeStorageLines(line: EditorLine, summary = false): EditorLine[] {
    if (line.text.length <= MAX_NATIVE_LINE_UNITS) return [line];
    const fragments: EditorLine[] = [];
    let buffer = '';
    for (const cluster of graphemes(line.text)) {
        const value = cluster.length < MAX_NATIVE_LINE_UNITS ? cluster : '…';
        if (buffer.length + value.length >= MAX_NATIVE_LINE_UNITS) {
            if (summary) {
                return [{ ...line, text: buffer + '…', keys: line.keys?.filter(key => key.end <= buffer.length) }];
            }
            fragments.push({ text: buffer });
            buffer = '';
        }
        buffer += value;
    }
    if (buffer) fragments.push({ text: buffer });
    return fragments;
}

export interface StorageLine {
    key: string;
    text: string;
    command?: PackageCommand;
    fact?: true;
    singleLine?: true;
}

export function storageRows(view: PackageManager, language: Language): StorageLine[] {
    const state = view.storage, rows: StorageLine[] = [];
    const tr = (key: string, params: Record<string, unknown> = {}) => t('storage.ui.' + key, language, params);
    const add = (key: string, text: string) => rows.push({ key, text });
    const fact = (key: string, text: string) => rows.push({ key, text, fact: true });
    const command = (key: string, text: string, action: PackageCommand) => rows.push({ key, text, command: action });
    const cancel = () => command('confirm-cancel', t('ui.hints.cancel', language), { kind: 'back' });
    const allowed = packageCanChangeStorage(view);

    function item(entry: StorageEntry): void {
        fact('storage-name', tr('item', { name: entry.name, kind: storageKind(entry.kind, language) }));
        fact('storage-path', tr('path', { path: entry.path }));
        fact('storage-owner', tr('owner', { path: entry.owner }));
        add('storage-item-size', tr('item_size', { size: storageBytes(entry.bytes, language) }));
        add('storage-age', tr('age', { age: storageAge(entry.created_at, language) }));
        for (const [index, reference] of entry.references.entries())
            add('storage-reference:' + index, tr('reference', { value: reference }));
        for (const [index, reason] of entry.reasons.entries())
            add('storage-reason:' + index, tr('protected', { reason: storageReason(reason, language) }));
    }

    if (view.mode === 'storage') {
        const inventory = state.inventory;
        if (state.pending) command('storage-verify', tr('verify'), { kind: 'effect', effect: 'storage-verify' });
        if (state.reviewDraft) add('storage-retained-draft', tr('draft_retained'));
        if (state.reopenEditor) add('storage-reopen-editor', storageReason('editor_reopen', language));
        if (state.receipt?.backup_dir)
            add('storage-receipt-backup', tr('receipt_backup', { path: state.receipt.backup_dir }));
        if (!inventory) return rows;
        add('storage-summary', tr('capacity', { total: storageBytes(inventory.total_bytes, language),
            reclaimable: storageBytes(inventory.reclaimable_bytes, language) }));
        add('storage-config', tr('config', { path: inventory.config_dir }));
        if (inventory.prefix) add('storage-prefix', tr('prefix', { path: inventory.prefix }));
        if (inventory.incomplete) add('storage-incomplete', tr('incomplete'));
        for (const [index, recovery] of inventory.recovery.entries()) {
            add('storage-recovery:' + index, tr(recovery.blocked ? 'recovery_blocked' : 'recovery_pending', { id: recovery.id }));
            for (const [reasonIndex, reason] of recovery.reasons.entries())
                add('storage-recovery-reason:' + index + ':' + reasonIndex, storageReason(reason, language));
            if (recovery.args.length) add('storage-recovery-command:' + index, recoveryCommand(recovery.args));
        }
        if (!inventory.rows.length) add('storage-empty', tr('empty'));
        for (const entry of inventory.rows) {
            const label = tr('item', { name: entry.name, kind: storageKind(entry.kind, language) });
            rows.push({ key: 'storage-item:' + entry.id, text: label, singleLine: true,
                command: { kind: 'storage-item', id: entry.id } });
        }
        if (inventory.offset > 0) command('previous-page', tr('previous_page'),
            { kind: 'page', offset: Math.max(0, inventory.offset - STORAGE_ROWS_PER_PAGE) });
        if (inventory.offset + STORAGE_ROWS_PER_PAGE < inventory.total) command('next-page', tr('next_page'),
            { kind: 'page', offset: inventory.offset + STORAGE_ROWS_PER_PAGE });
        return rows;
    }

    const entry = selectedStorage(state), actionable = actionableStorage(state);
    if (view.mode === 'storage-item') {
        if (entry) item(entry);
        command('storage-back', t('ui.hints.back', language), { kind: 'back' });
        if (allowed && actionable?.restorable)
            command('storage-review-restore', tr('review_restore'), { kind: 'effect', effect: 'storage-review-restore' });
        if (allowed && actionable?.removable)
            command('storage-review-cleanup', tr('review_cleanup'), { kind: 'effect', effect: 'storage-cleanup' });
        return rows;
    }
    if (view.mode === 'storage-cleanup') {
        if (entry) item(entry);
        add('storage-cleanup-scope', tr('cleanup_scope'));
        cancel();
        if (allowed && actionable?.removable)
            command('storage-confirm-cleanup', tr('confirm_cleanup'), { kind: 'effect', effect: 'storage-cleanup' });
        return rows;
    }
    const review = state.restore;
    if (!review) { cancel(); return rows; }
    fact('storage-restore-config', tr('config', { path: review.config_dir }));
    fact('storage-restore-backup', tr('restore_backup', { name: entry?.name ?? review.id }));
    if (!changedBackupFiles(review).length) add('storage-no-changes', tr('no_changes'));
    if (state.dirtyDraft) add('storage-draft-decision', tr('draft_decision'));
    for (const [index, file] of review.files.entries()) {
        const role = storageRole(file.role, language), action = restoreAction(file.action, language);
        add('storage-file:' + index, tr('restore_file', { role, action, path: file.path,
            state: tr(file.state === 'absent' ? 'state_absent' : 'state_before') }));
        if (file.fields.length) add('storage-fields:' + index, tr('fields', { names: file.fields.join(', ') }));
        if (!['preserve', 'unchanged'].includes(file.action)) add('storage-revisions:' + index, tr('revisions', {
            current: file.current ?? tr('absent'), proposed: file.proposed ?? tr('absent'),
        }));
    }
    if (review.preserved_count)
        add('storage-preserved-count', tr('preserved_count', { count: review.preserved_count }));
    for (const [index, warning] of review.warnings.entries())
        add('storage-warning:' + index, storageReason(warning, language));
    cancel();
    if (allowed && actionable?.restorable && !state.saveLocked && changedBackupFiles(review).length) {
        if (state.dirtyDraft) {
            command('storage-save-draft', tr('save_draft'), { kind: 'effect', effect: 'storage-save-draft' });
            command('storage-export-draft', tr('export_draft'), { kind: 'input', field: 'export_path' });
            command('storage-confirm-restore', tr('confirm_keep_draft'), { kind: 'effect', effect: 'storage-restore-keep-draft' });
        } else command('storage-confirm-restore', tr('confirm_restore'), { kind: 'effect', effect: 'storage-restore' });
    }
    return rows;
}
