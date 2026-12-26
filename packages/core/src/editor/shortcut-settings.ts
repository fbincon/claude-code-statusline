import type { EditorShortcutsResult } from '../contracts/ui.js';
import { text, type Language, type LocalizedText } from '../i18n/messages.js';
import { BackendError } from './backend.js';
import { formSelection } from './navigation.js';
import { functionKey } from './shortcut-keys.js';
import {
  canAssignKey, canonicalShortcutBindings, isNativeReservedKey, isUnsupportedShortcut, keyToken,
  resolveShortcut, sameShortcutBindings, setShortcutBinding, shortcutAliases, shortcutConflict,
  shortcutHint, shortcutSchema, type EditorSurface, type ShortcutAction, type ShortcutBindings,
  type ShortcutContext, type ShortcutScope,
} from './shortcut-map.js';
import type { ShortcutReview } from './shortcut-review.js';
import { actions, commands, matchingActions, matchingSelection, reviewPage, shortcutPanelLayout } from './shortcut-view.js';
import { inputKey, textInput, type TextInput, type TextKey } from './text-input.js';

export { shortcutPanelView } from './shortcut-view.js';

export type ShortcutEffect = 'read-shortcuts' | 'save-shortcuts';
export const SHORTCUT_PANEL_MIN_COLUMNS = 32;
export const SHORTCUT_PANEL_MIN_ROWS = 12;

export function shortcutPanelFits(columns: number, rows: number): boolean {
  return columns >= SHORTCUT_PANEL_MIN_COLUMNS && rows >= SHORTCUT_PANEL_MIN_ROWS;
}

type Request = (operation: 'read_editor_shortcuts' | 'set_editor_shortcuts', payload?: unknown) => Promise<EditorShortcutsResult>;
const scopes: readonly ShortcutScope[] = ['shared', 'terminal', 'native'];

export function defaultShortcuts(warning: LocalizedText | null = null): EditorShortcutsResult {
  return { schema_version: 1, bindings: {}, revision: null, warning };
}

interface Location {
  scope: ShortcutScope;
  selected: ShortcutAction | null;
  query: string;
}

interface ShortcutPanel extends Location {
  draft: ShortcutBindings;
  review: ShortcutReview | null;
  origin: Location | null;
  filter: { input: TextInput; selected: ShortcutAction | null } | null;
  command: number | null;
  capture: boolean;
  confirm: { kind: 'close' | 'reload'; discard: boolean } | null;
  message: LocalizedText | null;
  busy: boolean;
  needsReload: boolean;
  restore: boolean;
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
    this.panel = {
      draft: canonicalShortcutBindings(this.snapshot.bindings),
      scope: 'shared', selected: actions[0]!.key, query: '', origin: null,
      filter: null, command: null, capture: false, confirm: null, review: null,
      message: warning, busy: false, restore: false, needsReload: warning !== null,
    };
  }

  get modified(): boolean {
    return !!this.panel && (this.panel.restore || !sameShortcutBindings(this.panel.draft, this.snapshot.bindings));
  }

  private record(panel: ShortcutPanel, event: TextKey): void {
    const token = keyToken(event);
    const action = panel.selected!;
    if (token === 'Ctrl+C' && this.surface === 'terminal') {
      panel.message = text('shortcuts.interrupt-key');
    } else if (token && isNativeReservedKey(action, token, panel.scope)) {
      panel.message = text('shortcuts.host-key', { key: token });
    } else if (!token || !canAssignKey(action, token, panel.scope)) {
      panel.message = text(action === 'save-source' ? 'shortcuts.source-key'
        : token && functionKey(token) ? 'shortcuts.function-keys' : 'shortcuts.unavailable-key');
    } else {
      panel.draft = setShortcutBinding(panel.draft, panel.scope, action, token);
      panel.capture = false;
      panel.message = null;
    }
  }

  private runCommand(panel: ShortcutPanel): ShortcutEffect | null {
    const command = commands[panel.command!];
    if (command === 'reload') {
      if (!this.modified) return 'read-shortcuts';
      panel.confirm = { kind: 'reload', discard: false };
    } else if (command === 'restore-all') {
      if (panel.scope === 'shared') {
        panel.draft = {};
        panel.restore = this.snapshot.warning?.key === 'shortcuts.invalid';
        panel.message = text('shortcuts.restored');
      } else {
        delete panel.draft[panel.scope];
        panel.message = text('shortcuts.inherited');
      }
    } else if (panel.needsReload) {
      panel.message = text('shortcuts.reload-first');
    } else if (this.snapshot.warning?.key === 'shortcuts.future') {
      panel.message = this.snapshot.warning;
    } else if (shortcutConflict(panel.draft)) {
      panel.message = null;
      panel.review = { index: 0, scroll: 0 };
    } else if (this.modified || this.snapshot.warning?.key === 'shortcuts.ignored-bindings' ||
               this.snapshot.schema_version !== shortcutSchema(panel.draft) ||
               !this.snapshot.warning && this.snapshot.revision !== null && !Object.keys(panel.draft).length) {
      return 'save-shortcuts';
    }
    return null;
  }

  private reviewKey(panel: ShortcutPanel, key: string, language: Language, width: number, height: number): void {
    if (key === '?' || key === 'tab') {
      panel.review = null;
      panel.command = null;
      return;
    }
    const page = reviewPage(this, language, width, height, key);
    if (page.jump && key === 'return') {
      const { selected, query, scope } = panel;
      panel.origin ??= { selected, query, scope };
      panel.query = '';
      panel.command = null;
      panel.selected = page.jump;
      panel.scope = page.jumpScope;
      panel.review = null;
      panel.message = null;
    } else if (page.count > 1 && (key === 'left' || key === 'right')) {
      panel.review = { index: (page.index + (key === 'left' ? -1 : 1) + page.count) % page.count, scroll: 0 };
    } else {
      Object.assign(panel.review!, { scroll: page.start, anchor: page.anchor });
    }
  }

  key(event: TextKey, language: Language, width: number, height: number, shift = false): ShortcutEffect | null {
    const panel = this.panel;
    if (!panel || panel.busy || event.overflow) return null;
    if (isUnsupportedShortcut(event)) {
      if (panel.capture) panel.message = text('shortcuts.unsupported-modifiers');
      return null;
    }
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
      else if (panel.review) panel.review = null;
      else if (panel.confirm) panel.confirm = null;
      else if (panel.origin) {
        Object.assign(panel, panel.origin);
        panel.command = null;
        panel.origin = null;
        panel.message = null;
      }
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
      this.record(panel, event);
      return null;
    }
    if (event.ctrl) return null;
    if (panel.review) {
      this.reviewKey(panel, key, language, width, height);
      return null;
    }
    const matches = matchingActions(this, language);
    panel.selected = matchingSelection(matches, panel.selected)?.key ?? null;
    if (key === '?' && (panel.selected || shortcutConflict(panel.draft))) panel.review = { index: 0, scroll: 0 };
    else if (key === 'tab') panel.command = panel.command === null ? (shift || event.shift ? commands.length - 1 : 0) : null;
    else if (panel.command !== null) {
      if (['up', 'down', 'left', 'right'].includes(key)) {
        const delta = key === 'up' || key === 'left' ? -1 : 1;
        panel.command = Math.max(0, Math.min(commands.length - 1, panel.command + delta));
      } else if (key === 'return') return this.runCommand(panel);
    } else if (key === 'left' || key === 'right') {
      const step = key === 'left' ? -1 : 1;
      panel.scope = scopes[(scopes.indexOf(panel.scope) + step + scopes.length) % scopes.length]!;
      panel.selected = matchingSelection(matchingActions(this, language), panel.selected)?.key ?? null;
      panel.message = null;
    } else if (key === '/') {
      panel.filter = { input: textInput(panel.query), selected: panel.selected };
      panel.message = null;
    } else if (!panel.selected) return null;
    else if (key === 'return') {
      panel.capture = true;
      panel.message = null;
    } else if (key === 'delete' || key === 'backspace' && panel.scope !== 'shared') {
      panel.draft = setShortcutBinding(panel.draft, panel.scope, panel.selected, key === 'delete' ? undefined : null);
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
      panel.draft = canonicalShortcutBindings(result.bindings);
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
      if (panel.needsReload || this.snapshot.warning?.key === 'shortcuts.future' || shortcutConflict(panel.draft)) return;
      const bindings = canonicalShortcutBindings(panel.draft), expected_revision = this.snapshot.revision;
      const matchesSave = (result: EditorShortcutsResult) => !result.warning &&
        (result.revision === null) === (Object.keys(bindings).length === 0) &&
        result.schema_version === shortcutSchema(bindings) && sameShortcutBindings(bindings, result.bindings);
      try {
        const result = await request('set_editor_shortcuts', { bindings, expected_revision });
        if (!live()) return;
        if (!matchesSave(result)) throw new Error('Unexpected shortcut save result');
        loaded(result, text('shortcuts.saved'));
      } catch (error) {
        if (!live()) return;
        const failure = error instanceof BackendError ? error.localization : null;
        if (failure?.key === 'shortcuts.changed') { requireRead(failure); return; }
        const recoveryRequired = failure?.key === 'recovery.required';
        if (!recoveryRequired && error instanceof BackendError && ['invalid_request', 'invalid_configuration', 'configuration_conflict', 'unsupported_protocol', 'unsupported_operation'].includes(error.code)) throw error;
        const result = await request('read_editor_shortcuts').catch(() => null);
        if (!live()) return;
        if (result && matchesSave(result)) loaded(result, text('shortcuts.saved'));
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
