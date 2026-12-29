import { createReview, navigateReview, reviewRows, sections, type ReviewState } from './import-review.js';
import { differences } from './import-differences.js';
import type { ConfigTarget, ConfigurationTargetSummary, DisplayDraft, Operation, ProfileProjectReview, ProfilesResult, ReadResult, ResultFor } from '../contracts/ui.js';
import { t, text, renderMessage, type Language, type LocalizedText } from '../i18n/messages.js';
import { clip, clusterWidth, displayWidth, graphemes } from '../unicode/index.js';
import type { Editor } from './draft.js';
import { inputKey, prefixedInputView, textInput, type TextInput, type TextKey } from './text-input.js';
import type { EditorLine } from './hints.js';
import { BackendError, fileActionFailure, isFileExistsError } from './backend.js';
import { confirmationFacts, itemDetailWindow, wrapItemDetailRows, type ItemDetailBlock } from './item-detail.js';
import { adoptProfile, changedProjectDecision, hasOverlappingHostChanges, matchesProfile, matchesProject, observeProject,
    observedProject, ownsEditor, projectTargetDecision, retainedProfileDraft, targetFacts, targetOptions, type ProfileTargetDecision } from './profile-target.js';
import { semantic } from './history.js';
import { closeSources } from './source-manager.js';
import { configurationTargetFacts } from './target-summary.js';

type Action = 'edit' | 'activate' | 'save' | 'save_bind' | 'rename' | 'delete' | 'bind' | 'unbind' | 'import' | 'reuse' | 'export';
type Switch = { target: ConfigTarget; display?: DisplayDraft; from?: string; project?: { root: string | null; profile_id: string | null };
    revision?: string; reviewedName?: string | null; sharedCount?: number; keepDisplay?: boolean; comparison?: ReviewState };
type Mutation = { kind: 'mutation'; payload: Record<string, unknown>; reviewedRoot?: string };
type ListSelection = { key: string; label: string; raw?: boolean };
type Effect = { kind: 'load' } | { kind: 'summary' } | { kind: 'switch'; next: Switch; save: boolean } | { kind: 'resolve'; choice: 'saved' | 'retry' | 'project' | 'continue' | 'recheck' } |
    { kind: 'destination'; choice: 'copy' | 'choose' } |
    Mutation | { kind: 'review-project'; path: string; action: 'bind' | 'unbind'; mutation: Mutation } |
    { kind: 'import'; path: string } | { kind: 'reuse'; path: string } |
    { kind: 'export'; path: string; name: string; display: DisplayDraft; overwrite: boolean };
export interface ProfileManager {
    library: ProfilesResult | null;
    page: 'list' | 'actions' | 'path' | 'form' | 'confirm' | 'dirty' | 'target' | 'summary';
    selected: string | null;
    projectRoot: string | null;
    cursor: number;
    listCursor: number;
    listSelection?: ListSelection;
    removedSelection?: string;
    refreshList: boolean;
    detailScroll: number;
    action: Action | null;
    fields: { key: 'name' | 'path'; input: TextInput }[];
    field: number;
    candidate: DisplayDraft | null;
    copyPreset?: string;
    confirmation: Effect | null;
    projectReview: ProfileProjectReview | null;
    next: Switch | null;
    effect: Effect | null;
    message: LocalizedText | null;
    uncertain: boolean;
    saveForTarget: boolean;
    pendingSave?: 'display' | 'host' | 'both';
    pathDetails?: { root: string; name: string | LocalizedText; back: 'list' | 'actions'; requested?: string };
    showSummary?: boolean;
    summary?: { current: ConfigurationTargetSummary | null; message: LocalizedText | null };
}
export interface ProfileBackend { request<O extends Operation>(operation: O, payload?: unknown): ResultFor<O> | Promise<ResultFor<O>> }
export function openProfiles(editor: Editor): void {
    editor.profiles = { library: null, page: editor.profileDecision ? 'target' : 'list', selected: null, projectRoot: null, cursor: 0, listCursor: 0, refreshList: false, detailScroll: 0, action: null, fields: [], field: 0, candidate: null,
        confirmation: null, projectReview: null, next: null, effect: { kind: 'load' }, message: null, uncertain: false, saveForTarget: false,
        showSummary: editor.baseline.target_summary !== undefined };
}
/** All Save entry points return a retained draft to the same target decision. */
export async function chooseProfileSaveTarget(editor: Editor, backend: ProfileBackend): Promise<void> {
    if (editor.sources) await closeSources(editor, backend);
    openProfiles(editor);
    await performProfileAction(editor, backend);
}
/** Open Save as without replacing the caller's unsaved draft. */
export function saveProfileCopy(editor: Editor, display: DisplayDraft, preset: string): void {
    openProfiles(editor);
    editor.profiles!.candidate = JSON.parse(JSON.stringify(display)) as DisplayDraft;
    editor.profiles!.copyPreset = preset;
    editor.profiles!.action = 'save';
}
export function targetLabel(editor: Editor, language: Language): string {
    return renderMessage(targetDescription(editor), language);
}
export function targetDescription(editor: Editor): LocalizedText {
    if (editor.profileDecision) return text('profiles.detached_target', { name: editor.profileDecision.name });
    const c = editor.baseline.configuration;
    if (!c) return text('profiles.user');
    const name = c.profile_name ?? text('profiles.user');
    if (c.target.kind === 'project' && !c.profile_id)
        return text('profiles.target_project_default', { name, path: c.target.path });
    return text('profiles.target', { name,
        root: c.project_root ?? '—', count: c.shared_projects.length });
}
function entries(m: ProfileManager, page = m.page): { key: string; label: string; raw?: boolean; root?: string; bindingNumber?: number }[] {
    if (page === 'actions') return ['edit','activate','rename','delete','bind','export', ...(m.projectRoot ? ['path'] : [])]
        .map(key => ({ key, label: 'profiles.action.' + key }));
    return [{ key: 'user', label: 'profiles.user' },
        ...(m.showSummary ? [{ key: 'summary', label: 'configuration_target.title' }] : []),
        ...(m.library?.profiles ?? []).map(p => ({ key: 'profile:' + p.id, label: p.name, raw: true })),
        ...(m.library?.bindings ?? []).map((b, index) => ({ key: 'binding:' + b.root, root: b.root, bindingNumber: index + 1,
            label: m.library!.profiles.find(p => p.id === b.profile_id)?.name ?? b.profile_id, raw: true })),
        ...['save','save_bind','import','unbind','reuse'].map(key => ({ key: 'action:' + key, label: 'profiles.action.' + key }))];
}
function currentRow(e: Editor, m: ProfileManager): string | null {
    if (e.profileDecision) return null;
    const current = e.baseline.configuration;
    if (current?.target.kind === 'project' && current.project_root &&
        m.library?.bindings.some(binding => binding.root === current.project_root && binding.profile_id === current.profile_id))
        return 'binding:' + current.project_root;
    return current?.profile_id ? 'profile:' + current.profile_id : 'user';
}
function selectedPathDetails(e: Editor, m: ProfileManager): ProfileManager['pathDetails'] {
    if (m.page === 'list' && m.removedSelection) return undefined;
    const current = e.baseline.configuration;
    const row = m.page === 'list' ? entries(m)[m.cursor] : null;
    if (row?.key === 'user' && current?.target.kind === 'project' && currentRow(e, m) === 'user')
        return { root: current.target.path, name: text('profiles.user'), back: 'list' };
    const root = row?.root ?? (m.page === 'actions' ? m.projectRoot : null);
    if (!root) return undefined;
    const name = row?.label ?? m.library?.profiles.find(p => p.id === m.selected)?.name ?? m.selected ?? '';
    const requested = current?.target.kind === 'project' && current.project_root === root && current.target.path !== root
        ? current.target.path : undefined;
    return { root, name, back: m.page === 'actions' ? 'actions' : 'list', requested };
}

function selectListEntry(m: ProfileManager, selection?: ListSelection): void {
    const index = entries(m, 'list').findIndex(row => row.key === selection?.key);
    m.cursor = Math.max(0, index);
    if (index < 0 && selection?.raw) m.removedSelection = selection.label;
}

/** A list read can reorder profiles, bindings and commands while the user navigates. */
export function receiveProfileList(m: ProfileManager, result: ProfilesResult): void {
    const selected = entries(m)[m.cursor];
    m.library = result;
    selectListEntry(m, selected);
}

function reloadReturnedList(e: Editor, m: ProfileManager): void {
    if (!m.library || m.uncertain) return;
    if (e.shortcuts.surface === 'terminal') m.refreshList = true;
    else m.effect = { kind: 'load' };
}

function returnToList(e: Editor, restoreSelection = true): void {
    const m = e.profiles!;
    m.page = 'list';
    m.refreshList = false;
    m.removedSelection = undefined;
    if (restoreSelection) selectListEntry(m, m.listSelection ?? entries(m)[m.listCursor]);
    else m.cursor = Math.max(0, entries(m).findIndex(row => row.key === currentRow(e, m)));
    m.detailScroll = 0;
    m.candidate = null;
    m.copyPreset = undefined;
    m.confirmation = null;
    m.projectReview = null;
    m.next = null;
    m.message = null;
    m.saveForTarget = false;
    m.pendingSave = undefined;
}
function showTarget(m: ProfileManager, message: LocalizedText | null = null): void {
    m.page = 'target'; m.cursor = 0; m.detailScroll = 0; m.refreshList = false;
    m.next = null; m.confirmation = null; m.saveForTarget = false; m.message = message;
}
function startForm(e: Editor, action: Action): void {
    const m = e.profiles!, profile = m.library?.profiles.find(p => p.id === m.selected), project = e.baseline.configuration;
    const path = m.projectRoot ?? (project?.target.kind === 'project' ? project.target.path : project?.project_root ?? '');
    m.action = action; m.page = 'form'; m.field = 0; m.message = null; m.detailScroll = 0; m.projectReview = null;
    const keys = ['save','rename'].includes(action) ? ['name'] : action === 'save_bind' ? ['name','path'] : ['path'];
    m.fields = keys.map(key => ({ key: key as 'name' | 'path', input: textInput(key === 'name' ? action === 'rename' ? profile?.name ?? '' : '' : ['bind','unbind','save_bind'].includes(action) ? path : 'profile.json') }));
}
function switching(e: Editor, next: Switch): void {
    const m = e.profiles!;
    if (e.modified) {
        m.next = next; m.page = 'dirty'; m.cursor = e.profileDecision ? 1 : 2; m.detailScroll = 0; m.message = null;
    }
    else m.effect = { kind: 'switch', next, save: false };
}
function retainedComparison(e: Editor, current: ReadResult, keepDisplay: boolean): ReviewState {
    const draft = retainedProfileDraft(e, current, keepDisplay);
    const review = createReview({ draft, changes: differences(current.draft, draft) }, current.draft);
    review.expanded = sections(review);
    return review;
}
function confirm(m: ProfileManager, effect: Effect): void {
    m.confirmation = effect;
    m.page = 'confirm'; m.cursor = 1; m.detailScroll = 0; m.message = null;
}
function submitForm(e: Editor): void {
    const m = e.profiles!, values = Object.fromEntries(m.fields.map(f => [f.key, f.input.value]));
    const profile = m.library?.profiles.find(p => p.id === m.selected);
    const missing = m.fields.findIndex(f => !f.input.value.trim());
    if (missing !== -1) { m.field = missing; m.message = text('profiles.required'); m.detailScroll = 0; return; }
    if (m.action === 'import' || m.action === 'reuse') { m.effect = { kind: m.action, path: values.path! }; return; }
    if (m.action === 'export' && profile) {
        confirm(m, { kind: 'export', path: values.path!, name: profile.name, display: profile.display, overwrite: false });
        return;
    }
    const payload: Record<string, unknown> = { action: m.action === 'save_bind' ? 'save' : m.action, expected_revision: m.library!.revision, overwrite: false };
    if (m.action === 'save' || m.action === 'save_bind') Object.assign(payload, { name: values.name, display: m.candidate ?? e.draft.display, ...(m.action === 'save_bind' ? { bind_path: values.path } : {}) });
    if (m.action === 'rename') Object.assign(payload, { id: m.selected, name: values.name });
    if (m.action === 'bind') Object.assign(payload, { id: m.selected, path: values.path });
    if (m.action === 'unbind') payload.path = values.path;
    const mutation: Mutation = { kind: 'mutation', payload };
    if (m.action === 'bind' || m.action === 'save_bind' || m.action === 'unbind')
        m.effect = { kind: 'review-project', path: values.path!, action: m.action === 'unbind' ? 'unbind' : 'bind', mutation };
    else confirm(m, mutation);
}

export function profilesTitle(e: Editor, language: Language): string {
    const m = e.profiles!;
    if (m.page === 'target') return t('profiles.resolve_title', language);
    if (m.page === 'dirty') return t('profiles.switch_title', language);
    if (m.page === 'path') return t('profiles.action.path', language);
    if (m.page === 'summary') return t('configuration_target.title', language);
    if (m.copyPreset && (m.page === 'form' || m.page === 'confirm'))
        return t(m.page === 'form' ? 'quick.copy' : 'quick.copy_review', language);
    if (m.page === 'form' && m.action) return t('profiles.action.' + m.action, language);
    if (m.page === 'confirm') return t('profiles.confirm_title.' + (m.action ?? 'export'), language);
    return t('profiles.title', language);
}

export function profileControls(e: Editor): {
    input: boolean; enter: 'next' | 'review' | 'read' | 'select' | 'confirm' | 'actions' | 'open-default' | 'return' | null;
    select: boolean; scroll: boolean; refresh: string | null; back: boolean; nextField: boolean; path?: boolean;
} {
    const m = e.profiles!;
    if (m.uncertain) return { input: false, enter: null, select: false, scroll: m.page === 'confirm' || m.page === 'dirty',
        refresh: 'R', back: false, nextField: false };
    if (m.page === 'path' || m.page === 'summary') return { input: false, enter: null, select: false, scroll: true,
        refresh: m.page === 'summary' ? e.shortcuts.hint('profiles', 'reload-profiles') : null, back: true, nextField: false };
    if (m.page === 'form') return { input: true,
        enter: m.field + 1 < m.fields.length ? 'next' : m.action === 'import' || m.action === 'reuse' ? 'read' : 'review',
        select: false, scroll: !!m.message, refresh: null, back: true, nextField: m.fields.length > 1 };
    const decision = m.page === 'confirm' || m.page === 'dirty' || m.page === 'target';
    if (m.page === 'target' && !m.library)
        return { input: false, enter: 'select', select: false, scroll: true, refresh: 'R', back: true, nextField: false };
    const row = m.page === 'list' ? entries(m)[m.cursor] : undefined;
    return { input: false, enter: !m.library || m.page === 'list' && m.removedSelection ? null : decision ? 'confirm' :
        row?.key === 'user' ? currentRow(e, m) === 'user' ? 'return' : 'open-default' : row?.raw ? 'actions' : 'select', select: !!m.library,
        scroll: decision, refresh: decision ? null : e.shortcuts.hint('profiles', 'reload-profiles'), back: true, nextField: false,
        path: !!selectedPathDetails(e, m) };
}

/** One reducer supplies both editors; text never dispatches shortcuts. */
export function profilesKey(e: Editor, event: TextKey, language: Language = 'en', width = 80, height = 18): 'profiles' | null {
    const m = e.profiles;
    if (!m) return null;
    const key = event.key === 'return' ? 'enter' : event.key, plain = !event.ctrl && !event.meta && !event.text && !event.paste;
    const cancel = !event.text && !event.paste && !event.meta && (key === 'escape' || event.ctrl && key.toLowerCase() === 'g');
    if (event.overflow) { m.message = text('input.overflow'); return null; }
    if (cancel) {
        if (m.uncertain) { m.message = text('profiles.uncertain'); return null; }
        if (m.page === 'summary') { m.page = 'list'; m.summary = undefined; m.detailScroll = 0; return null; }
        if (m.page === 'path') { m.page = m.pathDetails?.back ?? 'actions'; m.pathDetails = undefined; m.detailScroll = 0; }
        else if (m.page === 'list' || m.page === 'target') e.profiles = null;
        else if (e.profileDecision && (m.saveForTarget || m.page === 'dirty')) showTarget(m);
        else returnToList(e);
        if (e.profiles && m.page === 'list') reloadReturnedList(e, m);
        return e.profiles && m.effect ? 'profiles' : null;
    }
    if (m.page === 'path') {
        if (plain) m.detailScroll = profilePathView(m, language, width, height, key).start;
        return null;
    }
    if (m.page === 'summary') {
        if (e.shortcuts.action('profiles', event) === 'reload-profiles') {
            m.effect = { kind: 'summary' }; return 'profiles';
        }
        if (plain) m.detailScroll = targetSummaryView(m, language, width, height, key).start;
        return null;
    }
    if (m.page === 'form') {
        if (plain && key === 'enter') {
            if (m.field + 1 < m.fields.length) m.field++;
            else submitForm(e);
        } else if (plain && key === 'tab') m.field = (m.field + 1) % m.fields.length;
        else if (plain && (key === 'pageup' || key === 'pagedown')) {
            m.detailScroll = profileFormView(m, language, width, height, key).start;
        }
        else {
            const field = m.fields[m.field]!, edited = inputKey(field.input.value, field.input, event, field.key === 'name' ? 128 : 4096);
            if (edited.state.value !== field.input.value || edited.error) {
                m.message = edited.error ? text('input.' + edited.error, { limit: field.key === 'name' ? 128 : 4096 }) : null;
                m.detailScroll = 0;
            }
            field.input = edited.state;
        }
        return m.effect ? 'profiles' : null;
    }
    const decision = m.page === 'dirty' || m.page === 'confirm' || m.page === 'target';
    if (m.uncertain || m.page === 'target' && !m.library ? plain && key.toLowerCase() === 'r' : !decision && e.shortcuts.action('profiles', event) === 'reload-profiles') {
        m.effect = { kind: 'load' }; return 'profiles';
    }
    if (!plain) return null;
    if (key === 'tab' && !m.uncertain) {
        const path = selectedPathDetails(e, m);
        if (path) { m.pathDetails = path; m.page = 'path'; m.detailScroll = 0; return null; }
    }
    if (decision && ['pageup', 'pagedown', 'home', 'end'].includes(key)) {
        m.detailScroll = profileDecisionView(e, language, width, height, key).start;
        return null;
    }
    if (m.uncertain) { m.message = text('profiles.uncertain'); return null; }
    if (m.page === 'target' && e.profileDecision) {
        if (!m.library) { if (key === 'enter') e.profiles = null; return null; }
        const decision = e.profileDecision, options = targetOptions(decision);
        if (key === 'up') m.cursor = Math.max(0, m.cursor - 1);
        if (key === 'down') m.cursor = Math.min(options.length - 1, m.cursor + 1);
        if (key === 'enter') {
            const action = options[m.cursor]?.action;
            if (action === 'keep') e.profiles = null;
            else if (action === 'copy' || action === 'choose') m.effect = { kind: 'destination', choice: action };
            else if (action === 'saved' || action === 'retry' || action === 'continue' || action === 'recheck') m.effect = { kind: 'resolve', choice: action };
            else if (action === 'project' && decision.kind === 'saved' && decision.root && decision.observed)
                m.effect = { kind: 'resolve', choice: 'project' };
            else if (action === 'project' && decision.kind === 'project-changed') {
                const current = observedProject(decision);
                if (current) {
                    const c = current.configuration;
                    switching(e, { target: c.target, project: { root: c.project_root, profile_id: c.profile_id },
                        revision: current.revision, reviewedName: c.profile_name, sharedCount: c.shared_projects.length,
                        ...(hasOverlappingHostChanges(e, current) && { comparison: retainedComparison(e, current, false) }) });
                }
            }
        }
        return m.effect ? 'profiles' : null;
    }
    if (m.page === 'dirty') {
        const choices = e.profileDecision ? ['discard','cancel'] : ['save','discard','cancel'];
        if (key === 'up') m.cursor = Math.max(0, m.cursor - 1);
        if (key === 'down') m.cursor = Math.min(choices.length - 1, m.cursor + 1);
        if (key === 'enter') {
            if (choices[m.cursor] === 'cancel') {
                if (e.profileDecision) showTarget(m);
                else { returnToList(e, false); reloadReturnedList(e, m); }
            }
            else m.effect = { kind: 'switch', next: m.next!, save: choices[m.cursor] === 'save' };
        }
        return m.effect ? 'profiles' : null;
    }
    if (m.page === 'confirm') {
        if (key === 'up' || key === 'down') m.cursor = 1 - m.cursor;
        if (key === 'enter') {
            if (m.cursor === 1) {
                if (m.saveForTarget) showTarget(m);
                else { returnToList(e, false); reloadReturnedList(e, m); }
            }
            else { m.effect = m.confirmation; return 'profiles'; }
        }
        return m.effect ? 'profiles' : null;
    }
    if (!m.library) return null;
    const rows = entries(m);
    if (m.page === 'list' && ['up', 'down', 'home', 'end', 'pageup', 'pagedown'].includes(key)) m.removedSelection = undefined;
    if (key === 'up') m.cursor = Math.max(0, m.cursor - 1);
    if (key === 'down') m.cursor = Math.min(rows.length - 1, m.cursor + 1);
    if (key === 'home') m.cursor = 0;
    if (key === 'end') m.cursor = rows.length - 1;
    if (key === 'pageup') m.cursor = Math.max(0, m.cursor - Math.max(1, height - 2));
    if (key === 'pagedown') m.cursor = Math.min(rows.length - 1, m.cursor + Math.max(1, height - 2));
    if (key === 'enter') {
        if (m.page === 'list' && m.removedSelection) return null;
        const row = rows[m.cursor]!;
        if (m.page === 'list') {
            m.listCursor = m.cursor;
            m.listSelection = row;
            if (row.key === 'user') {
                if (currentRow(e, m) === 'user') e.profiles = null;
                else switching(e, { target: { kind: 'user' } });
            }
            else if (row.key === 'summary') {
                m.page = 'summary'; m.detailScroll = 0; m.effect = { kind: 'summary' };
            }
            else if (row.key.startsWith('action:')) {
                m.projectRoot = null; m.selected = null;
                m.candidate = null; m.saveForTarget = !!e.profileDecision && row.key === 'action:save';
                startForm(e, row.key.slice(7) as Action);
            }
            else {
                m.projectRoot = row.key.startsWith('binding:') ? row.key.slice(8) : null;
                m.selected = m.projectRoot ? m.library!.bindings.find(b=>b.root===m.projectRoot)!.profile_id : row.key.slice('profile:'.length);
                const selected = m.library!.profiles.find(p=>p.id===m.selected);
                if (!selected) { m.message=text('profiles.error.missing',{value:m.selected}); return null; }
                m.candidate=selected.display; m.page='actions';m.cursor=0;
            }
        } else if (row.key === 'edit') {
            const current = e.baseline.configuration;
            const target: ConfigTarget = m.projectRoot ? {
                kind: 'project', path: !e.profileDecision && current?.target.kind === 'project' && current.project_root === m.projectRoot
                    && current.profile_id === m.selected ? current.target.path : m.projectRoot,
            } : { kind: 'profile', id: m.selected! };
            if (!e.profileDecision && current?.profile_id === m.selected && semantic(target) === semantic(current.target)) e.profiles = null;
            else switching(e, { target, ...(m.projectRoot && { project: { root: m.projectRoot, profile_id: m.selected! } }) });
        }
        else if (row.key === 'activate') switching(e, { target: { kind: 'user' }, display: m.candidate!, from: m.selected ?? undefined });
        else if (row.key === 'delete') {
            m.action = 'delete'; m.projectReview = null;
            confirm(m, { kind: 'mutation', payload: { action: 'delete', id: m.selected, expected_revision: m.library!.revision } });
        } else if (row.key === 'path') {
            m.pathDetails = selectedPathDetails(e, m); m.page = 'path'; m.detailScroll = 0;
        }
        else startForm(e, row.key as Action);
    }
    return m.effect ? 'profiles' : null;
}
export async function performProfileAction(e: Editor, backend: ProfileBackend): Promise<void> {
    const m = e.profiles, effect = m?.effect;
    if (!m || !effect) return;
    m.effect = null;
    let writing = false;
    let savingDisplay = false;
    let saved: LocalizedText | null = null;
    let savedTarget: ProfileTargetDecision | null = null;
    let loadingSummary: ProfileManager['summary'];
    const openingBaseline = e.baseline, openingDecision = e.profileDecision;
    const verifyBinding = effect.kind === 'load' && m.uncertain && (m.action === 'bind' || m.action === 'unbind') &&
        openingBaseline.configuration?.target.kind === 'project' ? openingBaseline.configuration.target : null;
    const origin = m.listSelection ?? entries(m, 'list')[m.listCursor];
    const complete = (message: LocalizedText, refresh = false, pendingSave?: ProfileManager['pendingSave']) => {
        if (e.profiles !== m) return;
        const copy = !!m.copyPreset;
        if (copy && e.modified && !pendingSave) {
            const displayPending = semantic(e.draft.display) !== semantic(e.baseline.draft.display);
            const hostPending = semantic(e.draft.host) !== semantic(e.baseline.draft.host);
            pendingSave = displayPending ? (hostPending ? 'both' : 'display') : hostPending ? 'host' : undefined;
        }
        returnToList(e, false);
        m.refreshList = refresh;
        if (origin?.raw) selectListEntry(m, origin);
        m.message = copy && !pendingSave && !e.profileDecision && message.key.startsWith('quick.copy_')
            ? text('quick.copy_clean', { result: message }) : message;
        m.pendingSave = pendingSave;
    };
    const retain = (decision: ProfileTargetDecision, message: LocalizedText | null = null) => {
        if (e.baseline !== openingBaseline || e.profileDecision !== openingDecision) {
            if (e.profiles === m && m.page === 'confirm' && m.confirmation === effect && decision.kind === 'saved')
                complete(text('profiles.saved_named', { name: decision.name }));
            return;
        }
        e.retainProfileDraft(decision);
        if (e.profiles === m) showTarget(m, message);
    };
    try {
        let generation=e.mutationGeneration;
        const permitted=()=>e.profiles===m && e.canMutateDraft(generation);
        if (!['load','export','summary'].includes(effect.kind) && !e.canMutateDraft()) { m.message=e.compositionError;return; }
        if (effect.kind === 'summary') {
            loadingSummary = m.summary = { current: null, message: text('profiles.loading') };
            const target = openingBaseline.configuration?.target;
            const current = await backend.request('read', target ? { target } : {});
            if (e.profiles !== m || m.page !== 'summary' || m.summary !== loadingSummary || e.baseline !== openingBaseline) return;
            m.summary = current.target_summary ? {
                current: { ...current.target_summary, editing: openingBaseline.target_summary?.editing ?? current.target_summary.editing },
                message: current.revision === openingBaseline.revision ? null : text('configuration_target.revision_changed'),
            } : { current: null, message: text('configuration_target.unavailable') };
            return;
        }
        if (effect.kind === 'load') {
            const copy = m.action === 'save' && m.candidate !== null;
            const old = m.library, page = m.page;
            const initial = !old;
            const library = await backend.request('profiles_read');
            if (e.profiles !== m || m.library !== old || m.page !== page) return;
            if (page === 'list' && !initial && !m.uncertain) {
                receiveProfileList(m, library);
                m.refreshList = false;
                m.message = null;
                return;
            }
            m.library = library;
            const target = e.baseline.configuration;
            if (verifyBinding) {
                const current = await backend.request('read', { target: verifyBinding });
                if (!permitted()) { m.message = e.compositionError; return; }
                if (!ownsEditor(e, current)) throw new BackendError('ownership_mismatch', text('profiles.error.owner_changed'));
                const moved = changedProjectDecision(e, current);
                if (moved) {
                    m.uncertain = false;
                    retain(moved, text('profiles.review_saved'));
                    return;
                }
                if (semantic(current.draft) === semantic(e.baseline.draft)) e.baseline = current;
            }
            if (m.uncertain && m.action === 'delete' && target?.target.kind === 'profile' && !library.profiles.some(p => p.id === target.profile_id))
                e.retainProfileDraft({ kind: 'deleted', name: target.profile_name ?? target.target.id });
            m.page = e.profileDecision ? 'target' : 'list';
            if (m.page === 'target') m.cursor = 0;
            else if (!initial && origin?.raw) selectListEntry(m, origin);
            else m.cursor = Math.max(0, entries(m).findIndex(row => row.key === currentRow(e, m)));
            m.listCursor = m.cursor;
            m.refreshList = false;
            if (copy) startForm(e, 'save');
            m.message = m.uncertain ? text('profiles.review_saved') : null; m.uncertain = false; return;
        }
        if (effect.kind === 'destination') {
            const library = await backend.request('profiles_read');
            if (!permitted()) return;
            returnToList(e, false);
            m.library = library; m.refreshList = false;
            if (effect.choice === 'copy') { m.saveForTarget = true; startForm(e, 'save'); }
            return;
        }
        if (effect.kind === 'review-project') {
            const { project_review: project, ...library } = await backend.request('profiles_read', { project_path: effect.path, project_action: effect.action });
            if (!permitted()) { m.message = e.compositionError; return; }
            if (!project) throw new BackendError('profile_path', text('profiles.error.path'));
            const { payload } = effect.mutation;
            if (payload.action === 'bind' && !library.profiles.some(profile => profile.id === payload.id))
                throw new BackendError('profile_missing', text('profiles.error.missing', { value: String(payload.id) }));
            m.library = library;
            if (effect.action === 'unbind' && !project.bindings.length) { m.message = text('profiles.unchanged'); return; }
            m.projectReview = project;
            confirm(m, { kind: 'mutation', reviewedRoot: project.root,
                payload: { ...payload, expected_revision: library.revision, project_review_revision: project.revision } });
            return;
        }
        if (effect.kind === 'resolve') {
            const decision = e.profileDecision;
            if (decision?.kind === 'project-changed') {
                const recheck = effect.choice === 'recheck';
                const target: ConfigTarget = recheck ? { kind: 'project', path: decision.path }
                    : decision.profileId ? { kind: 'profile', id: decision.profileId } : { kind: 'user' };
                const current = await backend.request('read', { target });
                if (!permitted()) return;
                if (!ownsEditor(e, current)) { showTarget(m, text('profiles.error.owner_changed')); return; }
                if (recheck) {
                    retain({ ...decision, observed: observeProject(decision.path, current) });
                    return;
                }
                if (target.kind === 'profile' ? !matchesProfile(current, target.id) : current.configuration?.target.kind !== 'user') {
                    showTarget(m, text('profiles.error.conflict')); return;
                }
                const currentDisplay = semantic(current.draft.display);
                if (currentDisplay !== semantic(e.baseline.draft.display) && currentDisplay !== semantic(e.draft.display) ||
                    hasOverlappingHostChanges(e, current)) {
                    switching(e, { target, revision: current.revision, keepDisplay: true, comparison: retainedComparison(e, current, true) });
                    return;
                }
                adoptProfile(e, current, true); e.profiles = null; return;
            }
            if (decision?.kind !== 'saved') return;
            const openProject = effect.choice === 'project';
            const project = openProject || effect.choice === 'retry' ? decision.root : null;
            const target: ConfigTarget = project ? { kind: 'project', path: project } : { kind: 'profile', id: decision.profile.id };
            const current = await backend.request('read', { target });
            if (!permitted()) return;
            if (!ownsEditor(e, current)) { showTarget(m, text('profiles.error.owner_changed')); return; }
            if (project) {
                const expected = openProject && decision.observed ? decision.observed : { project_root: project, profile_id: decision.profile.id };
                if (!matchesProject(current, project, expected.project_root, expected.profile_id)) {
                    const observed = current.configuration;
                    retain({ ...decision, observed: observed?.target.kind === 'project' && observed.target.path === project ? observed : null },
                        openProject ? text('profiles.error.conflict') : null);
                    return;
                }
            } else if (!matchesProfile(current, decision.profile.id)) {
                showTarget(m, text('profiles.error.conflict')); return;
            }
            const configuration = current.configuration!;
            const display = semantic(current.draft.display);
            const displayChanged = configuration.profile_id === decision.profile.id && display !== semantic(decision.profile.display);
            const overlap = hasOverlappingHostChanges(e, current);
            if (openProject || displayChanged || overlap) {
                const keepDisplay = !displayChanged && (!openProject || display === semantic(e.draft.display));
                switching(e, { target, revision: current.revision, keepDisplay, reviewedName: configuration.profile_name,
                    sharedCount: configuration.shared_projects.length,
                    ...(project && { project: { root: configuration.project_root, profile_id: configuration.profile_id } }),
                    ...(overlap && { comparison: retainedComparison(e, current, keepDisplay) }) });
                if (displayChanged) m.message = text('profiles.saved_display_changed', { name: decision.name });
                return;
            }
            adoptProfile(e, current, true); e.profiles = null; return;
        }
        if (effect.kind === 'switch') {
            if (effect.save) {
                if (!e.acceptNumeric()) throw new BackendError('invalid_draft', text('profiles.invalid_draft'));
                const submitted=e.beginSave();writing = true;savingDisplay=true;
                const applied = await backend.request('apply', { draft: submitted.draft, expected_revision: submitted.revision,
                    ...(submitted.target ? { target: submitted.target } : {}) });
                e.committed(applied); writing = false; savingDisplay = false; generation = e.mutationGeneration;
            }
            if (effect.save) saved = text('profiles.switch_draft_saved');
            const current = await backend.request('read', { target: effect.next.target });
            if(!permitted()) {m.message=e.compositionError;return;}
            const { project, target } = effect.next;
            const conflict = project && (target.kind !== 'project' || !matchesProject(current, target.path, project.root, project.profile_id)) ||
                target.kind === 'profile' && !matchesProfile(current, target.id) ||
                effect.next.revision !== undefined && effect.next.revision !== current.revision ||
                effect.next.reviewedName !== undefined && (current.configuration?.profile_name !== effect.next.reviewedName ||
                    current.configuration.shared_projects.length !== effect.next.sharedCount);
            if (conflict) {
                const decision = e.profileDecision, observed = current.configuration;
                if (decision?.kind === 'saved') {
                    const failure = text('profiles.error.conflict');
                    if (target.kind === 'project' && decision.root === target.path)
                        retain({ ...decision, observed: observed?.target.kind === 'project' && observed.target.path === target.path ? observed : null }, failure);
                    else showTarget(m, failure);
                    return;
                }
                if (decision?.kind === 'project-changed') {
                    retain(target.kind === 'project' && decision.path === target.path
                        ? { ...decision, observed: ownsEditor(e, current) ? observeProject(decision.path, current) : null }
                        : decision, text('profiles.error.conflict'));
                    return;
                }
                throw new BackendError('profile_conflict', text('profiles.error.conflict'));
            }
            if (e.profileDecision) {
                if (!ownsEditor(e, current)) { showTarget(m, text('profiles.error.owner_changed')); return; }
                const keepDisplay = effect.next.keepDisplay ?? false;
                if (!effect.next.comparison && hasOverlappingHostChanges(e, current)) {
                    switching(e, { ...effect.next, revision: current.revision, comparison: retainedComparison(e, current, keepDisplay) });
                    return;
                }
                adoptProfile(e, current, keepDisplay);
            } else e.committed(current);
            if (effect.next.display) e.replaceDraft({ ...e.draft, display: JSON.parse(JSON.stringify(effect.next.display)) as DisplayDraft });
            e.profiles = null; return;
        }
        if (effect.kind === 'import' || effect.kind === 'reuse') {
            const original = JSON.stringify(e.draft);
            const result = await backend.request('profile_import', { path: effect.path });
            if(!permitted()) {m.message=e.compositionError;return;}
            if (effect.kind === 'reuse') {
                if (JSON.stringify(e.draft) !== original || e.profiles !== m) throw new BackendError('stale_import', text('review.stale'));
                const draft = { display: result.display, host: e.draft.host };
                e.review = createReview({ draft, changes: differences(e.draft, draft) }, e.draft, effect.path);
                navigateReview(e.review, 's', 'en', 80, 20); e.profiles = null; return;
            }
            m.candidate = result.display; startForm(e, 'save'); m.fields[0]!.input = textInput(result.name);
            m.message = text('profiles.import_review'); return;
        }
        writing = true;
        if (effect.kind === 'export') {
            const result = await backend.request('profile_export', { path: effect.path, name: effect.name, display: effect.display, overwrite: effect.overwrite });
            complete(text('profiles.exported', { path: result.path }), e.shortcuts.surface === 'terminal');
        } else {
            m.library = await backend.request('profiles_apply', effect.payload);
            writing = false;
            const name = typeof effect.payload.name === 'string' ? effect.payload.name.trim().normalize('NFC') : null;
            saved = m.copyPreset && name ? text(m.library.changed === false ? 'quick.copy_already_saved' : 'quick.copy_saved', {
                name, preset: text('presets.' + m.copyPreset),
            }) : text(m.library.changed === false ? 'profiles.unchanged'
                : m.action === 'save_bind' ? 'profiles.saved_bound'
                : m.action === 'bind' ? 'profiles.binding_saved'
                : m.action === 'unbind' ? 'profiles.binding_removed' : 'profiles.saved');
            const baseline = openingBaseline.configuration;
            if (effect.payload.action === 'delete' && baseline?.target.kind === 'profile' && effect.payload.id === baseline.profile_id &&
                !m.library.profiles.some(profile => profile.id === baseline.profile_id)) {
                retain({ kind: 'deleted', name: baseline.profile_name ?? baseline.target.id }); return;
            }
            if (effect.payload.bind_path || m.saveForTarget) {
                const name = String(effect.payload.name).trim().normalize('NFC');
                const profile = m.library.profiles.find(row => row.name === name);
                if (!profile) { retain({ kind: 'unverified', name }); return; }
                const root = effect.reviewedRoot ?? null;
                savedTarget = { kind: 'saved', name: profile.name, profile, root, observed: null };
                if (effect.payload.bind_path && (!root || m.library.bindings.find(binding => binding.root === root)?.profile_id !== profile.id)) {
                    retain(savedTarget, text('profiles.error.conflict')); return;
                }
                const target: ConfigTarget = root ? { kind: 'project', path: root } : { kind: 'profile', id: profile.id };
                const current = await backend.request('read', { target });
                if (!permitted()) { retain(savedTarget); return; }
                if (!ownsEditor(e, current)) { retain(savedTarget, text('profiles.error.owner_changed')); return; }
                if (root && current.configuration?.target.kind === 'project' && current.configuration.target.path === root)
                    savedTarget.observed = current.configuration;
                if (root ? !matchesProject(current, root, root, profile.id) : !matchesProfile(current, profile.id)) {
                    retain(savedTarget); return;
                }
                if (semantic(current.draft.display) !== semantic(profile.display)) {
                    retain(savedTarget, text('profiles.saved_display_changed', { name })); return;
                }
                if (hasOverlappingHostChanges(e, current)) {
                    retain({ ...savedTarget, sharedChanged: true }); return;
                }
                adoptProfile(e, current, false);
                if (m.saveForTarget) { e.profiles = null; return; }
                if (e.modified) saved = text('profiles.saved_with_pending', { saved });
            } else if (baseline && !openingDecision) {
                const overwritten = effect.payload.action === 'save' && m.library.profiles.find(row => row.id === baseline.profile_id && row.name === name);
                const binding = effect.payload.action === 'bind' || effect.payload.action === 'unbind';
                if (binding && effect.reviewedRoot) {
                    const root = effect.reviewedRoot;
                    const bound = m.library.bindings.find(row => row.root === root);
                    const scheme = m.library.profiles.find(row => row.id === bound?.profile_id);
                    saved = text(effect.payload.action === 'unbind' ? 'profiles.binding_removed_for'
                        : m.library.changed === false ? 'profiles.binding_current_for' : 'profiles.binding_saved_for',
                        { path: root, name: scheme?.name ?? bound?.profile_id ?? '' });
                }
                const writeReceipt = overwritten && !m.copyPreset
                    ? text(m.library.changed === false ? 'profiles.already_saved_named' : 'profiles.saved_named', { name: overwritten.name }) : saved;
                if (binding || overwritten) savedTarget = projectTargetDecision(e, undefined, writeReceipt);
                if (overwritten && !savedTarget)
                    savedTarget = { kind: 'saved', profile: overwritten, name: overwritten.name, root: null, observed: null };
                const current = await backend.request('read', { target: baseline.target });
                if (!permitted()) {
                    if (savedTarget) retain(savedTarget);
                    else complete(saved);
                    return;
                }
                if (!ownsEditor(e, current)) {
                    const failure = text('profiles.error.owner_changed');
                    if (savedTarget) retain(savedTarget, failure);
                    else complete(text('profiles.saved_refresh_failed', { saved, detail: failure }));
                    return;
                }
                const moved = changedProjectDecision(e, current);
                if (moved) { retain({ ...moved, receipt: writeReceipt }); return; }
                if (overwritten) {
                    const verified = (baseline.target.kind !== 'profile' || matchesProfile(current, overwritten.id)) &&
                        current.configuration?.profile_id === overwritten.id && semantic(current.draft.display) === semantic(overwritten.display);
                    if (!verified || hasOverlappingHostChanges(e, current)) {
                        const decision = projectTargetDecision(e, current, writeReceipt) ?? savedTarget!;
                        retain(decision, text(verified ? 'profiles.saved_shared_changed' : 'profiles.saved_display_changed', { name: overwritten.name }));
                        return;
                    }
                    const keepDisplay = semantic(e.draft.display) !== semantic(e.baseline.draft.display) &&
                        semantic(e.draft.display) !== semantic(current.draft.display);
                    adoptProfile(e, current, keepDisplay);
                    const keepHost = semantic(e.draft.host) !== semantic(e.baseline.draft.host);
                    const pending = keepDisplay ? keepHost ? 'both' : 'display' : keepHost ? 'host' : undefined;
                    complete(writeReceipt, false, pending);
                    return;
                }
                const targetMatches = baseline.target.kind === 'profile' ? matchesProfile(current, baseline.target.id)
                    : baseline.target.kind !== 'user' || current.configuration?.target.kind === 'user';
                if (targetMatches && semantic(current.draft) === semantic(e.baseline.draft))
                    e.baseline = current;
            }
            complete(saved);
        }
    } catch (error) {
        const code = error instanceof BackendError ? error.code : '';
        const failure = error instanceof BackendError && error.localization ? error.localization
            : text('profiles.failed', { value: error instanceof Error ? error.message : String(error) });
        if (effect.kind === 'summary') {
            if (e.profiles === m && m.page === 'summary' && m.summary === loadingSummary) m.summary = { current: null, message: failure };
            return;
        }
        if (verifyBinding) { m.message = failure; m.detailScroll = 0; return; }
        if (e.profileDecision?.kind === 'project-changed' && e.profiles === m &&
            (effect.kind === 'resolve' || effect.kind === 'switch')) {
            if (effect.kind === 'resolve' && effect.choice === 'continue' && code === 'profile_missing')
                retain({ ...e.profileDecision, originalMissing: true }, failure);
            else showTarget(m, failure);
            return;
        }
        if (savingDisplay) {
            e.saveFailed(code); m.cursor = 2;
            if (e.profileDecision) { showTarget(m, failure); return; }
        }
        if (savedTarget) { retain(savedTarget, failure); return; }
        if (saved) {
            complete(text('profiles.saved_refresh_failed', { saved, detail: failure }));
            return;
        }
        if (effect.kind === 'switch' && !savingDisplay && code === 'profile_conflict') { complete(failure); return; }
        const replace = effect.kind === 'mutation' && (code === 'profile_bound' || code === 'profile_duplicate' && m.action !== 'rename')
            || effect.kind === 'export' && isFileExistsError(error);
        if (replace) {
            m.confirmation = effect.kind === 'mutation' ? { ...effect, payload: { ...effect.payload, overwrite: true } }
                : effect.kind === 'export' ? { ...effect, overwrite: true } : null;
            m.page = 'confirm'; m.cursor = 1; m.detailScroll = 0; m.message = text('profiles.overwrite');
        } else {
            m.uncertain = !savingDisplay && writing && !['profile_conflict','profile_referenced','profile_invalid','profile_name','profile_path','ownership_mismatch','configuration_conflict','invalid_request','profile_size'].includes(code);
            if (effect.kind === 'export') {
                // A retry from the path field always starts with overwrite disabled.
                m.uncertain = false;
                m.page = 'form'; m.field = 0; m.confirmation = null;
                m.message = fileActionFailure(error);
            } else {
                if (effect.kind === 'mutation' && m.action === 'rename' && code === 'profile_duplicate') {
                    m.uncertain = false;
                    m.page = 'form'; m.field = 0; m.confirmation = null;
                    m.message = text('profiles.rename_duplicate', { name: effect.payload.name });
                    m.detailScroll = 0;
                    return;
                }
                if (effect.kind === 'mutation' && m.projectReview && ['profile_conflict', 'profile_path'].includes(code)) {
                    m.page = 'form'; m.field = m.fields.length - 1; m.confirmation = null; m.projectReview = null;
                }
                m.message = failure;
                if (m.page === 'confirm') m.cursor = 1;
            }
            m.detailScroll = 0;
        }
    }
}
type ProfileRow = EditorLine & { selected: boolean };
const profileRow = (text: string, selected = false): ProfileRow => ({ text, selected });

/** A narrow path label retains the project-specific end. The path page shows every cell. */
function pathSuffix(path: string, width: number): string {
    if (width <= 0) return '';
    if (displayWidth(path) <= width) return path;
    const suffix: string[] = [];
    let cells = 1;
    for (const cluster of graphemes(path).reverse()) {
        const size = clusterWidth(cluster);
        if (cells + size > width) break;
        suffix.push(cluster); cells += size;
    }
    return '…' + suffix.reverse().join('');
}

function bindingPath(path: string, width: number, row = 0): string {
    if (displayWidth(path) <= width) return path;
    if (!row) return pathSuffix(path, width);
    const prefix = '#' + row + ' ';
    return prefix + pathSuffix(path, width - displayWidth(prefix));
}

function profilePathView(m: ProfileManager, language: Language, width: number, height: number, key?: string) {
    const details = m.pathDetails;
    if (!details) return { start: 0, rows: [] };
    const label = t('profiles.confirm_scheme', language, { name: details.name });
    const rows = confirmationFacts([profileRow(label)], width);
    const appendPath = (path: string) => {
        let line = '', cells = 0;
        for (const cluster of graphemes(path)) {
            const size = clusterWidth(cluster);
            if (line && cells + size > width) { rows.push(profileRow(line)); line = ''; cells = 0; }
            line += cluster; cells += size;
        }
        if (line) rows.push(profileRow(line));
    };
    rows.push(profileRow(t(details.requested ? 'profiles.bound_root' : 'profiles.project_path', language)));
    appendPath(details.root);
    if (details.requested) {
        rows.push(profileRow(t('profiles.requested_path', language)));
        appendPath(details.requested);
    }
    const showPosition = rows.length > height && height > 2;
    const page = itemDetailWindow(rows, m.detailScroll, height - Number(showPosition), key);
    return { start: page.start, rows: [...page.rows, ...(showPosition ? [profileRow(page.summary)] : [])].slice(0, height) };
}

function profileFormView(m: ProfileManager, language: Language, width: number, height: number, key?: string) {
    const fields = m.fields.map((field, index) => {
        const label = t('profiles.field.' + field.key, language) + ' · ';
        return index === m.field ? { ...prefixedInputView(label, { ...field.input }, width), selected: true }
            : profileRow(clip(label + field.input.value, width));
    });
    const options: ItemDetailBlock[] = m.copyPreset ? [{ kind: 'body', text: t('quick.candidate_heading', language, {
        preset: t('presets.' + m.copyPreset, language),
    }) }] : [];
    if (m.message) options.push({ kind: 'error', text: renderMessage(m.message, language) });
    const details = wrapItemDetailRows(options, width);
    const capacity = Math.max(0, height - fields.length);
    const page = itemDetailWindow(details, m.detailScroll, capacity, key);
    return { start: page.start, rows: [...fields, ...page.rows.slice(0, capacity).map(row => profileRow(row.text))].slice(0, height) };
}

function projectRoots(m: ProfileManager, id: string | null | undefined): string[] {
    return m.library?.bindings.filter(binding => binding.profile_id === id).map(binding => binding.root) ?? [];
}

function switchDetails(e: Editor, language: Language): string[] {
    const m = e.profiles!, next = m.next!, target = next.target, current = e.baseline.configuration;
    const defaultName = t('profiles.user', language);
    const id = target.kind === 'profile' ? target.id : next.project?.profile_id;
    const source = m.library?.profiles.find(profile => profile.id === next.from)?.name;
    const name = next.reviewedName ?? m.library?.profiles.find(profile => profile.id === id)?.name ?? defaultName;
    const currentRoots = current?.shared_projects ?? [];
    const count = next.sharedCount ?? projectRoots(m, id).length;
    return [
        e.profileDecision ? targetLabel(e, language) : t('profiles.switch_from', language, { name: current?.profile_name ?? defaultName, count: currentRoots.length }),
        t('profiles.switch_to', language, { name, count }),
        ...(target.kind === 'project' ? [t('profiles.confirm_project', language, { path: target.path })] : []),
        ...(e.profileDecision ? [t(next.keepDisplay ? 'profiles.switch_keep_display' : 'profiles.switch_retained', language)] : []),
        ...(next.comparison ? [t('profiles.switch_replacement', language)] : []),
        ...(next.display ? [t('profiles.switch_copy_draft', language, { name: source ?? t('task.unknown', language) })] : []),
        ...(current?.project_root ? [t('profiles.switch_from_project', language, { path: current.project_root })] : []),
    ];
}

function confirmationDetails(e: Editor, language: Language): { facts: string[]; roots: string[] } {
    const m = e.profiles!;
    const tr = (key: string, params: Record<string, unknown> = {}) => t('profiles.' + key, language, params);
    const effect = m.confirmation;
    if (effect?.kind === 'export') return { facts: [tr('confirm_scheme', { name: effect.name }), tr('confirm_export_path', { path: effect.path }),
        tr(effect.overwrite ? 'confirm_export_replace' : 'confirm_export_new')], roots: [] };
    if (effect?.kind !== 'mutation') return { facts: [], roots: [] };
    const { payload } = effect;
    const path = m.projectReview?.root ?? payload.bind_path ?? payload.path;
    const binding = m.projectReview?.bindings[0];
    if (m.action === 'unbind') {
        const names = [...new Set(m.projectReview?.bindings.map(row => m.library?.profiles.find(profile => profile.id === row.profile_id)?.name ?? row.profile_id))];
        return { facts: [tr('confirm_scheme', { name: names.join(' · ') }), tr('confirm_project', { path }), tr('confirm_unbind_scope')], roots: [] };
    }
    const named = typeof payload.name === 'string' ? payload.name.trim().normalize('NFC') : null;
    const existingId = payload.id;
    const existing = m.library?.profiles.find(row => typeof existingId === 'string' ? row.id === existingId : row.name === named);
    const name = named ?? existing?.name;
    const roots = projectRoots(m, existing?.id);
    const facts = [
        ...(name ? [tr('confirm_scheme', { name })] : []),
        ...(m.copyPreset ? [t('quick.candidate_heading', language, { preset: t('presets.' + m.copyPreset, language) })] : []),
        ...(typeof path === 'string' ? [tr('confirm_project', { path })] : []),
    ];
    if (typeof path === 'string') {
        const old = m.library?.profiles.find(profile => profile.id === binding?.profile_id);
        facts.push(tr('confirm_bind_scope'));
        if (binding && binding.profile_id !== existing?.id) facts.push(tr('confirm_current_binding', { name: old?.name ?? binding.profile_id }));
        if (payload.overwrite) facts.push(tr('confirm_bind_replace'));
    }
    if (m.action === 'rename') {
        if (existing) facts.unshift(tr('confirm_existing_scheme', { name: existing.name }));
        facts.push(tr('confirm_preserved_bindings', { count: roots.length }));
    } else if (m.action === 'delete') {
        facts.push(tr('confirm_delete_scope', { count: roots.length }));
        if (e.baseline.configuration?.target.kind === 'profile' && e.baseline.configuration.profile_id === existingId)
            facts.push(tr('confirm_delete_current'));
    } else if (m.action === 'save' || m.action === 'save_bind') {
        if (!payload.bind_path) facts.push(m.copyPreset ? t('quick.copy_scope', language) : tr('confirm_save_scope'));
        if (existing && payload.overwrite) facts.push(tr('shared', { count: roots.length }));
    }
    return { facts, roots: m.action === 'bind' || !roots.length ? [] : roots };
}

function profileDecisionView(e: Editor, language: Language, width: number, height: number, key?: string) {
    const m = e.profiles!;
    const dirty = m.page === 'dirty';
    const decision = m.page === 'target' ? e.profileDecision : null;
    const confirmation = decision ? { facts: targetFacts(decision, language), roots: [] }
        : dirty ? { facts: switchDetails(e, language), roots: [] } : confirmationDetails(e, language);
    const overwrite = m.confirmation?.kind === 'mutation' && m.confirmation.payload.overwrite || m.confirmation?.kind === 'export' && m.confirmation.overwrite;
    const choices = decision ? (m.library ? targetOptions(decision) : targetOptions(decision).slice(0, 1)).map(option => renderMessage(option.label, language))
        : (dirty ? e.profileDecision ? [m.next?.keepDisplay ? 'profiles.use_revision' : 'profiles.discard_display', 'profiles.cancel'] : ['profiles.save', 'profiles.discard', 'profiles.cancel']
            : [overwrite ? 'profiles.confirm_replace' : 'profiles.confirm_action.' + (m.action ?? 'export'), 'profiles.cancel']).map(choice => t(choice, language));
    const message = m.message && renderMessage(m.message, language);
    const facts = confirmationFacts((message && m.message?.key !== 'profiles.overwrite'
        ? [message, ...confirmation.facts] : confirmation.facts).map(value => profileRow(value)), width);
    const comparison = dirty && m.next?.comparison;
    const more = comparison ? reviewRows(comparison, language, width).map(line => profileRow(line.heading ? line.text.slice(6) : line.text))
        : wrapItemDetailRows(confirmation.roots.map(text => ({ kind: 'body', text })), width).map(row => profileRow(row.text));
    const actionSpace = Math.min(choices.length, Math.max(1, height - (decision && height >= 3 ? 2 : 0)));
    const actionStart = Math.max(0, Math.min(m.cursor, choices.length - actionSpace));
    const space = Math.max(0, height - actionSpace);
    const showPosition = space >= 4 && facts.length + more.length > space;
    const page = itemDetailWindow([...facts, ...more], m.detailScroll, space - Number(showPosition), key);
    const visibleActions = choices.slice(actionStart, actionStart + actionSpace)
        .map((choice, index) => profileRow(clip(choice, width), actionStart + index === m.cursor && !m.uncertain));
    return { start: page.start, rows: [
        ...page.rows.slice(0, space), ...(showPosition ? [profileRow(page.summary)] : []), ...visibleActions,
    ].slice(0, height) };
}

function targetSummaryView(m: ProfileManager, language: Language, width: number, height: number, key?: string) {
    const summary = m.summary;
    const facts = [
        ...(summary?.message ? [summary.message] : []),
        ...(summary?.current ? configurationTargetFacts(summary.current) : []),
    ].map(message => profileRow(renderMessage(message, language)));
    const rows = confirmationFacts(facts, width), paginate = height >= 2 && rows.length > height;
    const page = itemDetailWindow(rows, m.detailScroll, height - Number(paginate), key);
    return { start: page.start, rows: [...page.rows, ...(paginate ? [profileRow(page.summary)] : [])].slice(0, height) };
}

export function profilesView(e: Editor, language: Language, width: number, height: number, saveKey?: string): ProfileRow[] {
    const m = e.profiles!;
    if (m.page === 'form') return profileFormView(m, language, width, height).rows;
    if (m.page === 'path') return profilePathView(m, language, width, height).rows;
    if (m.page === 'summary') return targetSummaryView(m, language, width, height).rows;
    if (m.page === 'confirm' || m.page === 'dirty' || m.page === 'target') return profileDecisionView(e, language, width, height).rows;
    const tr = (key: string, params: Record<string, unknown> = {}) => t('profiles.' + key, language, params);
    const status = m.message ? [renderMessage(m.message, language)] : [];
    const needsTarget = e.profileDecision && (m.pendingSave || m.message?.key.startsWith('quick.copy_'));
    if (needsTarget) status.push(targetLabel(e, language));
    if (m.pendingSave) {
        status.push(tr('display_saved_pending.' + m.pendingSave));
        if (saveKey && !needsTarget) status.push(tr('return_to_save', { key: saveKey }));
    }
    const lines = wrapItemDetailRows(status.map(text => ({ kind: 'body', text })), width)
        .map(row => profileRow(row.text)).slice(0, Math.max(1, height - 1));
    if (!m.library) return m.message ? lines : [profileRow(tr('loading'))];
    if (m.uncertain && m.message?.key !== 'profiles.uncertain') lines.push(profileRow(clip(tr('uncertain'), width)));
    if (m.page === 'actions') {
        lines.push(profileRow(clip(tr('confirm_scheme', { name: m.library.profiles.find(p => p.id === m.selected)?.name ?? '' }), width)));
        if (m.projectRoot) {
            const row = m.library.bindings.findIndex(entry => entry.root === m.projectRoot) + 1;
            const path = bindingPath(m.projectRoot, width - displayWidth(tr('confirm_project', { path: '' })), row);
            lines.push(profileRow(tr('confirm_project', { path })));
        }
        lines.push(profileRow(clip(tr('shared', { count: projectRoots(m, m.selected).length }), width)));
    }
    const rows = entries(m), capacity = Math.max(1, height - lines.length);
    const start = Math.max(0, Math.min(m.cursor, rows.length - capacity));
    const current = m.page === 'list' ? currentRow(e, m) : null;
    const target = e.baseline.configuration?.target;
    return [...lines.slice(0, Math.max(0, height - 1)), ...rows.slice(start, start + capacity).map((row, index) => {
        const selected = start + index === m.cursor;
        if (selected && m.page === 'list' && m.removedSelection)
            return profileRow(clip('› ' + tr('error.missing', { value: m.removedSelection }), width), true);
        const prefix = (selected ? '› ' : '  ') + (row.key === current ? tr('current_row') + ' · ' : '');
        let label = row.raw ? row.label : t(row.label, language);
        const root = row.root ?? (row.key === 'user' && current === 'user' && target?.kind === 'project' ? target.path : null);
        if (root) {
            const room = width - displayWidth(prefix) - 3;
            if (row.key === 'user') {
                const path = pathSuffix(root, room - displayWidth(label));
                if (path) label += ' · ' + path;
            } else {
                label = clip(label, Math.floor(room / 2));
                label = bindingPath(root, room - displayWidth(label), row.bindingNumber) + ' → ' + label;
            }
        }
        return profileRow(clip(prefix + label, width), selected);
    })].slice(0, height);
}
