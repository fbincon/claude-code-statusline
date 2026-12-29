import { canAcceptImport, importShortcutHelp, reviewShortcutContext } from '@fbincon/statusline-core/editor/import-review';
import { reviewedSaveNotice } from '@fbincon/statusline-core/editor/change-review';
import { packageCanPause, packageControls } from '@fbincon/statusline-core/editor/package-manager';
import { diagnosisControls } from '@fbincon/statusline-core/editor/diagnosis-view';
import { sourceCanPause, sourcesControls } from '@fbincon/statusline-core/editor/source-manager';
import { profileControls } from '@fbincon/statusline-core/editor/profile-manager';
import { shortcutHint, type ShortcutAction } from '@fbincon/statusline-core/editor/shortcut-map';
import { automaticRowBoundary, itemDecorationKind, itemDecorationNotice, layoutFormNotice } from '@fbincon/statusline-core/editor/forms';
import { settingActionKey } from '@fbincon/statusline-core/editor/settings';
import { inspectItemKey } from '@fbincon/statusline-core/editor/component-detail';
import { colorControls, colorResultNotice, isColorResult } from '@fbincon/statusline-core/editor/color-manager';
import { CHOOSE_ICON } from '@fbincon/statusline-core/editor/icon-picker';
import { hintLine } from '@fbincon/statusline-core/editor/hints';
import { searchDetailsKey } from '@fbincon/statusline-core/editor/navigation';
import { quickAction, quickAdjusts, quickContext, quickKeys } from '@fbincon/statusline-core/editor/quick-setup';
import { groupControls } from '@fbincon/statusline-core/editor/group-manager';
import { alignmentControls } from '@fbincon/statusline-core/editor/alignment-manager';
import type { EditorShortcuts } from '@fbincon/statusline-core/editor/shortcut-settings';
import type { TaskViewer } from '@fbincon/statusline-core/editor/task-viewer';
import type { Key } from '@fbincon/statusline-core/terminal/key';
/** State-specific hints fitted as indivisible key/action pairs. */
import { clip, displayWidth } from '@fbincon/statusline-core/unicode/index';
import { t, renderMessage } from '@fbincon/statusline-core/i18n/messages';
import { paint, type Paint } from '../theme.js';
import type { State } from '../state.js';
import { paintLine } from './canvas.js';

export type Hint = readonly [key: string, label: string, short?: string];

const moreTaskHelp = new WeakSet<TaskViewer>();
const hasTaskHelp = (view: TaskViewer) => !view.input && !view.evidence && Boolean(view.report?.agents.length);

/** Tab switches the two sets of reading hints without moving the report selection. */
export function taskHelpKey(view: TaskViewer, event: Key): boolean {
    if (event.key !== 'tab' || event.text || event.paste || event.overflow || event.ctrl || event.meta || !hasTaskHelp(view))
        return false;
    if (moreTaskHelp.has(view)) moreTaskHelp.delete(view);
    else moreTaskHelp.add(view);
    return true;
}

export function taskFooter(view: TaskViewer, keys?: EditorShortcuts): { actions: Hint[]; help: Hint[] } {
    const tr = (key: string) => t(key, view.language);
    const binding = (action: ShortcutAction) => keys?.hint('tasks', action) ?? shortcutHint('terminal', 'tasks', {}, action);
    const identity = view.input === 'session' || view.input === 'prompt';
    if (view.input) {
        const sameTarget = view.session && view.sessionInput.value === view.session && (view.promptInput.value || null) === view.prompt;
        const enter = identity ? sameTarget ? 'ui.refresh.read_now' : 'task.controls.read_report' : 'ui.hints.accept';
        return {
            actions: [['Enter', tr(enter)], ['Esc/Ctrl+G', tr(identity && !view.session ? 'task.controls.back' : 'ui.hints.cancel')]],
            help: [...(identity ? [['Tab', tr('task.viewer.switch_id')] as const] : []),
                ['←→', tr('ui.hints.move_cursor')], ['Ctrl+U', tr('ui.hints.clear')]],
        };
    }
    const editId: Hint = [binding('task-identity'), tr('task.controls.choose'), tr('task.controls.identity')];
    const close: Hint = [binding('close-tasks') + (view.evidence ? '' : '/Esc'), tr('task.close')];
    const read: Hint = [binding('reload-tasks'), tr(view.report || view.error ? 'ui.refresh.read_now' : 'task.controls.read_report'), tr('ui.hints.reload')];
    if (!view.session) return { actions: [close, editId], help: [] };
    const scroll: Hint = ['↑↓', tr('ui.hints.browse')];
    const page: Hint = ['PgUp/PgDn J/K', tr('ui.hints.page')];
    const evidence: Hint = [binding('task-evidence'), tr('task.controls.sources'), tr('task.controls.evidence')];
    const pause: Hint = [binding('pause-progress'), tr(view.paused ? 'ui.refresh.resume' : 'ui.refresh.pause')];
    const actions = [read, close, pause];
    if (view.evidence)
        return { actions, help: [[binding('task-evidence') + '/Esc', tr('task.controls.back')], scroll, page] };
    const filtered = Boolean(view.status || view.query);
    const clear: Hint[] = filtered ? [['Ctrl+U', tr('task.controls.clear')]] : [];
    if (!hasTaskHelp(view)) {
        return { actions, help: [editId, ...(view.report || view.failedSources.length ? [evidence] : []), ...clear,
            ...(view.rows.length > view.capacity ? [scroll] : [])] };
    }
    const search: Hint = [binding('task-search'), tr('task.controls.search_agents'), tr('task.controls.search')];
    const filter: Hint = [binding('task-filter'), tr('task.controls.filter_agents'), tr('task.controls.filter')];
    if (!moreTaskHelp.has(view))
        return { actions: [...actions, evidence], help: [['Tab', tr('task.controls.more')], search, filter, ...clear, scroll] };
    const selected = view.rows.find(row => row.key === view.selected);
    const canFold = !filtered && selected?.foldable && selected.agent;
    const fold: Hint[] = canFold ? [['Enter', tr(view.collapsed.includes(canFold) ? 'task.controls.unfold' : 'task.controls.fold')]] : [];
    return { actions: [editId, evidence, pause, close], help: [['Tab', tr('task.controls.back')], ...clear, ...fold, scroll, page] };
}

export function shortcuts(hints: readonly Hint[], width: number, primaryCount = hints.length): Paint[] {
    const fits = (values: readonly Hint[]) => displayWidth(values.map(([key, label]) => key + ' ' + label).join(' · ')) <= width;
    const compact = !fits(hints);
    const compactPrimary = compact && !fits(hints.slice(0, primaryCount));
    const spans: Paint[] = [];
    let used = 0;
    for (const [index, [key, full, short]] of hints.entries()) {
        const label = (index < primaryCount ? compactPrimary : compact) ? short ?? full : full;
        const separator = spans.length ? ' · ' : '';
        const size = displayWidth(separator + key + ' ' + label);
        if (used + size > width) {
            break;
        }
        if (separator) spans.push(paint(separator));
        spans.push(paint(key, true), paint(' ' + label));
        used += size;
    }
    return spans;
}

interface EditorFooter {
    actions: Hint[];
    help: Hint[];
    primaryActions?: number;
}

export function footer(state: State): EditorFooter {
    const page = pageFooter(state);
    if (state.editor.saveState !== 'unknown') return page;
    const check: Hint = ['Ctrl+K', t('editor.check_saved', state.language)];
    return { ...page, actions: [check, ...page.actions] };
}

function pageFooter(state: State): EditorFooter {
    const e = state.editor;
    const hint = (key: string, label: string, short?: string): Hint => [
        key, t('ui.hints.' + label, state.language),
        short ? t('ui.hints.' + short, state.language) : undefined,
    ];
    const keys = e.shortcuts;
    const inspectKey = !state.input ? inspectItemKey(e) : null;
    const inspect: Hint[] = inspectKey ? [[inspectKey, t('component_detail.inspect_shortcut', state.language)]] : [];
    const retry = e.reviewedSave && e.modified;
    const saveAndExit = (context: State['shortcutContext']): Hint => e.profileDecision
        ? [keys.aliases(context, 'save'), t('profiles.choose_save_target', state.language)]
        : retry ? [keys.aliases(context, 'save'), t('history.retry_save', state.language)]
            : hint(keys.aliases(context, 'save'), 'save_and_exit', 'save');
    if (e.changeReview?.input || e.reuse?.page === 'path') return {
        actions: [hint('Enter', e.changeReview ? 'export_new_file' : 'read_file'), hint('Esc/Ctrl+G', 'back')],
        help: [hint('←→ Home/End', 'move_cursor'), hint('Ctrl+U', 'clear'),
            ...(e.changeReview?.message || e.reuse?.message ? [hint('PgUp/PgDn', 'scroll')] : [])],
    };
    if (e.changeReview?.kind === 'structure') return {
        actions: [hint(keys.hint('repair', 'accept-repair'), 'accept_draft'), hint('Esc/Ctrl+G', 'back')],
        help: [hint('Enter', 'details'), hint('↑↓ PgUp/PgDn', 'scroll')],
    };
    if (e.changeReview?.confirm) return {
        actions: [hint('Enter', 'confirm'), hint('Esc/Ctrl+G', 'cancel')], help: [hint('↑↓ PgUp/PgDn', 'scroll')],
    };
    if (e.changeReview) return {
        actions: [hint(keys.hint('history', 'close-history') + '/Ctrl+G', 'back')],
        help: [hint('↑↓', 'section'), hint('PgUp/PgDn', 'scroll')],
    };
    if (e.reuse) return { actions: [hint('Ctrl+G', 'back')], help: [hint('↑↓ PgUp/PgDn', 'scroll')] };
    if (e.packages) {
        if (e.packages.input) return {
            actions: [hint('Enter', e.packages.editing === 'export_path' ? 'export_new_file' : 'accept'), hint('Esc/Ctrl+G', 'back')],
            help: [hint('←→', 'move_cursor'), hint('Ctrl+U', 'clear'), ...(e.packages.message ? [hint('PgUp/PgDn', 'scroll')] : [])],
        };
        const { pick, pickLabel, refresh, reload, cancel, scroll } = packageControls(e.packages);
        const progress = packageCanPause(e.packages);
        const actions: Hint[] = [
            ...(pick && !progress ? [hint('Enter', pickLabel)] : []),
            hint(keys.hint('packages', 'close-packages') + '/Esc', e.packages.mode === 'status' ? 'close' : 'back'),
        ];
        if (refresh) actions.push([keys.hint('packages', 'refresh-package'), t('ui.refresh.read_now', state.language)]);
        if (progress)
            actions.push([keys.hint('packages', 'pause-progress'), t(e.packages.paused ? 'ui.refresh.resume' : 'ui.refresh.pause', state.language)]);
        const help = pick && progress ? [hint('Enter', pickLabel)] : [];
        if (cancel) help.push(hint(keys.hint('packages', 'cancel-package-review'), 'cancel'));
        if (reload) help.push(hint(keys.hint('packages', 'reload-packages'), 'reload'));
        if (pick || scroll) help.push(hint('↑↓ PgUp/PgDn', e.packages.mode === 'channel' ? 'select' : 'scroll'));
        return { actions, help };
    }
    if (e.taskViewer) return taskFooter(e.taskViewer, keys);
    if (e.itemInspection) return { actions: [hint('Esc/Ctrl+G', 'back')], help: [hint('↑↓ PgUp/PgDn', 'scroll')] };
    if (e.colors) {
        const { apply, enter } = colorControls(e);
        return {
            actions: [...(apply ? [[keys.hint('colors', 'apply-color'), t('colors.apply', state.language)] as Hint] : []),
                ...(e.colors.input && enter ? [hint('Enter', enter)] : []), hint('Esc/Ctrl+G', 'back')],
            help: e.colors.input ? [hint('←→ Home/End', 'move_cursor'), hint('Ctrl+U', 'clear')]
                : [...inspect, ...(enter ? [hint('Enter', enter, enter === 'choose_candidate' ? 'choose' : undefined)] : []), hint('↑↓ PgUp/PgDn', 'browse')],
        };
    }
    if (e.iconPicker) return {
        actions: [...(e.saveState === 'idle' ? [hint('Enter', 'choose')] : []), hint('Esc/Ctrl+G', 'back')],
        help: [hint('↑↓ PgUp/PgDn', 'browse'), [keys.hint('icon-picker', 'preview-scenario', 'preview-width'), t('preview.controls', state.language)]],
    };
    if (e.diagnosis) {
        const { enter, tab, refresh } = diagnosisControls(e.diagnosis);
        if (e.diagnosis.report) return {
            actions: [hint('Esc/Ctrl+G', 'back'), ...(refresh ? [['R', t('ui.refresh.read_now', state.language)] as Hint] : []),
                ...(tab ? [hint('Tab', tab.replaceAll(' ', '_'))] : [])],
            help: [hint('↑↓ PgUp/PgDn', 'scroll'), hint('Home/End', 'scroll')],
        };
        return { actions: [...(enter ? [hint('Enter', enter.replaceAll(' ', '_'))] : []), hint('Esc/Ctrl+G', 'back')],
            help: e.diagnosis.input ? [hint('←→ Home/End', 'edit'), hint('Ctrl+U', 'clear')] : [hint('↑↓', 'select')] };
    }
    if (e.groupManager || e.alignmentManager) {
        const controls = e.groupManager ? groupControls(e) : alignmentControls(e);
        return {
            actions: [...(controls.enter ? [['Enter', t(controls.enter, state.language), t('ui.hints.accept', state.language)] as Hint] : []),
                hint('Esc/Ctrl+G', 'back'), ...(controls.details ? [hint(controls.details, 'details')] : [])],
            help: [...(controls.scroll ? [hint('↑↓ PgUp/PgDn', 'scroll')] : []), ...(controls.select ? [hint('↑↓', 'select')] : []),
                ...(controls.adjust ? [hint('←→', 'adjust')] : [])],
        };
    }
    if (e.sources) {
        const control = sourcesControls(e);
        const actions: Hint[] = [control.backLabel ? ['Esc/Ctrl+G', t(control.backLabel, state.language)] : hint('Esc/Ctrl+G', control.back)];
        if (control.saveDisplay) actions.unshift([control.saveDisplay, t(e.profileDecision ? 'profiles.choose_save_target' : 'sources.save_display', state.language)]);
        if (control.enter) actions.push(['Enter', t(control.enter, state.language), t(control.enter === 'sources.form_discard' ? 'ui.hints.discard'
            : control.enter === 'sources.form_keep' ? 'sources.form_keep'
            : control.enter === 'sources.form_continue' ? 'ui.hints.edit' : 'ui.hints.select', state.language)]);
        if (control.reload === 'form') actions.unshift([keys.hint('sources', 'reload-sources'), t('sources.form_read', state.language), t('ui.hints.reload', state.language)]);
        if (control.movement === 'fields') actions.push([keys.hint('source-form', 'save-source'), t('sources.save', state.language)]);
        if (sourceCanPause(e))
            actions.push([keys.hint('sources', 'pause-progress'), t(e.sources.paused ? 'ui.refresh.resume' : 'ui.refresh.pause', state.language)]);
        const help: Hint[] = [];
        if (control.movement === 'select') help.push(hint('↑↓', 'select'));
        if (control.details) help.push(hint('Tab', 'details'));
        if (control.movement === 'scroll') help.push(hint('↑↓ PgUp/PgDn', 'scroll'));
        if (control.movement === 'fields') help.push(hint('Tab/↑↓', 'next_field'), hint('←→', 'move_cursor'));
        if (control.page) help.push(hint('←→', 'page'));
        if (control.adjust) help.push(hint('←→', 'adjust'));
        if (control.reload && control.reload !== 'form') help.push([keys.hint('sources', 'reload-sources'),
            t(control.reload === 'registry' ? 'sources.reload' : 'ui.refresh.read_now', state.language)]);
        return { actions, help };
    }
    if (e.profiles) {
        const control = profileControls(e);
        const labels = { next: 'next_field', review: 'review', read: 'read_file', select: 'select', confirm: 'confirm' } as const;
        const operation = control.enter;
        const names = { actions: 'profiles.controls_actions', 'open-default': 'profiles.controls_open_default', return: 'profiles.controls_return' } as const;
        const enter: Hint[] = operation ? [operation in names ? ['Enter', t(names[operation as keyof typeof names], state.language)]
            : hint('Enter', labels[operation as keyof typeof labels])] : [];
        return { actions: [
            ...enter,
            ...(control.back ? [hint('Esc/Ctrl+G', 'back')] : []),
            ...(control.refresh ? [[control.refresh, t('profiles.refresh', state.language)] as Hint] : []),
        ], help: [
            ...(control.select ? [hint('↑↓', 'select')] : []),
            ...(control.nextField ? [hint('Tab', 'next_field')] : []),
            ...(control.path ? [['Tab', t('profiles.controls_path', state.language)] as Hint] : []),
            ...(control.input ? [hint('←→', 'move_cursor')] : []),
            ...(control.scroll ? [hint(['path', 'summary'].includes(e.profiles.page) ? '↑↓ PgUp/PgDn' : 'PgUp/PgDn', 'scroll')] : []),
        ] };
    }
    if (e.quick) {
        const quick = e.quick, browse = quick.step === 'scenario';
        const quickBindings = quickKeys(e);
        const enter = quick.step === 'review' && quick.selected === 1
            ? quickContext(e, state.language, 'terminal').saveAction : t(quickAction(quick), state.language);
        if (quick.stale) return { actions: [hint('Enter', 'close'), hint('Esc/Ctrl+G', 'cancel')], help: [] };
        const actions: Hint[] = [['Enter', enter, t('ui.hints.accept', state.language)], hint('Esc/Ctrl+G', 'cancel')];
        if (!browse) actions.push(hint('Backspace', 'back'));
        else if (quick.load !== 'error') actions.push([quickBindings.appearance, t('quick.appearance', state.language)]);
        return {
            actions,
            help: [
                hint('↑↓', 'select'),
                ...(browse ? [
                    ['←→', t('quick.group', state.language)] as Hint,
                    [quickBindings.compare, t(quick.compare ? 'quick.candidate' : 'quick.compare', state.language)] as Hint,
                ] : quickAdjusts(quick) ? [hint('←→', 'adjust')] : []),
                hint('Tab', 'preview'), hint('PgUp/PgDn', 'scroll'),
                [keys.hint('quick', 'preview-scenario', 'preview-width', 'preview-row'), t('preview.controls', state.language)],
            ],
        };
    }
    if (e.review) {
        const review = e.review, context = reviewShortcutContext(review);
        const setup: Hint[] = review.choosing ? [hint('Space', 'toggle'), hint('Enter', 'review')]
            : canAcceptImport(review) ? [hint(keys.hint(context, 'accept-import'), 'accept_draft')]
                : review.base ? [[keys.hint(context, 'select-import'), t('review.select_scope', state.language)]] : [];
        return {
            actions: [...setup, hint(keys.hint(context, 'cancel-import') + '/Esc', 'cancel_review')],
            help: [...(!review.choosing && review.result.changes.length ? [hint('Enter', 'details')] : []),
                ...(review.choosing || review.result.changes.length ? [hint('↑↓', review.choosing ? 'select' : 'section')] : []),
                hint('PgUp/PgDn', review.choosing ? 'page' : 'scroll'),
                ...(review.choosing ? [] : [hint('Tab', 'preview')]),
                [keys.hint(context, 'preview-scenario', 'preview-width', 'preview-row'), t('preview.controls', state.language)]],
        };
    }
    if (e.guidanceScroll !== null || e.explanation) {
        return {
            actions: [hint('Ctrl+G/Esc', 'back')],
            help: [hint('↑↓', 'scroll'), hint('PgUp/PgDn', 'page'), hint('Home/End', 'scroll')],
        };
    }
    if (e.saveState === 'unknown') return { actions: [], help: e.inDraftView && !state.input
        ? [[keys.hint(state.shortcutContext, 'sources'), t('sources.title', state.language)]] : [] };
    if (state.input?.kind === 'category') {
        return {
            actions: [hint('Enter', 'accept'), hint('Ctrl+G/Esc', 'cancel')],
            help: [hint('↑↓', 'select'), hint('PgUp/PgDn', 'page'), hint('Home/End', 'select')],
        };
    }
    if (state.input?.kind === 'search') {
        const details = searchDetailsKey(e, state.scope);
        return {
            actions: [hint('↑↓', 'select'), ['Tab', t('catalog.search.results', state.language)], hint('Ctrl+G/Esc', 'cancel')],
            help: [
                ...(details ? [hint(details, e.adding ? 'details' : 'item_format', 'format')] : []),
                hint('Enter', 'keep_filter'), hint('Ctrl+U', 'clear'), hint('←→ Home/End', 'move_cursor'),
                hint('PgUp/PgDn', 'page'), hint('Backspace/Delete', 'delete'),
            ],
        };
    }
    if (state.input?.kind === 'numeric') {
        return {
            actions: [hint('Enter', 'accept'), hint('Ctrl+G/Esc', 'restore')],
            help: [hint('←→ Home/End', 'move_cursor'), hint('Ctrl+U', 'clear'), hint('Backspace/Delete', 'delete')],
        };
    }
    if (state.input) {
        const submit = state.input.kind === 'path' ? state.input.key === 'import-file' ? 'read_file' : 'export_new_file' : 'accept';
        return {
            actions: [hint('Enter', submit), hint('Ctrl+G/Esc', state.input.kind === 'field' ? 'restore' : 'cancel')],
            help: [hint('←→ Home/End', 'move_cursor'), hint('Ctrl+U', 'clear'), hint('Backspace/Delete', 'delete')],
        };
    }
    if (e.adding) {
        const action = e.pickerAction(state.scope);
        const labels = { add: 'add', enable: 'enable_component', disable: 'disable_component', 'choose-instance': 'choose_instance' };
        const actions = [hint('Ctrl+G/Esc', 'back'), saveAndExit('picker')];
        if (action) actions.unshift(hint('Enter/Space', labels[action], action === 'choose-instance' ? 'choose' : undefined));
        const primaryActions = actions.length - 1;
        const history = [hint(keys.hint('picker', 'undo'), 'undo'), hint(keys.hint('picker', 'redo'), 'redo')];
        const navigation = [hint('↑↓', 'select'), ...history, hint('PgUp/PgDn', 'page')];
        if (e.picker?.instances) return {
            actions, primaryActions,
            help: [...navigation, hint('Home/End', 'select')],
        };
        return {
            actions, primaryActions,
            help: [...(action ? navigation : history),
                hint(keys.hint('picker', 'category'), 'category'), hint('Ctrl+U', 'clear'),
                ...(action ? [hint(keys.hint('picker', 'item-details'), 'details')] : [])],
        };
    }
    const context = state.shortcutContext;
    const actions: Hint[] = [saveAndExit(context)];
    if (retry) actions.push([keys.hint(context, 'history'), t('history.overwrite_details', state.language)]);
    const close = e.detail ? keys.hint(context, 'close') : keys.aliases(context, 'close');
    if (close !== 'Esc' || !e.detail) actions.push(hint(close, 'close'));
    if (!e.detail) actions.push([
        keys.hint(context, 'quick-setup'), t('quick.title', state.language), t('ui.hints.quick_setup', state.language),
    ]);
    actions.push(hint('Ctrl+C', 'interrupt'));
    const primaryActions = actions.length;
    actions.push([keys.hint(context, 'undo', 'redo'), t('history.undo_redo', state.language)]);
    if (!retry) actions.push([keys.hint(context, 'history'), t('history.title', state.language)]);
    actions.push([keys.hint(context, 'preview-scenario', 'preview-width', 'preview-row'),t('preview.controls',state.language)]);
    const page = hint('PgUp/PgDn', 'page');
    if (e.detail) {
        const kind = itemDecorationKind(e.setting);
        const control = e.setting === CHOOSE_ICON ? [hint('Enter', 'choose')]
            : kind === 'preset' ? [hint('←→/Enter', 'switch_preset')] : kind === 'custom' ? [hint('Enter', 'edit')]
                : [hint('←→', 'adjust'), hint('Enter', 'edit')];
        return { actions, primaryActions, help: [hint('Esc/Ctrl+G', 'back'), hint('↑↓', 'select'), ...control, page] };
    }
    if (state.form) {
        const row = state.selectedRow();
        if (automaticRowBoundary(state)) return { actions, primaryActions, help: [
            ['Enter', t('ui.hints.review_layout', state.language)], ...inspect, hint('↑↓', 'select'), hint('Tab', 'tabs'), page,
        ] };
        const activate = row.action ?? (row.kind === 'boolean' ? 'toggle' : row.kind === 'choice' && !row.form ? 'adjust' : 'edit');
        const activation: Hint = ['Enter', t(settingActionKey(activate), state.language)];
        const help = [...inspect, hint('Tab', 'tabs'), hint('↑↓', 'select', 'choose'), activation];
        if (context === 'refresh-settings') help.push([
            keys.hint(context, 'event-refresh'), t('shortcuts.action.event-refresh', state.language), t('values.event', state.language),
        ]);
        if (row.adjustable !== false) help.push(hint('←→', activate === 'toggle' && row.action ? 'toggle' : 'adjust'));
        help.push(page);
        return { actions, primaryActions, help };
    }
    const filtered = e.filtered(state.scope), selected = e.listContext(state.scope).selected;
    const help: Hint[] = [hint('Tab', 'tabs')];
    if (selected) {
        const select = t('ui.hints.select', state.language);
        const toggle = t('ui.hints.toggle', state.language);
        help.push(['↑↓', select, clip(select, 8)], [keys.aliases(context, 'toggle-item'), toggle, clip(toggle, 8)]);
    }
    if (filtered) help.push(hint('Ctrl+G', 'clear_filters', 'clear_filters_short'));
    if (selected) help.push(page);
    help.push(hint(keys.hint(context, 'category'), 'category'));
    if (selected) {
        help.push(hint(keys.hint(context, 'add-item', 'copy-item', 'remove-item'), 'add_copy_remove', 'add_copy_remove_short'));
        if (!filtered) help.push(hint(keys.hint(context, 'move-left', 'move-right'), 'order'));
        help.push(hint(keys.hint(context, 'item-details'), 'item_format', 'format'));
    }
    return { actions, primaryActions, help };
}

/** Give the search field priority, then fit complete controls beside or above it. */
export function catalogSearchRow(state: State, width: number, visibleHelp: readonly Paint[]): { spans: Paint[]; remaining: Hint[] } | null {
    const e = state.editor;
    if (e.picker?.instances || state.form || (state.input && state.input.kind !== 'search') || (!e.inDraftView && !e.adding) ||
        e.saveState !== 'idle' || e.packageLocked) return null;

    const tr = (key: string) => t(key, state.language);
    const label = tr('catalog.search.field');
    const fieldWidth = width - displayWidth(label + ' []');
    const field = (value: Paint[]) => [paint(label, true), paint(' ['), ...value, paint(']')];
    if (state.input?.kind === 'search')
        return { spans: field(paintLine(state.inputDisplay(fieldWidth), fieldWidth)), remaining: [] };

    const { category, search, selected } = e.listContext(state.scope);
    const context = state.shortcutContext;
    const keys = e.shortcuts;
    const categoryName = tr('catalog.categories.' + category);
    const categoryKey = keys.hint(context, 'category');
    const shortCategory = clip(categoryName, 8);
    const edit: Hint = [keys.hint(context, 'search'), tr(search ? 'ui.hints.edit' : 'ui.hints.search')];
    const controls: Hint[] = [[categoryKey, categoryName, shortCategory]];
    const visible = new Set(visibleHelp.filter(span => span.bold).map(span => span.text));
    if (e.adding) {
        if (search && !visible.has('Ctrl+U')) controls.push(['Ctrl+U', tr('ui.hints.clear')]);
    } else {
        if (e.filtered(state.scope) && !visible.has('Ctrl+G'))
            controls.push(['Ctrl+G', tr('ui.hints.clear_filters'), tr('ui.hints.clear_filters_short')]);
        if (!visible.has(keys.hint(context, 'add-item', 'copy-item', 'remove-item')))
            controls.push([keys.hint(context, 'add-item'), tr('ui.hints.catalog')]);
    }
    const details = keys.hint(context, 'item-details');
    if (selected && !visible.has(details))
        controls.push([details, tr(e.adding ? 'ui.hints.details' : 'ui.hints.item_format'), tr('ui.hints.format')]);

    const placeholder = tr('ui.drawing.type_to_search');
    const value = search || placeholder;
    const separator = ' · ';
    const sideWidth = fieldWidth - displayWidth(separator);
    const editWidth = displayWidth(edit.join(' '));
    const categoryWidth = displayWidth(separator + categoryKey + ' ' + shortCategory);
    const alongsideCategory = sideWidth - editWidth - categoryWidth;
    const preferredWidth = Math.min(displayWidth(value), Math.floor(width / 2));
    const reserve = Math.min(preferredWidth, sideWidth - editWidth, Math.max(displayWidth(placeholder), alongsideCategory));
    const side = shortcuts([edit, ...controls], sideWidth - reserve, 2);
    const valueWidth = side.length ? sideWidth - displayWidth(side.map(span => span.text).join('')) : fieldWidth;
    const sideKeys = new Set(side.filter(span => span.bold).map(span => span.text));
    return {
        spans: [...field([paint(clip(value, valueWidth))]), ...(side.length ? [paint(separator), ...side] : [])],
        remaining: controls.filter(([key]) => !sideKeys.has(key)),
    };
}

export function notice(state: State, width: number): Paint[] {
    const e = state.editor;
    const tr = (key: string) => t(key, state.language);
    const messageKey = state.localized.message?.key;
    const message = messageKey === 'editor.readback_project_changed' && !e.profileDecision
        ? '' : renderMessage(state.localized.message ?? state.message, state.language);
    if (messageKey === 'editor.still_unknown' || messageKey === 'editor.saved' ||
        messageKey === 'editor.not_committed' || messageKey === 'editor.conflict') return [paint(message, true)];
    if (e.saveState === 'unknown') return [paint(tr('editor.save_unconfirmed'), true)];
    const reviewed = !state.input && (e.inDraftView || e.adding || e.sources?.page === 'actions' && !e.changeReview)
        ? reviewedSaveNotice(e, state.language) : '';
    if (reviewed) return [paint(reviewed, true)];
    if (e.sources || e.profiles || e.reuse || e.changeReview) return [];
    if (e.quick) return message ? paintLine({ text: message }, width) : [];
    const localized = state.localized.message;
    if (localized?.key === 'shortcuts.preset-expanded' && typeof localized.params.key === 'string')
        return paintLine(hintLine(localized.key, state.language, { key: localized.params.key }), width);
    if (isColorResult(messageKey)) {
        const result = state.input ? null : colorResultNotice(e, messageKey, state.shortcutContext, state.language);
        if (result) return paintLine(result, width);
    } else if (message) return [paint(message, true)];
    const decorationNotice = itemDecorationNotice(state);
    if (e.review) return paintLine(importShortcutHelp(e.review, e.shortcuts, state.language), width);
    if (e.packages || e.taskViewer) return [];
    if (state.input?.kind === 'category') return [paint(tr('catalog.search.choose_category'))];
    if ((!e.inDraftView && !e.adding) || e.guidanceScroll !== null || e.explanation) return [];
    if (e.detail) {
        const prefix = tr('ui.drawing.item_format');
        if (state.input && decorationNotice) return [paint(decorationNotice)];
        const back = shortcuts([['Ctrl+G', tr('ui.hints.back')]], width - displayWidth(prefix));
        return [paint(prefix), ...back, ...(decorationNotice ? [paint(' · ' + decorationNotice)] : [])];
    }
    return e.page === 'layout' ? paintLine(layoutFormNotice(state) ?? { text: tr('ui.drawing.explicit_rows_priority_width') }, width) : [];
}
