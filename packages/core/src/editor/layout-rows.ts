/** Explicit row boundaries are shared by rendering configuration, both editors and the CLI. */
import type { GroupDraft, InstanceDraft, LayoutDraft } from '../contracts/ui.js';

export function rowStarts(layout: LayoutDraft): Set<string> {
  return new Set(layout.rows.slice(1).map(row => row[0]!));
}

export function rowsFromStarts(instances: readonly InstanceDraft[], starts: ReadonlySet<string>): string[][] {
  const rows: string[][] = [];
  let row: string[] | undefined;
  for (const { id } of instances) {
    if (!row || starts.has(id)) {
      row = [];
      rows.push(row);
    }
    row.push(id);
  }
  return rows;
}

/** Keep existing breaks before the same instances or the first member of the same group. */
export function layoutAfterReorder(layout: LayoutDraft, instances: readonly InstanceDraft[], groups: readonly GroupDraft[]): LayoutDraft {
  if (layout.mode !== 'explicit') return layout;

  const starts = rowStarts(layout);
  const groupsAtStart = new Set<string>();
  const memberGroups = new Map<string, string>();
  for (const group of groups) {
    if (!starts.delete(group.member_ids[0]!)) continue;
    groupsAtStart.add(group.id);
    for (const id of group.member_ids) memberGroups.set(id, group.id);
  }
  for (const { id } of instances) {
    const group = memberGroups.get(id);
    if (group !== undefined && groupsAtStart.delete(group)) starts.add(id);
  }
  return { ...layout, rows: rowsFromStarts(instances, starts) };
}

/** Insertions inherit their predecessor's row. Deletions remove empty rows. */
export function reconcileRows(layout: LayoutDraft, instances: readonly InstanceDraft[]): LayoutDraft {
  if (layout.mode !== 'explicit') return layout;
  const ids = instances.map(node => node.id);
  if (!layout.rows.length) return { ...layout, rows: ids.length ? [ids] : [] };

  const membership = new Map(layout.rows.flatMap((row, index) => row.map(id => [id, index] as const)));
  const sizes = layout.rows.map(() => 0);
  let current = ids.map(id => membership.get(id)).find(index => index !== undefined) ?? 0;
  for (const id of ids) {
    current = membership.get(id) ?? current;
    sizes[current] = sizes[current]! + 1;
  }
  let offset = 0;
  const rows = sizes.filter(size => size > 0).map(size => {
    const row = ids.slice(offset, offset + size);
    offset += size;
    return row;
  });
  return { ...layout, rows };
}
