import {
  SHORTCUT_GROUPS, type EditorSurface, type ShortcutAction, type ShortcutBindings,
  type ShortcutDocument, type ShortcutScope,
} from '../contracts/ui.js';
import { t, text, type Language, type LocalizedText } from '../i18n/messages.js';
import { assignableKey, extendedKey, functionKey, keyToken } from './shortcut-keys.js';
import type { TextKey } from './text-input.js';

export { SHORTCUT_GROUPS, type EditorSurface, type ShortcutAction, type ShortcutBindings, type ShortcutScope };
export { assignableKey, isUnsupportedShortcut, keyToken } from './shortcut-keys.js';

type Defaults = Partial<Record<ShortcutAction, readonly string[]>>;

interface Scenario {
  defaults: Defaults;
  fixed: readonly string[];
}

function scenario(defaults: Defaults, fixed: readonly string[] = []): Scenario {
  return { defaults, fixed };
}

function editorScenarios(surface: EditorSurface, legacyNativeAliases = false) {
  const native = surface === 'native';
  const nextRow = { 'preview-row': ['Ctrl+N'] };
  const preview: Defaults = { 'preview-scenario': ['Ctrl+V'], 'preview-width': ['Ctrl+W'], ...nextRow };
  const undo = native ? ['Ctrl+/'] : ['Ctrl+Z'];
  const copy = native ? ['D'] : ['Ctrl+D'];
  const remove = native ? ['X'] : ['Ctrl+X'];
  if (native && legacyNativeAliases) {
    undo.push('Ctrl+Z');
    copy.push('Ctrl+D');
    remove.push('Ctrl+X');
  }
  const draftHistory = { undo, redo: ['Ctrl+R'] };
  const draft: Defaults = {
    history: ['Ctrl+T'], ...draftHistory,
    diagnose: ['Ctrl+L'], groups: ['Ctrl+B'], sources: ['Ctrl+Y'], ...preview,
  };
  const pageTools: Defaults = { profiles: ['Ctrl+O'], 'quick-setup': ['Ctrl+P'] };
  const chrome: Defaults = native
    ? { save: ['S'], finish: ['F'], reload: ['R'], 'retry-preview': ['V'] }
    : { save: ['Ctrl+S'] };
  const close: Defaults = { close: [native ? 'Q' : 'Esc'] };
  const root = { ...draft, ...chrome, ...close };
  const listSelection: Defaults = { search: ['/'], category: ['Ctrl+F'], 'item-details': ['Ctrl+E'] };
  const pageKeys = native ? ['1', '2', '3', '4', 'K'] : [];
  const formKeys = [...pageKeys, 'Enter', 'Space', 'Left', 'Right'];
  const numericKeys = [...formKeys, ...'0123456789'];
  const importActions = { ...preview, 'cancel-import': ['Q'] };
  const reuse = { 'close-reuse': ['Q'] };
  const progress = { 'pause-progress': ['U'] };
  return {
    list: scenario({ ...root, ...pageTools, ...listSelection,
      'add-item': native ? ['A', 'Ctrl+A'] : ['Ctrl+A'],
      'copy-item': copy,
      'remove-item': remove,
      'toggle-item': ['Enter', 'Space'],
      'move-left': ['Left'], 'move-right': ['Right'],
    }, pageKeys),
    picker: scenario({
      ...chrome, ...listSelection, ...(native ? { 'close-picker': ['Q'] } : {}),
      ...(!legacyNativeAliases ? draftHistory : {}),
    }, ['Enter', 'Space', 'Left', 'Right', ...pageKeys]),
    detail: scenario({ ...root, ...(native ? { 'item-details': ['Ctrl+E'] } : {}) }, formKeys),
    layout: scenario({ ...root, ...pageTools }, formKeys),
    settings: scenario({ ...root, ...pageTools, ...(native ? { 'show-host-preferences': ['H'] } : {}) }, formKeys),
    'host-settings': scenario(native ? { ...root, ...pageTools, 'show-host-preferences': ['H'], 'apply-host-preferences': ['A'] } : {}, formKeys),
    'numeric-settings': scenario(native ? {} : { ...root, ...pageTools }, numericKeys),
    'refresh-settings': scenario(native ? {} : { ...root, ...pageTools, 'event-refresh': ['E'] }, numericKeys),
    quick: scenario(native ? { ...preview, 'retry-preview': ['V'] } : preview, ['Enter', 'Left', 'Right']),
    'import-review': scenario({ ...importActions, 'accept-import': ['A'], 'select-import': ['S'], 'full-import': ['F'] }, ['Enter']),
    'import-selection': scenario({ ...importActions, 'select-import': ['S'], 'full-import': ['F'] }, ['Enter', 'Space']),
    history: scenario({ 'close-history': ['Q'], undo: ['U'], redo: ['R'], 'compare-saved': ['C'], 'export-draft': ['E'], 'discard-to-saved': ['L'] }, ['Enter', 'K']),
    repair: scenario({ 'close-history': ['Q'], 'accept-repair': ['A'] }, ['Enter']),
    groups: scenario(nextRow, ['Enter', 'Left', 'Right']),
    colors: scenario({ 'apply-color': ['Ctrl+S'], ...nextRow }, ['Enter', 'Left', 'Right']),
    'icon-picker': scenario(native ? { ...preview, 'retry-preview': ['V'] } : preview, ['Enter']),
    profiles: scenario({ 'reload-profiles': ['R'] }, ['Enter']),
    sources: scenario({ 'reload-sources': ['R'], ...progress }, ['Enter', 'Left', 'Right']),
    'source-form': scenario({ 'save-source': ['Ctrl+S'] }, ['Enter', 'Left', 'Right', 'Space']),
    reuse: scenario(reuse, ['Enter', 'Space', 'Left', 'Right']),
    'reuse-review': scenario({ ...reuse, 'accept-reuse': ['A'] }, ['Enter']),
    'reuse-groups': scenario({ ...reuse, 'accept-reuse': ['A'], 'reuse-references': ['X'], 'reuse-layout': ['L'] }, ['Enter']),
    'reuse-complete': scenario({ ...reuse, 'reuse-sources': ['B'] }),
    packages: scenario({ 'close-packages': ['Q'], 'refresh-package': ['R'], 'reload-packages': ['L'], 'cancel-package-review': ['C'], ...progress }, ['Enter']),
    tasks: scenario(native ? {} : { 'close-tasks': ['Q'], 'reload-tasks': ['R'], 'task-identity': ['S'], 'task-search': ['/'], 'task-evidence': ['E'], 'task-filter': ['F'], ...progress }, ['Enter', 'Left', 'Right', 'J', 'K']),
  };
}

const scenarios = { terminal: editorScenarios('terminal'), native: editorScenarios('native') };
// Before Settings reserved Enter, Save also used Enter on the terminal refresh row.
const previousRefresh = scenarios.terminal['refresh-settings'];
const beforeSettingsEnter = {
  ...scenarios,
  terminal: { ...scenarios.terminal,
    'refresh-settings': scenario({ ...previousRefresh.defaults, save: ['Ctrl+S', 'Enter'] }, previousRefresh.fixed.filter(key => key !== 'Enter')),
  },
};
const previousList = scenarios.terminal.list;
const beforeHostReservations = {
  terminal: {
    ...beforeSettingsEnter.terminal,
    list: scenario({ ...previousList.defaults, save: ['Enter', 'Ctrl+S'], 'toggle-item': ['Space'] }, previousList.fixed),
  },
  native: editorScenarios('native', true),
};
export type ShortcutContext = keyof ReturnType<typeof editorScenarios>;
const surfaces: readonly EditorSurface[] = ['terminal', 'native'];
const actions = Object.values(SHORTCUT_GROUPS).flat();
const nativeReserved = ['Ctrl+D', 'Ctrl+X', 'Ctrl+Z'] as const;
const contexts = Object.keys(scenarios.terminal) as ShortcutContext[];

function indexContexts(surface: EditorSurface) {
  const index: Partial<Record<ShortcutAction, ShortcutContext[]>> = {};
  for (const context of contexts) {
    for (const action of Object.keys(scenarios[surface][context].defaults) as ShortcutAction[]) {
      (index[action] ??= []).push(context);
    }
  }
  return index;
}

const byAction = { terminal: indexContexts('terminal'), native: indexContexts('native') };

export function shortcutContexts(surface: EditorSurface, action: ShortcutAction): readonly ShortcutContext[] {
  return byAction[surface][action] ?? [];
}

export function isShortcutAction(value: string): value is ShortcutAction {
  return actions.includes(value as ShortcutAction);
}

function appliesTo(scope: ShortcutScope, surface: EditorSurface, action: ShortcutAction): boolean {
  return (scope === 'shared' || scope === surface) && shortcutContexts(surface, action).length > 0;
}

export function reservedNativeKeys(action: ShortcutAction, scope: ShortcutScope = 'shared'): readonly string[] {
  return appliesTo(scope, 'native', action) ? nativeReserved : [];
}

export function isNativeReservedKey(action: ShortcutAction, key: string, scope: ShortcutScope = 'shared'): boolean {
  return reservedNativeKeys(action, scope).includes(key);
}

function assignableInContexts(action: ShortcutAction, key: string, scope: ShortcutScope): boolean {
  if (!assignableKey(key) || action === 'save-source' && !/^Ctrl\+[A-Z]$/.test(key)) return false;
  if (functionKey(key) && appliesTo(scope, 'native', action)) return false;
  const active = surfaces.filter(surface => appliesTo(scope, surface, action));
  return active.length > 0 && active.every(surface =>
    shortcutContexts(surface, action).every(context => !scenarios[surface][context].fixed.includes(key)));
}

export function canAssignKey(action: ShortcutAction, key: string, scope: ShortcutScope = 'shared'): boolean {
  return !isNativeReservedKey(action, key, scope) && assignableInContexts(action, key, scope);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isBindingMap(value: unknown): value is ShortcutBindings {
  return record(value) && Object.entries(value).every(([name, item]) => {
    if (name !== 'native' && name !== 'terminal') {
      return isShortcutAction(name) && typeof item === 'string' && canAssignKey(name, item);
    }
    if (!record(item) || !Object.keys(item).length) return false;
    return Object.entries(item).every(([action, key]) => isShortcutAction(action) &&
      (key === null ? appliesTo(name, name, action) : typeof key === 'string' && canAssignKey(action, key, name)));
  });
}

/** The last v1 development editor wrote pause-progress. The published v1 reader cannot parse it. */
function legacyShape(value: unknown): value is ShortcutBindings {
  return record(value) && Object.entries(value).every(([action, key]) =>
    isShortcutAction(action) && typeof key === 'string' && !extendedKey(key));
}

export function shortcutSchema(bindings: ShortcutBindings): ShortcutDocument['schema_version'] {
  return bindings['pause-progress'] === undefined && legacyShape(bindings) ? 1 : 2;
}

export function isShortcutDocument(value: unknown): value is ShortcutDocument {
  if (!record(value) || Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, 'schema_version') || !Object.hasOwn(value, 'bindings')) return false;
  const { bindings, schema_version } = value;
  return (schema_version === 2 || schema_version === 1 && legacyShape(bindings)) &&
    isBindingMap(bindings) && !shortcutConflict(bindings);
}

/** Never mutate a snapshot shared with an open panel or a pending request. */
export function setShortcutBinding(
  bindings: ShortcutBindings, scope: ShortcutScope, action: ShortcutAction, key: string | null | undefined,
): ShortcutBindings {
  const next = { ...bindings };
  if (scope === 'shared') {
    if (key == null) delete next[action];
    else next[action] = key;
  } else {
    const overrides = { ...bindings[scope] };
    if (key === undefined) delete overrides[action];
    else overrides[action] = key;
    if (Object.keys(overrides).length) next[scope] = overrides;
    else delete next[scope];
  }
  return next;
}

export function canonicalShortcutBindings(bindings: ShortcutBindings): ShortcutBindings {
  return Object.fromEntries(Object.keys(bindings).sort().map(name => {
    if (name === 'native' || name === 'terminal') {
      const layer = bindings[name]!;
      return [name, Object.fromEntries(Object.keys(layer).sort().map(action => [action, layer[action as ShortcutAction]]))];
    }
    return [name, bindings[name as ShortcutAction]];
  }));
}

export function sameShortcutBindings(a: ShortcutBindings, b: ShortcutBindings): boolean {
  return JSON.stringify(canonicalShortcutBindings(a)) === JSON.stringify(canonicalShortcutBindings(b));
}

/** Flatten a single surface before applying contextual aliases and compatibility fallbacks. */
function surfaceBindings(surface: EditorSurface, bindings: ShortcutBindings): ShortcutBindings {
  const overrides = bindings[surface];
  if (!overrides) return bindings;
  const active = { ...bindings };
  for (const action of Object.keys(overrides) as ShortcutAction[]) {
    const key = overrides[action];
    if (key == null) delete active[action];
    else active[action] = key;
  }
  return active;
}

function configuredKeys(defaults: Defaults, bindings: ShortcutBindings, action: ShortcutAction): readonly string[] {
  const keys = defaults[action], custom = bindings[action];
  if (!keys) return [];
  if (custom === undefined) return keys;
  return action === 'close' && keys.includes('Esc') ? [custom, 'Esc'] : [custom];
}

const pickerHistoryAlternatives = ['Ctrl+T', 'Ctrl+N', 'Ctrl+W', 'Ctrl+V', 'Ctrl+P', 'Ctrl+O', 'Ctrl+L', 'Ctrl+B', 'Ctrl+Y', 'Ctrl+E', 'Ctrl+F'];

function effectiveKeys(defaults: Defaults, bindings: ShortcutBindings, action: ShortcutAction): readonly string[] {
  const keys = configuredKeys(defaults, bindings, action);
  if (!keys.length) return keys;
  // Older maps could already assign U. Respect those bindings, including
  // Save exposed on the source actions page. Explicit overrides still conflict.
  if (action === 'pause-progress' && bindings[action] === undefined) {
    const occupied = new Set((Object.keys(defaults) as ShortcutAction[])
      .filter(other => other !== action).flatMap(other => configuredKeys(defaults, bindings, other)));
    if (defaults['reload-sources']) occupied.add(bindings.save ?? 'S');
    const available = ['U', 'P', 'T', 'B', 'V', 'W', 'Y'].find(key => !occupied.has(key));
    if (available) return [available];
  }
  // Previously these actions had disjoint contexts. Retain any saved Apply key
  // and use a free paging key in the color picker only.
  if (action === 'preview-row' && defaults['apply-color']) {
    const apply = bindings['apply-color'] ?? defaults['apply-color'][0];
    const preset = defaults[action]![0]!;
    if (keys[0] === apply) return [apply === preset ? 'Ctrl+P' : preset];
  }
  // A pre-existing catalog Back key takes precedence in that catalog only.
  if ((action === 'undo' || action === 'redo') && keys[0] === configuredKeys(defaults, bindings, 'close-picker')[0]) {
    const used = new Set((Object.keys(defaults) as ShortcutAction[])
      .filter(other => other !== action).flatMap(other => configuredKeys(defaults, bindings, other)));
    const available = [...defaults[action]!, ...pickerHistoryAlternatives].find(key => !used.has(key));
    if (available) return [available];
  }
  return keys;
}

export interface ShortcutConflict {
  surface: EditorSurface;
  context: ShortcutContext;
  key: string;
  first: ShortcutAction;
  second: ShortcutAction;
}

function conflicts(input: ShortcutBindings, registry: typeof scenarios, firstOnly: boolean): ShortcutConflict[] {
  const results: ShortcutConflict[] = [];
  for (const surface of surfaces) {
    const bindings = surfaceBindings(surface, input);
    for (const context of contexts) {
      const { defaults } = registry[surface][context];
      const used = new Map<string, ShortcutAction>();
      // After a source binding changes, Save is exposed alongside the progress controls.
      if (context === 'sources' && bindings['pause-progress'] !== undefined) {
        const save = configuredKeys(registry[surface].list.defaults, bindings, 'save')[0];
        if (save && bindings['pause-progress'] === save) {
          results.push({ surface, context, key: save, first: 'save', second: 'pause-progress' });
          if (firstOnly) return results;
        }
      }
      for (const action of Object.keys(defaults) as ShortcutAction[]) {
        for (const key of effectiveKeys(defaults, bindings, action)) {
          const first = used.get(key);
          if (first) {
            results.push({ surface, context, key, first, second: action });
            if (firstOnly) return results;
          } else used.set(key, action);
        }
      }
    }
  }
  return results;
}

export function shortcutConflicts(bindings: ShortcutBindings): ShortcutConflict[] {
  return conflicts(bindings, scenarios, false);
}

export function shortcutConflict(bindings: ShortcutBindings): ShortcutConflict | null {
  return conflicts(bindings, scenarios, true)[0] ?? null;
}

/** Project only maps accepted by an earlier editor, preserving the revision of the original bytes. */
export function readShortcutBindings(value: unknown, previouslyIgnored: readonly string[] = []): { bindings: ShortcutBindings; warning: LocalizedText | null } | null {
  if (!legacyShape(value)) return null;
  if (isBindingMap(value) && !shortcutConflict(value)) return { bindings: value, warning: null };
  for (const action of actions) {
    const key = value[action];
    if (key === undefined || assignableInContexts(action, key, 'shared')) continue;
    if (action === 'event-refresh' && key === 'Enter') continue;
    if (action === 'reload-sources' && (key === 'Left' || key === 'Right')) continue;
    return null;
  }
  // Validate the original map before restoring presets. The host-reserved overrides
  // predate both Enter changes; source arrows alone were still writable afterwards.
  const retired = actions.filter(action => value[action] !== undefined && !canAssignKey(action, value[action]!));
  if (!retired.length) return null;
  const hasHostOverrides = retired.some(action => isNativeReservedKey(action, value[action]!));
  // Backends that reported skipped bindings already enforced the host reservations.
  if (previouslyIgnored.length && hasHostOverrides) return null;
  const previous = hasHostOverrides ? beforeHostReservations :
    value['event-refresh'] === 'Enter' ? beforeSettingsEnter : scenarios;
  if (conflicts(value, previous, true).length) return null;
  const bindings = { ...value };
  const ignored = new Set(previouslyIgnored);
  for (const action of retired) {
    ignored.add(bindings[action]!);
    delete bindings[action];
  }
  // Any new collision is with a preset restored by dropping an override.
  for (let conflict = shortcutConflict(bindings); conflict; conflict = shortcutConflict(bindings)) {
    const action = bindings[conflict.first] === undefined ? conflict.second : conflict.first;
    const key = bindings[action];
    if (key === undefined) return null;
    ignored.add(key);
    delete bindings[action];
  }
  return { bindings, warning: text('shortcuts.ignored-bindings', { keys: [...ignored].join(', ') }) };
}

export function resolveShortcut(surface: EditorSurface, context: ShortcutContext, event: TextKey, bindings: ShortcutBindings): ShortcutAction | null {
  const key = keyToken(event);
  if (key === null) return null;
  const { defaults } = scenarios[surface][context];
  const active = surfaceBindings(surface, bindings);
  return (Object.keys(defaults) as ShortcutAction[]).find(action => effectiveKeys(defaults, active, action).includes(key)) ?? null;
}

export function shortcutKeys(
  surface: EditorSurface, context: ShortcutContext, bindings: ShortcutBindings, action: ShortcutAction,
): readonly string[] {
  return effectiveKeys(scenarios[surface][context].defaults, surfaceBindings(surface, bindings), action);
}

export function shortcutKeyLabel(key: string): string {
  return key === 'Left' ? '←' : key === 'Right' ? '→' : key;
}

/** A stored choice can be different from the key a page finally receives. */
export function shortcutLayerValue(bindings: ShortcutBindings, scope: ShortcutScope, action: ShortcutAction) {
  return scope === 'shared' ? bindings[action] : bindings[scope]?.[action];
}

export function shortcutLayerLabel(bindings: ShortcutBindings, scope: ShortcutScope, action: ShortcutAction, language: Language) {
  const key = shortcutLayerValue(bindings, scope, action);
  if (key) return shortcutKeyLabel(key);
  return t(key === undefined && scope !== 'shared' ? 'colors.inherit' : 'shortcuts.preset-short', language);
}

export function shortcutHint(surface: EditorSurface, context: ShortcutContext, bindings: ShortcutBindings, ...commands: ShortcutAction[]): string {
  const { defaults } = scenarios[surface][context];
  const active = surfaceBindings(surface, bindings);
  const keys = commands.map(action => effectiveKeys(defaults, active, action)[0]).filter((key): key is string => key !== undefined);
  if (keys.length > 1 && keys.some(key => key.includes('/'))) return keys.map(shortcutKeyLabel).join(' / ');
  if (keys.length > 1 && keys.every(key => key.startsWith('Ctrl+') && key.length === 6))
    return 'Ctrl+' + keys.map(key => key.slice(5)).join('/');
  return keys[0] === 'Left' && keys[1] === 'Right' && keys.length === 2 ? '←→' : keys.map(shortcutKeyLabel).join('/');
}

export function shortcutAliases(surface: EditorSurface, context: ShortcutContext, bindings: ShortcutBindings, action: ShortcutAction): string {
  const keys = shortcutKeys(surface, context, bindings, action);
  return keys.map(shortcutKeyLabel).join(keys.some(key => key.includes('/')) ? ' / ' : '/');
}

export function shortcutTokens(surface: EditorSurface, action: ShortcutAction, bindings: ShortcutBindings): string[] {
  const active = surfaceBindings(surface, bindings);
  const keys = shortcutContexts(surface, action).flatMap(context =>
    effectiveKeys(scenarios[surface][context].defaults, active, action));
  return [...new Set(keys)];
}

export function listedShortcut(surface: EditorSurface, action: ShortcutAction, bindings: ShortcutBindings): string {
  return shortcutTokens(surface, action, bindings).map(shortcutKeyLabel).join(' / ');
}
