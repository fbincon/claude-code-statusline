import type { TaskAgentDetail, TaskEvidence } from '../contracts/ui.js';
import { renderMessage, t, type Language } from '../i18n/messages.js';
import type { TaskViewer, TaskRow } from './task-viewer.js';
import { taskText } from './task-format.js';
import { wrapText } from './text.js';

function labelWithCode(name: string, code: string, language: Language): string {
    return name === code ? code : t('task.sources.entry', language, { name, code });
}

function describeCode(code: string, prefix: string, unknownKey: string, language: Language, showCode = false): string {
    const label = t(prefix + code, language, {}, '') ||
        (prefix === 'task.value.' ? t('task.limit.' + code, language, {}, '') : '');
    if (!label) return t(unknownKey, language, { code });
    return showCode ? labelWithCode(label, code, language) : label;
}

export function taskStatusText(value: string | null, language: Language): string {
    return value === null ? t('task.unknown', language) : taskText(describeCode(value, 'task.value.', 'task.sources.unknown_status', language));
}

export function taskSourceName(source: string, language: Language): string {
    return taskText(describeCode(source, 'task.sources.name.', 'task.sources.unknown_source', language));
}

const activeAgentStatuses = new Set(['running', 'pending', 'waiting', 'queued']);

/** The backend adds list evidence only when that snapshot supplies the agent's status. */
export function agentStatusIsStale(agent: TaskAgentDetail): boolean {
    if (!activeAgentStatuses.has(agent.status ?? '')) return false;
    const scope = 'subagent:' + agent.id;
    const observed = (source: string) => agent.evidence.find(entry =>
        entry.scope === scope && entry.status === 'observed' && entry.source === source);
    return (observed('native.agent.list') ?? observed('live_store'))?.freshness === 'stale';
}

function scopeLabel(scope: string, language: Language): string {
    const kind = scope.startsWith('subagent:') ? 'agent' : scope;
    const label = t('task.sources.scope.' + kind, language, {}, '');
    return label ? labelWithCode(label, scope, language) : scope;
}

// CJK labels can touch their codes or ISO timestamps without a space. Allow
// a break at the delimiter instead of splitting a value that fits on a line.
const sourceBoundary = (prefix: string, next: string) => next === '（' || prefix.endsWith('：');

/** The sources page is a scrollable projection of the selected report or agent. */
export function taskSourceRows(view: TaskViewer, width: number): TaskRow[] {
    const { language, report, sourceAgent } = view;
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, language, params);
    const unknown = tr('task.unknown');
    const rows: TaskRow[] = [];
    const add = (key: string, value: string, style: Pick<TaskRow, 'heading' | 'alert'> = {}) => {
        wrapText([taskText(value)], width, sourceBoundary)
            .forEach((text, index) => rows.push({ key: key + ':' + index, text, ...style }));
    };
    const heading = (key: string, message: string) => add(key, tr(message), { heading: true });
    const status = (value: string) => describeCode(value, 'task.value.', 'task.sources.unknown_status', language, true);
    const evidence = (key: string, entries: readonly TaskEvidence[]) => {
        if (!entries.length) add(key + '-none', tr('task.sources.none'));
        const groups = new Map<string, TaskEvidence[]>();
        for (const entry of entries) {
            const group = groups.get(entry.source);
            if (group) group.push(entry);
            else groups.set(entry.source, [entry]);
        }
        for (const [source, group] of groups) {
            add(key + ':' + JSON.stringify(source), describeCode(source, 'task.sources.name.', 'task.sources.unknown_source', language, true), { heading: true });
            const counts = new Map<string, number>();
            for (const entry of group) {
                const index = counts.get(entry.scope) ?? 0;
                counts.set(entry.scope, index + 1);
                add(key + ':' + JSON.stringify([source, entry.scope, index]), tr('task.viewer.observation', {
                    scope: scopeLabel(entry.scope, language), status: status(entry.status),
                    time: entry.observed_at ?? unknown, freshness: status(entry.freshness),
                }));
            }
        }
    };

    const showingAgent = sourceAgent !== null;
    heading('sources-title', showingAgent ? 'task.sources.agent_title' : 'task.sources.title');
    if (!showingAgent) {
        add('sources-session', tr('task.session', { value: view.session || unknown }));
        add('sources-prompt', view.prompt === null
            ? tr('task.viewer.following', { value: report?.prompt_id ?? unknown })
            : tr('task.viewer.fixed', { value: view.prompt }));
        if (report?.prompt_id && view.prompt !== null && report.prompt_id !== view.prompt)
            add('sources-resolved', tr('task.viewer.resolved_id', { value: report.prompt_id }));
    }
    const readFailed = Boolean(view.error || view.failedSources.length);
    if (readFailed) {
        heading('sources-failed', 'task.sources.failed_read');
        if (view.error) add('sources-error', renderMessage(view.error, language), { alert: true });
        if (!showingAgent && view.failedSources.length) evidence('failed-evidence', view.failedSources);
    }
    if (!report) {
        if (showingAgent) add('sources-missing-agent', tr('task.sources.agent_missing'));
        else if (!view.failedSources.length) add('sources-missing', tr('task.sources.none'));
        return rows;
    }
    if (readFailed) heading('sources-retained', 'task.sources.retained_report');
    add('captured', tr('task.captured', { value: report.captured_at }));

    if (showingAgent) {
        const agent = report.agents.find(entry => entry.id === sourceAgent);
        if (!agent) {
            add('sources-missing-agent', tr('task.sources.agent_missing'));
            return rows;
        }
        const parent = agent.parent_id ? report.agents.find(entry => entry.id === agent.parent_id) : undefined;
        const parentLabel = parent?.name ? labelWithCode(parent.name, parent.id, language) : agent.parent_id ?? unknown;
        add('sources-agent-name', tr('task.sources.agent_name', { value: agent.name ?? unknown }));
        add('sources-agent-id', tr('task.sources.agent_id', { value: agent.id }));
        add('sources-agent-parent', tr('task.sources.agent_parent', { value: parentLabel }));
        add('sources-agent-status', tr('task.sources.agent_status', { value: agent.status === null ? unknown : status(agent.status) }));
        heading('sources-agent-evidence', 'task.sources.agent_evidence');
        evidence('agent-evidence', agent.evidence);
        return rows;
    }

    if (taskSourceName(report.evidence[0]?.source ?? '', language) !== tr('task.sources.task_evidence'))
        heading('sources-report-evidence', 'task.sources.task_evidence');
    evidence('report-evidence', report.evidence);
    if (report.limitations.length) {
        heading('sources-limitations', 'task.sources.limitations');
        for (const reason of new Set(report.limitations))
            add('source-limit:' + JSON.stringify(reason), describeCode(reason, 'task.limit.', 'task.sources.unknown_reason', language, true));
    }
    return rows;
}
