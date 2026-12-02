import type { Scope } from '../contracts/ui.js';
import type { Editor } from './draft.js';
import { t, type Language } from '../i18n/messages.js';
import { hintLine, type EditorLine } from './hints.js';
import type { TextKey } from './text-input.js';
import { groupMemberRuns } from './groups.js';

/** File, confirmation and observation pages give the sample space to the current task. */
export function usesFullEditorBody(editor: Editor, rows: number): boolean {
    const profilePage = editor.profiles?.page;
    const group = editor.groupManager;
    const groupGuidance = rows < 20 && group?.page === 'list' && !groupMemberRuns(editor.draft.display, group.scope, null).length;
    return Boolean(editor.packages || editor.taskViewer || editor.sources || editor.itemInspection || editor.alignmentManager ||
        groupGuidance || (group && (group.page === 'confirm' || group.detailScroll !== null)) || editor.changeReview?.input ||
        editor.changeReview?.kind === 'structure' || editor.changeReview?.confirm || (editor.changeReview && rows < 20) || editor.reuse?.page === 'path' ||
        profilePage === 'form' || profilePage === 'confirm' || profilePage === 'dirty' || profilePage === 'target');
}

export function initialItemSetting(rows: readonly { key: string }[]): string {
    return ['item:text', 'item:label'].find(key => rows.some(row => row.key === key)) ?? rows[0]?.key ?? '';
}

export function catalogEmptyLine(editor: Editor, language: Language, editingSearch = false): EditorLine {
    if (editor.adding) return { text: t('catalog.search.no_types', language) };
    const key = editor.shortcuts.hint('list', 'add-item');
    return editingSearch ? hintLine('catalog.search.confirm_catalog', language, { enter: 'Tab', key })
        : hintLine('catalog.search.open_catalog', language, { key });
}

export function searchMatchSummary(editor: Editor, scope: Scope, matching: readonly { id: string }[], language: Language): string {
    const enabled = editor.adding
        ? new Set([...editor.typeStates(scope)].filter(([, state]) => state.enabled).map(([id]) => id))
        : new Set(editor.items(scope));
    return t('composition.match_counts', language, { count: matching.length, enabled: matching.filter(item => enabled.has(item.id)).length });
}

export function searchDetailsKey(editor: Editor, scope: Scope): string | null {
  const key = editor.shortcuts.hint(editor.adding ? 'picker' : 'list', 'item-details');
  const { selected } = editor.listContext(scope);
  return key.startsWith('Ctrl+') && selected && editor.matches(scope, selected).length > 0 ? key : null;
}

/** These commands keep the current query and give control to the result list. */
export function searchHandoff(editor: Editor, scope: Scope, event: TextKey & { shift?: boolean }): 'results' | 'navigate' | 'item-details' | null {
  if (event.text || event.paste || event.overflow || event.meta || event.shift) return null;
  if (event.ctrl) {
    const action = editor.shortcuts.action(editor.adding ? 'picker' : 'list', event);
    return action === 'item-details' && searchDetailsKey(editor, scope) ? action : null;
  }
  if (event.key === 'tab') return 'results';
  return ['up', 'down', 'pageup', 'pagedown'].includes(event.key) ? 'navigate' : null;
}

export const SETTING_KEYS = [
  'colors',
  'palette',
  'preview-background',
  'directory-style',
  'separator-style',
  'padding',
  'refresh_interval',
  'vim-indicator',
  'scope-labels',
  'settings-subagent-statusline',
] as const;

export function settingsKeys(advanced: boolean): string[] {
  return [...SETTING_KEYS, ...(advanced ? ['host-theme', 'host-verbose'] : [])];
}

export function itemKey(scope: string, id: string): string {
  return `item-${scope}:${id}`;
}

export function pageWindow(
  keys: readonly string[],
  selected: string,
  capacity: number,
) {
  const size = Math.max(1, capacity);
  const index = Math.max(0, keys.indexOf(selected));
  const start = Math.floor(index / size) * size;
  return {
    start,
    end: Math.min(keys.length, start + size),
    size,
    page: Math.floor(start / size) + 1,
    pages: Math.max(1, Math.ceil(keys.length / size)),
  };
}

export function pageSelection(
  keys: readonly string[],
  selected: string,
  capacity: number,
  delta: -1 | 1,
): string {
  const window = pageWindow(keys, selected, capacity);
  const page = Math.max(0, Math.min(window.pages - 1, window.page - 1 + delta));
  const offset = Math.max(0, keys.indexOf(selected)) - window.start;
  return keys[Math.min(keys.length - 1, page * window.size + offset)] || '';
}

export function pickerInstanceSelection(keys: readonly string[], selectedId: string, capacity: number, key: string): string {
  if (!keys.length) return '';
  if (key === 'home') return keys[0]!;
  if (key === 'end') return keys[keys.length - 1]!;
  if (!['up', 'down', 'pageup', 'pagedown'].includes(key)) return selectedId;

  const index = keys.indexOf(selectedId);
  if (index < 0) return keys[0]!;
  if (key === 'pageup' || key === 'pagedown') return pageSelection(keys, selectedId, capacity, key === 'pageup' ? -1 : 1);
  const next = index + (key === 'up' ? -1 : 1);
  return keys[Math.max(0, Math.min(keys.length - 1, next))]!;
}

interface GroupedRow {
  key: string;
  group: string;
}

export interface FormPage {
  start: number;
  end: number;
  lines: { group: string; index: number | null }[];
}

/** Pack actual field/header rows; a heading always stays with its first field. */
export function formPages(rows: readonly GroupedRow[], height: number): FormPage[] {
  const limit = Math.max(1, height);
  const pages: FormPage[] = [];
  let index = 0;
  while (index < rows.length) {
    const page: FormPage = { start: index, end: index, lines: [] };
    let group: string | null = null;
    while (index < rows.length) {
      const row = rows[index]!;
      const heading = limit > 1 && row.group !== group;
      if (page.lines.length + 1 + Number(heading) > limit) break;
      if (heading) page.lines.push({ group: row.group, index: null });
      page.lines.push({ group: row.group, index });
      group = row.group;
      page.end = ++index;
    }
    pages.push(page);
  }
  return pages.length ? pages : [{ start: 0, end: 0, lines: [] }];
}

export function formWindow(rows: readonly GroupedRow[], selected: string, height: number) {
  const pages = formPages(rows, height);
  const index = Math.max(0, rows.findIndex((row) => row.key === selected));
  const page = Math.max(0, pages.findIndex((p) => index >= p.start && index < p.end));
  return { ...pages[page]!, page: page + 1, pages: pages.length };
}

export function formSelection<Key extends string>(rows: readonly (GroupedRow & { key: Key })[], selected: string, height: number, delta: -1 | 1): Key | '' {
  const pages = formPages(rows, height);
  const window = formWindow(rows, selected, height);
  const target = pages[Math.max(0, Math.min(pages.length - 1, window.page - 1 + delta))]!;
  const offset = Math.max(0, rows.findIndex((row) => row.key === selected)) - window.start;
  return rows[Math.min(target.end - 1, target.start + offset)]?.key ?? '';
}
