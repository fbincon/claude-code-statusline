import type { TaskDetails, TaskEvidence, TaskAgentDetail } from '../contracts/ui.js';
import { t, text, renderMessage, messageParts, type Language, type LocalizedText } from '../i18n/messages.js';
import { inputKey, prefixedInputView, textInput, type TextInput, type TextKey } from './text-input.js';
import { wrapText } from './text.js';
import { clipEditorLine, hintLine, type EditorLine } from './hints.js';
import { clip as clipText, displayWidth } from '../unicode/index.js';
import { BackendError } from './backend.js';
import { resolveShortcut } from './shortcut-map.js';
import type { EditorShortcuts } from './shortcut-settings.js';
export interface TaskRow extends EditorLine {
    key: string;
    agent?: string;
    selected?: boolean;
    heading?: boolean;
}
export interface TaskViewer {
    session: string;
    paused?: boolean;
    prompt: string | null;
    report: TaskDetails | null;
    failedSources: TaskEvidence[];
    language: Language;
    warning: LocalizedText | null;
    error: LocalizedText | string | null;
    busy: boolean;
    closed: boolean;
    generation: number;
    query: string;
    status: string;
    evidence: boolean;
    collapsed: string[];
    selected: string;
    scroll: number;
    rows: TaskRow[];
    capacity: number;
    cache: {
        report: TaskDetails | null;
        key: string;
        rows: TaskRow[];
        agentStart: number;
        agentEnd: number;
    } | null;
    input: 'session' | 'prompt' | 'search' | null;
    sessionInput: TextInput;
    promptInput: TextInput;
    searchInput: TextInput;
}
const activeTasks = new Set(['running', 'queued', 'pending', 'main', 'waiting', 'waiting agents', 'main wrap-up']);

export function taskIsActive(view: TaskViewer): boolean {
    return activeTasks.has(view.report?.status ?? '');
}

/** Keep the latest capture time, but don't repaint solely to advance its clock. */
export function sameTaskRows(before: readonly TaskRow[], after: readonly TaskRow[]): boolean {
    return before.length === after.length && before.every((row, index) => {
        const next = after[index]!;
        return row.key === next.key && row.selected === next.selected && row.heading === next.heading &&
            (row.key.startsWith('captured:') || row.text === next.text);
    });
}

export function taskViewer(session = '', prompt: string | null = null, language: Language = 'en'): TaskViewer {
    return { session, prompt, language, report: null, failedSources: [], warning: null, error: null, busy: false, closed: false, generation: 0,
        query: '', status: '', evidence: false, collapsed: [], selected: '', scroll: 0, rows: [], capacity: 1, cache: null,
        input: session ? null : 'session', sessionInput: textInput(session), promptInput: textInput(prompt ?? ''), searchInput: textInput('') };
}
function unavailableStore(entry: TaskEvidence): boolean {
    return (entry.source === 'task_store' || entry.source === 'live_store') &&
        ['source_unavailable', 'invalid_field', 'session_mismatch', 'preferences_unavailable'].includes(entry.status);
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
    if (view.failedSources.length) view.cache = null;
    view.failedSources = [];
    if (view.report && view.report.prompt_id !== report.prompt_id) {
        view.selected = '';
        view.scroll = 0;
        view.collapsed = [];
    }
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
const safe = (value: string) => value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, '').replace(/[\p{Cc}\p{Cs}]/gu, '');
const validIdentity = (value: string) => !!value && [...value].length <= 1024 && !/[\p{Cc}\p{Cs}]/u.test(value);
export function taskViewerRows(view: TaskViewer, width: number): TaskRow[] {
    const cacheKey = JSON.stringify([width, view.language, view.query, view.status, view.evidence, view.collapsed, view.busy]);
    const cache = view.cache?.key === cacheKey ? view.cache : null;
    if (cache && cache.report === view.report)
        return cache.rows;
    const language = view.language, tr = (key: string, params: Record<string, unknown> = {}) => t(key, language, params);
    const status = (value: string | null) => value === null ? tr('task.unknown') : t('task.value.' + value, language, {}, value);
    const duration = (value: number | null) => value === null ? tr('task.unknown') : value.toFixed(1) + 's';
    const rows: TaskRow[] = [], add = (key: string, value: string, options: Pick<TaskRow, 'agent' | 'heading'> = {}) => {
        wrapText([safe(value)], Math.max(2, width)).forEach((text, index) => rows.push({ key: key + ':' + index, text, ...options }));
    };
    const evidence = (prefix: string, values: TaskEvidence[]) => {
        const sources = new Map<string, TaskEvidence[]>();
        for (const entry of values) {
            const group = sources.get(entry.source);
            if (group) group.push(entry);
            else sources.set(entry.source, [entry]);
        }
        for (const [source, entries] of sources) {
            add(prefix + ':' + source, tr('task.viewer.source', { source }), { heading: true });
            entries.forEach((entry, index) => add(prefix + ':' + source + ':' + entry.scope + ':' + index, tr('task.viewer.observation', {
                scope: entry.scope, status: status(entry.status), time: entry.observed_at ?? tr('task.unknown'), freshness: status(entry.freshness),
            })));
        }
    };
    const report = view.report;
    const missingStores = (prefix: string, stores: TaskEvidence[]) => {
        if (!stores.length) return;
        add(prefix + '-sources', tr('task.viewer.unavailable_sources', { sources: stores.map(entry => entry.source).join(', ') }));
    };
    missingStores('failed', view.failedSources);
    if (view.evidence) evidence('failed', view.failedSources);
    if (!report) {
        add('empty', tr(!view.session ? 'task.viewer.set_session' : view.error ? 'task.viewer.retry_read' :
            view.busy ? 'profiles.loading' : 'task.viewer.waiting'));
        return rows;
    }
    const currentMissing = report.limitations.find(reason =>
        reason === 'no_current_task' || reason === 'ambiguous_current_task' || reason === 'explicit_task_not_found');
    if (currentMissing) {
        add('current', tr('task.limit.' + currentMissing), { heading: true });
        if (currentMissing === 'explicit_task_not_found' && view.prompt)
            add('requested', tr('task.prompt', { value: view.prompt }));
        missingStores('report', report.evidence.filter(unavailableStore));
        add('captured', tr('task.captured', { value: report.captured_at }));
        if (view.evidence) evidence('evidence', report.evidence);
        report.limitations.filter(reason => reason !== currentMissing &&
            !(currentMissing === 'explicit_task_not_found' && reason === 'task_not_observed')).forEach(reason =>
            add('limit:' + reason, t('task.limit.' + reason, language, {}, reason)));
        view.cache = { report, key: cacheKey, rows, agentStart: rows.length, agentEnd: rows.length };
        return rows;
    }
    missingStores('report', report.evidence.filter(unavailableStore));
    add('captured', tr('task.captured', { value: report.captured_at }));
    add('status', tr('task.status', { value: status(report.status), phase: status(report.phase) }));
    add('elapsed', tr('task.elapsed', { value: duration(report.elapsed_seconds) }));
    add('active', tr('task.active', { value: duration(report.active_seconds) }));
    add('progress', tr('task.progress', { value: report.progress ? report.progress.completed + '/' + report.progress.total : tr('task.unknown') }));
    add('agents', tr('task.agents'), { heading: true });
    // The summary changes every tick. Reuse wrapped agent and evidence rows when
    // the corresponding immutable snapshot and reading controls still match.
    const agentStart = rows.length;
    if (cache && cache.agentEnd > cache.agentStart && cache.report?.agents === report.agents) {
        for (let index = cache.agentStart; index < cache.agentEnd; index++) rows.push(cache.rows[index]!);
    } else {
        const agents = new Map(report.agents.map(agent => [agent.id, agent]));
        const childrenByParent = new Map<string, TaskAgentDetail[]>();
        for (const agent of report.agents)
            if (agent.parent_id) {
                const children = childrenByParent.get(agent.parent_id) ?? [];
                children.push(agent);
                childrenByParent.set(agent.parent_id, children);
            }
        const collapsedAgents = new Set(view.collapsed);
        const matched = new Set(report.agents.filter(agent => (!view.status || (agent.status ?? 'unknown') === view.status) &&
            (!view.query || (agent.id + '\n' + (agent.name ?? '')).toLowerCase().includes(view.query.toLowerCase()))).map(agent => agent.id));
        const included = new Set(matched);
        for (const id of matched) {
            let parent = agents.get(id)?.parent_id;
            const seen = new Set([id]);
            while (parent && agents.has(parent) && !seen.has(parent) && !included.has(parent)) {
                seen.add(parent);
                included.add(parent);
                parent = agents.get(parent)?.parent_id ?? null;
            }
        }
        const visited = new Set<string>(), filtering = !!(view.query || view.status);
        const append = (agent: TaskAgentDetail, depth: number) => {
            if (visited.has(agent.id) || !included.has(agent.id))
                return;
            visited.add(agent.id);
            const children = (childrenByParent.get(agent.id) ?? []).filter(child => included.has(child.id));
            const collapsed = !filtering && collapsedAgents.has(agent.id);
            add('agent:' + agent.id, '  '.repeat(Math.min(depth, 8)) + (children.length ? collapsed ? '▸ ' : '▾ ' : '  ') +
                (agent.name ?? agent.id) + ' [' + agent.id + ']: ' + status(agent.status) +
                (matched.has(agent.id) ? '' : ' · ' + tr('task.viewer.context')), { agent: agent.id });
            if (view.evidence)
                evidence('agent-evidence:' + agent.id, agent.evidence);
            if (!collapsed)
                children.forEach(child => append(child, depth + 1));
        };
        report.agents.filter(agent => !agent.parent_id || !agents.has(agent.parent_id)).forEach(agent => append(agent, 0));
        // Defensive cycle handling for a malformed wire response; never invent a parent.
        report.agents.filter(agent => included.has(agent.id) && !visited.has(agent.id) &&
            !(agent.parent_id && agents.has(agent.parent_id) && collapsedAgents.has(agent.parent_id) && !filtering)).forEach(agent => {
            let parent = agent.parent_id;
            const seen = new Set([agent.id]);
            while (parent && agents.has(parent) && !seen.has(parent)) {
                if (!filtering && collapsedAgents.has(parent))
                    return;
                seen.add(parent);
                parent = agents.get(parent)?.parent_id ?? null;
            }
            if (parent && seen.has(parent))
                append(agent, 0);
        });
        if (!matched.size)
            add('no-agents', tr(report.agents.length ? 'task.viewer.no_matches' : 'task.viewer.no_agents'));
    }
    const agentEnd = rows.length;
    if (cache?.report?.limitations === report.limitations && (!view.evidence || cache.report.evidence === report.evidence)) {
        for (let index = cache.agentEnd; index < cache.rows.length; index++) rows.push(cache.rows[index]!);
    } else {
        if (view.evidence) {
            add('sources', tr('task.sources'), { heading: true });
            evidence('evidence', report.evidence);
        }
        report.limitations.forEach(reason => add('limit:' + reason, t('task.limit.' + reason, language, {}, reason)));
    }
    view.cache = { report, key: cacheKey, rows, agentStart, agentEnd };
    return rows;
}
function taskIdentityLine(key: string, language: Language, input: TextInput, width: number): EditorLine {
    const parts = messageParts(key, language, { value: '' });
    const field = parts.findIndex(part => part.parameter === 'value');
    const index = field < 0 ? parts.length : field;
    const prefix = parts.slice(0, index).map(part => part.text).join('');
    const suffix = clipText(parts.slice(index + 1).map(part => part.text).join(''), width - displayWidth(prefix) - 1);
    const line = prefixedInputView(prefix, input, width - displayWidth(suffix));
    return { ...line, text: line.text + suffix };
}

export function taskIdentityHelp(language: Language, width: number): string[] {
    return wrapText([t('task.viewer.session_help', language)], width);
}

/** Header identity and error remain visible while the evidence body pages. */
export function taskViewerView(view: TaskViewer, width: number, height: number): TaskRow[] {
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, view.language, params);
    const resolved = view.report?.prompt_id ?? null;
    const selection = view.prompt === null
        ? tr('task.viewer.following', { value: resolved ?? tr('task.unknown') })
        : tr('task.viewer.fixed', { value: view.prompt });
    const identity = (field: 'session' | 'prompt', input: TextInput, value: string): TaskRow => {
        const key = 'task.' + field;
        return { key: 'identity-' + field, ...(view.input === field ? taskIdentityLine(key, view.language, input, width) : { text: tr(key, { value }) }) };
    };
    const header: TaskRow[] = [
        identity('session', view.sessionInput, view.session || tr('task.unknown')),
        view.input === 'session' || view.input === 'prompt'
            ? identity('prompt', view.promptInput, view.prompt ?? tr('task.viewer.current'))
            : { key: 'identity-prompt', text: selection },
    ];
    const alias: TaskRow[] = !view.input && view.prompt !== null && resolved !== null && resolved !== view.prompt
        ? [{ key: 'resolved-prompt', text: tr('task.viewer.resolved_id', { value: resolved }) }]
        : [];
    const detail = view.input === 'session' || view.input === 'prompt'
        ? hintLine('task.viewer.identity_help', view.language, { tab: 'Tab', enter: 'Enter', back: 'Esc/Ctrl+G' })
        : view.input === 'search' ? prefixedInputView('/ ', view.searchInput, width)
        : { text: tr('task.viewer.filter', { status: view.status ? t('task.value.' + view.status, view.language, {}, view.status) : tr('task.viewer.all'), query: view.query || '—' }) };
    const controls = { key: 'controls', ...detail };
    header.push(...alias, controls);
    if (view.input === 'session' || view.input === 'prompt')
        taskIdentityHelp(view.language, width).slice(0, Math.max(0, height - 4)).forEach((text, index) =>
            header.push({ key: 'identity-help-' + index, text }));
    const notices: TaskRow[] = [];
    if (view.error) {
        notices.push({ key: 'error', text: renderMessage(view.error, view.language) });
        if (view.report && !view.input) notices.push({ key: 'retained', text: tr('task.viewer.retained', { time: view.report.captured_at }) });
    }
    if (view.warning)
        notices.push({ key: 'warning', text: renderMessage(view.warning, view.language) });
    header.push(...notices);
    // Small inline panes still need a visible selected report row. The identity
    // editor exposes both full identifiers when the single-line header is clipped.
    if (!view.input && height <= header.length) {
        const compact = [...notices.slice(0, 1), header[1]!, header[0]!, ...alias, ...notices.slice(1), controls]
            .slice(0, Math.max(0, height - 1));
        header.splice(0, header.length, ...compact);
    }
    const rows = taskViewerRows(view, width);
    const previous = view.rows.findIndex(row => row.key === view.selected);
    let index = rows.findIndex(row => row.key === view.selected);
    if (index < 0 && view.selected) {
        const logical = view.selected.replace(/:\d+$/u, '');
        index = rows.findIndex(row => row.key.replace(/:\d+$/u, '') === logical);
    }
    if (index < 0)
        index = Math.max(0, Math.min(previous, rows.length - 1));
    view.selected = rows[index]?.key ?? '';
    view.rows = rows;
    view.capacity = Math.max(1, height - header.length);
    view.scroll = Math.max(0, Math.min(view.scroll, index, Math.max(0, rows.length - view.capacity)));
    if (index >= view.scroll + view.capacity)
        view.scroll = index - view.capacity + 1;
    // Body rows were sanitized and wrapped for this width once. Re-scanning every
    // grapheme on each page or native capacity probe makes large reports costly.
    const boundedHeader = header.map(row => row.keys?.length || row.caret
        ? { ...row, ...clipEditorLine(row, Math.max(1, width)) }
        : { ...row, text: clipText(safe(row.text), Math.max(1, width)) });
    const body = rows.slice(view.scroll, view.scroll + view.capacity).map(row => ({ ...row,
        ...(width < 2 ? { text: clipText(row.text, 1) } : {}), selected: row.key === view.selected }));
    return [...boundedHeader, ...body].slice(0, Math.max(1, height));
}
/** A native host field sends the complete replacement on edit or submit. */
export function replaceTaskField(view: TaskViewer, field: 'session' | 'prompt' | 'search', value: string): boolean {
    const limit = field === 'search' ? 256 : 1024;
    const result = inputKey('', undefined, { key: value, text: true }, limit);
    if (result.error) {
        view.error = text('input.' + result.error, { limit });
        return false;
    }
    if (view.error && typeof view.error === 'object' &&
        ['input.invalid', 'input.limit', 'task.error.input'].includes(view.error.key)) view.error = null;
    if (field === 'session') view.sessionInput = result.state;
    else if (field === 'prompt') view.promptInput = result.state;
    else view.searchInput = result.state;
    return true;
}
export function taskViewerKey(view: TaskViewer, event: TextKey, shortcuts?: EditorShortcuts): 'read' | 'close' | null {
    const key = event.key === 'return' ? 'enter' : event.key;
    const cancel = !event.text && !event.paste && (key === 'escape' || event.ctrl && key.toLowerCase() === 'g');
    if (view.input) {
        if (cancel) {
            view.input = null;
            return null;
        }
        if (!event.text && !event.paste && key === 'tab' && view.input !== 'search') {
            view.input = view.input === 'session' ? 'prompt' : 'session';
            return null;
        }
        if (!event.text && !event.paste && key === 'enter') {
            if (view.input === 'search') {
                view.query = view.searchInput.value;
                view.input = null;
                return null;
            }
            if (!validIdentity(view.sessionInput.value) || view.promptInput.value && !validIdentity(view.promptInput.value)) {
                view.error = text('task.error.input');
                return null;
            }
            const changed = view.session !== view.sessionInput.value || view.prompt !== (view.promptInput.value || null);
            if (changed) {
                // A new identity invalidates the report, not the page's pause choice.
                view.generation++;
                view.busy = false;
                view.report = null;
                view.failedSources = [];
                view.error = null;
                view.cache = null;
                view.selected = '';
                view.scroll = 0;
                view.collapsed = [];
                view.query = '';
                view.status = '';
            }
            view.session = view.sessionInput.value;
            view.prompt = view.promptInput.value || null;
            view.input = null;
            return 'read';
        }
        const field = view.input === 'session' ? 'sessionInput' : view.input === 'prompt' ? 'promptInput' : 'searchInput';
        const result = inputKey(view[field].value, view[field], event, field === 'searchInput' ? 256 : 1024);
        view[field] = result.state;
        if (result.error)
            view.error = text('input.' + result.error, { limit: field === 'searchInput' ? 256 : 1024 });
        return null;
    }
    if (event.text || event.paste || event.meta || event.overflow)
        return null;
    const action = shortcuts ? shortcuts.action('tasks', event) : resolveShortcut('terminal', 'tasks', event, {});
    if (cancel || action === 'close-tasks') {
        view.closed = true;
        view.generation++;
        return 'close';
    }
    if (action === 'reload-tasks')
        return 'read';
    if (action === 'pause-progress') {
        if (view.session && !view.busy && !view.closed) view.paused = !view.paused;
        return null;
    }
    if (action === 'task-identity') {
        view.sessionInput = textInput(view.session);
        view.promptInput = textInput(view.prompt ?? '');
        view.input = 'session';
        return null;
    }
    if (action === 'task-search') {
        view.searchInput = textInput(view.query);
        view.input = 'search';
        return null;
    }
    if (action === 'task-evidence') {
        view.evidence = !view.evidence;
        return null;
    }
    if (action === 'task-filter') {
        const statuses = ['', ...new Set(view.report?.agents.map(agent => agent.status ?? 'unknown') ?? [])].sort();
        view.status = statuses[(statuses.indexOf(view.status) + 1) % statuses.length]!;
        return null;
    }
    if (event.ctrl) return null;
    let index = Math.max(0, view.rows.findIndex(row => row.key === view.selected));
    if (key === 'up')
        index--;
    if (key === 'down')
        index++;
    if (key === 'pageup' || key.toLowerCase() === 'k')
        index -= view.capacity;
    if (key === 'pagedown' || key.toLowerCase() === 'j')
        index += view.capacity;
    if (key === 'home')
        index = 0;
    if (key === 'end')
        index = view.rows.length - 1;
    const agent = view.rows[index]?.agent;
    if (agent && ['left', 'right', 'enter'].includes(key)) {
        if (key === 'left' || key === 'enter' && !view.collapsed.includes(agent))
            view.collapsed = [...new Set([...view.collapsed, agent])];
        else
            view.collapsed = view.collapsed.filter(id => id !== agent);
    }
    view.selected = view.rows[Math.max(0, Math.min(index, view.rows.length - 1))]?.key ?? '';
    return null;
}
