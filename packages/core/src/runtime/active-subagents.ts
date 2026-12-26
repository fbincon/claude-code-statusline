import type { Sample } from '../timing/sample.js';
import { findAgentOwner } from './tasks/agents.js';
import { agentNotificationIds, lifecycleId, type TaskStore } from './tasks/model.js';
import { int, numeric, object, own } from './values.js';

export const ACTIVE_SUBAGENT_LIMIT = 256;
const ACTIVE = new Set(['pending', 'running', 'waiting', 'paused']);
const TERMINAL = new Set(['completed', 'failed', 'killed', 'cancelled', 'canceled', 'interrupted']);

interface Clock {
    wall_ms: number;
    boot_ms: number | null;
}
interface Agent {
    id: string;
    phase: 'active' | 'ended' | 'absent';
    began: Clock | null;
    observed: Clock;
    prompt_id: string | null;
    previous_prompt_id: string | null;
    background: boolean;
}
export interface ActiveSubagentState {
    schema: 1;
    session_id: string;
    boot_id: string | null;
    boundary: Clock | null;
    ended: boolean;
    known: boolean;
    limited: boolean;
    updated_at_ms: number;
    background_at: Clock | null;
    agents: Agent[];
}
type Background = Map<string, 'active' | 'ended'>;
export type SubagentActivity =
    | { kind: 'session-start'; session: string; known: boolean }
    | { kind: 'session-end'; session: string }
    | { kind: 'agent-start'; session: string; id: string; prompt: string | null }
    | { kind: 'agent-end'; session: string; id: string; prompt: string | null; background: Background | null }
    | { kind: 'agent-delivery'; session: string; agents: readonly DeliveredAgent[] }
    | { kind: 'background'; session: string; tasks: Background; complete: boolean };
interface DeliveredAgent {
    id: string;
    began_ms: number;
    prompt_ids: readonly string[];
    confirmed_end: boolean;
}
export interface TerminalAgentNotification {
    session: string;
    prompt: string | null;
    ids: readonly string[];
    system: boolean;
}

export function terminalAgentNotification(input: unknown): TerminalAgentNotification | null {
    if (!object(input) || input.hook_event_name !== 'UserPromptSubmit' || input.agent_id != null ||
        input.source !== undefined && input.source !== 'system' || typeof input.prompt !== 'string') return null;
    const session = lifecycleId(input.session_id), prompt = lifecycleId(input.prompt_id);
    if (!session || !input.prompt.trimStart().startsWith('<task-notification>')) return null;
    // Require the same complete notification envelope as the timing collector.
    const ids = agentNotificationIds(input.prompt);
    if (!ids.length) return null;
    const terminal = new Map<string, boolean>();
    for (const [, body = ''] of input.prompt.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/gu)) {
        // Summaries and results can contain snippets that resemble metadata.
        const header = body.split(/<(?:summary|result)>/u, 1)[0]!;
        const id = /^\s*<task-id>([^<>]+)<\/task-id>/u.exec(header)?.[1];
        if (!id) continue;
        const statuses = [...header.matchAll(/<status>([^<>]+)<\/status>/gu)];
        const type = /<task-type>([^<>]+)<\/task-type>/u.exec(header)?.[1];
        const ends = statuses.length === 1 && TERMINAL.has(statuses[0]![1]!.trim()) &&
            (type === undefined || ['subagent', 'local_agent', 'agent'].includes(type.trim()));
        terminal.set(id, ends && terminal.get(id) !== false);
    }
    const ended = ids.filter(id => terminal.get(id) === true);
    return ended.length ? { session, prompt, ids: ended, system: input.source === 'system' } : null;
}

export function deliveredSubagents(history: TaskStore, notice: TerminalAgentNotification, received: Sample): SubagentActivity | null {
    if (history.session_id !== notice.session) return null;
    const agents: DeliveredAgent[] = [];
    for (const id of notice.ids) {
        const owner = findAgentOwner(history, id, notice.prompt, received.wall_ns);
        const row = owner && !owner.historical_frozen ? own(owner.agent_evidence, id) : undefined;
        if (!owner || !row || row.started_wall_ns === null || row.delivered_wall_ns === null ||
            row.delivered_wall_ns < row.started_wall_ns) continue;
        if (notice.prompt) {
            if (row.previous_delivery_aliases.includes(notice.prompt) ||
                owner.prompt_id !== notice.prompt && !row.delivery_aliases.includes(notice.prompt)) continue;
        } else if (!notice.system || row.delivered_wall_ns < received.wall_ns) continue;
        const began = row.started_wall_ns;
        agents.push({ id, began_ms: Number(began / 1000000n), prompt_ids: [owner.prompt_id, ...owner.prompt_aliases],
            confirmed_end: [row.stopped_wall_ns, row.queued_wall_ns].some(at => at !== null && at >= began) });
    }
    return agents.length ? { kind: 'agent-delivery', session: notice.session, agents } : null;
}

function background(value: unknown): Background | null {
    if (!Array.isArray(value) || value.length > ACTIVE_SUBAGENT_LIMIT) return null;
    const tasks: Background = new Map();
    for (const row of value) {
        if (!object(row) || typeof row.type !== 'string') return null;
        if (row.type !== 'subagent') continue;
        const id = lifecycleId(row.id), status = row.status;
        if (!id || tasks.has(id) || typeof status !== 'string' || !ACTIVE.has(status) && !TERMINAL.has(status)) return null;
        tasks.set(id, ACTIVE.has(status) ? 'active' : 'ended');
    }
    return tasks;
}
export function subagentActivity(input: unknown): SubagentActivity | null {
    if (!object(input)) return null;
    const session = lifecycleId(input.session_id);
    if (!session) return null;
    const type = input.hook_event_name, id = lifecycleId(input.agent_id), prompt = lifecycleId(input.prompt_id);
    if (type === 'SubagentStart' && id) return { kind: 'agent-start', session, id, prompt };
    if (type === 'SubagentStop' && id) return { kind: 'agent-end', session, id, prompt, background: background(input.background_tasks) };
    if (input.agent_id != null) return null;
    if (type === 'SessionEnd') return { kind: 'session-end', session };
    if (type === 'SessionStart') {
        const source = input.source ?? 'startup';
        if (source === 'startup' || source === 'resume' || source === 'clear' || source === 'fork')
            return { kind: 'session-start', session, known: source !== 'resume' };
    }
    if (type === 'Stop') {
        const tasks = background(input.background_tasks);
        // A list at the cap might have been truncated by the host.
        if (tasks) return { kind: 'background', session, tasks, complete: (input.background_tasks as unknown[]).length < ACTIVE_SUBAGENT_LIMIT };
    }
    return null;
}
export function emptySubagentState(session: string, boot: string | null): ActiveSubagentState {
    return { schema: 1, session_id: session, boot_id: boot, boundary: null, ended: false, known: false,
        limited: false, updated_at_ms: 0, background_at: null, agents: [] };
}
function compare(a: Clock, b: Clock): number {
    return a.boot_ms !== null && b.boot_ms !== null ? a.boot_ms - b.boot_ms : a.wall_ms - b.wall_ms;
}
function makeAgent(id: string, phase: Agent['phase'], time: Clock): Agent {
    return { id, phase, observed: time, began: null, prompt_id: null, previous_prompt_id: null, background: false };
}

type ResumeCheck = (previous: { prompt_id: string | null; started_at_ms: number; ended_at_ms: number }, prompt: string, at: number) => boolean;

/** Update session visibility separately from turn ownership and execution timing. */
export function applySubagentActivity(state: ActiveSubagentState, event: SubagentActivity, sample: Sample, canResume?: ResumeCheck): boolean {
    const time = { wall_ms: Number(sample.wall_ns / 1000000n),
        boot_ms: state.boot_id !== null && state.boot_id === sample.boot_id && sample.boot_ns !== null ? Number(sample.boot_ns) / 1e6 : null };
    if (event.session !== state.session_id || state.boundary && compare(time, state.boundary) <= 0) return false;
    if (event.kind === 'session-start' || event.kind === 'session-end') {
        if (state.ended && event.kind === 'session-end') return false;
        const opening = event.kind === 'session-start';
        state.agents = opening ? state.agents.filter(row => compare(row.began ?? row.observed, time) > 0) : [];
        state.known = !opening || event.known || state.agents.some(row => row.phase === 'active');
        state.ended = !opening;
        state.limited = false;
        state.boundary = time;
        state.background_at = null;
        state.updated_at_ms = Math.max(time.wall_ms, ...state.agents.map(row => row.observed.wall_ms));
        return true;
    }
    if (state.ended) return false;

    const agents = new Map(state.agents.map(row => [row.id, row]));
    let changed = false;
    if (event.kind === 'agent-start') {
        const old = agents.get(event.id);
        if (!old) {
            agents.set(event.id, { ...makeAgent(event.id, 'active', time), began: time, prompt_id: event.prompt });
            changed = true;
        } else if (old.phase === 'active' && (old.began === null || compare(time, old.began) < 0 &&
            (!old.previous_prompt_id || old.prompt_id === event.prompt))) {
            old.began = time;
            old.prompt_id = event.prompt;
            changed = true;
        } else if (old.phase !== 'active' && event.prompt && compare(time, old.observed) > 0 &&
            canResume?.({ prompt_id: old.prompt_id, started_at_ms: (old.began ?? old.observed).wall_ms,
                ended_at_ms: old.observed.wall_ms }, event.prompt, time.wall_ms)) {
            agents.set(event.id, { ...makeAgent(event.id, 'active', time), began: time, prompt_id: event.prompt,
                previous_prompt_id: old.prompt_id });
            changed = true;
        }
        if (changed) state.known = true;
    } else if (event.kind === 'agent-end') {
        const old = agents.get(event.id);
        if (!old) {
            agents.set(event.id, { ...makeAgent(event.id, 'ended', time), prompt_id: event.prompt });
            changed = true;
        } else if (old.phase !== 'ended' && (!old.began || compare(time, old.began) >= 0) &&
            (!old.previous_prompt_id || old.previous_prompt_id !== event.prompt)) {
            old.phase = 'ended';
            old.observed = time;
            changed = true;
        }
    } else if (event.kind === 'agent-delivery') {
        for (const delivery of event.agents) {
            const row = agents.get(delivery.id);
            if (row?.phase !== 'active' || state.boundary && delivery.began_ms < state.boundary.wall_ms ||
                row.began && (delivery.began_ms < row.began.wall_ms || compare(time, row.began) < 0) ||
                row.prompt_id && !delivery.prompt_ids.includes(row.prompt_id) ||
                row.previous_prompt_id && !delivery.confirmed_end) continue;
            row.phase = 'ended';
            row.observed = time;
            changed = true;
        }
    }

    const tasks = event.kind === 'background' ? event.tasks : event.kind === 'agent-end' ? event.background : null;
    if (tasks && (!state.background_at || compare(time, state.background_at) > 0)) {
        state.background_at = time;
        changed = true;
        for (const [id, phase] of tasks) {
            if (event.kind === 'agent-end' && id === event.id) continue;
            const old = agents.get(id);
            if (old?.phase === 'ended' || old && compare(time, old.observed) < 0) continue;
            const row = old ?? makeAgent(id, phase, time);
            row.phase = phase;
            row.observed = time;
            row.background = true;
            agents.set(id, row);
            if (phase === 'active') state.known = true;
        }
        if (event.kind === 'background' && event.complete) {
            // The snapshot omits foreground work. Absence only settles agents
            // previously observed in the background list.
            for (const row of agents.values()) {
                if (row.phase === 'active' && row.background && !tasks.has(row.id) && compare(time, row.observed) >= 0) {
                    row.phase = 'absent';
                    row.observed = time;
                }
            }
        }
    }
    if (!changed) return false;
    state.agents = [...agents.values()];
    if (state.agents.length > ACTIVE_SUBAGENT_LIMIT) {
        state.agents.sort((a, b) => Number(b.phase === 'active') - Number(a.phase === 'active') || compare(b.observed, a.observed));
        // Replacing old terminal entries does not lose knowledge of active work.
        const dropped = state.agents.splice(ACTIVE_SUBAGENT_LIMIT);
        state.limited ||= dropped.some(row => row.phase === 'active');
        // Do not replay an older roster after removing its per-agent stop evidence.
        for (const row of dropped) {
            if (row.phase !== 'active' && (!state.background_at || compare(row.observed, state.background_at) > 0))
                state.background_at = row.observed;
        }
    }
    state.updated_at_ms = Math.max(state.updated_at_ms, time.wall_ms);
    return true;
}

function milliseconds(value: unknown): number | null {
    const n = numeric(value);
    return n !== null && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? n : null;
}
function readClock(value: unknown): Clock | null {
    if (!object(value)) return null;
    const wall = milliseconds(value.wall_ms), boot = milliseconds(value.boot_ms);
    return wall !== null && (value.boot_ms === null || boot !== null) ? { wall_ms: wall, boot_ms: boot } : null;
}
export function readSubagentState(raw: unknown, session: string): ActiveSubagentState | null {
    if (!object(raw) || int(raw.schema) !== 1n || raw.session_id !== session || !lifecycleId(session) ||
        typeof raw.ended !== 'boolean' || typeof raw.known !== 'boolean' || typeof raw.limited !== 'boolean' ||
        !Array.isArray(raw.agents) || raw.agents.length > ACTIVE_SUBAGENT_LIMIT || raw.ended && raw.agents.length) return null;
    const updated = milliseconds(raw.updated_at_ms), boot = lifecycleId(raw.boot_id);
    const boundary = readClock(raw.boundary), backgroundAt = readClock(raw.background_at);
    if (updated === null || raw.boot_id !== null && !boot || raw.boundary !== null && !boundary || raw.background_at !== null && !backgroundAt ||
        boundary && boundary.wall_ms > updated || backgroundAt && backgroundAt.wall_ms > updated) return null;
    const agents: Agent[] = [], seen = new Set<string>();
    for (const value of raw.agents) {
        if (!object(value) || value.phase !== 'active' && value.phase !== 'ended' && value.phase !== 'absent' ||
            typeof value.background !== 'boolean') return null;
        const id = lifecycleId(value.id), prompt = lifecycleId(value.prompt_id), previous = lifecycleId(value.previous_prompt_id);
        const began = readClock(value.began), observed = readClock(value.observed);
        if (!id || seen.has(id) || !observed || observed.wall_ms > updated || value.began !== null && !began ||
            began && began.wall_ms > updated || value.prompt_id !== null && !prompt || value.previous_prompt_id !== null && !previous) return null;
        agents.push({ id, phase: value.phase, began, observed, prompt_id: prompt, previous_prompt_id: previous, background: value.background });
        seen.add(id);
    }
    return { schema: 1, session_id: session, boot_id: boot, boundary, ended: raw.ended, known: raw.known,
        limited: raw.limited, updated_at_ms: updated, background_at: backgroundAt, agents };
}
export function observedSubagentActivity(state: ActiveSubagentState | null, throughMs: number): boolean | null {
    if (!state || !Number.isFinite(throughMs) || state.updated_at_ms > throughMs) return null;
    if (state.agents.some(row => row.phase === 'active')) return true;
    return state.known && !state.limited ? false : null;
}
