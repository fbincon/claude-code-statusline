import { isAbsolute } from 'node:path';
import { safeInteger } from '@fbincon/statusline-core/json';
import { renderOrderedTasks, type AgentRowPresentation } from '@fbincon/statusline-core/rendering/subagents';
import { deepGet } from '@fbincon/statusline-core/rendering/formatters';
import { trim } from '@fbincon/statusline-core/runtime/transcript';
import { object } from '@fbincon/statusline-core/runtime/values';
import { renderEnvironment } from './environment.js';
import { configDirectory, displayForRender } from './main.js';

export const AGENT_ROW_PROTOCOL_BYTES = 8 * 1024 * 1024;

type Row = { id: string; body?: string };

/** An omitted body passes the host row through. An empty body explicitly hides it. */
export async function renderAgentRowFrame(data: unknown, configDir: string,
    { mode = 'mod' }: { mode?: 'mod' | 'standby' } = {}): Promise<Row[] | null> {
    if (!object(data) || !Array.isArray(data.tasks) || !data.tasks.length ||
        typeof data.session_id !== 'string' || !trim(data.session_id) ||
        typeof data.cwd !== 'string' || !isAbsolute(data.cwd) || data.cwd.includes('\0') || !configDir) return null;
    try {
        const columns = safeInteger(data.columns, 0, 10_000);
        const widths = new Map<string, number>(), presentation = new Map<string, AgentRowPresentation>();
        for (const task of data.tasks) {
            if (!object(task) || typeof task.id !== 'string' || !trim(task.id) || widths.has(task.id)) return null;
            const { _row_nested: nested, _row_upstream: upstream } = task;
            if (nested !== undefined && typeof nested !== 'boolean' || upstream !== undefined && upstream !== 'hidden' && upstream !== 'body') return null;
            widths.set(task.id, safeInteger(task._row_columns, 0, columns));
            // In standby this batch checks the candidate after the owned legacy callback is retired.
            if (nested || mode === 'mod' && upstream) presentation.set(task.id, { nested, upstream: mode === 'mod' ? upstream : undefined });
        }
        const payload = { session_id: data.session_id, cwd: data.cwd, tasks: data.tasks };
        const directory = configDirectory(configDir), display = displayForRender(directory, payload);
        if (!display.subagents.enabled) return [];
        const now = Date.now();
        const environment = await renderEnvironment(display, payload, { configDir: directory }, true);
        const project = deepGet(data, ['workspace', 'project_dir']);
        const { rows, failed } = renderOrderedTasks({
            tasks: payload.tasks, sessionId: payload.session_id,
            projectDirectory: typeof project === 'string' && isAbsolute(project) && !project.includes('\0') ? project : null,
            columns: widths, presentation, maxOutputUnits: AGENT_ROW_PROTOCOL_BYTES,
        }, display, environment, now);
        return failed ? null : rows.map(({ id, content }) => presentation.get(id)?.upstream ? { id } : { id, body: content });
    }
    catch {
        // A partial batch could hide a different sibling or rotate its colors incorrectly.
        return null;
    }
}

export async function renderAgentRowBatch(data: unknown, configDir: string): Promise<Row[]> {
    return (await renderAgentRowFrame(data, configDir)) ?? [];
}
