import type { ShortcutAction, ShortcutBindings, ShortcutScope, EditorSurface } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import { hintLine, joinEditorLines, prependLine, sectionDivider, wrapEditorHints, wrapEditorLine, type EditorLine } from './hints.js';
import { detailOffset } from './item-detail.js';
import {
  canAssignKey, resolveShortcut, setShortcutBinding, shortcutConflict, shortcutConflicts, shortcutContexts,
  shortcutKeyLabel, shortcutKeys, shortcutLayerValue, type ShortcutConflict, type ShortcutContext,
} from './shortcut-map.js';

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
  anchor?: { block: string; line: number };
}

export interface ShortcutReviewRow extends EditorLine {
  kind?: 'review-title' | 'review-section' | 'review-note';
}

interface ReviewBlock {
  id: string;
  rows: ShortcutReviewRow[];
}

const surfaces = ['terminal', 'native'] as const;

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
  const targets = surfaces.filter(surface =>
    scope === 'shared' ? draft[surface]?.[action] === undefined && shortcutContexts(surface, action).length : scope === surface);
  if (!targets.length) return [];
  const result: string[] = [];
  const candidates = ['J', 'M', 'Z', 'Y', 'T', 'P', 'B', 'N', 'L', 'I', 'U', 'O', 'Ctrl+Q', 'Ctrl+E', 'Ctrl+O', 'Ctrl+L', 'Ctrl+B'];
  for (const key of candidates) {
    if (!canAssignKey(action, key, scope)) continue;
    const next = setShortcutBinding(draft, scope, action, key);
    if (shortcutConflict(next)) continue;
    const effective = targets.every(surface => shortcutContexts(surface, action).every(context =>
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

interface PageBinding {
  surface: EditorSurface;
  active: readonly string[];
  pending: readonly string[];
  pages: ShortcutContext[];
  reason: string;
}

function pageBindings(
  surface: EditorSurface, action: ShortcutAction, active: ShortcutBindings, draft: ShortcutBindings, language: Language,
): PageBinding[] {
  const groups = new Map<string, PageBinding>();
  for (const context of shortcutContexts(surface, action)) {
    const before = shortcutKeys(surface, context, active, action);
    const pending = shortcutKeys(surface, context, draft, action);
    const previous = fallbackReason(surface, action, context, active, before[0]!, language);
    const reason = fallbackReason(surface, action, context, draft, pending[0]!, language) ||
      (previous ? t('shortcuts.review-previous-exception', language, { reason: previous }) : '');
    const id = JSON.stringify([before, pending, reason]);
    const group = groups.get(id) ?? { surface, active: before, pending, pages: [], reason };
    group.pages.push(context);
    groups.set(id, group);
  }
  return [...groups.values()];
}

function keysLine(keys: readonly string[]): EditorLine {
  return keys.reduce<EditorLine>((line, key) => {
    const text = shortcutKeyLabel(key);
    const span = { text, keys: [{ start: 0, end: text.length }] };
    return line.text ? joinEditorLines(line, ' / ', span) : span;
  }, { text: '' });
}

function keysChanged(binding: PageBinding): boolean {
  return binding.active.join(' ') !== binding.pending.join(' ');
}

function effectiveLine(binding: PageBinding): EditorLine {
  const active = keysLine(binding.active);
  return keysChanged(binding) ? joinEditorLines(active, ' → ', keysLine(binding.pending)) : active;
}

function bindingSource(
  bindings: ShortcutBindings, scope: ShortcutScope, action: ShortcutAction, language: Language,
): EditorLine {
  const key = shortcutLayerValue(bindings, scope, action);
  if (key === null || key === undefined && scope === 'shared')
    return { text: t('shortcuts.review-origin-default', language) };
  const source = scope === 'shared' ? 'shared' : key === undefined ? 'inherit' : 'custom';
  const title = t('shortcuts.review-origin-' + source, language);
  const displayed = key === undefined ? bindings[action] : key;
  return displayed ? joinEditorLines({ text: title }, ' ', keysLine([displayed])) : { text: title };
}

function block(id: string, width: number, ...lines: EditorLine[]): ReviewBlock {
  return { id, rows: lines.flatMap(line => wrapEditorLine(line, width)) };
}

function section(title: string, width: number, blocks: ReviewBlock[]): ReviewBlock[] {
  if (!blocks.length) return blocks;
  const text = displayWidth(title) + 4 <= width ? sectionDivider(title, width) : title;
  const heading = wrapEditorLine({ text }, width).map((line): ShortcutReviewRow => ({ ...line, kind: 'review-section' }));
  return [{ ...blocks[0]!, rows: [...heading, ...blocks[0]!.rows] }, ...blocks.slice(1)];
}

/** Keep page names intact whenever they each fit a line. */
function pageNames(pages: readonly ShortcutContext[], language: Language, width: number): EditorLine[] {
  const lines: EditorLine[] = [];
  let pending = '';
  for (const page of pages) {
    const name = shortcutPage(page, language);
    const together = pending ? pending + ' / ' + name : name;
    if (displayWidth(together) <= width) {
      pending = together;
      continue;
    }
    if (pending) lines.push({ text: pending });
    const wrapped = wrapEditorLine({ text: name }, width);
    pending = wrapped.pop()?.text ?? '';
    lines.push(...wrapped);
  }
  if (pending) lines.push({ text: pending });
  return lines;
}

function bindingBlocks(bindings: PageBinding[], language: Language, width: number): ReviewBlock[] {
  const nameWidth = Math.max(...surfaces.map(surface => displayWidth(scopeLabel(surface, language))));
  const keyWidth = Math.max(0, ...bindings.map(binding => displayWidth(effectiveLine(binding).text)));
  const pageWidth = width - nameWidth - keyWidth - 4;
  return bindings.map(binding => {
    const name = scopeLabel(binding.surface, language);
    const keys = effectiveLine(binding);
    let rows: ShortcutReviewRow[];
    if (pageWidth >= 22) {
      const prefix = name + ' '.repeat(nameWidth - displayWidth(name) + 2);
      const afterKeys = ' '.repeat(keyWidth - displayWidth(keys.text) + 2);
      rows = pageNames(binding.pages, language, pageWidth).map((label, index) => index === 0
        ? joinEditorLines(prependLine(prefix, keys), afterKeys, label)
        : prependLine(' '.repeat(width - pageWidth), label));
    } else {
      rows = [
        ...wrapEditorLine(joinEditorLines({ text: name }, ' · ', keys), width),
        ...pageNames(binding.pages, language, width - 2).map(line => prependLine('  ', line)),
      ];
    }
    if (binding.reason) rows.push(...wrapEditorLine({ text: binding.reason }, width - 2)
      .map((line): ShortcutReviewRow => ({ ...prependLine('  ', line), kind: 'review-note' })));
    return { id: binding.surface + ':' + binding.pages[0], rows };
  });
}

function actionBlocks(
  action: ShortcutAction, active: ShortcutBindings, draft: ShortcutBindings, language: Language, width: number,
) {
  const tr = (key: string) => t('shortcuts.' + key, language);
  const bindings = surfaces.flatMap(surface => pageBindings(surface, action, active, draft, language));
  const sourceScopes = ['shared', ...surfaces.filter(surface => shortcutContexts(surface, action).length)] as const;
  const sources = sourceScopes.map((scope) => {
    const before = bindingSource(active, scope, action, language);
    const after = bindingSource(draft, scope, action, language);
    const value = before.text === after.text ? before : joinEditorLines(before, ' → ', after);
    return block(scope + '-binding', width, hintLine('shortcuts.review-scope-summary', language,
      { binding: value }, { scope: scopeLabel(scope, language) }));
  });
  const title = tr('review-page-bindings') + (bindings.some(keysChanged) ? ' · ' + tr('key-changes') : '');
  const blocks = [
    ...section(tr('review-exceptions'), width, bindingBlocks(bindings.filter(binding => binding.reason), language, width)),
    ...section(title, width, bindingBlocks(bindings.filter(binding => !binding.reason), language, width)),
    ...section(tr('review-binding-sources'), width, sources),
  ];
  if (action === 'save' || action === 'reload-sources') {
    for (const surface of surfaces) {
      if (shortcutKeys(surface, 'list', draft, 'save')[0] === shortcutKeys(surface, 'sources', draft, 'reload-sources')[0])
        blocks.push(block(surface + ':save-precedence', width, { text: scopeLabel(surface, language) + ' · ' + tr('save-precedence') }));
    }
  }
  if (action === 'preview-scenario') blocks.push(block('paste-tip', width, { text: tr('paste-tip') }));
  return { blocks, changed: bindings.some(keysChanged) ||
    sourceScopes.some(scope => shortcutLayerValue(active, scope, action) !== shortcutLayerValue(draft, scope, action)) };
}

function reviewWindow(blocks: ReviewBlock[], review: ShortcutReview, capacity: number, movement?: string) {
  const rows = blocks.flatMap(({ id, rows }) => rows.map((row, line) => ({ row, block: id, line, length: rows.length })));
  const visible = Math.max(1, capacity);
  const anchored = review.anchor && rows.findIndex(row => row.block === review.anchor!.block &&
    row.line === Math.min(review.anchor!.line, row.length - 1));
  const offset = typeof anchored === 'number' && anchored >= 0 ? anchored : review.scroll;
  const bound = (start: number) => detailOffset(rows.length, start, visible);
  const endOf = (start: number) => {
    const end = Math.min(start + visible, rows.length);
    const next = rows[end];
    const blockStart = next && end - next.line;
    // Start a section on the next page if it fits there as a whole.
    return next && blockStart !== undefined && blockStart > start && next.length <= visible ? blockStart : end;
  };
  let start = bound(offset);
  if (movement === 'pagedown') {
    start = bound(endOf(start));
  } else if (movement === 'pageup' && start > 0) {
    const first = Math.max(0, start - visible);
    const row = rows[first]!;
    const nextBlock = first + row.length - row.line;
    const previous = row.line && nextBlock < start ? nextBlock : first;
    // Starting partway through a block after line scrolling can leave a gap
    // if the preceding page moved that whole block onto the following page.
    const end = endOf(previous);
    start = end < start ? end : previous;
  } else {
    start = detailOffset(rows.length, start, visible, movement);
  }
  const end = endOf(start);
  const row = rows[start];
  return {
    start, anchor: row && { block: row.block, line: row.line },
    rows: rows.slice(start, end).map(part => part.row),
    summary: rows.length > visible ? `${start + 1}–${end}/${rows.length}` : '',
  };
}

export function shortcutReviewPage(
  review: ShortcutReview, scope: ShortcutScope, selected: ShortcutAction | null, active: ShortcutBindings,
  draft: ShortcutBindings, language: Language, width: number, height: number, columns: number, movement?: string,
) {
  const tr = (key: string, params?: Record<string, unknown>) => t('shortcuts.' + key, language, params);
  const groups = conflictGroups(draft);
  const index = Math.min(review.index, Math.max(0, groups.length - 1));
  const conflict = groups[index];
  let title = selected ? tr('action.' + selected) : tr('title');
  let subtitle = scopeLabel(scope, language);
  const blocks: ReviewBlock[] = [];
  const jump = conflict && (conflict.second === selected ? conflict.first : conflict.second);
  if (conflict && jump) {
    const { key, surface, first, second, pages } = conflict;
    title = tr('conflicts') + ' ' + (index + 1) + '/' + groups.length;
    subtitle = tr('review-conflict-side', { surface: scopeLabel(surface, language), key: shortcutKeyLabel(key) });
    blocks.push(
      block('actions', width, { text: '• ' + tr('action.' + first) }, { text: '• ' + tr('action.' + second) }),
      ...section(tr('review-affected-pages'), width, [block('pages', width, ...pageNames(pages, language, width))]),
      block('jump', width, hintLine('shortcuts.jump', language, { enter: 'Enter' }, { action: tr('action.' + jump) })),
    );
  } else if (selected) {
    const details = actionBlocks(selected, active, draft, language, width);
    if (details.changed) subtitle += ' · ' + tr('review-pending');
    blocks.push(...details.blocks);
  }
  const jumpScope = conflict && jump && (scope !== 'shared' || draft[conflict.surface]?.[jump] !== undefined)
    ? conflict.surface : scope;
  const target = jump ?? selected;
  if (target) {
    const suggestions = suggestedShortcutKeys(draft, jumpScope, target);
    if (suggestions.length) {
      const keys = keysLine(suggestions);
      if (conflict) {
        const heading = tr('review-suggestions-for', { action: tr('action.' + target), scope: scopeLabel(jumpScope, language) });
        blocks.push(...section(heading, width, [block('suggestions', width, keys)]));
      } else {
        blocks.push(block('suggestions', width, hintLine('shortcuts.suggestions', language, { keys })));
      }
    }
  }
  if (displayWidth(title) > width) blocks.unshift(block('full-title', width, { text: title }));
  if (selected && !conflict) {
    const id = t('review.value.id', language) + ' · ' + selected;
    blocks.push({ id: 'action-id', rows: wrapEditorLine({ text: id }, width)
      .map(line => ({ ...line, kind: 'review-note' })) });
  }
  const base = [
    ...(groups.length > 1 ? [hintLine('shortcuts.switch-conflict', language, { arrows: '← →' })] : []),
    ...(conflict ? [hintLine('shortcuts.review-jump', language, { enter: 'Enter' })] : []),
    hintLine('shortcuts.back-help', language, { back: 'Ctrl+G' }),
  ];
  const wrapFooter = (hints: EditorLine[]) => wrapEditorHints(hints.reduce(
    (line, hint) => line.text ? joinEditorLines(line, ' · ', hint) : hint, { text: '' },
  ), columns);
  let footer = wrapFooter(base);
  const inline = width >= 64 && displayWidth(title + ' · ' + subtitle) + 16 <= width;
  const headings = inline ? 1 : 2;
  if (blocks.reduce((total, entry) => total + entry.rows.length, 0) > height - footer.length - headings) {
    const keys = columns >= 64 ? 'PgUp/PgDn Home/End' : 'PgUp/PgDn';
    const scrollKeys = '↑↓';
    const scroll = joinEditorLines(
      { text: scrollKeys + ' ' + t('ui.hints.scroll', language), keys: [{ start: 0, end: scrollKeys.length }] },
      ' · ', hintLine('shortcuts.review-page', language, { keys }),
    );
    footer = wrapFooter([scroll, ...base]);
  }
  const page = reviewWindow(blocks, review, height - footer.length - headings, movement);
  const caption = page.summary
    ? clip(subtitle, Math.max(1, width - displayWidth(page.summary) - 3)) + ' · ' + page.summary : subtitle;
  const header: ShortcutReviewRow[] = inline
    ? [{ text: clip(title + ' · ' + caption, width), kind: 'review-title' }]
    : [{ text: clip(title, width), kind: 'review-title' }, { text: clip(caption, width), kind: 'review-note' }];
  return { ...page, header, footer, jump, jumpScope, index, count: groups.length };
}
