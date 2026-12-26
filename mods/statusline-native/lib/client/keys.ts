import { openChanges, changesKey, isDraftHistoryNotice, stepDraftHistory } from '../editor/change-review.ts';
import { openReuse, reuseKey } from '../editor/reuse-manager.ts';
import { packageManager, packageKey } from '../editor/package-manager.ts';
import { packageView } from '../editor/package-view.ts';
import { openDiagnosis, diagnosisKey } from '../editor/diagnosis-view.ts';
import { openColors, colorsKey } from '../editor/color-manager.ts';
import { CHOOSE_ICON, iconPickerKey, openIconPicker } from '../editor/icon-picker.ts';
import { applyPreviewShortcut } from '../editor/preview-settings.ts';
import { openAlignments, alignmentsKey } from '../editor/alignment-manager.ts';
import { openGroups, groupsKey } from '../editor/group-manager.ts';
import { openSources, sourcesKey } from '../editor/source-manager.ts';
import { openExplanation } from '../editor/explanation.ts';
import { componentDetailPage, openItemInspection } from '../editor/component-detail.ts';
import { openEditorQuick, controlQuick, presetDraftResult, quickContext } from '../editor/quick-setup.ts';
import { openProfiles, profilesKey } from '../editor/profile-manager.ts';
import { inputKey } from '../editor/text-input.ts';
import { isUnsupportedShortcut } from '../editor/shortcut-map.ts';
import { cycleEditorPage, EDITOR_PAGES } from '../editor/draft.ts';
import type { NativeKeyEvent } from './messages.ts';
import { setMessage, failureMessage } from '../i18n/messages.ts';
import { text as localizedText } from '../i18n/index.ts';
import type { View } from '../session.ts';
import { settingRows, adjustSetting, shortcutContext } from './settings.ts';
import { formRows, setFormValue, formInputBuffer, formInputLimit } from './forms.ts';
import { canEdit, preferenceChanged, preferenceForKey, specForSetting, validPreferenceValue } from '../preferences.ts';
import { contentColumns, MIN_COLUMNS, MIN_ROWS } from '../../ui/layout.ts';
import { editorLayout } from '../../ui/client/help.ts';
import { formSelection, initialItemSetting, listSelection, pageSelection, searchHandoff } from '../editor/navigation.ts';
import { acceptImport, importReviewCapacity, navigateReview, reviewShortcutContext } from '../editor/import-review.ts';
import type { ShortcutEffect } from '../editor/shortcut-settings.ts';

export type Effect = 'changes' | 'reuse' | 'packages' | 'diagnoseFile' | 'save' | 'finish' | 'close' | 'reload' | 'reloadPreference' | 'reconcile' | 'retry' | 'applyPreferences' | 'transfer' | 'previewBackground' | 'uiLanguage' | 'reviewPreview' | 'explain' | 'profiles' | 'sources' | ShortcutEffect | null;

export function cancelInput(view: View): void {
  const input = view.input, e = view.editor;
  if (!e) return;
  if (e.review) { e.review = null; setMessage(view, 'message', localizedText('review.cancelled')); return; }
  if (e.guidanceScroll !== null) { e.guidanceScroll = null; if(e.adding)e.detail=null; return; }
  if (!input) {
    if (e.detail) {
      const { scope } = e.detail;
      e.detail = null;
      const { search, selected } = e.listContext(scope);
      if (e.filtered(scope) && !e.matches(scope, selected).length) e.filter(scope, search);
    } else if (e.adding) e.closePicker();
    else if (!view.uncertain && (e.page === 'main' || e.page === 'subagents')) {
      e.clearListFilters(e.page === 'main' ? 'main' : 'subagent');
    }
    return;
  }
  if (input.kind === 'search') {
    e.filter(input.scope, input.original);
    e.selectItem(input.scope, input.selected);
  } else if (input.kind === 'numeric') e.cancelNumeric(input.field);
  view.input = null;
}

function ensureLayoutSelection(view: View): void {
  const e = view.editor!;
  if (e.page !== 'layout' || e.detail) return;
  const settings = settingRows(view);
  if (!settings.some(row => row.key === e.setting)) e.setting = settings[0]!.key;
}

/** All transitions are pure; persistence remains in the host hooks module. */
export function handleKey(view: View, event: NativeKeyEvent, columns: number, rows: number): Effect {
  const e = view.editor, key = event.key === 'space' ? ' ' : event.key;
  const shortcut = /^[A-Z]$/.test(key) ? key.toLowerCase() : key;
  const paging = key === 'pageup' || key === 'pagedown';
  if (e) e.setSaveState(view.uncertain ? 'unknown' : view.busy ? 'pending' : 'idle');
  if (!e || view.busy) return null;
  // The shortcut panel can explain these keys. Outside it, direct controls
  // such as Enter and Ctrl+G must also ignore unsupported combinations.
  if (isUnsupportedShortcut(event))
    return e.shortcuts.panel ? e.shortcuts.key(event, view.language ?? 'en', columns, rows, event.shift) : null;
  if (isDraftHistoryNotice(view.localized?.message) && view.localized?.message?.fallback === view.message) view.message = '';
  if (event.overflow && !e.diagnosis?.input) { setMessage(view, 'message', localizedText('input.overflow')); return null; }
  const available = columns >= MIN_COLUMNS && rows >= MIN_ROWS;
  if (!available && !view.input && !e.packages && !event.ctrl && !event.meta && !event.text && shortcut === 'q') return 'close';
  const preferenceReload = view.preferenceReload;
  if (preferenceReload) {
    if (event.meta || event.text) return null;
    if (event.ctrl) {
      if (shortcut === 'g') delete view.preferenceReload;
      return null;
    }
    if (!available) return null;
    if (key === 'up' || key === 'down') preferenceReload.discard = key === 'down';
    if (key !== 'return') return null;
    if (preferenceReload.discard) return 'reloadPreference';
    delete view.preferenceReload;
    return null;
  }
  if (e.shortcuts.panel) return e.shortcuts.key(event, view.language ?? 'en', columns, rows, event.shift);
  if (e.changeReview) {
    const result = changesKey(e, event, view.language ?? 'en', contentColumns(columns, rows), editorLayout(view, columns, rows).bodyRows);
    if (!e.changeReview) ensureLayoutSelection(view);
    if (result === 'adopted' || result === 'target-changed') { view.error = ''; view.message = ''; return null; }
    return result;
  }
  if (e.reuse) return reuseKey(e, event, view.language ?? 'en', contentColumns(columns, rows), editorLayout(view, columns, rows).bodyRows);
  if (e.packages) {
    packageView(e.packages, view.language ?? 'en', contentColumns(columns, rows), editorLayout(view, columns, rows).bodyRows, e.shortcuts);
    return packageKey(e.packages, event, e.shortcuts);
  }
  if (e.packageLocked) {
    setMessage(view, 'message', localizedText('package.ui.editor_locked'));
    return key === 'escape' || event.ctrl && shortcut === 'g' ? 'close' : null;
  }
  if (e.diagnosis) {
    const layout = editorLayout(view, columns, rows);
    return diagnosisKey(e, event, view.language ?? 'en', contentColumns(columns, rows), layout.bodyRows - 1, layout.previewRows);
  }
  if (e.itemInspection) {
    if (event.ctrl && shortcut === 'g' && !event.meta && !event.text) e.itemInspection = null;
    else if (!event.ctrl && !event.meta && !event.text) {
      e.itemInspection.scroll = componentDetailPage(e, view.language ?? 'en', contentColumns(columns, rows),
        editorLayout(view, columns, rows).bodyRows - 1, key).start;
    }
    return null;
  }
  if (!view.input && available && openItemInspection(e, event)) return null;
  if (e.colors) {
    const message = colorsKey(e, event, view.language ?? 'en', contentColumns(columns, rows), editorLayout(view, columns, rows).bodyRows, view.preview);
    if (message) setMessage(view, 'message', message);
    return null;
  }
  if (e.iconPicker) {
    const cancel = event.ctrl ? shortcut === 'g' : key === 'escape';
    if (!available && !cancel) return null;
    if (available && view.previewError && e.shortcuts.action('icon-picker', event) === 'retry-preview') return 'retry';
    const effect = iconPickerKey(e, event, editorLayout(view, columns, rows).bodyRows, view.preview);
    if (effect === 'custom') {
      e.setting = 'item:icon';
      const field = formRows(view).find(row => row.key === e.setting)!;
      view.input = { kind: 'field', key: field.key, buffer: field.value, original: field.value };
    } else if (effect) setMessage(view, 'message', effect);
    return null;
  }
  if (e.alignmentManager || e.groupManager) {
    const language = view.language ?? 'en', width = contentColumns(columns, rows);
    const layout = editorLayout(view, columns, rows);
    return e.alignmentManager ? alignmentsKey(e, event, language, width, layout.bodyRows)
      : groupsKey(e, event, layout.previewRows ? view.preview : null, language, width, layout.bodyRows);
  }
  if (e.sources || e.profiles) {
    const language = view.language ?? 'en';
    const width = contentColumns(columns, rows), height = editorLayout(view, columns, rows).bodyRows;
    return e.sources ? sourcesKey(e, event, language, width, height) : profilesKey(e, event, language, width, height);
  }
  if (event.text && (!view.input || view.input.kind === 'category')) return null;
  if (e.explanation || e.guidanceScroll !== null) {
    if (!event.meta && (event.ctrl ? shortcut === 'g' : e.explanation && key === 'escape')) {
      if (e.explanation) e.explanation = null;
      else cancelInput(view);
      return null;
    }
    if (event.ctrl || event.meta || !['up', 'down', 'pageup', 'pagedown', 'home', 'end'].includes(key)) return null;
    const language = view.language ?? 'en';
    const width = contentColumns(columns, rows);
    const page = componentDetailPage(e, language, width, editorLayout(view, columns, rows).bodyRows - 1, key);
    if (e.explanation) e.explanation.scroll = page.start;
    else e.guidanceScroll = page.start;
    return null;
  }
  const context = e.quick ? 'quick' : e.review ? reviewShortcutContext(e.review) : shortcutContext(view);
  const action = view.input ? null : e.shortcuts.action(context, event);
  if ((e.inDraftView || e.quick || e.review) && applyPreviewShortcut(e, action, view.preview)) return null;
  if ((e.inDraftView || (available && context === 'picker')) && (action === 'undo' || action === 'redo')) {
    if (e.saveState === 'idle') {
      setMessage(view, 'message', stepDraftHistory(e, action === 'redo'));
      ensureLayoutSelection(view);
    }
    return null;
  }
  if (e.inDraftView) {
    if (action === 'history') { openChanges(e); return null; }
    if (action === 'diagnose') { openDiagnosis(e); return null; }
    if (action === 'groups' && !view.uncertain) { openGroups(e); return null; }
    if (action === 'sources') { openSources(e); return 'sources'; }
    if (action === 'profiles' && !view.uncertain) {
      if (e.acceptNumeric()) { openProfiles(e); return 'profiles'; }
      return null;
    }
  }
  if (e.quick) {
    const quick = e.quick;
    const cancel = event.ctrl && !event.meta && shortcut === 'g';
    if (!available && !cancel) return null;
    if (action === 'retry-preview' && view.previewError && (quick.load === 'ready' || quick.compare)) return 'retry';
    const generation = e.mutationGeneration;
    const language = view.language ?? 'en';
    const effect = controlQuick(e, cancel ? 'cancel' : event.ctrl || event.meta ? '' : shortcut, {
      ...quickContext(e, language, 'native'),
      language, width: contentColumns(columns, rows), height: editorLayout(view, columns, rows).bodyRows,
      sharedProjects: e.baseline.configuration?.shared_projects,
    });
    if (effect === 'accepted') {
      setMessage(view, 'message', presetDraftResult(e, localizedText('presets.' + quick.preset), e.mutationGeneration !== generation,
        e.shortcuts.hint(shortcutContext(view), 'save')));
      return null;
    }
    return effect;
  }
  if (action === 'quick-setup' && available && !view.uncertain && e.inDraftView) {
    if (e.acceptNumeric()) e.quick = openEditorQuick(e);
    return null;
  }
  if (event.ctrl && shortcut === 'g') { const reviewing = !!e.review; cancelInput(view); return reviewing ? 'reviewPreview' : null; }
  if (view.uncertain) return event.ctrl || event.meta ? null : shortcut === 'k' ? 'reconcile' : shortcut === 'q' ? 'close' : null;
  if (e.review) {
    if (action === 'accept-import') {
      const result = acceptImport(e, () => e.shortcuts.hint(shortcutContext(view), 'save'));
      if (result) setMessage(view, 'message', result);
      return e.review ? null : 'reviewPreview';
    }
    if (action === 'cancel-import') { cancelInput(view); return 'reviewPreview'; }
    if (event.meta || event.ctrl && !action) return null;
    view.message = '';
    const layout = editorLayout(view, columns, rows);
    const candidate = e.review.result.draft;
    navigateReview(e.review, event.ctrl ? '' : key, view.language ?? 'en', contentColumns(columns, rows),
      importReviewCapacity(e.review, layout.bodyRows - 1), action);
    return e.review.result.draft !== candidate || view.previewError ? 'reviewPreview' : null;
  }
  const handoff = available && view.input?.kind === 'search' ? searchHandoff(e, view.input.scope, event) : null;
  if (handoff) {
    view.input = null;
    view.message = '';
    if (view.localized) delete view.localized.message;
    if (handoff === 'results') return null;
  }
  const input = view.input;
  if (input?.kind === 'category') {
    if (!available || event.ctrl || event.meta) return null;
    view.message = '';
    const categories = e.categories(input.scope);
    if (key === 'return') { e.chooseCategory(input.scope, input.selected); view.input = null; }
    else input.selected = listSelection(categories, input.selected, paging ? editorLayout(view, columns, rows).categoryCapacity : 1,
      key === 'left' ? 'up' : key === 'right' ? 'down' : key);
    return null;
  }
  if (input?.kind === 'field' || input?.kind === 'path') {
    if (!available && input.kind === 'field' && input.key === 'item:icon') return null;
    if (!event.text && key === 'return') {
      if (input.kind === 'path') {
        if (!input.buffer.trim()) { setMessage(view, "message", localizedText("native.lib.client.keys.enter_a_file_path")); return null; }
        e.transferPaths[input.action] = input.buffer;
        e.pendingTransfer = input.action; return 'transfer';
      }
      const field = formRows(view).find((row) => row.key === input.key);
      if (field && !setFormValue(view, field, input.buffer)) return null;
      if (!field) {
        const p = preferenceForKey(view.preferences, input.key);
        if (!p || !canEdit(p)) { setMessage(view, "message", localizedText("native.lib.client.keys.host_row_is_unavailable_or_locked")); return null; }
        const previous = p.value;
        p.value = p.row.kind === 'number' ? Number(input.buffer) : input.buffer;
        if (!validPreferenceValue(p) || (p.row.kind === 'number' && !input.buffer.trim())) {
          p.value = previous; setMessage(view, "message", localizedText("native.lib.client.keys.invalid_host_value")); return null;
        }
        p.result = '';
        delete p.localizedResult;
      }
      view.input = null;
    } else {
      const limit = input.kind === 'path' ? 4096 : formInputLimit(input.key);
      const result = inputKey(input.buffer, input.edit, {...event,key}, limit);
      input.edit = result.state; input.buffer = result.state.value;
      if (result.error) setMessage(view, 'message', localizedText('input.' + result.error, {limit}));
      else { view.message = ''; if (view.localized) delete view.localized.message; }
    }
    return null;
  }
  if (input) {
    if (input.kind === 'search') view.message = '';
    if (!event.text && key === 'return') {
      if (input.kind === 'search' || e.acceptNumeric(input.field)) view.input = null;
    } else {
      const value = input.kind === 'search' ? e.listContext(input.scope).search : e.buffers[input.field];
      const limit = input.kind === 'search' ? 256 : 32;
      const result = inputKey(value, input.edit, input.kind === 'search' && event.text ? event : {...event,key}, limit);
      input.edit = result.state;
      if (input.kind === 'search') {
        if (result.state.value !== value) e.filter(input.scope, result.state.value);
      } else e.setBuffer(input.field, result.state.value);
      if (result.error) setMessage(view, 'message', localizedText('input.' + result.error, {limit}));
      else { view.message = ''; if (view.localized) delete view.localized.message; }
    }
    return null;
  }
  if (action === 'reload' && context === 'host-settings') {
    const spec = specForSetting(e.setting);
    if (spec) {
      const preference = preferenceForKey(view.preferences, e.setting);
      const pending = !!preference && preferenceChanged(preference);
      view.preferenceReload = { id: spec.id, discard: !pending };
      return pending ? null : 'reloadPreference';
    }
  }
  if (action === 'close' || action === 'save' || action === 'finish' || action === 'reload') return action;
  if (action === 'retry-preview') return 'retry';
  const picker = e.picker;
  if (picker && !e.detail) {
    if (action === 'close-picker') { e.closePicker(); return null; }
    if (!event.ctrl && !event.meta && (key === 'return' || key === ' ')) {
      if (available) e.activatePicker(picker.scope);
      return null;
    }
    if (picker.instances) {
      if (available && !event.ctrl && !event.meta && ['up', 'down', 'pageup', 'pagedown', 'home', 'end'].includes(key)) {
        const candidates = e.pickerInstances(picker.scope).map(instance => instance.id);
        const capacity = paging ? editorLayout(view, columns, rows).bodyRows : 1;
        const next = listSelection(candidates, picker.instances.selectedId, capacity, key);
        e.selectPickerInstance(picker.scope, next);
      }
      return null;
    }
  }
  const numberedPage = /^[1-9]$/u.test(key) ? EDITOR_PAGES[Number(key) - 1] : undefined;
  if(!e.detail&&(e.page==='main'||e.page==='subagents')){
    const scope=e.page==='main'?'main':'subagent';
    if(action === 'add-item'){e.openPicker(scope);return null;}
    if(action === 'copy-item' || action === 'remove-item'){
      if(!e.instanceAction(scope,action === 'copy-item' ? 'copy' : 'remove'))
        setMessage(view,'message',e.compositionError);
      return null;
    }
    if(event.ctrl&&!event.meta&&shortcut==='u'){e.filter(scope, '');return null;}
    if (e.adding && (key === 'tab' || numberedPage)) return null;
  }
  if ((action === 'item-details' || handoff === 'item-details') && (e.page === 'main' || e.page === 'subagents')) {
    const scope = e.page === 'main' ? 'main' : 'subagent';
    const { selected } = e.listContext(scope);
    if (selected) {
      e.detail = { scope, id: selected };
      if (e.adding) e.guidanceScroll = 0;
      else e.setting = initialItemSetting(settingRows(view));
    }
    return null;
  }
  if (action === 'category') {
    const scope = e.page === 'main' ? 'main' : 'subagent';
    view.input = {kind: 'category', scope, selected: e.listContext(scope).category};
    return null;
  }
  if (action === 'apply-host-preferences') return 'applyPreferences';
  if (action === 'show-host-preferences') {
    const focus = (view.settingFocus ??= {});
    if (!e.advanced) focus.beforeHost = e.setting;
    e.advanced = !e.advanced;
    const settings = settingRows(view);
    e.setting = settings.find(row => e.advanced ? row.key.startsWith('host-') : row.key === focus.beforeHost)?.key ?? settings[0]!.key;
    if (!e.advanced) delete focus.beforeHost;
    return null;
  }
  if (action === 'search') {
    const scope = e.page === 'main' ? 'main' : 'subagent', { search, selected } = e.listContext(scope);
    view.input = { kind: 'search', scope, original: search, selected };
    return null;
  }
  if (action === 'toggle-item' || action === 'move-left' || action === 'move-right') {
    const scope = e.page === 'main' ? 'main' : 'subagent';
    if (action !== 'toggle-item' && e.filtered(scope)) setMessage(view, 'message', localizedText('catalog.search.order_disabled'));
    else if (!(action === 'toggle-item' ? e.toggle(scope, e.listContext(scope).selected) : e.move(scope, action === 'move-left' ? -1 : 1)))
      setMessage(view, 'message', e.compositionError);
    return null;
  }
  if (event.ctrl || event.meta) return null;
  if (shortcut === 'k') return 'reconcile';
  const page = key === 'tab' ? cycleEditorPage(e.page, event.shift) : numberedPage;
  if (page) {
    const focus = (view.settingFocus ??= {});
    if (!e.detail && (e.page === 'layout' || e.page === 'settings')) focus[e.page] = e.setting;
    e.page = page;
    e.detail = null;
    if (page === 'layout' || page === 'settings') {
      const settings = settingRows(view);
      e.setting = settings.find(row => row.key === focus[page])?.key ?? settings[0]!.key;
    }
    return null;
  }
  if (!available) return null;
  const isSettings = !!e.detail || e.page === 'settings' || e.page === 'layout';
  if (paging || key === 'up' || key === 'down' || key === 'home' || key === 'end') {
    const scope = e.page === 'main' ? 'main' : 'subagent';
    const settings = isSettings ? settingRows(view) : [];
    const keys = isSettings ? settings.map(row => row.key) : e.visible(scope).map(row => row.id);
    const selected = isSettings ? e.setting : e.listContext(scope).selected;
    let index = Math.max(0, keys.indexOf(selected));
    if (key === 'up') index--;
    else if (key === 'down') index++;
    else if (paging) {
      const size = editorLayout(view, columns, rows);
      const delta = key === 'pageup' ? -1 : 1;
      const target = isSettings ? formSelection(settings, selected, size.formHeight, delta)
        : pageSelection(keys, selected, size.itemCapacity, delta);
      index = keys.indexOf(target);
    } else if (key === 'home') index = 0;
    else index = keys.length - 1;
    const next = keys[Math.max(0, Math.min(keys.length - 1, index))] || '';
    if (isSettings) e.setting = next; else e.selectItem(scope, next);
    return null;
  }
  if (!isSettings) return null;
  if (key === 'left' || key === 'right') {
    adjustSetting(view, key === 'left' ? -1 : 1);
    return e.setting === 'preview-background' ? 'previewBackground' : e.setting === 'ui-language' ? 'uiLanguage' : null;
  } else if (key === 'return' || key === ' ') {
    if (e.setting === 'keyboard-shortcuts') { e.shortcuts.open(); return null; }
    if(e.setting==='change-history'){openChanges(e);return null;}
    else if(e.setting==='reuse-style'||e.setting==='reuse-groups'){openReuse(e,e.setting==='reuse-style'?'style':'groups');return null;}
    else if(e.setting==='diagnose-file'){openDiagnosis(e);return null;}
    else if(openColors(e,e.setting))return null;
    else if (e.setting === CHOOSE_ICON) { if (openIconPicker(e)) view.message = ''; return null; }
    else if (e.setting === 'row-alignment') { openAlignments(e); return null; }
    else if (e.setting === 'component-groups') { openGroups(e); return null; }
    else if (e.setting === 'sources') {openSources(e);return 'sources';}
    else if (e.setting === 'package-management') {e.packages=packageManager();return 'packages';}
    else if (e.setting === 'profiles') { if (e.acceptNumeric()) { openProfiles(e); return 'profiles'; } }
    else if (e.setting === 'quick-setup') { if (e.acceptNumeric()) e.quick = openEditorQuick(e); }
    else if(e.setting==='item-explain' && e.detail) { e.explanation=openExplanation(e.detail.scope,e.detail.id); return 'explain'; }
    else if (e.setting === 'item-guidance') e.guidanceScroll = 0;
    else if (e.setting === 'import-file' || e.setting === 'export-file') {
      const action = e.setting === 'import-file' ? 'import' : 'export';
      view.input = { kind: 'path', action, buffer: e.transferPaths[action] };
    } else if (e.setting === 'padding' || e.setting === 'refresh_interval') {
      view.input = {kind:'numeric',field:e.setting}; e.activeNumeric = e.setting;
    } else {
      const field = formRows(view).find((row) => row.key === e.setting);
      const p = preferenceForKey(view.preferences, e.setting);
      if (field && (field.spec.kind === 'integer' || field.spec.kind === 'text')) {
        const buffer = formInputBuffer(field);
        view.input = {kind:'field',key:field.key,buffer,original:buffer};
      }
      else if (p && canEdit(p) && (p.row.kind === 'text' || p.row.kind === 'number')) view.input = {kind:'field',key:e.setting,buffer:String(p.value),original:String(p.value)};
      else adjustSetting(view, 1);
    }
    return e.setting === 'preview-background' ? 'previewBackground' : e.setting === 'ui-language' ? 'uiLanguage' : null;
  }
  return null;
}
