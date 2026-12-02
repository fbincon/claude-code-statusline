/** Group edits affect the display draft only. */
import type { GroupDraft, InstanceDraft, PreviewResult, Scope } from '../contracts/ui.js';
import { t, text, renderMessage, type LocalizedText, type Language } from '../i18n/messages.js';
import { AlignmentReferenceError } from './alignments.js';
import type { Editor } from './draft.js';
import { editGroup, groupMemberRuns, groupPrimary, groupScope, type GroupEdit } from './groups.js';
import type { EditorLine } from './hints.js';
import { newInstance } from './instances.js';
import { applyPreviewShortcut } from './preview-settings.js';
import { structureDetails, structureMember, structureRows, structureStaged, type StructureControls } from './structure-view.js';
import type { TextKey } from './text-input.js';

export interface GroupManager {
  scope: Scope;
  page: 'list' | 'actions' | 'form' | 'confirm';
  cursor: number;
  selected: string | null;
  first: string;
  last: string;
  primary: string;
  linked: boolean;
  shared: boolean;
  detailScroll: number | null;
  error?: LocalizedText;
  staged: boolean;
}

export function openGroups(e: Editor): void {
  e.groupManager = { scope: e.detail?.scope ?? (e.page === 'subagents' ? 'subagent' : 'main'), page: 'list', cursor: 0, selected: null,
    first: '', last: '', primary: '', linked: true, shared: false, detailScroll: null, staged: false };
}

const actions = ['edit', 'up', 'down', 'copy', 'ungroup'] as const;
const fields = ['first', 'last', 'primary', 'linked', 'shared', 'apply'] as const;

function firstPair(runs: InstanceDraft[][], instances: InstanceDraft[], selection: string): [InstanceDraft, InstanceDraft] | undefined {
  const positions = new Map(instances.map((node, index) => [node.id, index]));
  const current = positions.get(selection) ?? 0;
  let best: [InstanceDraft, InstanceDraft] | undefined, distance = Infinity;
  for (const run of runs) for (let index = 0; index < run.length - 1; index++) {
    const first = run[index]!, last = run[index + 1]!;
    if (!groupPrimary(first) && !groupPrimary(last)) continue;
    const position = positions.get(first.id)!;
    const next = Math.min(Math.abs(current - position), Math.abs(current - position - 1));
    if (next < distance) { best = [first, last]; distance = next; }
  }
  return best;
}

function form(e: Editor, runs: InstanceDraft[][], group?: GroupDraft): void {
  const m = e.groupManager!;
  const pair = group ? undefined : firstPair(runs, groupScope(e.draft.display, m.scope).instances, e.selected[m.scope]);
  if (!group && !pair) return;
  m.first = group?.member_ids[0] ?? pair![0].id;
  m.last = group?.member_ids.at(-1) ?? pair![1].id;
  m.primary = group?.primary_id ?? pair!.find(groupPrimary)!.id;
  m.linked = group?.link_visibility ?? true;
  m.shared = group?.shared_powerline ?? false;
  m.selected = group?.id ?? null;
  m.page = 'form'; m.cursor = 0; m.error = undefined; m.staged = false;
}

function eligibleEnds(run: InstanceDraft[], start: number): InstanceDraft[] {
  const firstMetric = run.findIndex((node, index) => index >= start && groupPrimary(node));
  return start >= 0 && firstMetric >= 0 ? run.slice(Math.max(start + 1, firstMetric)) : [];
}

function formChoices(m: GroupManager, runs: InstanceDraft[][]) {
  const run = runs.find(run => run.some(node => node.id === m.first)) ?? [];
  const start = run.findIndex(node => node.id === m.first), end = run.findIndex(node => node.id === m.last);
  const members = start >= 0 && end > start ? run.slice(start, end + 1) : [];
  return {
    first: runs.flatMap(run => run.slice(0, Math.min(run.length - 1, run.findLastIndex(groupPrimary) + 1))),
    last: eligibleEnds(run, start),
    primary: members.filter(groupPrimary), members,
  };
}

function focused(m: GroupManager, groups: GroupDraft[]): GroupDraft | undefined {
  return m.page === 'list' ? groups[m.cursor - 1] : groups.find(group => group.id === m.selected);
}

function apply(e: Editor, edit: GroupEdit): void {
  const m = e.groupManager!;
  if (!e.canMutateDraft()) { m.error = e.compositionError; return; }
  try {
    const previous = groupScope(e.draft.display, m.scope);
    const display = editGroup(e.draft.display, m.scope, edit, () => newInstance('text', previous.instances).id, false);
    const generation = e.mutationGeneration;
    if (!e.applyStructure({ ...e.draft, display })) { m.error = e.compositionError; return; }
    if (e.structureProposal) return;
    const current = groupScope(e.draft.display, m.scope).groups;
    const index = edit.action === 'create' || edit.action === 'copy' ? current.length - 1
      : edit.action === 'ungroup' ? Math.min(previous.groups.findIndex(group => group.id === edit.id), current.length - 1)
      : current.findIndex(group => group.id === edit.id);
    m.page = 'list'; m.cursor = index + 1; m.error = undefined;
    m.staged = generation !== e.mutationGeneration;
  } catch (error) {
    m.error = error instanceof AlignmentReferenceError ? text('alignment.references', { ids: error.ids.join(', ') }) : text('composition.groups.invalid');
  }
}

function groupMove(target: ReturnType<typeof groupScope>, group: GroupDraft, down: boolean): GroupEdit | null {
  const edge = target.instances.findIndex(node => node.id === (down ? group.member_ids.at(-1) : group.member_ids[0]));
  const next = target.instances[edge + (down ? 1 : -1)];
  if (!next) return null;
  const adjacent = target.groups.find(value => value.member_ids.includes(next.id));
  const anchor = adjacent ? (down ? adjacent.member_ids.at(-1)! : adjacent.member_ids[0]!) : next.id;
  return { action: 'move', id: group.id, ...(down ? { after: anchor } : { before: anchor }) };
}

function detailsKey(e: Editor) {
  return e.shortcuts.hint('groups', 'preview-row') === 'V' ? 'Ctrl+V' : 'V';
}

/** Use the active row and the actual draft to advertise the available actions. */
export function groupControls(e: Editor): StructureControls {
  const m = e.groupManager!;
  const display = e.draft.display, target = groupScope(display, m.scope);
  if (m.detailScroll !== null) return { enter: null, scroll: true };
  const group = focused(m, target.groups);
  const canCreate = m.page === 'list' && groupMemberRuns(display, m.scope, null).length > 0;
  const details = group || m.page === 'form' ? detailsKey(e) : undefined;
  if (m.page === 'list') {
    const enter = m.cursor === 0 ? 'composition.groups.switch_scope' : group ? 'composition.groups.open' : canCreate ? 'composition.groups.create' : null;
    return { enter, adjust: m.cursor === 0, select: target.groups.length + Number(canCreate) > 0, details };
  }
  if (m.page === 'actions') {
    const action = actions[m.cursor]!;
    const available = action !== 'up' && action !== 'down' || group && groupMove(target, group, action === 'down');
    return { enter: available ? 'composition.groups.' + action : null, select: true, details };
  }
  if (m.page === 'confirm') return { enter: m.cursor === 0 ? 'composition.structure.keep' : 'composition.groups.ungroup', select: true, details };
  const action = fields[m.cursor]!;
  const choices = formChoices(m, groupMemberRuns(display, m.scope, m.selected));
  if (action === 'apply') return { enter: choices.primary.some(node => node.id === m.primary) ? 'composition.groups.apply' : null, select: true, details };
  const toggle = action === 'linked' || action === 'shared';
  const adjust = toggle || choices[action].length > 1;
  return { enter: adjust ? (toggle ? 'ui.hints.toggle' : 'ui.hints.adjust') : null, adjust, select: true, details };
}

export function groupsTitle(e: Editor, language: Language): string {
  const m = e.groupManager!;
  return t('composition.groups.' + (m.page === 'form' ? (m.selected ? 'edit' : 'create') : 'title'), language);
}

function groupFacts(e: Editor, language: Language, group: GroupDraft | undefined, complete: boolean): string[] {
  const m = e.groupManager!, display = e.draft.display, target = groupScope(display, m.scope);
  const tr = (key: string, values?: Record<string, unknown>) => t(`composition.groups.${key}`, language, values);
  const label = (id: string) => structureMember(e, m.scope, id, language);
  const scope = tr('scope', { scope: tr(m.scope) });
  const candidate = m.page === 'form' && complete;
  const primary = candidate ? m.primary : group?.primary_id;
  if (!primary) return [scope];
  const members = candidate ? formChoices(m, groupMemberRuns(display, m.scope, m.selected)).members.map(node => node.id) : group!.member_ids;
  const identity = group ? [tr('identity', { number: target.groups.indexOf(group) + 1, id: group.id })] : [tr('create')];
  const summary = tr('members_count', { count: members.length });
  const explicit = m.scope === 'main' && display.layout.mode === 'explicit';
  const row = explicit ? display.layout.rows.findIndex(row => row.includes(primary)) : -1;
  const position = row < 0 ? summary : `${tr('row', { number: row + 1 })} · ${summary}`;
  const header = [scope, ...identity, `${tr('primary')}: ${label(primary)}`, position];
  const memberFacts = (complete ? members : members.slice(0, 2)).map(id => complete ? `${label(id)} · ${id}` : label(id));
  return [...header, ...memberFacts];
}

export function groupsKey(e: Editor, event: TextKey, preview: PreviewResult | null = null, language: Language = 'en', width = 72, height = 12): null {
  const m = e.groupManager!;
  if (event.text || event.paste || event.meta || event.overflow) return null;
  const key = event.key === 'return' ? 'enter' : event.key.toLowerCase();
  const display = e.draft.display, target = groupScope(display, m.scope);
  const group = focused(m, target.groups);
  if (!event.ctrl && key === 'escape' || event.ctrl && key === 'g') {
    if (m.detailScroll !== null) m.detailScroll = null;
    else if (m.page === 'list') e.groupManager = null;
    else if (m.page === 'confirm' || m.page === 'form' && group) {
      m.cursor = m.page === 'confirm' ? actions.length - 1 : 0;
      m.page = 'actions';
    } else {
      m.page = 'list'; m.cursor = group ? target.groups.indexOf(group) + 1 : target.groups.length + 1;
    }
    m.error = undefined;
    return null;
  }
  if (m.detailScroll !== null) {
    if (!event.ctrl) m.detailScroll = structureDetails(groupFacts(e, language, group, true), width, height, m.detailScroll, key).start;
    return null;
  }
  if (key === 'v' && Boolean(event.ctrl) === (detailsKey(e) === 'Ctrl+V') && (group || m.page === 'form')) { m.detailScroll = 0; return null; }
  if (m.page !== 'confirm' && preview && applyPreviewShortcut(e, e.shortcuts.action('groups', event), preview)) return null;
  if (event.ctrl) return null;
  const runs = m.page === 'list' || m.page === 'form' ? groupMemberRuns(display, m.scope, m.page === 'form' ? m.selected : null) : [];
  const length = m.page === 'list' ? target.groups.length + 1 + Number(runs.length > 0) : m.page === 'actions' ? actions.length : m.page === 'confirm' ? 2 : fields.length;
  if (key === 'up' || key === 'down' || key === 'tab') m.cursor = Math.max(0, Math.min(length - 1, m.cursor + (key === 'up' ? -1 : 1)));
  if (key === 'home') m.cursor = 0;
  if (key === 'end') m.cursor = length - 1;
  if (m.page === 'list') {
    if (m.cursor === 0 && ['left', 'right', 'enter'].includes(key)) {
      m.scope = m.scope === 'main' ? 'subagent' : 'main';
      m.error = undefined; m.staged = false;
    } else if (key === 'enter') {
      if (group) { m.selected = group.id; m.page = 'actions'; m.cursor = 0; m.staged = false; }
      else if (runs.length) form(e, runs);
    }
  } else if (m.page === 'actions' && key === 'enter' && group) {
    const action = actions[m.cursor]!;
    if (action === 'edit') form(e, [], group);
    else if (action === 'ungroup') { m.page = 'confirm'; m.cursor = 0; }
    else if (action === 'copy') apply(e, { action, id: group.id });
    else {
      const edit = groupMove(target, group, action === 'down');
      if (edit) apply(e, edit);
    }
  } else if (m.page === 'confirm' && key === 'enter' && group) {
    if (m.cursor === 0) { m.page = 'actions'; m.cursor = actions.length - 1; }
    else apply(e, { action: 'ungroup', id: group.id });
  } else if (m.page === 'form') {
    const field = fields[m.cursor]!;
    const choices = formChoices(m, runs);
    if (field === 'apply' && key === 'enter') {
      if (choices.primary.some(node => node.id === m.primary)) apply(e, { action: m.selected ? 'set' : 'create',
        ...(m.selected ? { id: m.selected } : {}), member_ids: choices.members.map(node => node.id), primary_id: m.primary, link_visibility: m.linked, shared_powerline: m.shared });
    } else if (field !== 'apply' && ['left', 'right', 'enter'].includes(key)) {
      if (field === 'linked' || field === 'shared') m[field] = !m[field];
      else if (choices[field].length > 1) {
        const options = choices[field], index = options.findIndex(node => node.id === m[field]);
        m[field] = options[(index + (key === 'left' ? options.length - 1 : 1)) % options.length]!.id;
        let next = formChoices(m, runs);
        if (!next.last.some(node => node.id === m.last)) { m.last = next.last[0]!.id; next = formChoices(m, runs); }
        if (!next.primary.some(node => node.id === m.primary)) m.primary = next.primary[0]!.id;
      }
      m.error = undefined;
    }
  }
  return null;
}

export function groupsView(e: Editor, language: Language, width: number, height: number): (EditorLine & { selected?: boolean })[] {
  const m = e.groupManager!, display = e.draft.display, target = groupScope(display, m.scope);
  const tr = (key: string, values?: Record<string, unknown>) => t(`composition.groups.${key}`, language, values);
  const label = (id: string) => structureMember(e, m.scope, id, language);
  const group = focused(m, target.groups);
  if (m.detailScroll !== null) return structureDetails(groupFacts(e, language, group, true), width, height, m.detailScroll).rows;
  const canCreate = m.page === 'list' && groupMemberRuns(display, m.scope, null).length > 0;
  const values = m.page === 'list' ? [tr('scope', { scope: tr(m.scope) }),
    ...target.groups.map((value, index) => `${index + 1}. ${label(value.primary_id)} · ${value.member_ids.length}`), ...(canCreate ? [tr('create')] : [])]
    : m.page === 'actions' ? actions.map(action => tr(action))
      : m.page === 'confirm' ? [t('composition.structure.keep', language), tr('ungroup')]
        : [tr('first') + ': ' + label(m.first), tr('last') + ': ' + label(m.last), tr('primary') + ': ' + label(m.primary),
          tr('linked') + ': ' + t('values.' + (m.linked ? 'on' : 'off'), language), tr('shared') + ': ' + t('values.' + (m.shared ? 'on' : 'off'), language), tr('apply')];
  const facts = m.page !== 'list' ? groupFacts(e, language, group, false) : [];
  const explicit = m.scope === 'main' && display.layout.mode === 'explicit';
  const blocked = target.instances.length < 2 ? 'need_items' : explicit ? 'need_available_explicit' : 'need_available';
  const status = m.error ? renderMessage(m.error, language) : m.page === 'confirm' ? tr('confirm_remove')
    : m.page === 'list' && !canCreate ? tr(blocked, {
      scope: tr(m.scope), add: e.shortcuts.hint('list', 'add-item'), groups: e.shortcuts.hint('list', 'groups'),
    }) : canCreate && !target.groups.length && height > values.length ? tr('empty')
      : m.page === 'actions' && !groupControls(e).enter ? tr('move_unavailable') : '';
  return structureRows(values, m.cursor, facts, m.staged && e.modified ? structureStaged(e, language) : status ? { text: status } : null,
    width, height, m.page === 'confirm' ? values.length : 1);
}
