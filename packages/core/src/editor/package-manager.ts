import type {
    Operation, PackageCleanupReview, PackageControl, PackageExecution, PackageReviewJob, PackageReviewRequest, PackageStatus, ResultFor,
} from '../contracts/ui.js';
import { text, type LocalizedText } from '../i18n/messages.js';
import { BackendError, fileActionFailure } from './backend.js';
import type { Editor } from './draft.js';
import { semantic } from './history.js';
import { detailOffset } from './item-detail.js';
import { closeSourceDraft } from './source-manager.js';
import { chooseProfileSaveTarget } from './profile-manager.js';
import { resolveShortcut } from './shortcut-map.js';
import { ACTIVE_REFRESH_MS, IDLE_REFRESH_MS } from './refresh-policy.js';
import type { EditorShortcuts } from './shortcut-settings.js';
import { inputKey, textInput, type TextInput, type TextKey } from './text-input.js';
import type { PackageRow } from './package-view.js';
import {
    actionableStorage, applyStorage, readStorage, readStorageBackup, receiveStorage, refreshRestoredEditor, restoreAffectsDraft,
    restorePendingStorage, reviewRestoredDraft, reviewStorageItem, selectStorage, setPendingStorage, storageAction, storageApplyRefused,
    storageChanged, storageManager, storageNeedsReview, verifyStorage,
    type StorageEffect, type StorageManager, type StoragePage,
} from './storage-manager.js';

export type PackagePage = 'status' | 'installation' | 'channel' | 'history' | 'review' | 'execution' |
    'draft' | 'execute-confirm' | 'cleanup' | 'cleanup-confirm' | StoragePage;
export type PackageChannel = PackageReviewRequest['channel'];
type Field = 'prefix' | 'target' | 'export_path';
type Effect = 'load' | 'start' | 'status' | 'cancel' | 'close' | 'execute' | 'save-draft' | 'discard-draft' |
    'export-draft' | 'reconcile-draft' | 'cleanup-review' | 'cleanup-apply' | StorageEffect;

export type PackageCommand =
    | { kind: 'open'; page: 'installation' | 'channel' | 'history' | 'review' | 'execution' }
    | { kind: 'input'; field: Field }
    | { kind: 'channel'; value: PackageChannel }
    | { kind: 'review'; action: PackageReviewRequest['action']; backup?: string }
    | { kind: 'cleanup'; id: string }
    | { kind: 'storage-item'; id: string }
    | { kind: 'page'; offset: number }
    | { kind: 'effect'; effect: 'cleanup-review' | 'cleanup-apply' | 'execute' | 'save-draft' | 'discard-draft' |
        'reconcile-draft' | StorageEffect }
    | { kind: 'back' };

interface PagePosition {
    mode: PackagePage;
    selected: string;
    part: number;
    rowIndex: number;
    scroll: number;
    detailScroll: number;
}

export interface PackageManager extends PagePosition {
    owner: string;
    paused?: boolean;
    status: PackageStatus | null;
    job: PackageReviewJob | null;
    reviewAttempt: { request: PackageReviewRequest; state: 'starting' | 'failed' | 'cancelled' } | null;
    execution: PackageExecution | null;
    cleanup: PackageCleanupReview | null;
    storage: StorageManager;
    prefix: string;
    inferredPrefix: string | null;
    target: string;
    channel: PackageChannel;
    historyOffset: number;
    cleanupOffset: number;
    parents: PagePosition[];
    rows: PackageRow[];
    capacity: number;
    detailLength: number;
    detailCapacity: number;
    input: TextInput | null;
    editing: Field | null;
    export_path: string;
    message: LocalizedText | string | null;
    effect: Effect | null;
    cleanupId: string | null;
    draftPrepared: boolean;
    draftSaveLocked: boolean;
    reviewInvalidated: boolean;
    action: PackageReviewRequest['action'];
    backup: string | null;
    busy: boolean;
    closed: boolean;
    generation: number;
}

export const PACKAGE_RECORDS_PER_PAGE = 16;
export const PACKAGE_CHANNELS = [null, 'latest', 'beta'] as const;

export function packageManager(): PackageManager {
    return {
        owner: 'viewer-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
        status: null, job: null, reviewAttempt: null, execution: null, cleanup: null, storage: storageManager(),
        prefix: '', inferredPrefix: null, target: '', channel: null, historyOffset: 0, cleanupOffset: 0,
        mode: 'status', selected: 'target', part: 0, rowIndex: 0, scroll: 0, detailScroll: 0, parents: [], rows: [], capacity: 1,
        detailLength: 0, detailCapacity: 1,
        input: null, editing: null, export_path: 'statusline-before-update.json', message: null, effect: 'load',
        cleanupId: null, draftPrepared: false, draftSaveLocked: false, reviewInvalidated: false,
        action: 'check', backup: null, busy: false, closed: false, generation: 0,
    };
}

export interface PackageBackend {
    request<O extends Operation>(operation: O, payload?: unknown): ResultFor<O> | Promise<ResultFor<O>>;
    control?<O extends Operation>(control: PackageControl, operation: O, payload?: unknown): ResultFor<O> | Promise<ResultFor<O>>;
}

function request<O extends Operation>(view: PackageManager, backend: PackageBackend, operation: O, payload: unknown) {
    return view.execution && backend.control
        ? backend.control(view.execution.control, operation, payload)
        : backend.request(operation, payload);
}

type PackageDetailRequest = { installation_details?: true };

/** A retained manager may speak only the original protocol after a downgrade. */
async function readPackageDetails<T>(query: (details: PackageDetailRequest) => T | Promise<T>, active: () => boolean,
    unsupported?: () => void): Promise<T> {
    try {
        return await query({ installation_details: true });
    } catch (error) {
        if (!(error instanceof BackendError && error.code === 'invalid_request') || !active()) throw error;
        unsupported?.();
        return query({});
    }
}

const originalExecutionReaders = new WeakMap<PackageManager, string>();

/** Keep the execution's control binding through protocol negotiation. */
export function readPackageExecution(view: PackageManager, execution: PackageExecution,
    query: (payload: { id: string } & PackageDetailRequest) => PackageExecution | Promise<PackageExecution>,
    active: () => boolean): PackageExecution | Promise<PackageExecution> {
    const payload = { id: execution.id };
    const detailed = view.status?.installation || view.job?.request.installation_details || execution.integration_progress;
    if (!detailed || originalExecutionReaders.get(view) === execution.id) return query(payload);
    return readPackageDetails(details => query({ ...payload, ...details }), active, () => {
        originalExecutionReaders.set(view, execution.id);
    });
}

export function samePackageExecution(previous: PackageExecution, next: PackageExecution): boolean {
    return next.id === previous.id && next.prefix === previous.prefix && next.action === previous.action &&
        semantic(next.control) === semantic(previous.control);
}

function focus(view: PackageManager, selected: string) {
    view.selected = selected;
    view.part = 0;
}

function showPage(view: PackageManager, mode: PackagePage, selected = '') {
    view.paused = false;
    Object.assign(view, { mode, selected, part: 0, rowIndex: 0, scroll: 0, detailScroll: 0, rows: [] });
}

function openPage(view: PackageManager, mode: PackagePage, selected = '') {
    const { mode: parent, selected: key, part, rowIndex, scroll, detailScroll } = view;
    view.parents.push({ mode: parent, selected: key, part, rowIndex, scroll, detailScroll });
    showPage(view, mode, selected);
}

function leavePage(view: PackageManager) {
    view.paused = false;
    const parent = view.parents.pop();
    if (view.mode === 'cleanup-confirm') view.cleanupId = null;
    if (view.mode === 'storage-item') view.storage.selection = null;
    if (view.mode === 'storage-restore') view.storage.restore = null;
    if (view.mode === 'draft' || view.mode === 'execute-confirm') view.draftPrepared = false;
    if (parent) Object.assign(view, parent, { rows: [] });
    else showPage(view, 'status');
}

function showExecution(view: PackageManager, execution: PackageExecution, editor?: Editor) {
    view.execution = execution;
    if (editor) editor.packageLocked = true;
    view.parents.length = 0;
    showPage(view, 'status', 'execution');
    openPage(view, 'execution', 'execution-status');
}

export function packageCanReview(view: PackageManager): boolean {
    return !!view.status?.prefix && (!view.execution || view.execution.running === false);
}

export function packageCanChangeStorage(view: PackageManager): boolean {
    return !view.storage.pending && (!view.execution || view.execution.running === false);
}

export function packageCanRecover(view: PackageManager): boolean {
    return packageCanReview(view) && view.status?.pending?.running === false;
}

export function packageReviewIsCurrent(view: PackageManager): boolean {
    const job = view.job, review = job?.review;
    return !view.reviewInvalidated && job?.state === 'complete' && !!review?.compatible &&
        (job.request.action === 'check' || job.request.action === 'update') && job.request.action === review.action &&
        !!review.target && review.current === review.target && !review.replace_build &&
        (review.unchanged ?? (job.request.installation_details !== true && review.target_build === undefined));
}

export function packageUpdateIsCurrent(view: PackageManager): boolean {
    return view.job?.request.action === 'update' && packageReviewIsCurrent(view);
}

export function packageCanExecute(view: PackageManager): boolean {
    const job = view.job, review = job?.review;
    if (view.reviewInvalidated || view.execution && view.execution.running !== false ||
        job?.state !== 'complete' || !review?.compatible || job.request.action === 'check' || packageUpdateIsCurrent(view) ||
        !review.artifact_verified && job.request.action !== 'restore-config') return false;
    if (review.replace_build)
        return job.request.installation_details === true && !!review.target_build?.inventory_sha256 && review.artifact_verified;
    return !(job.request.installation_details === true && job.request.action === 'update' && review.current === review.target);
}

export function packageProgress(view: PackageManager): PackageExecution | PackageReviewJob | null {
    if (view.mode === 'execution') return view.execution;
    if (view.mode === 'review') return view.job;
    if (view.mode !== 'status') return null;
    return view.execution && view.execution.running !== false ? view.execution : view.job ?? view.execution;
}

/** A process with unknown liveness must stay protected even after its last reported stage. */
export function packageProgressInterval(view: PackageManager): number | null {
    if (view.closed || view.input || view.busy) return null;
    const progress = packageProgress(view);
    if (progress && 'control' in progress) {
        if (progress.running === null) return IDLE_REFRESH_MS;
        if (progress.state === 'running') return ACTIVE_REFRESH_MS;
        return progress.running ? IDLE_REFRESH_MS : null;
    }
    return progress?.state === 'running' ? ACTIVE_REFRESH_MS : null;
}

export function packageCanPause(view: PackageManager): boolean {
    return packageProgressInterval(view) !== null;
}

/** Keep footer hints and keyboard routing in agreement on the available controls. */
function selectedPackageCommand(view: PackageManager): PackageCommand | undefined {
    const row = view.rows[view.rowIndex];
    return row?.key === view.selected && row.part === view.part ? row.command : undefined;
}

export function packageControls(view: PackageManager) {
    if (view.busy) return { pick: false, pickLabel: 'select', reload: false, cancel: false, refresh: false, scroll: false };
    if (view.input) return { pick: true, pickLabel: 'accept', reload: false, cancel: false, refresh: false,
        scroll: view.editing === 'export_path' && !!view.message };
    const command = selectedPackageCommand(view);
    const pick = !!command;
    const effect = command?.kind === 'effect' ? command.effect : null;
    const pickLabel = command?.kind === 'back' ? 'cancel'
        : command?.kind === 'cleanup' || effect === 'storage-review-restore' || effect === 'storage-cleanup' && view.mode === 'storage-item' ? 'review'
        : command?.kind === 'page' ? 'page'
        : effect === 'execute' || effect === 'storage-restore' || effect === 'storage-restore-keep-draft' ? 'confirm'
        : effect === 'cleanup-apply' || effect === 'storage-cleanup' ? 'delete' : 'select';
    const reload = view.mode === 'status' || view.mode === 'installation' || view.mode === 'history' || view.mode === 'review';
    const cancel = (view.mode === 'status' || view.mode === 'review') && !!view.job && view.job.state !== 'cancelled' &&
        (!view.execution || view.execution.running === false);
    return { pick, pickLabel, reload, cancel, refresh: reload || view.mode === 'execution' || view.mode === 'cleanup' || view.mode === 'storage',
        scroll: view.mode !== 'cleanup' || !!view.cleanup?.rows.length || !!view.cleanup?.offset || pick };
}

export async function closePackage(view: PackageManager, backend: PackageBackend): Promise<void> {
    if (view.closed) return;
    view.closed = true;
    view.generation++;
    if (view.execution) {
        try {
            await request(view, backend, 'package_execute_detach', { id: view.execution.id, owner: view.owner });
        } catch { /* Detach never cancels an executor. */ }
    }
    if (view.job) {
        try {
            await request(view, backend, 'package_review_cancel', { id: view.job.id, owner: view.owner });
        } catch { /* Review deadlines still bound disconnected views. */ }
    }
}

const cancellationRequested = () => text('package.ui.cancel_requested', { key: 'R' });
const lastPageOffset = (total: number) => Math.max(0, Math.floor((total - 1) / PACKAGE_RECORDS_PER_PAGE) * PACKAGE_RECORDS_PER_PAGE);

export function receivePackageReview(view: PackageManager, job: PackageReviewJob) {
    view.job = job;
    if (typeof view.message === 'object' && view.message?.key === 'package.ui.cancel_requested' && job.state !== 'running')
        view.message = job.state === 'cancelled' ? text('package.cancelled') : null;
}

async function cancelReview(view: PackageManager, backend: PackageBackend, current: () => boolean): Promise<boolean> {
    if (!view.job) return true;
    const job = await request(view, backend, 'package_review_cancel', { id: view.job.id, owner: view.owner });
    if (!current()) return false;
    if (job.state !== 'cancelled') {
        view.job = job;
        view.message = cancellationRequested();
        return false;
    }
    view.job = null;
    view.reviewInvalidated = false;
    return true;
}

function invalidateReview(view: PackageManager) {
    if (view.job) view.job = { ...view.job, state: 'failed', review: null, error: 'conflict' };
    view.reviewInvalidated = true;
    view.draftPrepared = false;
    view.message = text('package.ui.changed');
}

async function loadStatus(view: PackageManager, backend: PackageBackend, current: () => boolean, editor?: Editor) {
    const selectedPrefix = view.prefix && view.prefix !== view.inferredPrefix ? view.prefix : null;
    if (view.job && (selectedPrefix || view.reviewInvalidated) && view.job.request.prefix !== selectedPrefix &&
        !await cancelReview(view, backend, current)) return;
    const read = (offset: number) => readPackageDetails(
        details => request(view, backend, 'package_status', { prefix: selectedPrefix, offset, ...details }), current);
    let status = await read(view.historyOffset);
    if (!current()) return;
    const offset = lastPageOffset(status.total);
    if (status.offset > offset) {
        status = await read(offset);
        if (!current()) return;
    }
    if (view.job && status.revision !== view.job.request.expected_revision) invalidateReview(view);
    view.status = status;
    view.historyOffset = status.offset;
    view.prefix = status.prefix ?? selectedPrefix ?? '';
    view.inferredPrefix = selectedPrefix === null ? status.prefix : null;
    if (status.execution && status.execution.id !== view.execution?.id) showExecution(view, status.execution, editor);
    else if (status.execution) view.execution = status.execution;
}

async function startReview(view: PackageManager, backend: PackageBackend, current: () => boolean, onReviewStart?: () => void | Promise<void>) {
    const status = view.status;
    if (!status?.prefix) throw new BackendError('prefix', text('package.reason_prefix'));
    if (!packageCanReview(view) || view.action === 'recover-package' && !packageCanRecover(view)) return;
    if (view.job?.state === 'running') {
        view.message = text('package.ui.review_busy');
        return;
    }
    const previous = view.job;
    let target = view.action === 'recover-package' ? status.pending?.version ?? null : view.target || null;
    let integrity: string | null = null;
    if (!view.reviewInvalidated && view.action === 'update' && previous?.state === 'complete' &&
        previous.request.action === 'check' && previous.request.expected_revision === status.revision && previous.review &&
        (!target || target === previous.review.target) && (!view.channel || view.channel === previous.review.channel || !!target)) {
        target = previous.review.target;
        integrity = previous.review.integrity;
    }
    const reviewRequest: PackageReviewRequest = {
        action: view.action, prefix: status.prefix, expected_revision: status.revision,
        target: view.action === 'restore-config' ? null : target,
        channel: !target && (view.action === 'check' || view.action === 'update') ? view.channel : null,
        backup_id: view.action === 'restore-config' ? view.backup : null, expected_integrity: integrity,
        ...(status.installation ? { installation_details: true } : {}),
    };
    if (previous && !await cancelReview(view, backend, current)) return;
    if (!current()) return;
    view.reviewAttempt = { request: reviewRequest, state: 'starting' };
    view.reviewInvalidated = false;
    view.draftPrepared = false;
    view.message = null;
    openPage(view, 'review', 'review-state');
    if (onReviewStart) {
        await onReviewStart();
        if (!current()) return;
    }
    const job = await request(view, backend, 'package_review_start', { request: reviewRequest, owner: view.owner });
    if (reviewRequest.installation_details && (job.owner !== view.owner || semantic(job.request) !== semantic(reviewRequest)))
        throw new BackendError('identity', text('package.reason_identity'));
    if (!current()) {
        await request(view, backend, 'package_review_cancel', { id: job.id, owner: view.owner });
        return;
    }
    view.job = job;
    view.reviewAttempt = null;
}

function confirmExecution(view: PackageManager) {
    if (view.mode === 'draft') showPage(view, 'execute-confirm', 'confirm-cancel');
    else openPage(view, 'execute-confirm', 'confirm-cancel');
}

async function executeReview(view: PackageManager, backend: PackageBackend, current: () => boolean, editor?: Editor) {
    if (!editor || !packageCanExecute(view) || !view.job) throw new BackendError('integrity', text('package.reason_integrity'));
    if (editor.saveState !== 'idle') {
        view.draftPrepared = false;
        view.draftSaveLocked = true;
        if (view.mode === 'execute-confirm') showPage(view, 'draft', 'draft-cancel');
        else openPage(view, 'draft', 'draft-cancel');
        view.message = text('editor.save_locked');
        return;
    }
    if (!view.draftPrepared) {
        if (!editor.acceptNumeric()) {
            view.message = text('package.ui.draft_required');
            return;
        }
        view.draftSaveLocked = false;
        if (editor.modified) openPage(view, 'draft', 'draft-cancel');
        else confirmExecution(view);
        return;
    }
    editor.packageLocked = true;
    const execution = await request(view, backend, 'package_execute_start', {
        id: view.job.id, owner: view.owner,
        ...(view.job.review?.replace_build ? { confirm_replace_build: true } : {}),
    });
    view.execution = execution;
    if (current()) {
        showExecution(view, execution, editor);
        view.message = null;
    }
    await closeSourceDraft(editor, { request: (operation, payload) => request(view, backend, operation, payload) });
    if (!current()) await request(view, backend, 'package_execute_detach', { id: execution.id, owner: view.owner });
}

function invalidateSavedReview(view: PackageManager) {
    view.job = null;
    view.reviewAttempt = null;
    view.reviewInvalidated = false;
    view.status = null;
    // Saving or reconciling consumes the review and returns to its originating page.
    if (view.mode === 'draft') leavePage(view);
    if (view.mode === 'review') leavePage(view);
}

async function readCleanup(view: PackageManager, backend: PackageBackend, offset: number) {
    const prefix = view.prefix;
    if (!prefix) throw new BackendError('prefix', text('package.reason_prefix'));
    const first = await request(view, backend, 'package_cleanup_review', { prefix, offset });
    const last = lastPageOffset(first.total);
    return first.offset > last ? request(view, backend, 'package_cleanup_review', { prefix, offset: last }) : first;
}

function receiveCleanup(view: PackageManager, snapshot: PackageCleanupReview) {
    view.cleanup = snapshot;
    view.cleanupOffset = snapshot.offset;
}

function showStorageInventory(view: PackageManager): void {
    while (view.mode === 'storage-item' || view.mode === 'storage-restore' || view.mode === 'storage-cleanup')
        leavePage(view);
    view.storage.selection = null;
    view.storage.restore = null;
}

async function reloadStorage(view: PackageManager, backend: PackageBackend, current: () => boolean): Promise<void> {
    const inventory = await readStorage(backend, view.prefix || null, view.storage.offset);
    if (current()) receiveStorage(view.storage, inventory);
}

async function refreshAfterStorageChange(view: PackageManager, backend: PackageBackend, current: () => boolean) {
    if (view.job) {
        view.reviewInvalidated = true;
        view.draftPrepared = false;
    }
    view.cleanup = null;
    view.storage.inventory = null;
    try {
        await reloadStorage(view, backend, current);
    } catch {
        // Keep the result notice if reading the next inventory fails.
    }
}

async function performStorageMutation(view: PackageManager, backend: PackageBackend, current: () => boolean,
    effect: 'storage-restore' | 'storage-restore-keep-draft' | 'storage-cleanup', editor?: Editor): Promise<void> {
    const manager = view.storage, restoring = effect !== 'storage-cleanup';
    if (!packageCanChangeStorage(view) || view.mode !== (restoring ? 'storage-restore' : 'storage-cleanup'))
        throw storageChanged();
    if (restoring && editor && (editor.saveState !== 'idle' || editor.packageLocked))
        throw new BackendError('configuration_conflict', text(editor.packageLocked ? 'package.ui.editor_locked' : 'editor.save_locked'));
    const action = storageAction(manager, restoring ? 'restore' : 'cleanup');
    if (action.action === 'restore' && restoreAffectsDraft(action.review, editor) && effect !== 'storage-restore-keep-draft') {
        manager.dirtyDraft = true;
        view.message = text('storage.ui.draft_decision');
        return;
    }
    manager.receipt = null;
    manager.reopenEditor = false;
    setPendingStorage(manager, action, editor);
    try {
        manager.receipt = await applyStorage(backend, action);
        manager.reopenEditor = manager.receipt.changed && action.action === 'restore' &&
            action.review.warnings.includes('editor_reopen');
        setPendingStorage(manager, null, editor);
    } catch (error) {
        const refused = storageApplyRefused(error);
        if (refused) setPendingStorage(manager, null, editor);
        if (!current()) return;
        showStorageInventory(view);
        if (refused) {
            view.message = error instanceof BackendError && ['configuration_conflict', 'conflict'].includes(error.code)
                ? text('storage.ui.changed') : text('storage.ui.unavailable');
        } else {
            if (restoring) manager.reviewDraft = true;
            focus(view, 'storage-verify');
            view.message = text('storage.ui.unknown');
        }
        await refreshAfterStorageChange(view, backend, current);
        return;
    }
    if (!current()) return;
    if (restoring && manager.receipt.changed) await refreshRestoredEditor(manager, backend, editor, current);
    if (!current()) return;
    showStorageInventory(view);
    view.message = text(manager.receipt.changed
        ? restoring ? 'storage.ui.restored' : 'storage.ui.removed' : 'storage.ui.no_changes');
    await refreshAfterStorageChange(view, backend, current);
}

async function reconcileStorage(view: PackageManager, backend: PackageBackend, current: () => boolean, editor?: Editor) {
    const manager = view.storage, pending = manager.pending;
    if (!pending) return;
    const verified = await verifyStorage(backend, pending);
    if (verified === 'unknown') {
        if (current()) view.message = text('storage.ui.unknown');
        return;
    }
    if (!current()) return;
    setPendingStorage(manager, null, editor);
    manager.reopenEditor = verified === 'matches' && pending.action === 'restore' &&
        pending.review.warnings.includes('editor_reopen');
    if (pending.action === 'restore') await refreshRestoredEditor(manager, backend, editor, current);
    if (!current()) return;
    view.message = text(verified === 'differs' ? 'storage.ui.readback_differs'
        : pending.action === 'restore' ? 'storage.ui.verified_restore' : 'storage.ui.verified_cleanup');
    await refreshAfterStorageChange(view, backend, current);
}

export async function performPackage(view: PackageManager, backend: PackageBackend, editor?: Editor, onReviewStart?: () => void | Promise<void>): Promise<void> {
    const effect = view.effect;
    if (!effect || view.closed) return;
    if (effect === 'close') {
        view.effect = null;
        await closePackage(view, backend);
        await reviewRestoredDraft(view.storage, backend, editor);
        return;
    }
    if (view.busy) return;
    view.effect = null;
    view.busy = true;
    const generation = view.generation;
    const current = () => !view.closed && generation === view.generation;
    try {
        switch (effect) {
            case 'load':
                await loadStatus(view, backend, current, editor);
                break;
            case 'start':
                await startReview(view, backend, current, onReviewStart);
                break;
            case 'execute':
                await executeReview(view, backend, current, editor);
                break;
            case 'discard-draft':
                if (!editor || editor.saveState !== 'idle') throw new BackendError('configuration_conflict', text('editor.save_locked'));
                editor.replaceDraft(editor.baseline.draft);
                confirmExecution(view);
                break;
            case 'storage-save-draft':
            case 'save-draft': {
                if (!editor || editor.saveState !== 'idle') throw new BackendError('configuration_conflict', text('editor.save_locked'));
                if (effect === 'storage-save-draft' && (view.mode !== 'storage-restore' || !packageCanChangeStorage(view)))
                    throw storageChanged();
                if (editor.profileDecision) {
                    await closePackage(view, backend);
                    await chooseProfileSaveTarget(editor, backend);
                    break;
                }
                if (!editor.acceptNumeric()) {
                    view.message = text('package.ui.draft_required');
                    break;
                }
                const submitted = editor.beginSave();
                try {
                    const saved = await backend.request('apply', { draft: submitted.draft, expected_revision: submitted.revision,
                        ...(submitted.target ? { target: submitted.target } : {}) });
                    editor.committed(saved);
                } catch (error) {
                    editor.saveFailed(error instanceof BackendError ? error.code : '');
                    if (editor.profileDecision) {
                        await closePackage(view, backend);
                        await chooseProfileSaveTarget(editor, backend);
                        break;
                    }
                    view.draftSaveLocked = editor.saveState !== 'idle';
                    throw error;
                }
                invalidateSavedReview(view);
                if (effect === 'storage-save-draft') {
                    showStorageInventory(view);
                    view.message = text('storage.ui.draft_saved');
                    if (current()) await refreshAfterStorageChange(view, backend, current);
                    break;
                }
                view.message = text('package.ui.review_again');
                if (current()) await loadStatus(view, backend, current, editor);
                break;
            }
            case 'export-draft':
                if (!editor || editor.saveState !== 'idle') throw new BackendError('configuration_conflict', text('editor.save_locked'));
                await backend.request('export', { draft: editor.draft,
                    path: view.mode === 'storage-restore' ? view.storage.exportPath : view.export_path, overwrite: false });
                if (current()) {
                    view.input = null;
                    view.editing = null;
                    if (view.mode === 'storage-restore') focus(view, 'confirm-cancel');
                    else confirmExecution(view);
                    view.message = text(view.mode === 'storage-restore' ? 'storage.ui.draft_exported' : 'package.ui.exported');
                }
                break;
            case 'reconcile-draft': {
                if (!editor?.pendingSave) break;
                const pending = editor.pendingSave;
                editor.setSaveState('pending');
                try {
                    const saved = await backend.request('read', pending.target ? { target: pending.target } : {});
                    view.message = editor.saveReadbackMessage(editor.reconcileSave(saved));
                } catch (error) {
                    if (error instanceof BackendError && editor.missingProfileReadback(error.code)) {
                        await closePackage(view, backend);
                        await chooseProfileSaveTarget(editor, backend);
                        break;
                    }
                    editor.setSaveState('unknown');
                    throw error;
                }
                invalidateSavedReview(view);
                if (current()) await loadStatus(view, backend, current, editor);
                break;
            }
            case 'cleanup-review': {
                const snapshot = await readCleanup(view, backend, view.cleanupOffset);
                if (current()) receiveCleanup(view, snapshot);
                break;
            }
            case 'cleanup-apply': {
                if (!view.cleanup || !view.cleanupId) throw new BackendError('conflict', text('package.reason_conflict'));
                const id = view.cleanupId;
                const snapshot = await request(view, backend, 'package_cleanup_apply', {
                    prefix: view.prefix, revision: view.cleanup.revision, ids: [id],
                });
                if (!current()) break;
                if (view.status && id.startsWith('pkg-')) {
                    view.status = { ...view.status, total: Math.max(0, view.status.total - 1),
                        history: view.status.history.filter(record => record.id !== id) };
                }
                leavePage(view);
                const offset = Math.min(view.cleanupOffset, lastPageOffset(snapshot.total));
                receiveCleanup(view, snapshot);
                view.message = text('package.ui.cleaned');
                // The deletion receipt already supplies a usable first page.
                // A failed follow-up read must not turn a completed deletion into a retry.
                if (offset !== snapshot.offset) {
                    try {
                        const page = await readCleanup(view, backend, offset);
                        if (current()) receiveCleanup(view, page);
                    } catch { /* Retain the first page and successful deletion notice. */ }
                }
                break;
            }
            case 'storage-read':
                restorePendingStorage(view.storage, editor);
                if (view.storage.pending && view.message === null) view.message = text('storage.ui.unknown');
                await reloadStorage(view, backend, current);
                break;
            case 'storage-read-item':
                await reviewStorageItem(view.storage, backend, () => current() && view.mode === 'storage-item');
                break;
            case 'storage-review-restore': {
                const restore = await readStorageBackup(view.storage, backend);
                if (!current()) break;
                view.storage.restore = restore;
                view.storage.dirtyDraft = restoreAffectsDraft(restore, editor);
                view.storage.saveLocked = !!editor && (editor.saveState !== 'idle' || editor.packageLocked);
                if (view.storage.saveLocked)
                    view.message = text(editor?.packageLocked ? 'package.ui.editor_locked' : 'editor.save_locked');
                break;
            }
            case 'storage-restore':
            case 'storage-restore-keep-draft':
            case 'storage-cleanup':
                await performStorageMutation(view, backend, current, effect, editor);
                break;
            case 'storage-verify':
                await reconcileStorage(view, backend, current, editor);
                break;
            case 'cancel': {
                const request = view.job?.request;
                if (await cancelReview(view, backend, current) && current()) {
                    if (view.mode === 'review' && request) {
                        view.reviewAttempt = { request, state: 'cancelled' };
                        view.message = null;
                    } else view.message = text('package.cancelled');
                }
                break;
            }
            case 'status': {
                const progress = packageProgress(view);
                if (!progress) break;
                if ('control' in progress) {
                    const execution = await readPackageExecution(view, progress,
                        payload => request(view, backend, 'package_execute_status', payload), current);
                    if (!samePackageExecution(progress, execution)) throw new BackendError('identity', text('package.reason_identity'));
                    if (current()) view.execution = execution;
                } else {
                    const job = await request(view, backend, 'package_review_status', { id: progress.id, owner: view.owner });
                    if (current()) receivePackageReview(view, job);
                }
                break;
            }
        }
    } catch (error) {
        const refusal = effect === 'execute' && !view.execution && error instanceof BackendError ? error.code : null;
        const stale = refusal === 'conflict' || refusal === 'configuration_conflict';
        if (editor && (stale || refusal && ['arguments', 'integrity', 'identity', 'busy', 'development', 'permission',
            'permissions', 'configuration', 'journal'].includes(refusal)))
            editor.packageLocked = false;
        if (current()) {
            if (effect === 'storage-review-restore' && view.mode === 'storage-restore') leavePage(view);
            if (effect === 'storage-verify') {
                view.message = text('storage.ui.unknown');
                return;
            }
            if (effect === 'start' && view.reviewAttempt?.state === 'starting')
                view.reviewAttempt = { ...view.reviewAttempt, state: 'failed' };
            if (effect === 'cleanup-apply' && view.mode === 'cleanup-confirm') {
                leavePage(view);
                view.cleanup = null;
            }
            if (stale) {
                if (view.mode === 'execute-confirm') leavePage(view);
                invalidateReview(view);
            } else view.message = effect === 'export-draft' ? fileActionFailure(error)
                : effect === 'storage-read' && error instanceof BackendError && error.code === 'unsupported_operation'
                    ? text('storage.ui.unavailable')
                : error instanceof BackendError && error.localization ? error.localization : text('package.reason_io_error');
            view.detailScroll = 0;
        }
    } finally {
        if (current()) view.busy = false;
    }
}

function editField(view: PackageManager, event: TextKey, key: string, commandKey: boolean, back: boolean): 'packages' | null {
    const field = view.editing!, input = view.input!;
    if (back) {
        view.input = null;
        view.editing = null;
        view.message = null;
        return null;
    }
    if (commandKey && !event.ctrl && key === 'enter') {
        if (field === 'export_path') {
            view.detailScroll = 0;
            if (!input.value.trim()) {
                view.message = text('ui.forms.enter_a_file_path');
                return null;
            }
            if (view.mode === 'storage-restore') view.storage.exportPath = input.value;
            else view.export_path = input.value;
            view.effect = 'export-draft';
            return 'packages';
        }
        view.input = null;
        view.editing = null;
        view.message = null;
        const selectedInferredPrefix = field === 'prefix' && input.value !== '' && input.value === view.inferredPrefix;
        if (view[field] === input.value && !selectedInferredPrefix) return null;
        view[field] = input.value;
        if (view.job) view.reviewInvalidated = true;
        if (field === 'prefix') {
            view.inferredPrefix = null;
            view.status = null;
            view.cleanup = null;
            view.storage.inventory = null;
            view.storage.offset = 0;
            view.historyOffset = view.cleanupOffset = 0;
            view.effect = 'load';
            return 'packages';
        }
        if (view.job) {
            view.effect = 'cancel';
            return 'packages';
        }
        return null;
    }
    if (field === 'export_path' && commandKey && !event.ctrl && (key === 'pageup' || key === 'pagedown')) {
        view.detailScroll = detailOffset(view.detailLength, view.detailScroll, view.detailCapacity, key);
        return null;
    }
    const limit = field === 'target' ? 100 : 4096;
    const result = inputKey(input.value, input, event, limit);
    view.input = result.state;
    if (field !== 'export_path' || result.state.value !== input.value || result.error) {
        view.message = result.error ? text('input.' + result.error, { limit }) : null;
        view.detailScroll = 0;
    }
    return null;
}

function activate(view: PackageManager, command: PackageCommand): 'packages' | null {
    switch (command.kind) {
        case 'open':
            openPage(view, command.page, {
                installation: 'prefix', channel: 'channel:' + (view.channel ?? 'inherit'), history: 'pending',
                review: 'review-state', execution: 'execution-status',
            }[command.page]);
            return null;
        case 'input':
            view.editing = command.field;
            view.input = textInput(command.field === 'export_path' && view.mode === 'storage-restore'
                ? view.storage.exportPath : view[command.field]);
            view.message = null;
            view.detailScroll = 0;
            return null;
        case 'channel': {
            const changed = view.channel !== command.value;
            view.channel = command.value;
            leavePage(view);
            if (!changed || !view.job) return null;
            view.reviewInvalidated = true;
            view.effect = 'cancel';
            break;
        }
        case 'review':
            if (!packageCanReview(view) || command.action === 'recover-package' && !packageCanRecover(view)) return null;
            view.action = command.action;
            view.backup = command.backup ?? null;
            view.effect = 'start';
            break;
        case 'cleanup':
            view.cleanupId = command.id;
            openPage(view, 'cleanup-confirm', 'confirm-cancel');
            return null;
        case 'storage-item': {
            const item = view.mode === 'storage' ? selectStorage(view.storage, command.id) : null;
            if (!item) return null;
            view.message = null;
            openPage(view, 'storage-item', 'storage-back');
            if (storageNeedsReview(item)) {
                view.effect = 'storage-read-item';
                return 'packages';
            }
            return null;
        }
        case 'page':
            if (view.mode === 'cleanup') {
                view.cleanupOffset = command.offset;
                view.effect = 'cleanup-review';
            } else if (view.mode === 'storage') {
                view.storage.offset = command.offset;
                view.effect = 'storage-read';
                view.rowIndex = view.scroll = 0;
                focus(view, 'storage-summary');
            } else {
                view.historyOffset = command.offset;
                view.effect = 'load';
            }
            break;
        case 'effect':
            if (command.effect === 'cleanup-review') {
                if (!packageCanReview(view)) return null;
                openPage(view, 'cleanup', 'cleanup-message');
            }
            if (command.effect === 'storage-read' && view.mode === 'status') {
                view.message = null;
                openPage(view, 'storage', view.storage.pending ? 'storage-verify' : 'storage-summary');
            }
            if (command.effect === 'storage-review-restore') {
                if (!packageCanChangeStorage(view) || !actionableStorage(view.storage)?.restorable) return null;
                view.message = null;
                openPage(view, 'storage-restore', 'confirm-cancel');
            }
            if (command.effect === 'storage-cleanup' && view.mode === 'storage-item') {
                if (!packageCanChangeStorage(view) || !actionableStorage(view.storage)?.removable) return null;
                view.message = null;
                openPage(view, 'storage-cleanup', 'confirm-cancel');
                return null;
            }
            if (command.effect === 'execute') view.draftPrepared = view.mode === 'execute-confirm';
            view.effect = command.effect;
            break;
        case 'back':
            leavePage(view);
            return null;
    }
    return 'packages';
}

/** Report pages also use the cursor to read lines without an Enter action. */
export function packageRowCanFocus(view: PackageManager, row: PackageRow): boolean {
    if (row.heading) return false;
    switch (view.mode) {
        case 'status':
        case 'channel':
        case 'draft':
        case 'execute-confirm':
        case 'cleanup-confirm':
        case 'storage-item':
        case 'storage-restore':
        case 'storage-cleanup':
            return !!row.command && row.part === 0;
        default:
            return true;
    }
}

function move(view: PackageManager, key: string) {
    const positions = view.rows.flatMap((row, index) => packageRowCanFocus(view, row) ? [index] : []);
    if (!positions.length) return;
    const index = view.rowIndex;
    const next = positions.find(position => position > index) ?? positions.at(-1)!;
    const previous = positions.findLast(position => position < index) ?? positions[0]!;
    let destination: number;
    switch (key) {
        case 'up': destination = previous; break;
        case 'down': destination = next; break;
        case 'pageup': destination = positions.findLast(position => position <= index - view.capacity) ?? positions[0]!; break;
        case 'pagedown': destination = positions.find(position => position >= index + view.capacity) ?? positions.at(-1)!; break;
        case 'home': destination = positions[0]!; view.scroll = 0; break;
        case 'end': destination = positions.at(-1)!; break;
        default: return;
    }
    const row = view.rows[destination]!;
    view.selected = row.key;
    view.part = row.part;
    view.rowIndex = destination;
}

export function packageKey(view: PackageManager, event: TextKey, shortcuts?: EditorShortcuts): 'packages' | null {
    const key = event.key === 'return' ? 'enter' : event.key;
    const commandKey = !event.text && !event.paste && !event.meta && !event.overflow;
    const back = commandKey && (event.ctrl ? key.toLowerCase() === 'g' : key === 'escape' || key === 'esc');
    if (view.input && view.editing) return view.busy ? null : editField(view, event, key, commandKey, back);
    if (!commandKey) return null;

    const action = shortcuts ? shortcuts.action('packages', event) : resolveShortcut('native', 'packages', event, {});
    if (back || action === 'close-packages') {
        if (view.mode !== 'status') {
            // A selection may be abandoned while its read-only review is in flight.
            if (view.mode === 'storage-item' && (view.busy || view.effect === 'storage-read-item')) {
                view.generation++;
                view.effect = null;
                view.busy = false;
            }
            if (!view.busy) leavePage(view);
            return null;
        }
        view.effect = 'close';
        return 'packages';
    }
    if (view.busy) return null;
    const controls = packageControls(view);
    if (action === 'pause-progress') {
        if (packageCanPause(view)) view.paused = !view.paused;
        return null;
    }
    if (action === 'refresh-package' && controls.refresh) {
        view.effect = view.mode === 'storage' ? 'storage-read'
            : view.mode === 'cleanup' ? 'cleanup-review' : packageProgress(view) ? 'status' : 'load';
        return 'packages';
    }
    if (action === 'reload-packages' && controls.reload) {
        view.effect = 'load';
        return 'packages';
    }
    if (action === 'cancel-package-review' && controls.cancel) {
        view.reviewInvalidated = true;
        view.effect = 'cancel';
        return 'packages';
    }
    if (event.ctrl) return null;
    if (key === 'enter') {
        const command = selectedPackageCommand(view);
        return command ? activate(view, command) : null;
    }
    if ((view.mode === 'execute-confirm' || view.mode === 'cleanup-confirm' || view.mode === 'storage-item' ||
        view.mode === 'storage-restore' || view.mode === 'storage-cleanup') && ['pageup', 'pagedown', 'home', 'end'].includes(key)) {
        view.detailScroll = detailOffset(view.detailLength, view.detailScroll, view.detailCapacity, key);
        return null;
    }
    move(view, key);
    return null;
}
