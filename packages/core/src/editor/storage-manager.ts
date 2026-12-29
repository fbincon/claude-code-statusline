import type {
    BackupRestoreReview, ReadResult, StorageActionResult, StorageEntry, StorageInventory,
} from '../contracts/ui.js';
import { STORAGE_PAGE_SIZE } from '../contracts/ui.js';
import { text } from '../i18n/messages.js';
import { BackendError } from './backend.js';
import { configurationIdentity, openChanges, performChanges } from './change-review.js';
import type { Editor } from './draft.js';
import type { PackageBackend } from './package-manager.js';

export const STORAGE_ROWS_PER_PAGE = STORAGE_PAGE_SIZE;
export type StoragePage = 'storage' | 'storage-item' | 'storage-restore' | 'storage-cleanup';
export type StorageEffect = 'storage-read' | 'storage-read-item' | 'storage-review-restore' | 'storage-restore' |
    'storage-restore-keep-draft' | 'storage-save-draft' | 'storage-cleanup' | 'storage-verify';

interface CleanupAction {
    action: 'cleanup';
    id: string;
    configDir: string;
    prefix: string | null;
    revision: string;
}
interface RestoreAction {
    action: 'restore';
    review: BackupRestoreReview;
}
export type StorageAction = CleanupAction | RestoreAction;

interface StorageSelection {
    page: StorageInventory;
    listed: StorageEntry;
    reviewed: StorageEntry | null;
}

export interface StorageManager {
    inventory: StorageInventory | null;
    offset: number;
    selection: StorageSelection | null;
    restore: BackupRestoreReview | null;
    pending: StorageAction | null;
    receipt: StorageActionResult | null;
    reopenEditor: boolean;
    dirtyDraft: boolean;
    saveLocked: boolean;
    reviewDraft: boolean;
    missingProfile: boolean;
    exportPath: string;
}

export function storageManager(): StorageManager {
    return { inventory: null, offset: 0, selection: null, restore: null, pending: null, receipt: null,
        reopenEditor: false, dirtyDraft: false, saveLocked: false, reviewDraft: false, missingProfile: false,
        exportPath: 'statusline-before-restore.json' };
}

const pendingByEditor = new WeakMap<Editor, StorageAction>();

/** Closing a manager in this editor does not forget an ambiguous write. */
export function restorePendingStorage(manager: StorageManager, editor?: Editor): void {
    if (!editor || manager.pending) return;
    manager.pending = pendingByEditor.get(editor) ?? null;
    if (manager.pending?.action === 'restore') manager.reviewDraft = true;
}

export function setPendingStorage(manager: StorageManager, action: StorageAction | null, editor?: Editor): void {
    const previous = manager.pending;
    manager.pending = action;
    if (!editor) return;
    if (action) pendingByEditor.set(editor, action);
    else if (pendingByEditor.get(editor) === previous) pendingByEditor.delete(editor);
}

export const storageNeedsReview = (entry: StorageEntry | null): boolean =>
    entry?.reasons.includes('review_required') ?? false;

export function selectStorage(manager: StorageManager, id: string): StorageEntry | null {
    const page = manager.inventory, listed = page?.rows.find(row => row.id === id);
    if (!page || !listed) return null;
    manager.selection = { page, listed, reviewed: null };
    manager.restore = null;
    return listed;
}

export function selectedStorage(manager: StorageManager): StorageEntry | null {
    const selection = manager.selection;
    if (!selection || manager.inventory !== selection.page) return null;
    return selection.reviewed ?? selection.listed;
}

export function actionableStorage(manager: StorageManager): StorageEntry | null {
    const item = selectedStorage(manager);
    return storageNeedsReview(item) ? null : item;
}

/** An exact lookup verifies the listed target without replacing its containing page. */
export async function reviewStorageItem(manager: StorageManager, backend: PackageBackend, current: () => boolean): Promise<void> {
    const selection = manager.selection;
    if (!selection || manager.inventory !== selection.page || !storageNeedsReview(selection.listed)) throw storageChanged();
    const { page, listed } = selection;
    const result = await backend.request('storage_inventory', { prefix: page.prefix, offset: 0, id: listed.id });
    if (!current()) return;
    const item = result.rows[0];
    if (manager.selection !== selection || manager.inventory !== page ||
        result.config_dir !== page.config_dir || result.prefix !== page.prefix || result.offset !== 0 ||
        result.total !== 1 || result.rows.length !== 1 || !item || item.id !== listed.id ||
        item.path !== listed.path || item.owner !== listed.owner || item.kind !== listed.kind || storageNeedsReview(item))
        throw storageChanged();
    selection.reviewed = item;
}

export function lastStorageOffset(total: number): number {
    return Math.max(0, Math.floor((total - 1) / STORAGE_ROWS_PER_PAGE) * STORAGE_ROWS_PER_PAGE);
}

export async function readStorage(backend: PackageBackend, prefix: string | null, offset: number): Promise<StorageInventory> {
    const page = await backend.request('storage_inventory', { prefix, offset });
    const last = lastStorageOffset(page.total);
    return page.offset > last ? backend.request('storage_inventory', { prefix, offset: last }) : page;
}

export function receiveStorage(manager: StorageManager, storage: StorageInventory): void {
    manager.inventory = storage;
    manager.offset = storage.offset;
    manager.selection = null;
    manager.restore = null;
}

export async function readStorageBackup(manager: StorageManager, backend: PackageBackend): Promise<BackupRestoreReview> {
    const page = manager.inventory, item = actionableStorage(manager);
    if (!page || !item?.restorable || manager.pending) throw storageChanged();
    const review = await backend.request('backup_review', { id: item.id });
    if (manager.inventory !== page || actionableStorage(manager) !== item ||
        review.id !== item.id || review.config_dir !== page.config_dir) throw storageChanged();
    return review;
}

export const changedBackupFiles = (review: BackupRestoreReview) =>
    review.files.filter(file => !['unchanged', 'preserve'].includes(file.action));

export function restoreAffectsDraft(review: BackupRestoreReview, editor: Editor | undefined): boolean {
    return !!editor?.modified && changedBackupFiles(review).some(file =>
        ['display', 'profiles', 'settings', 'agent-route'].includes(file.role));
}

export function storageAction(manager: StorageManager, action: StorageAction['action']): StorageAction {
    const selected = actionableStorage(manager);
    if (manager.pending || !selected || !manager.inventory) throw storageChanged();
    const { inventory, restore } = manager;
    if (action === 'restore' && restore && restore.id === selected.id && selected.restorable && changedBackupFiles(restore).length)
        return { action, review: restore };
    if (action === 'cleanup' && selected.removable)
        return { action, id: selected.id, configDir: inventory.config_dir, prefix: inventory.prefix, revision: selected.revision };
    throw storageChanged();
}

export async function applyStorage(backend: PackageBackend, action: StorageAction): Promise<StorageActionResult> {
    const id = action.action === 'restore' ? action.review.id : action.id;
    const result = action.action === 'restore'
        ? await backend.request('backup_restore', { id, revision: action.review.revision })
        : await backend.request('storage_cleanup', { prefix: action.prefix, id, revision: action.revision });
    if (result.id !== id || result.action !== action.action)
        throw new BackendError('invalid_backend_result', text('storage.ui.unknown'));
    return result;
}

export function storageChanged(): BackendError {
    return new BackendError('configuration_conflict', text('storage.ui.changed'));
}

/** These errors are returned before the mutation. I/O failures may leave work in progress. */
export function storageApplyRefused(error: unknown): boolean {
    return error instanceof BackendError && [
        'arguments', 'invalid_request', 'unsupported_operation', 'unsupported_protocol', 'configuration_conflict', 'conflict',
    ].includes(error.code);
}

/** A readback describes the saved state, independently of which process changed it. */
export async function verifyStorage(backend: PackageBackend, action: StorageAction): Promise<'matches' | 'differs' | 'unknown'> {
    if (action.action === 'restore') {
        const reviewed = action.review;
        const saved = await backend.request('backup_review', { id: reviewed.id });
        if (saved.id !== reviewed.id || saved.config_dir !== reviewed.config_dir) return 'unknown';
        const intended = changedBackupFiles(reviewed);
        const observed = intended.map(file => saved.files.find(candidate => candidate.role === file.role && candidate.path === file.path));
        if (observed.some(file => !file)) return 'unknown';
        return intended.every((file, index) => observed[index]!.current === file.proposed) ? 'matches' : 'differs';
    }
    const observed = await backend.request('storage_inventory', { prefix: action.prefix, offset: 0, id: action.id });
    if (observed.config_dir !== action.configDir || observed.prefix !== action.prefix || observed.offset !== 0) return 'unknown';
    if (observed.total === 0 && !observed.rows.length) {
        if (observed.absent_id !== undefined) return observed.absent_id === action.id ? 'matches' : 'unknown';
        return observed.incomplete ? 'unknown' : 'matches';
    }
    return observed.total === 1 && observed.rows[0]?.id === action.id && !observed.recovery.length ? 'differs' : 'unknown';
}

function readEditorTarget(backend: PackageBackend, baseline: ReadResult) {
    return backend.request('read', baseline.configuration ? { target: baseline.configuration.target } : {});
}

/** Preserve a changed draft's original revision so only a reviewed adoption can replace it. */
export async function refreshRestoredEditor(manager: StorageManager, backend: PackageBackend, editor: Editor | undefined,
    current: () => boolean): Promise<void> {
    if (!editor) return;
    const baseline = editor.baseline, generation = editor.mutationGeneration;
    try {
        const saved = await readEditorTarget(backend, baseline);
        if (!current() || editor.mutationGeneration !== generation || editor.baseline !== baseline) return;
        manager.missingProfile = false;
        if (saved.revision === baseline.revision) {
            manager.reviewDraft = false;
            return;
        }
        manager.reviewDraft = editor.modified || editor.saveState !== 'idle' ||
            configurationIdentity(baseline.configuration) !== configurationIdentity(saved.configuration);
        if (!manager.reviewDraft) editor.committed(saved);
    } catch (error) {
        if (!current()) return;
        manager.reviewDraft = true;
        manager.missingProfile = baseline.configuration?.target.kind === 'profile' &&
            error instanceof BackendError && error.code === 'profile_missing';
    }
}

/** Open the same comparison used for concurrent saves, after the manager releases its keys. */
export async function reviewRestoredDraft(manager: StorageManager, backend: PackageBackend, editor?: Editor): Promise<void> {
    if (!editor || !manager.reviewDraft || editor.saveState !== 'idle' || editor.profileDecision) return;
    if (manager.missingProfile) {
        const target = editor.baseline.configuration;
        if (target?.target.kind === 'profile') {
            editor.retainProfileDraft({ kind: 'deleted', name: target.profile_name ?? target.target.id });
            return;
        }
    }
    openChanges(editor);
    editor.changeReview!.effect = 'read';
    await performChanges(editor, backend);
}
