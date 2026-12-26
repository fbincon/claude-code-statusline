import { taskControls, taskNotice, taskReadingFocus, type TaskControlState } from '../ui/task-controls.ts';
import {
  taskViewer, taskViewerView, taskViewerKey, replaceTaskField, receiveTask, taskReadFailure,
  taskIdentityHelp, taskIdentitySummary, taskIsActive, sameTaskRows, type TaskRow, type TaskViewer,
} from '../lib/editor/task-viewer.ts';
import { isUnsupportedShortcut } from '../lib/editor/shortcut-map.ts';
import { IDLE_REFRESH_MS, MAX_REFRESH_BACKOFF_MS } from '../lib/editor/refresh-policy.ts';
import type { On, EngineInterface, PluginOptions, Timer } from 'claude-code';
import { displayWidth } from '../ui/layout.ts';
import { recoveryButton, styles } from '../ui/theme.ts';
import { withinBudget, frameElements, frameTree, CapacityError } from '../ui/frame.ts';
import { parseBatch } from '../lib/client/messages.ts';
import { text as localizedText, t, renderMessage } from '../lib/i18n/index.ts';
import { failureMessage } from '../lib/i18n/messages.ts';
import type { ResultFor } from '../lib/generated-contracts.ts';
import { requestBackend, noArgumentCommandText } from './host.ts';

/** The host owns task reads and timers. Only the fitted projection goes to the Client. */
const TASK_COMMAND = 'statusline-task', TASK_PANE = 'statusline-task-details';
const TASK_ACTIVE_REFRESH_MS = 2_500;
const TASK_ACTION_READ_WAIT_MS = 4_000;
const TASK_MIN_COLUMNS = 28, TASK_MIN_ROWS = 4;

function callBackend<O extends 'read_ui_preferences' | 'task_details'>(
  $: EngineInterface, options: PluginOptions, operation: O, payload?: unknown,
) {
  return requestBackend({
    executableOverride: () => $.env.get('CLAUDE_STATUSLINE_NATIVE_EXECUTABLE'),
    configDirectory: () => $.env.get('CLAUDE_CONFIG_DIR'),
    run: (argv, init) => $.process.run(argv, init),
  }, options, operation, payload);
}

interface TaskPaneRead {
  reason: 'entry' | 'manual' | 'automatic';
  epoch: number;
  generation: number;
  form: number;
}
interface TaskProjection {
  width: number;
  rows: number;
  identity: string;
  hasAgents: boolean;
  lines: readonly TaskRow[];
}
interface TaskHostAgents {
  observed_at: number;
  agents: { id: string; name: string | null }[];
}
interface TaskPaneClose {
  epoch: number;
  decided: Promise<void>;
  resolve: () => void;
}

export interface TaskPaneState extends TaskViewer {
  owned: boolean;
  epoch: number;
  ack: number;
  frameGeneration: number;
  form: number;
  fieldErrors: Partial<Record<TaskField, NonNullable<TaskViewer['inputError']>>>;
  fromClient: boolean;
  focusDenied: boolean;
  readingSize: { width: number; height: number };
  controlsPage: number;
  clientFault: boolean;
  chain: Promise<void>;
  projection: TaskProjection | null;
  timer: Timer | null;
  closing: TaskPaneClose | null;
  reading: TaskPaneRead | null;
  queuedRead: TaskPaneRead | null;
  refreshGeneration: number;
  refreshSoon: boolean;
  retryDelay: number;
  hostAgents: { session: string; snapshot: TaskHostAgents } | null;
}
export function taskPaneState(): TaskPaneState {
  return {
    ...taskViewer(), input: null, closed: true, paused: false, owned: false, epoch: 0, ack: 0,
    frameGeneration: 0, form: 0, fieldErrors: {}, fromClient: false, focusDenied: false,
    readingSize: { width: 88, height: 24 }, controlsPage: 0, clientFault: false,
    chain: Promise.resolve(), projection: null, timer: null, closing: null, reading: null, queuedRead: null,
    refreshGeneration: 0, refreshSoon: false, retryDelay: 0, hostAgents: null,
  };
}

function stopTaskTimer(state: TaskPaneState): void {
  const timer = state.timer;
  state.timer = null;
  timer?.cancel();
}

function suspendTaskRefresh(state: TaskPaneState): void {
  stopTaskTimer(state);
  state.refreshGeneration++;
  state.refreshSoon = true;
}

function hideTaskProjection(state: TaskPaneState): void {
  if (!state.projection) return;
  state.projection = null;
  suspendTaskRefresh(state);
}

function retireTaskPane(state: TaskPaneState): void {
  suspendTaskRefresh(state);
  state.generation++;
  state.epoch++;
  state.closed = true;
  state.busy = false;
  state.projection = null;
  state.queuedRead = null;
  state.report = null;
  state.cache = null;
  state.hostAgents = null;
}

function beginTaskClose(state: TaskPaneState): TaskPaneClose {
  let resolve!: () => void;
  const decided = new Promise<void>(done => { resolve = done; });
  const closing = { epoch: state.epoch, decided, resolve };
  state.closing = closing;
  state.closed = true;
  state.projection = null;
  suspendTaskRefresh(state);
  return closing;
}

function restoreTaskPane($: EngineInterface, state: TaskPaneState, closing: TaskPaneClose): void {
  if (state.epoch !== closing.epoch) return;
  state.closed = false;
  $.ui.invalidate('ui.render');
}

function finishTaskClose(state: TaskPaneState, closing: TaskPaneClose): void {
  if (state.closing === closing) state.closing = null;
  closing.resolve();
}

async function confirmTaskClose($: EngineInterface, state: TaskPaneState, closing: TaskPaneClose): Promise<void> {
  const presence = await taskPanePresence($);
  if (state.epoch !== closing.epoch) return;
  if (presence === 'absent') retireTaskPane(state);
  else restoreTaskPane($, state, closing);
}

async function closeTaskPane($: EngineInterface, state: TaskPaneState): Promise<void> {
  if (state.closing) return state.closing.decided;
  const closing = beginTaskClose(state);
  try {
    await $.ui.close({ id: TASK_PANE });
    await confirmTaskClose($, state, closing);
  } catch (failure) {
    if (state.epoch === closing.epoch) {
      restoreTaskPane($, state, closing);
      $.ui.toast(renderMessage(failureMessage(failure), state.language));
    }
  } finally { finishTaskClose(state, closing); }
}

function taskClientFailed(state: TaskPaneState): void {
  state.clientFault = true;
  hideTaskProjection(state);
}

export function handleTaskClientFault(state: TaskPaneState, event: unknown): void {
  const fault = event as { component?: string; requestId?: string; element?: string; module?: string; surface?: string };
  if (!state.closed && state.owned && fault.component === 'Pane' && fault.requestId === TASK_PANE &&
      fault.element === 'task-client-' + state.epoch && fault.module === 'ui/client/surface.ts' &&
      fault.surface === 'terminal') taskClientFailed(state);
}

function canReadTaskPane(state: TaskPaneState): boolean {
  return state.owned && !state.closed && !state.input && !state.clientFault;
}

function canFollowTask(state: TaskPaneState): boolean {
  return canReadTaskPane(state) && !state.paused && Boolean(state.projection && state.session);
}

function taskReadInterval(state: TaskPaneState): number {
  return taskIsActive(state) ? TASK_ACTIVE_REFRESH_MS : IDLE_REFRESH_MS;
}

function followTask($: EngineInterface, options: PluginOptions, state: TaskPaneState): void {
  if (!canFollowTask(state) || state.reading || state.timer) return;
  const delay = state.refreshSoon ? 0 : (state.retryDelay || taskReadInterval(state));
  const timer = $.clock.after(delay, async () => {
    if (state.timer !== timer) return;
    state.timer = null;
    await refreshTaskDetails($, options, state, 'automatic');
  });
  state.timer = timer;
}

async function taskPanePresence($: EngineInterface): Promise<'shown' | 'hidden' | 'absent' | 'unknown'> {
  try {
    const pane = (await $.ui.panes()).find(pane => pane.id === TASK_PANE);
    if (!pane) return 'absent';
    // A visible docked pane can remain shown while the composer owns the keys.
    return pane.isPlaced && pane.isShown ? 'shown' : 'hidden';
  } catch { return 'unknown'; }
}

function currentTaskRead(state: TaskPaneState, request: TaskPaneRead): boolean {
  return canReadTaskPane(state) && state.epoch === request.epoch &&
    state.generation === request.generation && state.form === request.form;
}

function taskReportSignature(state: TaskPaneState): string {
  const report = state.report ? { ...state.report, captured_at: '' } : null;
  return JSON.stringify([report, state.error, state.failedSources]);
}

async function readTaskHostAgents($: EngineInterface): Promise<TaskHostAgents | null> {
  try {
    const agents = await $.agent.list();
    const observed_at = await $.clock.now();
    return {
      observed_at,
      agents: agents.slice(0, 256).map(agent => ({
        id: agent.id,
        name: [...(agent.name ?? agent.description ?? '').replace(/[\p{Cc}\p{Cs}]/gu, '')].slice(0, 256).join('') || null,
      })),
    };
  } catch { return null; } // Published evidence remains usable without a host snapshot.
}

interface TaskStartup {
  readPreferences: () => Promise<ResultFor<'read_ui_preferences'>>;
  listCommands: EngineInterface['command']['list'];
  registerCommand: EngineInterface['command']['register'];
  log: (message: string) => void;
}

function taskStartup($: EngineInterface, options: PluginOptions): TaskStartup {
  return {
    readPreferences: () => callBackend($, options, 'read_ui_preferences'),
    listCommands: () => $.command.list(),
    registerCommand: (command) => $.command.register(command),
    log: (message) => $.ui.log(message),
  };
}

async function taskLanguage(host: TaskStartup, state: TaskPaneState, active: () => boolean): Promise<boolean> {
  try {
    const preference=await host.readPreferences();
    if(!active())return false;
    state.language=preference.ui_language;state.warning=preference.warning;
  }catch {
    if(!active())return false;
    state.language='en';state.warning=localizedText('task.language_unavailable');
  }
  return true;
}
async function taskCommand(host: TaskStartup, state: TaskPaneState, active: () => boolean): Promise<boolean> {
  const commands=await host.listCommands();
  if(!active())return false;
  state.owned=!commands.some(c=>c.name===TASK_COMMAND && c.plugin!=='statusline-native');
  if(state.owned)await host.registerCommand({name:TASK_COMMAND,description:t('slash.task_description',state.language)});
  else host.log(t('slash.command_conflict', state.language, { command: '/' + TASK_COMMAND }));
  return state.owned && active();
}
export async function startTaskDetails(state: TaskPaneState, host: TaskStartup): Promise<void> {
  const generation = state.generation + 1, epoch = state.epoch + 1;
  stopTaskTimer(state);
  // Preserve the in-flight read until it settles, even if the pane is reopened.
  Object.assign(state, taskPaneState(), { generation, epoch, reading: state.reading });
  const active = () => state.generation === generation;
  if(await taskLanguage(host,state,active))await taskCommand(host,state,active);
}

async function refreshTaskDetails($: EngineInterface, options: PluginOptions, state: TaskPaneState,
  reason: TaskPaneRead['reason'] = 'manual'): Promise<void> {
  const automatic = reason === 'automatic';
  if (!canReadTaskPane(state) || (automatic && !canFollowTask(state))) return;
  const request = { reason, epoch: state.epoch, generation: state.generation, form: state.form };
  if (state.reading) {
    // A manual read may also refresh preference and host evidence, so queue it
    // once when it joins an automatic read. Repeated R during R is redundant.
    if (!automatic && (state.reading.reason === 'automatic' || !currentTaskRead(state, state.reading)))
      state.queuedRead = request;
    return;
  }
  state.reading = request;
  const refreshGeneration = state.refreshGeneration;
  const current = () => currentTaskRead(state, request) &&
    (!automatic || refreshGeneration === state.refreshGeneration && canFollowTask(state));
  let before: string | null = null;
  let failed = false;
  const isShown = async () => {
    const presence = await taskPanePresence($);
    if (!current()) return false;
    if (presence === 'hidden' || presence === 'absent') hideTaskProjection(state);
    if (presence === 'unknown') failed = true;
    return presence === 'shown';
  };
  try {
    stopTaskTimer(state);
    state.refreshSoon = false;
    if (!automatic) {
      state.busy = true;
      $.ui.invalidate('ui.render');
    }
    if (automatic) {
      if (!await isShown()) return;
    } else {
      if (reason === 'manual') {
        const previous = state.language;
        const host = taskStartup($, options);
        if (!await taskLanguage(host, state, current) || !current() ||
          !await taskCommand(host, state, current) || !current()) return;
        if (previous !== state.language) await $.ui.open({
          id: TASK_PANE, title: t('task.title', state.language), closeOnEscape: true, rows: 24, columns: 88,
        });
      }
      const hostSession = await $.session.id();
      if (!current()) return;
      if (!state.session) state.session = hostSession;
      const snapshot = state.session === hostSession ? await readTaskHostAgents($) : null;
      if (!current()) return;
      state.hostAgents = snapshot ? { session: hostSession, snapshot } : null;
    }
    if (!current()) return;
    // A cached agent name keeps its original observation time. The backend
    // only attaches it to an agent already attributed to the selected task.
    const hostAgents = state.hostAgents?.session === state.session ? state.hostAgents.snapshot : null;
    const read = await callBackend($, options, 'task_details', {
      session_id: state.session, prompt_id: state.prompt, ...(hostAgents ? { host_agents: hostAgents } : {}),
    }).then(result => ({ result }), error => ({ error }));
    if (!current()) return;
    if (automatic) {
      if (!await isShown() || !current()) return;
      before = taskReportSignature(state);
    }
    if ('error' in read) throw read.error;
    receiveTask(state, read.result);
    failed = state.error !== null; // Both evidence stores can fail within a valid response.
  } catch (failure) {
    if (current()) {
      state.error = taskReadFailure(state, failure, failureMessage(failure));
      failed = true;
    }
  } finally {
    state.reading = null;
    if (current()) {
      state.retryDelay = failed ? Math.min(MAX_REFRESH_BACKOFF_MS, 2 * (state.retryDelay || taskReadInterval(state))) : 0;
      if (!automatic) {
        state.busy = false;
        $.ui.invalidate('ui.render');
      } else if (before !== null && before !== taskReportSignature(state)) {
        const frame = state.projection;
        if (frame && (frame.hasAgents !== Boolean(state.report?.agents.length) ||
          frame.identity !== taskIdentitySummary(state, frame.width) ||
          !sameTaskRows(frame.lines, projectTaskRows(state, frame.width, frame.rows)))) $.ui.invalidate('ui.render');
      }
    } else if (!automatic && state.epoch === request.epoch) {
      state.busy = false;
      if (!state.closed) $.ui.invalidate('ui.render');
    }
    const queued = state.queuedRead;
    state.queuedRead = null;
    if (queued && currentTaskRead(state, queued)) await refreshTaskDetails($, options, state, queued.reason);
    else followTask($, options, state);
  }
}

async function readTaskFromAction($: EngineInterface, options: PluginOptions, state: TaskPaneState,
  fromClient: boolean): Promise<void> {
  const logFailure = (failure: unknown) => {
    try { $.ui.log(renderMessage(failureMessage(failure), state.language), { to: 'debug' }); }
    catch { /* The original event or pane may already have retired. */ }
  };
  const read = refreshTaskDetails($, options, state).catch(logFailure);
  if (fromClient) return;

  // A manual action can require separate preference and report processes.
  // Complete the host event before its deadline, keeping the same read in
  // flight and allowing its ordinary generation checks and redraw to finish.
  let release!: () => void;
  const deadline = new Promise<void>(resolve => { release = resolve; });
  try {
    const timer = $.clock.after(TASK_ACTION_READ_WAIT_MS, release);
    try { await Promise.race([read, deadline]); }
    finally { timer.cancel(); }
  } catch (failure) { logFailure(failure); }
}

function taskPaneNotice(state: TaskPaneState, form = false): string {
  const notice = (form ? state.inputError : state.error) ?? state.warning;
  return notice ? renderMessage(notice, state.language) : '';
}

function projectTaskRows(state: TaskPaneState, width: number, rows: number): ReadonlyArray<TaskRow> {
  return taskViewerView(state, width, rows, true).map(row => row.key === 'error' || row.key === 'warning' || row.key.startsWith('sources-error:')
    ? { ...row, text: taskNotice(row.text, width) } : row);
}

function taskControlState(state: TaskPaneState): TaskControlState {
  const filtered = Boolean(state.query || state.status);
  const row = state.rows.find(item => item.key === state.selected);
  const fold = !state.evidence && !filtered && row?.foldable && row.agent
    ? state.collapsed.includes(row.agent) ? 'unfold' : 'fold'
    : null;
  return { hasAgents: Boolean(state.report?.agents.length), paused: !!state.paused, evidence: state.evidence, filtered, fold };
}

function taskPaneReadingFocus(state: TaskPaneState): string {
  const { width, height } = state.readingSize;
  if (width < TASK_MIN_COLUMNS || height < TASK_MIN_ROWS) return width >= 10 ? 'task-identity' : 'task-close';
  return taskReadingFocus(state.language, width, taskControlState(state));
}

function taskPaneTitle(state: TaskPaneState, width: number, height: number, reduced: boolean, offerFocus: boolean): string {
  width = Math.min(512, width);
  const tr = (key: string) => t(key, state.language);
  const title = tr('task.title');
  const status = tr(state.busy ? 'profiles.loading' : state.input || !state.session
    ? 'ui.refresh.read_only' : state.paused ? 'ui.refresh.paused' : 'ui.refresh.auto');
  const separator = ' · ';
  if (state.input) return taskNotice(displayWidth(title + separator + status) <= width ? title + separator + status : status, width);
  const mode = t(state.prompt === null ? 'task.viewer.following' : 'task.viewer.fixed', state.language, { value: '' }).trim();
  const focus = offerFocus ? tr('task.controls.focus') : '';
  const fitsTail = (tail: string) => displayWidth(mode + separator + tail) + 2 <= width;
  const fullTail = focus ? status + separator + focus : status;
  const tail = fitsTail(fullTail) ? fullTail : focus
    ? fitsTail(focus) ? focus : 'Ctrl+X, Tab'
    : state.busy ? '…' : state.paused ? 'Ⅱ' : '↻';
  const identity = taskIdentitySummary(state, Math.max(1, width - displayWidth(separator + tail)));
  let caption = [identity, tail].filter(Boolean).join(separator);
  if (displayWidth(title + separator + caption) <= width) caption = title + separator + caption;
  if (reduced) {
    const reduction = t('native.capacity.reduced', state.language, { columns: width, rows: height });
    if (displayWidth(caption + separator + reduction) <= width) caption += separator + reduction;
  }
  return taskNotice(caption, width);
}

type TaskField = NonNullable<TaskViewer['input']>;
const fieldInfo = {
  session: { label: 'task.viewer.session_required', buffer: 'sessionInput' },
  prompt: { label: 'task.viewer.prompt_optional', buffer: 'promptInput' },
  search: { label: 'task.controls.search_agents', buffer: 'searchInput' },
} as const;
const taskAliases = new Map([['g', '/'], ['n', 'down'], ['p', 'up'], ['z', 'enter']]);
// A terminal Input keeps a local buffer by key. Reusing that key on the
// next form can resurrect a cancelled edit, including a rejected paste.
function fieldKey(state: TaskPaneState, field: TaskField) {
  return 'task-field-' + field + '-' + state.epoch + '-' + state.form;
}
async function focusTaskField($: EngineInterface, state: TaskPaneState, key: string) {
  const epoch = state.epoch, form = state.form;
  // The host can wait for the next drawing from an action, never from the
  // drawing hook itself. It may also keep focus in the person's composer.
  let denied: boolean;
  try { denied = !!(await $.ui.focus({requestId: TASK_PANE, key})).deny; }
  catch { denied = true; }
  if (epoch !== state.epoch || form !== state.form || state.closed) return;
  state.focusDenied = denied;
  if (state.focusDenied) $.ui.invalidate('ui.render');
}
async function handleTaskKey($: EngineInterface, options: PluginOptions, state: TaskPaneState, event: Parameters<typeof taskViewerKey>[1], fromClient=false) {
  if (state.closed || isUnsupportedShortcut(event)) return;
  const previous = state.input;
  const wasPaused = state.paused;
  const wasFiltered = Boolean(state.query || state.status);
  const command = !previous && !event.ctrl && !event.meta && !event.text && !event.paste && !event.overflow
    ? event.key.toLowerCase() : '';
  if (command === 'm') {
    state.controlsPage++;
    $.ui.invalidate('ui.render');
    return;
  }
  const key = command === 'c' && wasFiltered
    ? { key: 'u', ctrl: true } : { ...event, key: taskAliases.get(command) ?? event.key };
  const action = taskViewerKey(state, key);
  if (action === 'close') { await closeTaskPane($, state); return; }
  const generation = state.generation;
  const changed = state.input !== previous;
  const clearedFilter = wasFiltered && !state.query && !state.status;
  if (changed) {
    state.form++;
    state.fieldErrors = {};
    state.fromClient = !!state.input && fromClient;
    state.focusDenied = false;
  }
  if (changed || clearedFilter) state.controlsPage = 0;
  if (state.input && changed) hideTaskProjection(state);
  if (wasPaused !== state.paused) suspendTaskRefresh(state);
  $.ui.invalidate('ui.render');
  const read = action === 'read' ? readTaskFromAction($, options, state, fromClient) : null;
  // Client focus and the pane's keyboard ring are separate. Reopen the same
  // pane to request the ring for a field, respecting refusals over chat text.
  if (changed && state.fromClient) {
    await $.ui.open({id:TASK_PANE,title:t('task.title',state.language),focus:true,closeOnEscape:true,rows:24,columns:88});
    if (generation !== state.generation || state.closed) return;
  }
  if (changed || clearedFilter && !fromClient)
    await focusTaskField($, state, state.input ? fieldKey(state, state.input) : taskPaneReadingFocus(state));
  followTask($, options, state);
  if (read && !fromClient) await read;
}

export function registerTaskDetails(on: On, options: PluginOptions, state: TaskPaneState): void {
  const tr=(key:string)=>t(key,state.language);
  on('command.run',{command:'statusline-task'},async($,e,next)=>{
    if(!state.owned)return next(e);
    const help = noArgumentCommandText(e.args, 'slash.task_usage', state.language);
    if (help !== undefined) return { text: help };
    while (state.closing) await state.closing.decided;
    const opening = state.epoch + 1;
    await startTaskDetails(state, taskStartup($, options));
    if (state.epoch !== opening) return {};
    if(!state.owned)return next(e);
    state.closed = false;
    const opened=await $.ui.open({id:TASK_PANE,title:tr('task.title'),focus:true,closeOnEscape:true,rows:24,columns:88});
    if (state.epoch !== opening) return {};
    if (!opened.isPlaced) {
      await closeTaskPane($, state);
      return { text: tr('task.fallback') };
    }
    await refreshTaskDetails($, options, state, 'entry');
    return {};
  });
  on('ui.close', { id: TASK_PANE }, async ($, e, next) => {
    if (state.closed || state.closing) return next(e);
    const closing = beginTaskClose(state);
    try {
      const result = await next(e);
      if (result.deny) restoreTaskPane($, state, closing);
      else await confirmTaskClose($, state, closing);
      return result;
    } catch (failure) {
      restoreTaskPane($, state, closing);
      throw failure;
    } finally { finishTaskClose(state, closing); }
  });
  on('session.end', ($, e, next) => {
    retireTaskPane(state);
    return next(e);
  });
  on('ui.focus',{component:'Pane',requestId:'statusline-task-details'},async($,e,next)=>{
    const epoch=state.epoch, form=state.form;
    const result=await next(e);
    if (!result.deny && state.input && state.focusDenied && epoch===state.epoch && form===state.form &&
        (Object.keys(fieldInfo) as TaskField[]).some(field => e.element === fieldKey(state, field))) {
      state.focusDenied=false;
      $.ui.invalidate('ui.render');
    }
    return result;
  });
  on('ui.message',{component:'Pane'},async($,e,next)=>{
    if(e.requestId!==TASK_PANE||e.element!=='task-client-'+state.epoch||e.module!=='ui/client/surface.ts'||e.surface!=='terminal'||!state.owned||state.closed)return next(e);
    const fault = e.data as { epoch?: unknown; fault?: unknown } | null;
    if (fault && typeof fault === 'object' && Object.keys(fault).sort().join(',') === 'epoch,fault' &&
        fault.epoch === state.epoch && typeof fault.fault === 'string' && fault.fault.length > 0 && fault.fault.length <= 200) {
      taskClientFailed(state);
      $.ui.invalidate('ui.render');
      return {};
    }
    const batch=parseBatch(e.data);
    if(!batch){state.warning=localizedText('task.input_unavailable');$.ui.invalidate('ui.render');return {};}
    const run=state.chain.then(async()=>{
      if(batch.epoch!==state.epoch||state.closed)return {};
      for(const message of batch.events){
        if (batch.epoch !== state.epoch || state.closed || state.clientFault) break;
        if(message.seq<=state.ack)continue;
        if(message.seq!==state.ack+1){state.warning=localizedText('task.input_unavailable');break;}
        state.ack=message.seq;
        // Once an actual host text field opens it exclusively owns new input;
        // a late batch from the unmounted reading region cannot edit the field.
        if (!state.input) await handleTaskKey($,options,state,message.event,true);
      }
      $.ui.invalidate('ui.render');return {};
    });
    state.chain=run.then(()=>{},()=>{});return run;
  });
  on('ui.render',{component:'Pane',requestId:'statusline-task-details'},async($,e,next)=>{
    if(!state.owned || state.closed)return next(e);
    if(e.surface!=='terminal')return $.ui.resolve(e).Text({...styles.text,children:[tr('task.fallback')]});
    const ui=$.ui.resolve(e), {Box,Text,Button,Input,Client}=ui;
    const widthLimit=Math.max(1,Math.min(10000,e.props.bodyColumns)), heightLimit=Math.max(1,Math.min(10000,e.props.scroll.bodyRows));
    const activeEpoch=state.epoch, activeForm=state.form;
    const active=()=>!state.closed && activeEpoch===state.epoch && activeForm===state.form;
    const textLine = (value: string, width: number, muted = false) => Text({
      ...(muted ? styles.muted : styles.paneText), wrap: 'truncate', children: [taskNotice(value, width)],
    });
    const needsFocus=!e.props.isFocused||state.focusDenied;
    let width=widthLimit,height=heightLimit;
    const title = (reduced = false, offerFocus = false) => Text({
      ...styles.accent, bold: true, wrap: 'truncate', children: [taskPaneTitle(state, width, height, reduced, offerFocus)],
    });
    const fallback = () => {
      hideTaskProjection(state);
      const edit = !!state.input;
      const retry = state.clientFault;
      const key = retry ? 'task-retry-client' : edit ? 'task-cancel' : 'task-identity';
      const action = tr(retry ? 'native.hooks.register.retry_client' : edit ? 'profiles.cancel' : 'task.controls.identity');
      const close = tr('task.close');
      const fullLabels = displayWidth(action + close) + 7 <= width;
      const showAction = width >= 10;
      state.readingSize = { width, height: Math.min(height, TASK_MIN_ROWS - 1) };
      const buttons = [
        ...(showAction ? [Button({
          ...recoveryButton, plain: true, key, hotkey: retry ? 'r' : edit ? 'c' : 's',
          label: fullLabels ? action : retry ? '↻' : edit ? '←' : 'ID',
          onPress: () => {
            if (!active()) return;
            if (!retry) return handleTaskKey($, options, state, edit ? { key: 'g', ctrl: true } : { key: 's' });
            if (!state.clientFault) return;
            state.clientFault = false;
            state.epoch++;
            state.ack = 0;
            state.focusDenied = false;
            $.ui.invalidate('ui.render');
          },
        })] : []),
        Button({
          ...recoveryButton, plain: true, key: 'task-close', ...(width >= 4 ? { hotkey: 'q' } : {}),
          label: fullLabels || !showAction && displayWidth(close) + 3 <= width ? close : '×',
          onPress: () => active() && closeTaskPane($, state),
        }),
      ];
      const reason = tr(retry || widthLimit >= TASK_MIN_COLUMNS && heightLimit >= TASK_MIN_ROWS
        ? 'native.capacity.failed' : 'task.controls.too_small');
      const notice = retry ? '' : taskPaneNotice(state, edit);
      const captions = [...new Set([reason, notice].filter(Boolean))].slice(0, height - 1);
      const pane = Box({width,flexDirection:'column',children:[
        ...captions.map(value => textLine(value, width)), Box({flexDirection:'row',columnGap:1,children:buttons}),
      ]});
      if (!withinBudget(pane)) throw new CapacityError();
      return pane;
    };
    if (state.clientFault) return fallback();
    if (state.input) {
      hideTaskProjection(state);
      const fields: TaskField[] = state.input === 'search' ? ['search'] : ['session','prompt'];
      if (height < fields.length + 1) return fallback();
      state.readingSize = { width, height };
      const inputs = fields.map(field => {
        const replace = (value: string) => {
          if (!active() || !state.input) return false;
          const wasDenied = state.focusDenied, previousError = state.inputError;
          state.focusDenied = false;
          const ok = replaceTaskField(state, field, value);
          if (!ok && state.inputError) state.fieldErrors[field] = state.inputError;
          else delete state.fieldErrors[field];
          // Confirming the other field must not read with an older valid ID.
          state.inputError = state.fieldErrors[field] ?? Object.values(state.fieldErrors)[0] ?? null;
          if (previousError !== state.inputError || wasDenied) $.ui.invalidate('ui.render');
          return ok && !state.inputError;
        };
        return Input({
          key: fieldKey(state, field), label: tr(fieldInfo[field].label), value: state[fieldInfo[field].buffer].value,
          ...(field === 'prompt' ? { placeholder: tr('task.viewer.current') } : {}),
          ...(field === state.input ? { autoFocus: true } : {}),
          submitLabel: tr(field === 'search' ? 'ui.hints.accept' : 'task.controls.read_report'),
          onInput: value => { replace(value); },
          onSubmit: async value => {
            if (replace(value)) await handleTaskKey($, options, state, { key: 'return' });
            else if (active()) {
              const invalid = fields.find(id => state.fieldErrors[id]);
              if (invalid && invalid !== field) await focusTaskField($, state, fieldKey(state, invalid));
            }
          },
        });
      });
      const note=needsFocus?tr('task.controls.focus_field'):tr('task.controls.field_help');
      const error = state.inputError ? renderMessage(state.inputError, state.language) : '';
      const banner = error || note;
      const extra = height - fields.length - 1;
      // If the pane shrinks to the fields and a single action row, keep a
      // rejected value visible alongside Cancel without losing either field.
      const inlineError = !extra && !!error;
      const cancelLabel = inlineError && displayWidth(error + tr('profiles.cancel')) + 1 > width
        ? '×' : tr('profiles.cancel');
      const cancel = Button({
        ...recoveryButton, key: 'task-cancel', label: cancelLabel, ...(inlineError ? { plain: true } : {}),
        onPress: () => active() && handleTaskKey($, options, state, { key: 'g', ctrl: true }),
      });
      const actions = inlineError ? Box({ flexDirection: 'row', columnGap: 1, children: [
        cancel, Text({ ...styles.error, wrap: 'truncate',
          children: [taskNotice(error, Math.max(1, width - displayWidth(cancelLabel) - 1))] }),
      ] }) : cancel;
      let instructions = error
        ? Text({...styles.error,wrap:'truncate',children:[taskNotice(error,width)]})
        : textLine(note, width, true);
      if (state.fromClient) {
        // Keep the clicked instance across the transfer. If the host declines
        // focus, ordinary keys stay in that region until the person chooses
        // the actual field. The native Input alone owns text and paste.
        const {elements,frame}=frameElements();
        elements.Text({...(error ? styles.error : styles.muted),wrap:'truncate',children:[taskNotice(banner,width)]});
        const props={epoch:state.epoch,ack:state.ack,generation:++state.frameGeneration,columns:width,rows:1,
          displayColumns:width,displayRows:1,language:state.language,busy:true,frame};
        if (!withinBudget(props) || !withinBudget(frameTree(frame))) return fallback();
        instructions=Client({key:'task-client-'+state.epoch,module:'../ui/client/surface.ts',width,height:1,props});
      }
      const formHelp = [
        ...(state.warning ? [renderMessage(state.warning, state.language)] : []),
        ...(state.input !== 'search' ? taskIdentityHelp(state.language, width) : []),
      ].slice(0, Math.max(0, extra - 2));
      const pane = Box({width,flexDirection:'column',children:[
        ...(extra >= 2 ? [title()] : []), ...(extra >= 1 ? [instructions] : []), ...inputs, actions,
        ...formHelp.map(value => textLine(value, width, true)),
      ]});
      return withinBudget(pane) ? pane : fallback();
    }
    for(;;) {
      if(width<TASK_MIN_COLUMNS||height<TASK_MIN_ROWS)return fallback();
      const reportRows=height-2;
      const lines = projectTaskRows(state, width, reportRows);
      try {
        const {elements,frame}=frameElements();
        elements.Box({width,flexDirection:'column',children:lines.map(row=>elements.Text({
          ...(row.selected ? styles.selected : row.alert ? styles.error : row.heading ? styles.accent : row.muted ? styles.muted : styles.paneText),
          bold:row.selected || row.heading,wrap:'truncate',children:[row.text],
        }))});
        const reduced=width<widthLimit||height<heightLimit;
        const controls = taskControlState(state);
        const toolbar=taskControls(ui,state.language,width,controls,state.controlsPage,
          name=>{if(active()&&!state.input&&!state.clientFault)return handleTaskKey($,options,state,{key:name});});
        const props={epoch:state.epoch,ack:state.ack,generation:++state.frameGeneration,
          columns:width,rows:reportRows,displayColumns:width,displayRows:reportRows,language:state.language,busy:false,frame};
        if(!withinBudget(props)||!withinBudget(frameTree(frame)))throw new CapacityError();
        const pane=Box({width,height,flexDirection:'column',children:[
          title(reduced, needsFocus),
          Client({key:'task-client-'+state.epoch,module:'../ui/client/surface.ts',width,height:reportRows,props}),
          toolbar.element,
        ]});
        if (withinBudget(pane)) {
          state.controlsPage = toolbar.index;
          state.readingSize = { width, height };
          state.projection = { width, rows: reportRows, identity: taskIdentitySummary(state, width), hasAgents: controls.hasAgents, lines };
          followTask($, options, state);
          return pane;
        }
      } catch(error) { if(!(error instanceof CapacityError))throw error; }
      if(height>TASK_MIN_ROWS)height=Math.max(TASK_MIN_ROWS,Math.floor(height*.75));
      else if(width>TASK_MIN_COLUMNS)width=Math.max(TASK_MIN_COLUMNS,Math.floor(width*.75));
      else return fallback();
    }
  });
}
