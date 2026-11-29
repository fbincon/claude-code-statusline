import { findTurn, lifecycleId, type TaskStore } from '../tasks/model.js';
import { numeric, type Data } from '../values.js';
import type { LiveState } from './state.js';

export type AgentEndEvidence = number | { startedAt: number; endedAt: number };
interface AgentTurnEnd { startedAt: number; endedAt: number | null; promptId: string | null }

/** Each turn has its own stable identity. The agent summary spans all of its turns. */
export function latestAgentTurnEnds(state: LiveState, startedBy = Infinity): Map<string, AgentTurnEnd> {
    const latest = new Map<string, AgentTurnEnd>();
    if (state.epoch === null || (numeric(state.loaded_at_ms) ?? -1) > startedBy) return latest;

    for (const turn of Object.values(state.turns)) {
        if (turn.epoch !== state.epoch || typeof turn.agent_id !== 'string' || turn.start_observed !== true) continue;
        const startedAt = numeric(turn.started_at_ms);
        if (startedAt === null || !Number.isFinite(startedAt) || startedAt < 0 || startedAt > startedBy) continue;

        const previous = latest.get(turn.agent_id);
        if (previous && startedAt <= previous.startedAt) {
            if (startedAt === previous.startedAt) previous.endedAt = null;
            continue;
        }
        const end = ['completed', 'failed', 'interrupted'].includes(turn.status as string) ? numeric(turn.ended_at_ms) : null;
        const endedAt = end !== null && Number.isFinite(end) && end >= startedAt ? end : null;
        const promptId = typeof turn.prompt_id === 'string' ? turn.prompt_id : null;
        latest.set(turn.agent_id, { startedAt, endedAt, promptId });
    }
    return latest;
}

/** Classic hooks can prove a new execution when the start identifies a distinct current user prompt. */
export function classicResumePrompt(history: TaskStore, previous: Data, requested: unknown, at: number): string | null {
    const prompt = lifecycleId(requested), started = numeric(previous.started_at_ms), ended = numeric(previous.ended_at_ms);
    if (prompt === null || prompt !== history.current_prompt_id || prompt === (previous.run_prompt_id ?? previous.prompt_id) ||
        started === null || !Number.isFinite(started) || (ended !== null && ended >= at)) return null;
    const turn = findTurn(history, prompt);
    if (!turn || turn.prompt_id !== prompt || turn.status !== 'running' || turn.configuration_prompt || turn.historical_frozen) return null;
    const submitted = numeric(turn.started_wall_ns);
    return submitted !== null && started < submitted / 1e6 && submitted / 1e6 <= at ? prompt : null;
}
