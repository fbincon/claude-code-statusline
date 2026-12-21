import type { Operation, ResultFor, SourceContext, SourceDefinition, SourceInspection, SourceJob } from '../contracts/ui.js';
import { text, type LocalizedText } from '../i18n/messages.js';
import { BackendError } from './backend.js';
import type { Editor } from './draft.js';
import { ACTIVE_REFRESH_MS, IDLE_REFRESH_MS, MAX_REFRESH_BACKOFF_MS } from './refresh-policy.js';
import { observationContext, sameContext } from './source-compatibility.js';
import type { SourceManager } from './source-manager.js';

export const SOURCE_CHECKS_PAGE_SIZE = 16;

type SourceReadOperation = Extract<Operation, 'source_status' | 'source_inspect'>;
interface SourceReader {
    request<O extends SourceReadOperation>(operation: O, payload: unknown): ResultFor<O> | Promise<ResultFor<O>>;
}

const readErrors = new WeakMap<SourceManager, LocalizedText>();
const finalInspectionRetries = new WeakMap<NonNullable<SourceManager['observation']>, number>();

export function sourceReadFailed(view: SourceManager, error: unknown): boolean {
    const message = error instanceof BackendError && error.localization ? error.localization : text('sources.failed');
    const changed = JSON.stringify(view.message) !== JSON.stringify(message);
    readErrors.set(view, message);
    view.message = message;
    return changed;
}

export function clearSourceReadError(view: SourceManager): boolean {
    if (view.message !== readErrors.get(view)) return false;
    readErrors.delete(view);
    view.message = null;
    return true;
}

/** A deadline projection can precede the worker's durable terminal state. */
export function sourceObservationPending(job: SourceJob): boolean {
    return job.state === 'running' || job.state === 'failed' && job.reason === 'timeout' && !job.result;
}

export function applicableJob(job: SourceJob, source: SourceDefinition, context: SourceContext): boolean {
    return job.source_id === source.id && job.source_revision === source.revision &&
        sameContext(job.context, observationContext(source, context));
}

export function firstSourceAction(source: SourceDefinition, pending: boolean, writable: boolean): 'review' | 'refresh' | 'diagnose' {
    if (!writable) return 'diagnose';
    if (!source.enabled) return 'review';
    return pending ? 'diagnose' : 'refresh';
}

export function sourceObservationJob(editor: Editor): SourceJob | null {
    const view = editor.sources;
    const point = view?.observation;
    if (!view || view.closed || !point || point.id !== view.selected ||
        !['actions', 'diagnose', 'checks', 'raw'].includes(view.page)) return null;
    const definition = view.library?.sources.find(source => source.id === point.id);
    if (!definition || definition.revision !== point.revision) return null;
    // Newer work started by another consumer cannot replace an explicitly selected job.
    const matches = (job: SourceJob) => applicableJob(job, definition, point.context);
    if (point.job) return matches(point.job) ? point.job : null;
    let latest: SourceJob | null = null;
    for (const job of [...(view.inspection?.jobs ?? []), ...view.jobs]) {
        if (matches(job) && (!latest || Date.parse(job.started_at) >= Date.parse(latest.started_at))) latest = job;
    }
    return latest;
}

function sameJob(previous: SourceJob, next: SourceJob): boolean {
    return previous.id === next.id && previous.source_id === next.source_id && previous.source_revision === next.source_revision &&
        previous.identity === next.identity && previous.owner === next.owner && sameContext(previous.context, next.context);
}

function displayedReport(view: SourceManager, report: SourceInspection | null): string | null {
    if (!report) return null;
    if (view.page === 'raw' || view.details.length) return JSON.stringify(report);
    if (view.page === 'checks')
        return JSON.stringify([report.source.settings.repository, report.source.settings.branch, report.checks_context,
            report.checks_observed_at, report.offset, report.total, report.checks]);
    return JSON.stringify(report, (key, value) => key === 'consumers' ? undefined : value);
}

export function verifySourceInspection(report: SourceInspection, source: SourceDefinition, offset: number, context: SourceContext): SourceInspection {
    if (report.offset !== offset || report.source.id !== source.id || report.source.revision !== source.revision ||
        report.checks_context && !sameContext(report.checks_context, observationContext(source, context)))
        throw new BackendError('source_identity', text('sources.error.identity'));
    return report;
}

/** Replace an invalid check page with the closest remaining page for the same source. */
export async function readSourceInspection(backend: SourceReader, source: SourceDefinition, context: SourceContext,
    offset: number, checks: boolean, active: () => boolean): Promise<SourceInspection | null> {
    const read = async (requested: number) => {
        if (!active()) return null;
        const report = await backend.request('source_inspect', { id: source.id, context, offset: requested });
        return active() ? verifySourceInspection(report, source, requested, context) : null;
    };
    const lastPage = (total: number) => Math.max(0, Math.floor((total - 1) / SOURCE_CHECKS_PAGE_SIZE)) * SOURCE_CHECKS_PAGE_SIZE;
    const report = await read(offset);
    if (!checks || !report || offset <= lastPage(report.total)) return report;
    const last = await read(lastPage(report.total));
    // A second shrink can race the recovery read. Page zero is always valid.
    return last && last.offset > lastPage(last.total) ? read(0) : last;
}

function expiry(view: SourceManager): number | null {
    const report = view.inspection;
    if (!report) return null;
    const observedAt = view.page === 'checks' && report.checks.length ? report.checks_observed_at
        : view.page === 'diagnose' && !view.details.length && report.view.value !== null && report.view.freshness === 'current'
            ? report.view.observed_at : null;
    const time = observedAt ? Date.parse(observedAt) : NaN;
    return Number.isFinite(time) ? time + report.source.ttl_seconds * 1000 + 1 : null;
}

export function sourceFreshnessExpired(view: SourceManager): boolean {
    const deadline = expiry(view);
    return deadline !== null && view.inspectedAt !== undefined && view.inspectedAt >= deadline;
}

/** A visible cached observation can age in place without another backend request. */
export function sourceExpiryTarget(editor: Editor) {
    const view = editor.sources;
    if (!view || view.closed || view.paused || !view.observation || sourceFreshnessExpired(view)) return null;
    const point = view.observation, report = view.inspection, page = view.page, offset = view.offset;
    const deadline = expiry(view);
    if (deadline === null || !report || report.source.id !== view.selected || report.source.id !== point.id ||
        report.source.revision !== point.revision || !view.library?.sources.some(source => source.id === point.id && source.revision === point.revision))
        return null;
    return {
        owner: point,
        key: JSON.stringify([page, offset, deadline]),
        deadline,
        expire(now: number): boolean {
            if (editor.sources !== view || view.closed || view.paused || view.observation !== point || view.selected !== point.id ||
                view.page !== page || view.offset !== offset || expiry(view) !== deadline ||
                !view.library?.sources.some(source => source.id === point.id && source.revision === point.revision) ||
                sourceFreshnessExpired(view) || now < deadline) return false;
            view.inspectedAt = now;
            return true;
        },
    };
}

function lostIdentity(error: unknown): boolean {
    return error instanceof BackendError && ['source_identity', 'identity', 'not_found', 'invalid_request'].includes(error.code);
}

/** Hosts supply the scheduler and transport; this read only prepares a guarded UI update. */
export function sourceObservationTarget(editor: Editor) {
    const view = editor.sources;
    const job = sourceObservationJob(editor);
    if (!view || !job || !view.observation) return null;
    const point = view.observation;
    const page = view.page;
    const offset = view.offset;
    const paused = !!view.paused;
    const pending = sourceObservationPending(job);
    const retry = finalInspectionRetries.get(point);
    const source = view.library!.sources.find(source => source.id === point.id)!;
    // The first visible row is a selection too, even before the user moves the cursor.
    const retainAction = () => {
        if (page === 'actions' && view.action === null) view.action = firstSourceAction(source, pending, !point.unavailable);
    };
    const currentView = () => editor.sources === view && !view.closed && view.observation === point &&
        view.page === page && view.offset === offset && !!view.paused === paused && sourceObservationJob(editor) === job;
    return {
        owner: point,
        key: JSON.stringify([job.id, page, offset]),
        paused,
        interval: point.unavailable ? null : pending ? job.state === 'running' ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS : retry ?? null,
        async read(backend: SourceReader, manual: boolean, active: () => boolean = currentView): Promise<() => boolean> {
            if (!active() || !currentView() || !manual && (paused || point.unavailable || !pending && !retry)) return () => false;
            const current = retry && !manual ? job : await backend.request('source_status', { id: job.id });
            if (!active() || !currentView()) return () => false;
            if (!sameJob(job, current)) throw new BackendError('source_identity', text('sources.error.identity'));
            let report: SourceInspection | null = null;
            let inspectionFailure: { error: unknown; retryable: boolean } | null = null;
            if (!sourceObservationPending(current)) {
                try {
                    report = await readSourceInspection(backend, source, point.context, offset, page === 'checks', () => active() && currentView());
                } catch (error) {
                    if (!active() || !currentView()) return () => false;
                    // A verified job result remains valid if the source was removed before this read.
                    inspectionFailure = { error, retryable: !lostIdentity(error) };
                }
            }
            return () => {
                if (!active() || !currentView()) return false;
                retainAction();
                if (inspectionFailure?.retryable)
                    finalInspectionRetries.set(point, retry ? Math.min(MAX_REFRESH_BACKOFF_MS, 2 * retry) : IDLE_REFRESH_MS);
                else finalInspectionRetries.delete(point);
                if (report || !inspectionFailure) point.unavailable = false;
                else if (!inspectionFailure.retryable) point.unavailable = true;
                const noticeChanged = inspectionFailure ? sourceReadFailed(view, inspectionFailure.error) : clearSourceReadError(view);
                const changed = JSON.stringify(current) !== JSON.stringify(job);
                if (!changed && !report) { point.job = job; return noticeChanged; }
                const showJob = job.state !== current.state || job.reason !== current.reason ||
                    sourceObservationPending(job) !== sourceObservationPending(current) ||
                    page === 'raw' && changed || page === 'diagnose' &&
                    (view.details.length ? changed : JSON.stringify(job.result) !== JSON.stringify(current.result));
                const showReport = report && displayedReport(view, report) !== displayedReport(view, view.inspection);
                const wasExpired = sourceFreshnessExpired(view);
                const replace = (row: SourceJob) => sameJob(row, job) ? current : row;
                point.job = current;
                view.jobs = view.jobs.map(replace);
                if (report) {
                    if (view.offset !== report.offset) view.scroll = 0;
                    view.offset = report.offset;
                    view.inspection = report;
                    view.inspectedAt = Date.now();
                }
                else if (view.inspection) view.inspection = { ...view.inspection, jobs: view.inspection.jobs.map(replace) };
                if (view.details.length && view.inspection) view.details = JSON.stringify(view.inspection, null, 2).split('\n');
                const clearStarted = !sourceObservationPending(current) && view.message?.key === 'sources.refresh_started';
                if (clearStarted) view.message = null;
                return Boolean(noticeChanged || clearStarted || showJob || showReport || wasExpired !== sourceFreshnessExpired(view));
            };
        },
        failed(error: unknown): boolean {
            if (!currentView()) return false;
            retainAction();
            if (lostIdentity(error)) point.unavailable = true;
            return sourceReadFailed(view, error);
        },
    };
}
