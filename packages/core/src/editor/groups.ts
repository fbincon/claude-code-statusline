/** Pure grouping rules shared by configuration services and both editors. */
import type { DisplayDraft, GroupDraft, InstanceDraft, LayoutDraft, Scope } from '../contracts/ui.js';
import { requireAlignments } from './alignments.js';

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(v);
export function validGroups(value: unknown, nodes: readonly InstanceDraft[], layout?: LayoutDraft): value is GroupDraft[] {
  if (!Array.isArray(value) || value.length > nodes.length) return false;
  const ids = new Set<string>(), members = new Set<string>(), byId = new Map(nodes.map(n => [n.id, n]));
  return value.every(g => {
    if (!object(g) || Object.keys(g).sort().join(',') !== 'id,link_visibility,member_ids,primary_id,shared_powerline' ||
        !id(g.id) || ids.has(g.id) || !id(g.primary_id) || typeof g.link_visibility !== 'boolean' || typeof g.shared_powerline !== 'boolean' ||
        !Array.isArray(g.member_ids) || g.member_ids.length < 2 || !g.member_ids.every(id) || !g.member_ids.includes(g.primary_id)) return false;
    const primary = byId.get(g.primary_id);
    if (!primary || !groupPrimary(primary)) return false;
    const memberIds = g.member_ids as string[];
    const start = nodes.findIndex(n => n.id === memberIds[0]);
    if (start < 0 || !g.member_ids.every((member, index) => nodes[start + index]?.id === member && !members.has(member) && byId.get(member)?.type_id !== 'spacer')) return false;
    if (layout?.mode === 'explicit' && !layout.rows.some(row => memberIds.every(member => row.includes(member)))) return false;
    ids.add(g.id); g.member_ids.forEach(member => members.add(member)); return true;
  });
}
export function groupScope(display: DisplayDraft, scope: Scope) { return scope === 'main' ? display : display.subagents; }

/** Consecutive available runs share the same boundaries as the persisted group validator. */
export function groupMemberRuns(display: DisplayDraft, scope: Scope, editing: string | null): InstanceDraft[][] {
  const { instances, groups } = groupScope(display, scope);
  const used = new Set(groups.filter(group => group.id !== editing).flatMap(group => group.member_ids));
  const rows = scope === 'main' && display.layout.mode === 'explicit'
    ? new Map(display.layout.rows.flatMap((row, index) => row.map(id => [id, index] as const))) : null;
  const runs: InstanceDraft[][] = [];
  let current: InstanceDraft[] | undefined;
  for (const node of instances) {
    if (node.type_id === 'spacer' || used.has(node.id)) { current = undefined; continue; }
    if (!current || (rows && rows.get(current[0]!.id) !== rows.get(node.id))) { current = []; runs.push(current); }
    current.push(node);
  }
  return runs.filter(run => run.length >= 2 && run.some(groupPrimary));
}

export function groupPrimary(node: InstanceDraft): boolean {
  return node.type_id !== 'text' && node.type_id !== 'spacer';
}
/** Deletion dissolves a primary's group; ordering never silently removes a group. */
export function reconcileGroups(groups: readonly GroupDraft[], nodes: readonly InstanceDraft[]): GroupDraft[] {
  const ids = new Set(nodes.map(n => n.id));
  return groups.filter(g => ids.has(g.primary_id)).map(g => ({ ...g, member_ids: nodes.filter(n => g.member_ids.includes(n.id)).map(n => n.id) }))
    .filter(g => g.member_ids.length >= 2);
}
export function insertionAfter(nodes: readonly InstanceDraft[], groups: readonly GroupDraft[], anchor: string | undefined): number {
  if (anchor === undefined) return nodes.length;
  const group = groups.find(g => g.member_ids.includes(anchor));
  const index = nodes.findIndex(n => n.id === (group?.member_ids.at(-1) ?? anchor));
  return index < 0 ? nodes.length : index + 1;
}
export interface GroupEdit {
  action: 'create' | 'set' | 'ungroup' | 'copy' | 'move';
  id?: string; member_ids?: string[]; primary_id?: string;
  link_visibility?: boolean; shared_powerline?: boolean;
  before?: string; after?: string;
}
export function editGroup(original: DisplayDraft, scope: Scope, edit: GroupEdit, nextId: () => string, protectAlignments = true): DisplayDraft {
  const display = JSON.parse(JSON.stringify(original)) as DisplayDraft, target = groupScope(display, scope);
  const invalid = (): never => { throw new Error('composition.groups.invalid'); };
  const fresh = () => { const value = nextId(); if (!id(value) || target.instances.some(n => n.id === value) || target.groups.some(g => g.id === value)) invalid(); return value; };
  const group = target.groups.find(g => g.id === edit.id);
  if (edit.action === 'create') {
    target.groups.push({ id: edit.id ?? fresh(), member_ids: [...(edit.member_ids ?? [])], primary_id: edit.primary_id ?? '', link_visibility: edit.link_visibility ?? true, shared_powerline: edit.shared_powerline ?? false });
  } else {
    if (!group) invalid();
    if (edit.action === 'ungroup') target.groups = target.groups.filter(g => g.id !== group!.id);
    else if (edit.action === 'set') {
      for (const key of ['primary_id', 'member_ids', 'link_visibility', 'shared_powerline'] as const)
        if (edit[key] !== undefined) Object.assign(group!, { [key]: edit[key] });
    } else if (edit.action === 'copy') {
      const mapped = new Map<string, string>(), copies: InstanceDraft[] = [];
      for (const member of group!.member_ids) {
        const node = target.instances.find(n => n.id === member)!;
        const copy: InstanceDraft = { ...JSON.parse(JSON.stringify(node)), id: fresh() };
        if (copies.some(n => n.id === copy.id)) invalid();
        mapped.set(member, copy.id); copies.push(copy);
      }
      const groupId = fresh();
      if (copies.some(n => n.id === groupId)) invalid();
      target.instances.splice(insertionAfter(target.instances, target.groups, group!.member_ids.at(-1)), 0, ...copies);
      target.groups.push({ ...group!, id: groupId, primary_id: mapped.get(group!.primary_id)!, member_ids: copies.map(n => n.id) });
      if (scope === 'main' && display.layout.mode === 'explicit') {
        const row = display.layout.rows.find(row => row.includes(group!.primary_id))!;
        row.splice(row.indexOf(group!.member_ids.at(-1)!) + 1, 0, ...copies.map(n => n.id));
      }
    } else if (edit.action === 'move') {
      if ((edit.before === undefined) === (edit.after === undefined)) invalid();
      const anchor = edit.before ?? edit.after!;
      if (group!.member_ids.includes(anchor) || !target.instances.some(n => n.id === anchor)) invalid();
      const moved = target.instances.filter(n => group!.member_ids.includes(n.id));
      const left = target.instances.filter(n => !group!.member_ids.includes(n.id));
      left.splice(left.findIndex(n => n.id === anchor) + Number(edit.after !== undefined), 0, ...moved);
      target.instances = left;
      if (scope === 'main' && display.layout.mode === 'explicit') {
        display.layout.rows = display.layout.rows.map(row => row.filter(id => !group!.member_ids.includes(id))).filter(row => row.length);
        const row = display.layout.rows.find(row => row.includes(anchor))!;
        row.splice(row.indexOf(anchor) + Number(edit.after !== undefined), 0, ...group!.member_ids);
        target.instances = display.layout.rows.flat().map(id => left.find(n => n.id === id)!);
      }
    } else invalid();
  }
  if (!validGroups(target.groups, target.instances, scope === 'main' ? display.layout : undefined)) invalid();
  if (scope === 'main' && protectAlignments) requireAlignments(display);
  return display;
}
