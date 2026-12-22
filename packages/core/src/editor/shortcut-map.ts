import { text, type LocalizedText } from '../i18n/messages.js';
import type { TextKey } from './text-input.js';

export type EditorSurface = 'terminal' | 'native';

export const SHORTCUT_GROUPS = {
  editor: ['save', 'finish', 'close', 'reload', 'retry-preview', 'history', 'undo', 'redo'],
  components: ['add-item', 'copy-item', 'remove-item', 'toggle-item', 'move-left', 'move-right', 'item-details', 'search', 'category', 'close-picker'],
  tools: ['quick-setup', 'profiles', 'groups', 'sources', 'diagnose', 'preview-scenario', 'preview-width', 'preview-row', 'show-host-preferences', 'apply-host-preferences', 'event-refresh'],
  review: ['close-history', 'compare-saved', 'export-draft', 'discard-to-saved', 'accept-repair', 'accept-import', 'cancel-import', 'select-import', 'full-import'],
  managers: ['apply-color', 'reload-profiles', 'reload-sources', 'save-source', 'close-reuse', 'accept-reuse', 'reuse-references', 'reuse-layout', 'reuse-sources', 'close-packages', 'refresh-package', 'reload-packages', 'cancel-package-review', 'pause-progress'],
  tasks: ['close-tasks', 'reload-tasks', 'task-identity', 'task-search', 'task-evidence', 'task-filter'],
} as const;

export type ShortcutAction = typeof SHORTCUT_GROUPS[keyof typeof SHORTCUT_GROUPS][number];
export type ShortcutBindings = Partial<Record<ShortcutAction, string>>;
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
const nativeActions = new Set(Object.values(scenarios.native).flatMap(({ defaults }) => Object.keys(defaults)));
const nativeReserved: readonly string[] = ['Ctrl+D', 'Ctrl+X', 'Ctrl+Z'];
const reservedControl = new Set(['Ctrl+C', 'Ctrl+G', 'Ctrl+H', 'Ctrl+I', 'Ctrl+J', 'Ctrl+K', 'Ctrl+M', 'Ctrl+U']);

export function keyToken(event: TextKey): string | null {
  if (event.text || event.paste || event.meta || event.overflow) return null;
  if (event.ctrl) {
    if (event.key === '/' || event.key === '_') return 'Ctrl+/';
    return event.key.length === 1 && /^[a-z]$/i.test(event.key) ? 'Ctrl+' + event.key.toUpperCase() : null;
  }
  switch (event.key) {
    case ' ': case 'space': return 'Space';
    case 'return': case 'enter': return 'Enter';
    case 'left': return 'Left';
    case 'right': return 'Right';
    case 'escape': case 'esc': return 'Esc';
    default: return event.key.length === 1 && /^[!-~]$/.test(event.key) ? event.key.toUpperCase() : null;
  }
}

export function assignableKey(key: string): boolean {
  if (key.length === 1) return /^[!-`{-~]$/.test(key);
  return ['Space', 'Enter', 'Left', 'Right'].includes(key) ||
    key.length === 6 && /^Ctrl\+[A-Z]$/.test(key) && !reservedControl.has(key);
}

function assignableInContexts(action: ShortcutAction, key: string): boolean {
  return assignableKey(key) && (action !== 'save-source' || key.startsWith('Ctrl+')) &&
    surfaces.every(surface => Object.values(scenarios[surface]).every(({ defaults, fixed }) => !defaults[action] || !fixed.includes(key)));
}

export function isNativeReservedKey(action: ShortcutAction, key: string): boolean {
  return reservedNativeKeys(action).includes(key);
}

export function reservedNativeKeys(action: ShortcutAction): readonly string[] {
  return nativeActions.has(action) ? nativeReserved : [];
}

export function canAssignKey(action: ShortcutAction, key: string): boolean {
  return !isNativeReservedKey(action, key) && assignableInContexts(action, key);
}

function bindingMap(value: unknown, accept: (action: ShortcutAction, key: string) => boolean): value is ShortcutBindings {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([action, key]) =>
    actions.includes(action as ShortcutAction) && typeof key === 'string' && accept(action as ShortcutAction, key));
}

export function isBindingMap(value: unknown): value is ShortcutBindings {
  return bindingMap(value, canAssignKey);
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

function findConflict(bindings: ShortcutBindings, registry: typeof scenarios): ShortcutConflict | null {
  for (const surface of surfaces) {
    for (const context of Object.keys(registry[surface]) as ShortcutContext[]) {
      const { defaults } = registry[surface][context], used = new Map<string, ShortcutAction>();
      // A modified source binding can expose Save on this page. Its key
      // remains available even while progress is being observed.
      if (context === 'sources' && bindings['pause-progress'] !== undefined) {
        const save = configuredKeys(registry[surface].list.defaults, bindings, 'save')[0];
        if (save && bindings['pause-progress'] === save)
          return { surface, context, key: save, first: 'save', second: 'pause-progress' };
      }
      for (const action of Object.keys(defaults) as ShortcutAction[]) {
        for (const key of effectiveKeys(defaults, bindings, action)) {
          const first = used.get(key);
          if (first) return { surface, context, key, first, second: action };
          used.set(key, action);
        }
      }
    }
  }
  return null;
}

export function shortcutConflict(bindings: ShortcutBindings): ShortcutConflict | null {
  return findConflict(bindings, scenarios);
}

/** Project only maps accepted by an earlier editor, preserving the revision of the original bytes. */
export function readShortcutBindings(value: unknown, previouslyIgnored: readonly string[] = []): { bindings: ShortcutBindings; warning: LocalizedText | null } | null {
  if (isBindingMap(value) && !shortcutConflict(value)) return { bindings: value, warning: null };
  if (!bindingMap(value, (action, key) => assignableInContexts(action, key) ||
    action === 'event-refresh' && key === 'Enter' || action === 'reload-sources' && (key === 'Left' || key === 'Right'))) return null;
  // Validate the original map before restoring presets. The host-reserved overrides
  // predate both Enter changes; source arrows alone were still writable afterwards.
  const retired = actions.filter(action => value[action] !== undefined && !canAssignKey(action, value[action]!));
  if (!retired.length) return null;
  const hasHostOverrides = retired.some(action => isNativeReservedKey(action, value[action]!));
  // Backends that reported skipped bindings already enforced the host reservations.
  if (previouslyIgnored.length && hasHostOverrides) return null;
  const previous = hasHostOverrides ? beforeHostReservations :
    value['event-refresh'] === 'Enter' ? beforeSettingsEnter : scenarios;
  if (findConflict(value, previous)) return null;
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
  return (Object.keys(defaults) as ShortcutAction[]).find(action => effectiveKeys(defaults, bindings, action).includes(key)) ?? null;
}

export function shortcutKeyLabel(key: string): string {
  return key === 'Left' ? '←' : key === 'Right' ? '→' : key;
}

export function shortcutHint(surface: EditorSurface, context: ShortcutContext, bindings: ShortcutBindings, ...commands: ShortcutAction[]): string {
  const { defaults } = scenarios[surface][context];
  const keys = commands.map(action => effectiveKeys(defaults, bindings, action)[0]).filter((key): key is string => key !== undefined);
  if (keys.length > 1 && keys.every(key => key.startsWith('Ctrl+') && key.length === 6))
    return 'Ctrl+' + keys.map(key => key.slice(5)).join('/');
  return keys[0] === 'Left' && keys[1] === 'Right' && keys.length === 2 ? '←→' : keys.map(shortcutKeyLabel).join('/');
}

export function shortcutAliases(surface: EditorSurface, context: ShortcutContext, bindings: ShortcutBindings, action: ShortcutAction): string {
  return effectiveKeys(scenarios[surface][context].defaults, bindings, action).map(shortcutKeyLabel).join('/');
}

export function listedShortcut(surface: EditorSurface, action: ShortcutAction, bindings: ShortcutBindings): string {
  const keys = Object.values(scenarios[surface]).flatMap(({ defaults }) => effectiveKeys(defaults, bindings, action));
  return [...new Set(keys)].map(shortcutKeyLabel).join(' / ');
}
