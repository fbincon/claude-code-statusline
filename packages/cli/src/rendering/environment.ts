import { supportsLinks } from '@fbincon/statusline-core/terminal/links';
import { SOURCE_TYPES } from '@fbincon/statusline-core/extensions/model';
import { homedir, release } from 'node:os';
import { resolve } from 'node:path';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import type { RenderEnvironment, UsageObservation } from '@fbincon/statusline-core/rendering/context';
import { Presentation } from '@fbincon/statusline-core/rendering/language';
import { resolveLanguage } from '@fbincon/statusline-core/i18n/registry';
import { liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { effortIdentity, sessionEffortEnabled } from '@fbincon/statusline-core/rendering/subagent-effort';
import { truth, string, object, type Data } from '@fbincon/statusline-core/runtime/values';
import { gitBranchOnly } from '@fbincon/statusline-core/runtime/git';
import { unavailable } from '@fbincon/statusline-core/runtime/live/snapshot';
import { SOURCE_CHECKOUT_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { directory, pathName, formatDate, hostName } from '@fbincon/statusline-platform/presentation';
import type { RuntimeContext } from '../runtime/context.js';
import type { RuntimeIO } from '../runtime/io.js';
import type { GitQuery } from '../runtime/git-display-snapshot.js';
import type { TaskService } from '../runtime/tasks/service.js';
import type { RegistryReadCache } from '../runtime/registry.js';
import type { TaskStore as History, Turn } from '@fbincon/statusline-core/runtime/tasks/model';
import type { TimerCadence } from '@fbincon/statusline-core/rendering/timer-cadence';
import type { RenderSourceCache } from '../sources/rendering.js';
export interface EnvironmentOptions {
    configDir?: string;
    home?: string;
    runtime?: RuntimeContext;
    now?: () => number;
    observations?: Partial<RenderEnvironment>;
    cadence?: TimerCadence;
    sourceCache?: RenderSourceCache;
    registryCache?: RegistryReadCache;
    /** Confirmed main-line timer. Collection policy is independent of smoothing. */
    interval?: number;
    launchGit?: (configDir: string, query: GitQuery, id: string) => void;
    /** Another renderer owns this request or ran out of time. Do not repeat collection. */
    snapshotsOnly?: boolean;
}
export async function presentation(language: string): Promise<Presentation> {
    // Generation supplies complete effective packs, including safe development fallback.
    const selected = resolveLanguage(language) ?? 'en';
    const { MESSAGES } = await import('@fbincon/statusline-core/i18n/statusline/' + selected);
    return new Presentation(selected, MESSAGES);
}
export function baseEnvironment(language: Presentation, options: EnvironmentOptions = {}): RenderEnvironment {
    const absent = () => { throw new Error('Unselected rendering source was requested'); };
    return { language, links: supportsLinks(process.env), compactStaged: process.platform === 'win32' || process.platform === 'linux' && Boolean(process.env.WSL_INTEROP || process.env.WSL_DISTRO_NAME || release().toLowerCase().includes('microsoft')), now: options.now ?? (() => Date.now() / 1000),
        directory: (value, style, project) => directory(value, style, project, options.home ?? homedir()), basename: pathName, formatDate, hostname: hostName,
        git: absent, branchDiff: absent, usage: () => null, task: () => null, activePoint: () => ({ value: null }), hasActiveSubagents: () => null,
        live: () => unavailable('not_observed'), agentEndings: () => ({}), ...options.observations };
}
/** Import sources for enabled components only; each source is collected lazily by RenderState. */
export async function renderEnvironment(config: DisplayDraft, data: unknown, options: EnvironmentOptions = {}, subagents = false,
    defer?: (action: () => void) => void): Promise<RenderEnvironment> {
    const env = baseEnvironment(await presentation(config.statusline_language), options);
    const selected = new Set((subagents ? config.subagents.instances : config.instances).filter(node => node.enabled).map(node => node.type_id));
    const has = (...types: string[]) => types.some(type => selected.has(type)), payload = object(data) ? data : {}, sid = truth(payload.session_id), overrides = options.observations ?? {};
    let context = options.runtime;
    const runtime = async () => context ??= (await import('../runtime/context.js')).runtimeContext(options.configDir);
    let clock: ReturnType<RuntimeContext['sample']> | undefined;
    const frameTime = (ctx: RuntimeContext) => clock ??= ctx.sample();
    const sourceBound = (subagents ? config.subagents.instances : config.instances)
        .some(node => node.enabled && node.source?.binding && SOURCE_TYPES.includes(node.type_id));
    if (sourceBound && !overrides.source) {
        if (options.snapshotsOnly) env.sourcesDeferred = true;
        else {
            const { renderSources } = await import('../sources/rendering.js');
            env.source = renderSources((await runtime()).configDir, payload, defer ? SOURCE_CHECKOUT_MS : undefined, options.sourceCache);
        }
    }
    if (subagents) {
        if (!overrides.sessionEffort && effortIdentity(payload.session_id) && Array.isArray(payload.tasks) && payload.tasks.length && sessionEffortEnabled(config)) {
            const { sessionEffortReader } = await import('../runtime/session-effort.js');
            env.sessionEffort = sessionEffortReader(await runtime());
        }
        if (has('elapsed', 'status-elapsed') && typeof payload.session_id === 'string' && payload.session_id && !overrides.agentEndings && Array.isArray(payload.tasks) && payload.tasks.some(task => object(task) && ['completed', 'failed', 'killed', 'interrupted'].includes(task.status as string) && !Object.hasOwn(task, '_frozen_duration_ms'))) {
            const { AgentDurations } = await import('../runtime/live/durations.js'), source = new AgentDurations(await runtime());
            env.agentEndings = session => source.endedAt(session);
        }
        return env;
    }
    const directory = liveDirectory(data);
    const status = has('git', 'git-branch', 'git-changes', 'git-ahead-behind') && !overrides.git;
    const diff = has('branch-diff') && !overrides.branchDiff;
    const branchOnly = gitBranchOnly(selected);
    if (directory && (status || diff)) {
        if (defer || options.snapshotsOnly) {
            const { displayGit } = await import('../runtime/git-display.js');
            const query = { cwd: resolve(directory), status, diff, base: diff ? config.metrics.branch_diff_base_ref : null,
                branchOnly: branchOnly || undefined };
            const snapshot = displayGit(await runtime(), query, options.snapshotsOnly ? () => {} : defer!, options.launchGit, options.interval);
            if (status) env.git = () => snapshot?.status ?? { kind: 'pending' };
            if (diff) env.branchDiff = () => snapshot?.diff ?? { value: null, reason: 'not_observed' };
        } else {
            const { GitCollector } = await import('../runtime/git.js'), source = new GitCollector(await runtime());
            if (status) env.git = (cwd, session) => source.status(cwd, session, branchOnly);
            if (diff) env.branchDiff = (cwd, base) => cwd ? source.branchDiff(cwd, base) : { value: null, reason: 'not_observed' };
        }
    } else if (!overrides.branchDiff)
        env.branchDiff = () => ({ value: null, reason: 'not_observed' });
    const promptMetrics = has('run-state', 'active-agents', 'task-progress', 'last-tool', 'ttft', 'output-rate', 'prompt-input-tokens', 'prompt-output-tokens', 'prompt-cost');
    const readUsage = has('tokens', 'input-tokens', 'output-tokens') && !overrides.usage;
    const readTask = has('task-timer') && !overrides.task && !overrides.taskSnapshot;
    const readActive = has('task-active-timer') && !overrides.activePoint;
    const readLive = (promptMetrics || has('permission-mode')) && !overrides.live;
    const histories = new Map<string, History | null>();
    const historyFor = (session: unknown, load: (identity: string) => History | null) => {
        if (!truth(session)) return null;
        const identity = string(session);
        if (!histories.has(identity)) histories.set(identity, load(identity));
        return histories.get(identity) ?? null;
    };
    let renderIO: RuntimeIO | undefined, taskService: TaskService | undefined;
    const io = async () => renderIO ??= (await import('../runtime/io.js')).renderRuntimeIO();
    let refreshLifecycle: ((value: unknown) => Data | null) | undefined;
    let selectTask: ((value: unknown) => Turn | null) | undefined;
    const prepareHistory = (value: unknown) => {
        if (selectTask) selectTask(value);
        else refreshLifecycle?.(value);
    };
    if (sid && typeof payload.transcript_path === 'string' && payload.transcript_path && (readUsage || readTask || readActive || promptMetrics && readLive)) {
        const [ctx, runtimeIO, usageModule, displayModule] = await Promise.all([runtime(), io(),
            options.snapshotsOnly ? null : import('../runtime/usage.js'),
            defer || options.snapshotsOnly ? import('../runtime/usage-display.js') : null,
        ]);
        const source = usageModule ? new usageModule.UsageCollector(ctx, runtimeIO, { pruneHistory: 'on-create', defer, display: Boolean(defer) }) : null;
        const usageCounts = readUsage ? (await import('@fbincon/statusline-core/runtime/usage')).sessionTokenCounts : null;
        taskService = source?.tasks;
        let previous: unknown, usage: UsageObservation | null = null, lifecycle: Data | null = null;
        const collect = (value: unknown) => {
            if (value === previous) return;
            previous = value;
            usage = lifecycle = null;
            try {
                const display = displayModule?.readUsageDisplay(ctx, runtimeIO, value, readUsage);
                // A busy renderer may consume valid display evidence, but it
                // must neither repair task ledgers nor reconcile an idle hint.
                if (display && !options.snapshotsOnly) {
                    lifecycle = display.lifecycle;
                    source?.dismissWaiter(value, readUsage);
                }
                const totals = display ? display.usage : usageCounts ? source?.collect(value, entry => { lifecycle = entry; }) : null;
                if (totals && usageCounts)
                    usage = { hit: totals[0], miss: totals[1], out: totals[2], last_prompt: totals[3], entry: totals[4], counts: usageCounts(totals[4]) };
                if (!display && !usageCounts)
                    lifecycle = source?.collectLifecycle(value) ?? null;
            }
            catch { /* The per-session snapshots remain independently readable. */ }
        };
        if (readUsage) {
            env.usage = value => {
                collect(value);
                return usage;
            };
        }
        refreshLifecycle = value => { collect(value); return lifecycle; };
    }
    if (sid && readTask) {
        const [{ collectTask }, { TaskService }] = await Promise.all([import('../runtime/tasks/collect.js'), import('../runtime/tasks/service.js')]);
        const service = taskService ?? new TaskService(await runtime(), await io(), { pruneHistory: 'on-create' });
        const registry = defer && options.registryCache;
        const frame = {
            history: (session: string) => historyFor(session, identity => service.store.load(identity)),
            published: (session: string, history: History) => { histories.set(session, history); },
            sample: () => frameTime(service.context),
            ...(registry ? { registry: (session: string) => registry.read(service.context, session, service.io) } : {}),
        };
        let previous: unknown, currentTask: Turn | null = null;
        const selectedTask = (value: unknown) => {
            if (previous !== value) {
                const lifecycle = refreshLifecycle?.(value) ?? null;
                currentTask = object(value) ? collectTask(service, value.session_id, value.prompt_id, lifecycle?.last_pt, lifecycle, frame) : null;
                previous = value;
            }
            return currentTask;
        };
        selectTask = selectedTask;
        env.task = value => {
            if (!object(value)) return null;
            const state = selectedTask(value);
            const sample = frameTime(service.context);
            const displaySeconds = state && options.cadence?.display('total', state, sample);
            return displaySeconds == null ? { state, sample } : { state, sample, displaySeconds };
        };
    }
    if (sid && config.scope_labels === 'when-subagents') {
        const ctx = await runtime();
        if (config.subagents.enabled && config.subagents.row_limit === 0 && overrides.managesAgentRows === undefined) {
            const { managesAgentRows } = await import('../integration/agent-row-session.js');
            env.managesAgentRows = managesAgentRows(ctx.configDir, payload);
        }
        if (!overrides.hasActiveSubagents) {
            const { activeSubagents } = await import('../runtime/active-subagents.js');
            let active: boolean | null | undefined;
            env.hasActiveSubagents = () => {
                if (active === undefined) active = activeSubagents(ctx, payload.session_id);
                return active;
            };
        }
    }
    if (sid && (readLive || readActive)) {
        const [{ LiveStore }, { readRuntimeSnapshot }, { loadRuntime }] = await Promise.all([
            import('../runtime/live/store.js'), import('../runtime/io.js'), import('../config/runtime-preferences.js'),
        ]);
        const store = new LiveStore(await runtime(), { ...await io(), read: readRuntimeSnapshot });
        let modes: ReturnType<typeof loadRuntime> | null | undefined;
        const preferences = () => {
            if (modes === undefined) {
                try { modes = loadRuntime(store.context.configDir); }
                catch { modes = null; }
            }
            return modes;
        };
        const snapshots = new Map<string, { state: ReturnType<typeof store.load>; usedForMetrics: boolean }>();
        const liveSnapshot = (session: string) => {
            let snapshot = snapshots.get(session);
            if (!snapshot) {
                snapshot = { state: store.load(session), usedForMetrics: false };
                snapshots.set(session, snapshot);
            }
            return snapshot;
        };
        if (readLive) {
            const { collectMetrics } = await import('../runtime/live/collect.js');
            const frame = {
                preferences,
                history: (session: string) => defer && (readTask || readActive) ?
                    historyFor(session, identity => store.tasks.load(identity)) : store.history(session),
                state(session: string) {
                    const snapshot = liveSnapshot(session);
                    // Metrics reconcile bindings in memory. A second evaluation
                    // needs the original evidence. The active clock reads only
                    // heartbeat and invalidation fields, which are unchanged.
                    if (snapshot.usedForMetrics) return store.load(session);
                    snapshot.usedForMetrics = true;
                    return snapshot.state;
                },
            };
            env.live = (value, now) => {
                const input = object(value) ? value : {};
                return collectMetrics(store, input.session_id, input.prompt_id, now,
                    promptMetrics ? () => { if (defer) prepareHistory(value); else refreshLifecycle?.(value); } : undefined, frame);
            };
        }
        if (readActive) {
            const [{ activePoint, awaitingActiveEnd }, { fresh }, { findTurn, lifecycleId }] = await Promise.all([
                import('@fbincon/statusline-core/runtime/tasks/view'),
                import('@fbincon/statusline-core/runtime/live/state'), import('@fbincon/statusline-core/runtime/tasks/model'),
            ]);
            env.activePoint = value => {
                const input = object(value) ? value : {};
                const context = store.context;
                const mode = preferences();
                if (!mode) return { value: null, reason: 'source_unavailable' };
                if (!mode.native_timing) return activePoint(null, false, false, context.sample);
                prepareHistory(value);
                const history = historyFor(input.session_id, identity => store.tasks.load(identity));
                const prompt = input.prompt_id == null ? history?.current_prompt_id : lifecycleId(input.prompt_id);
                const record = history && prompt ? findTurn(history, prompt) : null;
                const currentLive = () => fresh(liveSnapshot(string(input.session_id)).state, context.nowMs());
                const current = record?.status !== 'running' || currentLive();
                const point = activePoint(record, true, current, () => frameTime(context));
                if (defer && record && point.reason === 'incomplete' && awaitingActiveEnd(record, frameTime(context)) &&
                    currentLive())
                    return { ...point, pending: true };
                if (record && options.cadence && point.value != null) {
                    const displaySeconds = options.cadence.display('active', record, frameTime(context));
                    if (displaySeconds !== undefined) return { ...point, displaySeconds };
                }
                return point;
            };
        }
    }
    return env;
}
