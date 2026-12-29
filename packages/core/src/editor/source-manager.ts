import type {
    BindingReview, Operation, ResultFor, SourceContext, SourceDefinition, SourceInspection, SourceJob, SourceReview, SourcesResult,
} from '../contracts/ui.js';
import { renderMessage, t, text, type Language, type LocalizedText } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import { BackendError } from './backend.js';
import type { Editor } from './draft.js';
import { hintLine, wrapEditorLine, type EditorLine } from './hints.js';
import { clone } from './history.js';
import { confirmationFacts, itemDetailWindow } from './item-detail.js';
import { compactInstanceName } from './instances.js';
import { compatibleSourceType, observationContext, sameContext, sourceScopeMismatches } from './source-compatibility.js';
import {
    applicableJob, clearSourceReadError, firstSourceAction, readSourceInspection, SOURCE_CHECKS_PAGE_SIZE, sourceExpiryTarget, sourceFreshnessExpired,
    sourceObservationJob, sourceObservationPending, sourceObservationTarget,
} from './source-observation.js';
import { requiredSourceFields, reviewSourceForm, sourceFormFields, sourceFormPayload, sourceFormReviewLines,
    type SourceFormField, type SourceFormReview } from './source-form.js';
import {
    bindingCandidateLabel, bindingCleanupFacts, bindingTransition, componentLabel, reviewedBinding, sourceOrdinal,
    type SourceTarget as Target,
} from './source-identity.js';
import { sourceJobLine, sourceObservationLines, sourceReviewLines } from './source-summary.js';
import { inputKey, prefixedInputView, type TextKey } from './text-input.js';

type Action = 'edit' | 'review' | 'disable' | 'remove' | 'bind' | 'unbind' | 'refresh' | 'cancel' | 'diagnose' | 'auto-review' | 'auto-off' | 'checks' | 'raw';
type Page = 'list' | 'actions' | 'kind' | 'form' | 'form-conflict' | 'review' | 'remove' | 'bind' | 'unbind' | 'diagnose' | 'auto-review' | 'checks' | 'raw' | 'cancel' | 'bindings' | 'binding-cleanup';
type Effect = 'load' | 'reload-library' | 'inspect-current' | 'observe-job' | 'save' | 'read-form-conflict' | 'enable' | 'close' | 'auto-on' |
    'bindings' | 'binding-cleanup' | Exclude<Action, 'edit' | 'unbind'>;

export interface SourceManager {
    library: SourcesResult | null;
    context: SourceContext | null;
    owner: string;
    closed: boolean;
    page: Page;
    listCursor: number;
    refreshList: boolean;
    removedSource?: string;
    observation: { id: string; revision: string; context: SourceContext; job?: SourceJob; unavailable?: boolean } | null;
    paused?: boolean;
    inspectedAt?: number;
    inspection: SourceInspection | null;
    bindingReview: BindingReview | null;
    bindingLibrary: SourcesResult | null;
    bindingSelection: string | null;
    bindingDetails: boolean;
    bindingChanged: (Target & { action: 'bound' | 'unbound'; reused?: boolean }) | null;
    cancelJob: SourceJob | null;
    offset: number;
    automaticInterval: number;
    cursor: number;
    scroll: number;
    selected: string | null;
    action: Action | null;
    kind: SourceDefinition['kind'];
    editing: boolean;
    fields: SourceFormField[];
    formConflict: { reviewed: SourceFormReview | null; discard: boolean | null } | null;
    review: SourceReview | null;
    details: string[];
    jobs: SourceJob[];
    message: LocalizedText | null;
    effect: Effect | null;
    target: Target | null;
}

export interface SourceBackend {
    request<O extends Operation>(operation: O, payload?: unknown): ResultFor<O> | Promise<ResultFor<O>>;
}

const kinds = ['json', 'github', 'command'] as const;
const readingPages = new Set<Page>(['review', 'diagnose', 'auto-review', 'checks', 'raw', 'cancel', 'remove', 'binding-cleanup', 'form-conflict']);
const scrollKeys = ['up', 'down', 'pageup', 'pagedown', 'home', 'end'];

export function openSources(editor: Editor): void {
    editor.sources = {
        library: null, context: null, owner: 'editor-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
        closed: false, page: 'list', listCursor: 0, refreshList: false, observation: null, inspection: null, bindingReview: null,
        bindingLibrary: null, bindingSelection: null, bindingDetails: false, bindingChanged: null, cancelJob: null,
        offset: 0, automaticInterval: 300, cursor: 0, scroll: 0,
        selected: null, action: null, kind: 'json', editing: false, fields: [], formConflict: null, review: null, details: [], jobs: [], message: null,
        effect: 'load', target: null,
    };
}

function source(editor: Editor): SourceDefinition | undefined {
    return editor.sources?.library?.sources.find(s => s.id === editor.sources?.selected);
}

export function sourceFormModified(editor: Editor): boolean {
    const m = editor.sources;
    if (!m || (m.page !== 'form' && m.page !== 'form-conflict')) return false;
    const baseline = sourceFormFields(m.kind, m.context, m.editing ? source(editor) : undefined);
    return m.fields.some((field, index) => field.key !== baseline[index]?.key || field.input.value !== baseline[index]?.input.value);
}

export function receiveSources(view: SourceManager, next: SourcesResult): void {
    const old = view.library?.sources ?? [];
    const selected = old[view.cursor];
    const index = selected ? next.sources.findIndex(source => source.id === selected.id)
        : view.library ? next.sources.length + view.cursor - old.length : 0;
    view.library = next;
    if (selected && index < 0) view.removedSource = selected.name;
    view.cursor = view.removedSource ? next.sources.length : index;
}

function returnToList(editor: Editor): void {
    const m = editor.sources!;
    const current = m.library?.sources.findIndex(entry => entry.id === m.selected) ?? -1;
    m.page = 'list';
    m.paused = false;
    m.cursor = current < 0 ? Math.min(m.listCursor, (m.library?.sources.length ?? 0) + 1) : current;
    m.scroll = 0;
    if (m.library) {
        if (editor.shortcuts.surface === 'terminal') m.refreshList = true;
        else m.effect = 'reload-library';
    }
}

function showActions(m: SourceManager, action: Action | null = m.action): void {
    m.page = 'actions';
    m.paused = false;
    m.action = action;
    m.cursor = 0;
    m.scroll = 0;
    m.offset = 0;
    m.details = [];
}

type Group = 'refresh_group' | 'binding_group' | 'manage_group';
export function sourceActions(editor: Editor): { group: Group; id: Action; label: string }[] {
    const selected = source(editor);
    if (!selected) return [];
    const view = editor.sources!;
    const job = sourceObservationJob(editor);
    const pending = job && sourceObservationPending(job);
    const writable = !view.observation?.unavailable;
    const rows: { group: Group; id: Action; label: string }[] = [];
    const add = (group: Group, id: Action, label = id as string) => rows.push({ group, id, label: 'sources.' + label });
    const first = firstSourceAction(selected, !!pending, writable);
    if (first !== 'diagnose') add('refresh_group', first);
    add('refresh_group', 'diagnose', pending ? 'status' : 'diagnose');
    if (writable && selected.enabled && job?.state === 'running') add('refresh_group', 'cancel');
    if (selected.kind === 'github') add('refresh_group', 'checks');
    add('refresh_group', 'raw');
    if (!writable) return rows;
    if (editor.saveState === 'idle' && !editor.packageLocked) {
        add('binding_group', 'bind');
        add('binding_group', 'unbind');
    }
    if (selected.enabled && selected.kind !== 'json') {
        add('manage_group', 'auto-review');
        if (view.library?.automatic.some(policy => policy.source_id === selected.id && policy.enabled))
            add('manage_group', 'auto-off');
    }
    add('manage_group', 'edit', selected.enabled ? 'edit' : 'edit_disabled');
    if (selected.enabled) add('manage_group', 'disable');
    add('manage_group', 'remove');
    return rows;
}

function selectedAction(editor: Editor) {
    const rows = sourceActions(editor);
    const action = editor.sources!.action;
    return action === null ? rows[0] : rows.find(row => row.id === action);
}

/** Bind the implicit first row before published data can change the action list. */
function retainSourceAction(editor: Editor): void {
    const view = editor.sources;
    if (view?.page === 'actions' && view.action === null) view.action = selectedAction(editor)?.id ?? null;
}

export function sourceCanPause(editor: Editor): boolean {
    const target = sourceObservationTarget(editor);
    return !!target && (target.paused || target.interval !== null || !!sourceExpiryTarget(editor));
}

function bindingChoices(editor: Editor) {
    const m = editor.sources!;
    const selected = source(editor);
    const targets: Target[] = [];
    const mismatches = selected ? sourceScopeMismatches(selected, m.context) : [];
    const bindings = new Set(m.library?.bindings.filter(binding => binding.source_id === selected?.id).map(binding => binding.id));
    let hasType = false;
    for (const scope of ['main', 'subagent'] as const) {
        for (const node of (scope === 'main' ? editor.draft.display : editor.draft.display.subagents).instances) {
            const bound = node.source?.binding != null && bindings.has(node.source.binding);
            const compatible = !!selected && compatibleSourceType(node, selected);
            hasType ||= compatible;
            if (m.page === 'unbind' ? bound : compatible && !mismatches.length && !bound) targets.push({ scope, id: node.id });
        }
    }
    const empty = m.page === 'unbind' ? 'no_unbind' : !hasType ? 'no_components' : mismatches.length ? 'binding_scope' : 'already_bound';
    return { targets, empty, mismatches };
}

function form(editor: Editor, kind: SourceDefinition['kind'], editing = false): void {
    const m = editor.sources!;
    const current = editing ? source(editor) : undefined;
    m.kind = kind;
    m.editing = editing;
    m.page = 'form';
    m.paused = false;
    m.cursor = editing ? 1 : 0;
    m.scroll = 0;
    m.message = null;
    m.fields = sourceFormFields(kind, m.context, current);
}

export function sourcesControls(editor: Editor): {
    enter: string | null;
    back: 'back' | 'close';
    movement: 'select' | 'scroll' | 'fields' | null;
    page: boolean;
    adjust: boolean;
    details: boolean;
    reload: 'registry' | 'observation' | 'form' | null;
    backLabel: string | null;
    saveDisplay: string | null;
} {
    const m = editor.sources!;
    const result: ReturnType<typeof sourcesControls> = { enter: null, back: m.page === 'list' ? 'close' : 'back', movement: null,
        page: false, adjust: false, details: false, reload: null, saveDisplay: null, backLabel: null };
    const actions: Record<string, string> = { review: 'enable', remove: 'remove', 'auto-review': 'apply_auto',
        'binding-cleanup': 'delete_binding', cancel: 'cancel', bind: 'bind', unbind: 'unbind' };
    if (readingPages.has(m.page)) result.movement = 'scroll';
    if (m.page === 'list') {
        result.reload = 'registry';
        if (m.library) { result.enter = m.removedSource ? null : 'sources.open'; result.movement = 'select'; }
    } else if (m.page === 'kind') {
        result.enter = 'sources.open'; result.movement = 'select';
    } else if (m.page === 'actions') {
        result.enter = selectedAction(editor) ? 'sources.open' : null;
        result.movement = sourceActions(editor).length ? 'select' : null;
        if (m.bindingChanged && editor.saveState === 'idle' && !editor.packageLocked && editor.modified)
            result.saveDisplay = editor.shortcuts.hint('list', 'save');
        if (source(editor) && result.saveDisplay !== editor.shortcuts.hint('sources', 'reload-sources')) result.reload = 'observation';
    } else if (m.page === 'form') {
        result.enter = m.cursor < m.fields.length - 1 ? 'sources.next_field' : 'sources.save';
        result.movement = 'fields';
    } else if (m.page === 'form-conflict') {
        const conflict = m.formConflict!;
        if (conflict.discard !== null) {
            result.enter = conflict.discard ? 'sources.form_discard' : 'sources.form_keep';
            result.movement = 'select';
        }
        else {
            result.reload = 'form';
            result.backLabel = 'sources.form_leave';
            if (conflict.reviewed?.fields) result.enter = 'sources.form_continue';
        }
    } else if (m.page === 'bind' || m.page === 'unbind') {
        const choices = bindingChoices(editor);
        if (m.bindingDetails) result.movement = 'scroll';
        else if (choices.targets.length && editor.saveState === 'idle') {
            result.enter = 'sources.' + actions[m.page]; result.movement = 'select';
            result.details = true;
        } else if (choices.empty === 'binding_scope') result.movement = 'scroll';
    } else if (m.page === 'bindings') {
        if (m.bindingReview?.rows.length) result.movement = 'select';
        if (m.bindingReview?.rows[m.cursor]?.removable) result.enter = 'sources.review_binding';
        result.page = (m.bindingReview?.total ?? 0) > 16;
    } else {
        if (actions[m.page] && (m.page !== 'binding-cleanup' || reviewedBinding(m)))
            result.enter = 'sources.' + actions[m.page];
        if (m.page === 'binding-cleanup' && !reviewedBinding(m)) result.reload = 'registry';
        result.adjust = m.page === 'auto-review';
        if (['diagnose', 'raw', 'checks'].includes(m.page)) result.reload = 'observation';
        if (m.page === 'checks') result.page = (m.inspection?.total ?? 0) > SOURCE_CHECKS_PAGE_SIZE;
    }
    return result;
}

function move(cursor: number, key: string, count: number, page: number): number {
    const step = key === 'up' ? -1 : key === 'down' ? 1 : key === 'pageup' ? -page : page;
    return Math.max(0, Math.min(count - 1, key === 'home' ? 0 : key === 'end' ? count - 1 : cursor + step));
}

function clearNotice(m: SourceManager): void {
    m.message = null;
    m.bindingChanged = null;
}

function goBack(editor: Editor): void {
    const m = editor.sources!;
    clearNotice(m);
    m.effect = null;
    m.scroll = 0;
    m.paused = false;
    if (m.page === 'list') m.effect = 'close';
    else if (['actions', 'kind', 'bindings'].includes(m.page)) returnToList(editor);
    else if (m.page === 'form' && !m.editing) {
        m.page = 'kind';
        m.cursor = kinds.indexOf(m.kind);
    } else if (m.page === 'binding-cleanup') m.page = 'bindings';
    else showActions(m);
}

function finishFormConflict(editor: Editor): void {
    const m = editor.sources!, conflict = m.formConflict!, reviewed = conflict.reviewed;
    if (reviewed) {
        m.library = reviewed.library;
        m.observation = null;
        m.inspection = null;
    }
    m.formConflict = null;
    m.message = null;
    m.scroll = 0;
    if (conflict.discard) {
        m.fields = [];
        if (!m.editing) { m.page = 'kind'; m.cursor = kinds.indexOf(m.kind); }
        else if (source(editor)) showActions(m);
        else returnToList(editor);
    } else {
        m.fields = reviewed!.fields!;
        m.page = 'form';
        m.message = text('sources.form_recovered');
        if (reviewed!.duplicate) {
            m.cursor = 0;
            m.message = text('sources.error.duplicate_id');
        }
    }
}

function applyBinding(editor: Editor, target: Target, change: 'bound' | 'unbound',
    sourceReference: NonNullable<ReturnType<Editor['instance']>>['source'], reused?: boolean): void {
    const m = editor.sources!;
    const draft = clone(editor.draft);
    const node = (target.scope === 'main' ? draft.display : draft.display.subagents).instances.find(node => node.id === target.id);
    if (!node) { m.message = text('sources.error.binding'); return; }
    node.source = sourceReference;
    if (!editor.commitDraft(draft)) {
        m.message = editor.compositionError;
        return;
    }
    m.bindingChanged = { ...target, action: change, ...(reused && { reused }) };
    showActions(m);
}

export function sourcesKey(editor: Editor, event: TextKey, language: Language = 'en', width = 80, height = 18): 'sources' | 'save' | null {
    const m = editor.sources;
    if (!m) return null;
    const key = event.key === 'return' ? 'enter' : event.key;
    const commandKey = !event.text && !event.paste && !event.meta;
    const plain = commandKey && !event.ctrl;
    if (commandKey && (key === 'escape' || event.ctrl && key.toLowerCase() === 'g')) {
        if (m.formConflict) {
            m.formConflict.discard = m.formConflict.discard === null ? false : null;
            m.scroll = 0;
        }
        else if (m.bindingDetails) { m.bindingDetails = false; m.scroll = 0; }
        else goBack(editor);
        return m.effect ? 'sources' : null;
    }
    if (m.page === 'form') {
        if (plain && ['tab', 'up', 'down'].includes(key)) {
            m.cursor = move(m.cursor, key === 'tab' ? 'down' : key, m.fields.length, 1);
            m.message = null;
        } else if ((plain && key === 'enter') || editor.shortcuts.action('source-form', event) === 'save-source') {
            if (plain && key === 'enter' && m.cursor < m.fields.length - 1) { m.cursor++; m.message = null; }
            else m.effect = 'save';
        } else {
            const field = m.fields[m.cursor];
            if (field && (!m.editing || field.key !== 'id')) {
                const changed = inputKey(field.input.value, field.input, event, 8192);
                field.input = changed.state;
                m.message = changed.error ? text('input.' + changed.error, { limit: 8192 }) : null;
            }
        }
        return m.effect ? 'sources' : null;
    }
    const controls = sourcesControls(editor);
    if (controls.saveDisplay && editor.shortcuts.action('list', event) === 'save') return 'save';
    if (editor.shortcuts.action('sources', event) === 'pause-progress' && sourceCanPause(editor)) {
        m.paused = !m.paused;
        return null;
    }
    if (controls.reload && editor.shortcuts.action('sources', event) === 'reload-sources') {
        m.effect = controls.reload === 'form' ? 'read-form-conflict'
            : m.page === 'binding-cleanup' ? 'bindings' : controls.reload === 'registry' ? m.library ? 'reload-library' : 'load' : 'observe-job';
        return 'sources';
    }
    if (!plain) return null;
    if (m.formConflict && m.formConflict.discard !== null && scrollKeys.includes(key)) {
        m.formConflict.discard = ['down', 'pagedown', 'end'].includes(key);
        return null;
    }
    if (key === 'tab' && controls.details) {
        m.bindingDetails = true;
        m.scroll = 0;
        return null;
    }
    if (m.page === 'actions' && (key === 'pageup' || key === 'pagedown')) {
        const header = sourceHeader(editor, language, width, height, key);
        if (header.noticeScroll !== null) { m.scroll = header.noticeScroll; return null; }
    }
    if (controls.page && (key === 'left' || key === 'right')) {
        const total = m.page === 'checks' ? m.inspection?.total : m.bindingReview?.total;
        const size = m.page === 'checks' ? SOURCE_CHECKS_PAGE_SIZE : 16;
        const lastPage = Math.max(0, Math.floor(((total ?? 1) - 1) / size)) * size;
        const offset = Math.max(0, Math.min(m.offset + (key === 'left' ? -size : size), lastPage));
        if (offset === m.offset) return null;
        m.offset = offset;
        m.cursor = 0;
        m.effect = m.page === 'checks' ? 'checks' : 'bindings';
        return 'sources';
    }
    if (controls.adjust && (key === 'left' || key === 'right')) {
        m.automaticInterval = Math.max(60, Math.min(86400, m.automaticInterval + (key === 'left' ? -60 : 60)));
        return null;
    }
    if (scrollKeys.includes(key)) {
        if (controls.movement === 'scroll') m.scroll = reportWindow(editor, language, width, height, key).start;
        else if (controls.movement === 'select') {
            const summaryRows = controls.details ? Math.min(2, Math.max(0, height - 2)) : 0;
            const capacity = Math.max(1, height - sourceHeader(editor, language, width, height).rows.length - summaryRows);
            if (m.page === 'actions') {
                const rows = sourceActions(editor);
                const active = rows.findIndex(row => row.id === selectedAction(editor)?.id);
                m.action = rows[move(active, key, rows.length, capacity)]?.id ?? null;
            } else {
                if (m.page === 'list') m.removedSource = undefined;
                const count = m.page === 'list' ? (m.library?.sources.length ?? 0) + 2 : m.page === 'kind' ? kinds.length
                    : m.page === 'bindings' ? m.bindingReview?.rows.length ?? 0 : bindingChoices(editor).targets.length;
                m.cursor = move(m.cursor, key, count, capacity);
            }
        }
        return null;
    }
    if (key !== 'enter' || !controls.enter) return null;
    if (m.page === 'form-conflict') {
        if (m.formConflict!.discard === false) m.formConflict!.discard = null;
        else finishFormConflict(editor);
        return m.effect ? 'sources' : null;
    }
    clearNotice(m);
    if (m.page === 'list') {
        m.listCursor = m.cursor;
        const selected = m.library?.sources[m.cursor];
        if (selected) {
            m.selected = selected.id;
            m.observation = null;
            m.inspection = null;
            showActions(m, null);
            m.effect = 'inspect-current';
        } else if (m.cursor === (m.library?.sources.length ?? 0) + 1) {
            m.selected = null;
            m.offset = 0;
            m.effect = 'bindings';
        } else {
            m.selected = null;
            m.page = 'kind';
            m.cursor = 0;
        }
    } else if (m.page === 'kind') form(editor, kinds[m.cursor]!);
    else if (m.page === 'actions') {
        const action = selectedAction(editor)!.id;
        m.action = action;
        m.offset = 0;
        m.scroll = 0;
        if (action === 'edit') form(editor, source(editor)!.kind, true);
        else if (action === 'cancel') {
            m.cancelJob = sourceObservationJob(editor);
            m.page = 'cancel';
            m.paused = false;
        } else if (action === 'bind' || action === 'unbind' || action === 'remove') {
            m.page = action;
            m.cursor = 0;
            m.paused = false;
        } else m.effect = action;
    } else if (m.page === 'bindings') {
        m.bindingSelection = m.bindingReview!.rows[m.cursor]!.id;
        m.page = 'binding-cleanup';
        m.scroll = 0;
    } else if (m.page === 'bind' || m.page === 'unbind') {
        if (!editor.canMutateDraft()) { m.message = editor.compositionError; return null; }
        const target = bindingChoices(editor).targets[m.cursor];
        if (target && m.page === 'bind') {
            m.target = target;
            m.effect = 'bind';
        } else if (target) {
            const node = editor.instance(target.scope, target.id);
            if (node?.source) applyBinding(editor, target, 'unbound', { ...node.source, binding: null });
        }
    } else if (m.page === 'review') m.effect = 'enable';
    else if (m.page === 'auto-review') m.effect = 'auto-on';
    else if (m.page === 'remove' || m.page === 'binding-cleanup' || m.page === 'cancel') m.effect = m.page;
    return m.effect ? 'sources' : null;
}

export async function closeSources(editor: Editor, backend: SourceBackend): Promise<void> {
    const m = editor.sources;
    if (!m) return;
    m.closed = true;
    let failed: unknown;
    for (const job of m.jobs.filter(sourceObservationPending)) {
        try { await backend.request('source_release', { id: job.id, owner: m.owner }); }
        catch (error) { failed = error; }
    }
    if (failed) throw failed;
    if (editor.sources === m) editor.sources = null;
}

function receiveInspection(m: SourceManager, report: SourceInspection, context: SourceContext, job?: SourceJob): void {
    if (m.offset !== report.offset) m.scroll = 0;
    m.offset = report.offset;
    m.inspection = report;
    m.inspectedAt = Date.now();
    m.observation = { id: report.source.id, revision: report.source.revision, context, ...(job && { job }) };
    m.jobs = m.jobs.map(previous => report.jobs.find(updated => updated.id === previous.id) ?? previous);
    clearSourceReadError(m);
}

async function sourceRead(editor: Editor, backend: SourceBackend, effect: Effect): Promise<void> {
    const m = editor.sources!;
    const selected = source(editor);
    if (!selected) return;
    let page = m.page;
    const offset = m.offset;
    const active = () => editor.sources === m && !m.closed && m.page === page && m.offset === offset &&
        m.selected === selected.id && source(editor)?.revision === selected.revision;
    if (effect === 'observe-job') {
        const target = sourceObservationTarget(editor);
        if (target) {
            try { (await target.read(backend, true))(); }
            catch (error) { target.failed(error); }
            return;
        }
    }
    const point = m.observation;
    const tracked = point?.id === selected.id && point.revision === selected.revision &&
        (point.job !== undefined || effect === 'cancel') ? point.context : null;
    // An explicit refresh uses the reviewed source scope. Ordinary inspection
    // uses the editor context, and a selected job retains its own context.
    const requested = effect === 'refresh'
        ? { ...selected.scope, project: selected.scope.project ?? m.context?.project ?? null }
        : tracked ?? m.context;
    const project = requested?.project ?? null, session = requested?.session ?? null, agent = requested?.agent ?? null;
    const resolved = tracked && effect !== 'refresh' && effect !== 'cancel'
        ? tracked : await backend.request('source_context', { project, session, agent });
    if (!active()) return;
    // A host can fill in a missing session for its own project only.
    const differentProject = m.context?.project && resolved.project && resolved.project !== m.context.project;
    const context = differentProject && session === null ? { ...resolved, session: null, agent: null } : resolved;
    if (effect === 'refresh') {
        const job = await backend.request('source_refresh', { id: selected.id, context, owner: m.owner });
        if (!active()) { await backend.request('source_release', { id: job.id, owner: m.owner }); return; }
        if (!applicableJob(job, selected, context)) {
            await backend.request('source_release', { id: job.id, owner: m.owner });
            throw new BackendError('source_identity', text('sources.error.identity'));
        }
        if (!m.observation || !sameContext(observationContext(selected, m.observation.context), observationContext(selected, context)))
            m.inspection = null;
        m.observation = { id: selected.id, revision: selected.revision, context, job };
        m.jobs = [...m.jobs.filter(previous => previous.id !== job.id), job];
        m.page = 'diagnose';
        m.paused = false;
        m.scroll = 0;
        return;
    }
    let job = m.observation?.job ?? m.jobs.findLast(previous => applicableJob(previous, selected, context));
    if (job && !applicableJob(job, selected, context)) job = undefined;
    if (effect === 'cancel') {
        const reviewed = m.cancelJob;
        if (!reviewed) return;
        const current = await backend.request('source_status', { id: reviewed.id });
        if (!active()) return;
        if (current.id !== reviewed.id || current.identity !== reviewed.identity || current.owner !== reviewed.owner ||
            !applicableJob(current, selected, context)) throw new BackendError('source_identity', text('sources.error.identity'));
        job = current.state === 'running' ? await backend.request('source_cancel', { id: current.id }) : current;
        if (!active()) return;
        if (job.id !== current.id || job.identity !== current.identity || job.owner !== current.owner ||
            !applicableJob(job, selected, context)) throw new BackendError('source_identity', text('sources.error.identity'));
        m.cancelJob = null;
        m.observation = { id: selected.id, revision: selected.revision, context, job };
        m.jobs = m.jobs.map(previous => previous.id === job?.id ? job : previous);
        m.page = page = 'diagnose';
        m.paused = false;
        m.scroll = 0;
    }
    let report: SourceInspection | null;
    try {
        report = await readSourceInspection(backend, selected, context, offset, effect === 'checks' || page === 'checks', active);
    } catch (error) {
        if (!active()) return;
        retainSourceAction(editor);
        if (error instanceof BackendError && ['not_found', 'identity', 'source_identity'].includes(error.code))
            m.observation = { id: selected.id, revision: selected.revision, context, ...(job && { job }), unavailable: true };
        throw error;
    }
    if (!report || !active()) return;
    if (effect !== 'inspect-current') retainSourceAction(editor);
    const before = sourceObservationJob(editor)?.id;
    receiveInspection(m, report, context, job);
    if (before !== sourceObservationJob(editor)?.id) m.paused = false;
    if (effect === 'checks' || effect === 'diagnose' || effect === 'raw') {
        if (m.page !== effect) m.paused = false;
        m.page = effect;
        m.scroll = 0;
    }
    retainSourceAction(editor);
}

export async function performSourceAction(editor: Editor, backend: SourceBackend): Promise<void> {
    const m = editor.sources;
    const effect = m?.effect;
    if (!m || !effect) return;
    m.effect = null;
    if (effect !== 'observe-job') m.message = null;
    try {
        const removed = effect === 'remove' ? source(editor) : undefined;
        const generation = editor.mutationGeneration;
        if (effect === 'bind' && !editor.canMutateDraft()) { m.message = editor.compositionError; return; }
        if (effect === 'close') { await closeSources(editor, backend); return; }
        if (effect === 'read-form-conflict') {
            const conflict = m.formConflict!;
            conflict.reviewed = null;
            const latest = await backend.request('sources_read', {});
            if (m.closed || editor.sources !== m || m.formConflict !== conflict) return;
            conflict.reviewed = reviewSourceForm(m.kind, m.fields, m.context, m.editing ? source(editor) : undefined, latest);
            m.scroll = 0;
            return;
        }
        if (effect === 'load' || effect === 'reload-library') {
            const result = await backend.request('sources_read', {});
            if (m.closed || editor.sources !== m) return;
            receiveSources(m, result);
            m.refreshList = false;
            if (effect === 'load') {
                const target = editor.baseline.configuration;
                // A profile's matching root can be above the actual checkout.
                const project = editor.baseline.target_summary?.project?.path ??
                    (target?.target.kind === 'project' ? target.target.path : target?.project_root ?? null);
                m.context = await backend.request('source_context', {
                    project, session: null, agent: null,
                });
                if (!m.closed && editor.sources === m) await registerBindings(editor, backend);
            }
            return;
        }
        if (effect === 'bindings' || effect === 'binding-cleanup') {
            if (effect === 'bindings') {
                const offset = m.offset;
                const review = await backend.request('source_bindings_review', { offset });
                const library = await backend.request('sources_read', {});
                if (m.closed || editor.sources !== m || m.offset !== offset) return;
                m.bindingReview = review;
                m.bindingLibrary = library;
            } else {
                const reviewed = reviewedBinding(m);
                if (!reviewed) return;
                m.bindingReview = await backend.request('source_bindings_cleanup', { revision: m.bindingReview!.revision, ids: [reviewed.id] });
            }
            m.page = 'bindings';
            m.cursor = 0;
            m.scroll = 0;
            return;
        }
        if (effect === 'review' || effect === 'auto-review') {
            m.review = await backend.request('source_review', { id: m.selected });
            m.page = effect;
            m.automaticInterval = m.library?.automatic.find(policy => policy.source_id === m.selected)?.interval_seconds ??
                (m.review.source.kind === 'command' ? 300 : Math.max(60, Math.min(86400, m.review.source.ttl_seconds)));
            m.scroll = 0;
            return;
        }
        if (['inspect-current', 'observe-job', 'cancel', 'refresh', 'diagnose', 'checks', 'raw'].includes(effect)) {
            await sourceRead(editor, backend, effect);
            return;
        }
        const payload: Record<string, unknown> = { action: effect, id: m.selected, expected_revision: m.library!.revision };
        if (effect === 'save') Object.assign(payload, sourceFormPayload(m.kind, m.fields, m.editing));
        if (effect === 'bind') {
            payload.binding = m.target ? editor.instance(m.target.scope, m.target.id)?.source?.binding : null;
            payload.draft_owner = editor.sourceDraftOwner;
            await registerBindings(editor, backend);
            if (!editor.canMutateDraft(generation) || editor.sources !== m || m.closed) {
                m.message = editor.compositionError;
                return;
            }
        }
        if (effect === 'enable' || effect === 'auto-on') payload.review_revision = m.review?.review_revision;
        if (effect === 'auto-on') payload.interval_seconds = m.automaticInterval;
        const result = await backend.request('sources_apply', payload);
        if (m.closed || editor.sources !== m) return;
        const reused = effect === 'bind' && m.library?.bindings.some(link => link.id === result.binding?.binding);
        m.library = result;
        m.refreshList = false;
        if (effect === 'bind' && m.target && result.binding) {
            if (result.binding.binding) registeredBindings.get(editor)?.add(result.binding.binding);
            if (!editor.canMutateDraft(generation)) { m.message = editor.compositionError; return; }
            applyBinding(editor, m.target, 'bound', result.binding, reused);
            return;
        }
        m.observation = null;
        m.inspection = null;
        const notices = { save: 'saved', enable: 'enabled_saved', disable: 'disabled_saved', remove: 'removed_saved',
            'auto-on': 'automatic_saved', 'auto-off': 'automatic_disabled' } as const;
        const notice = notices[effect as keyof typeof notices] ?? 'saved';
        m.message = text('sources.' + notice);
        if (effect === 'remove') {
            m.selected = null;
            m.page = 'list';
            m.removedSource = removed?.name;
            m.cursor = removed ? result.sources.length : Math.min(m.listCursor, result.sources.length);
            m.scroll = 0;
        } else {
            m.selected = String(payload.id);
            showActions(m, null);
        }
    } catch (error) {
        const reason = error instanceof BackendError && error.localization ? error.localization : text('sources.failed');
        if (effect === 'save' && reason.key === 'sources.error.conflict') {
            m.page = 'form-conflict';
            m.formConflict = { reviewed: null, discard: null };
            m.scroll = 0;
            return;
        }
        if (effect === 'binding-cleanup' && reason.key === 'sources.error.conflict') m.bindingLibrary = null;
        const index = m.page === 'form' ? m.fields.findIndex(field => field.key === reason.params.sourceField) : -1;
        if (index >= 0) {
            m.cursor = index;
            m.message = text('sources.field_error', { field: text('sources.field.' + m.fields[index]!.key), reason });
        } else m.message = reason;
    }
}

type SourceRow = EditorLine & { selected: boolean; heading?: boolean };
const row = (value: string | EditorLine, selected = false, heading = false): SourceRow =>
    ({ ...(typeof value === 'string' ? { text: value } : value), selected, heading });

export function sourcesTitle(editor: Editor, language: Language): string {
    const m = editor.sources!;
    if (m.bindingDetails) return t('sources.binding_details', language);
    const pages: Partial<Record<Page, string>> = { kind: 'new_title', form: m.editing ? 'edit_title' : 'new_title', 'form-conflict': 'form_conflict_title',
        review: 'review_title', 'auto-review': 'auto-review', bind: 'bind', unbind: 'unbind', diagnose: 'diagnose', checks: 'checks',
        raw: 'raw', remove: 'remove', cancel: 'cancel', bindings: 'bindings', 'binding-cleanup': 'bindings' };
    return t('sources.' + (pages[m.page] ?? 'title'), language);
}

function sourceHeader(editor: Editor, language: Language, width: number, height: number, key?: string) {
    const m = editor.sources!;
    const tr = (key: string, params: Record<string, unknown> = {}) => t('sources.' + key, language, params);
    const rows: SourceRow[] = [];
    const notice: SourceRow[] = [];
    const room = Math.max(0, height - 1);
    const current = m.page === 'review' || m.page === 'auto-review' ? m.review?.source ?? source(editor) : source(editor);
    if (current && m.page !== 'list' && m.page !== 'bindings' && m.page !== 'binding-cleanup') {
        const ordinal = sourceOrdinal(current, m.library);
        rows.push(row(compactInstanceName(current.name, ordinal, width), false, true));
        if (m.page !== 'form-conflict') {
            const kind = tr(current.kind === 'command' ? 'kind_command' : current.kind);
            const enabled = tr(current.enabled ? 'enabled' : 'disabled');
            const label = kind + ' · ' + enabled;
            rows.push(row(clip(displayWidth(label) <= width ? label : enabled + ' · ' + kind, width)));
        }
        if (ordinal || m.page === 'form-conflict') {
            const identity = tr('field.id') + ': ' + current.id;
            if (m.page === 'actions') notice.push(...wrapEditorLine({ text: identity }, width).map(line => row(line)));
            else rows.push(row(clip(identity, width)));
        }
    } else if (m.page === 'form-conflict' && !m.editing && m.fields[0]?.input.value) {
        rows.push(row(clip(tr('field.id') + ': ' + m.fields[0].input.value, width)));
    }
    if (m.page === 'auto-review') {
        const policy = m.library?.automatic.find(policy => policy.source_id === current?.id);
        const saved = policy ? tr('policy_saved', { state: t(policy.enabled ? 'values.on' : 'values.off', language), interval: policy.interval_seconds })
            : tr('policy_unsaved');
        const pending = tr('policy_pending', { state: t('values.on', language), interval: m.automaticInterval });
        rows.push(...[saved, pending].flatMap(label => wrapEditorLine({ text: label }, width).map(line => row(line, false, true))));
    }
    if (m.message) notice.push(...wrapEditorLine({ text: renderMessage(m.message, language) }, width).map(line => row(line)));
    if (m.bindingChanged && editor.saveState === 'idle') {
        const { action, reused } = m.bindingChanged;
        const component = componentLabel(editor, m.bindingChanged, language);
        const staged = editor.profileDecision ? action + '_choose_target'
            : action === 'bound' && reused ? current?.enabled ? 'bound_reused' : 'bound_reused_disabled'
            : action === 'bound' && !current?.enabled ? 'bound_disabled' : action;
        const result = editor.modified ? hintLine('sources.' + staged, language, { save: editor.shortcuts.hint('list', 'save') }, { component })
            : { text: tr(action + '_saved', { component }) };
        notice.push(...wrapEditorLine(result, width).map(line => row(line)));
    }
    if (m.page === 'actions' && notice.length > room - rows.length && room >= 2) {
        // Keep the selected action in view. Even a long ID or result can be read to its last line.
        const fixed = rows.slice(0, room - 2);
        const page = itemDetailWindow(notice, m.scroll, room - fixed.length - 1, key);
        return { rows: [...fixed, ...page.rows, row('PgUp/PgDn ' + page.summary)], noticeScroll: page.start };
    }
    rows.push(...notice);
    if (m.page === 'list' && m.library?.sources.length === 0) rows.push(row(tr('empty')));
    if (m.page === 'actions' && editor.saveState !== 'idle')
        rows.push(...wrapEditorLine({ text: tr('binding_locked') }, width).map(line => row(line)));
    if (m.page === 'form' && !m.editing) {
        const help = m.kind === 'json' ? 'json_example' : m.kind === 'github' ? 'github_branch_help' : 'command_form_help';
        rows.push(...wrapEditorLine({ text: tr(help) }, width).map(line => row(line)));
    }
    if (m.page === 'form') rows.push(row(tr('required_fields')));
    return { rows: rows.slice(0, room), noticeScroll: null };
}

function reportRows(editor: Editor, language: Language, width: number): (string | EditorLine)[] {
    const m = editor.sources!;
    const tr = (key: string, params: Record<string, unknown> = {}) => t('sources.' + key, language, params);
    if (m.page === 'form-conflict') {
        const conflict = m.formConflict!;
        if (conflict.reviewed) return sourceFormReviewLines(conflict.reviewed, language);
        return [tr('form_conflict_waiting')];
    }
    if (m.page === 'review' || m.page === 'auto-review') {
        const lines = m.review ? sourceReviewLines(m.review.source, language) : [];
        return m.page === 'review' ? lines : [tr('automatic_scope'), tr('runtime_required'), ...lines];
    }
    if (m.page === 'bind' || m.page === 'unbind') {
        const choices = bindingChoices(editor);
        const selectedTarget = choices.targets[m.cursor];
        if (m.bindingDetails && selectedTarget) return [
            bindingCandidateLabel(editor, selectedTarget, language), ...bindingTransition(editor, selectedTarget, source(editor), language),
            tr(m.page === 'bind' && !source(editor)?.enabled ? 'binding_effect_disabled' : 'binding_effect'),
        ];
        if (choices.empty !== 'binding_scope') return [tr(choices.empty)];
        const selected = source(editor)!;
        return [tr(choices.empty), ...choices.mismatches.map(field => tr('requires_' + field, {
            required: selected.scope[field], current: m.context?.[field] ?? t('review.value.unset', language),
        }))];
    }
    if (m.page === 'cancel') return m.cancelJob ? [tr('cancel_scope'),
        tr('summary_job', { id: m.cancelJob.id, state: tr('reason.' + m.cancelJob.state), reason: sourceJobLine(m.cancelJob, language) }),
        tr('summary_scope', { project: m.cancelJob.context.project ?? tr('scope_all'), session: m.cancelJob.context.session ?? tr('scope_all'),
            agent: m.cancelJob.context.agent ?? tr('scope_all') })] : [];
    if (m.page === 'remove') return [tr('remove_scope'), source(editor)?.name ?? '', source(editor)?.id ?? ''];
    if (m.page === 'binding-cleanup') return [
        ...bindingCleanupFacts(m, language, width),
        ...(reviewedBinding(m) ? [hintLine('sources.binding_cleanup_confirm', language,
            { enter: 'Enter', back: editor.shortcuts.surface === 'native' ? 'Ctrl+G' : 'Esc/Ctrl+G' })] : []),
    ];
    if (m.page === 'checks') {
        const report = m.inspection;
        if (!report?.checks.length) return [tr('checks_empty')];
        const { repository, branch } = report.source.settings;
        const context = report.checks_context;
        const observed = tr('observed_at', { value: report.checks_observed_at ?? '—' });
        return [[repository, context?.branch ?? branch, context?.head].filter(Boolean).join(' · '),
            sourceFreshnessExpired(m) ? observed + ' · ' + tr('reason.stale') : observed,
            ...report.checks.flatMap(check => [
                `${check.name} · ${check.state} · ${tr('check.' + check.bucket)}`, ...(check.url ? [check.url] : []),
            ]),
            `${report.offset + 1}–${report.offset + report.checks.length}/${report.total}`];
    }
    if (m.details.length) return m.details;
    if (m.page === 'raw' && m.inspection) return JSON.stringify(m.inspection, null, 2).split('\n');
    const report = m.inspection;
    const shown = report && sourceFreshnessExpired(m) ? { ...report, view: { ...report.view, freshness: 'stale' as const } } : report;
    const lines = sourceObservationLines(shown, sourceObservationJob(editor), language, m.observation?.context);
    if (report && m.context?.project && report.source.scope.project !== null && report.source.scope.project !== m.context.project)
        lines.push(tr('outside_editor_project'));
    return lines;
}

function reportWindow(editor: Editor, language: Language, width: number, height: number, key?: string) {
    const header = sourceHeader(editor, language, width, height).rows;
    const m = editor.sources!;
    const report = reportRows(editor, language, width).map(line => typeof line === 'string' ? { text: line } : line);
    const current = source(editor);
    if (current && m.page !== 'review' && m.page !== 'auto-review') {
        for (const value of [current.name, t('sources.field.id', language) + ': ' + current.id]) {
            if (displayWidth(value) > width) report.push({ text: value });
        }
    }
    const rows = m.page === 'binding-cleanup' ? confirmationFacts(report.map(({ text }) => ({ text })), width)
        : report.flatMap(line => wrapEditorLine(line, width));
    const available = Math.max(1, height - header.length);
    const showRange = rows.length > available && available > 1;
    const page = itemDetailWindow(rows, editor.sources!.scroll, available - Number(showRange), key);
    return { start: page.start, rows: [...header, ...page.rows.map(line => row(line)), ...(showRange ? [row(page.summary)] : [])] };
}

export function sourcesView(editor: Editor, language: Language, width: number, height: number): SourceRow[] {
    const m = editor.sources!;
    const tr = (key: string, params: Record<string, unknown> = {}) => t('sources.' + key, language, params);
    if (m.formConflict && m.formConflict.discard !== null) {
        const { discard } = m.formConflict;
        const identity = sourceHeader(editor, language, width, height).rows.slice(0, Math.max(0, height - 3));
        return [...identity, row(clip(tr('form_discard_confirm'), width)),
            row(tr('form_keep'), !discard), row(tr('form_discard'), discard)].slice(0, height);
    }
    const choices = m.page === 'bind' || m.page === 'unbind' ? bindingChoices(editor) : null;
    if (readingPages.has(m.page) || m.bindingDetails || choices && !choices.targets.length) return reportWindow(editor, language, width, height).rows;
    const header = sourceHeader(editor, language, width, height).rows;
    const entries: SourceRow[] = [];
    if (m.page === 'list' && m.library) {
        const names = new Set<string>(), duplicates = new Set<string>();
        for (const entry of m.library.sources) {
            if (names.has(entry.name)) duplicates.add(entry.name);
            names.add(entry.name);
        }
        m.library.sources.forEach((entry, i) => {
            const selected = m.cursor === i;
            entries.push(row(`${entry.name} · ${tr(entry.kind)} · ${tr(entry.enabled ? 'enabled' : 'disabled')}`, selected));
            if (duplicates.has(entry.name))
                entries.push(...wrapEditorLine({ text: tr('field.id') + ': ' + entry.id }, width).map(line => row(line, selected)));
        });
        entries.push(row(m.removedSource ? m.removedSource + ' · ' + tr('action_unavailable') : '+ ' + tr('add'), m.cursor === m.library.sources.length),
            row(tr('bindings'), m.cursor === m.library.sources.length + 1));
    } else if (m.page === 'bindings') {
        if (m.bindingReview?.uncertain) entries.push(row(tr('bindings_uncertain')));
        if (!m.bindingReview?.rows.length) entries.push(row(tr('bindings_empty')));
        m.bindingReview?.rows.forEach((binding, i) => {
            const current = m.bindingLibrary?.sources.find(entry => entry.id === binding.source_id);
            const state = tr(binding.removable ? 'binding_unused' : 'binding_protected') + ' · ';
            const name = current ? compactInstanceName(current.name, sourceOrdinal(current, m.bindingLibrary), width - displayWidth(state))
                : tr('binding_unresolved', { id: binding.source_id });
            entries.push(row(state + name, m.cursor === i));
            const details = [binding.source_id, binding.id, ...(binding.duplicate ? [tr('binding_duplicate')] : []), ...binding.references].join(' · ');
            entries.push(row(clip(details, width), m.cursor === i));
        });
    } else if (m.page === 'actions') {
        let group: Group | undefined;
        const selected = selectedAction(editor)?.id;
        if (!selected && m.action) entries.push(row(tr(m.action) + ' · ' + tr('action_unavailable'), true));
        for (const action of sourceActions(editor)) {
            if (group !== action.group) entries.push(row(tr(action.group), false, true));
            group = action.group;
            entries.push(row(t(action.label, language), selected === action.id));
        }
    } else if (m.page === 'kind') kinds.forEach((kind, i) => entries.push(row(tr(kind), m.cursor === i)));
    else if (m.page === 'form') {
        m.fields.forEach((field, i) => {
            const label = (requiredSourceFields[m.kind].includes(field.key) && (!m.editing || field.key !== 'id') ? '* ' : '') + tr('field.' + field.key) + ': ';
            const selected = m.cursor === i;
            entries.push(row(selected && (!m.editing || field.key !== 'id')
                ? prefixedInputView(label, { ...field.input }, width) : clip(label + field.input.value, width), selected));
        });
    } else if (choices) {
        // Keep the selected instance and its before/after facts together even when the list scrolls.
        const selected = choices.targets[m.cursor];
        if (selected) {
            const transition = bindingTransition(editor, selected, source(editor), language, width).slice(0, Math.max(0, height - 2));
            const size = Math.max(0, height - transition.length - 1);
            header.splice(size);
            header.push(...transition.map(line => row(clip(line, width))));
        }
        const room = height - header.length;
        if (room > choices.targets.length) {
            const effect = m.page === 'bind' && !source(editor)?.enabled ? 'binding_effect_disabled' : 'binding_effect';
            entries.push(row(clip(tr(effect), width)));
        }
        entries.push(...choices.targets.map((target, i) => row(bindingCandidateLabel(editor, target, language, width), m.cursor === i)));
    }
    const capacity = Math.max(1, height - header.length);
    const selected = Math.max(0, entries.findLastIndex(entry => entry.selected));
    const start = Math.max(0, selected - capacity + 1);
    return [...header, ...entries.slice(start, start + capacity)];
}

export function draftBindings(editor: Editor): string[] {
    return [...new Set([editor.draft, editor.baseline.draft, ...editor.history.undo.map(entry => entry.draft), ...editor.history.redo.map(entry => entry.draft)]
        .flatMap(draft => [...draft.display.instances, ...draft.display.subagents.instances].flatMap(node => node.source?.binding ? [node.source.binding] : [])))];
}
const registeredBindings = new WeakMap<Editor, Set<string>>();
async function registerBindings(editor: Editor, backend: SourceBackend): Promise<void> {
    const bindings = draftBindings(editor);
    const previous = editor.shortcuts.surface === 'terminal' ? registeredBindings.get(editor) : undefined;
    if (previous && bindings.every(id => previous.has(id))) return;
    editor.sourceDraftRegistered = true;
    await backend.request('source_draft', { owner: editor.sourceDraftOwner, bindings, close: false });
    if (editor.shortcuts.surface === 'terminal' && editor.sourceDraftRegistered)
        registeredBindings.set(editor, new Set([...(previous ?? []), ...bindings]));
}
export async function closeSourceDraft(editor: Editor, backend: SourceBackend): Promise<void> {
    if (!editor.sourceDraftRegistered) return;
    await backend.request('source_draft', { owner: editor.sourceDraftOwner, bindings: [], close: true });
    editor.sourceDraftRegistered = false;
    registeredBindings.delete(editor);
}
