import { join, resolve } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import type { Draft, Scope, DiagnosticEvidence } from '@fbincon/statusline-core/contracts/ui';
import type { RenderEnvironment, UsageObservation } from '@fbincon/statusline-core/rendering/context';
import { evidence, identity } from '@fbincon/statusline-core/rendering/diagnose';
import { liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { dictionary, object, own, int, numeric, type Data } from '@fbincon/statusline-core/runtime/values';
import { sessionTokenCounts, usageTokenText, type UsageEntry } from '@fbincon/statusline-core/runtime/usage';
import { END_PRIORITY, TERMINAL_STATUSES, storeFromState, type TaskStore, type Turn } from '@fbincon/statusline-core/runtime/tasks/model';
import { expectedReports } from '@fbincon/statusline-core/runtime/tasks/agents';
import { activePoint } from '@fbincon/statusline-core/runtime/tasks/view';
import { fresh, validateState, type LiveState } from '@fbincon/statusline-core/runtime/live/state';
import { canonicalPrompt } from '@fbincon/statusline-core/runtime/live/ownership';
import { latestAgentTurnEnds, type AgentEndEvidence } from '@fbincon/statusline-core/runtime/live/agent-endings';
import { snapshotMetrics, unavailable, LIVE_ITEMS } from '@fbincon/statusline-core/runtime/live/snapshot';
import { GIT_CACHE_VERSION, GIT_CACHE_TTL_NS, gitBranchOnly, validGitBranch, validGitResult } from '@fbincon/statusline-core/runtime/git';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { diagnosticFiles, type DiagnosticFiles } from '@fbincon/statusline-platform/diagnostic-files';
import type { RuntimeContext } from '../runtime/context.js';
import { activeSubagents, activeSubagentsFromState, activeSubagentsPath } from '../runtime/active-subagents.js';
import { managesAgentRows } from '../integration/agent-row-session.js';
import { readDataJson } from '../runtime/json-data.js';
import { readRuntimeArtifact, runtimeSessionPath } from '../runtime/artifact.js';
import { GIT_DISPLAY_MAX_AGE_MS, recent } from '@fbincon/statusline-core/runtime/render-refresh';
import { gitCacheEnvironmentKey, gitCacheRoot, gitDisplayLocation, gitSessionCacheFile, readGitDisplay } from '../runtime/git-display-snapshot.js';
import type { ExplanationFacts } from '@fbincon/statusline-core/rendering/explain';

type Status = DiagnosticEvidence['status'];
type Loaded = { value: Data | null; status: Status };
const USAGE = ['tokens', 'input-tokens', 'output-tokens'];
const GIT = ['git', 'git-branch', 'git-changes', 'git-ahead-behind'];
function iso(ms: unknown): string | null {
    const n = numeric(ms);
    return n !== null && n >= 0 && n <= 8640000000000000 ? new Date(n).toISOString() : null;
}
function nsMs(ns: unknown): number | null { const n = int(ns, false); return n !== null && n >= 0n ? Number(n / 1000000n) : null; }


/** Bounded reads of known files only. No collector classes or mutating runtime I/O are imported. */
export function observations(draft: Draft, scope: Scope, input: Data, context: RuntimeContext, files: DiagnosticFiles,
    facts: ExplanationFacts, includeLocal: boolean, observedAt: string | null, env: RenderEnvironment): Map<string, DiagnosticEvidence[]> {
    const result = new Map<string, DiagnosticEvidence[]>();
    const nodes = scope === 'main' ? draft.display.instances : draft.display.subagents.instances;
    const selected = new Set(nodes.filter(n => n.enabled).map(n => n.type_id));
    const session = identity(input.session_id), prompt = identity(input.prompt_id), now = context.nowMs();
    const inputTime = observedAt === null ? null : Date.parse(observedAt), at = inputTime ?? now;
    const sample = () => inputTime === null ? context.sample() : { wall_ns: BigInt(Math.trunc(inputTime)) * 1000000n, boot_ns: null, boot_id: null };
    const initial: Status = !includeLocal ? 'input_only' : !session ? 'association_unavailable' : 'not_observed';
    const put = (ids: readonly string[], value: DiagnosticEvidence) => { for (const id of ids) result.set(id, [{ ...value, fields: [...value.fields] }]); };
    const read = (root: string, path: string, maxBytes: number): Loaded => {
        if (!includeLocal || !session) return { value: null, status: initial };
        try {
            const bytes = readRuntimeArtifact(root, path, maxBytes,
                files === diagnosticFiles ? undefined : target => files.read(target), context.configDir);
            if (bytes === null) return { value: null, status: 'not_observed' };
            const value = readDataJson(decodeUtf8(bytes));
            if (!object(value)) return { value: null, status: 'invalid_field' };
            if (Object.hasOwn(value, 'session_id') && value.session_id !== session) return { value: null, status: 'session_mismatch' };
            return { value, status: 'observed' };
        } catch { return { value: null, status: 'source_unavailable' }; }
    };
    const readSession = (role: 'turns' | 'live' | 'agent-durations') =>
        read(context.runtimeRoot, runtimeSessionPath(context.runtimeRoot, role, session ?? ''), FILE_RULES[role].maxBytes);
    const newer = (stamp: unknown) => inputTime !== null && numeric(stamp) !== null && numeric(stamp)! > inputTime;
    const report = (source: string, measurement: string, status: Status, stamp: unknown = null, current = false): DiagnosticEvidence => {
        const date = iso(stamp);
        return evidence(source, measurement, status, date, status === 'newer_than_input' ? status : status === 'stale' ? 'stale' : date !== null && (current || source === 'local_system') ? 'current' : 'unknown');
    };
    const disabled = (enabled: boolean | undefined): Status | null => !includeLocal ? 'input_only' : enabled === false ? 'collector_off' : enabled === undefined ? 'source_unavailable' : null;
    // Every provider is safe even when a visibility rule requests an additional source.
    env.git = () => ({ kind: 'unavailable' });
    env.branchDiff = () => ({ value: null, reason: 'source_unavailable' });
    env.usage = () => null;
    env.task = () => ({ state: null, sample: sample() });
    env.activePoint = () => ({ value: null, reason: 'not_observed' });
    env.live = () => unavailable('not_observed');
    env.hasActiveSubagents = () => null;
    env.agentEndings = () => ({});

    if (scope === 'main' && draft.display.scope_labels === 'when-subagents' && includeLocal && session) {
        if (draft.display.subagents.enabled && draft.display.subagents.row_limit === 0)
            env.managesAgentRows = managesAgentRows(context.configDir, input, at);
        // A default diagnosis must enforce the same private-state checks as a live render.
        const active = files === diagnosticFiles ? activeSubagents(context, session, at)
            : activeSubagentsFromState(read(context.runtimeRoot, activeSubagentsPath(context, session), FILE_RULES['active-subagents'].maxBytes).value, session, at);
        env.hasActiveSubagents = () => active;
    }

    let history: TaskStore | null = null, turn: Turn | null = null, live: LiveState | null = null;
    let taskStatus: Status = initial, liveStatus: Status = initial;
    let taskTime: number | null = null, liveTime: number | null = null;
    const needTask = scope === 'subagent' || selected.has('task-timer') || selected.has('task-active-timer') ||
        LIVE_ITEMS.some(id => selected.has(id));
    if (needTask) {
        const loaded = readSession('turns');
        taskStatus = loaded.status;
        if (loaded.value) {
            if (int(loaded.value.schema) !== 1n || loaded.value.session_id !== session) taskStatus = 'invalid_field';
            else {
                history = storeFromState(loaded.value, session);
                const matches = prompt ? history.turns.filter(row => row.prompt_id === prompt || row.prompt_aliases.includes(prompt)) : [];
                turn = matches.length === 1 ? matches[0]! : null;
                taskStatus = !prompt ? 'association_unavailable' : !turn ? 'prompt_mismatch' : 'observed';
                taskTime = turn ? nsMs(turn.updated_wall_ns) : null;
                if (turn && newer(taskTime)) { taskStatus = 'newer_than_input'; turn = null; }
            }
        }
    }
    if (selected.has('task-timer')) {
        put(['task-timer'], report('task_store', 'task', taskStatus, taskTime));
        if (turn) {
            const lifecycle = report('task_store.lifecycle', 'task', turn.status === 'running' ? 'partial' : taskStatus, taskTime);
            const active = Object.keys(turn.active_agents).length, awaiting = expectedReports(turn).length;
            const reason = active ? 'active_agents' : awaiting ? 'background_reports' : object(turn.stop_candidate) ? 'stop_candidate' :
                turn.phase === 'resuming_main' ? 'main_continuation' : 'ending_not_observed';
            const status = turn.status === 'running' || TERMINAL_STATUSES.has(turn.status) ? turn.status : 'unknown';
            const observed = (path: string): DiagnosticEvidence['fields'][number] => ({ path, status: 'observed' });
            lifecycle.fields.push(observed('status.' + status), observed('phase.' + turn.phase), observed('had_subagents.' + turn.had_subagents),
                observed('active_agents.count.' + active), observed('pending_agent_reports.count.' + awaiting));
            if (status === 'running')
                lifecycle.fields.push(observed('waiting_for.' + reason));
            const loops = Object.values(turn.native_turns).filter(row => row.agent_id === null && numeric(row.started_at_ms) !== null && numeric(row.started_at_ms)! <= at);
            const main = loops.sort((first, second) => numeric(second.started_at_ms)! - numeric(first.started_at_ms)!)[0];
            if (main)
                lifecycle.fields.push(observed('native_main.' + (numeric(main.ended_at_ms) !== null && numeric(main.ended_at_ms)! <= at ? 'ended' : 'running')));
            const list = result.get('task-timer')!;
            list.push(lifecycle);
            const ending = object(turn.last_end_evidence) ? turn.last_end_evidence : { source: turn.end_source, wall_ns: turn.ended_wall_ns };
            const endTime = nsMs(ending.wall_ns), source = typeof ending.source === 'string' && Object.hasOwn(END_PRIORITY, ending.source) ? ending.source : null;
            if (source && endTime !== null && endTime <= at)
                lifecycle.fields.push(observed('last_end_evidence.' + source));
            const registry = object(turn.registry_observation) ? turn.registry_observation : null, registryTime = nsMs(registry?.wall_ns);
            if (registry && registryTime !== null && registryTime <= at && ['idle', 'busy', 'other'].includes(String(registry.status))) {
                const cached = report('claude_session_registry', 'session', 'observed', registryTime);
                cached.fields.push(observed('status.' + String(registry.status)));
                list.push(cached);
            }
            env.taskSnapshot = { state: turn, sample: sample() };
        }
    }
    if (scope === 'main' && [...LIVE_ITEMS, 'task-active-timer'].some(id => selected.has(id))) {
        const loaded = readSession('live');
        liveStatus = loaded.status;
        if (loaded.value) {
            liveTime = numeric(loaded.value.heartbeat_at_ms);
            live = validateState(loaded.value, session!);
            if (!live) liveStatus = 'invalid_field';
            else if (newer(live.heartbeat_at_ms)) { liveStatus = 'newer_than_input'; live = null; }
        }
        const switched = disabled(facts.runtime?.live_metrics);
        const matched = live && prompt ? canonicalPrompt(live, prompt) : null;
        // No inferred current prompt. Session-scoped permission remains independently usable.
        // Only the unique, time-eligible task may contribute to lifecycle state.
        // Passing the original history would reintroduce excluded future or ambiguous turns.
        const matchedHistory = history && turn ? { ...history, turns: [turn], current_prompt_id: turn.prompt_id } : null;
        const points = live && !switched ? snapshotMetrics(live, matchedHistory, prompt ?? '', at) : unavailable(switched ?? liveStatus);
        for (const id of LIVE_ITEMS) {
            let point = points[id]!;
            let status: Status = switched ?? (live ? id !== 'permission-mode' && !prompt ? 'association_unavailable' : id !== 'permission-mode' && !matched ? 'prompt_mismatch' : point.reason === 'stale' ? 'stale' : point.partial ? 'partial' : point.value != null ? 'observed' : point.reason === 'not_observed' ? 'not_observed' : 'source_unavailable' : liveStatus);
            if (newer(point.observed_at_ms)) status = 'newer_than_input';
            if (!['observed', 'partial'].includes(status)) points[id] = { ...point, value: null, reason: status };
            put([id], report(typeof point.source === 'string' ? point.source : 'live_store', id === 'permission-mode' ? 'session' : 'task', status, point.observed_at_ms ?? liveTime, fresh(live, at)));
        }
        if (selected.has('run-state')) result.get('run-state')!.push(report('task_store', 'task', taskStatus, taskTime));
        env.live = () => points;
        if (selected.has('task-active-timer')) {
            const off = disabled(facts.runtime?.native_timing);
            const point = off ? { value: null, reason: off } : activePoint(turn, true, fresh(live, at), sample);
            const status: Status = off ?? (turn === null ? taskStatus : point.reason === 'stale' ? 'stale' : point.value != null ? 'observed' : 'partial');
            put(['task-active-timer'], report('native_task_timing', 'task', status, point.observed_at_ms ?? liveTime, fresh(live, at)));
            env.activePoint = () => point;
        }
    }
    if (scope === 'main' && [...USAGE, 'task-timer'].some(id => selected.has(id))) {
        const loaded = read(context.cacheRoot, join(context.cacheRoot, FILE_RULES.usage.path, 'state.json'), FILE_RULES.usage.maxBytes);
        let status = loaded.status, observation: UsageObservation | null = null;
        const entry = object(loaded.value?.sessions) && session ? own(loaded.value.sessions, session) : null;
        if (loaded.value) {
            if (!object(loaded.value.sessions)) status = 'invalid_field';
            else if (!entry) status = 'not_observed';
            else if (!object(entry) || !object(entry.files) || !object(entry.ids) || !object(entry.base)) status = 'invalid_field';
            else if (![entry.base, ...Object.values(entry.ids)].every(row => object(row) && ['i','o','cc','cr'].every(key => typeof row[key] !== 'boolean' && int(row[key]) !== null && int(row[key])! >= 0n))) status = 'invalid_field';
            else if (!identity(input.transcript_path)) status = 'association_unavailable';
            else if (!Object.keys(entry.files).some(path => resolve(path) === resolve(input.transcript_path as string))) status = 'session_mismatch';
            // Legacy usage caches have no observation timestamp. They cannot reconstruct a supplied historical instant.
            else if (inputTime !== null) status = 'association_unavailable';
            else if (entry.usage_incomplete === true) status = 'partial';
            else {
                const counts = sessionTokenCounts(entry as UsageEntry);
                status = counts ? 'observed' : 'not_observed';
                if (counts) observation = { hit: counts.hit === null ? null : usageTokenText(counts.hit), miss: counts.miss === null ? null : usageTokenText(counts.miss), out: counts.out === null ? null : usageTokenText(counts.out), last_prompt: entry.last_pt ?? null, entry, counts };
            }
        }
        put(USAGE, report('usage_cache', 'session', status));
        if (observation?.counts) {
            if (observation.counts.input_tokens === null) put(['input-tokens'], report('usage_cache','session','not_observed'));
            if (observation.counts.out === null) put(['output-tokens'], report('usage_cache','session','not_observed'));
            if (observation.counts.input_tokens === null || observation.counts.out === null) put(['tokens'], report('usage_cache','session','partial'));
        }
        env.usage = () => observation;
    }
    if (scope === 'main' && GIT.some(id => selected.has(id))) {
        const cwd = liveDirectory(input), branchOnly = gitBranchOnly(selected);
        const sessionCache = (branch: boolean) => {
            const root = includeLocal && session ? gitCacheRoot(context) : context.cacheRoot, rule = FILE_RULES['git-cache'];
            const loaded = read(root, join(root, rule.path, gitSessionCacheFile(session ?? '', branch)), rule.maxBytes);
            let status = loaded.status, stamp: number | null = null, cached: unknown;
            if (loaded.value) {
                stamp = nsMs(loaded.value.checked_ns);
                const valid = branch ? validGitBranch : validGitResult;
                if (int(loaded.value.version) !== BigInt(GIT_CACHE_VERSION) || !valid(loaded.value.value)) status = 'invalid_field';
                else if (!cwd || loaded.value.cwd !== resolve(cwd) ||
                    branch && loaded.value.environment !== gitCacheEnvironmentKey()) status = 'association_unavailable';
                else if (newer(stamp)) status = 'newer_than_input';
                else if (stamp === null || at - stamp < 0 || at - stamp > Number(GIT_CACHE_TTL_NS / 1000000n)) status = 'stale';
                else cached = loaded.value.value;
            }
            return { status, stamp, cached };
        };
        // The current working-directory observation is shared by sessions.
        // Never run a Git query or create a refresh reservation in diagnosis.
        const displaySample = (branch: boolean) => {
            if (!includeLocal || !session || !cwd) return null;
            const diff = selected.has('branch-diff');
            const query = { cwd: resolve(cwd), status: true, diff, base: diff ? draft.display.metrics.branch_diff_base_ref : null,
                branchOnly: branch || undefined };
            return readGitDisplay(gitDisplayLocation(context, query), query,
                files === diagnosticFiles ? undefined : path => files.read(path))?.sample ?? null;
        };
        let { status, stamp, cached } = sessionCache(branchOnly);
        const branchSample = branchOnly ? displaySample(true) : null;
        // Full status has its own Git policy and can only fill a gap in the branch evidence.
        const hasBranchValue = branchOnly && (Boolean(cached) ||
            branchSample?.status != null && recent(branchSample.checked, at, GIT_DISPLAY_MAX_AGE_MS));
        // The legacy full session cache has no Git environment binding.
        if (branchOnly && !hasBranchValue && status === 'not_observed') ({ status, stamp, cached } = sessionCache(false));
        for (const sample of hasBranchValue ? [branchSample] : [branchSample, displaySample(false)]) {
            if (sample?.status && (!cached || stamp === null || sample.checked > stamp && sample.checked <= at)) {
                stamp = sample.checked;
                if (newer(stamp)) status = 'newer_than_input';
                else if (!recent(stamp, at, GIT_DISPLAY_MAX_AGE_MS)) status = 'stale';
                else cached = sample.status;
            }
        }
        if (object(cached)) {
            const value = cached;
            status = value.kind === 'error' ? 'source_unavailable' : 'observed';
            env.git = () => value;
        }
        put(GIT, report('git_cache', 'repository', status, stamp, status === 'observed'));
        if (status === 'source_unavailable' && object(cached) && ['filter_blocked', 'policy_unavailable'].includes(String(cached.reason)))
            for (const id of GIT) result.get(id)![0]!.fields.push({ path: 'git_policy.' + cached.reason, status: 'not_observed' });
    }
    if (selected.has('branch-diff')) put(['branch-diff'], report('git_commit_cache', 'repository', includeLocal ? 'association_unavailable' : 'input_only'));
    if (selected.has('hostname')) {
        if (!includeLocal) env.hostname = () => null;
        put(['hostname'], report('local_system', 'local', includeLocal ? 'observed' : 'input_only', includeLocal ? now : null));
    }
    if (scope === 'subagent' && ['elapsed', 'status-elapsed'].some(id => selected.has(id))) {
        const loaded = readSession('agent-durations');
        const tasks = Array.isArray(input.tasks) ? input.tasks : [];
        const native = includeLocal && session && prompt && tasks.some(raw => object(raw) && identity(raw.id) &&
            ['completed', 'failed', 'killed', 'interrupted'].includes(raw.status as string) && !Object.hasOwn(raw, '_frozen_duration_ms'))
            ? readSession('live') : null;
        const nativeState = native?.value && session ? validateState(native.value, session) : null;
        const nativeTurns = nativeState ? latestAgentTurnEnds(nativeState, at) : null;
        const allTurns = nativeState && inputTime !== null ? latestAgentTurnEnds(nativeState) : null;
        const promptId = turn?.prompt_id ?? prompt;
        const matchesPrompt = (owner: string | null) => owner !== null && promptId !== null &&
            (owner === promptId || !!nativeState && canonicalPrompt(nativeState, promptId) === owner);
        const endings = dictionary<AgentEndEvidence>(), reports: DiagnosticEvidence[] = [];
        for (const raw of tasks) {
            const id = object(raw) ? identity(raw.id) : null;
            if (!id || !object(raw)) continue;
            const measurement = 'subagent:' + id;
            const saved = object(loaded.value?.agents) ? own(loaded.value.agents, id) : null;
            const classicPrompt = object(saved) ? saved.run_prompt_id ?? saved.prompt_id : null;
            const classicStart = object(saved) && saved.run_prompt_id === promptId ? numeric(saved.started_at_ms) : null;
            const run = nativeTurns?.get(id);
            if (run && !(classicStart !== null && classicStart <= at && classicStart > (run.endedAt ?? run.startedAt))) {
                const start = numeric(raw.startTime), end = run.endedAt;
                const status: Status = run.promptId === null || start === null || !Number.isFinite(start) || start < 0 || start > run.startedAt
                    ? 'association_unavailable' : !matchesPrompt(run.promptId) ? 'prompt_mismatch' : end === null ? 'not_observed'
                    : newer(end) ? 'newer_than_input' : end > at ? 'invalid_field' : 'observed';
                if (status === 'observed' && end !== null) endings[id] = { startedAt: run.startedAt, endedAt: end };
                reports.push(report('live_agent_turn', measurement, status, status === 'observed' ? end : null));
                continue;
            }
            let status: Status = includeLocal && session && !prompt ? 'association_unavailable' : loaded.status;
            const end = object(saved) ? numeric(saved.ended_at_ms) : null;
            if (loaded.value) {
                status = loaded.value.session_id !== session || !object(loaded.value.agents) ? 'invalid_field' : !object(saved) ? 'not_observed'
                    : !prompt ? 'association_unavailable' : classicPrompt !== promptId ? 'prompt_mismatch'
                    : newer(classicStart) || newer(end) ? 'newer_than_input' : end === null ? 'not_observed' : 'observed';
                if (status === 'observed' && (end === null || !Number.isFinite(end) || end < 0)) status = 'invalid_field';
                if (status === 'observed' && end !== null) endings[id] = classicStart === null ? end : { startedAt: classicStart, endedAt: end };
            }
            const future = allTurns?.get(id);
            if (!run && status === 'not_observed' && future && matchesPrompt(future.promptId)) {
                reports.push(report('live_agent_turn', measurement, 'newer_than_input'));
            }
            else if (status === 'not_observed' && native && !nativeState && native.status !== 'not_observed') {
                reports.push(report('live_agent_turn', measurement, native.value ? 'invalid_field' : native.status));
            }
            else reports.push(report('agent_duration_store', measurement, status, status === 'observed' ? end : null));
        }
        env.agentEndings = () => endings;
        for (const id of ['elapsed', 'status-elapsed']) result.set(id, reports);
    }
    return result;
}
