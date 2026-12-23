import type { AlignmentDraft, AlignmentRef, DisplayDraft } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { alignmentUnits, editAlignment, refKey, validAlignments, type AlignmentUnit } from './alignments.js';
import type { Editor } from './draft.js';
import type { EditorLine } from './hints.js';
import { newInstance } from './instances.js';
import { structureDetails, structureMember, structureRows, structureStaged, type StructureControls } from './structure-view.js';
import type { TextKey } from './text-input.js';

export interface AlignmentManager {
  page: 'list' | 'actions' | 'form' | 'confirm';
  cursor: number;
  selected: string | null;
  column: number;
  columns: AlignmentRef[][];
  detailScroll: number | null;
  error: boolean;
  staged: boolean;
}

export function openAlignments(e: Editor): void {
  e.alignmentManager = { page: 'list', cursor: 0, selected: null, column: 0, columns: [[]], detailScroll: null, error: false, staged: false };
}

function form(m: AlignmentManager, value?: AlignmentDraft): void {
  m.page = 'form';
  m.cursor = 0;
  m.selected = value?.id ?? null;
  m.columns = value?.columns.map(column => [...column]) ?? [[]];
  m.column = 0;
  m.error = false;
  m.staged = false;
}

function context(display: DisplayDraft, selected: string | null) {
  const { layout, instances, groups } = display;
  const relations = layout.alignments ?? [];
  const units = alignmentUnits(layout, instances, groups);
  const byRef = new Map(units.map(unit => [refKey(unit.ref), unit]));
  const others = relations.filter(relation => relation.id !== selected);
  const rowSide = (unit: AlignmentUnit) => `${unit.row}:${unit.side}`;
  const occupied = new Set(others.flatMap(relation => relation.columns.flatMap(column => column.flatMap(ref => {
    const unit = byRef.get(refKey(ref));
    return unit ? [rowSide(unit)] : [];
  }))));
  const available = units.filter(unit => !occupied.has(rowSide(unit)));
  let candidateId = selected ?? 'alignment-candidate';
  for (let index = 1; !selected && relations.some(relation => relation.id === candidateId); index++) candidateId = `alignment-candidate-${index}`;
  return { relations, byRef, available, others, candidateId };
}

type Context = ReturnType<typeof context>;

function canAlign(units: readonly AlignmentUnit[]): boolean {
  return (['left', 'right'] as const).some(side => new Set(units.filter(unit => unit.side === side).map(unit => unit.row)).size >= 2);
}

function creationBlock(display: DisplayDraft, available: readonly AlignmentUnit[]): string | null {
  if (display.layout.mode !== 'explicit') return 'alignment.explicit';
  if (display.layout.rows.length < 2) return 'alignment.need_rows';
  return canAlign(available) ? null : 'alignment.need_units';
}

function columnChoices(m: AlignmentManager, view: Context, columnIndex: number, row?: number): AlignmentUnit[] {
  const location = (ref: AlignmentRef) => view.byRef.get(refKey(ref));
  const column = (m.columns[columnIndex] ?? []).map(location);
  const side = column.find(unit => unit && unit.row !== row)?.side;
  const order = m.columns.map(values => values.map(location));
  return view.available.filter(unit => (row === undefined || unit.row === row) && (!side || side === unit.side) &&
    order.every((other, index) => index === columnIndex || other.every(placed => !placed || placed.row !== unit.row || placed.side !== unit.side ||
      (index < columnIndex ? placed.position < unit.position : placed.position > unit.position))));
}

function formSelection(display: DisplayDraft, m: AlignmentManager, view: Context) {
  const row = m.cursor - 1;
  if (row < 0) return { key: m.columns.length > 1 ? 'alignment.choose_column' : null, adjust: m.columns.length > 1 };
  if (row < display.layout.rows.length) {
    const adjust = columnChoices(m, view, m.column, row).length > 0;
    return { key: adjust ? 'alignment.choose_unit' : null, adjust };
  }
  const ready = validAlignments([...view.others, { id: view.candidateId, columns: m.columns }], display.layout, display.instances, display.groups);
  switch (row - display.layout.rows.length) {
    case 0: return { key: ready && canAlign(columnChoices(m, view, m.columns.length)) ? 'alignment.add_column' : null, adjust: false };
    case 1: return { key: m.columns.length > 1 || m.columns[0]!.length ? 'alignment.remove_column' : null, adjust: false };
    default: return { key: ready ? 'alignment.apply' : null, adjust: false };
  }
}

export function alignmentControls(e: Editor): StructureControls {
  const m = e.alignmentManager!, display = e.draft.display, view = context(display, m.page === 'list' ? null : m.selected);
  if (m.detailScroll !== null) return { enter: null, scroll: true };
  if (m.page === 'list') {
    const relation = view.relations[m.cursor], canCreate = !creationBlock(display, view.available);
    return { enter: relation ? 'alignment.open' : canCreate ? 'alignment.create' : null,
      select: view.relations.length + Number(canCreate) > 1, ...(relation && { details: 'V' }) };
  }
  if (m.page === 'actions') return { enter: m.cursor === 0 ? 'alignment.edit' : 'alignment.remove', select: true, details: 'V' };
  if (m.page === 'confirm') return { enter: m.cursor === 0 ? 'composition.structure.keep' : 'alignment.remove', select: true, details: 'V' };
  const { key: enter, adjust } = formSelection(display, m, view);
  return { enter, adjust, select: true, ...(m.selected && { details: 'V' }) };
}

function alignmentFacts(e: Editor, language: Language, view: Context, relation: AlignmentDraft, complete: boolean): string[] {
  const position = view.relations.indexOf(relation) + 1;
  const caption = t('alignment.relation', language, { number: position, id: relation.id });
  const included = [...new Set(relation.columns.flatMap(column => column.flatMap(ref => {
    const unit = view.byRef.get(refKey(ref));
    return unit ? [unit.row + 1] : [];
  })))].sort((a, b) => a - b);
  const summary = t('alignment.rows_columns', language, { rows: included.join(', '), columns: relation.columns.length });
  const units = relation.columns.flatMap((column, index) => [t('alignment.column_number', language, { number: index + 1 }),
    ...column.flatMap(ref => {
      const unit = view.byRef.get(refKey(ref));
      if (!unit) return [];
      const members = unit.ids.map(id => structureMember(e, 'main', id, language));
      const names = (unit.ref.kind === 'group' ? [t('alignment.group', language), ...members] : members).join(' · ');
      return [t('alignment.unit_members', language, { row: unit.row + 1, side: t(`alignment.side.${unit.side}`, language), names })];
    })]);
  return complete ? [caption, summary, ...units] : [caption, summary, ...units.slice(1, 3)];
}

function focused(m: AlignmentManager, view: Context) {
  return m.page === 'list' ? view.relations[m.cursor] : view.relations.find(relation => relation.id === m.selected);
}

export function alignmentsKey(e: Editor, event: TextKey, language: Language = 'en', width = 72, height = 12): null {
  const m = e.alignmentManager!;
  if (event.text || event.paste || event.meta || event.overflow) return null;
  const key = event.key === 'return' ? 'enter' : event.key.toLowerCase();
  const display = e.draft.display, view = context(display, m.page === 'list' ? null : m.selected);
  const relation = focused(m, view);
  if (!event.ctrl && key === 'escape' || event.ctrl && key === 'g') {
    if (m.detailScroll !== null) m.detailScroll = null;
    else if (m.page === 'list') e.alignmentManager = null;
    else if (m.page === 'confirm' || m.page === 'form' && relation) {
      m.cursor = m.page === 'confirm' ? 1 : 0;
      m.page = 'actions';
    } else {
      m.page = 'list'; m.cursor = relation ? view.relations.indexOf(relation) : view.relations.length;
    }
    m.error = false;
    return null;
  }
  if (event.ctrl) return null;
  if (m.detailScroll !== null) {
    if (relation) m.detailScroll = structureDetails(alignmentFacts(e, language, view, relation, true), width, height, m.detailScroll, key).start;
    return null;
  }
  if (key === 'v' && relation) { m.detailScroll = 0; return null; }
  const rows = display.layout.rows.length;
  const length = m.page === 'list' ? view.relations.length + Number(!creationBlock(display, view.available)) : m.page === 'form' ? rows + 4 : 2;
  if (key === 'up' || key === 'down' || key === 'tab') m.cursor = Math.max(0, Math.min(length - 1, m.cursor + (key === 'up' ? -1 : 1)));
  if (key === 'home') m.cursor = 0;
  if (key === 'end') m.cursor = Math.max(0, length - 1);
  if (m.page === 'list' && key === 'enter') {
    if (relation) { m.selected = relation.id; m.page = 'actions'; m.cursor = 0; m.staged = false; }
    else if (length) form(m);
  } else if (m.page === 'actions' && key === 'enter' && relation) {
    if (m.cursor === 0) form(m, relation);
    else { m.page = 'confirm'; m.cursor = 0; }
  } else if (m.page === 'confirm' && key === 'enter' && relation) {
    if (m.cursor === 0) { m.page = 'actions'; m.cursor = 1; }
    else stage(e, m, m.selected!, undefined, view.relations.indexOf(relation));
  } else if (m.page === 'form' && ['left', 'right', 'enter', 'space', ' '].includes(key)) {
    const { key: action, adjust } = formSelection(display, m, view);
    if (adjust && m.cursor === 0) m.column = (m.column + (key === 'left' ? m.columns.length - 1 : 1)) % m.columns.length;
    else if (adjust && m.cursor <= rows) {
      const row = m.cursor - 1, choices = columnChoices(m, view, m.column, row);
      const column = m.columns[m.column]!;
      const previous = column.find(ref => view.byRef.get(refKey(ref))?.row === row);
      const index = previous ? choices.findIndex(unit => refKey(unit.ref) === refKey(previous)) + 1 : 0;
      const next = (index + (key === 'left' ? choices.length : 1)) % (choices.length + 1);
      m.columns[m.column] = column.filter(ref => view.byRef.get(refKey(ref))?.row !== row);
      if (next) m.columns[m.column]!.push(choices[next - 1]!.ref);
    } else if (key === 'enter' && action) {
      if (m.cursor === rows + 1) { m.columns.push([]); m.column = m.columns.length - 1; m.cursor = 1; }
      else if (m.cursor === rows + 2) {
        if (m.columns.length === 1) m.columns = [[]];
        else m.columns.splice(m.column, 1);
        m.column = Math.min(m.column, m.columns.length - 1);
      } else if (m.cursor === rows + 3) {
        let id = m.selected ?? newInstance('text', display.instances).id;
        while (view.relations.some(value => value.id === id) && !m.selected) id = newInstance('text', display.instances).id;
        stage(e, m, id, m.columns, relation ? view.relations.indexOf(relation) : view.relations.length);
        return null;
      }
    }
    m.error = false;
  }
  return null;
}

function stage(e: Editor, m: AlignmentManager, id: string, columns: AlignmentRef[][] | undefined, index: number): void {
  if (!e.canMutateDraft()) { m.error = true; return; }
  const previous = e.mutationGeneration;
  try {
    if (!e.commitDraft({ ...e.draft, display: editAlignment(e.draft.display, id, columns) })) { m.error = true; return; }
    m.page = 'list'; m.cursor = Math.min(index, Math.max(0, (e.draft.display.layout.alignments?.length ?? 0) - 1));
    m.error = false; m.staged = previous !== e.mutationGeneration;
  } catch { m.error = true; }
}

export function alignmentsView(e: Editor, language: Language, width: number, height: number): (EditorLine & { selected?: boolean })[] {
  const m = e.alignmentManager!, display = e.draft.display, view = context(display, m.page === 'list' ? null : m.selected);
  const tr = (key: string, values?: Record<string, unknown>) => t(`alignment.${key}`, language, values);
  const relation = focused(m, view);
  if (m.detailScroll !== null && relation) return structureDetails(alignmentFacts(e, language, view, relation, true), width, height, m.detailScroll).rows;
  const label = (unit: AlignmentUnit) => {
    const group = unit.ref.kind === 'group' && display.groups.find(group => group.id === unit.ref.id);
    return structureMember(e, 'main', (group && group.primary_id) || unit.ids[0]!, language) + (group ? ' · ' + tr('group') : '');
  };
  const block = m.page === 'list' ? creationBlock(display, view.available) : null;
  const facts = m.page !== 'list' && relation ? alignmentFacts(e, language, view, relation, false)
    : [tr('scope', { mode: t('values.' + display.layout.mode, language) })];
  let options: string[];
  if (m.page === 'list') {
    options = view.relations.map((value, index) => {
      const first = view.byRef.get(refKey(value.columns[0]![0]!));
      return `${index + 1}. ${first ? label(first) + ' · ' : ''}${value.id}`;
    });
    if (!block) options.push(tr('create'));
  } else if (m.page === 'actions') options = [tr('edit'), tr('remove')];
  else if (m.page === 'confirm') options = [t('composition.structure.keep', language), tr('remove')];
  else {
    options = [tr('column') + ': ' + (m.column + 1) + '/' + m.columns.length,
      ...display.layout.rows.map((_, row) => {
        const unit = m.columns[m.column]!.map(ref => view.byRef.get(refKey(ref))).find(value => value?.row === row);
        return tr('row') + ' ' + (row + 1) + ': ' + (unit ? label(unit) : '—');
      }), tr('add_column'), tr('remove_column'), tr('apply')];
  }
  const note = m.error ? tr('invalid') : m.page === 'confirm' ? tr('confirm_remove')
    : m.page === 'form' && !formSelection(display, m, view).key ? tr('form_needed') : block ? t(block, language) : '';
  return structureRows(options, m.cursor, facts, m.staged && e.modified ? structureStaged(e, language) : note ? { text: note } : null,
    width, height, m.page === 'confirm' ? options.length : 1);
}
