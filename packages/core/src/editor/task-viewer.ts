import type { TaskDetails, TaskEvidence } from '../contracts/ui.js';
import { t, text, renderMessage, type Language, type LocalizedText } from '../i18n/messages.js';
import { inputKey, prefixedInputView, textInput, type TextInput, type TextKey } from './text-input.js';
import { wrapText } from './text.js';
import type { EditorLine } from './hints.js';
import { clip, displayWidth } from '../unicode/index.js';
import { BackendError } from './backend.js';
import { resolveShortcut } from './shortcut-map.js';
import type { EditorShortcuts } from './shortcut-settings.js';
import { taskIdentitySummary, taskText } from './task-format.js';
import { taskOverview, unavailableStore } from './task-overview.js';
import { taskAgentRows } from './task-agents.js';
import { taskSourceRows, taskStatusText } from './task-sources.js';

export { taskIdentitySummary } from './task-format.js';
export { taskIsActive } from './task-overview.js';

export interface TaskRow extends EditorLine {
    key: string;
    agent?: string;
    parent?: string | null;
    selected?: boolean;
    heading?: boolean;
    alert?: boolean;
    muted?: boolean;
    foldable?: boolean;
    context?: boolean;
}
interface ReadingPosition {
    selected: string;
    scroll: number;
}
export interface TaskViewer extends ReadingPosition {
    session: string;
    paused?: boolean;
    prompt: string | null;
    report: TaskDetails | null;
    failedSources: TaskEvidence[];
    language: Language;
    warning: LocalizedText | null;
    error: LocalizedText | string | null;
    inputError: LocalizedText | null;
    busy: boolean;
    closed: boolean;
    generation: number;
    query: string;
    status: string;
    evidence: boolean;
    sourceAgent: string | null;
    overview: ReadingPosition | null;
    unfiltered: ReadingPosition | null;
    selectMatch: boolean;
    collapsed: string[];
    rows: TaskRow[];
    capacity: number;
    viewport?: { width: number; height: number; native: boolean };
    cache: {
        report: TaskDetails | null;
        key: string;
        rows: TaskRow[];
        agents: ReturnType<typeof taskAgentRows> | null;
    } | null;
    input: 'session' | 'prompt' | 'search' | null;
    sessionInput: TextInput;
    promptInput: TextInput;
    searchInput: TextInput;
}

/** Keep the latest capture time, but don't repaint solely to advance its clock. */
export function sameTaskRows(before: readonly TaskRow[], after: readonly TaskRow[]): boolean {
    return before.length === after.length && before.every((row, index) => {
        const next = after[index]!;
        return row.key === next.key && row.selected === next.selected && row.heading === next.heading &&
            row.muted === next.muted && row.alert === next.alert && row.foldable === next.foldable &&
            (row.key.startsWith('captured:') || row.text === next.text);
    });
}

export function taskViewer(session = '', prompt: string | null = null, language: Language = 'en'): TaskViewer {
    return { session, prompt, language, report: null, failedSources: [], warning: null, error: null, inputError: null,
        sourceAgent: null, overview: null, unfiltered: null, selectMatch: false, busy: false, closed: false, generation: 0,
        query: '', status: '', evidence: false, collapsed: [], selected: '', scroll: 0, rows: [], capacity: 1, cache: null,
        input: session ? null : 'session', sessionInput: textInput(session), promptInput: textInput(prompt ?? ''), searchInput: textInput('') };
}
function resetReading(view: TaskViewer): void {
    view.selected = '';
    view.scroll = 0;
    view.rows = [];
    view.cache = null;
    view.query = '';
    view.status = '';
    view.selectMatch = false;
    view.collapsed = [];
    view.evidence = false;
    view.sourceAgent = null;
    view.overview = null;
    view.unfiltered = null;
}

export function receiveTask(view: TaskViewer, report: TaskDetails): void {
    if (report.session_id !== view.session || view.prompt !== null && report.prompt_id === null)
        throw new BackendError('invalid_request', text('task.error.input'));
    const failed = report.evidence.filter(unavailableStore);
    if (failed.some(source => source.source === 'task_store') && failed.some(source => source.source === 'live_store')) {
        view.failedSources = failed;
        view.error = text(view.report ? 'task.viewer.read_failed' : 'task.viewer.first_read_failed');
        view.cache = null;
        return;
    }
    if (view.error || view.failedSources.length) view.cache = null;
    view.failedSources = [];
    if (view.report && view.report.prompt_id !== report.prompt_id) resetReading(view);
    view.report = report;
    view.collapsed = view.collapsed.filter(id => report.agents.some(agent => agent.id === id));
    view.error = null;
}

export function taskReadFailure(view: TaskViewer, error: unknown, detail?: LocalizedText): LocalizedText {
    view.failedSources = [];
    view.cache = null;
    if (detail) return detail;
    return error instanceof BackendError && error.localization ? error.localization :
        text(view.report ? 'task.viewer.read_failed' : 'task.viewer.first_read_failed');
}

export function taskPreferenceFailure(fixedLanguage?: Language): Pick<TaskViewer, 'language' | 'warning'> {
    return { language: fixedLanguage ?? 'en', warning: text(fixedLanguage ? 'task.language_kept' : 'task.language_unavailable') };
}

export async function readTask(view: TaskViewer, backend: {
    request(operation: 'read_ui_preferences' | 'task_details', payload?: unknown): unknown | Promise<unknown>;
}, hostAgents?: unknown, fixedLanguage?: Language): Promise<void> {
    if (view.busy || view.closed || !view.session)
        return;
    view.busy = true;
    const generation = view.generation;
    try {
        try {
            const preference = await backend.request('read_ui_preferences') as {
                ui_language: Language;
                warning: LocalizedText | null;
            };
            if (view.closed || view.generation !== generation)
                return;
            view.language = fixedLanguage ?? preference.ui_language;
            view.warning = preference.warning;
        }
        catch {
            if (view.closed || view.generation !== generation)
                return;
            Object.assign(view, taskPreferenceFailure(fixedLanguage));
        }
        const report = await backend.request('task_details', { session_id: view.session, prompt_id: view.prompt,
            ...(hostAgents ? { host_agents: hostAgents } : {}) }) as TaskDetails;
        if (view.closed || view.generation !== generation)
            return;
        receiveTask(view, report);
    }
    catch (error) {
        if (!view.closed && view.generation === generation)
            view.error = taskReadFailure(view, error);
    }
    finally {
        if (view.generation === generation)
            view.busy = false;
    }
}
const validIdentity = (value: string) => !!value && [...value].length <= 1024 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);

/** The compact overview and the paged sources share the same immutable report.
 * Reuse the tree between ticks when only the task clock changes. */
export function taskViewerRows(view: TaskViewer, width: number): TaskRow[] {
    const key = JSON.stringify([width, view.language, view.query, view.status, view.evidence, view.sourceAgent,
        view.collapsed, view.busy, Boolean(view.error)]);
    const cache = view.cache?.key === key ? view.cache : null;
    if (cache && cache.report === view.report) return cache.rows;
    const report = view.report;
    if (view.evidence) {
        const rows = taskSourceRows(view, width);
        view.cache = { report, key, rows, agents: null };
        return rows;
    }
    const summary = taskOverview(view, width);
    const agents = !summary.agents ? null : cache?.agents && cache.report?.agents === report?.agents
        ? cache.agents : taskAgentRows(view, width);
    const rows = agents ? [...summary.rows, ...agents.rows] : summary.rows;
    view.cache = { report, key, rows, agents };
    return rows;
}

export function taskIdentityHelp(language: Language, width: number): string[] {
    return wrapText([t('task.viewer.session_help', language), t('task.viewer.prompt_help', language)], width);
}

function taskInputs(view: TaskViewer, width: number, height: number): TaskRow[] {
    const tr = (key: string) => t(key, view.language);
    const field = (id: 'session' | 'prompt' | 'search', label: string, input: TextInput): TaskRow => {
        const key = 'identity-' + id;
        // Reserve enough cells for a complete wide character and a short
        // value even when the translated label fills a narrow terminal.
        const prefix = clip(tr(label), Math.max(0, width - 6)) + '  ';
        if (view.input === id) return { key, ...prefixedInputView(prefix, input, width) };
        const value = input.value || (id === 'prompt' ? tr('task.viewer.current') : '');
        return { key, text: clip(prefix + taskText(value), width), muted: !input.value };
    };
    const fields = view.input === 'search' ? [field('search', 'task.controls.search_agents', view.searchInput)]
        : [field('session', 'task.viewer.session_required', view.sessionInput),
            field('prompt', 'task.viewer.prompt_optional', view.promptInput)];
    const active = fields.find(row => row.key === 'identity-' + view.input)!;
    const error = view.inputError ? wrapText([renderMessage(view.inputError, view.language)], width)
        .map((text, index) => ({ key: 'field-error:' + index, text, alert: true })) : [];
    if (height < fields.length + error.length) return [active, ...error].slice(0, height);
    if (view.input === 'search') return [...fields, ...error];
    const help = (key: string) => wrapText([tr(key)], width)
        .map((text, index) => ({ key: key + ':' + index, text, muted: true }));
    const session = help('task.viewer.session_help');
    const prompt = help('task.viewer.prompt_help');
    const first = [fields[0]!, ...(view.input === 'session' ? error : [])];
    const second = [fields[1]!, ...(view.input === 'prompt' ? error : [])];
    const compact = [...first, ...second, ...session, ...prompt];
    if (compact.length + 1 > height) return compact.slice(0, height);
    return [...first, ...session, { key: 'gap', text: '' }, ...second, ...prompt];
}

function taskHeader(view: TaskViewer, width: number, height: number, native: boolean): TaskRow[] {
    const { report, language } = view;
    const notices: TaskRow[] = [];
    if (view.error) {
        notices.push({ key: 'error', text: renderMessage(view.error, language), alert: true });
        if (report) {
            const retained = t('task.overview.retained', language, { time: report.captured_at });
            notices.push({ key: 'retained', text: !view.evidence && displayWidth(retained) <= width ? retained :
                t('task.overview.short_retained', language), alert: true });
        }
    }
    const header: TaskRow[] = [];
    if (!native && !view.evidence && view.session) {
        header.push({ key: 'identity', text: taskIdentitySummary(view, width), muted: true });
        if (view.prompt !== null && report?.prompt_id && report.prompt_id !== view.prompt)
            header.push({ key: 'resolved-prompt', text: t('task.viewer.resolved_id', language, { value: report.prompt_id }), muted: true });
    }
    if (view.warning) notices.push({ key: 'warning', text: renderMessage(view.warning, language), alert: true });
    const filtered: TaskRow[] = [];
    if (!view.evidence && (view.query || view.status)) {
        const count = (view.cache?.agents?.matches ?? 0) + '/' + (report?.agents.length ?? 0);
        const label = t('task.viewer.filter', language, {
            status: view.status ? taskStatusText(view.status, language) : t('task.viewer.all', language),
            query: view.query || '—',
        });
        filtered.push({ key: 'controls', text: count + ' · ' + label, heading: true });
    }
    // Always reserve space for at least one report row. Urgent notices and
    // active filters take precedence over identifiers in a short viewport.
    const available = Math.max(0, height - 1);
    if (view.error && report && available === 1) {
        const retained = t('task.overview.short_retained', language);
        const combined = t('task.viewer.read_failed', language) + ' ' + retained;
        return [{ key: 'retained', text: clip(displayWidth(combined) <= width ? combined : retained, width), alert: true }];
    }
    const all = [...header, ...notices, ...filtered];
    const fitted = all.length > available ? [...notices, ...filtered, ...header].slice(0, available) : all;
    return fitted.map(row => ({ ...row, text: clip(taskText(row.text), width) }));
}

function selectedIndex(view: TaskViewer, rows: TaskRow[]): number {
    if (view.selectMatch) {
        view.selectMatch = false;
        const match = rows.findIndex(row => (row.agent && !row.context) || row.key === 'no-agents:0');
        return Math.max(0, match);
    }
    if (!view.selected) return 0;
    const index = rows.findIndex(row => row.key === view.selected);
    if (index >= 0) return index;
    const logical = view.selected.replace(/:\d+$/u, '');
    const start = rows.findIndex(row => row.key.replace(/:\d+$/u, '') === logical);
    if (start >= 0) return start;
    // A removed agent should not silently select an unrelated agent.
    const previous = view.rows.find(row => row.key === view.selected);
    if (previous?.agent) {
        const parent = previous.parent;
        if (parent) return Math.max(0, rows.findIndex(row => row.agent === parent));
    }
    return 0;
}

/** Keep movement in a batch identical to moving one key per redraw. */
function selectTaskRow(view: TaskViewer, target: number): void {
    const index = Math.max(0, Math.min(target, view.rows.length - 1));
    view.selected = view.rows[index]?.key ?? '';
    view.scroll = Math.max(0, Math.min(view.scroll, index, view.rows.length - view.capacity));
    if (index >= view.scroll + view.capacity) view.scroll = index - view.capacity + 1;
}

/** A Native pane carries its compact identity in the title, outside this area. */
export function taskViewerView(view: TaskViewer, width: number, height: number, native = false): TaskRow[] {
    width = Math.max(1, width);
    height = Math.max(1, height);
    if (view.input) return taskInputs(view, width, height).map(row =>
        width < 2 ? { ...row, text: clip(row.text, width) } : row);
    view.viewport = { width, height, native };
    const mark = width >= 6;
    const rows = taskViewerRows(view, mark ? width - 2 : width);
    const header = taskHeader(view, width, height, native);
    const index = selectedIndex(view, rows);
    view.rows = rows;
    view.capacity = height - header.length;
    selectTaskRow(view, index);
    const body = rows.slice(view.scroll, view.scroll + view.capacity).map(row => {
        const selected = row.key === view.selected;
        if (height === 1 && view.error) {
            const notice = view.report ? t('task.overview.short_retained', view.language) : renderMessage(view.error, view.language);
            return { ...row, text: clip(taskText(notice) + ' · ' + row.text, width), selected, alert: true };
        }
        const text = mark ? (selected ? '› ' : '  ') + row.text : clip(row.text, width);
        return { ...row, text, selected };
    });
    return [...header, ...body];
}

/** A native host field sends the complete replacement on edit or submit. */
export function replaceTaskField(view: TaskViewer, field: 'session' | 'prompt' | 'search', value: string): boolean {
    const limit = field === 'search' ? 256 : 1024;
    const result = inputKey('', undefined, { key: value, text: true }, limit);
    view.inputError = result.error ? text('input.' + result.error, { limit }) : null;
    if (result.error) return false;
    if (field === 'session') view.sessionInput = result.state;
    else if (field === 'prompt') view.promptInput = result.state;
    else view.searchInput = result.state;
    return true;
}

function position(view: TaskViewer): ReadingPosition {
    return { selected: view.selected, scroll: view.scroll };
}

function showOverview(view: TaskViewer): void {
    view.evidence = false;
    view.sourceAgent = null;
    if (view.overview) Object.assign(view, view.overview);
    view.overview = null;
}

function filterAgents(view: TaskViewer, query: string, status: string): void {
    if (view.evidence) showOverview(view);
    if (query || status) {
        view.unfiltered ??= position(view);
        view.selectMatch = true;
        view.scroll = 0;
    } else {
        if (view.unfiltered) Object.assign(view, view.unfiltered);
        view.unfiltered = null;
        view.selectMatch = false;
    }
    view.query = query;
    view.status = status;
}

function closeTask(view: TaskViewer): 'close' {
    view.closed = true;
    view.generation++;
    return 'close';
}

function editTask(view: TaskViewer, event: TextKey, cancel: boolean): 'read' | 'close' | null {
    if (event.overflow) {
        view.inputError = text('input.overflow');
        return null;
    }
    if (cancel) {
        view.input = null;
        view.inputError = null;
        return view.session ? null : closeTask(view);
    }
    if (!event.text && !event.paste && event.key === 'tab' && view.input !== 'search') {
        view.inputError = null;
        view.input = view.input === 'session' ? 'prompt' : 'session';
        return null;
    }
    if (!event.text && !event.paste && (event.key === 'return' || event.key === 'enter')) {
        view.inputError = null;
        if (view.input === 'search') {
            filterAgents(view, view.searchInput.value, view.status);
            view.input = null;
            return null;
        }
        const session = view.sessionInput.value;
        const prompt = view.promptInput.value || null;
        if (!validIdentity(session) || prompt && !validIdentity(prompt)) {
            view.input = validIdentity(session) ? 'prompt' : 'session';
            view.inputError = text('task.viewer.invalid_id');
            return null;
        }
        if (session !== view.session || prompt !== view.prompt) {
            // A new identity invalidates the report, not the page's pause choice.
            view.generation++;
            view.busy = false;
            view.report = null;
            view.failedSources = [];
            view.error = null;
            resetReading(view);
        }
        view.session = session;
        view.prompt = prompt;
        view.input = null;
        return 'read';
    }
    const field = view.input === 'session' ? 'sessionInput' : view.input === 'prompt' ? 'promptInput' : 'searchInput';
    const limit = field === 'searchInput' ? 256 : 1024;
    const result = inputKey(view[field].value, view[field], event, limit);
    view[field] = result.state;
    view.inputError = result.error ? text('input.' + result.error, { limit }) : null;
    return null;
}

/** A terminal read or Client batch can deliver filter, move and sources
 * without a paint in between. Resolve the new selection before using it. */
function prepareNavigation(view: TaskViewer): void {
    const { width, height, native } = view.viewport ?? { width: 80, height: 24, native: false };
    if (view.selectMatch || view.rows !== taskViewerRows(view, width >= 6 ? width - 2 : width))
        taskViewerView(view, width, height, native);
}

/** Move between the task and its agents. Never skip over text that has not
 * fitted in the viewport. The source page remains a line-by-line reader. */
function moveTask(view: TaskViewer, key: string): void {
    prepareNavigation(view);
    const { rows, capacity, scroll } = view;
    if (!rows.length) return;
    let index = Math.max(0, rows.findIndex(row => row.key === view.selected));
    const row = rows[index]!;
    if (key === 'up' || key === 'down') {
        const step = key === 'up' ? -1 : 1;
        const limit = step > 0 ? Math.min(rows.length - 1, scroll + capacity) : Math.max(0, scroll - 1);
        let next = index + step;
        if (!view.evidence) {
            while (next !== limit && next > 0 && next < rows.length - 1 && !rows[next]!.agent) next += step;
        }
        index = next;
    } else if (key === 'pageup' || key.toLowerCase() === 'k') index -= capacity;
    else if (key === 'pagedown' || key.toLowerCase() === 'j') index += capacity;
    else if (key === 'home') index = 0;
    else if (key === 'end') index = rows.length - 1;
    else if (row.agent && row.foldable && !view.evidence && !view.query && !view.status &&
        (key === 'left' || key === 'right' || key === 'enter')) {
        const folded = view.collapsed.includes(row.agent);
        if (!folded && key !== 'right') view.collapsed.push(row.agent);
        else if (folded && key !== 'left') view.collapsed = view.collapsed.filter(id => id !== row.agent);
    }
    selectTaskRow(view, index);
}

export function taskViewerKey(view: TaskViewer, event: TextKey, shortcuts?: EditorShortcuts): 'read' | 'close' | null {
    const key = event.key === 'return' ? 'enter' : event.key;
    const cancel = !event.text && !event.paste && (key === 'escape' || event.ctrl && key.toLowerCase() === 'g');
    if (view.input) return editTask(view, event, Boolean(cancel));
    if (event.text || event.paste || event.meta || event.overflow) return null;
    const action = shortcuts ? shortcuts.action('tasks', event) : resolveShortcut('terminal', 'tasks', event, {});
    if (view.evidence && (cancel || action === 'task-evidence')) {
        showOverview(view);
        return null;
    }
    if (cancel || action === 'close-tasks') return closeTask(view);
    if (action === 'reload-tasks') return 'read';
    if (action === 'pause-progress') {
        if (view.session && !view.busy && !view.closed) view.paused = !view.paused;
    } else if (action === 'task-identity') {
        view.sessionInput = textInput(view.session);
        view.promptInput = textInput(view.prompt ?? '');
        view.input = 'session';
    } else if (action === 'task-search') {
        view.searchInput = textInput(view.query);
        view.input = 'search';
    } else if (action === 'task-evidence') {
        prepareNavigation(view);
        view.overview = position(view);
        view.sourceAgent = view.rows.find(row => row.key === view.selected)?.agent ?? null;
        view.evidence = true;
        view.selected = '';
        view.scroll = 0;
    } else if (action === 'task-filter') {
        const statuses = ['', ...new Set(view.report?.agents.map(agent => agent.status ?? 'unknown') ?? [])].sort();
        filterAgents(view, view.query, statuses[(statuses.indexOf(view.status) + 1) % statuses.length]!);
    } else if (event.ctrl && key.toLowerCase() === 'u') {
        filterAgents(view, '', '');
    } else if (!event.ctrl) moveTask(view, key);
    return null;
}
