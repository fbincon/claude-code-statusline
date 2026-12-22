import { isDeepStrictEqual } from 'node:util';
import type { TaskDetails } from '@fbincon/statusline-core/contracts/ui';
import type { PackageManager } from '@fbincon/statusline-core/editor/package-manager';
import { packageObservationTarget } from '@fbincon/statusline-core/editor/package-observation';
import { receiveTask, sameTaskRows, taskIsActive, taskPreferenceFailure, taskReadFailure,
    taskViewerView, type TaskRow, type TaskViewer } from '@fbincon/statusline-core/editor/task-viewer';
import type { Language } from '@fbincon/statusline-core/i18n/messages';
import { ACTIVE_REFRESH_MS, IDLE_REFRESH_MS, type RefreshTarget } from './foreground-refresh.js';
import { observeBackend } from './observation-backend.js';
import type { Backend } from './session.js';

export { packageRefreshError } from '@fbincon/statusline-core/editor/package-observation';
export { packageProgressInterval as packageRefreshInterval } from '@fbincon/statusline-core/editor/package-manager';

const taskPanes = new WeakMap<TaskViewer, { width: number; height: number; rows: TaskRow[] }>();

export function externalTaskRows(view: TaskViewer, width: number, height: number): TaskRow[] {
    const rows = taskViewerView(view, width, height);
    taskPanes.set(view, { width, height, rows });
    return rows;
}

function taskInterval(view: TaskViewer): number | null {
    if (view.closed || view.busy || view.input || !view.session) return null;
    return taskIsActive(view) ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS;
}

export function taskRefreshInterval(view: TaskViewer): number | null {
    return view.paused ? null : taskInterval(view);
}

/** IPC clones every result. Share unchanged sections so terminal navigation and
 * elapsed-time updates can keep the existing Unicode wrapping cache. */
function shareTaskSections(previous: TaskDetails | null, next: TaskDetails): TaskDetails {
    if (!previous || previous.session_id !== next.session_id || previous.prompt_id !== next.prompt_id) return next;
    const share = <T>(old: T, current: T) => isDeepStrictEqual(old, current) ? old : current;
    return { ...next, agents: share(previous.agents, next.agents), evidence: share(previous.evidence, next.evidence),
        limitations: share(previous.limitations, next.limitations) };
}

export function taskRefresh(view: TaskViewer, backend: Backend, language?: Language): RefreshTarget | null {
    const interval = taskInterval(view);
    if (interval === null) return null;
    const { session, prompt, generation } = view;
    const paused = Boolean(view.paused);
    const current = () => taskInterval(view) !== null && view.session === session &&
        view.prompt === prompt && view.generation === generation && Boolean(view.paused) === paused;
    let preferences: Pick<TaskViewer, 'language' | 'warning'> | undefined;
    const applyPreferences = () => {
        if (!preferences) return false;
        const changed = view.language !== preferences.language || !isDeepStrictEqual(view.warning, preferences.warning);
        Object.assign(view, preferences);
        return changed;
    };
    return {
        owner: view, key: JSON.stringify([generation, session, prompt]), interval, paused, rereadOnManualJoin: true,
        announceRead: reason => reason === 'manual' || !view.report && !view.error,
        async read(signal, reason) {
            if (signal.aborted || !current() || paused && reason !== 'manual') return () => false;
            preferences = undefined;
            if (reason !== 'automatic') {
                try {
                    const result = await observeBackend(backend, 'read_ui_preferences', {}, signal);
                    preferences = { language: language ?? result.ui_language, warning: result.warning };
                } catch {
                    signal.throwIfAborted();
                    preferences = taskPreferenceFailure(language);
                }
            }
            const snapshot = await observeBackend(backend, 'task_details', { session_id: session, prompt_id: prompt }, signal);
            return () => {
                if (signal.aborted || !current()) return false;
                const previous = view.report, previousError = view.error, previousFailures = view.failedSources;
                const result = shareTaskSections(previous, snapshot);
                const changed = !previous || !isDeepStrictEqual({ ...previous, captured_at: result.captured_at }, result);
                const before = taskPanes.get(view);
                receiveTask(view, result);
                const preferencesChanged = applyPreferences();
                if (view.failedSources.length) return {
                    changed: preferencesChanged || !isDeepStrictEqual(previousError, view.error) ||
                        !isDeepStrictEqual(previousFailures, view.failedSources),
                    failed: true,
                };
                if (preferencesChanged || previousError || !previous ||
                    Boolean(previous.agents.length) !== Boolean(result.agents.length)) return true;
                if (reason !== 'automatic' && previous.captured_at !== result.captured_at) return true;
                return changed && (!before || !sameTaskRows(before.rows, externalTaskRows(view, before.width, before.height)));
            };
        },
        failed(error) {
            if (!current()) return false;
            const hadSourceDetails = view.failedSources.length > 0;
            const message = taskReadFailure(view, error);
            const changed = hadSourceDetails || !isDeepStrictEqual(message, view.error);
            view.error = message;
            return applyPreferences() || changed;
        },
    };
}

export function packageRefresh(view: PackageManager, backend: Backend): RefreshTarget | null {
    const target = packageObservationTarget(view);
    return target && {
        ...target,
        read: (signal, reason) => target.read({
            request: (operation, payload, control) => observeBackend(backend, operation, payload, signal, control),
        }, reason === 'manual', () => !signal.aborted),
    };
}
