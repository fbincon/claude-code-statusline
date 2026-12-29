import type { SourceInspection, SourceContext, SourceDefinition, SourceJob, SourceView } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { latestSourceJob } from './source-compatibility.js';
import { sourceObservationPending } from './source-observation.js';

export function sourceReason(value: string, language: Language): string {
    return t('sources.error.' + value, language, {}, t('sources.reason.' + value, language, {}, value));
}

export function sourceJobLine(job: SourceJob, language: Language): string {
    if (sourceObservationPending(job)) {
        if (job.state === 'failed') return t('ui.refresh.checking_timeout', language);
        return t('sources.refresh_progress', language);
    }
    return t('sources.refresh_outcome', language, {
        state: t('sources.reason.' + job.state, language), reason: sourceReason(job.reason, language),
    });
}

export function sourceValueOrigin(view: SourceView): 'current' | 'last_success' | 'unknown' | null {
    if (view.value === null) return null;
    if (view.state === 'partial') return view.value_origin ?? 'unknown';
    return view.state === 'valid' ? 'current' : 'last_success';
}

/** Shared readable presentation; raw observations remain available separately. */
export function sourceSummary(report: SourceInspection, language: Language, context?: SourceContext): string[] {
    const tr = (key: string, params: Record<string, unknown> = {}) => t('sources.' + key, language, params);
    const unknown = t('task.unknown', language);
    const { source } = report;
    const selected = context ? latestSourceJob(report.jobs, source, context) : null;
    const lines = [source.name, ...sourceObservationLines(report, selected, language, context)];
    const history = report.jobs.filter(job => job.id !== selected?.id);
    if (history.length) lines.push(tr('summary_history'));
    for (const job of history) {
        lines.push(tr('summary_job', { id: job.id, state: tr('reason.' + job.state), reason: sourceReason(job.reason, language) }));
        lines.push(tr('summary_context', { project: job.context.project ?? unknown, session: job.context.session ?? unknown,
            agent: job.context.agent ?? unknown }));
        if (job.context.branch || job.context.head)
            lines.push((job.context.branch ?? unknown) + ' · ' + (job.context.head ?? unknown));
        if (job.result) {
            lines.push(tr('summary_result', { duration: job.result.duration_ms, code: job.result.exit_code ?? unknown, time: job.result.finished_at }));
            if (job.result.summary) lines.push(job.result.summary);
        }
    }
    return lines;
}

export function sourceObservationLines(report: SourceInspection | null, job: SourceJob | null, language: Language,
    context?: SourceContext): string[] {
    const tr = (key: string, params: Record<string, unknown> = {}) => t('sources.' + key, language, params);
    if (!report) return job ? [sourceJobLine(job, language)] : [tr('observation_unavailable')];
    const { source, view, automatic } = report;
    const reason = sourceReason(view.reason, language);
    const value = view.value === '' ? '""' : String(view.value);
    // A completed job can publish a missing observation. The view then carries the
    // last successful value and its own observation time and TTL.
    const origin = sourceValueOrigin(view), retained = origin === 'last_success';
    const missed = job && !sourceObservationPending(job) && job.reason === view.reason &&
        (retained || view.state === 'partial' && view.value === null || ['missing', 'error', 'unsupported'].includes(view.state) && view.reason !== 'not_refreshed');
    const stopped = job && !sourceObservationPending(job) && (job.state === 'failed' || job.state === 'cancelled');
    const lines: string[] = [];
    if (missed) lines.push(tr('no_new_value', { reason }));
    else if (stopped) lines.push(sourceJobLine(job, language));
    if (view.value !== null) {
        const label = retained || stopped && view.state !== 'partial' ? 'retained_value'
            : origin === 'unknown' ? 'partial_value_origin_unknown' : 'observed_value';
        lines.push(tr(label, { value: view.unit ? value + ' ' + view.unit : value, freshness: tr('reason.' + view.freshness) }));
    }
    else if (!missed) lines.push(tr('no_observation', { reason }));
    if (job && !stopped) lines.push(sourceJobLine(job, language));
    if (view.value !== null && view.reason !== 'valid' && !missed) lines.push(tr('summary_reason', { reason }));
    if (view.value !== null) lines.push(view.observed_at
        ? tr('observed_at', { value: view.observed_at }) : tr('observed_time_missing'));
    if (job?.result) {
        const { finished_at, duration_ms, exit_code } = job.result;
        lines.push(tr('summary_result', { time: finished_at, duration: duration_ms, code: exit_code ?? '—' }));
    }
    const lastSuccess = report.last_success ?? automatic.last_success;
    if (lastSuccess && view.observed_at !== lastSuccess)
        lines.push(tr('summary_success', { value: lastSuccess }));
    if (view.reason === 'branch_mismatch' && view.fields)
        lines.push(tr('github_branch_mismatch_details', { configured: view.fields.configured_branch, current: view.fields.current_branch }));
    if (view.value !== null)
        lines.push(tr('summary_value_origin', { source: tr(source.kind === 'command' ? 'kind_command' : source.kind) }));
    if (job)
        lines.push(tr('summary_attempt', { time: job.started_at, trigger: tr('trigger.' + job.trigger), id: job.id }));
    else if (automatic.last_attempt)
        lines.push(tr('summary_scheduled_attempt', { value: automatic.last_attempt }));
    else
        lines.push(tr('summary_no_attempt'));
    lines.push(tr(source.enabled ? 'permission_saved' : 'permission_disabled'));
    if (source.kind !== 'json') {
        lines.push(tr(automatic.state === 'off' ? 'automatic_permission_disabled' : 'automatic_permission_saved'));
        lines.push(tr('summary_state', { state: tr('reason.' + automatic.state), reason: sourceReason(automatic.reason, language) }));
        if (automatic.next_at) lines.push(tr('summary_next', { value: automatic.next_at, interval: automatic.interval_seconds }));
        if (automatic.state !== 'off') lines.push(tr('runtime_required'));
    }
    lines.push(sourceScopeLine(source, language));
    if (context) {
        const unset = t('review.value.unset', language);
        lines.push(tr('summary_context', { project: context.project ?? unset, session: context.session ?? unset, agent: context.agent ?? unset }));
    }
    const summary = job?.result?.summary;
    if (summary && (source.kind === 'command' || summary !== String(view.value))) lines.push(summary);
    return lines;
}

function sourceScopeLine(source: SourceDefinition, language: Language): string {
    const all = t('sources.scope_all', language);
    return t('sources.summary_scope', language, {
        project: source.scope.project ?? all, session: source.scope.session ?? all, agent: source.scope.agent ?? all,
    });
}

export function sourceReviewLines(source:SourceDefinition,language:Language):string[]{
    const tr=(key:string)=>t('sources.'+key,language);
    const primary = source.kind === 'json' ? ['path', 'pointer']
        : source.kind === 'github' ? ['host', 'repository', 'account', 'branch', 'pr'] : ['executable', 'args', 'cwd', 'input'];
    const fieldLine = ([key, value]: [string, unknown]) => {
        const display = key === 'branch' && value === null ? tr('github_branch_follow')
            : (key === 'pointer' || key === 'observed_at_pointer') && value === '' ? tr('pointer_root')
            : typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '—');
        return tr('field.' + key) + ': ' + display;
    };
    const settings = Object.entries(source.settings);
    return [...primary.map(key => fieldLine([key, source.settings[key as keyof SourceDefinition['settings']]])),
        sourceScopeLine(source, language), tr('access_' + source.kind),
        ...settings.filter(([key]) => !primary.includes(key)).map(fieldLine),
        tr('field.name') + ': ' + source.name, tr('field.id') + ': ' + source.id,
        tr('field.ttl_seconds') + ': ' + source.ttl_seconds];
}
