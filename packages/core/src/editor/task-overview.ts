import type { TaskDetails, TaskEvidence } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { displayWidth } from '../unicode/index.js';
import { taskColumns, taskDuration, taskText } from './task-format.js';
import { taskSourceName, taskStatusText } from './task-sources.js';
import type { TaskRow, TaskViewer } from './task-viewer.js';
import { wrapText } from './text.js';

const activeTasks = new Set(['running', 'queued', 'pending', 'main', 'waiting', 'waiting agents', 'main wrap-up']);

export function taskIsActive(view: TaskViewer): boolean {
    return activeTasks.has(view.report?.status ?? '');
}

export function unavailableStore(entry: TaskEvidence): boolean {
    return (entry.source === 'task_store' || entry.source === 'live_store') &&
        ['source_unavailable', 'invalid_field', 'session_mismatch', 'preferences_unavailable'].includes(entry.status);
}

function missingTask(report: TaskDetails, language: Language): string | null {
    const reason = report.limitations.find(value =>
        ['no_current_task', 'ambiguous_current_task', 'ambiguous_owner', 'explicit_task_not_found'].includes(value));
    if (!reason) return null;
    if (reason === 'explicit_task_not_found') return t('task.limit.explicit_task_not_found', language);
    if (reason === 'no_current_task' && ['task_store', 'live_store'].every(source =>
        report.evidence.some(entry => entry.source === source && entry.status === 'not_observed')))
        return t('task.overview.no_records', language);
    return t('task.overview.' + reason, language);
}

function checklist(report: TaskDetails, language: Language): string {
    if (!report.progress) return '';
    const source = report.evidence.find(item => item.source === 'native.checklist' && item.scope === 'task');
    const { completed, total } = report.progress;
    const count = t('task.overview.progress', language, { value: completed + '/' + total });
    const qualifiers: string[] = [];
    if (source?.status === 'incomplete') qualifiers.push(t('task.overview.incomplete', language));
    if (source?.freshness === 'stale') qualifiers.push(t('task.overview.old_checklist', language));
    return [count, ...qualifiers].join(' · ');
}

/** Keep the time, phase and checklist tied to their own evidence. No report
 * timestamp or host heartbeat is evidence that an old task is still running. */
export function taskOverview(view: TaskViewer, width: number): { rows: TaskRow[]; agents: boolean } {
    const { language, report } = view;
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, language, params);
    const rows: TaskRow[] = [];
    const add = (key: string, value: string, style: Pick<TaskRow, 'heading' | 'alert' | 'muted'> = {}) => {
        wrapText([taskText(value)], width).forEach((text, index) => rows.push({ key: key + ':' + index, text, ...style }));
    };
    const missing = (stores: TaskEvidence[]) => {
        if (stores.length) add('unavailable', tr('task.viewer.unavailable_sources', {
            sources: stores.map(entry => taskSourceName(entry.source, language)).join(', '),
        }), { alert: true });
    };
    if (!report) {
        missing(view.failedSources);
        add('empty', tr(!view.session ? 'task.viewer.set_session' : view.error ? 'task.viewer.retry_read' : 'task.viewer.waiting'));
        return { rows, agents: false };
    }
    const reason = missingTask(report, language);
    if (reason) {
        add('current', reason, { heading: true });
        if (view.prompt) add('requested', tr('task.prompt', { value: view.prompt }));
        missing(report.evidence.filter(unavailableStore));
        return { rows, agents: false };
    }

    const state = report.status === null ? tr('task.overview.no_state') : taskStatusText(report.status, language);
    const stale = taskIsActive(view) && report.evidence.some(entry =>
        entry.source === 'task_store' && entry.scope === 'task' && entry.freshness === 'stale');
    const phase = !stale && taskIsActive(view) && report.phase && report.phase !== report.status
        ? taskStatusText(report.phase, language) : '';
    const description = stale ? tr('task.overview.unconfirmed') + ' · ' + tr('task.overview.previous', { value: state })
        : phase ? state + ' · ' + phase : state;
    const duration = (key: string, seconds: number) => tr('task.overview.' + key, { value: taskDuration(seconds) });
    const elapsed = report.elapsed_seconds === null ? '' : duration('elapsed', report.elapsed_seconds);
    const inline = elapsed && displayWidth(description + '  ' + elapsed) <= width;
    add('status', inline ? taskColumns(description, elapsed, width) : description,
        { heading: true, alert: stale || report.status === 'failed' || report.status === 'interrupted' });
    if (elapsed && !inline) add('elapsed', elapsed);
    if (!elapsed && report.limitations.includes('elapsed_unavailable')) add('elapsed', tr('task.overview.no_duration'), { muted: true });
    if (view.failedSources.length) missing(view.failedSources);
    else missing(report.evidence.filter(unavailableStore));

    const progress = checklist(report, language);
    const active = report.active_seconds === null ? '' : duration('active', report.active_seconds);
    if (progress && active && displayWidth(progress + '  ' + active) <= width) {
        add('progress', taskColumns(progress, active, width));
    } else {
        if (progress) add('progress', progress);
        if (active) add('active', active);
    }
    const timing = report.evidence.find(entry => entry.source === 'native_task_timing' && entry.scope === 'task');
    if (!active && timing) {
        if (timing.status === 'wait_coverage_missing') add('timing', tr('task.overview.missing_wait'), { muted: true });
        else if (['incomplete', 'abnormal_clock', 'native_timing_disabled', 'missing_start'].includes(timing.status))
            add('timing', tr('task.overview.missing_active', { reason: tr('task.limit.' + timing.status) }), { muted: true });
    }
    return { rows, agents: true };
}
