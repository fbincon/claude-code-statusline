import { EDITOR_SHORTCUTS_SCHEMA_VERSION, type EditorShortcutsResult } from '../contracts/ui.js';
import { isLocalizedText, renderMessage, t, text, type Language, type LocalizedText } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import { BackendError } from './backend.js';
import {
  SHORTCUT_GROUPS, canAssignKey, isNativeReservedKey, keyToken, listedShortcut, reservedNativeKeys,
  resolveShortcut, shortcutAliases, shortcutConflict, shortcutHint, shortcutKeyLabel,
  type EditorSurface, type ShortcutAction, type ShortcutBindings, type ShortcutConflict, type ShortcutContext,
} from './shortcut-map.js';
import { matchText } from './search.js';
import { formSelection, formWindow } from './navigation.js';
import { inputKey, prefixedInputView, textInput, type TextInput, type TextKey } from './text-input.js';
import { wrapText } from './text.js';
import { editorLineSpans, hintLine, joinEditorLines, sectionDivider, wrapEditorHints, type EditorLine } from './hints.js';

export type ShortcutEffect = 'read-shortcuts' | 'save-shortcuts';
export const SHORTCUT_PANEL_MIN_COLUMNS = 32;
export const SHORTCUT_PANEL_MIN_ROWS = 12;

export function shortcutPanelFits(columns: number, rows: number): boolean {
  return columns >= SHORTCUT_PANEL_MIN_COLUMNS && rows >= SHORTCUT_PANEL_MIN_ROWS;
}

type Request = (operation: 'read_editor_shortcuts' | 'set_editor_shortcuts', payload?: unknown) => Promise<EditorShortcutsResult>;
const firstActions: Partial<Record<string, readonly ShortcutAction[]>> = {
  editor: ['save', 'finish', 'close', 'undo', 'redo', 'history'],
  components: ['toggle-item', 'search', 'category', 'item-details'],
};
const actions = Object.entries(SHORTCUT_GROUPS).flatMap(([group, entries]) => {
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
const commands = ['save', 'restore-all', 'reload'] as const;
const surfaces = ['terminal', 'native'] as const;
const widestPreset = Math.max(...actions.flatMap(({ presets }) => surfaces.map(surface => displayWidth(presets[surface]))));
const customKeyWidth = displayWidth('Ctrl+A');

export function defaultShortcuts(warning: LocalizedText | null = null): EditorShortcutsResult {
  return { schema_version: EDITOR_SHORTCUTS_SCHEMA_VERSION, bindings: {}, revision: null, warning };
}

function sameBindings(a: ShortcutBindings, b: ShortcutBindings): boolean {
  return Object.keys(a).length === Object.keys(b).length && (Object.keys(a) as ShortcutAction[]).every(action => a[action] === b[action]);
}

interface ShortcutPanel {
  draft: ShortcutBindings;
  selected: ShortcutAction | null;
  query: string;
  filter: { input: TextInput; selected: ShortcutAction | null } | null;
  command: number | null;
  capture: boolean;
  confirm: { kind: 'close' | 'reload'; discard: boolean } | null;
  message: LocalizedText | null;
  busy: boolean;
  needsReload: boolean;
  restore: boolean;
}

const actionMessage = (action: ShortcutAction) => text('shortcuts.action.' + action);

function matchingActions(editor: EditorShortcuts, language: Language): typeof actions {
  const panel = editor.panel!;
  const query = (panel.filter?.input.value ?? panel.query).trim();
  if (!query) return actions;
  const keyQuery = query.replace(/\s*\+\s*/gu, '+');
  return actions.filter(action => {
    const { key } = action;
    if (matchText(key, query) || matchText(renderMessage(actionMessage(key), language), query) ||
        actionAliases[key]?.some(alias => matchText(t(alias, language), query))) return true;
    return surfaces.some(surface => [
      action.presets[surface], currentKeys(action, surface, editor.snapshot.bindings), currentKeys(action, surface, panel.draft),
      colorPagingKey(action, surface, editor.snapshot.bindings), colorPagingKey(action, surface, panel.draft),
    ].some(keys => keys.split(' / ').some(binding => matchText(binding, keyQuery)?.rank === 0)));
  });
}

function matchingSelection(matches: typeof actions, selected: ShortcutAction | null) {
  return matches.find(action => action.key === selected) ?? matches[0];
}

function conflictMessage(conflict: ShortcutConflict): LocalizedText {
  return text('shortcuts.conflict', { key: shortcutKeyLabel(conflict.key), first: actionMessage(conflict.first), second: actionMessage(conflict.second), editor: text('shortcuts.' + conflict.surface) });
}

export class EditorShortcuts {
  snapshot: EditorShortcutsResult = defaultShortcuts();
  panel: ShortcutPanel | null = null;
  private reloadReason: LocalizedText | null = null;

  constructor(readonly surface: EditorSurface) {}

  action(context: ShortcutContext, event: TextKey): ShortcutAction | null {
    return resolveShortcut(this.surface, context, event, this.snapshot.bindings);
  }

  hint(context: ShortcutContext, ...actions: ShortcutAction[]): string {
    return shortcutHint(this.surface, context, this.snapshot.bindings, ...actions);
  }

  aliases(context: ShortcutContext, action: ShortcutAction): string {
    return shortcutAliases(this.surface, context, this.snapshot.bindings, action);
  }

  open(): void {
    const warning = this.reloadReason ?? (this.snapshot.warning?.key === 'shortcuts.read-failed' ? this.snapshot.warning : null);
    this.panel = { draft: { ...this.snapshot.bindings }, selected: actions[0]!.key, query: '', filter: null, command: null,
      capture: false, confirm: null, message: warning, busy: false, restore: false, needsReload: warning !== null };
  }

  get modified(): boolean {
    return !!this.panel && (this.panel.restore || !sameBindings(this.panel.draft, this.snapshot.bindings));
  }

  key(event: TextKey, language: Language, width: number, height: number, shift = false): ShortcutEffect | null {
    const panel = this.panel;
    if (!panel || panel.busy || event.meta || event.overflow) return null;
    const key = event.key === 'enter' ? 'return' : event.key;
    const commandKey = !event.text && !event.paste;
    const cancel = commandKey && (event.ctrl && key.toLowerCase() === 'g' || !event.ctrl && (key === 'escape' || key === 'esc'));
    if (panel.filter) {
      const filter = panel.filter;
      if (cancel) {
        panel.selected = filter.selected;
        panel.filter = null;
        panel.message = null;
      } else if (commandKey && !event.ctrl && key === 'return') {
        panel.query = filter.input.value;
        panel.filter = null;
        panel.message = null;
      } else {
        const before = filter.input.value;
        const result = inputKey(before, filter.input, commandKey && key === 'space' ? { ...event, key: ' ' } : event, 256);
        filter.input = result.state;
        panel.message = result.error ? text('input.' + result.error, { limit: 256 }) : null;
        if (before !== result.state.value) {
          panel.selected = matchingSelection(matchingActions(this, language), panel.selected)?.key ?? null;
        }
      }
      return null;
    }
    if (!commandKey) return null;
    if (cancel) {
      if (panel.capture) { panel.capture = false; panel.message = null; }
      else if (panel.confirm) panel.confirm = null;
      else if (this.modified) panel.confirm = { kind: 'close', discard: false };
      else this.panel = null;
      return null;
    }
    if (panel.confirm) {
      if (event.ctrl) return null;
      if (key === 'down' || key === 'up') panel.confirm.discard = key === 'down';
      else if (key === 'return') {
        const { discard, kind } = panel.confirm;
        panel.confirm = null;
        if (discard && kind === 'reload') return 'read-shortcuts';
        if (discard) this.panel = null;
      }
      return null;
    }
    if (panel.capture) {
      const token = keyToken(event), action = panel.selected!;
      if (token === 'Ctrl+C' && this.surface === 'terminal') panel.message = text('shortcuts.interrupt-key');
      else if (token !== null && isNativeReservedKey(action, token)) panel.message = text('shortcuts.host-key', { key: token });
      else if (token === null || !canAssignKey(action, token)) panel.message = text(action === 'save-source' ? 'shortcuts.source-key' : 'shortcuts.unavailable-key');
      else {
        panel.draft[action] = token;
        panel.capture = false;
        panel.message = null;
      }
      return null;
    }
    if (event.ctrl) return null;
    const matches = matchingActions(this, language);
    panel.selected = matchingSelection(matches, panel.selected)?.key ?? null;
    if (key === 'tab') panel.command = panel.command === null ? (shift ? commands.length - 1 : 0) : null;
    else if (panel.command !== null) {
      if (['up', 'down', 'left', 'right'].includes(key)) {
        const delta = key === 'up' || key === 'left' ? -1 : 1;
        panel.command = Math.max(0, Math.min(commands.length - 1, panel.command + delta));
      } else if (key === 'return') {
        if (commands[panel.command] === 'save') {
          if (panel.needsReload) panel.message = text('shortcuts.reload-first');
          else if (shortcutConflict(panel.draft)) panel.message = null;
          else if (this.modified || this.snapshot.warning?.key === 'shortcuts.ignored-bindings') return 'save-shortcuts';
        } else if (commands[panel.command] === 'restore-all') {
          panel.draft = {};
          panel.restore = this.snapshot.warning?.key === 'shortcuts.invalid';
          panel.message = text('shortcuts.restored');
        } else if (!this.modified) return 'read-shortcuts';
        else panel.confirm = { kind: 'reload', discard: false };
      }
    } else if (key === '/') {
      panel.filter = { input: textInput(panel.query), selected: panel.selected };
      panel.message = null;
    } else if (!panel.selected) return null;
    else if (key === 'return') {
      panel.capture = true;
      panel.message = null;
    } else if (key === 'delete') {
      delete panel.draft[panel.selected];
      panel.message = null;
    } else if (key === 'pageup' || key === 'pagedown') {
      const { listRows } = shortcutPanelLayout(this, language, width, height, matches);
      panel.selected = formSelection(matches, panel.selected, listRows, key === 'pageup' ? -1 : 1) || null;
    } else if (['up', 'down', 'home', 'end'].includes(key)) {
      const index = matches.findIndex(row => row.key === panel.selected);
      const next = key === 'home' ? 0 : key === 'end' ? matches.length - 1
        : Math.max(0, Math.min(matches.length - 1, index + (key === 'up' ? -1 : 1)));
      panel.selected = matches[next]?.key ?? null;
    }
    return null;
  }

  async perform(effect: ShortcutEffect, request: Request, isCurrent: () => boolean = () => true): Promise<void> {
    const panel = this.panel;
    if (!panel || panel.busy) return;
    const live = () => isCurrent() && this.panel === panel;
    const requireRead = (notice: LocalizedText) => {
      this.reloadReason = notice;
      panel.message = notice;
      panel.needsReload = true;
    };
    const loaded = (result: EditorShortcutsResult, message: LocalizedText | null) => {
      this.snapshot = result;
      this.reloadReason = null;
      panel.draft = { ...result.bindings };
      panel.message = message;
      panel.needsReload = false;
      panel.restore = false;
    };
    panel.busy = true;
    try {
      if (effect === 'read-shortcuts') {
        const result = await request('read_editor_shortcuts');
        if (!live()) return;
        if (result.warning?.key === 'shortcuts.read-failed') requireRead(result.warning);
        else loaded(result, result.warning ?? text('shortcuts.reloaded'));
        return;
      }
      if (panel.needsReload) return;
      const bindings = { ...panel.draft }, expected_revision = this.snapshot.revision;
      try {
        const result = await request('set_editor_shortcuts', { bindings, expected_revision });
        if (!live()) return;
        if (result.warning || !sameBindings(bindings, result.bindings)) throw new Error('Unexpected shortcut save result');
        loaded(result, text('shortcuts.saved'));
      } catch (error) {
        if (!live()) return;
        const failure = error instanceof BackendError ? error.localization : null;
        if (failure?.key === 'shortcuts.changed') { requireRead(failure); return; }
        const recoveryRequired = failure?.key === 'recovery.required';
        if (!recoveryRequired && error instanceof BackendError && ['invalid_request', 'invalid_configuration', 'configuration_conflict', 'unsupported_protocol', 'unsupported_operation'].includes(error.code)) throw error;
        const result = await request('read_editor_shortcuts').catch(() => null);
        if (!live()) return;
        if (result && !result.warning && sameBindings(bindings, result.bindings)) loaded(result, text('shortcuts.saved'));
        else if (!result || result.warning?.key === 'shortcuts.read-failed') requireRead(result?.warning ?? text('shortcuts.unknown'));
        else if (recoveryRequired) requireRead(text('shortcuts.read-recovery'));
        else if (result.revision !== expected_revision) requireRead(text('shortcuts.changed'));
        else throw error;
      }
    } catch (error) {
      if (live()) {
        const message = error instanceof BackendError && error.localization ? error.localization : text('shortcuts.failed', { detail: error instanceof Error ? error.message : String(error) });
        if (effect === 'read-shortcuts') requireRead(message);
        else panel.message = message;
      }
    } finally {
      panel.busy = false;
    }
  }
}

type PanelAction = (typeof actions)[number];
interface PanelRow extends EditorLine { kind?: 'columns' | 'group' | 'detail'; selected?: boolean }
interface ToolbarSpan { text: string; kind: 'button' | 'focused' | 'key' | 'hint' }

function currentKeys(action: PanelAction, surface: EditorSurface, bindings: ShortcutBindings): string {
  if (action.key === 'preview-row') return shortcutHint(surface, 'list', bindings, action.key);
  return bindings[action.key] ? listedShortcut(surface, action.key, bindings) : action.presets[surface];
}

function colorPagingKey(action: PanelAction, surface: EditorSurface, bindings: ShortcutBindings): string {
  return action.key === 'preview-row' ? shortcutHint(surface, 'colors', bindings, action.key) : '';
}

function shortcutChanged(action: PanelAction, editor: EditorShortcuts): boolean {
  const active = editor.snapshot.bindings, draft = editor.panel!.draft;
  return active[action.key] !== draft[action.key] ||
    colorPagingKey(action, editor.surface, active) !== colorPagingKey(action, editor.surface, draft);
}

function actionDetails(action: PanelAction, editor: EditorShortcuts, language: Language, width: number): PanelRow[] {
  const compact = width < 48;
  const keyText = (key: string) => compact ? key.replaceAll(' / ', '/') : key;
  const active = editor.snapshot.bindings, draft = editor.panel!.draft;
  if (action.key === 'preview-row') {
    const contextKeys = (bindings: ShortcutBindings) => ({ general: currentKeys(action, editor.surface, bindings),
      colors: colorPagingKey(action, editor.surface, bindings) });
    const now = contextKeys(active), pending = contextKeys(draft);
    if (now.general !== now.colors || pending.general !== pending.colors) {
      const shown = shortcutChanged(action, editor)
        ? [t('shortcuts.preview-row-context-active', language, now), t('shortcuts.preview-row-context-pending', language, pending)]
        : [t('shortcuts.preview-row-context', language, now)];
      return wrapText(shown, width).map(text => ({ text, kind: 'detail' }));
    }
  }
  if (active[action.key] !== draft[action.key]) {
    const primary = action.presets[editor.surface] ? editor.surface : editor.surface === 'terminal' ? 'native' : 'terminal';
    const binding = (key: string, bindings: ShortcutBindings) => {
      const main = keyText(currentKeys(action, primary, bindings));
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

function toolbarButtons(command: number | null, language: Language, width: number): ToolbarSpan[] {
  const labels = (suffix = '') => commands.map(key => t('shortcuts.' + key + suffix, language));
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
  command: number | null, language: Language, width: number, focusInFooter: boolean, savePending: boolean,
): { toolbar: ToolbarSpan[][]; focus: EditorLine } {
  const buttons = toolbarButtons(command, language, width);
  const toActions = savePending ? hintLine('shortcuts.pending-save-help', language, { tab: 'Tab', enter: 'Enter' })
    : hintLine('shortcuts.focus-actions', language, { tab: 'Tab' });
  const toList = hintLine('shortcuts.focus-list', language, { tab: 'Tab' });
  const focus = command === null ? toActions : toList;
  if (focusInFooter) return { toolbar: [buttons], focus };
  const help = editorLineSpans(focus, width).map(({ text, bold }): ToolbarSpan => ({ text, kind: bold ? 'key' : 'hint' }));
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

function shortcutTable(editor: EditorShortcuts, language: Language, width: number, showDefaults: boolean) {
  const option = t('ui.drawing.option', language).trim();
  const current = t('shortcuts.current-key', language).trim();
  const preset = t('shortcuts.default-key', language);
  const alternate = editor.surface === 'native' ? 'terminal' : 'native';
  const otherLabel = t('shortcuts.' + alternate + '-short', language);
  const otherKeyWidth = Math.max(customKeyWidth, ...actions.filter(row => !row.presets[editor.surface])
    .map(row => displayWidth(row.presets[alternate])));
  const keyWidth = Math.max(displayWidth(current), widestPreset, displayWidth(otherLabel) + 1 + otherKeyWidth);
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
      const surface = action.presets[editor.surface] ? editor.surface : alternate;
      const active = editor.snapshot.bindings;
      const value = currentKeys(action, surface, active) + (surface === alternate ? ' ' + otherLabel : '');
      const staged = shortcutChanged(action, editor);
      return { selected, text: line(selected ? '› ' : '  ', renderMessage(actionMessage(action.key), language), value, action.presets[surface], staged) };
    },
  };
}

function shortcutPanelLayout(editor: EditorShortcuts, language: Language, columns: number, rows: number, matches: PanelAction[]) {
  const panel = editor.panel!;
  const framed = columns >= 64 && rows >= 20;
  const fullTitle = columns >= 64 && rows >= 18;
  const width = columns - (framed ? 2 : 0) - (editor.surface === 'terminal' ? 2 : 0);
  const height = rows - 1 - (framed ? 2 : 1);
  const geometry = { framed, fullTitle, innerWidth: width, height };
  const tr = (key: string, params?: Record<string, unknown>) => t('shortcuts.' + key, language, params);
  const hint = (key: string, keys: Record<string, string>) => hintLine('shortcuts.' + key, language, keys);
  const wrap = (line: EditorLine) => wrapEditorHints(line, columns);
  const paragraphs = (value: string): PanelRow[] => wrapText([value], width).map(text => ({ text }));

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
  const conflict = !filtering && !panel.capture && !panel.busy ? shortcutConflict(panel.draft) : null;
  const notice = panel.busy ? text('shortcuts.working') : panel.message ??
    (panel.capture || filtering ? null : conflict ? conflictMessage(conflict) : editor.snapshot.warning);
  const detail = notice?.key === 'shortcuts.read-failed' ? notice.params.detail : notice;
  const instruction = isLocalizedText(detail) && ['shortcuts.read-busy', 'shortcuts.read-recovery'].includes(detail.key);
  const messages = notice ? paragraphs(renderMessage(instruction ? detail : notice, language)) : [];
  const details = selected && !filtering ? actionDetails(selected, editor, language, width) : [];
  if (panel.capture && selected) {
    const reserved = reservedNativeKeys(selected.key);
    const captureHelp = reserved.length ? tr('capture-host-help', { keys: reserved.join(', ') }) : tr('capture');
    const footer = wrap(hint('cancel-help', { back: 'Ctrl+G' }));
    const before = [...paragraphs(tr('capture-action', { action: actionMessage(selected.key) })), ...paragraphs(captureHelp), ...messages]
      .slice(0, height - footer.length - details.length);
    return { ...geometry, before, bottom: details, listRows: 0, tableHeading: false, toolbar: [], footer };
  }

  const before: PanelRow[] = [];
  const query = panel.filter?.input.value ?? panel.query;
  if (filtering || query.trim()) {
    const prefix = tr('filter') + ' ';
    before.push(panel.filter ? prefixedInputView(prefix, { ...panel.filter.input }, width) : { text: clip(prefix + query, width) });
  }
  if (!matches.length) before.push(...paragraphs(tr('no-matches')));
  const minimumList = matches.length ? 2 : 0; // One action and its group.
  const focusInFooter = instruction && columns < 48;
  const { toolbar, focus } = panel.busy || filtering
    ? { toolbar: [], focus: null }
    : shortcutToolbar(panel.command, language, width, focusInFooter, editor.modified && !panel.needsReload && !conflict);
  const backHint = hint('back-help', { back: 'Ctrl+G' });
  const back = focus && focusInFooter ? joinEditorLines(focus, ' · ', backHint) : backHint;
  let footer: EditorLine[] = [];
  if (filtering) footer = wrap(hint('filter-help', { enter: 'Enter', back: 'Ctrl+G', clear: 'Ctrl+U' }));
  else if (!panel.busy) {
    const commandsFocused = panel.command !== null;
    const context = commandsFocused ? hint('command-help', { arrows: '←→', enter: 'Enter' })
      : matches.length ? hint('list-help', { filter: '/', enter: 'Enter', restore: 'Delete' })
        : hint('filter-only', { filter: '/' });
    const help = joinEditorLines(context, ' · ', back);
    footer = !commandsFocused && matches.length && !instruction ? listHelp(language, columns, help) : wrap(help);
    const helpBudget = height - before.length - minimumList - toolbar.length - messages.length;
    if (instruction && footer.length > Math.min(2, helpBudget)) footer = wrap(back);
  }

  const remaining = Math.max(0, height - before.length - minimumList - toolbar.length - footer.length);
  // Reserve the same space for details as selection moves between actions.
  const detailHeight = details.length ? Math.max(editor.modified || width < 90 ? 2 : 1,
    selected?.key === 'preview-row' ? details.length : 0) : 0;
  const messageRows = instruction ? remaining : Math.max(0, Math.min(4, remaining - Number(detailHeight > 0)));
  const shownMessages = messages.slice(0, messageRows);
  const detailRows = Math.min(detailHeight, remaining - shownMessages.length);
  const tableHeading = matches.length > 0 && remaining > shownMessages.length + detailRows;
  const listRows = minimumList + remaining - shownMessages.length - detailRows - Number(tableHeading);
  const bottom = [...shownMessages, ...details.slice(0, detailRows)];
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
