import type { ShortcutAction, ShortcutBindings, ShortcutScope, EditorSurface } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { hintLine, joinEditorLines, wrapEditorHints, type EditorLine } from './hints.js';
import { itemDetailWindow } from './item-detail.js';
import {
  canAssignKey, resolveShortcut, setShortcutBinding, shortcutConflict, shortcutConflicts, shortcutContexts,
  shortcutKeyLabel, shortcutKeys, shortcutLayerLabel, type ShortcutConflict, type ShortcutContext,
} from './shortcut-map.js';
import { wrapText } from './text.js';

const contextTitles: Record<ShortcutContext, string> = {
  list: 'composition.configured_title',
  picker: 'composition.picker',
  detail: 'ui.hints.item_format',
  layout: 'native.tabs.layout',
  settings: 'native.tabs.settings',
  'host-settings': 'native.ui.client.draw.claude_preferences',
  'numeric-settings': 'settings.padding',
  'refresh-settings': 'settings.refresh_interval',
  quick: 'quick.title',
  'import-review': 'review.title',
  'import-selection': 'review.selection_title',
  history: 'history.title',
  repair: 'history.structure',
  groups: 'composition.groups.title',
  colors: 'colors.title',
  'icon-picker': 'icons.choose',
  profiles: 'profiles.title',
  sources: 'sources.title',
  'source-form': 'sources.edit_title',
  reuse: 'reuse.action',
  'reuse-review': 'reuse.review',
  'reuse-groups': 'reuse.groups',
  'reuse-complete': 'shortcuts.reuse-result',
  packages: 'package.ui.title',
  tasks: 'task.title',
};

export interface ShortcutReview {
  index: number;
  scroll: number;
}

interface ConflictGroup extends ShortcutConflict {
  pages: ShortcutContext[];
}

export function shortcutPage(context: ShortcutContext, language: Language): string {
  return t(contextTitles[context], language);
}

export function scopeLabel(scope: ShortcutScope, language: Language): string {
  return t('shortcuts.' + scope + '-short', language);
}

function conflictGroups(draft: ShortcutBindings): ConflictGroup[] {
  const groups = new Map<string, ConflictGroup>();
  for (const conflict of shortcutConflicts(draft)) {
    const { surface, first, second, key, context } = conflict;
    const id = [surface, ...[first, second].sort(), key].join(':');
    const group = groups.get(id);
    if (group) group.pages.push(context);
    else groups.set(id, { ...conflict, pages: [context] });
  }
  return [...groups.values()];
}

/** Suggest a key only when saving the complete proposed map would work. */
export function suggestedShortcutKeys(draft: ShortcutBindings, scope: ShortcutScope, action: ShortcutAction): string[] {
  const surfaces = (['terminal', 'native'] as const).filter(surface =>
    scope === 'shared' ? draft[surface]?.[action] === undefined && shortcutContexts(surface, action).length : scope === surface);
  if (!surfaces.length) return [];
  const result: string[] = [];
  const candidates = ['J', 'M', 'Z', 'Y', 'T', 'P', 'B', 'N', 'L', 'I', 'U', 'O', 'Ctrl+Q', 'Ctrl+E', 'Ctrl+O', 'Ctrl+L', 'Ctrl+B'];
  for (const key of candidates) {
    if (!canAssignKey(action, key, scope)) continue;
    const next = setShortcutBinding(draft, scope, action, key);
    if (shortcutConflict(next)) continue;
    const effective = surfaces.every(surface => shortcutContexts(surface, action).every(context =>
      !shortcutKeys(surface, context, draft, action).includes(key) && shortcutKeys(surface, context, next, action).includes(key)));
    if (effective) result.push(key);
    if (result.length === 3) break;
  }
  return result;
}

function fallbackReason(
  surface: EditorSurface, action: ShortcutAction, context: ShortcutContext, draft: ShortcutBindings,
  effective: string, language: Language,
): string {
  const local = draft[surface]?.[action];
  const configured = local === undefined ? draft[action] : local;
  const preferred = configured ?? shortcutKeys(surface, context, {}, action)[0]!;
  if (effective === preferred) return '';
  let owner: ShortcutAction;
  if (context === 'picker' && (action === 'undo' || action === 'redo')) owner = 'close-picker';
  else if (context === 'colors' && action === 'preview-row') owner = 'apply-color';
  else if (action === 'pause-progress') owner = resolveShortcut(surface, context, { key: 'u' }, draft) ?? 'save';
  else return '';
  return t('shortcuts.fallback', language, {
    action: t('shortcuts.action.' + owner, language), key: shortcutKeyLabel(effective), preferred: shortcutKeyLabel(preferred),
  });
}

function actionImpact(
  surface: EditorSurface, action: ShortcutAction, active: ShortcutBindings, draft: ShortcutBindings, language: Language,
): string[] {
  const contexts = shortcutContexts(surface, action);
  if (!contexts.length) return [];
  const rows = [layerChange(surface, action, active, draft, language)];
  const groups = new Map<string, { keys: string; pages: string[]; reason: string }>();
  for (const context of contexts) {
    const before = shortcutKeys(surface, context, active, action).map(shortcutKeyLabel).join(' / ');
    const pending = shortcutKeys(surface, context, draft, action);
    const after = pending.map(shortcutKeyLabel).join(' / ');
    const reason = fallbackReason(surface, action, context, draft, pending[0]!, language);
    const keys = before === after ? before : before + ' → ' + after;
    const id = keys + '\n' + reason;
    const group = groups.get(id) ?? { keys, pages: [], reason };
    group.pages.push(shortcutPage(context, language));
    groups.set(id, group);
  }
  for (const group of groups.values()) {
    rows.push(group.keys + ' · ' + group.pages.join(' / '));
    if (group.reason) rows.push(group.reason);
  }
  if ((action === 'save' || action === 'reload-sources') &&
      shortcutKeys(surface, 'list', draft, 'save')[0] === shortcutKeys(surface, 'sources', draft, 'reload-sources')[0])
    rows.push(t('shortcuts.save-precedence', language));
  return rows;
}

function layerChange(
  scope: ShortcutScope, action: ShortcutAction, active: ShortcutBindings, draft: ShortcutBindings, language: Language,
): string {
  const before = shortcutLayerLabel(active, scope, action, language);
  const after = shortcutLayerLabel(draft, scope, action, language);
  const name = scope === 'shared' ? scopeLabel(scope, language) : t('shortcuts.' + scope, language);
  return name + ' · ' + (before === after ? after : before + ' → ' + after);
}

export function shortcutReviewPage(
  review: ShortcutReview, scope: ShortcutScope, selected: ShortcutAction | null, active: ShortcutBindings,
  draft: ShortcutBindings, language: Language, width: number, height: number, columns: number, movement?: string,
) {
  const tr = (key: string, params?: Record<string, unknown>) => t('shortcuts.' + key, language, params);
  const groups = conflictGroups(draft);
  const index = Math.min(review.index, Math.max(0, groups.length - 1));
  const conflict = groups[index];
  const back = hintLine('shortcuts.back-help', language, { back: 'Ctrl+G' });
  const controls = conflict ? hintLine('shortcuts.review-help', language, { arrows: '←→', enter: 'Enter' })
    : { text: '↑↓ ' + t('ui.hints.scroll', language), keys: [{ start: 0, end: 2 }] };
  const footer = wrapEditorHints(joinEditorLines(controls, ' · ', back), columns);
  const lines: string[] = [];
  const title = conflict ? tr('conflicts') + ' ' + (index + 1) + '/' + groups.length : scopeLabel(scope, language);
  const jump = conflict && (conflict.second === selected ? conflict.first : conflict.second);
  if (conflict && jump) {
    const { key, surface, first, second, pages } = conflict;
    lines.push(tr('conflict', {
      key: shortcutKeyLabel(key), first: tr('action.' + first), second: tr('action.' + second), editor: tr(surface),
    }), tr('jump', { enter: 'Enter', action: tr('action.' + jump) }), pages.map(page => shortcutPage(page, language)).join(' / '));
  } else if (selected) {
    lines.push(tr('action.' + selected) + ' · ' + selected);
    lines.push(scope === 'shared' ? tr('shared-help') : tr('override-help', { inherit: 'Delete', preset: 'Backspace' }));
    lines.push(tr('key-changes'));
    lines.push(layerChange('shared', selected, active, draft, language));
    for (const surface of ['terminal', 'native'] as const) {
      lines.push(...actionImpact(surface, selected, active, draft, language));
    }
    if (selected === 'preview-scenario') lines.push(tr('paste-tip'));
  }
  const jumpScope = conflict && jump && (scope !== 'shared' || draft[conflict.surface]?.[jump] !== undefined)
    ? conflict.surface : scope;
  const target = jump ?? selected;
  if (target) {
    const suggestions = suggestedShortcutKeys(draft, jumpScope, target);
    if (suggestions.length) lines.push(tr('suggestions', { keys: suggestions.join(' · ') }));
  }
  const page = itemDetailWindow(wrapText(lines, width), review.scroll, height - footer.length - 1, movement);
  const heading = title + ' · ' + page.summary;
  return { rows: page.rows, heading, footer, jump, jumpScope, start: page.start, index, count: groups.length };
}
