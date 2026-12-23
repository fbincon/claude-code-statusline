import type { Scope } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import type { Editor } from './draft.js';
import { hintLine, wrapEditorLine, type EditorLine } from './hints.js';
import { itemDetailWindow, wrapItemDetailRows } from './item-detail.js';
import { instanceName, nodes } from './instances.js';

export interface StructureControls {
  enter: string | null;
  adjust?: boolean;
  select?: boolean;
  details?: 'V' | 'Ctrl+V';
  scroll?: boolean;
}

export function structureMember(e: Editor, scope: Scope, id: string, language: Language): string {
  const members = nodes(e.draft, scope);
  const position = members.findIndex(member => member.id === id);
  return position < 0 ? id : `${position + 1}. ${instanceName(scope, members[position]!, language)}`;
}

export function structureDetails(facts: readonly string[], width: number, height: number, offset: number, key?: string) {
  const lines = facts.flatMap(text => wrapItemDetailRows([{ kind: 'body', text }], width));
  const page = itemDetailWindow(lines, offset, height - Number(height > 1), key);
  return { start: page.start, rows: height > 1 ? [...page.rows, { text: page.summary }] : [...page.rows] };
}

/** Keep the current object above the scrolling actions, and the result below them. */
export function structureRows(values: readonly string[], cursor: number, facts: readonly string[], note: EditorLine | null,
  width: number, height: number, visibleActions = 1): (EditorLine & { selected?: boolean })[] {
  const minimum = Math.min(values.length, height, visibleActions);
  const header = facts.slice(0, Math.max(0, height - minimum - Number(note !== null))).map(text => ({ text }));
  const summary = note ? wrapEditorLine(note, width).slice(0, Math.max(0, height - header.length - minimum)) : [];
  const capacity = height - header.length - summary.length;
  const start = Math.max(0, Math.min(values.length - capacity, cursor - capacity + 1));
  return [...header, ...values.slice(start, start + capacity).map((value, offset) => {
    const selected = start + offset === cursor;
    return { text: (selected ? '› ' : '  ') + value, selected };
  }), ...summary];
}

export function structureStaged(e: Editor, language: Language): EditorLine {
  const context = e.detail ? 'detail' : e.page === 'layout' ? 'layout'
    : e.page === 'settings' ? (e.advanced ? 'host-settings' : 'settings') : 'list';
  const label = t(e.profileDecision ? 'profiles.choose_save_target' : 'ui.hints.save', language);
  return hintLine('composition.structure.staged', language, { back: 'Ctrl+G', save: e.shortcuts.hint(context, 'save') }, { label });
}
