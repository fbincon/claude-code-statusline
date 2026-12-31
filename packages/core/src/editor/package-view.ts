import { t, renderMessage, type Language } from '../i18n/messages.js';
import type { PackageInstallationEvidence, PackagePluginAction, PackagePluginReview, PackageReviewView } from '../contracts/ui.js';
import { clipEditorLine, hintLine, prependLine, sectionDivider, wrapEditorLine, type EditorLine } from './hints.js';
import {
    PACKAGE_CHANNELS, PACKAGE_RECORDS_PER_PAGE, packageCanExecute, packageCanRecover, packageCanReview, packageReviewIsCurrent,
    packageRowCanFocus, packageUpdateIsCurrent,
    type PackageCommand, type PackageManager, type PackagePage,
} from './package-manager.js';
import { shortcutHint } from './shortcut-map.js';
import type { EditorShortcuts } from './shortcut-settings.js';
import { inputView, pathInputWindow } from './text-input.js';
import { confirmationFacts, itemDetailWindow } from './item-detail.js';
import { isStoragePage, nativeStorageLines, STORAGE_NATIVE_ROWS, storagePageTitle, storageRows } from './storage-view.js';
import type { StoragePage } from './storage-manager.js';
import { storageText } from './storage-format.js';

interface LogicalRow extends EditorLine {
    key: string;
    command?: PackageCommand;
    heading?: boolean;
    fact?: boolean;
    singleLine?: true;
}

export interface PackageRow extends LogicalRow {
    part: number;
    selected?: boolean;
}

const titleKeys: Record<Exclude<PackagePage, StoragePage>, string> = {
    status: 'title', installation: 'installation_details', channel: 'choose_channel', history: 'history_title',
    review: 'review_title', execution: 'execution_title', draft: 'draft_title', 'execute-confirm': 'confirm_title',
    cleanup: 'cleanup_title', 'cleanup-confirm': 'cleanup_confirm_title',
};

export function packageTitle(view: PackageManager, language: Language): string {
    const storage = storagePageTitle(view.mode, language);
    if (storage) return storage;
    const action = view.job?.review?.action;
    if (view.mode === 'execute-confirm' && view.job?.review?.replace_build) return t('package.ui.confirm_replace_build', language);
    if (view.mode === 'execute-confirm' && action && action !== 'check') return t('package.ui.confirm_title.' + action, language);
    const request = view.job?.request ?? view.reviewAttempt?.request;
    if (view.mode === 'review' && request)
        return t('package.ui.request_action', language, { action: t('package.ui.request_action.' + request.action, language) });
    return t('package.ui.' + titleKeys[view.mode as keyof typeof titleKeys], language);
}

const safe = (value: string) => value.replace(/[\p{Cc}\p{Cs}]/gu, '');
const refreshKey = (shortcuts?: EditorShortcuts) =>
    shortcuts?.hint('packages', 'refresh-package') ?? shortcutHint('native', 'packages', {}, 'refresh-package');

export function packageNotice(view: PackageManager, language: Language, shortcuts?: EditorShortcuts, automatic = false): string | EditorLine {
    if (view.message && typeof view.message === 'object' && view.message.key === 'package.ui.cancel_requested')
        return automatic ? t('ui.refresh.cancel_requested', language)
            : hintLine(view.message.key, language, { key: refreshKey(shortcuts) });
    return safe(renderMessage(view.message ?? '', language));
}

function commandLine(label: string | EditorLine): EditorLine {
    const line = prependLine('Enter · ', typeof label === 'string' ? { text: safe(label) } : label);
    return { ...line, keys: [{ start: 0, end: 'Enter'.length }, ...(line.keys ?? [])] };
}

function packageRows(view: PackageManager, language: Language, shortcuts: EditorShortcuts | undefined, automatic: boolean): LogicalRow[] {
    const tr = (key: string, params: Record<string, unknown> = {}) => t('package.ui.' + key, language, params);
    const hint = (key: string, keys: Record<string, string | EditorLine>, params?: Record<string, unknown>) =>
        hintLine('package.ui.' + key, language, keys, params);
    const rows: LogicalRow[] = [];
    const add = (key: string, value: string | EditorLine, command?: PackageCommand, fact = false) =>
        rows.push({ key, ...(typeof value === 'string' ? { text: safe(value) } : value), command, fact });
    const fact = (key: string, value: string) => add(key, value, undefined, true);
    const heading = (key: string) => rows.push({ key: 'heading:' + key, text: tr(key), heading: true });
    const open = (key: string, label: string | EditorLine, page: Extract<PackageCommand, { kind: 'open' }>['page']) =>
        add(key, commandLine(label), { kind: 'open', page });
    const review = (action: Extract<PackageCommand, { kind: 'review' }>['action']) =>
        add(action, commandLine(tr(action)), { kind: 'review', action });
    const previousAndNext = (offset: number, total: number) => {
        if (offset > 0) add('previous-page', hint('previous_page', { enter: 'Enter' }),
            { kind: 'page', offset: Math.max(0, offset - PACKAGE_RECORDS_PER_PAGE) });
        if (offset + PACKAGE_RECORDS_PER_PAGE < total) add('next-page', hint('next_page', { enter: 'Enter' }),
            { kind: 'page', offset: offset + PACKAGE_RECORDS_PER_PAGE });
    };
    const pending = (showIdentity: boolean) => {
        const entry = view.status?.pending;
        if (entry) add('pending', showIdentity ? tr('pending', {
            id: entry.id, stage: tr('stage_' + entry.stage),
            running: entry.running === false ? tr('pending_stopped') : t(entry.running ? 'task.value.running' : 'task.unknown', language),
        }) : tr('pending_summary'));
    };
    const jobState = (prefix: 'state_' | 'execution_state_', state: string) =>
        automatic && state === 'running' ? { text: t('task.value.running', language) }
            : hint(prefix + state, { key: refreshKey(shortcuts) });
    const progressLabel = (label: string, state: EditorLine) => prependLine(tr(label) + ' · ', state);
    const unknown = t('task.unknown', language);
    const observedAt = (time: number | null) => time === null ? tr('plugin_not_observed') : new Date(time).toISOString();
    const list = (label: string, values: readonly string[]) => {
        if (!values.length) return;
        heading(label);
        for (const [index, value] of values.entries()) add(label + ':' + index, value);
    };
    const counted = (label: string, values: readonly string[]) => {
        add(label, tr(label, { count: values.length }));
        for (const [index, value] of values.entries()) add(label + ':' + index, value);
    };
    const actionNames = (actions: readonly PackagePluginAction[]) =>
        actions.map(action => t('install.review.action.' + action, language)).join(' · ');
    const collectionLabel = (entry: string) => {
        const match = /^(native_timing|live_metrics|automatic_refresh)=(true|false)$/u.exec(entry);
        return match ? tr('collection_' + match[1], { value: t(match[2] === 'true' ? 'values.on' : 'values.off', language) }) : entry;
    };
    const plugins = (items: readonly PackagePluginReview[], planning: boolean) => {
        if (items.length) heading('review_plugins');
        for (const plugin of items) {
            const key = 'plugin:' + plugin.plugin;
            add(key, tr('plugin_preference', { plugin: plugin.plugin, value: t(plugin.requested ? 'values.on' : 'values.off', language) }));
            if (plugin.hostDisabled) add(key + ':disabled', tr('plugin_host_disabled'));
            add(key + ':registration', tr('plugin_registration', {
                compatibility: tr('plugin_' + plugin.compatibility), registration: tr('plugin_' + plugin.registration),
            }));
            add(key + ':resources', tr('plugin_resources', {
                source: tr('plugin_' + plugin.source), cache: tr('plugin_' + plugin.cache),
            }));
            add(key + ':activity', tr('plugin_activity', { loaded: observedAt(plugin.loadedAt), used: observedAt(plugin.usedAt) }));
            if (planning && plugin.actions.length) add(key + ':actions', tr('plugin_actions', { value: actionNames(plugin.actions) }));
        }
    };
    const installation = (evidence: PackageInstallationEvidence) => {
        add('identity', tr('identity', { value: tr('identity_' + evidence.state) }));
        add('node-path', tr('node_path', { value: evidence.node }));
        if (evidence.bound_node) add('bound-node', tr('bound_node', { value: evidence.bound_node }));
        add('installed-inventory', tr('installed_inventory', { value: evidence.inventory_sha256 ?? unknown }));
        add('installed-origin', tr('installed_origin', { value: evidence.registry ?? unknown }));
        if (evidence.integrity) add('installed-integrity', tr('installed_integrity', { value: evidence.integrity }));
        for (const location of evidence.locations) add('location:' + location.source, tr('location', {
            source: tr('location_' + location.source), state: tr('location_' + location.state),
            path: [location.prefix, location.entry].filter(Boolean).join(' · ') || unknown,
        }));
        for (const binding of evidence.shared_bindings)
            add('shared-binding:' + binding.config_dir, tr('shared_binding', { directory: binding.config_dir }));
        if (!evidence.shared_bindings_verified || evidence.shared_bindings_incomplete)
            add('shared-unverified', tr('shared_bindings_unverified'));
        for (const directory of evidence.shared_bindings_unavailable ?? [])
            add('shared-unavailable:' + directory, tr('shared_binding_unavailable', { directory }));
        for (const directory of evidence.shared_bindings_detached ?? [])
            add('shared-detached:' + directory, tr('shared_binding_detached', { directory }));
        if (evidence.migration_needed) add('migration', tr('migration_hint'));
    };
    const replacementNotice = (result: PackageReviewView) =>
        tr(result.current === result.target && result.target_build?.state === 'conflict' ? 'replace_build' : 'replace_recorded_build');
    const reviewDetails = (result: PackageReviewView) => {
        if (result.target_build) {
            const state = result.target_build.state;
            add('target-build', tr('target_build', {
                state: tr(state === 'verified' && result.current !== result.target ? 'target_build_verified' : 'identity_' + state),
            }));
            if (result.target_build.inventory_sha256)
                add('target-inventory', tr('target_inventory', { value: result.target_build.inventory_sha256 }));
        }
        if (result.installation) installation(result.installation);
        const changes = result.changes;
        if (!changes) return;
        if (changes.restart_required) add('restart', tr('review_restart'));
        if (!changes.host_verified) add('host-unverified', tr('review_host_unverified'));
        counted('review_files', changes.files);
        counted('review_settings', changes.settings_fields);
        counted('review_backups', changes.backups);
        list('review_collection', changes.collection.map(collectionLabel));
        if (changes.plugin_reviews?.length) plugins(changes.plugin_reviews, true);
        else list('review_plugins', changes.plugins);
    };
    const status = view.status;
    switch (view.mode) {
        case 'status':
            if (status) add('summary', tr('current', { value: status.current ?? unknown }) + ' · ' +
                tr('installed_channel', { value: status.channel ?? unknown }));
            add('notice', tr('local_notice'));
            pending(false);
            if (status && !status.prefix) add('needs-prefix', tr('needs_prefix'));
            if (packageCanReview(view)) {
                if (!view.execution) {
                    heading('version_options');
                    add('target', hint('edit_field', { enter: 'Enter' }, {
                        field: tr('target', { value: safe(view.target) || t('values.auto', language) }),
                    }), { kind: 'input', field: 'target' });
                    add('channel', hint('choose_field', { enter: 'Enter' }, {
                        field: tr('channel', { value: view.channel ?? tr('inherit') }),
                    }), { kind: 'open', page: 'channel' });
                }
                heading('version_actions');
                for (const action of ['check', 'update', 'rollback'] as const) review(action);
            }
            if (view.job) open('job', progressLabel('review_title', jobState('state_', view.job.state)), 'review');
            if (view.execution) open('execution', progressLabel('execution_title',
                jobState('execution_state_', view.execution.state)), 'execution');
            heading('installation_actions');
            open('installation', tr('installation_details'), 'installation');
            if (status?.prefix) open('history', tr('history_title'), 'history');
            add('storage', commandLine(t('storage.ui.open', language)), { kind: 'effect', effect: 'storage-read' });
            break;
        case 'installation': {
            const prefix = tr('prefix', { value: safe(view.prefix) || unknown });
            if (view.execution) add('prefix', prefix);
            else add('prefix', hint('edit_field', { enter: 'Enter' }, { field: prefix }), { kind: 'input', field: 'prefix' });
            if (status) {
                add('current', tr('current', { value: status.current ?? unknown }));
                add('observed-channel', tr('installed_channel', { value: status.channel ?? unknown }));
                add('previous', tr('previous', { value: status.previous ?? unknown }));
                add('entry', tr('entry', { value: status.entry ?? unknown }));
                add('config', tr('config', { value: status.config_dir }));
                add('runtime', 'Node ' + status.node_version + ' · Claude ' + (status.host ?? unknown));
                for (const reason of status.reasons) add('reason:' + reason, t('package.reason_' + reason, language, {}, reason));
                if (status.installation) {
                    installation(status.installation);
                    plugins(status.installation.plugins ?? [], false);
                }
            }
            break;
        }
        case 'channel':
            add('channel-help', tr('channel_help'));
            for (const value of PACKAGE_CHANNELS) {
                const label = value ?? tr('inherit');
                add('channel:' + (value ?? 'inherit'), commandLine(value === view.channel ? tr('current_choice', { value: label }) : label),
                    { kind: 'channel', value });
            }
            break;
        case 'history':
            pending(true);
            if (!status?.pending) add('no-pending', tr('no_recovery_available'));
            else {
                add('pending-target', tr('target', { value: status.pending.version ?? unknown }));
                add('pending-prefix', tr('request_prefix', { value: status.prefix ?? unknown }));
                if (status.pending.running !== false)
                    add('recovery-wait', tr(status.pending.running ? 'recovery_running' : 'recovery_unknown'));
            }
            if (packageCanRecover(view)) review('recover-package');
            if (packageCanReview(view)) {
                add('cleanup-review', commandLine(tr('cleanup_review')), { kind: 'effect', effect: 'cleanup-review' });
            }
            if (!status?.history.length) add('history-empty', tr('history_empty'));
            add('history-context', tr('prefix', { value: safe(view.prefix) || unknown }));
            for (const reason of status?.reasons ?? []) add('reason:' + reason, t('package.reason_' + reason, language, {}, reason));
            for (const record of status?.history ?? []) {
                const restore = packageCanReview(view) && record.backup === 'verified';
                const backup = restore ? hint('backup_verified', { enter: 'Enter' })
                    : { text: tr(record.backup === 'verified' ? 'backup_ready' : 'backup_' + record.backup) };
                const recordText = safe(record.id + ' · ' + (record.version ?? '—') + ' · ' + tr('stage_' + record.stage));
                add('backup:' + record.id, { ...backup, text: backup.text + ' · ' + recordText },
                    restore ? { kind: 'review', action: 'restore-config', backup: record.id } : undefined);
            }
            if (status) previousAndNext(status.offset, status.total);
            break;
        case 'review': {
            const job = view.job;
            const attempt = view.reviewAttempt;
            const request = job?.request ?? attempt?.request;
            if (!request) break;
            const result = job?.review;
            const [primaryReason, ...otherReasons] = result?.reasons ?? [];
            const { action } = request;
            add('review-state', result?.compatible === false ? tr('review_blocked')
                : packageUpdateIsCurrent(view) ? t('management.current', language, { version: result!.target })
                : result?.action === 'restore-config' ? tr('restore_review')
                : result?.artifact_verified ? tr('verified')
                : result ? tr('unverified') : job ? jobState('state_', job.state) : tr('state_' + attempt!.state));
            if (primaryReason) add('review-reason:' + primaryReason, t('package.reason_' + primaryReason, language, {}, primaryReason));
            if (request.backup_id) add('requested-backup', tr('restore_backup', { value: request.backup_id }));
            else if (request.target || action === 'recover-package')
                add('requested-version', tr('target', { value: request.target ?? unknown }));
            else if (action === 'rollback') add('requested-version', tr('previous_successful_version'));
            else add('requested-channel', tr('channel', { value: request.channel ?? tr('inherit') }));
            add('review-prefix', tr('request_prefix', { value: request.prefix }));
            if (job?.error) add('job-error', t('package.reason_' + job.error, language, {}, job.error));
            for (const reason of otherReasons) add('review-reason:' + reason, t('package.reason_' + reason, language, {}, reason));
            if (result) {
                if (action === 'restore-config') {
                    add('review-target', tr('restore_source_version', { value: result.target ?? unknown }));
                } else add('review-target', tr('review_versions', { current: result.current ?? unknown, target: result.target ?? unknown }));
                if (result.replace_build) add('replace-build', replacementNotice(result));
                if (packageCanExecute(view)) add('execute', commandLine(tr(result.replace_build ? 'confirm_replace_build' : 'confirm_title.' + action)),
                    { kind: 'effect', effect: 'execute' });
                if (action === 'check' && result.compatible && result.target && !result.replace_build) {
                    const next = packageReviewIsCurrent(view) ? 'check_current'
                        : result.target === result.current ? 'check_build_unverified' : 'check_upgrade_next';
                    add('check-next', tr(next));
                }
            }
            if (result) {
                add('review-config', tr('config', { value: result.config_dir }));
                for (const file of result.configuration_conflicts) add('conflict:' + file, file);
                if (!result.changes) for (const file of result.files) add('restore:' + file, file);
                if (result.registry) add('registry', result.registry);
                if (result.integrity) add('integrity', result.integrity);
                if (result.node_engine) add('engine', 'Node ' + result.node_engine);
                reviewDetails(result);
            }
            if (job) add('job', tr('review_job', { id: job.id }));
            break;
        }
        case 'execution': {
            const run = view.execution;
            if (!run) break;
            const result = (value: boolean | null) => tr(value === null ? 'result_na' : value ? 'result_done' : 'result_pending');
            add('execution-status', hint('execution', { state: jobState('execution_state_', run.state) }, {
                id: safe(run.transaction_id ?? run.id), stage: t('package.ui.stage_' + run.stage, language, {}, run.stage),
            }));
            add('execution-results', tr('execution_results', {
                package: result(run.results.package), integration: result(run.results.integration), configuration: result(run.results.configuration),
            }));
            add('execution-control', tr('control', { executable: run.control.executable, entry: run.control.args[0] ?? '' }));
            add('execution-control-help', tr('control_help', { directory: run.control.config_dir }));
            if (run.error) add('execution-error', t('package.reason_' + run.error, language, {}, run.error));
            if (run.integration_progress) {
                const progress = run.integration_progress;
                counted('completed_files', progress.files);
                counted('completed_backups', progress.backups);
                if (progress.plugins.length) heading('completed_plugins');
                for (const plugin of progress.plugins) {
                    add('completed:' + plugin.plugin, t('install.review.plugin_phase', language, {
                        plugin: plugin.plugin, state: t('install.review.state.' + plugin.state, language),
                    }));
                    if (plugin.completed.length) add('completed-actions:' + plugin.plugin,
                        tr('plugin_completed', { value: actionNames(plugin.completed) }));
                }
            }
            add('reload-required', tr('editor_locked'));
            if (run.state === 'complete') add('reopen', tr('reopen'));
            break;
        }
        case 'draft':
            add('notice', tr('draft_required'));
            if (view.draftSaveLocked) {
                add('draft-reconcile', commandLine(tr('draft_reconcile')), { kind: 'effect', effect: 'reconcile-draft' });
            } else {
                add('draft-save', commandLine(tr('draft_save')), { kind: 'effect', effect: 'save-draft' });
                add('draft-export', commandLine(tr('draft_export')), { kind: 'input', field: 'export_path' });
                add('draft-discard', commandLine(tr('draft_discard')), { kind: 'effect', effect: 'discard-draft' });
            }
            add('draft-cancel', commandLine(tr('draft_cancel')), { kind: 'back' });
            break;
        case 'execute-confirm': {
            const result = view.job?.review;
            if (result?.action === 'restore-config') {
                fact('restore-backup', tr('restore_backup', { value: result.backup_id ?? unknown }));
                fact('restore-version', tr('restore_source_version', { value: result.target ?? unknown }));
                fact('restore-config', tr('config', { value: result.config_dir }));
                fact('restore-scope', tr('restore_file_count', { count: result.files.length }));
                for (const file of result.files) add('restore:' + file, file);
            } else if (result) {
                if (result.replace_build) fact('replace-build', replacementNotice(result));
                fact('review-target', tr('review_versions', { current: result.current ?? unknown, target: result.target ?? unknown }));
                fact('review-prefix', tr('prefix', { value: result.prefix }));
                fact('review-scope', tr(result.action === 'recover-package' ? 'confirm_recover_scope' : 'confirm_package_scope'));
                add('review-config', tr('config', { value: result.config_dir }));
                if (result.action === 'recover-package' && result.backup_id) add('transaction', tr('transaction_record', { value: result.backup_id }));
                reviewDetails(result);
            }
            add('notice', tr('execute_notice'));
            add('confirm-cancel', commandLine(t('ui.hints.cancel', language)), { kind: 'back' });
            if (result && packageCanExecute(view)) add('execute-confirm',
                commandLine(tr(result.replace_build ? 'confirm_replace_build' : 'confirm_action.' + result.action)),
                { kind: 'effect', effect: 'execute' });
            break;
        }
        case 'cleanup': {
            const cleanup = view.cleanup;
            add('cleanup-message', tr(cleanup?.uncertain ? 'cleanup_uncertain' : 'cleanup_notice'));
            if (cleanup && !cleanup.rows.length) add('cleanup-empty', tr('history_empty'));
            for (const record of cleanup?.rows ?? []) {
                const removable = packageCanReview(view) && !cleanup?.uncertain && record.removable;
                const label = [record.id, record.version ?? '—', tr(record.removable ? 'cleanup_unused' : 'cleanup_protected'),
                    ...record.reasons.map(reason => tr('protect_' + reason))].join(' · ');
                add('cleanup:' + record.id, removable ? commandLine(tr('cleanup_remove') + ' · ' + label) : label,
                    removable ? { kind: 'cleanup', id: record.id } : undefined);
            }
            if (cleanup) previousAndNext(cleanup.offset, cleanup.total);
            break;
        }
        case 'cleanup-confirm': {
            const selected = view.cleanup?.rows.find(row => row.id === view.cleanupId);
            if (selected) {
                fact('cleanup-selected', tr('transaction_record', { value: selected.id }));
                fact('cleanup-version', tr('cleanup_record_version', { value: selected.version ?? unknown }));
                fact('cleanup-prefix', tr('prefix', { value: view.cleanup!.prefix }));
                fact('cleanup-scope', tr(selected.id.startsWith('execution-') ? 'confirm_execution_cleanup_scope' : 'confirm_cleanup_scope'));
                if (status?.config_dir) add('cleanup-config', tr('config', { value: status.config_dir }));
            }
            add('confirm-cancel', commandLine(t('ui.hints.cancel', language)), { kind: 'back' });
            if (selected?.removable && !view.cleanup?.uncertain && packageCanReview(view)) {
                add('cleanup-confirm', commandLine(tr('confirm_cleanup_action')), { kind: 'effect', effect: 'cleanup-apply' });
            }
            break;
        }
        case 'storage':
        case 'storage-item':
        case 'storage-restore':
        case 'storage-cleanup':
            return storageRows(view, language).map(row =>
                ({ ...row, ...(row.command ? commandLine(storageText(row.text)) : { text: storageText(row.text) }) }));
    }
    return rows;
}

function inputRows(view: PackageManager, language: Language, width: number): PackageRow[] {
    const field = view.editing!;
    const label = t('package.ui.' + field, language, { value: '' }).trim();
    if (field === 'export_path') {
        const page = pathInputWindow(label, view.input!, renderMessage(view.message ?? '', language), width, view.capacity, view.detailScroll);
        view.detailLength = page.length;
        view.detailCapacity = page.capacity;
        view.detailScroll = page.start;
        return page.rows.map((line, part) => ({ ...prependLine(part === 1 ? '› ' : '  ', line), key: 'input', part, selected: part === 1 }));
    }
    const help = field === 'target' || field === 'prefix' ? [t('package.ui.' + field + '_help', language)] : [];
    return [...[label, ...help].flatMap(line => wrapEditorLine({ text: line }, width)),
        inputView(view.input!, width)]
        .map((line, part, rows) => ({
            ...prependLine(part === rows.length - 1 ? '› ' : '  ', line),
            key: 'input', part, selected: part === rows.length - 1,
        }));
}

function confirmationDetails(rows: readonly LogicalRow[], columns: number): LogicalRow[] {
    return [...confirmationFacts(rows.filter(row => row.fact), columns), ...rows.filter(row => !row.fact && !row.command)
        .flatMap(row => wrapEditorLine(row, columns).map(line => ({ ...row, ...line })))];
}

type DetailText = Readonly<Pick<LogicalRow, 'key' | 'text' | 'fact'>>;
const storageDetailLayouts = new WeakMap<PackageManager['storage'], {
    mode: PackagePage;
    language: Language;
    columns: number;
    source: readonly DetailText[];
    details: readonly DetailText[];
}>();

function storageConfirmationDetails(view: PackageManager, rows: readonly LogicalRow[], language: Language, columns: number) {
    // The body and shortcut footer read shallow copies of the view. Share only
    // detached text by storage manager, with one layout for its active page.
    const source = rows.filter(row => !row.command).map(({ key, text, fact }) => fact ? { key, text, fact } : { key, text });
    const previous = storageDetailLayouts.get(view.storage);
    if (previous?.mode === view.mode && previous.language === language && previous.columns === columns &&
        source.length === previous.source.length && source.every((row, index) => {
            const old = previous.source[index]!;
            return row.key === old.key && row.text === old.text && row.fact === old.fact;
        })) return previous.details;

    const details = confirmationDetails(source, columns)
        .flatMap(row => nativeStorageLines(row).map(line => ({ ...row, ...line })));
    storageDetailLayouts.set(view.storage, { mode: view.mode, language, columns, source, details });
    return details;
}

function confirmationView(view: PackageManager, rows: readonly LogicalRow[], language: Language, columns: number,
    nativeStorage: boolean): PackageRow[] {
    const choices = rows.filter(row => row.command).map(row => ({ ...row, part: 0 }));
    const selection = findSelection(view, choices);
    view.rows = choices;
    view.rowIndex = selection;
    view.selected = choices[selection]?.key ?? '';
    view.part = 0;
    const details = nativeStorage ? storageConfirmationDetails(view, rows, language, columns) : confirmationDetails(rows, columns);
    const storage = view.mode === 'storage-item' || view.mode === 'storage-restore' || view.mode === 'storage-cleanup';
    const choiceCapacity = storage ? Math.max(1, view.capacity - 1) : choices.length;
    const choiceStart = Math.max(0, Math.min(selection, choices.length - choiceCapacity));
    const visibleChoices = choices.slice(choiceStart, choiceStart + choiceCapacity);
    const space = Math.max(0, view.capacity - visibleChoices.length);
    const showPosition = space >= 5 && details.length > space;
    view.detailLength = details.length;
    view.detailCapacity = Math.max(1, space - Number(showPosition));
    const page = itemDetailWindow(details, view.detailScroll, view.detailCapacity);
    view.detailScroll = page.start;
    return [
        ...page.rows.slice(0, space).map((row, part) => ({ ...row, ...prependLine('  ', row), part })),
        ...(showPosition ? [{ key: 'position', ...prependLine('  ', { text: page.summary }), part: 0 }] : []),
        ...visibleChoices.map((row, index) => {
            const selected = index + choiceStart === selection;
            const clipped = clipEditorLine(row, columns);
            const line = nativeStorage ? nativeStorageLines(clipped, true)[0]! : clipped;
            return { ...row, ...prependLine(selected ? '› ' : '  ', line), selected };
        }),
    ].slice(0, view.capacity);
}

function findSelection(view: PackageManager, rows: readonly PackageRow[]): number {
    const existing = rows.findLastIndex(row => row.key === view.selected && row.part <= view.part && packageRowCanFocus(view, row));
    if (existing >= 0) return existing;
    const recordGroup = /^(backup:|cleanup:|storage-item:)/u.exec(view.selected)?.[0];
    const inGroup = recordGroup && rows.some(row => row.key.startsWith(recordGroup));
    let best = -1;
    for (const [index, row] of rows.entries()) {
        if (!packageRowCanFocus(view, row) || inGroup && !row.key.startsWith(recordGroup)) continue;
        if (best < 0 || Math.abs(view.rowIndex - index) < Math.abs(view.rowIndex - best)) best = index;
    }
    return Math.max(0, best);
}

export function packageView(view: PackageManager, language: Language, width: number, height: number,
    shortcuts?: EditorShortcuts, automatic = false): PackageRow[] {
    const nativeStorage = !automatic && isStoragePage(view.mode);
    view.capacity = Math.max(1, nativeStorage ? Math.min(height, STORAGE_NATIVE_ROWS) : height);
    const columns = Math.max(1, width - 2);
    const confirmation = view.mode === 'execute-confirm' || view.mode === 'cleanup-confirm' ||
        view.mode === 'storage-item' || view.mode === 'storage-restore' || view.mode === 'storage-cleanup';
    if (!nativeStorage || !confirmation) storageDetailLayouts.delete(view.storage);
    // The underlying page keeps its scroll and selected field throughout editing.
    if (view.input && view.editing) return inputRows(view, language, columns).slice(-view.capacity);
    const logical = packageRows(view, language, shortcuts, automatic);
    if (confirmation) return confirmationView(view, logical, language, columns, nativeStorage);
    const rows = logical
        .flatMap(({ text, keys, ...row }) => {
            if (row.heading) return [{ ...row, text: sectionDivider(text, width), part: 0 }];
            const line = view.busy ? { text } : { text, keys };
            const lines = row.singleLine ? [clipEditorLine(line, columns)] : wrapEditorLine(line, columns);
            const wrapped = nativeStorage ? lines.flatMap(line => nativeStorageLines(line, row.singleLine)) : lines;
            return wrapped.map((line, part) => ({ ...row, ...line, part }));
        });
    const summary: PackageRow[] = [];
    if (view.mode === 'status' && rows[0]?.key === 'summary' && view.capacity >= 3) {
        const summaryRows = rows.findIndex(row => row.key !== 'summary');
        summary.push(...rows.splice(0, summaryRows).slice(0, Math.min(2, view.capacity - 2)));
        view.capacity -= summary.length;
    }
    const index = findSelection(view, rows);
    view.rows = rows;
    view.selected = rows[index]?.key ?? '';
    view.part = rows[index]?.part ?? 0;
    view.rowIndex = index;
    view.scroll = Math.max(0, Math.min(view.scroll, index, rows.length - view.capacity));
    if (index >= view.scroll + view.capacity) view.scroll = index - view.capacity + 1;
    return [...summary.map(row => ({ ...row, ...prependLine('  ', row) })), ...rows.slice(view.scroll, view.scroll + view.capacity).map((row, offset) => {
        if (row.heading) return row;
        const selected = view.scroll + offset === index;
        return { ...row, ...prependLine(selected && row.command ? '› ' : '  ', row), selected };
    })];
}
