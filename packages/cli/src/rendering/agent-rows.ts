import { isAbsolute } from 'node:path';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import { SOURCE_TYPES } from '@fbincon/statusline-core/extensions/model';
import { safeInteger } from '@fbincon/statusline-core/json';
import { renderOrderedTasks, type AgentRowPresentation } from '@fbincon/statusline-core/rendering/subagents';
import { sessionEffortEnabled } from '@fbincon/statusline-core/rendering/subagent-effort';
import { deepGet } from '@fbincon/statusline-core/rendering/formatters';
import { trim } from '@fbincon/statusline-core/runtime/transcript';
import { object } from '@fbincon/statusline-core/runtime/values';
import { AGENT_ROW_PROTOCOL_BYTES, noProjectBindings } from '../integration/agent-row-inputs.js';
import { layoutOf, withLayout } from '@fbincon/statusline-platform/layout-selection';
import { renderEnvironment } from './environment.js';
import { configDirectory, displayForRender, type RenderConfigurationFiles } from './main.js';

export { AGENT_ROW_PROTOCOL_BYTES };

type Row = { id: string; body?: string };
interface Frame { rows: Row[]; reusable?: boolean }
interface FrameOptions {
    mode?: 'mod' | 'standby';
    files?: RenderConfigurationFiles;
    /** Serialized row array budget from the actual Mod reply envelope. */
    maxRowBytes?: number;
}

function staticTerminalDisplay(display: DisplayDraft, tasks: readonly unknown[]) {
    const config = display.subagents;
    if (config.row_limit === 0 || config.visibility === 'running' ||
        config.hide_completed && tasks.every(task => object(task) && task.status === 'completed')) return true;
    return !sessionEffortEnabled(display) && !config.instances.some(node => node.enabled &&
        (node.type_id === 'elapsed' || node.type_id === 'status-elapsed' ||
            node.source?.binding && SOURCE_TYPES.includes(node.type_id)));
}

/** An omitted body passes the host row through. An empty body explicitly hides it. */
export async function renderAgentRowFrame(data: unknown, configDir: string,
    { mode = 'mod', files, maxRowBytes }: FrameOptions = {}): Promise<Frame | null> {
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
        const directory = configDirectory(configDir);
        const now = Date.now();
        const { display, environment } = await withLayout(directory, layoutOf(directory), async () => {
            const display = displayForRender(directory, payload, files);
            const environment = display.subagents.enabled ? await renderEnvironment(display, payload, { configDir: directory }, true) : null;
            return { display, environment };
        });
        if (!environment) return { rows: [] };
        const project = deepGet(data, ['workspace', 'project_dir']);
        const replyRows = (rows: readonly { id: string; content: string }[]): Row[] =>
            rows.map(({ id, content }) => presentation.get(id)?.upstream ? { id } : { id, body: content });
        const { rows, failed } = renderOrderedTasks({
            tasks: payload.tasks, sessionId: payload.session_id,
            projectDirectory: typeof project === 'string' && isAbsolute(project) && !project.includes('\0') ? project : null,
            columns: widths, presentation, maxOutputUnits: AGENT_ROW_PROTOCOL_BYTES,
            fitsIconOutput: maxRowBytes === undefined ? undefined : (rows, units) =>
                // Six bytes covers any JSON-escaped UTF-16 unit. Most frames avoid a second serialization.
                units * 6 + rows.length * 20 + 2 <= maxRowBytes ||
                Buffer.byteLength(JSON.stringify(replyRows(rows))) <= maxRowBytes,
        }, display, environment, now);
        if (failed) return null;
        return { rows: replyRows(rows),
            reusable: files !== undefined && staticTerminalDisplay(display, payload.tasks) && noProjectBindings(files.profiles) };
    }
    catch {
        // A partial batch could hide a different sibling or rotate its colors incorrectly.
        return null;
    }
}

export async function renderAgentRowBatch(data: unknown, configDir: string, options?: FrameOptions): Promise<Row[]> {
    return (await renderAgentRowFrame(data, configDir, options))?.rows ?? [];
}
