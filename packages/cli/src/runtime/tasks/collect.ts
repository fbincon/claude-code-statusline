import { int, numeric, object, truth, string, type Data } from '@fbincon/statusline-core/runtime/values';
import { roundedInteger } from '@fbincon/statusline-core/runtime/transcript';
import { findTurn, lifecycleId, type Turn } from '@fbincon/statusline-core/runtime/tasks/model';
import { mainExecutionObserved, supersededSubmission } from '@fbincon/statusline-core/runtime/tasks/identity';
import { registryStatus } from '../registry.js';
import { TaskService } from './service.js';
export function localCommandIsCurrent(local: unknown, payload: string | null, real: string | null, lastPrompt: unknown): boolean {
    if (!object(local))
        return false;
    const prompt = truth(local.prompt_id) ? string(local.prompt_id) : null;
    if (prompt && real && prompt === real)
        return false;
    if (payload)
        return prompt !== null && prompt === payload;
    const ts = numeric(local.ts), last = numeric(lastPrompt);
    return ts !== null && (lastPrompt == null || last !== null && ts > last);
}
export function collectTask(service: TaskService, sessionId: unknown, promptId: unknown, lastPrompt: unknown, entry: Data | null): Turn | null {
    if (!truth(sessionId))
        return null;
    const session = string(sessionId), payload = lifecycleId(promptId), real = lifecycleId(entry?.last_prompt_id);
    const local = localCommandIsCurrent(entry?.last_local_command, payload, real, lastPrompt);
    if (local && !real)
        return null;
    const history = service.store.load(session), timestamp = numeric(lastPrompt);
    const realTime = timestamp !== null && Number.isFinite(timestamp * 1e9) ? roundedInteger(timestamp * 1e9) : null;
    const current = history?.current_prompt_id ? findTurn(history, history.current_prompt_id) : null;
    // The ledger's current task is useful when statusline stdin omits a prompt ID.
    // An explicit unknown prompt cannot borrow another task's clock.
    let effective = real ?? payload ?? (promptId == null ? current?.prompt_id ?? null : null);
    const latestHuman = int(current?.started_wall_ns, false) ?? realTime;
    const configure = history?.turns.reduce<Turn | null>((latest, record) => {
        const started = int(record.started_wall_ns, false);
        return record.configuration_prompt && started !== null && (latestHuman === null || started > latestHuman) &&
            (realTime === null || started > realTime) && (!latest || started > (int(latest.started_wall_ns, false) ?? 0n)) ? record : latest;
    }, null);
    if (configure)
        effective = configure.prompt_id;
    else if (history && payload && payload !== real) {
        const state = findTurn(history, payload), started = int(state?.started_wall_ns, false);
        if (state?.status === 'running' && !state.configuration_prompt && (realTime === null || started !== null && started > realTime))
            effective = payload;
    }
    if (!effective)
        return null;
    let state = history ? findTurn(history, effective) : null;
    if (state && state !== current && supersededSubmission(state) && current && !current.configuration_prompt) {
        const start = int(current.started_wall_ns, false), ended = int(state.ended_wall_ns, false), previous = int(state.started_wall_ns, false);
        if (start !== null && previous !== null && ended !== null && start > previous && start >= ended &&
            (['completed', 'failed', 'interrupted'].includes(current.status) || current.status === 'running' &&
                (current.submission_verified || mainExecutionObserved(current, service.context.sample().wall_ns))))
            return current;
    }
    if (!state && real === effective && realTime !== null) {
        try {
            service.transcript(session, [{ kind: 'prompt', prompt_id: effective, wall_ns: realTime }]);
            state = service.store.state(session, effective);
        }
        catch {
            state = null;
        }
    }
    // An unchecked transcript may contain newer activity than the registry.
    // Read the published clock without applying any registry transition.
    if (entry === null || state?.status !== 'running')
        return state;
    const sessionState = registryStatus(service.context, session, service.io);
    if (sessionState) {
        const end = int(sessionState.status_updated_wall_ns, false), start = int(state.started_wall_ns, false);
        const status = ['idle', 'busy'].includes(String(sessionState.status)) ? String(sessionState.status) : 'other';
        const previous = object(state.registry_observation) ? int(state.registry_observation.wall_ns, false) : null;
        if (end !== null && end <= service.context.sample().wall_ns && (start === null || end >= start) && (status === 'idle' || previous === null || end > previous)) {
            try {
                service.registry(session, effective, end, status, entry.turn_file);
                state = service.store.state(session, effective) ?? state;
            }
            catch { /* Keep the last trustworthy lifecycle view. */ }
        }
    }
    return state;
}
