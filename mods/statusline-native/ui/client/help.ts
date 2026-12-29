import type { View } from '../../lib/session.ts';
import { canEdit, preferenceChanged, preferenceForKey } from '../../lib/preferences.ts';
import { draftContextLine } from '../../lib/client/draft-context.ts';
import { clip, contentColumns, dimensions, displayWidth, headerColumns } from '../layout.ts';
import { shortcutRows } from '../components/shortcuts.ts';
import type { Shortcut } from '../components/shortcuts.ts';
import { translatedShortcuts, noticeShortcuts } from '../../lib/i18n/presentation.ts';

import { settingRows, shortcutContext } from '../../lib/client/settings.ts';
import { settingActionKey } from '../../lib/editor/settings.ts';
import { canAcceptImport, reviewShortcutContext } from '../../lib/editor/import-review.ts';
import { automaticRowBoundary, itemDecorationKind } from '../../lib/editor/forms.ts';
import { groupControls } from '../../lib/editor/group-manager.ts';
import { alignmentControls } from '../../lib/editor/alignment-manager.ts';
import { colorControls } from '../../lib/editor/color-manager.ts';
import { CHOOSE_ICON } from '../../lib/editor/icon-picker.ts';
import { inspectItemKey } from '../../lib/editor/component-detail.ts';
import { packageCanPause, packageControls } from '../../lib/editor/package-manager.ts';
import { packageView } from '../../lib/editor/package-view.ts';
import { diagnosisControls } from '../../lib/editor/diagnosis-view.ts';
import { profileControls, targetLabel } from '../../lib/editor/profile-manager.ts';
import { sourceCanPause, sourcesControls } from '../../lib/editor/source-manager.ts';
import { searchDetailsKey, usesFullEditorBody } from '../../lib/editor/navigation.ts';
import { quickAction, quickAdjusts, quickContext, quickKeys } from '../../lib/editor/quick-setup.ts';
import { previewRowBinding } from '../../lib/editor/preview-view.ts';
import type { ShortcutContext } from '../../lib/editor/shortcut-map.ts';
import { t } from '../../lib/i18n/index.ts';

const focus: Shortcut = { key: 'Esc', label: 'focus', optional: 6 };

/** Advertise only the controls available in the current editor state. */
export function editorShortcuts(view: View, packageWidth?: number, previewVisible = true): Shortcut[][] {
  const e = view.editor;
  if (!e) return [[focus]];
  const keys = e.shortcuts;
  const pauseHint = (context: 'sources' | 'packages', paused?: boolean): Shortcut => ({
    key: keys.hint(context, 'pause-progress'), label: paused ? 'resume' : 'pause',
    labelKey: paused ? 'ui.refresh.resume' : 'ui.refresh.pause',
  });
  const narrowNextRow = (context: ShortcutContext): Shortcut[] => {
    if (!previewVisible || !packageWidth || packageWidth >= 48 || view.input || view.busy || view.previewBusy || view.previewError) return [];
    const key = previewRowBinding(e, view.preview, context);
    return key ? [{ key, label: t('preview.next_row_hint', view.language, { key: '' }).trim(), retainLabel: true }] : [];
  };
  const inspectKey = !view.input ? inspectItemKey(e) : null;
  const inspect: Shortcut[] = inspectKey ? [{ key: inspectKey, label: 'full target', labelKey: 'component_detail.inspect_shortcut', short: 'details' }] : [];
  if (view.preferenceReload) return [[{ key: '↑↓', label: 'select' }, { key: 'Enter', label: 'confirm' }, { key: 'Ctrl+G', label: 'cancel' }]];
  if (e.itemInspection) return [[{ key: 'Ctrl+G', label: 'back' }, focus], [{ key: '↑↓ PgUp/PgDn', label: 'scroll' }]];
  if (e.changeReview?.input || e.reuse?.page === 'path') return [
    [{ key: 'Enter', label: e.changeReview ? 'export new file' : 'read file' }, { key: 'Ctrl+G', label: 'back' }, focus],
    [{ key: '←→ Home/End', label: 'edit', optional: 10 }, { key: 'Ctrl+U', label: 'clear', optional: 11 },
      ...(e.changeReview?.message || e.reuse?.message ? [{ key: 'PgUp/PgDn', label: 'scroll' }] : [])],
  ];
  if (e.changeReview?.kind === 'structure') return [
    [{ key: keys.hint('repair', 'accept-repair'), label: 'accept draft', short: 'accept' }, { key: 'Ctrl+G', label: 'back' }, focus],
    [{ key: 'Enter', label: 'details' }, { key: '↑↓ PgUp/PgDn', label: 'scroll' }],
  ];
  if (e.changeReview?.confirm) return [
    [{ key: 'Enter', label: 'confirm' }, { key: 'Ctrl+G', label: 'cancel' }, focus], [{ key: '↑↓ PgUp/PgDn', label: 'scroll' }],
  ];
  if (e.changeReview) return [
    [{ key: keys.hint('history', 'close-history') + '/Ctrl+G', label: 'back' }, focus],
    [{ key: '↑↓', label: 'section' }, { key: 'PgUp/PgDn', label: 'scroll' }],
  ];
  if (e.reuse) return [[{key:'Ctrl+G',label:'back'},focus],[{key:'↑↓ PgUp/PgDn',label:'scroll'}]];
  if (e.packages) {
    if (e.packages.input) return [[{ key: 'Enter', label: e.packages.editing === 'export_path' ? 'export new file' : 'accept' },
      { key: 'Ctrl+G', label: 'back' }, focus], [{ key: '←→ Home/End', label: 'edit', optional: 10 },
      { key: 'Ctrl+U', label: 'clear', optional: 11 }, ...(e.packages.message ? [{ key: 'PgUp/PgDn', label: 'scroll' }] : [])]];
    const packages = { ...e.packages };
    // The footer determines body height. Package selection only needs the wrapped width.
    if (packageWidth !== undefined) packageView(packages, view.language ?? 'en', packageWidth, 1, keys);
    const { pick, pickLabel, refresh, reload, cancel, scroll } = packageControls(packages);
    const actions: Shortcut[] = [
      ...(pick ? [{ key: 'Enter', label: pickLabel }] : []),
      { key: keys.hint('packages', 'close-packages') + '/Ctrl+G', label: e.packages.mode === 'status' ? 'close' : 'back' },
    ];
    if (refresh) actions.push({ key: keys.hint('packages', 'refresh-package'), label: 'reload',
      labelKey: 'ui.refresh.read_now', short: 'reload' });
    if (packageCanPause(packages)) actions.push(pauseHint('packages', packages.paused));
    actions.push(focus);
    const navigation: Shortcut[] = pick || scroll
      ? [{ key: '↑↓', label: pick ? 'select' : 'scroll' }, { key: 'PgUp/PgDn', label: 'page', optional: 9 }] : [];
    if (reload) navigation.push({ key: keys.hint('packages', 'reload-packages'), label: 'reload', optional: 8 });
    if (cancel) navigation.push({ key: keys.hint('packages', 'cancel-package-review'), label: 'cancel' });
    return [actions, navigation];
  }
  if (view.busy) return [[focus]];
  if (e.colors) {
    const { apply, enter } = colorControls(e);
    const action = enter ? { key: 'Enter', label: enter, short: enter === 'choose_candidate' ? 'choose' : enter } : null;
    return [
      [...(apply ? [{ key: keys.hint('colors', 'apply-color'), label: 'accept draft', short: 'to draft' }] : []),
        ...(e.colors.input && action ? [action] : []), { key:'Ctrl+G', label:'back' }, focus],
      e.colors.input ? [{key:'←→ Home/End', label:'edit'}, {key:'Ctrl+U', label:'clear', optional: 11}]
        : [...inspect.map(hint => ({ ...hint, optional: 9 })), ...(action ? [action] : []),
          { key: '↑↓', label: 'browse', optional: 7 }, ...narrowNextRow('colors'), { key: 'PgUp/PgDn', label: 'page', optional: 8 }],
    ];
  }
  if (e.iconPicker) return [
    [...(e.saveState === 'idle' ? [{ key: 'Enter', label: 'choose' }] : []), { key: 'Ctrl+G', label: 'back' },
      ...(previewVisible && view.previewError ? [{ key: keys.hint('icon-picker', 'retry-preview'), label: 'reload' }] : []), focus],
    [{ key: '↑↓ PgUp/PgDn', label: 'browse' }, ...narrowNextRow('icon-picker'),
      { key: keys.hint('icon-picker', 'preview-scenario', 'preview-width'), label: 'preview', optional: 9 }],
  ];
  if (e.diagnosis) {
    const { enter, tab, refresh } = diagnosisControls(e.diagnosis);
    if (e.diagnosis.report) return [
      [{ key: 'Ctrl+G', label: 'back' },
        ...(refresh ? [{ key: 'R', label: 'reload', labelKey: 'ui.refresh.read_now', short: 'reload' }] : []),
        ...(tab ? [{ key: 'Tab', label: tab }] : []), focus],
      [{ key: '↑↓ PgUp/PgDn', label: 'scroll' }, { key: 'Home/End', label: 'scroll', optional: 9 }],
    ];
    return [[...(enter ? [{ key: 'Enter', label: enter }] : []), { key: 'Ctrl+G', label: 'back' }, focus],
      e.diagnosis.input ? [{ key: '←→ Home/End', label: 'edit', optional: 10 }, { key: 'Ctrl+U', label: 'clear', optional: 11 }] : [{ key: '↑↓', label: 'select', optional: 7 }]];
  }
  if (e.groupManager || e.alignmentManager) {
    const controls = e.groupManager ? groupControls(e) : alignmentControls(e);
    return [[...(controls.enter ? [{ key: 'Enter', label: t(controls.enter, view.language), short: 'accept' }] : []),
      { key: 'Ctrl+G', label: 'back' }, ...(controls.details ? [{ key: controls.details, label: 'details' }] : []), focus],
      [...(controls.scroll ? [{ key: '↑↓ PgUp/PgDn', label: 'scroll' }] : []),
        ...(controls.select ? [{ key: '↑↓', label: 'select' }] : []), ...(controls.adjust ? [{ key: '←→', label: 'adjust' }] : []),
        ...(e.groupManager ? narrowNextRow('groups') : [])]];
  }
  if (e.sources) {
    const control = sourcesControls(e);
    const actions: Shortcut[] = [{ key: 'Ctrl+G', label: control.back, ...(control.backLabel && { labelKey: control.backLabel }) }];
    if (control.enter) actions.unshift({ key: 'Enter', label: 'select', labelKey: control.enter,
      short: control.enter === 'sources.form_discard' ? 'discard' : control.enter === 'sources.form_keep' ? undefined
        : control.enter === 'sources.form_continue' ? 'edit' : 'select' });
    if (control.reload === 'form') actions.unshift({ key: keys.hint('sources', 'reload-sources'), label: 'reload', labelKey: 'sources.form_read', short: 'reload' });
    if (control.saveDisplay) actions.unshift(e.profileDecision ? { key: control.saveDisplay, label: 'choose save target', labelKey: 'profiles.choose_save_target' }
      : { key: control.saveDisplay, label: 'save', labelKey: 'sources.save_display', short: 'save' });
    if (control.movement === 'fields') actions.push({ key: keys.hint('source-form', 'save-source'), label: 'save', labelKey: 'sources.save', short: 'save' });
    if (sourceCanPause(e)) actions.push(pauseHint('sources', e.sources.paused));
    actions.push(focus);
    const help: Shortcut[] = [];
    if (control.movement === 'select') help.push({ key: '↑↓', label: 'select' });
    if (control.details) help.push({ key: 'Tab', label: 'details' });
    if (control.movement === 'scroll') help.push({ key: '↑↓ PgUp/PgDn', label: 'scroll' });
    if (control.movement === 'fields') help.push({ key: 'Tab/↑↓', label: 'next field' }, { key: '←→', label: 'edit', optional: 10 });
    if (control.page) help.push({ key: '←→', label: 'page' });
    if (control.adjust) help.push({ key: '←→', label: 'adjust' });
    if (control.reload && control.reload !== 'form') help.push({ key: keys.hint('sources', 'reload-sources'), label: 'reload',
      labelKey: control.reload === 'registry' ? 'sources.reload' : 'ui.refresh.read_now', short: 'reload' });
    return [actions, help];
  }
  if (e.profiles) {
    const control = profileControls(e);
    const labels = { next: 'next field', review: 'review', read: 'read file', select: 'select', confirm: 'confirm',
      actions: 'actions', 'open-default': 'open default', return: 'return' };
    const labelKeys = { actions: 'profiles.controls_actions', 'open-default': 'profiles.controls_open_default', return: 'profiles.controls_return' };
    return [[
      ...(control.enter ? [{ key: 'Enter', label: labels[control.enter], labelKey: labelKeys[control.enter as keyof typeof labelKeys] }] : []),
      ...(control.back ? [{ key: 'Ctrl+G', label: 'back' }] : []),
      ...(control.refresh ? [{ key: control.refresh, label: 'reload' }] : []), focus,
    ], [
      ...(control.select ? [{ key: '↑↓', label: 'select' }] : []),
      ...(control.nextField ? [{ key: 'Tab', label: 'next field' }] : []),
      ...(control.path ? [{ key: 'Tab', label: 'path', labelKey: 'profiles.controls_path', short: 'path' }] : []),
      ...(control.input ? [{ key: '←→', label: 'edit', optional: 10 }] : []),
      ...(control.scroll ? [{ key: ['path', 'summary'].includes(e.profiles.page) ? '↑↓ PgUp/PgDn' : 'PgUp/PgDn', label: 'scroll' }] : []),
    ]];
  }
  if (e.quick) {
    const quick = e.quick, language = view.language ?? 'en';
    const browse = quick.step === 'scenario';
    if (quick.stale) return [[{ key: 'Enter', label: 'close' }, { key: 'Ctrl+G', label: 'cancel' }, focus]];
    const { appearance, compare } = quickKeys(e);
    const saving = quick.step === 'review' && quick.selected === 1;
    const label = saving ? quickContext(e, language, 'native').saveAction : t(quickAction(quick), language);
    const short = quick.step === 'review' ? ['to draft', e.profileDecision ? undefined : 'save', undefined, 'back'][quick.selected] : undefined;
    const controls: Shortcut[] = [
      { key: 'Enter', label, short },
      { key: 'Ctrl+G', label: 'cancel' },
      focus,
    ];
    if (view.previewError && (quick.load === 'ready' || quick.compare)) {
      controls.push({ key: keys.hint('quick', 'retry-preview'), label: 'reload' });
    }
    const navigate: Shortcut[] = [{ key: '↑↓', label: 'select' }];
    if (browse) {
      navigate.push({ key: '←→', label: 'group', labelKey: 'quick.group' });
      if (appearance && quick.load !== 'error') navigate.push({ key: appearance, label: 'appearance', labelKey: 'quick.appearance' });
      if (compare) navigate.push({ key: compare, label: 'preview', labelKey: quick.compare ? 'quick.candidate' : 'quick.compare' });
    } else if (quickAdjusts(quick)) navigate.push({ key: '←→', label: 'adjust' });
    const next = narrowNextRow('quick');
    const row = !next.length && !view.previewBusy && !view.previewError && previewRowBinding(e, view.preview, 'quick');
    const previewTools = keys.hint('quick', 'preview-scenario', 'preview-width', ...(row ? ['preview-row'] as const : []));
    return [controls, navigate, [
      { key: 'Tab', label: 'preview' },
      { key: 'PgUp/PgDn', label: 'scroll' },
      ...next,
      ...(!browse ? [{ key: 'Backspace', label: 'back', optional: 7 }] : []),
    ], [{ key: previewTools, label: 'preview', optional: 0 }]];
  }
  if (e.review) {
    const review = e.review, context = reviewShortcutContext(review);
    const reviewActions: Shortcut[] = review.choosing ? [{ key: 'Space', label: 'toggle' }, { key: 'Enter', label: t('ui.hints.review', view.language) }]
      : canAcceptImport(review) ? [{ key: keys.hint(context, 'accept-import'), label: 'accept draft', short: 'accept' }]
        : review.base ? [{ key: keys.hint(context, 'select-import'), label: t('review.select_scope', view.language) }] : [];
    return [
      [...reviewActions, {key: keys.hint(context, 'cancel-import'), label:'cancel review', short:'cancel'}],
      [...(!review.choosing && review.result.changes.length ? [{ key: 'Enter', label: 'details' }] : []),
        ...(review.choosing || review.result.changes.length ? [{ key: '↑↓', label: review.choosing ? 'select' : 'section' }] : []),
        { key: 'PgUp/PgDn', label: review.choosing ? 'page' : 'scroll' }, ...(review.choosing ? [] : [{ key: 'Tab', label: 'preview' }])],
      [{key: keys.hint(context, 'preview-scenario', 'preview-width', 'preview-row'), label:'preview', optional: 0}, focus],
    ];
  }
  if (view.input?.kind === 'category') return [[{key: 'Enter', label: 'accept'}, {key: 'Ctrl+G', label: 'cancel'}, focus],
    [{key: '↑↓', label: 'select'}, {key: 'PgUp/PgDn', label: 'page', optional: 9}]];
  if (e.guidanceScroll !== null || e.explanation) return [[{key:'Ctrl+G', label:'back'}, focus], [{key:'↑↓', label:'scroll'}, {key:'PgUp/PgDn', label:'page'}]];
  if (view.input?.kind === 'search') {
    const details = searchDetailsKey(e, view.input.scope);
    return [[
      { key: '↑↓', label: 'select' },
      { key: 'Tab', label: 'results', labelKey: 'catalog.search.results' },
      ...(details ? [{ key: details, label: e.adding ? 'details' : 'item format', short: 'format' }] : []),
      { key: 'Enter', label: 'keep filter' },
      { key: 'Ctrl+G', label: 'cancel editing', short: 'cancel' },
      { key: 'Ctrl+U', label: 'clear', optional: 11 },
      { key: '←→ Home/End', label: 'edit', optional: 10 },
      { key: 'PgUp/PgDn', label: 'page', optional: 9 },
      { key: 'Backspace/Delete', label: 'delete', short: 'del', optional: 8 },
      focus,
    ]];
  }
  if (view.input) return [[
    { key: 'Enter', label: view.input.kind === 'path' ? view.input.action === 'import' ? 'read file' : 'export new file' : 'accept' },
    { key: 'Ctrl+G', label: 'cancel editing', short: 'cancel' },
    { key: 'Ctrl+U', label: 'clear', optional: 11 },
    { key: 'Backspace/Delete', label: 'delete', short: 'del' },
    { key: '←→ Home/End', label: 'edit', optional: 10 },
    focus,
  ]];
  if (view.uncertain) return [[
    { key: 'K', label: 'check saved state', short: 'check' },
    { key: 'Q', label: 'close (blocked)', short: 'blocked' },
    focus,
  ]];
  const context = shortcutContext(view);
  const retry = e.reviewedSave && e.modified;
  const pendingPreferences = view.preferences.some(preferenceChanged);
  const finish: Shortcut = pendingPreferences
    ? { key: keys.hint(context, 'finish'), label: 'save and review preferences', short: 'review' }
    : { key: keys.hint(context, 'finish'), label: 'save and exit', short: 'finish' };
  const saveActions: Shortcut[] = e.profileDecision ? [
    { key: keys.hint(context, 'save', 'finish'), label: 'choose save target', labelKey: 'profiles.choose_save_target' },
  ] : [
    retry ? { key: keys.hint(context, 'save'), label: 'retry save', labelKey: 'history.retry_save' }
      : { key: keys.hint(context, 'save'), label: 'save and continue', short: 'save' },
    ...(retry && e.inDraftView ? [{ key: keys.hint(context, 'history'), label: 'overwrite details', labelKey: 'history.overwrite_details' }] : []),
    { ...finish, ...(retry ? { optional: 0 } : {}) },
  ];
  if (e.picker) {
    const action = e.pickerAction(e.picker.scope);
    const labels = { add: 'add', enable: 'enable component', disable: 'disable component', 'choose-instance': 'choose instance' };
    const availableLabels = e.picker.instances ? [labels.enable, labels.disable] : Object.values(labels);
    // Moving the highlight must not change the page size when the action label changes.
    const minLabelWidth = Math.max(...availableLabels.map(label =>
      displayWidth(t('ui.hints.' + label.replaceAll(' ', '_'), view.language, {}, label))));
    const activate = action ? [{ key: 'Enter/Space', label: labels[action], minLabelWidth }] : [];
    const back = { key: keys.hint('picker', 'close-picker') + '/Ctrl+G', label: 'back' };
    const save = saveActions.map(hint => ({ ...hint, optional: 0 }));
    const history: Shortcut[] = [
      { key: keys.hint('picker', 'undo'), label: 'undo', optional: 14 },
      { key: keys.hint('picker', 'redo'), label: 'redo', optional: 14 },
    ];
    const navigation: Shortcut[] = [{ key: '↑↓', label: 'select' }, ...history, { key: 'PgUp/PgDn', label: 'page', optional: 9 }];
    if (e.picker.instances) return [
      [...activate, back, focus],
      [...navigation, { key: 'Home/End', label: 'select', optional: 9 }, ...save],
    ];
    const selected = e.picker.selected;
    return [
    [...activate, back, focus],
    [...(selected ? navigation : history), {key:keys.hint('picker','search'),label:'search',optional:9},
      {key:keys.hint('picker','category'),label:'category',optional:13}, {key:'Ctrl+U',label:'clear',optional:11},
      ...(selected ? [{key:keys.hint('picker','item-details'),label:'details',optional:12}] : []),
      ...save],
    ];
  }
  const actions: Shortcut[] = [
    ...saveActions,
    { key: keys.hint(context, 'close'), label: 'close' },
    // The same action is always available in Settings. Keep primary list commands legible at 32×12.
    ...(!e.detail ? [{ key: keys.hint(context, 'quick-setup'), label: 'quick setup', short: 'browse', optional: 12 }] : []),
    { key: keys.hint(context, 'retry-preview'), label: 'preview', optional: 4 },
    focus,
  ];
  const compactDraft = packageWidth !== undefined && packageWidth < 48 && !!(e.baseline.configuration || e.profileDecision);
  const contextual: Shortcut[] = [{ key: 'Tab', label: 'tabs', ...(compactDraft ? { optional: 14 } : {}) }];
  if (context === 'list') {
    const scope = e.page === 'main' ? 'main' : 'subagent';
    const filtered = e.filtered(scope), selected = e.listContext(scope).selected;
    if (selected) contextual.push({ key: '↑↓', label: 'select' }, { key: keys.aliases(context, 'toggle-item'), label: 'toggle' });
    if (filtered) contextual.push({ key: 'Ctrl+G', label: 'clear filters', short: 'clear filters short' });
    contextual.push(
      { key: keys.hint(context, 'search'), label: 'search', ...(compactDraft ? { optional: 15 } : {}) },
      { key: keys.hint(context, 'category'), label: 'category', optional: 9 },
    );
    contextual.push({ key: keys.hint(context, 'add-item'), label: filtered ? 'catalog' : 'add', short: 'add' });
    if (selected) {
      contextual.push({ key: keys.hint(context, 'copy-item', 'remove-item'), label: 'copy/remove', short: 'copy/rm', optional: 8 });
      if (!filtered) contextual.push({ key: keys.hint(context, 'move-left', 'move-right'), label: 'order', optional: 7 });
      contextual.push({ key: keys.hint(context, 'item-details'), label: 'item format', short: 'format' });
    }
  } else {
    contextual.push({ key: '↑↓', label: 'select' });
    const decoration = e.detail && itemDecorationKind(e.setting);
    const setting = e.page === 'settings' && !e.detail ? settingRows(view).find(row => row.key === e.setting) : undefined;
    if (context === 'host-settings' && e.setting.startsWith('host-')) {
      contextual.push({ key: keys.hint(context, 'reload'), label: 'reload preference', short: 'reload pref' });
      const preference = preferenceForKey(view.preferences, e.setting);
      if (preference && canEdit(preference)) {
        const kind = preference.row.kind;
        if (kind === 'text') contextual.push({ key: 'Enter', label: 'edit' });
        else if (kind === 'number') contextual.push({ key: '←→', label: 'adjust', optional: 8 }, { key: 'Enter', label: 'edit' });
        else contextual.push({ key: '←→/Enter', label: kind === 'boolean' ? 'toggle' : 'adjust' });
      }
    } else if (setting?.action) {
      contextual.push({ key: 'Enter', label: setting.action, labelKey: settingActionKey(setting.action) });
      const adjustment = setting.action === 'toggle' ? 'toggle' : 'adjust';
      if (setting.adjustable) contextual.push({ key: '←→', label: adjustment, labelKey: settingActionKey(adjustment), optional: 8 });
    } else if (e.setting === CHOOSE_ICON) contextual.push({ key: 'Enter', label: 'choose' });
    else if (e.detail && ['item-explain', 'item-guidance', 'diagnose-file', 'reuse-style'].includes(e.setting)) {
      contextual.push({ key: 'Enter', label: 'details' });
    } else if (automaticRowBoundary(view)) contextual.push({ key: 'Enter', label: 'review layout' });
    else if (decoration === 'preset') contextual.push({ key: '←→/Enter', label: 'switch preset', short: 'adjust' });
    else {
      if (decoration !== 'custom') contextual.push({ key: '←→', label: 'adjust', optional: 8 });
      contextual.push({ key: 'Enter', label: 'edit' });
    }
    contextual.push(...inspect);
    if (e.detail) contextual.push({ key: 'Ctrl+G', label: 'back' });
    else if (e.page === 'settings') {
      contextual.push({ key: keys.hint(context, 'show-host-preferences'), label: (e.advanced ? 'hide' : 'show') + ' preferences', short: (e.advanced ? 'hide' : 'show') + ' prefs' });
      if (e.advanced) contextual.push({ key: keys.hint(context, 'apply-host-preferences'), label: 'apply separately', short: 'apply' });
      if (context !== 'host-settings' || !e.setting.startsWith('host-'))
        contextual.push({ key: keys.hint(context, 'reload'), label: 'reload display', optional: 5 });
    }
  }
  if (view.error && e.page !== 'settings') actions.splice(actions.length - 1, 0, { key: keys.hint(context, 'reload'), label: 'reload', optional: 5 });
  const next = narrowNextRow(context);
  contextual.push(...next);
  const tools: Shortcut[] = [
    {key: 'PgUp/PgDn', label:'page', optional: 10},
    {key: keys.hint(context,'undo'),label:'undo',optional:1},
    {key: keys.hint(context,'redo'),label:'redo',optional:2}, ...(!retry ? [{key: keys.hint(context,'history'),label:'changes',optional:3}] : []),
    { key: keys.hint(context, 'preview-scenario', 'preview-width', ...(next.length ? [] : ['preview-row'] as const)), label: 'preview', optional: 0 },
  ];
  if (retry || e.profileDecision || noticeShortcuts(view).length) {
    // A clipped notice leaves its save, discard and apply instructions to the footer.
    // Drop navigation before shortening those action labels on small panes.
    for (const hint of contextual) {
      const keep = e.profileDecision && ['add', 'catalog', 'item format'].includes(hint.label);
      if (hint.optional === undefined && hint.label !== 'apply separately' && !keep) hint.optional = 14;
    }
  }
  return [actions, contextual, tools];
}

/** Share footer and viewport budgets between drawing and keyboard paging. */
export function editorLayout(view: View, columns: number, rows: number) {
  const e = view.editor;
  const hostField = !view.preferenceReload && !view.input && e?.page === 'settings' && e.advanced && !e.detail && e.setting.startsWith('host-');
  const compactHostBody = hostField && (columns < 48 || rows < 16);
  const fullBody = !!view.preferenceReload || compactHostBody || !!e && usesFullEditorBody(e, rows);
  // A required hint must still fit when its translated label alone is long.
  let groups = translatedShortcuts(editorShortcuts(view, contentColumns(columns, rows), !fullBody), view.language).map(group => group.map(hint => {
    const room = columns - displayWidth(hint.key) - 1;
    const short = hint.short ?? hint.label;
    return hint.optional === undefined && displayWidth(short) > room ? { ...hint, short: clip(short, room) } : hint;
  }));
  const framed = columns >= 64 && rows >= 20;
  const language = view.language ?? 'en';
  const titleWidth = headerColumns(columns, rows, language);
  const title = t('native.ui.client.draw.configure_status_line', language);
  const name = e?.baseline.configuration?.profile_name ?? t('profiles.user', language);
  const retainedTarget = e?.inDraftView && (e.profileDecision
    ? displayWidth('* ' + targetLabel(e, language)) > titleWidth
    : !!e.baseline.configuration && (columns < 48 || displayWidth(title + ' * · ' + t('native.draft.target', language, { name })) > titleWidth))
    ? draftContextLine(view, columns) : '';
  const retainedRows = Number(Boolean(retainedTarget));
  // Keep the header, section edges, filter/selection and one preview row.
  const reservedBody = compactHostBody ? 7 : framed || e?.colors ? 10 : hostField ? 9 : 8;
  const limit = Math.max(1, rows - reservedBody - retainedRows);
  let footer = shortcutRows(groups, columns);
  if (footer.length > limit) footer = shortcutRows(groups, columns, true);
  const optional = [...new Set(groups.flatMap(group => group.flatMap(hint => hint.optional === undefined ? [] : [hint.optional])))].sort((a, b) => a - b);
  for (const rank of optional) {
    if (footer.length <= limit) break;
    groups = groups.map(group => group.filter(hint => hint.optional !== rank));
    footer = shortcutRows(groups, columns, true);
  }
  // Translated action labels can remain longer than the available footer even
  // after optional hints are removed. Keep the keys and their group order while
  // shortening only labels, so content and a real preview row retain their space.
  for (let cells = 8; footer.length > limit && cells >= 1; cells--) {
    const bounded = groups.map(group => group.map(hint => ({
      key: hint.key, label: hint.retainLabel ? hint.short ?? hint.label : clip(hint.short ?? hint.label, cells),
      ...(hint.minLabelWidth !== undefined && { minLabelWidth: Math.min(cells, hint.minLabelWidth) }),
    })));
    footer = shortcutRows(bounded, columns);
  }
  const componentPage = !!e && (e.explanation !== null || e.guidanceScroll !== null || e.colors?.key.startsWith('item:') || e.iconPicker);
  const layout = dimensions(columns, rows, footer.length + retainedRows, fullBody, !fullBody && !componentPage && !e?.quick);
  const hostRows = hostField ? Math.min(3, layout.bodyRows - 1) : 0;
  return { ...layout, footerRows: footer.length, footer, hostRows, retainedTarget, ...(hostRows && {
    formHeight: layout.bodyRows - hostRows,
    tableHeading: false, showSummary: false,
  }) };
}
