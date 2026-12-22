import type { TaskAgentDetail } from '../contracts/ui.js';
import { t } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import { shortTaskId, taskColumns, taskText } from './task-format.js';
import { agentStatusIsStale, taskStatusText } from './task-sources.js';
import type { TaskRow, TaskViewer } from './task-viewer.js';

interface TreeEntry {
    agent: TaskAgentDetail;
    depth: number;
    last: boolean;
    branch: boolean;
    collapsed: boolean;
    context: boolean;
}

/** A search exposes the path to each match without modifying the unfiltered tree. */
function taskTree(agents: TaskAgentDetail[], view: TaskViewer) {
    const byId = new Map(agents.map(agent => [agent.id, agent]));
    const children = new Map<string, TaskAgentDetail[]>();
    const query = view.query.toLowerCase();
    const matched = new Set<string>();
    for (const agent of agents) {
        if (agent.parent_id && byId.has(agent.parent_id)) {
            const siblings = children.get(agent.parent_id) ?? [];
            siblings.push(agent);
            children.set(agent.parent_id, siblings);
        }
        if ((!view.status || (agent.status ?? 'unknown') === view.status) &&
            (!query || agent.id.toLowerCase().includes(query) || agent.name?.toLowerCase().includes(query)))
            matched.add(agent.id);
    }
    const included = new Set(matched);
    for (const id of matched) {
        let parent = byId.get(id)?.parent_id;
        while (parent && byId.has(parent) && !included.has(parent)) {
            included.add(parent);
            parent = byId.get(parent)?.parent_id;
        }
    }
    const folded = new Set(query || view.status ? [] : view.collapsed);
    const visited = new Set<string>(), entries: TreeEntry[] = [];
    const visit = (agent: TaskAgentDetail, depth: number, hidden: boolean, last = true) => {
        if (visited.has(agent.id) || !included.has(agent.id)) return;
        visited.add(agent.id);
        const nested = children.get(agent.id)?.filter(child => included.has(child.id)) ?? [];
        const collapsed = nested.length > 0 && folded.has(agent.id);
        if (!hidden) entries.push({ agent, depth, last, branch: nested.length > 0, collapsed, context: !matched.has(agent.id) });
        nested.forEach((child, index) => visit(child, depth + 1, hidden || collapsed, index === nested.length - 1));
    };
    for (const agent of agents) if (!agent.parent_id || !byId.has(agent.parent_id)) visit(agent, 0, false);
    // A malformed cycle has no root. Keep its members reachable once, without
    // treating the descendants of a folded branch as additional roots.
    for (const agent of agents) visit(agent, 0, false);
    return { entries, matches: matched.size };
}

/** One logical row per agent. Only the source page wraps names and full IDs. */
export function taskAgentRows(view: TaskViewer, width: number) {
    const agents = view.report?.agents ?? [];
    const { language } = view;
    const { entries, matches } = taskTree(agents, view);
    const filtering = Boolean(view.query || view.status);
    const seen = new Set<string>();
    const rows: TaskRow[] = [];
    const heading = t('task.overview.agents', language, { count: agents.length });
    const failures = agents.filter(agent => agent.status === 'failed').length;
    const failed = failures ? t('task.overview.failures', language, { count: failures }) : '';
    if (!filtering && agents.length) {
        const together = displayWidth(heading + '  ' + failed) <= width;
        rows.push({ key: 'agents:0', text: failed && together ? taskColumns(heading, failed, width) : clip(heading, width), heading: true });
        if (failed && !together) rows.push({ key: 'failed:0', text: clip(failed, width), alert: true });
    }
    for (const [index, { agent, depth, last, branch, collapsed, context }] of entries.entries()) {
        const stale = agentStatusIsStale(agent);
        const status = taskStatusText(agent.status, language);
        const recorded = stale ? t('task.overview.previous', language, { value: status }) : status;
        const right = clip(recorded, Math.max(1, width - 8));
        const leftWidth = Math.max(0, width - displayWidth(right) - 1);
        const indent = '  '.repeat(Math.min(8, depth, Math.max(0, Math.floor((leftWidth - 10) / 2))));
        const marker = branch ? collapsed ? '▸ ' : '▾ ' : !depth ? '  ' : last ? '└ ' : '├ ';
        const prefix = indent + marker;
        const room = leftWidth - displayWidth(prefix);
        const hint = context ? ' · ' + t('task.viewer.context', language) : '';
        const suffix = displayWidth(hint) + 6 <= room ? hint : '';
        const budget = room - displayWidth(suffix);
        const name = taskText(agent.name ?? '').trim();
        const label = name ? clip(name, budget) : shortTaskId(agent.id, budget);
        // The name or an abbreviated ID may collide. Add a local ordinal only
        // in that case. The full ID remains the search and selection key.
        let display = label;
        for (let ordinal = index + 1; seen.has(display); ordinal++) {
            const tag = ' #' + ordinal;
            display = clip(label, budget - tag.length) + tag;
        }
        seen.add(display);
        const left = prefix + display + suffix;
        rows.push({
            key: 'agent:' + agent.id + ':0',
            text: clip(taskColumns(left, right, width), width),
            agent: agent.id,
            parent: agent.parent_id,
            foldable: !filtering && branch,
            context,
            alert: agent.status === 'failed' || stale,
            muted: context,
        });
    }
    if (!matches) {
        rows.push({ key: 'no-agents:0', text: clip(t(filtering ? 'task.viewer.no_matches' : 'task.viewer.no_agents', language), width), muted: true });
    }
    return { rows, matches };
}
