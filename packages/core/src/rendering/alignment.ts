import { row as powerlineRow, finishRow, type Block, type RowChunk } from './powerline.js';
import type { DisplayDraft } from '../contracts/ui.js';
import { alignmentUnits, refKey, type AlignmentUnit } from '../editor/alignments.js';
import { sameSemanticGroup } from './components.js';
import { displayWidth, strip, ensureReset } from './layout.js';
import { RESET } from './styles.js';
import type { ColorCursor } from './powerline.js';

interface RenderedUnit { text: string; semanticGroup?: string | null; hasIcons?: boolean }
interface Unit extends AlignmentUnit {
  width: number;
  text: string;
  iconWidth?: number;
  iconText?: string;
  withIcons?: boolean;
  before: number;
  after: number;
  label?: string;
  semanticGroup?: string | null;
}
export function alignedRows(config:DisplayDraft,columns:number,[outer, inner]: readonly [string, string],prefix:Block|undefined,colors:ColorCursor,
  renderUnit:(ids:string[],colors:ColorCursor,withIcons:boolean)=>RenderedUnit,
  renderRow:(ids:string[],first:boolean,colors:ColorCursor)=>string[],
  observe?:(ids:string[],collapsed:boolean)=>void, iconColumns = columns):string[] {
  const isPowerline = config.separator_style === 'powerline';
  // The two ordinary separators occupy the same number of cells.
  const reset=config.use_colors?RESET:'', gap=isPowerline?' ':outer, gapWidth=displayWidth(gap);
  const trialCursor = () => ({ ...colors, index: 0, capture: undefined, trace: undefined });
  const nodes = new Map(config.instances.map(node => [node.id, node]));
  const groups = new Map(config.groups.map(group => [group.id, group]));
  const source = alignmentUnits(config.layout, config.instances, config.groups).map(unit => {
    const { text, semanticGroup, hasIcons } = renderUnit(unit.ids, trialCursor(), false);
    const plain = strip(text);
    const width = plain.trim() ? displayWidth(plain) : 0;
    const iconText = width && hasIcons ? strip(renderUnit(unit.ids, trialCursor(), true).text) : '';
    const iconWidth = displayWidth(iconText);
    return {
      ...unit, semanticGroup, width, text: plain,
      ...(iconWidth > width ? { iconWidth, iconText } : {}), before: 0, after: 0,
    };
  });
  const size=(unit:Unit)=>unit.width+unit.before+unit.after;
  const total=(values:Unit[])=>{const active=values.filter(unit=>size(unit)>0);return active.reduce((n,unit)=>n+size(unit),0)+Math.max(0,active.length-1)*gapWidth;};
  const label = prefix && (isPowerline ? powerlineRow([prefix], config) : prefix.text);
  const measure = (show: ReadonlySet<string> = new Set(), preserveGaps: ReadonlySet<number> = new Set(), labelAt?: number) => {
    const units: Unit[][] = config.layout.rows.map(() => []);
    const byKey = new Map<string, Unit>();
    for (const value of source) {
      const key = refKey(value.ref);
      const unit: Unit = show.has(key) && value.iconWidth
        ? { ...value, width: value.iconWidth, withIcons: true }
        : { ...value };
      units[unit.row]!.push(unit);
      byKey.set(key, unit);
    }
    const rows = config.layout.rows.map((ids, row) => ({
      ids, row, units: units[row]!, spacer: ids.map(id => nodes.get(id)!).find(node => node.type_id === 'spacer'),
      owners: new Set<string>(), visible: units[row]!.some(unit => unit.width > 0),
    }));
    if (label && labelAt !== undefined) {
      rows[labelAt]!.units.unshift({
        ref: { kind: 'instance', id: '$scope' }, ids: [], row: labelAt, side: 'left', position: -1,
        width: displayWidth(label), text: strip(label), before: 0, after: 0, label,
      });
    }
    const collapsed = new Set<string>();
    for (const alignment of config.layout.alignments ?? []) {
      for (const column of alignment.columns) for (const ref of column) rows[byKey.get(refKey(ref))!.row]!.owners.add(alignment.id);
      for (const side of ['left', 'right'] as const) {
        const sideColumns = alignment.columns.filter(column => byKey.get(refKey(column[0]!))!.side === side);
        for (const column of side === 'left' ? sideColumns : [...sideColumns].reverse()) {
          const members = column.map(ref => byKey.get(refKey(ref))!).filter(unit => rows[unit.row]!.visible);
          const width = Math.max(0, ...members.map(unit => unit.width));
          if (!width) continue; // An entirely hidden column consumes no position.
          const starts = members.map(unit => {
            const values = rows[unit.row]!.units.filter(other => other.side === side), index = values.indexOf(unit);
            const preceding = side === 'left' ? values.slice(0, index) : values.slice(index + 1);
            return total(preceding) + (preceding.some(other => size(other) > 0) ? gapWidth : 0);
          });
          const start = Math.max(0, ...starts);
          members.forEach((unit, index) => {
            if (side === 'left') unit.before += start - starts[index]!;
            else unit.after += start - starts[index]!;
            unit.after += width - unit.width;
          });
        }
      }
    }
    for (const row of rows) {
      const left = row.units.filter(unit => unit.side === 'left');
      const right = row.units.filter(unit => unit.side === 'right');
      let occupied = total(left) + total(right);
      if (isPowerline && row.spacer?.enabled && occupied === columns) {
        const last = left.findLast(unit => size(unit) > 0);
        const first = right.find(unit => size(unit) > 0);
        if (last?.width && !last.after && first?.width && !first.before) {
          const a = last.withIcons ? last.iconText! : last.text;
          const b = first.withIcons ? first.iconText! : first.text;
          // A zero-cell spacer can join graphemes across the two aligned sides.
          occupied += Math.max(0, displayWidth(a + b) - last.width - first.width);
        }
      }
      const limit = row.units.some(unit => unit.withIcons || unit.label) ? Math.min(iconColumns, columns) : columns;
      if (row.visible && (occupied + Number(preserveGaps.has(row.row)) > limit || row.spacer && !row.spacer.enabled))
        for (const owner of row.owners) collapsed.add(owner);
    }
    // Groups sharing a physical row share its width budget and must degrade together.
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) if ([...row.owners].some(owner => collapsed.has(owner))) {
        for (const owner of row.owners) if (!collapsed.has(owner)) { collapsed.add(owner); changed = true; }
      }
    }
    return { rows, byKey, collapsed };
  };
  const base = measure();
  const preserveGaps = new Set(base.rows.filter(row => {
    if (!row.spacer?.enabled) return false;
    const left = row.units.filter(unit => unit.side === 'left');
    const right = row.units.filter(unit => unit.side === 'right');
    return left.some(unit => unit.width) && right.some(unit => unit.width) && total(left) + total(right) < columns;
  }).map(row => row.row));
  const candidates = source.filter(unit => unit.iconWidth && base.rows[unit.row]!.owners.size &&
    [...base.rows[unit.row]!.owners].every(id => !base.collapsed.has(id)));
  const priority = (unit: AlignmentUnit) => {
    const id = unit.ref.kind === 'group' ? groups.get(unit.ref.id)?.primary_id : unit.ref.id;
    return id ? nodes.get(id)?.options.priority ?? 50 : 50;
  };
  const accepts = (next: ReturnType<typeof measure>) => [...next.collapsed].every(id => base.collapsed.has(id));
  let fitted = base;
  if (candidates.length) {
    const all = measure(new Set(candidates.map(unit => refKey(unit.ref))), preserveGaps);
    if (accepts(all)) fitted = all;
    else {
      // A column uses the widest member. Reserve that space across all related rows.
      const selected = new Set<string>();
      for (const unit of candidates.sort((a, b) => priority(b) - priority(a))) {
        const key = refKey(unit.ref);
        selected.add(key);
        const next = measure(selected, preserveGaps);
        if (accepts(next)) fitted = next;
        else selected.delete(key);
      }
    }
  }
  const result:string[]=[];
  const draw=(values:Unit[])=>{
    const active=values.filter(unit=>size(unit)>0);let previous:Unit|undefined;
    return active.map(unit=>{
      let join = '';
      if (previous) {
        if (!previous.width || !unit.width) join = ' '.repeat(gapWidth);
        else join = !isPowerline && sameSemanticGroup(previous.semanticGroup, unit.semanticGroup) ? inner : gap;
      }
      previous=unit;
      if (join) colors.capture?.push({gap:join});
      if (unit.before) colors.capture?.push({gap:reset+' '.repeat(unit.before)});
      const text=unit.label??(unit.width?renderUnit(unit.ids,colors,Boolean(unit.withIcons)).text:'');
      if (unit.label && prefix && colors.capture) powerlineRow([prefix], config, 'full', colors, true);
      if (unit.after) colors.capture?.push({gap:reset+' '.repeat(unit.after)});
      return join+(unit.before?reset+' '.repeat(unit.before):'')+text+(unit.after?reset+' '.repeat(unit.after):'');
    }).join('');
  };
  for (let index = 0; index < fitted.rows.length; index++) {
    let row = fitted.rows[index]!;
    if(!row.visible)continue;
    if(!row.owners.size||[...row.owners].some(owner=>fitted.collapsed.has(owner))) {
      result.push(...renderRow(row.ids,result.length===0,colors));continue;
    }
    if (!result.length && label && displayWidth(label) < columns) {
      // A prefix may shift a column, but cannot make shared rows lose alignment or icons.
      const shown = new Set([...fitted.byKey].filter(([, unit]) => unit.withIcons).map(([key]) => key));
      const proposal = measure(shown, preserveGaps, index);
      if (proposal.collapsed.size === fitted.collapsed.size && [...proposal.collapsed].every(id => fitted.collapsed.has(id))) {
        fitted = proposal;
        row = fitted.rows[index]!;
      }
    }
    if(config.powerline.color_mode==='restart')colors.index=0;
    const captured: RowChunk[] | undefined = config.powerline.row_background_gradient && config.use_colors && config.separator_style === 'powerline' ? [] : undefined;
    colors.capture = captured;
    const left=draw(row.units.filter(u=>u.side==='left'));
    const split = captured?.length ?? 0;
    const right=draw(row.units.filter(u=>u.side==='right'));
    const flexible=row.spacer?.enabled?reset+' '.repeat(Math.max(0,columns-displayWidth(left)-displayWidth(right))):'';
    if (row.spacer?.enabled) captured?.splice(split, 0, {gap:flexible,boundary:true});
    const text=captured?finishRow(captured,config):ensureReset(left+flexible+right,reset);
    colors.capture=undefined;
    if(strip(text).trim())result.push(text);
  }
  for(const alignment of config.layout.alignments??[])
    observe?.(alignment.columns.flatMap(column=>column.flatMap(ref=>fitted.byKey.get(refKey(ref))!.ids)),fitted.collapsed.has(alignment.id));
  return result;
}
