import type { AgentInfo, RenderPropsOf } from 'claude-code';

export type RowProps = RenderPropsOf['AgentRow'];
export type Mode = 'mod' | 'standby' | 'pass';
export interface Reply {
  mode: Mode;
  rows: Map<string, string | undefined>;
  confirmation?: string;
  unavailable?: true;
  reuse?: string;
  unchanged?: true;
}

/** Only the classic renderer's input fields cross the process boundary. */
export function taskOf(agent: AgentInfo) {
  return {
    id: agent.id, name: agent.name, type: agent.kind, agentType: agent.type,
    status: agent.taskStatus, label: agent.label, description: agent.description,
    startTime: agent.startTime, cwd: agent.cwd, model: agent.model, effort: agent.effort,
    tokenCount: agent.tokenCount, contextWindowSize: agent.contextWindowSize,
  };
}

type Entry = { parentId?: string; task: ReturnType<typeof taskOf>; key: string };
type Upstream = 'hidden' | 'body';

function entry(agent: AgentInfo): Entry {
  const task = taskOf(agent);
  return { parentId: agent.parentId, task, key: JSON.stringify([agent.parentId, task]) };
}

function differsInLayout(previous: Entry | undefined, parentId: string | undefined, cwd: string) {
  return previous !== undefined && (previous.parentId !== parentId || previous.task.cwd !== cwd);
}

/** One ordered roster for row limits and one body budget per displayed level. */
export class Roster {
  readonly ids: string[];
  readonly columns: number;
  private readonly rows = new Map<string, Entry>();
  private readonly observed = new Map<string, Entry>();
  private readonly upstream = new Map<string, Upstream>();
  private readonly membership: Set<string>;
  private readonly sequences = new Map<string, number>();

  constructor(ids: readonly string[], columns: number) {
    this.ids = [...ids];
    this.membership = new Set(ids);
    this.columns = columns;
  }

  matches(ids: readonly string[], columns: number) {
    return columns === this.columns && ids.length === this.ids.length && ids.every((id, i) => this.ids[i] === id);
  }

  changesLayout(agent: AgentInfo) {
    return differsInLayout(this.observed.get(agent.id) ?? this.rows.get(agent.id), agent.parentId, agent.cwd);
  }

  observe(agent: RowProps, sequence: number) {
    if (sequence < (this.sequences.get(agent.id) ?? 0)) return false;
    this.sequences.set(agent.id, sequence);
    const upstream = agent.isHidden || agent.body === '' ? 'hidden' : agent.body === undefined ? undefined : 'body';
    const changed = upstream !== this.upstream.get(agent.id);
    if (upstream) this.upstream.set(agent.id, upstream);
    else if (changed) this.upstream.delete(agent.id);
    const item = entry(agent);
    if (!changed && (this.observed.get(agent.id) ?? this.rows.get(agent.id))?.key === item.key) return false;
    this.observed.set(agent.id, item);
    return true;
  }

  snapshot(agents: readonly AgentInfo[]) {
    const next = new Map(this.observed);
    let changedLayout = false;
    for (const agent of agents) {
      if (!this.membership.has(agent.id) || next.has(agent.id)) continue;
      if (differsInLayout(this.rows.get(agent.id), agent.parentId, agent.cwd)) changedLayout = true;
      next.set(agent.id, entry(agent));
    }
    if (next.size !== this.ids.length) return null;
    const tasks = [];
    for (const id of this.ids) {
      const item = next.get(id)!;
      const parents = new Set([id]);
      let ancestor = item.parentId;
      while (ancestor && next.has(ancestor)) {
        if (parents.has(ancestor)) return null;
        parents.add(ancestor);
        ancestor = next.get(ancestor)!.parentId;
      }
      const upstream = this.upstream.get(id);
      tasks.push({
        ...item.task, _row_columns: Math.max(0, this.columns - 2 * (parents.size - 1)),
        ...(item.parentId ? { _row_nested: true } : {}), ...(upstream ? { _row_upstream: upstream } : {}),
      });
    }
    this.rows.clear();
    for (const [id, item] of next) this.rows.set(id, item);
    this.observed.clear();
    return { tasks, changedLayout };
  }
}

export function usable(props: RowProps) {
  return (props.columns === undefined || Number.isSafeInteger(props.columns) && props.columns >= 0 && props.columns <= 10000) &&
    props.hasRow && Boolean(props.id) && Array.isArray(props.rowIds) && props.rowIds.includes(props.id) &&
    props.rowIds.every(id => typeof id === 'string' && id.length > 0) && new Set(props.rowIds).size === props.rowIds.length;
}

export function columnsOf(props: RowProps) {
  return props.columns ?? 80;
}

export function replyOf(stdout: string, ids: readonly string[]): Reply | null {
  const raw: unknown = JSON.parse(stdout);
  if (!raw || typeof raw !== 'object' || !('protocol' in raw) || raw.protocol !== 1 ||
      !('mode' in raw) || (raw.mode !== 'mod' && raw.mode !== 'standby' && raw.mode !== 'pass') ||
      !('rows' in raw) || !Array.isArray(raw.rows)) return null;
  const allowed = new Set(ids);
  const rows: Reply['rows'] = new Map();
  for (const row of raw.rows) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !allowed.has(row.id) || rows.has(row.id) ||
        ('body' in row && typeof row.body !== 'string')) return null;
    rows.set(row.id, row.body);
  }
  const confirmation = 'confirmation' in raw ? raw.confirmation : undefined;
  if (confirmation !== undefined && (typeof confirmation !== 'string' || !confirmation)) return null;
  const unavailable = 'unavailable' in raw ? raw.unavailable : undefined;
  if (unavailable !== undefined && (unavailable !== true || raw.mode === 'pass' || rows.size || confirmation)) return null;
  // An empty decision set can explicitly release the host rows. A nonempty set
  // must describe the entire layout, with omitted bodies passed through by ID.
  if (rows.size && rows.size !== ids.length) return null;
  const reuse = 'reuse' in raw ? raw.reuse : undefined;
  const unchanged = 'unchanged' in raw ? raw.unchanged : undefined;
  if (reuse !== undefined && (typeof reuse !== 'string' || !/^[a-f0-9]{64}$/u.test(reuse) ||
      raw.mode !== 'mod' || unavailable || confirmation)) return null;
  if (unchanged !== undefined && (unchanged !== true || reuse === undefined || rows.size)) return null;
  if (reuse !== undefined && unchanged === undefined && !rows.size) return null;
  return { mode: raw.mode, rows, confirmation, unavailable, reuse, unchanged };
}
