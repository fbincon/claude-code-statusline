import { supportsLinks } from '@fbincon/statusline-core/terminal/links';
import { SOURCE_TYPES } from '@fbincon/statusline-core/extensions/model';
import { homedir, release } from 'node:os';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import type { RenderEnvironment, UsageObservation } from '@fbincon/statusline-core/rendering/context';
import { Presentation } from '@fbincon/statusline-core/rendering/language';
import { resolveLanguage } from '@fbincon/statusline-core/i18n/registry';
import { liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { effortIdentity, sessionEffortEnabled } from '@fbincon/statusline-core/rendering/subagent-effort';
import { sessionTokenCounts } from '@fbincon/statusline-core/runtime/usage';
import { truth, string, object } from '@fbincon/statusline-core/runtime/values';
import { unavailable } from '@fbincon/statusline-core/runtime/live/snapshot';
import { directory, pathName, formatDate, hostName } from '@fbincon/statusline-platform/presentation';
import type { RuntimeContext } from '../runtime/context.js';
export interface EnvironmentOptions {
    configDir?: string;
    home?: string;
    runtime?: RuntimeContext;
    now?: () => number;
    observations?: Partial<RenderEnvironment>;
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
        git: absent, branchDiff: absent, usage: () => null, task: absent, activePoint: () => ({ value: null }), hasActiveSubagents: () => null,
        live: () => unavailable('not_observed'), agentEndings: () => ({}), ...options.observations };
}
/** Import sources for enabled components only; each source is collected lazily by RenderState. */
export async function renderEnvironment(config: DisplayDraft, data: unknown, options: EnvironmentOptions = {}, subagents = false): Promise<RenderEnvironment> {
    const env = baseEnvironment(await presentation(config.statusline_language), options);
    const selected = new Set((subagents ? config.subagents.instances : config.instances).filter(node => node.enabled).map(node => node.type_id));
    const has = (...types: string[]) => types.some(type => selected.has(type)), payload = object(data) ? data : {}, sid = truth(payload.session_id), overrides = options.observations ?? {};
    let context = options.runtime;
    const runtime = async () => context ??= (await import('../runtime/context.js')).runtimeContext(options.configDir);
    const sourceBound = (subagents ? config.subagents.instances : config.instances)
        .some(node => node.enabled && node.source?.binding && SOURCE_TYPES.includes(node.type_id));
    if (sourceBound && !overrides.source) {
        const { renderSources } = await import('../sources/rendering.js');
        env.source = renderSources((await runtime()).configDir, payload);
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
    if (liveDirectory(data) && has('git', 'git-branch', 'git-changes', 'git-ahead-behind', 'branch-diff')) {
        if (has('git', 'git-branch', 'git-changes', 'git-ahead-behind') && !overrides.git || has('branch-diff') && !overrides.branchDiff) {
            const { GitCollector } = await import('../runtime/git.js'), source = new GitCollector(await runtime());
            if (!overrides.git)
                env.git = (cwd, session) => source.status(cwd, session);
            if (!overrides.branchDiff)
                env.branchDiff = (cwd, base) => cwd ? source.branchDiff(cwd, base) : { value: null, reason: 'not_observed' };
        }
    }
    else if (!overrides.branchDiff)
        env.branchDiff = () => ({ value: null, reason: 'not_observed' });
    const usageSelected = has('tokens', 'input-tokens', 'output-tokens', 'task-timer', 'task-active-timer');
    const promptMetrics = has('run-state', 'active-agents', 'task-progress', 'last-tool', 'ttft', 'output-rate', 'prompt-input-tokens', 'prompt-output-tokens', 'prompt-cost');
    const readUsage = usageSelected && !overrides.usage, readTask = has('task-timer') && !overrides.task;
    let refreshLifecycle: ((value: unknown) => void) | undefined;
    if (sid && truth(payload.transcript_path) && (readUsage || readTask || promptMetrics && !overrides.live)) {
        const { UsageCollector } = await import('../runtime/usage.js'), source = new UsageCollector(await runtime());
        if (readUsage) {
            let previous: unknown, cached: UsageObservation | null;
            env.usage = value => {
                if (value !== previous) {
                    const totals = source.collect(value);
                    cached = totals ? { hit: totals[0], miss: totals[1], out: totals[2], last_prompt: totals[3], entry: totals[4], counts: sessionTokenCounts(totals[4]) } : null;
                    previous = value;
                }
                return cached ?? null;
            };
        }
        if (promptMetrics) {
            refreshLifecycle = value => {
                try {
                    if (readUsage) env.usage(value);
                    else source.collectLifecycle(value);
                }
                catch { /* Existing live evidence is still independently readable. */ }
            };
        }
        if (readTask) {
            const { collectTask } = await import('../runtime/tasks/collect.js');
            env.task = (value, usage) => { const data = object(value) ? value : {}; return { state: collectTask(source.tasks, data.session_id, data.prompt_id, usage.last_prompt, usage.entry), sample: source.context.sample() }; };
        }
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
    if (sid && (promptMetrics || has('permission-mode')) && !overrides.live) {
        const [{ LiveStore }, { collectMetrics }] = await Promise.all([import('../runtime/live/store.js'), import('../runtime/live/collect.js')]);
        const store = new LiveStore(await runtime());
        env.live = (value, now) => {
            const data = object(value) ? value : {};
            return collectMetrics(store, data.session_id, data.prompt_id, now, refreshLifecycle && (() => refreshLifecycle(value)));
        };
    }
    if (sid && has('task-active-timer') && !overrides.activePoint) {
        const [{ LiveStore }, { loadRuntime }, { activePoint }, { fresh }] = await Promise.all([import('../runtime/live/store.js'), import('../config/runtime-preferences.js'), import('@fbincon/statusline-core/runtime/tasks/view'), import('@fbincon/statusline-core/runtime/live/state')]);
        const store = new LiveStore(await runtime());
        env.activePoint = value => {
            const data = object(value) ? value : {};
            let enabled: boolean;
            try {
                enabled = loadRuntime(store.context.configDir).native_timing;
            }
            catch {
                return { value: null, reason: 'source_unavailable' };
            }
            const record = enabled ? store.tasks.state(data.session_id, data.prompt_id) : null;
            return activePoint(record, enabled, record?.status === 'running' ? fresh(store.load(string(data.session_id)), store.context.nowMs()) : true, store.context.sample);
        };
    }
    return env;
}
