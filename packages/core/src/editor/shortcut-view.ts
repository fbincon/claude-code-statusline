import { isLocalizedText, renderMessage, t, text, type Language, type LocalizedText } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import { editorLineSpans, hintLine, joinEditorLines, sectionDivider, wrapEditorHints, type EditorLine } from './hints.js';
import { formWindow } from './navigation.js';
import { matchText, normalize } from './search.js';
import {
  SHORTCUT_GROUPS, listedShortcut, reservedNativeKeys, shortcutConflict, shortcutContexts,
  shortcutHint, shortcutKeys, shortcutKeyLabel, shortcutLayerLabel, shortcutLayerValue, shortcutTokens,
  type EditorSurface, type ShortcutAction, type ShortcutBindings, type ShortcutConflict, type ShortcutScope,
} from './shortcut-map.js';
import { scopeLabel, shortcutPage, shortcutReviewPage, type ShortcutReviewRow } from './shortcut-review.js';
import type { EditorShortcuts } from './shortcut-settings.js';
import { prefixedInputView } from './text-input.js';
import { wrapText } from './text.js';

const firstActions: Partial<Record<string, readonly ShortcutAction[]>> = {
  editor: ['save', 'finish', 'close', 'undo', 'redo', 'history'],
  components: ['toggle-item', 'search', 'category', 'item-details'],
};
export const actions = Object.entries(SHORTCUT_GROUPS).flatMap(([group, entries]) => {
  const first = firstActions[group] ?? [];
  return [...first, ...entries.filter(action => !first.includes(action))].map(key => ({
    group, key, presets: { terminal: listedShortcut('terminal', key, {}), native: listedShortcut('native', key, {}) },
  }));
});
const actionAliases: Partial<Record<ShortcutAction, readonly string[]>> = {
  'add-item': ['ui.hints.catalog'],
  'item-details': ['ui.drawing.item_format'],
  history: ['history.title'],
  'quick-setup': ['quick.title'],
  groups: ['composition.groups.title'],
  profiles: ['profiles.title'],
  sources: ['sources.title'],
};
export const commands = ['save', 'restore-all', 'reload'] as const;
const surfaces = ['terminal', 'native'] as const;
const widestPreset = Math.max(...actions.flatMap(({ presets }) => surfaces.map(surface => displayWidth(presets[surface]))));
const customKeyWidth = displayWidth('Ctrl+A');

const actionMessage = (action: ShortcutAction) => text('shortcuts.action.' + action);

export function matchingActions(editor: EditorShortcuts, language: Language): typeof actions {
  const panel = editor.panel!;
  const { scope } = panel;
  const rows = scope === 'shared' ? actions : actions.filter(row => row.presets[scope]);
  const query = (panel.filter?.input.value ?? panel.query).trim();
  if (!query) return rows;
  const keyQuery = normalize(query.replace(/\s*\+\s*/gu, '+')).characters.join('');
  const keyMatches = (token: string | null | undefined) => !!token &&
    (token.toLowerCase() === keyQuery || shortcutKeyLabel(token) === keyQuery ||
     token === 'Ctrl+/' && keyQuery === 'ctrl+_');
  const searchable = scope === 'shared' ? surfaces : [scope];
  const versions = editor.modified ? [editor.snapshot.bindings, panel.draft] : [editor.snapshot.bindings];
  return rows.filter(action => {
    const { key } = action;
    if (matchText(key, query) || matchText(renderMessage(actionMessage(key), language), query) ||
        actionAliases[key]?.some(alias => matchText(t(alias, language), query))) return true;
    return versions.some(bindings => keyMatches(shortcutLayerValue(bindings, scope, key))) ||
      searchable.some(surface => shortcutTokens(surface, key, {}).some(keyMatches) ||
        versions.some(bindings => shortcutTokens(surface, key, bindings).some(keyMatches)));
  });
}

export function matchingSelection(matches: typeof actions, selected: ShortcutAction | null) {
  return matches.find(action => action.key === selected) ?? matches[0];
}

function conflictMessage(conflict: ShortcutConflict): LocalizedText {
  return text('shortcuts.conflict', { key: shortcutKeyLabel(conflict.key), first: actionMessage(conflict.first), second: actionMessage(conflict.second), editor: text('shortcuts.' + conflict.surface) });
}

type PanelAction = (typeof actions)[number];
interface PanelRow extends EditorLine {
  kind?: 'columns' | 'group' | 'detail' | ShortcutReviewRow['kind'];
  selected?: boolean;
  spans?: readonly ShortcutSpan[];
}
interface ShortcutSpan { text: string; kind: 'button' | 'focused' | 'key' | 'hint' | 'text' }

function currentKeys(action: PanelAction, surface: EditorSurface, bindings: ShortcutBindings): string {
  return listedShortcut(surface, action.key, bindings);
}

function primarySurface(action: PanelAction, editor: EditorShortcuts): EditorSurface {
  const scope = editor.panel!.scope;
  if (scope !== 'shared') return scope;
  if (action.presets[editor.surface]) return editor.surface;
  return editor.surface === 'terminal' ? 'native' : 'terminal';
}

function shortcutChanged(action: PanelAction, editor: EditorShortcuts): boolean {
  const active = editor.snapshot.bindings, { scope, draft } = editor.panel!;
  const key = action.key;
  if (scope === 'shared' && active[key] !== draft[key]) return true;
  return surfaces.some(surface => (scope === 'shared' || scope === surface) &&
    (active[surface]?.[key] !== draft[surface]?.[key] || shortcutContexts(surface, key).some(context =>
      shortcutKeys(surface, context, active, key).join(' ') !== shortcutKeys(surface, context, draft, key).join(' '))));
}

function actionDetails(action: PanelAction, editor: EditorShortcuts, language: Language, width: number): PanelRow[] {
  const compact = width < 48;
  const keyText = (key: string) => compact && !key.split(' / ').some(token => token.includes('/'))
    ? key.replaceAll(' / ', '/') : key;
  const active = editor.snapshot.bindings, { scope, draft } = editor.panel!;
  const primary = primarySurface(action, editor);
  if (action.key === 'preview-row') {
    const contextKeys = (bindings: ShortcutBindings) => ({
      general: shortcutHint(primary, 'list', bindings, action.key),
      colors: shortcutHint(primary, 'colors', bindings, action.key),
    });
    const now = contextKeys(active), pending = contextKeys(draft);
    if (now.general !== now.colors || pending.general !== pending.colors) {
      const shown = shortcutChanged(action, editor)
        ? [t('shortcuts.preview-row-context-active', language, now), t('shortcuts.preview-row-context-pending', language, pending)]
        : [t('shortcuts.preview-row-context', language, now)];
      return wrapText(shown, width).map(text => ({ text, kind: 'detail' }));
    }
  }
  if (shortcutChanged(action, editor)) {
    const binding = (key: string, bindings: ShortcutBindings) => {
      const main = keyText(currentKeys(action, primary, bindings));
      if (scope !== 'shared') return t(key, language, { keys: main });
      const all = surfaces.filter(surface => action.presets[surface]).map(surface => ({
        label: t('shortcuts.' + surface + '-short', language), keys: currentKeys(action, surface, bindings),
      }));
      const sides = all.length < 2 || all[0]!.keys === all[1]!.keys ? main : all.map(side => side.label + ' ' + side.keys).join(' · ');
      const detailed = t(key, language, { keys: sides });
      return width >= 48 && displayWidth(detailed) <= width ? detailed : t(key, language, { keys: main });
    };
    const shown = [
      binding('shortcuts.active-binding', active),
      binding('shortcuts.pending-binding', draft),
    ];
    const combined = shown.join(' · ');
    const rows = displayWidth(combined) <= width ? [combined] : wrapText(shown, width);
    return rows.map(text => ({ text, kind: 'detail' }));
  }
  const sides = surfaces.flatMap(surface => action.presets[surface] ? [{
    label: t('shortcuts.' + surface + '-short', language),
    keys: keyText(currentKeys(action, surface, active)) + ' [' + keyText(action.presets[surface]) + ']',
  }] : []);
  const details = compact && sides.length === 2 && sides[0]!.keys === sides[1]!.keys
    ? [sides.map(side => side.label).join('/') + ' ' + sides[0]!.keys]
    : sides.map(side => side.label + ' ' + side.keys);
  const combined = details.join(' · ');
  const lines = displayWidth(combined) <= width ? [combined] : wrapText(details, width);
  return lines.map(text => ({ text, kind: 'detail' }));
}

function toolbarButtons(command: number | null, language: Language, width: number, scope: ShortcutScope): ShortcutSpan[] {
  const labels = (suffix = '') => commands.map(key => {
    const label = key === 'restore-all' && scope !== 'shared' ? 'inherit-all' : key;
    return t('shortcuts.' + label + suffix, language);
  });
  const full = labels();
  // Budget the brackets, inter-button spaces and one focus marker.
  const visible = full.reduce((cells, label) => cells + displayWidth(label) + 3, 0) <= width ? full : labels('-short');
  return visible.map((label, index) => {
    const focused = command === index;
    const prefix = (index ? ' ' : '') + (focused ? '›[' : '[');
    return { text: prefix + label + ']', kind: focused ? 'focused' : 'button' };
  });
}

function shortcutToolbar(
  command: number | null, language: Language, width: number, focusInFooter: boolean, savePending: boolean, scope: ShortcutScope,
): { toolbar: ShortcutSpan[][]; focus: EditorLine } {
  const buttons = toolbarButtons(command, language, width, scope);
  const toActions = savePending ? hintLine('shortcuts.pending-save-help', language, { tab: 'Tab', enter: 'Enter' })
    : hintLine('shortcuts.focus-actions', language, { tab: 'Tab' });
  const toList = hintLine('shortcuts.focus-list', language, { tab: 'Tab' });
  const focus = command === null ? toActions : toList;
  if (focusInFooter) return { toolbar: [buttons], focus };
  const help = hintSpans(focus, width);
  const buttonWidth = displayWidth(buttons.map(button => button.text).join('')) + Number(command === null);
  const inline = buttonWidth + 3 + Math.max(displayWidth(toActions.text), displayWidth(toList.text)) <= width;
  return { toolbar: inline ? [[...buttons, { text: '   ', kind: 'hint' }, ...help]] : [buttons, help], focus };
}

function listHelp(language: Language, columns: number, context: EditorLine): EditorLine[] {
  const select = t('ui.hints.select', language);
  const navigation = (key: string) => joinEditorLines(
    { text: key + ' ' + select, keys: [{ start: 0, end: key.length }] }, ' · ', context,
  );
  const full = navigation('↑↓ PgUp/PgDn Home/End');
  if (displayWidth(full.text) <= columns) return [full];
  const compact = wrapEditorHints(navigation('↑↓'), columns);
  return compact.length <= 2 ? compact : wrapEditorHints(context, columns);
}

const scopeChoices = ['shared', ...surfaces] as const;

function hintSpans(line: EditorLine, width: number): ShortcutSpan[] {
  return editorLineSpans(line, width).map(({ text, bold }) => ({ text, kind: bold ? 'key' : 'hint' }));
}

function spanText(spans: readonly ShortcutSpan[]): string {
  return spans.map(span => span.text).join('');
}

function spanRow(spans: ShortcutSpan[]): PanelRow {
  return { text: spanText(spans), spans };
}

function scopeRow(scope: ShortcutScope, listFocused: boolean, language: Language, width: number,
  change: EditorLine | null, review: EditorLine | null, shortReview: EditorLine | null, search: EditorLine | null,
): { row: PanelRow; footer: EditorLine | null; hasSearch?: boolean } {
  const names: ShortcutSpan[] = scopeChoices.flatMap((choice, index) => {
    const name = scopeLabel(choice, language);
    const active = choice === scope;
    const span: ShortcutSpan = active
      ? { text: (listFocused ? '[› ' : '  [') + name + ']', kind: listFocused ? 'focused' : 'text' }
      : { text: '   ' + name + ' ', kind: 'text' };
    return index ? [{ text: ' ', kind: 'text' }, span] : [span];
  });
  const label = scopeLabel(scope, language);
  const token: ShortcutSpan = { text: listFocused ? '[› ' + label + ']' : '[' + label + ']',
    kind: listFocused ? 'focused' : 'text' };
  const compact: ShortcutSpan[] = [token, { text: ' ' + (scopeChoices.indexOf(scope) + 1) + '/' + scopeChoices.length, kind: 'hint' }];
  const help = change && review ? joinEditorLines(change, ' · ', review) : change ?? review;
  const arrows: ShortcutSpan[] = [{ text: '←', kind: 'key' }, { text: ' ', kind: 'text' },
    token, { text: ' ', kind: 'text' }, { text: '→', kind: 'key' }];
  if (search) {
    const navigation = change ? arrows : compact;
    const available = width - displayWidth(spanText(navigation)) - 2;
    if (available >= Math.min(displayWidth(search.text), 12))
      return { row: spanRow([{ text: clip(search.text, available) + '  ', kind: 'text' }, ...navigation]), footer: review, hasSearch: true };
  }
  const variants = [names, compact, [token]];
  for (const pair of [{ inline: help, footer: null }, { inline: change, footer: review }]) {
    if (pair.footer && shortReview && change) {
      // Use the arrows as the switch affordance before spending a footer line
      // that would displace the active-key heading at 32 × 12.
      for (const label of [pair.footer, shortReview]) {
        const inline = [...arrows, { text: '  ', kind: 'text' as const }, ...hintSpans(label, width)];
        if (displayWidth(spanText(inline)) <= width) return { row: spanRow(inline), footer: null };
      }
    }
    for (const variant of variants) {
      const size = displayWidth(spanText(variant));
      if (!pair.inline && size <= width) return { row: spanRow(variant), footer: pair.footer };
      if (pair.inline && size + 2 + displayWidth(pair.inline.text) <= width)
        return { row: spanRow([...variant, { text: '  ', kind: 'text' }, ...hintSpans(pair.inline, width - size - 2)]), footer: pair.footer };
    }
  }
  const fit = variants.find(candidate => displayWidth(spanText(candidate)) <= width);
  return { row: spanRow(fit ?? [{ ...token, text: clip(token.text, width) }]), footer: help };
}

function shortcutTable(editor: EditorShortcuts, language: Language, width: number, showDefaults: boolean) {
  const option = t('ui.drawing.option', language).trim();
  const current = t('shortcuts.current-key', language).trim();
  const preset = t('shortcuts.default-key', language);
  const alternate = editor.surface === 'native' ? 'terminal' : 'native';
  const otherLabel = t('shortcuts.' + alternate + '-short', language);
  const otherKeyWidth = Math.max(customKeyWidth, ...actions.filter(row => !row.presets[editor.surface])
    .map(row => displayWidth(row.presets[alternate])));
  const keyWidth = Math.max(displayWidth(current), widestPreset, displayWidth(otherLabel) + 1 + otherKeyWidth,
    ...actions.map(action => displayWidth(currentKeys(action, primarySurface(action, editor), editor.snapshot.bindings))));
  const presetWidth = Math.max(displayWidth(preset), widestPreset);
  const optionWidth = Math.max(1, Math.min(44, width - 4 - keyWidth - (showDefaults ? 2 + presetWidth : 0)));
  const pad = (value: string, cells: number) => {
    const visible = clip(value, cells);
    return visible + ' '.repeat(cells - displayWidth(visible));
  };
  const line = (marker: string, label: string, binding: string, defaultBinding: string, staged = false) => {
    const prefix = marker + pad(label, optionWidth) + (staged ? '* ' : '  ');
    return showDefaults ? prefix + pad(binding, keyWidth) + '  ' + defaultBinding : prefix + binding;
  };
  return {
    heading: line('  ', option, current, preset),
    row(action: PanelAction, selected: boolean): PanelRow {
      const surface = primarySurface(action, editor);
      const active = editor.snapshot.bindings;
      const value = currentKeys(action, surface, active) +
        (editor.panel!.scope === 'shared' && surface === alternate ? ' ' + otherLabel : '');
      const staged = shortcutChanged(action, editor);
      return { selected, text: line(selected ? '› ' : '  ', renderMessage(actionMessage(action.key), language), value, action.presets[surface], staged) };
    },
  };
}

function panelSize(editor: EditorShortcuts, columns: number, rows: number) {
  const framed = columns >= 64 && rows >= 20;
  const fullTitle = columns >= 64 && rows >= 18;
  const width = columns - (framed ? 2 : 0) - (editor.surface === 'terminal' ? 2 : 0);
  const height = rows - 1 - (framed ? 2 : 1);
  return { framed, fullTitle, innerWidth: width, height };
}

export function reviewPage(editor: EditorShortcuts, language: Language, columns: number, rows: number, movement?: string) {
  const { innerWidth, height } = panelSize(editor, columns, rows);
  const { review, scope, selected, draft } = editor.panel!;
  return shortcutReviewPage(review!, scope, selected, editor.snapshot.bindings, draft, language,
    innerWidth, height, columns, movement);
}

export function shortcutPanelLayout(editor: EditorShortcuts, language: Language, columns: number, rows: number, matches: PanelAction[]) {
  const panel = editor.panel!;
  const geometry = panelSize(editor, columns, rows);
  const { innerWidth: width, height } = geometry;
  const tr = (key: string, params?: Record<string, unknown>) => t('shortcuts.' + key, language, params);
  const hint = (key: string, keys: Record<string, string>) => hintLine('shortcuts.' + key, language, keys);
  const wrap = (line: EditorLine) => wrapEditorHints(line, columns);
  const paragraphs = (value: string): PanelRow[] => wrapText([value], width).map(text => ({ text }));

  if (panel.review) {
    const page = reviewPage(editor, language, columns, rows);
    const before: PanelRow[] = [...page.header, ...page.rows];
    return { ...geometry, before, bottom: [], listRows: 0, tableHeading: false, toolbar: [], footer: page.footer };
  }
  if (panel.confirm) {
    const { kind, discard } = panel.confirm;
    const footer = wrap(hint('confirm-help', { arrows: '↑↓', enter: 'Enter', back: 'Ctrl+G' }));
    const before = paragraphs(tr(kind === 'close' ? 'confirm-close' : 'confirm-reload'))
      .slice(0, Math.max(0, height - footer.length - 2));
    before.push(
      { text: clip((discard ? '  ' : '› ') + tr('keep'), width), selected: !discard },
      { text: clip((discard ? '› ' : '  ') + tr('discard'), width), selected: discard },
    );
    return { ...geometry, before, bottom: [], listRows: 0, tableHeading: false, toolbar: [], footer };
  }

  const selected = matchingSelection(matches, panel.selected);
  const filtering = panel.filter !== null;
  const future = editor.snapshot.warning?.key === 'shortcuts.future' && !panel.needsReload;
  const conflict = !filtering && !panel.capture && !panel.busy ? shortcutConflict(panel.draft) : null;
  const notice = panel.busy ? text('shortcuts.working')
    : future && !filtering && !panel.capture ? editor.snapshot.warning
    : conflict && !panel.needsReload ? conflictMessage(conflict)
    : panel.message ?? (panel.capture || filtering ? null : editor.snapshot.warning);
  const detail = notice?.key === 'shortcuts.read-failed' ? notice.params.detail : notice;
  const instruction = isLocalizedText(detail) && ['shortcuts.read-busy', 'shortcuts.read-recovery', 'shortcuts.future'].includes(detail.key);
  const messages = notice ? paragraphs(renderMessage(instruction ? detail : notice, language)) : [];
  const details = selected && !filtering ? actionDetails(selected, editor, language, width) : [];
  if (panel.capture && selected) {
    const reserved = reservedNativeKeys(selected.key, panel.scope);
    const captureHelp = reserved.length ? tr('capture-host-help', { keys: reserved.join(', ') }) : tr('capture');
    const footer = wrap(hint('cancel-help', { back: 'Ctrl+G' }));
    const target = panel.scope === 'shared' && selected.presets.terminal && selected.presets.native
      ? scopeLabel('shared', language) : tr('editor-only', { editor: scopeLabel(primarySurface(selected, editor), language) });
    const capacity = height - footer.length;
    const before = [...paragraphs(tr('capture-action', { action: actionMessage(selected.key) })),
      ...paragraphs(target), ...messages, ...paragraphs(captureHelp)].slice(0, capacity);
    const bottom = details.slice(0, capacity - before.length);
    const tips = [tr('capture-tip')];
    if (selected.key === 'preview-scenario') tips.push(tr('paste-tip'));
    for (const tip of tips) {
      const lines = paragraphs(tip);
      if (before.length + bottom.length + lines.length <= capacity) before.push(...lines);
    }
    return { ...geometry, before, bottom, listRows: 0, tableHeading: false, toolbar: [], footer };
  }

  const before: PanelRow[] = [];
  const reviewing = notice?.key === 'shortcuts.conflict' && conflict;
  const tight = height < 14;
  const query = panel.filter?.input.value ?? panel.query;
  const showScope = !filtering && !panel.busy && !(tight && (reviewing || instruction));
  const prefix = tr('filter') + ' ';
  const queryText = query.trim() ? prefix + query : null;
  const compactScope = showScope && tight && queryText !== null;
  const openReview = conflict ? hint('open-conflict', { details: '?' })
    : selected ? hint('open-details', { details: '?' }) : null;
  const listFocused = panel.command === null;
  const changeScope = listFocused ? hint(tight ? 'switch-scope-short' : 'switch-scope', { arrows: tight ? '←→' : '← →' }) : null;
  const shortReview = openReview
    ? { text: '? ' + t(conflict ? 'shortcuts.conflicts' : 'ui.hints.details', language), keys: [{ start: 0, end: 1 }] }
    : null;
  const scope = showScope ? scopeRow(panel.scope, listFocused, language, width, changeScope, openReview, shortReview,
    compactScope && queryText ? { text: queryText } : null) : null;
  if (scope) before.push(scope.row);
  if (panel.filter) before.push(prefixedInputView(prefix, { ...panel.filter.input }, width));
  else if (queryText && !scope?.hasSearch) before.push({ text: clip(queryText, width) });
  if (!matches.length) before.push(...paragraphs(tr('no-matches')));
  const minimumList = matches.length ? 2 : 0; // One action and its group.
  const compactConflict = !!reviewing && tight;
  const focusInFooter = instruction && columns < 48 || compactConflict;
  const { toolbar, focus } = panel.busy || filtering
    ? { toolbar: [], focus: null }
    : shortcutToolbar(panel.command, language, width, focusInFooter, editor.modified && !panel.needsReload && !conflict && !future, panel.scope);
  const backHint = hint(panel.origin && !filtering ? 'return-filter' : 'back-help', { back: 'Ctrl+G' });
  const back = focus && focusInFooter ? joinEditorLines(focus, ' · ', backHint) : backHint;
  let footer: EditorLine[] = [];
  if (filtering) footer = wrap(hint('filter-help', { enter: 'Enter', back: 'Ctrl+G', clear: 'Ctrl+U' }));
  else if (!panel.busy) {
    const commandsFocused = panel.command !== null;
    const context = commandsFocused ? hint('command-help', { arrows: '←→', enter: 'Enter' })
      : !matches.length ? hint('filter-only', { filter: '/' })
      : panel.scope === 'shared' ? hint('list-help', { filter: '/', enter: 'Enter', restore: 'Delete' })
      : hint('override-list-help', { filter: '/', enter: 'Enter', inherit: 'Delete', preset: 'Backspace' });
    const main = joinEditorLines(context, ' · ', back);
    const withScope = (scopeHint: EditorLine | null) => scopeHint ? joinEditorLines(scopeHint, ' · ', main) : main;
    const help = withScope(scope?.footer ?? null);
    const listFooter = (line: EditorLine) => !commandsFocused && matches.length && !instruction
      ? listHelp(language, columns, line) : wrap(line);
    footer = listFooter(help);
    const helpBudget = height - before.length - minimumList - toolbar.length - messages.length - Math.min(2, details.length);
    if (instruction && footer.length > Math.min(2, helpBudget)) footer = wrap(back);
    if (scope?.footer && footer.length > Math.max(listFooter(main).length, helpBudget)) {
      // Keep the editing controls and return hint when translated scope help needs more rows.
      const compactReview = scope.footer.text.includes('?') ? shortReview : null;
      const compact = changeScope && scope.footer.text.includes('←')
        ? compactReview ? joinEditorLines(changeScope, ' · ', compactReview) : changeScope : compactReview;
      const baseline = listFooter(main);
      const candidates = [compact, changeScope, compactReview];
      footer = candidates.map(candidate => wrap(withScope(candidate)))
        .find(candidate => candidate.length <= Math.max(baseline.length, helpBudget)) ?? baseline;
    }
    if (compactConflict && openReview) footer = wrap(joinEditorLines(openReview, ' · ', back));
  }

  const remaining = Math.max(0, height - before.length - minimumList - toolbar.length - footer.length);
  const source = selected && !filtering ? paragraphs(tr('scope-binding', {
    binding: shortcutLayerLabel(panel.draft, panel.scope, selected.key, language),
  })).map((row): PanelRow => ({ ...row, kind: 'detail' })) : [];
  // Reserve the same space for details as selection moves between actions.
  const detailHeight = details.length ? Math.max(editor.modified || width < 90 ? 2 : 1,
    selected?.key === 'preview-row' ? details.length : 0) : 0;
  const messageRows = instruction || reviewing ? remaining : Math.max(0, Math.min(4, remaining - Number(detailHeight > 0)));
  let shownMessages = messages.slice(0, messageRows);
  if (reviewing) {
    const context = (compactConflict ? '' : '? ' + tr('conflicts') + ' · ') + shortcutPage(reviewing.context, language);
    if (messages.length + paragraphs(context).length <= messageRows) {
      shownMessages.push(...paragraphs(context));
    } else if (messages.length > messageRows) {
      // Prefer the two complete action names. The scrollable review always carries every detail.
      const labels = [reviewing.first, reviewing.second].map(action => renderMessage(actionMessage(action), language));
      const title = scopeLabel(reviewing.surface, language) + ' · ' + shortcutKeyLabel(reviewing.key);
      const pair = paragraphs(labels.join(' ↔ '));
      shownMessages = pair.length < messageRows ? [{ text: title }, ...pair] :
        [{ text: title }, { text: reviewing.first }, { text: reviewing.second }].slice(0, messageRows);
    }
  }
  const availableDetails = remaining - shownMessages.length;
  // Keep column names and effective bindings ahead of the optional source line.
  const shortcutDetails = details.length && availableDetails > detailHeight + source.length
    ? [...source, ...details.slice(0, detailHeight)] : details.slice(0, Math.min(detailHeight, availableDetails));
  const detailRows = shortcutDetails.length;
  const tableHeading = matches.length > 0 && availableDetails > detailRows;
  const listRows = minimumList + remaining - shownMessages.length - detailRows - Number(tableHeading);
  const bottom = [...shownMessages, ...shortcutDetails];
  return { ...geometry, before, bottom, listRows, tableHeading, toolbar, footer };
}

export function shortcutPanelView(editor: EditorShortcuts, language: Language, columns: number, rows: number) {
  const panel = editor.panel!;
  const matches = matchingActions(editor, language);
  const { height, before, bottom, listRows, tableHeading, ...geometry } = shortcutPanelLayout(editor, language, columns, rows, matches);
  const width = geometry.innerWidth;
  const body = [...before];
  if (listRows > 0 && matches.length) {
    const table = shortcutTable(editor, language, width, columns >= 80);
    if (tableHeading) body.push({ text: table.heading, kind: 'columns' });
    const selected = matchingSelection(matches, panel.selected)?.key;
    const window = formWindow(matches, selected ?? '', listRows);
    for (const line of window.lines) {
      if (line.index === null) {
        body.push({ text: sectionDivider(t('shortcuts.group.' + line.group, language), width), kind: 'group' });
      } else {
        const action = matches[line.index]!;
        body.push(table.row(action, panel.command === null && action.key === selected));
      }
    }
  }
  const bodyHeight = height - geometry.footer.length;
  return { ...geometry, body, bottom, bodyHeight, bottomOffset: bodyHeight - bottom.length };
}
