import type { EngineInterface, PluginOptions, Register, Timer } from 'claude-code';
import { startBatch } from '../lib/batch';
import { binding, nonBlankPath, type LaunchSpec } from '../lib/launch';
import { columnsOf, replyOf, Roster, usable, type Reply, type RowProps } from '../lib/rows';

const REFRESH_MS = 5000;
const MAX_BYTES = 8 * 1024 * 1024;
// The terminal waits up to 300 ms for a new agent row before showing an empty body.
const FIRST_PAINT_MS = 150;
const BACKEND_TIMEOUT_MS = 3000;
// Two refresh opportunities and the backend deadline bound an unvalidated frame.
const FRAME_LEASE_MS = 2 * REFRESH_MS + BACKEND_TIMEOUT_MS;
type Operation = 'loaded' | 'ready';
interface Connection {
  launch: LaunchSpec;
  directory: string;
  host_version: string;
  backend_version: string;
  installation_id: string;
}
interface Frame {
  cwd: string;
  reply: Reply;
}
interface Batch {
  firstPaint: Promise<void>;
  release: () => void;
  start?: Timer;
  deadline?: Timer;
  timeout?: Timer;
  cancel?: () => void;
}
interface Layout {
  roster: Roster;
  sequence: number;
  revision: number;
  attempted: number;
  answered: boolean;
  cwd?: string;
  project?: string;
  frame?: Frame;
  expiry?: Timer;
  batch?: Batch;
}
interface Session {
  id: string;
  active: boolean;
  ingressFloor: number;
  connection?: Connection;
  loading?: Promise<void>;
  bootstrap?: Timer;
  retryLoad?: boolean;
  layout?: Layout;
  refresh?: Timer;
  handoff?: Timer;
  attemptedHandoff?: Frame;
  confirming?: string;
  confirmed?: string;
}
interface Sessions {
  active?: Session;
  ended?: string;
  calls: number;
  adopted: number;
}

function invalidate($: EngineInterface) {
  try { $.ui.invalidate('ui.render'); } catch { /* The surface may have detached. */ }
}

function clearFrame(session: Session, layout: Layout) {
  layout.expiry?.cancel();
  layout.expiry = undefined;
  layout.frame = undefined;
  session.handoff?.cancel();
  session.handoff = undefined;
  session.attemptedHandoff = undefined;
}

function stopBatch(layout: Layout) {
  const batch = layout.batch;
  layout.batch = undefined;
  batch?.start?.cancel();
  batch?.deadline?.cancel();
  batch?.timeout?.cancel();
  batch?.release();
  batch?.cancel?.();
}

function closeLayout(session: Session) {
  const layout = session.layout;
  session.layout = undefined;
  if (!layout) return;
  clearFrame(session, layout);
  stopBatch(layout);
}

function close(session: Session) {
  session.active = false;
  session.bootstrap?.cancel();
  session.refresh?.cancel();
  closeLayout(session);
}

function fitsPipe(text: string) {
  // Each UTF-16 code unit takes at most three UTF-8 bytes. Most frames need no second buffer.
  return text.length <= MAX_BYTES / 3 || (text.length <= MAX_BYTES && new TextEncoder().encode(text).length <= MAX_BYTES);
}

function request(session: Session, connection: Connection, cwd: string,
                 operation: Operation | 'batch', extra: Record<string, unknown>) {
  const { launch, directory, host_version, backend_version, installation_id } = connection;
  const argv = [launch.executable, ...launch.args, 'render-subagents', '--agent-row-' + operation];
  if (directory) argv.push('--config-dir', directory);
  const input = JSON.stringify({ protocol: 1, session_id: session.id, cwd, host_version, backend_version, installation_id, ...extra });
  return fitsPipe(input) ? { argv, input } : undefined;
}

async function run($: EngineInterface, session: Session, connection: Connection, cwd: string,
                   operation: Operation, extra: Record<string, unknown> = {}) {
  const command = request(session, connection, cwd, operation, extra);
  if (!command) return null;
  const result = await $.process.run(command.argv, { stdin: command.input, timeoutMs: BACKEND_TIMEOUT_MS });
  if (result.exitCode !== 0 || result.isStdoutTruncated || !fitsPipe(result.stdout)) return null;
  return replyOf(result.stdout, []);
}

async function load($: EngineInterface, options: PluginOptions, session: Session) {
  if (!session.active || session.connection) return;
  if (!session.loading) {
    session.loading = (async () => {
      if (typeof options.installationId !== 'string' || !options.installationId ||
          typeof options.backendVersion !== 'string' || !options.backendVersion) return;
      const [host, configured, cwd] = await Promise.all([$.session.version(), $.env.get('CLAUDE_CONFIG_DIR'), $.session.cwd()]);
      const connection: Connection = {
        launch: binding(options), directory: nonBlankPath(configured) ?? nonBlankPath(options.configDir) ?? '',
        host_version: host.version, backend_version: options.backendVersion, installation_id: options.installationId,
      };
      if (!session.active) return;
      const ack = await run($, session, connection, cwd, 'loaded');
      if (ack && ack.mode !== 'pass' && !ack.unavailable && session.active) session.connection = connection;
    })().finally(() => { session.loading = undefined; });
  }
  await session.loading;
}

/** A retained static layout can recheck its lease without requesting another paint. */
function scheduleRefresh($: EngineInterface, session: Session) {
  if (session.refresh || !session.active) return;
  session.refresh = $.clock.after(REFRESH_MS, () => {
    session.refresh = undefined;
    const layout = session.layout;
    if (!session.active || !layout) return;
    layout.revision++;
    if (layout.frame?.reply.reuse) {
      queueBatch($, session, layout);
      scheduleRefresh($, session);
    } else invalidate($);
  });
}

function currentLayout(session: Session, layout: Layout, connection?: Connection) {
  return session.active && session.layout === layout && session.connection !== undefined &&
    (connection === undefined || session.connection === connection);
}

function sameAnswer(previous: Reply | undefined, reply: Reply) {
  if (previous === reply) return true;
  if (!previous || previous.mode !== reply.mode || previous.confirmation !== reply.confirmation ||
      previous.rows.size !== reply.rows.size) return false;
  for (const [id, body] of reply.rows) if (!previous.rows.has(id) || previous.rows.get(id) !== body) return false;
  return true;
}

function keepFrame($: EngineInterface, session: Session, layout: Layout, frame: Frame) {
  const previous = layout.frame?.reply;
  const retryHandoff = frame.reply.confirmation && session.confirmed !== frame.reply.confirmation &&
    layout.frame === session.attemptedHandoff && !session.confirming;
  if (previous?.mode !== frame.reply.mode || !frame.reply.rows.size) clearFrame(session, layout);
  layout.expiry?.cancel();
  layout.frame = frame;
  if (frame.reply.mode === 'mod' && frame.reply.rows.size) {
    layout.expiry = $.clock.after(FRAME_LEASE_MS, () => {
      if (!currentLayout(session, layout) || layout.frame !== frame) return;
      clearFrame(session, layout);
      invalidate($);
    });
  }
  if (layout.answered && (retryHandoff || !sameAnswer(previous, frame.reply))) invalidate($);
}

async function collect($: EngineInterface, session: Session, layout: Layout, batch: Batch) {
  const connection = session.connection!;
  const roster = layout.roster;
  layout.attempted = layout.revision;
  const [agents, cwd, root] = await Promise.all([
    $.agent.list().catch(() => null),
    $.session.cwd(),
    Promise.resolve().then(() => $.session.root()).catch(() => null),
  ]);
  if (layout.batch !== batch || !currentLayout(session, layout, connection)) return;
  // Include sibling paints received while the engine was retrieving the list.
  layout.attempted = layout.revision;
  if (layout.frame?.reply.reuse && agents && !agents.some(agent => agent.hasRow && roster.ids.includes(agent.id))) return;
  const snapshot = roster.snapshot(agents ?? []);
  if (!snapshot) return;
  const project = typeof root === 'string' && root ? root : layout.cwd === cwd ? layout.project : undefined;
  if (snapshot.changedLayout || (layout.cwd !== undefined && (layout.cwd !== cwd || layout.project !== project))) {
    const hadFrame = layout.frame !== undefined;
    clearFrame(session, layout);
    if (hadFrame) invalidate($);
  }
  layout.cwd = cwd;
  layout.project = project;
  const workspace = project ? { project_dir: project } : undefined;
  const previous = layout.frame, reuse = previous?.reply.reuse;
  const command = request(session, connection, cwd, 'batch', { columns: roster.columns, tasks: snapshot.tasks, workspace, reuse });
  if (!command) return;
  const child = startBatch($, command.argv, command.input);
  batch.cancel = child.cancel;
  const stdout = await child.output;
  if (stdout === null || layout.batch !== batch || !currentLayout(session, layout, connection)) return;
  const reply = replyOf(stdout, roster.ids);
  if (!reply) return;
  if (reply.mode === 'pass') {
    // A route or installation change (or a session evicted from the ledger) ends the lease.
    session.connection = undefined;
    session.confirmed = undefined;
    session.retryLoad = true;
    closeLayout(session);
    if (layout.answered) invalidate($);
    return;
  }
  if (reply.unavailable) {
    // Standby is an authoritative route change even if its body calculation failed.
    if (reply.mode === 'standby' && layout.frame?.reply.mode === 'mod') {
      clearFrame(session, layout);
      invalidate($);
    }
    return;
  }
  if (reply.unchanged) {
    if (previous && layout.frame === previous && reply.reuse === reuse)
      keepFrame($, session, layout, { cwd, reply: previous.reply });
    return;
  }
  keepFrame($, session, layout, { cwd, reply });
}

function queueBatch($: EngineInterface, session: Session, layout: Layout) {
  if (!currentLayout(session, layout) || layout.batch || layout.attempted === layout.revision) return;
  let release!: () => void;
  const firstPaint = new Promise<void>(resolve => { release = resolve; });
  const batch: Batch = { firstPaint, release };
  layout.batch = batch;
  const finish = () => {
    if (layout.batch !== batch) return;
    stopBatch(layout);
    // Coalesce all intervening input into one follow-up. Completed work was
    // still applicable while the row order, width and connection matched.
    queueBatch($, session, layout);
  };
  // The deadline only serves the first answer for a layout. Warm answers never wait.
  if (!layout.answered) batch.deadline = $.clock.after(FIRST_PAINT_MS, release);
  // An independent timer coalesces sibling inputs and lets the work outlive an individual paint.
  batch.start = $.clock.after(0, () => {
    // Host collection and the child share one deadline. A late host lookup
    // cannot launch a process after this batch no longer owns the slot.
    batch.timeout = $.clock.after(BACKEND_TIMEOUT_MS, finish);
    void collect($, session, layout, batch).catch(() => {
      // A transient collection or transport failure leaves the last validated frame intact.
    }).finally(finish);
  });
}

async function layoutFor($: EngineInterface, session: Session, props: RowProps, sequence: number) {
  const columns = columnsOf(props);
  let layout = session.layout;
  if (!layout || !layout.roster.matches(props.rowIds, columns) || layout.roster.changesLayout(props)) {
    if (layout && sequence < layout.sequence) return;
    closeLayout(session);
    layout = { roster: new Roster(props.rowIds, columns), sequence, revision: 0, attempted: -1, answered: false };
    session.layout = layout;
  }
  layout.sequence = Math.max(layout.sequence, sequence);
  if (layout.roster.observe(props, sequence)) layout.revision++;
  scheduleRefresh($, session);
  queueBatch($, session, layout);
  if (!layout.answered && !layout.frame) await layout.batch?.firstPaint;
  if (!currentLayout(session, layout)) return;
  layout.answered = true;
  return layout;
}

/** A checked batch can authorize one separate lifecycle call after the host drew its fallback. */
function confirmAfterRender($: EngineInterface, session: Session, layout: Layout, frame: Frame, rowId: string) {
  const confirmation = frame.reply.confirmation, connection = session.connection;
  if (!connection || !confirmation || frame.reply.mode === 'pass' || frame.reply.rows.get(rowId) === undefined ||
      !currentLayout(session, layout, connection) || session.confirmed === confirmation ||
      session.confirming || session.handoff || session.attemptedHandoff === frame) return;
  session.handoff = $.clock.after(0, async () => {
    session.handoff = undefined;
    if (!currentLayout(session, layout, connection) || layout.frame?.reply.confirmation !== confirmation) return;
    session.attemptedHandoff = layout.frame;
    session.confirming = confirmation;
    try {
      const ack = await run($, session, connection, frame.cwd, 'ready', { confirmation });
      if (ack?.mode === 'mod' && session.active && session.connection === connection) {
        session.confirmed = confirmation;
        if (session.layout) {
          session.layout.revision++;
          invalidate($);
        }
      }
    } catch { /* A new validated batch may retry the handoff. */ }
    finally { session.confirming = undefined; }
  });
}

async function current($: EngineInterface, options: PluginOptions, sessions: Sessions, sequence: number, started = false) {
  const id = await $.session.id();
  if (!id || (sequence < sessions.adopted && sessions.active?.id !== id)) return;
  if (sessions.active?.id === id && sequence <= sessions.active.ingressFloor) return;
  if (started && id === sessions.ended) sessions.ended = undefined;
  if (id === sessions.ended) return;
  if (sessions.active?.id !== id) {
    if (sessions.active) close(sessions.active);
    // Ending a session advances adopted even when the next session reuses its
    // ID. Earlier requests cannot join the new instance after a delayed lookup.
    sessions.active = { id, active: true, ingressFloor: sessions.adopted };
  }
  sessions.adopted = Math.max(sessions.adopted, sequence);
  const found = sessions.active;
  if (started) await load($, options, found);
  else if (!found.connection && !found.bootstrap && options.installationId && options.backendVersion) {
    // A hot-loaded mod can first see an agent row. The row itself performs no lifecycle writes.
    found.bootstrap = $.clock.after(found.retryLoad ? REFRESH_MS : 0, async () => {
      try {
        await load($, options, found);
      } catch { /* Retry when the host next asks for a row. */ }
      found.bootstrap = undefined;
      found.retryLoad = !found.connection;
      if (found.active) invalidate($);
    });
  }
  return found.active && found.connection ? found : undefined;
}

export const register: Register = (on, options) => {
  const sessions: Sessions = { calls: 0, adopted: 0 };
  on('session.start', async ($, e, next) => {
    try {
      if (e.isInteractive && e.surface === 'terminal') await current($, options, sessions, ++sessions.calls, true);
    } catch { /* Startup is independent of rows. */ }
    return next(e);
  });
  on('session.end', ($, e, next) => {
    if (sessions.active?.id === e.sessionId) {
      close(sessions.active);
      sessions.active = undefined;
    }
    sessions.ended = e.sessionId;
    sessions.adopted = ++sessions.calls;
    return next(e);
  });
  on('ui.render', { component: 'AgentRow', surface: 'terminal' }, async ($, e, next) => {
    let found: Session | undefined, layout: Layout | undefined;
    try {
      if (usable(e.props)) {
        // The ingress sequence belongs to this request even if session.id resolves out of order.
        const sequence = ++sessions.calls;
        found = await current($, options, sessions, sequence);
        if (found) layout = await layoutFor($, found, e.props, sequence);
      }
    } catch { /* Missing observations, denied calls and malformed replies preserve the host row. */ }
    const frame = found && layout && currentLayout(found, layout) ? layout.frame : undefined;
    const body = frame?.reply.mode === 'mod' && e.props.body === undefined && !e.props.isHidden
      ? frame.reply.rows.get(e.props.id) : undefined;
    const drawing = await next(body === undefined ? e : {
      ...e, props: { ...e.props, body, isHidden: body === '' },
    });
    try {
      if (found && layout && frame && (body !== undefined || frame.reply.mode === 'standby')) {
        confirmAfterRender($, found, layout, frame, e.props.id);
      }
    } catch { /* Keep the drawing if timers are unavailable. */ }
    return drawing;
  });
};
