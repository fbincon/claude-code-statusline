import type { DisplayDraft, GroupDraft, Scope } from '../contracts/ui.js';
import { componentSeparator, type Cell } from './components.js';
import { adapt, fitIcons } from './fitting.js';
import type { FitObserver } from './trace.js';
import type { RowSeparators } from './palette.js';
import * as layout from './layout.js';
import * as powerline from './powerline.js';
import * as appearance from './appearance.js';
import * as styles from './styles.js';

interface Unit { id: string; priority: number; cells: Cell[]; group?: GroupDraft; spacer?: boolean; prefix?: powerline.Block }
const isContent = (unit: Unit) => !unit.spacer && !unit.prefix;
export function groupedRows(cells: readonly Cell[], groups: readonly GroupDraft[], config: DisplayDraft, scope: Scope,
  columns: number, separators: RowSeparators, auto: boolean, observe?: FitObserver, colors = powerline.cursor(scope), iconColumns = columns,
  prefix?: powerline.Block): string[] {
  const isPowerline = config.separator_style === 'powerline';
  columns = isPowerline ? Math.trunc(columns) : Math.max(scope === 'subagent' ? 1 : 2, Math.trunc(columns));
  if (columns < 1) return [];
  const nodes = new Map((scope === 'main' ? config.instances : config.subagents.instances).map(n => [n.id, n]));
  const byId = new Map(cells.map(c => [c.id, c])), membership = new Map(groups.flatMap(g => g.member_ids.map(id => [id, g] as const)));
  const units: Unit[] = [], seen = new Set<string>();
  const drop = (cell: Cell, reason: 'group_hidden' | 'width_omitted' | 'priority_omitted') => observe?.(cell.id, reason);
  for (const cell of cells) {
    const group = membership.get(cell.id);
    if (!group) { if (cell.text || cell.spacer) units.push({ id: cell.id, priority: cell.priority, cells: [{ ...cell }], spacer: cell.spacer }); continue; }
    if (seen.has(group.id)) continue;
    seen.add(group.id);
    const primary = byId.get(group.primary_id);
    const members = group.member_ids.flatMap(id => {
      const value = byId.get(id);
      if (!value?.text) return [];
      if (group.link_visibility && !primary?.text && nodes.get(id)?.type_id === 'text') { drop(value, 'group_hidden'); return []; }
      return [{ ...value }];
    });
    if (members.length) units.push({ id: group.id, priority: nodes.get(group.primary_id)!.options.priority, cells: members, group });
  }
  if (!units.some(isContent)) return [];
  const drawPlain = (values: readonly Unit[]): string => {
    let text = '';
    let previous: Unit | undefined;
    for (const unit of values) {
      if (previous && text) text += previous.group || unit.group
        ? separators[0] : componentSeparator(previous.cells[0]!, unit.cells[0]!, separators, scope);
      text += unit.cells.map(cell => cell.paint?.(cell.text) ?? cell.text).join(' ');
      previous = unit;
    }
    return text;
  };
  const sharedText = (unit: Unit) => unit.cells.map(cell => cell.text).join(' ');
  const blockText = (values: readonly Unit[]) => values.flatMap(unit => unit.group?.shared_powerline ? [{ text: sharedText(unit) }] : unit.cells);
  const measure = (values: readonly Unit[], decoration: powerline.Decoration = 'full') => {
    if (!isPowerline) return layout.displayWidth(drawPlain(values));
    return powerline.width(blockText(values), config, decoration);
  };
  const measureSides = (left: readonly Unit[], right: readonly Unit[], decoration: powerline.Decoration, reserveSpacer = false) =>
    isPowerline ? powerline.sectionWidth([blockText(left), blockText(right)], config, decoration, reserveSpacer)
      : measure(left) + measure(right) + Number(reserveSpacer);
  const draw = (values: readonly Unit[], decoration: powerline.Decoration, start: number, prefix?: powerline.Block): { text: string; next: number } => {
    if (!isPowerline) return { text: drawPlain(values), next: start };
    const blocks: powerline.Block[] = prefix ? [prefix] : [];
    const trace = colors.trace;
    let index = start;
    for (const unit of values) {
      if (unit.prefix) {
        blocks.push(unit.prefix);
        continue;
      }
      if (unit.group?.shared_powerline) {
        const primary = nodes.get(unit.group.primary_id)!;
        for(const cell of unit.cells)if(cell.id!==primary.id)trace?.style(scope,cell.id,'group_background_owned',primary.id);
        const base = byId.get(primary.id)?.text || appearance.apply(' ', config, primary.type_id, primary.options, scope);
        const primaryStyle = styles.parse(layout.styledUnits(appearance.sequence(base, config, primary.id, scope, index))[0]?.style ?? '');
        const text = unit.cells.map(c => c.paint?.(c.text) ?? c.text).join(' ');
        const shared = config.use_colors ? layout.renderStyledUnits(layout.styledUnits(text).map(c => ({ ...c, style: styles.serialize({ ...styles.parse(c.style), background: primaryStyle.background }) }))) : layout.withoutColors(text);
        blocks.push({ text: shared, sequence: false, background_override: primary.options.background !== null || Boolean(primary.options.background_gradient), background_gradient: primary.options.background_gradient,onContrast:()=>unit.cells.forEach(cell=>trace?.style(scope,cell.id,'contrast_protected')) }); index++;
      } else for (const cell of unit.cells) {
        blocks.push({ text: appearance.sequence(cell.text, config, cell.id, scope, index++), sequence: false,
          background_override: nodes.get(cell.id)?.options.background !== null && nodes.has(cell.id) || Boolean(nodes.get(cell.id)?.options.background_gradient), paint: cell.paint, background_gradient: nodes.get(cell.id)?.options.background_gradient,onContrast:()=>trace?.style(scope,cell.id,'contrast_protected') });
      }
    }
    return { text: powerline.row(blocks, config, decoration, { ...colors, index: 0, scope }, true), next: index };
  };
  const trim = (unit: Unit, width: number, decoration: powerline.Decoration) => {
    const occupied = () => measure([unit], decoration);
    adapt(unit.cells, width, occupied);
    const anchor = unit.cells.find(c => c.id === unit.group?.primary_id) ?? unit.cells.reduce((a, b) => a.priority >= b.priority ? a : b);
    const victims = unit.cells.filter(c => c !== anchor).sort((a, b) => Number(nodes.get(b.id)?.type_id === 'text') - Number(nodes.get(a.id)?.type_id === 'text') || a.priority - b.priority);
    for (const victim of victims) {
      if (occupied() <= width) break;
      drop(victim, 'width_omitted'); unit.cells = unit.cells.filter(c => c !== victim);
    }
    if (occupied() > width) {
      if (isPowerline) {
        powerline.fitOnlyBlock(anchor, width, config, scope, observe);
      } else {
        const overhead = occupied() - layout.displayWidth(anchor.text);
        anchor.text = anchor.adaptive ? '' : layout.truncateStyled(anchor.text, Math.max(0, width - overhead));
        observe?.(anchor.id, anchor.text ? 'truncated' : 'width_omitted');
        delete anchor.iconText;
      }
      unit.cells = anchor.text ? [anchor] : [];
    }
  };
  const emit = (input: Unit[], prefix?: powerline.Block): string => {
    if (config.powerline.color_mode === 'restart') colors.index = 0;
    const divider = input.findIndex(u => u.spacer);
    let left = input.slice(0, divider < 0 ? input.length : divider);
    let right = divider < 0 ? [] : input.slice(divider + 1);
    const drawingWidth = (decoration: powerline.Decoration) => measureSides(left, right, decoration);
    const compact = () => drawingWidth('edges');
    if (drawingWidth('full') > columns) adapt([...left, ...right].flatMap(unit => unit.cells), columns, compact);
    // Make an over-wide group a usable unit before comparing row priorities.
    const fitUnits = (side: Unit[]) => side.filter(unit => {
      if (measure([unit], 'edges') > columns) trim(unit, columns, 'edges');
      return unit.cells.length > 0;
    });
    left = fitUnits(left);
    right = fitUnits(right);
    if (!left.some(isContent) && !right.some(isContent)) return '';
    while (left.length + right.length > 1 && compact() > columns) {
      const candidates = [...left, ...right];
      const victim = candidates.reduce((a, b) => a.priority < b.priority ? a : b);
      victim.cells.forEach(c => drop(c, 'priority_omitted'));
      const side = left.includes(victim) ? left : right; side.splice(side.indexOf(victim), 1);
    }
    if (!left.some(isContent) && !right.some(isContent)) return '';
    const decoration = isPowerline ? powerline.fittingDecoration(columns, drawingWidth) : 'full';
    const original = [...left, ...right].flatMap(unit => unit.cells);
    const replace = (cells: readonly Cell[]) => {
      let offset = 0;
      const side = (units: Unit[]) => units.map(unit => {
        const members = cells.slice(offset, offset + unit.cells.length);
        offset += members.length;
        return { ...unit, cells: members };
      });
      return [side(left), side(right)] as const;
    };
    const needsSpacer = divider >= 0 && left.length > 0 && right.length > 0;
    const selected = fitIcons(original, iconColumns, cells => {
      const [nextLeft, nextRight] = replace(cells);
      return measureSides(nextLeft, nextRight, decoration, needsSpacer);
    });
    if (selected !== original) [left, right] = replace(selected);
    const prefixColumns = Math.min(columns, iconColumns);
    const decorated = isPowerline && prefix && powerline.prefixFits(prefix, blockText(left), prefixColumns, config, decoration, blockText(right))
      ? prefix : undefined;
    const a = draw(left, decoration, colors.index, decorated);
    if (divider >= 0) colors.capture?.push({ boundary: true });
    const b = draw(right, decoration, a.next);
    const leftText = isPowerline ? a.text : layout.withRowPrefix(a.text, prefix?.text, separators[0], prefixColumns, b.text);
    colors.index = b.next;
    const gap = divider < 0 ? '' : ' '.repeat(Math.max(0, columns - layout.displayWidth(leftText) - layout.displayWidth(b.text)));
    return layout.ensureReset(leftText + (gap ? (config.use_colors ? styles.RESET : '') + gap : '') + b.text, config.use_colors ? styles.RESET : '');
  };
  if (!auto) { const row = emit(units, prefix); return layout.strip(row).trim() ? [row] : []; }
  const prefixColumns = Math.min(columns, iconColumns);
  const prefixUnit: Unit | undefined = prefix ? {
    id: '$scope', priority: -1, cells: [{ id: '$scope', text: prefix.text, priority: -1 }], prefix,
  } : undefined;
  const rows: string[] = []; let line: Unit[] = [];
  const emitLine = () => {
    const row = emit(line);
    if (row) rows.push(row);
    line = [];
  };
  for (let unit of units) {
    const overWide = measure([unit], 'edges') > columns;
    if (overWide) trim(unit, columns, 'edges');
    if (!unit.cells.length) continue;
    if (prefixUnit && !rows.length && !line.length && !overWide && isContent(unit) && layout.strip(drawPlain([unit])).trim()) {
      const selected = fitIcons(unit.cells, prefixColumns, cells => measure([{ ...unit, cells: [...cells] }]));
      const fitted = { ...unit, cells: selected.map(cell => ({ ...cell, iconText: undefined })) };
      if (measure([prefixUnit, fitted]) <= prefixColumns) {
        unit = fitted;
        line.push(prefixUnit);
      }
    }
    const budget = line[0] === prefixUnit ? prefixColumns : columns;
    if (line.some(isContent) && measure([...line, unit]) > budget) emitLine();
    line.push(unit);
  }
  if (line.length) emitLine();
  return rows;
}
