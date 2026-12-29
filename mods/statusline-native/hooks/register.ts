import { openChanges, openSaveConflict, performChanges } from '../lib/editor/change-review.ts';
import { performReuse } from '../lib/editor/reuse-manager.ts';
import { performPackage, closePackage } from '../lib/editor/package-manager.ts';
import { packageObservationTarget } from '../lib/editor/package-observation.ts';
import { diagnosisRequest, receiveDiagnosis, receiveDiagnosisFailure } from '../lib/editor/diagnosis-view.ts';
import { previewWidth } from '../lib/editor/preview-settings.ts';
import { defaultShortcuts } from '../lib/editor/shortcut-settings.ts';
import { performSourceAction, closeSources, closeSourceDraft, type SourceBackend } from '../lib/editor/source-manager.ts';
import { sourceExpiryTarget, sourceObservationTarget } from '../lib/editor/source-observation.ts';
import { IDLE_REFRESH_MS, MAX_REFRESH_BACKOFF_MS } from '../lib/editor/refresh-policy.ts';
import { failPreset, receivePreset, type QuickSetup } from '../lib/editor/quick-setup.ts';
import { chooseProfileSaveTarget, performProfileAction } from '../lib/editor/profile-manager.ts';
import type { Register, EngineInterface, PluginOptions, Timer } from 'claude-code';
import { BackendError, processFailure } from '../lib/backend.ts';
import { Editor, copyDraft, sameDraft, isSaveConflict, sharedHostSaved } from '../lib/editor/draft.ts';
import { createReview } from '../lib/editor/import-review.ts';
import { canEdit, matchesPreference, validPreferenceValue, preferences, preferenceChanged, specFor } from '../lib/preferences.ts';
import type { Operation, PackageControl } from '../lib/generated-contracts.ts';
import {
  MIN_COLUMNS, MIN_ROWS, RECOVERY_CONTROL_GAP, recoveryControls, contentColumns, clip,
  editorBodySizeLines,
} from '../ui/layout.ts';
import { recoveryButton, styles } from '../ui/theme.ts';
import { clientProjection } from '../lib/session.ts';
import type { SampleRequest, View } from '../lib/session.ts';
import { withinBudget } from '../ui/frame.ts';
import { isArrow, parseBatch } from '../lib/client/messages.ts';
import { handleKey } from '../lib/client/keys.ts';
import { DEFAULT_PREVIEW_BACKGROUND, PREVIEW_BACKGROUND_KEY, previewBackground } from '../lib/preview-preferences.ts';
import type { PreviewBackground } from '../lib/preview-preferences.ts';
import { text as localizedText, t, renderMessage, type Language } from '../lib/i18n/index.ts';
import { setMessage, failureMessage, setResult, viewMessage } from '../lib/i18n/messages.ts';
import { pendingCloseParts } from '../lib/client/draft-context.ts';
import { drawClosePrompt } from '../ui/close.ts';
import { requestBackend, noArgumentCommandText } from './host.ts';
import { handleTaskClientFault, registerTaskDetails, startTaskDetails, taskPaneState } from './task-details.ts';

const PANE = 'statusline-native';
const COMMAND = 'statusline-configure-native';
const QUICK_READ_LIMIT = 2;

async function callBackend<O extends Operation>(
  $: EngineInterface, options: PluginOptions, operation: O, payload?: unknown, control?: PackageControl,
  reportEvidence = false,
) {
  let evidence: { id: string; host_version: string } | undefined;
  const id = options.installationEvidenceId;
  if (reportEvidence && typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id)) {
    try {
      const version = (await $.session.version()).version;
      if (/^\d{1,6}\.\d{1,6}\.\d{1,6}$/u.test(version)) evidence = { id, host_version: version };
    }
    catch { /* Missing evidence must not interrupt the editor. */ }
  }
  if ((operation === 'read' || operation === 'apply') && !Object.hasOwn((payload ?? {}) as object, 'active_project')) {
    let project: string | null = null;
    try { project = await $.session.cwd() || null; } catch { /* The summary can report unavailable project context. */ }
    payload = { ...payload as object, active_project: project };
  }
  return requestBackend({
    executableOverride: () => $.env.get('CLAUDE_STATUSLINE_NATIVE_EXECUTABLE'),
    configDirectory: () => $.env.get('CLAUDE_CONFIG_DIR'),
    run: (argv, init) => $.process.run(argv, init),
  }, options, operation, payload, control, evidence);
}

function emptyView(language: Language = 'en'): View {
  return {
    language,
    previewBackground: DEFAULT_PREVIEW_BACKGROUND,
    editor: null,
    input: null,
    preview: null,
    previewKey: null,
    preferences: [],
    preferencesError: '',
    error: '',
    previewError: '',
    previewBusy: false,
    message: '',
    busy: '',
    uncertain: false,
  };
}

function failureText(failure: unknown): string {
  const error = processFailure(failure);
  return `${error.code}: ${error.message}`.replace(
    /[\x00-\x08\x0b-\x1f\x7f]/g,
    '',
  );
}

interface ClosePrompt { focus: Promise<void> | null; keyboardReady: boolean }

interface ProgressIdentity { owner: object; key: string }
interface ProgressWatch extends ProgressIdentity {
  paused: boolean;
  hidden: boolean;
  immediate: boolean;
  manual: boolean;
  retry: number;
  timer: Timer | null;
}
interface ExpiryWatch extends ProgressIdentity { timer: Timer | null; hidden: boolean }
interface SampleRead {
  epoch: number;
  key: string;
  editor: Editor;
  quick: Editor['quick'];
  explanation: Editor['explanation'];
  payload: Omit<SampleRequest, 'key' | 'layoutKey'>;
}

interface Session {
  uiLanguage: Language;
  previewBackground: PreviewBackground;
  ownsCommand: boolean;
  view: View;
  ack: number;
  generation: number;
  columns: number;
  rows: number;
  pane: { columns: number; rows: number };
  fullPane: boolean;
  projectionCeiling: { columns: number; rows: number; layoutKey: string } | null;
  displayColumns: number;
  displayRows: number;
  saveOutcome: 'none' | 'pending' | 'saved' | 'unknown' | 'refused';
  placed: boolean;
  clientFault: string;
  inputChain: Promise<void>;
  opening: Promise<{ text?: string }> | null;
  closing: { epoch: number; decided: Promise<void>; finish: () => void } | null;
  closePrompt: ClosePrompt | null;
  focusReturn: ClosePrompt | null;
  unreleased: Set<Editor>;
  epoch: number;
  previewRequested: SampleRead | null;
  previewReading: boolean;
  previewTimer: Timer | null;
  presetRead: { quick: QuickSetup; request: number; epoch: number; timer: Timer | null } | null;
  presetReads: number;
  diagnosisTimer:Timer|null;
  progressReady: boolean;
  progressWatch: ProgressWatch | null;
  progressRead: ProgressWatch | null;
  suspendedProgress: ProgressIdentity | null;
  expiryWatch: ExpiryWatch | null;
  writing: boolean;
}

function sameProgress(left: ProgressIdentity | null, right: ProgressIdentity): boolean {
  return left?.owner === right.owner && left.key === right.key;
}

function suspendProgress(state: Session): void {
  if (state.progressWatch) state.suspendedProgress = state.progressWatch;
  state.progressWatch?.timer?.cancel();
  state.expiryWatch?.timer?.cancel();
  state.progressWatch = null;
  state.expiryWatch = null;
}

function progressEditor(state: Session): Editor | null {
  const { view } = state;
  const editor = view.editor;
  if (!state.progressReady || !state.placed || state.closing || state.closePrompt || state.clientFault || state.writing ||
      view.busy || view.input || view.uncertain || view.preferenceReload || state.columns < MIN_COLUMNS || state.rows < MIN_ROWS ||
      editor?.shortcuts.panel || editor?.changeReview || editor?.reuse) return null;
  return editor;
}

function progressTarget(state: Session) {
  const editor = progressEditor(state);
  if (!editor) return null;
  if (editor.packages) return packageObservationTarget(editor.packages);
  return editor.packageLocked ? null : sourceObservationTarget(editor);
}

async function editorPaneShown($: EngineInterface): Promise<boolean | null> {
  try {
    const pane = (await $.ui.panes()).find(pane => pane.id === PANE);
    return pane ? pane.isPlaced && pane.isShown : null;
  }
  catch { return false; }
}

function followProgress($: EngineInterface, state: Session, options: PluginOptions, trigger: 'render' | 'manual' | 'update' = 'update'): boolean {
  const rendered = trigger === 'render', manual = trigger === 'manual';
  if (rendered) state.progressReady = true;
  if (!progressEditor(state)) { suspendProgress(state); return false; }
  const target = progressTarget(state);
  followSourceExpiry($, state, rendered);
  const previous = state.progressWatch;
  if (!target) {
    previous?.timer?.cancel();
    state.progressWatch = state.suspendedProgress = null;
    return false;
  }
  let watch: ProgressWatch;
  if (previous && sameProgress(previous, target) && previous.paused === target.paused) watch = previous;
  else {
    previous?.timer?.cancel();
    watch = {
      owner: target.owner, key: target.key, paused: target.paused, hidden: false,
      immediate: sameProgress(state.suspendedProgress, target) || Boolean(previous?.paused && sameProgress(previous, target)),
      manual: false, retry: 0, timer: null,
    };
    state.progressWatch = watch;
    state.suspendedProgress = null;
  }
  if ((rendered || manual) && watch.hidden) {
    watch.hidden = false;
    watch.immediate = true;
  }
  if (manual && state.progressRead !== watch) {
    watch.manual = true;
    watch.timer?.cancel();
    watch.timer = null;
  }
  if (watch.timer || watch.hidden || state.progressRead || (!watch.manual && (watch.paused || target.interval === null))) return true;

  const delay = watch.manual || watch.immediate ? 0 : watch.retry || target.interval!;
  const epoch = state.epoch;
  const active = () => {
    if (state.progressWatch !== watch || state.epoch !== epoch || watch.hidden) return false;
    const current = progressTarget(state);
    return !!current && sameProgress(watch, current) && current.paused === watch.paused;
  };
  const timer = $.clock.after(delay, async () => {
    if (watch.timer !== timer || state.progressRead) return;
    watch.timer = null;
    if (!active()) return;
    state.progressRead = watch;
    const explicit = watch.manual;
    watch.manual = watch.immediate = false;
    const stillShown = async () => {
      if (active() && !await editorPaneShown($)) watch.hidden = true;
      return active();
    };
    try {
      if (!await stillShown()) return;
      const apply = await target.read({
        request: async <O extends Operation>(operation: O, payload: unknown, control?: PackageControl) => {
          const result = await callBackend($, options, operation, payload, control);
          await stillShown();
          return result;
        },
      }, explicit, active);
      if (!active()) return;
      watch.retry = 0;
      if (apply()) $.ui.invalidate('ui.render');
    } catch (error) {
      if (!await stillShown()) return;
      watch.retry = Math.min(MAX_REFRESH_BACKOFF_MS, 2 * (watch.retry || target.interval || IDLE_REFRESH_MS));
      if (target.failed(error)) $.ui.invalidate('ui.render');
    } finally {
      state.progressRead = null;
      followProgress($, state, options);
    }
  });
  watch.timer = timer;
  return true;
}

function expiryTarget(state: Session) {
  const editor = progressEditor(state);
  return editor && !editor.packageLocked && !editor.packages ? sourceExpiryTarget(editor) : null;
}

function followSourceExpiry($: EngineInterface, state: Session, rendered: boolean): void {
  const target = expiryTarget(state);
  const previous = state.expiryWatch;
  if (target && sameProgress(previous, target) && !(rendered && previous?.hidden)) return;
  previous?.timer?.cancel();
  state.expiryWatch = null;
  if (!target) return;
  const watch: ExpiryWatch = { owner: target.owner, key: target.key, timer: null, hidden: false };
  state.expiryWatch = watch;
  const epoch = state.epoch;
  const active = () => {
    if (state.expiryWatch !== watch || state.epoch !== epoch) return false;
    const current = expiryTarget(state);
    return !!current && sameProgress(watch, current);
  };
  const schedule = (now: number) => {
    if (!active()) return;
    const delay = Math.min(2_147_483_647, Math.max(0, target.deadline - now));
    watch.timer = $.clock.after(delay, async () => {
      watch.timer = null;
      if (!active()) return;
      try {
        if (!await editorPaneShown($)) { watch.hidden = true; return; }
        const now = await $.clock.now();
        if (!active()) return;
        if (now < target.deadline) schedule(now);
        else {
          state.expiryWatch = null;
          if (target.expire(now)) $.ui.invalidate('ui.render');
        }
      } catch { watch.hidden = true; }
    });
  };
  void $.clock.now().then(schedule, () => { watch.hidden = true; });
}

function beginClose(state: Session): NonNullable<Session['closing']> {
  if (state.closing) return state.closing;
  suspendProgress(state);
  let finish!: () => void;
  const decided = new Promise<void>(resolve => { finish = resolve; });
  return state.closing = { epoch: state.epoch, decided, finish };
}

function finishClose(state: Session, decision: NonNullable<Session['closing']>): void {
  if (state.closing !== decision) return;
  state.closing = null;
  decision.finish();
}

function suspendPreview(state: Session): void {
  state.previewTimer?.cancel();
  state.previewTimer = null;
  state.previewRequested = null;
  state.view.previewBusy = false;
}

function clearPreview(state: Session): void {
  suspendPreview(state);
  state.view.previewKey = null;
  state.view.preview = null;
  state.view.previewError = '';
  const explanation = state.view.editor?.explanation;
  if (explanation) {
    explanation.result = null;
    explanation.error = '';
  }
}

function stopPresetRead(state: Session): void {
  state.presetRead?.timer?.cancel();
  state.presetRead = null;
}

function discard(state: Session): void {
  clearPreview(state);
  stopPresetRead(state);
  state.diagnosisTimer?.cancel();state.diagnosisTimer=null;
  suspendProgress(state);
  state.progressReady = false;
  state.suspendedProgress = null;
  state.epoch += 1;
  state.view = emptyView(state.uiLanguage);
  state.writing = false;
  state.ack = 0;
  state.inputChain = Promise.resolve();
  state.placed = false;
  state.fullPane = false;
  state.closePrompt = null;
  state.focusReturn = null;
  state.projectionCeiling = null;
  state.clientFault = '';
  state.saveOutcome = 'none';
  if (state.closing) finishClose(state, state.closing);
}

async function releaseSources($: EngineInterface, editor: Editor | null, options: PluginOptions): Promise<void> {
  if (!editor || editor.packageLocked || (!editor.sources && !editor.sourceDraftRegistered)) return;
  const backend: SourceBackend = { request: (operation, payload) => callBackend($, options, operation, payload) };
  await closeSources(editor, backend);
  await closeSourceDraft(editor, backend);
}

async function confirmPaneClosed($: EngineInterface, state: Session, options: PluginOptions, decision: NonNullable<Session['closing']>) {
  if (state.epoch !== decision.epoch) return;
  const panes = await $.ui.panes();
  if (state.epoch !== decision.epoch || panes.some(pane => pane.id === PANE)) return;
  const editor = state.view.editor;
  // The pane has gone. A new command can load immediately, independent of this owner's release.
  state.opening = null;
  discard(state);
  if (editor) state.unreleased.add(editor);
  await releaseRetiredSources($, state, options);
}

async function releaseRetiredSources($: EngineInterface, state: Session, options: PluginOptions): Promise<void> {
  // Take pending owners before the first await. Concurrent closes release only their own work.
  const retired = [...state.unreleased];
  state.unreleased.clear();
  for (const owner of retired) {
    try { await releaseSources($, owner, options); }
    catch (failure) {
      state.unreleased.add(owner);
      $.ui.log(failureText(failure));
    }
  }
}

function props(state: Session) {
  try {
    const generation = ++state.generation;
    let projected = clientProjection(state.view, state.epoch, state.ack, generation, state.columns, state.rows,
      state.pane.columns, state.projectionCeiling ?? undefined);
    if (state.projectionCeiling && projected.sample?.layoutKey !== state.projectionCeiling.layoutKey)
      projected = clientProjection(state.view, state.epoch, state.ack, generation, state.columns, state.rows, state.pane.columns);
    state.displayColumns = projected.props.displayColumns;
    state.displayRows = projected.props.displayRows;
    // A reply can itself enlarge this frame. Retain the fit for the same
    // visible sample and viewport so a loading frame cannot undo it.
    state.projectionCeiling = projected.sample && (state.displayColumns !== state.columns || state.displayRows !== state.rows)
      ? { columns: state.displayColumns, rows: state.displayRows, layoutKey: projected.sample.layoutKey } : null;
    return projected;
  } catch (error) {
    state.clientFault = failureText(error).slice(0, 200);
    suspendProgress(state);
    suspendPreview(state);
    return null;
  }
}

function clientReply($: EngineInterface, state: Session, options: PluginOptions) {
  const projected = props(state);
  if (projected && !state.clientFault) {
    followPreview($, state, options, projected.sample);
    return { props: projected.props };
  }
  suspendPreview(state);
  $.ui.invalidate('ui.render');
  return {};
}

async function load(
  $: EngineInterface,
  state: Session,
  options: PluginOptions,
) {
  const previous = state.epoch;
  suspendProgress(state);
  state.progressReady = false;
  if (state.view.editor?.packages) await closePackage(state.view.editor.packages,{request:(operation,payload)=>callBackend($,options,operation,payload),control:(control,operation,payload)=>callBackend($,options,operation,payload,control)});
  if (state.epoch !== previous) return;
  await releaseSources($, state.view.editor, options);
  if (state.epoch !== previous) return;
  discard(state);
  const opening = state.epoch;
  setMessage(state.view, "busy", localizedText("native.hooks.register.loading_configuration"));
  $.ui.invalidate('ui.render');
  try {
    const description = await callBackend($, options, 'describe');
    const path = await $.session.cwd();
    const current = await callBackend($, options, 'read', { target: { kind: 'project', path }, active_project: path }, undefined, true);
    if (state.epoch !== opening) return;
    if (description.backend_version !== current.backend_version) {
      throw new BackendError(
        'backend_version_mismatch',
        localizedText("native.hooks.register.the_backend_changed_while_opening_reopen_the_editor"),
      );
    }
    const editor = new Editor(description, current);
    state.view.editor = editor;
    try {
      const preference = await callBackend($, options, 'read_ui_preferences');
      if (state.epoch !== opening) return;
      state.uiLanguage = preference.ui_language;
      state.view.language = preference.ui_language;
      if (preference.warning) setMessage(state.view, 'message', preference.warning);
    } catch (failure) {
      if (state.epoch === opening) {
        state.view.language = state.uiLanguage;
        setMessage(state.view, 'message', localizedText('native.language_read_failed', { detail: failureMessage(failure) }));
      }
    }
    try {
      const shortcuts = await callBackend($, options, 'read_editor_shortcuts');
      if (state.epoch !== opening) return;
      editor.shortcuts.snapshot = shortcuts;
    } catch (failure) {
      if (state.epoch !== opening) return;
      editor.shortcuts.snapshot = defaultShortcuts(localizedText('shortcuts.read-failed', { detail: failureMessage(failure) }));
    }
    if (!state.view.message && editor.shortcuts.snapshot.warning) setMessage(state.view, 'message', editor.shortcuts.snapshot.warning);
    try {
      const background = previewBackground(await $.store.get(PREVIEW_BACKGROUND_KEY));
      if (state.epoch === opening) {
        state.previewBackground = background;
        state.view.previewBackground = background;
      }
    } catch {
      if (state.epoch === opening) {
        state.view.previewBackground = state.previewBackground;
        setMessage(state.view, "message", localizedText("native.hooks.register.preview_background_preference_unavailable_using_the_last_choice"));
      }
    }
    if (!current.installed)
      setMessage(state.view, "message", localizedText("native.hooks.register.the_renderer_is_not_installed_run_claude_statusline"));
    try {
      const rows = await $.config.list();
      if (state.epoch === opening) state.view.preferences = preferences(rows);
    } catch (failure) {
      if (state.epoch === opening)
        setMessage(state.view, "preferencesError", localizedText("native.hooks.register.host_preferences_unavailable", {value0: failureMessage(failure)}));
    }
  } catch (failure) {
    if (state.epoch === opening) setMessage(state.view, "error", failureMessage(failure));
  } finally {
    if (state.epoch === opening) {
      state.view.busy = '';
      $.ui.invalidate('ui.render');
    }
  }
}

async function reconcile(
  $: EngineInterface,
  state: Session,
  options: PluginOptions,
) {
  const editor = state.view.editor;
  const submitted = editor?.pendingSave;
  if (!editor || !submitted || state.writing) return;
  const saving = state.epoch;
  state.writing = true;
  setMessage(state.view, "busy", localizedText("native.hooks.register.checking_saved_configuration"));
  $.ui.invalidate('ui.render');
  try {
    const current = await callBackend($, options, 'read', submitted.target ? { target: submitted.target } : {});
    if (state.epoch !== saving) return;
    const outcome = editor.reconcileSave(current);
    if (outcome === 'saved') {
      state.saveOutcome = 'saved';
      setMessage(state.view, "message", localizedText("native.hooks.register.the_submitted_tool_configuration_is_saved"));
      state.view.error = '';
    } else if (outcome === 'not_committed') {
      state.saveOutcome = 'refused';
      setMessage(state.view, "message", localizedText("native.hooks.register.no_tool_changes_were_committed_review_the_draft"));
      state.view.error = '';
    } else {
      state.saveOutcome = 'refused';
      if (outcome === 'target_changed' && editor.profileDecision) {
        state.view.error = '';
        setMessage(state.view, 'message', editor.saveReadbackMessage(outcome));
      } else setMessage(state.view, 'error', editor.saveReadbackMessage(outcome));
    }
    state.view.uncertain = false;
  } catch (failure) {
    if (state.epoch === saving) {
      const error = processFailure(failure);
      if (editor.missingProfileReadback(error.code)) {
        state.view.uncertain = false;
        state.saveOutcome = 'none';
        await chooseProfileSaveTarget(editor, { request: (operation, payload) => callBackend($, options, operation, payload) });
        return;
      }
      setMessage(state.view, 'error', localizedText('editor.still_unknown', { detail: error.localization ?? error.message }));
    }
  } finally {
    if (state.epoch === saving) {
      state.writing = false;
      state.view.busy = '';
      $.ui.invalidate('ui.render');
    }
  }
}

async function save(
  $: EngineInterface,
  state: Session,
  options: PluginOptions,
  finish = false,
) {
  const editor = state.view.editor;
  if (!editor || state.writing || state.view.uncertain) return;
  if (editor.profileDecision) {
    state.writing = true;
    try {
      await chooseProfileSaveTarget(editor, { request: (operation, payload) => callBackend($, options, operation, payload) });
    } finally {
      state.writing = false;
      $.ui.invalidate('ui.render');
    }
    return;
  }
  if (!editor.acceptNumeric()) {
    setMessage(state.view, "error", localizedText("native.hooks.register.correct_the_numeric_fields_before_saving"));
    editor.page = 'settings';
    editor.setting = Object.keys(editor.fieldErrors)[0] || 'padding';
    $.ui.invalidate('ui.render');
    return;
  }
  const saving = state.epoch;
  const before = editor.baseline;
  const submitted = editor.beginSave();
  state.saveOutcome = 'pending';
  state.writing = true;
  setMessage(state.view, "busy", localizedText("native.hooks.register.saving_tool_configuration"));
  state.view.error = '';
  let saved = false;
  $.ui.invalidate('ui.render');
  try {
    const result = await callBackend($, options, 'apply', {
      draft: submitted.draft,
      expected_revision: submitted.revision,
      ...(submitted.target ? { target: submitted.target } : {}),
    });
    if (state.epoch !== saving) return;
    editor.committed(result);
    saved = true;
    state.saveOutcome = 'saved';
    const name = (result.configuration ?? before.configuration)?.profile_name ?? localizedText('profiles.user');
    setMessage(state.view, 'message', result.changed
      ? sharedHostSaved(before.draft, result) ?? localizedText('native.save.display_saved_to', { name })
      : localizedText('native.save.display_already_current', { name }));
  } catch (failure) {
    if (state.epoch !== saving) return;
    const error = processFailure(failure);
    editor.saveFailed(error.code);
    if (editor.profileDecision)
      await chooseProfileSaveTarget(editor, { request: (operation, payload) => callBackend($, options, operation, payload) });
    state.view.uncertain = editor.saveState === 'unknown';
    setMessage(state.view, 'error', state.view.uncertain
      ? localizedText('editor.still_unknown', { detail: error.localization ?? error.message })
      : failureMessage(error));
    state.saveOutcome = state.view.uncertain ? 'unknown' : 'refused';
    if (isSaveConflict(error.code)) {
      openSaveConflict(editor);
      await performChanges(editor,{request:(operation,payload)=>callBackend($,options,operation,payload)});
    }
  } finally {
    if (state.epoch === saving) {
      state.writing = false;
      state.view.busy = '';
      $.ui.invalidate('ui.render');
    }
  }
  if (finish && saved && state.epoch === saving) {
    if (state.view.preferences.some(preferenceChanged)) {
      if (editor.picker?.instances) editor.closePicker();
      editor.closePicker();
      editor.page = 'settings';
      editor.advanced = true;
      editor.setting =
        'host-' + state.view.preferences.find(preferenceChanged)!.row.key;
      setMessage(state.view, 'message', localizedText('shortcuts.host-preferences-pending', {
        apply: editor.shortcuts.hint('host-settings', 'apply-host-preferences'),
        close: editor.shortcuts.hint('host-settings', 'close'),
      }));
      $.ui.invalidate('ui.render');
    } else await close($, state, options);
  }
}

async function transferDraft($: EngineInterface, state: Session, options: PluginOptions) {
  const e = state.view.editor;
  const action = e?.pendingTransfer;
  if (!e || !action || state.writing || state.view.uncertain) return;
  const epoch = state.epoch, input = state.view.input;
  const active = () => state.epoch === epoch && state.view.editor === e && state.view.input === input;
  e.pendingTransfer = null;
  state.writing = true;
  setMessage(state.view, "busy", (action === 'export' ? localizedText("native.hooks.register.exporting_current_draft_may_be_unsaved") : localizedText("native.hooks.register.loading_draft")));
  $.ui.invalidate('ui.render');
  try {
    const original = copyDraft(e.draft);
    const candidate = new Editor(e.description, {...e.baseline, draft:original});
    candidate.buffers = {...e.buffers};
    if (!candidate.acceptNumeric()) {
      setMessage(state.view, 'message', localizedText('native.hooks.register.correct_numeric_fields_first'));
      return;
    }
    const draft = copyDraft(candidate.draft), path = e.transferPaths[action];
    if (action === 'import') {
      const result = await callBackend($, options, 'review_import', { draft, path });
      if (!active()) return;
      if (!sameDraft(e.draft, original)) { setMessage(state.view, 'message', localizedText('review.stale')); return; }
      e.review = createReview(result, candidate.draft, path);
      clearPreview(state);
      state.view.message = '';
    } else {
      const result = await callBackend($, options, 'export', { draft, path, overwrite: false });
      if (!active()) return;
      setMessage(state.view, 'message', localizedText('native.hooks.register.exported_current_draft_may_be_unsaved', {path: result.path}));
    }
    state.view.input = null;
  } catch (failure) {
    if (active()) setMessage(state.view, 'message', failureMessage(failure));
  } finally {
    if (state.epoch === epoch) {
      state.writing = false;
      state.view.busy = '';
    }
  }
}

/** Load the highlighted candidate without holding the Client input queue. */
function followPreset($: EngineInterface, state: Session, options: PluginOptions, editor: Editor | null): void {
  const quick = editor?.quick;
  if (!editor || !quick || quick.load !== 'pending' || !mayReadSample(state) ||
      state.columns < MIN_COLUMNS || state.rows < MIN_ROWS) {
    stopPresetRead(state);
    return;
  }
  const { request, preset } = quick;
  const pending = state.presetRead;
  if (pending?.quick === quick && pending.request === request && pending.epoch === state.epoch) return;
  stopPresetRead(state);
  if (state.presetReads >= QUICK_READ_LIMIT) return;
  const read: NonNullable<Session['presetRead']> = { quick, request, epoch: state.epoch, timer: null };
  state.presetRead = read;
  const { baseline, mutationGeneration } = editor;
  const active = () => state.presetRead === read && state.epoch === read.epoch &&
    state.view.editor === editor && editor.quick === quick && quick.request === request &&
    editor.baseline === baseline && editor.mutationGeneration === mutationGeneration &&
    mayReadSample(state);
  read.timer = $.clock.after(0, async () => {
    read.timer = null;
    if (!active()) return;
    state.presetReads++;
    let applied = false;
    try {
      if (!await canShowSample($, active) || !active()) return;
      const result = await callBackend($, options, 'preset', { draft: copyDraft(quick.base), preset });
      if (await canShowSample($, active) && active()) {
        receivePreset(quick, result.draft, request);
        if (!quick.compare) clearPreview(state);
        applied = true;
      }
    } catch (failure) {
      if (await canShowSample($, active) && active()) {
        failPreset(quick, request);
        setMessage(state.view, 'message', failureMessage(failure));
        applied = true;
      }
    } finally {
      state.presetReads--;
      if (state.presetRead === read) state.presetRead = null;
      // A newer highlight may be waiting for this process slot.
      if (applied || !state.presetRead && state.view.editor?.quick?.load === 'pending' &&
          await canShowSample($, () => mayReadSample(state))) $.ui.invalidate('ui.render');
    }
  });
}

function mayReadSample(state: Session): boolean {
  return state.placed && !state.writing && !state.view.uncertain && !state.clientFault &&
    !state.closing && !state.closePrompt && !state.view.editor?.packageLocked;
}

async function canShowSample($: EngineInterface, active: () => boolean): Promise<boolean> {
  return active() && await editorPaneShown($) === true && active();
}

function followPreview($: EngineInterface, state: Session, options: PluginOptions, sample: SampleRequest | null): void {
  const editor = state.view.editor;
  if (!editor || !sample || !mayReadSample(state) || sample.key === state.view.previewKey) {
    suspendPreview(state);
    return;
  }
  const { key, draft, width, scenario } = sample;
  const current = state.previewRequested;
  if (current?.key !== key || current.epoch !== state.epoch || current.editor !== editor ||
      current.quick !== editor.quick || current.explanation !== editor.explanation) {
    state.previewRequested = {
      epoch: state.epoch, editor, key, quick: editor.quick, explanation: editor.explanation,
      payload: { draft: copyDraft(draft), width, scenario },
    };
    state.view.previewBusy = true;
  }
  startPreviewRead($, state, options);
}

function startPreviewRead($: EngineInterface, state: Session, options: PluginOptions): void {
  if (state.previewReading || state.previewTimer || !state.previewRequested || !mayReadSample(state)) return;
  state.previewTimer = $.clock.after(0, async () => {
    state.previewTimer = null;
    const read = state.previewRequested;
    if (!read || !mayReadSample(state)) return;
    const { editor, quick, explanation, payload } = read;
    const active = () => state.previewRequested === read && state.epoch === read.epoch &&
      state.view.editor === editor && editor.quick === quick && editor.explanation === explanation && mayReadSample(state);
    if (!active()) return;
    state.previewReading = true;
    let applied = false;
    try {
      if (!await canShowSample($, active) || !active()) return;
      const explained = explanation ? await callBackend($, options, 'explain', { ...payload, scope: explanation.scope }) : null;
      if (explained && (explained.scope !== explanation?.scope || explained.width !== payload.width))
        throw new Error('Explanation response does not match the request');
      const preview = explained?.preview ?? await callBackend($, options, 'preview', payload);
      if (preview.scenario && preview.scenario !== payload.scenario)
        throw new Error('Preview response does not match the request');
      if (await canShowSample($, active) && active()) {
        if (explanation && explained) { explanation.result = explained; explanation.error = ''; }
        state.view.preview = preview;
        state.view.previewError = '';
        applied = true;
      }
    } catch (failure) {
      if (await canShowSample($, active) && active()) {
        if (explanation) {
          explanation.result = null;
          explanation.error = renderMessage(failureMessage(failure), state.view.language ?? 'en');
          explanation.scroll = 0;
        }
        state.view.preview = null;
        setMessage(state.view, 'previewError', failureMessage(failure));
        applied = true;
      }
    } finally {
      state.previewReading = false;
      if (state.previewRequested === read) {
        state.previewRequested = null;
        state.view.previewBusy = false;
        if (applied) {
          state.view.previewKey = read.key;
          $.ui.invalidate('ui.render');
        }
      }
      startPreviewRead($, state, options);
    }
  });
}

async function applyPreferences(
  $: EngineInterface,
  state: Session,
) {
  if (state.writing || state.view.uncertain) return;
  const changed = state.view.preferences.filter(preferenceChanged);
  if (!changed.length) {
    setMessage(state.view, 'message', localizedText('native.host_no_pending'));
    $.ui.invalidate('ui.render');
    return;
  }
  const applying = state.epoch;
  state.writing = true;
  setMessage(state.view, "busy", localizedText("native.hooks.register.applying_host_preferences"));
  state.view.message = '';
  state.view.preferencesError = '';
  $.ui.invalidate('ui.render');
  try {
    for (const preference of changed) {
      const rows = await $.config.list();
      if (state.epoch !== applying) return;
      const row = rows.find(row => row.key === preference.row.key);
      const latest = row ? { ...row } : null;
      preference.latest = latest ?? null;
      if (!latest) {
        setResult(preference, localizedText("native.hooks.register.unavailable_not_applied"));
        continue;
      }
      if (!matchesPreference(preference, latest)) {
        setResult(preference, localizedText("native.hooks.register.changed_elsewhere_discard_and_reload_before_applying"));
        continue;
      }
      preference.row = latest;
      if (!canEdit(preference)) {
        setResult(preference, (latest.isLocked ? localizedText("native.hooks.register.locked_by_host_policy_not_applied") : localizedText("native.hooks.register.unsupported_control_not_applied")));
        continue;
      }
      if (!validPreferenceValue(preference)) {
        setResult(preference, localizedText("native.hooks.register.value_no_longer_fits_this_row_discard_and"));
        continue;
      }
      try {
        const result = await $.config.set({
          key: latest.key,
          value: preference.value,
        });
        if (state.epoch !== applying) return;
        if (result.deny !== undefined) {
          setResult(preference, localizedText("native.hooks.register.refused", {deny: result.deny}));
        } else {
          preference.baseline = result.value;
          preference.value = result.value;
          preference.row = { ...latest, value: result.value };
          delete preference.latest;
          setResult(preference, localizedText("native.hooks.register.applied"));
        }
      } catch (failure) {
        if (state.epoch !== applying) return;
        setResult(preference, localizedText("native.hooks.register.could_not_confirm_application_discard_and_reload_to", {value0: failureMessage(failure)}));
      }
    }
  } catch (failure) {
    if (state.epoch === applying)
      setMessage(state.view, "preferencesError", failureMessage(failure));
  } finally {
    if (state.epoch === applying) {
      const pending = changed.find(preference => preferenceChanged(preference) && preference.result);
      if (pending && state.view.editor) state.view.editor.setting = 'host-' + pending.row.key;
      state.writing = false;
      state.view.busy = '';
      $.ui.invalidate('ui.render');
    }
  }
}

async function reloadPreference($: EngineInterface, state: Session) {
  const view = state.view, editor = view.editor, id = view.preferenceReload?.id;
  if (!editor || !id || state.writing || view.uncertain) return;
  delete view.preferenceReload;
  const epoch = state.epoch;
  state.writing = true;
  view.preferencesError = '';
  setMessage(view, 'busy', localizedText('native.preference_reload.reading'));
  $.ui.invalidate('ui.render');
  try {
    const rows = await $.config.list();
    if (state.epoch !== epoch || view.editor !== editor) return;
    const fresh = preferences(rows).find(preference => specFor(preference)?.id === id);
    const index = view.preferences.findIndex(preference => specFor(preference)?.id === id);
    const original = view.preferences[index];
    if (fresh) {
      if (index < 0) view.preferences.push(fresh);
      else view.preferences[index] = fresh;
      const alreadyCurrent = original && preferenceChanged(original) && matchesPreference({...original, baseline: original.value}, fresh.row);
      setResult(fresh, localizedText(alreadyCurrent ? 'native.preference_reload.already_current' : 'native.preference_reload.done'));
    } else if (index >= 0) view.preferences.splice(index, 1);
    editor.setting = 'host-' + (fresh?.row.key ?? id);
  } catch (error) {
    if (state.epoch === epoch) setMessage(view, 'preferencesError', localizedText('native.preference_reload.failed', { detail: failureMessage(error) }));
  } finally {
    if (state.epoch === epoch) {
      state.writing = false;
      view.busy = '';
      $.ui.invalidate('ui.render');
    }
  }
}

async function performToolChanges($: EngineInterface, state: Session, options: PluginOptions, editor: Editor) {
  const epoch = state.epoch;
  const reload = editor.changeReview?.effect === 'reload';
  const active = () => state.epoch === epoch && state.view.editor === editor;
  const result = await performChanges(editor, { request: (operation, payload) => callBackend($, options, operation, payload) });
  if (!active()) return;
  if (result === 'target-changed') state.view.error = '';
  if (!reload || editor.changeReview || editor.profileDecision) return;
  state.view.error = '';
  try {
    await releaseSources($, editor, options);
    if (active()) setMessage(state.view, 'message', localizedText('native.preference_reload.display_reloaded'));
  } catch (error) {
    if (active()) setMessage(state.view, 'error', failureMessage(error));
  }
}

function editorPane($: EngineInterface, state: Session) {
  return $.ui.open({
    id: PANE,
    title: t('native.hooks.register.statusline_configuration', state.view.language),
    focus: true,
    closeOnEscape: true,
    rows: 24,
    columns: 72,
  });
}

function allowClose($: EngineInterface, state: Session, confirmation?: ClosePrompt): boolean {
  if (confirmation && state.closePrompt !== confirmation) return false;
  if (state.writing || state.view.uncertain) {
    setMessage(state.view, "error", (state.writing ? localizedText("native.hooks.register.wait_for_the_apply_result_before_closing") : localizedText("native.hooks.register.check_the_saved_state_before_closing_the_save")));
    $.ui.invalidate('ui.render');
    return false;
  }
  if (confirmation || !pendingCloseParts(state.view).length) return true;
  if (!state.closePrompt) {
    const prompt: ClosePrompt = { focus: null, keyboardReady: false };
    state.focusReturn = null;
    suspendPreview(state);
    stopPresetRead(state);
    state.closePrompt = prompt;
    suspendProgress(state);
    // Removing the Client can hand keyboard focus back to Claude. Take it
    // after the new host buttons have replaced the previous frame.
    $.clock.after(0, async () => {
      if (state.closePrompt !== prompt || !state.placed) return;
      prompt.focus = (async () => {
        try {
          const placed = state.fullPane || (await editorPane($, state)).isPlaced;
          if (placed && state.closePrompt === prompt && !state.closing) {
            const focused = await $.ui.focus({ requestId: PANE, key: 'keep-editing' });
            if (!focused.deny && state.closePrompt === prompt) {
              prompt.keyboardReady = true;
              $.ui.invalidate('ui.render');
            }
          }
        } catch (failure) {
          $.ui.log(failureText(failure), { to: 'debug' });
        }
      })();
      await prompt.focus;
    });
  }
  $.ui.invalidate('ui.render');
  return false;
}

async function keepEditorOpen($: EngineInterface, state: Session, prompt: ClosePrompt): Promise<void> {
  if (state.closePrompt !== prompt || state.closing) return;
  const epoch = state.epoch;
  state.closePrompt = null;
  state.focusReturn = prompt;
  state.projectionCeiling = null;
  state.view.resumeFocus = true;
  $.ui.invalidate('ui.render');
  const active = () => state.epoch === epoch && state.focusReturn === prompt &&
    state.placed && !state.closePrompt && !state.closing && !state.clientFault;
  try {
    await prompt.focus;
    if (!active()) return;
    if (!state.fullPane) {
      // Docked and inline Clients can take keys by a person clicking them.
      // Restore the pane's focus once in response to Keep editing.
      await editorPane($, state);
      return;
    }
    const focused = await $.ui.focus({ requestId: PANE, key: 'statusline-client-' + epoch });
    if (!focused.deny && active()) {
      state.view.resumeFocus = false;
      $.ui.invalidate('ui.render');
    }
  } catch (failure) {
    if (active()) $.ui.log(failureText(failure), { to: 'debug' });
  } finally {
    if (state.focusReturn === prompt) state.focusReturn = null;
  }
}

async function close($: EngineInterface, state: Session, options: PluginOptions, confirmation?: ClosePrompt) {
  // The plugin's own close skips its hooks, so both entry points use the same guard.
  if (state.closing || !allowClose($, state, confirmation)) return;
  const decision = beginClose(state);
  try {
    if (confirmation?.focus) await confirmation.focus;
    if (state.epoch !== decision.epoch) return;
    state.closePrompt = null;
    if (state.view.editor?.packages) await closePackage(state.view.editor.packages,{request:(operation,payload)=>callBackend($,options,operation,payload),control:(control,operation,payload)=>callBackend($,options,operation,payload,control)});
    await $.ui.close({ id: PANE });
    await confirmPaneClosed($, state, options, decision);
  } catch (failure) {
    if (state.epoch === decision.epoch) {
      setMessage(state.view, "error", failureMessage(failure));
      $.ui.invalidate('ui.render');
    }
  } finally { finishClose(state, decision); }
}

async function openEditor(
  $: EngineInterface,
  state: Session,
  options: PluginOptions,
) {
  while (state.closing) await state.closing.decided;
  if (state.opening) return state.opening;
  const opening = placeEditor($, state, options);
  state.opening = opening;
  try { return await opening; }
  finally { if (state.opening === opening) state.opening = null; }
}

async function placeEditor($: EngineInterface, state: Session, options: PluginOptions) {
  const tr = (key: string, params: Record<string, unknown> = {}) => t(key, state.view.language ?? 'en', params);
  if (state.writing || state.view.uncertain)
    return {
      text: tr("native.hooks.register.finish_checking_the_pending_save_before_reopening_the"),
    };
  if (!state.placed) {
    const opening = state.epoch + 1;
    await load($, state, options);
    if (state.epoch !== opening) return {};
  }
  const epoch = state.epoch;
  const wasPlaced = state.placed;
  const opened = await editorPane($, state);
  if (state.epoch !== epoch) return {};
  state.placed = opened.isPlaced;
  if (!opened.isPlaced) {
    const detail = [...(opened.reason ?? '').replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim()].slice(0, 300).join('')
      || tr('native.hooks.register.open_this_editor_in_the_claude_code_terminal');
    return { text: tr('slash.native_open_failed', { detail }) };
  }
  if (!wasPlaced) $.ui.invalidate('ui.render');
  return {};
}

export const register: Register = (on, options) => {
  const taskDetails = taskPaneState();
  registerTaskDetails(on, options, taskDetails);
  const tr = (key: string, params: Record<string, unknown> = {}) => t(key, state.view.language ?? 'en', params);

  const state: Session = {
    uiLanguage: 'en',
    previewBackground: DEFAULT_PREVIEW_BACKGROUND,
    ownsCommand: false,
    view: emptyView(),
    epoch: 0,
    ack: 0,
    generation: 0,
    columns: 72,
    rows: 24,
    pane: { columns: 72, rows: 24 },
    fullPane: false,
    projectionCeiling: null,
    displayColumns: 72,
    displayRows: 24,
    saveOutcome: 'none',
    placed: false,
    clientFault: '',
    inputChain: Promise.resolve(),
    opening: null,
    closing: null,
    closePrompt: null,
    focusReturn: null,
    unreleased: new Set(),
    previewRequested: null,
    previewReading: false,
    previewTimer: null,
    presetRead: null,
    presetReads: 0,
    diagnosisTimer:null,
    progressReady: false,
    progressWatch: null,
    progressRead: null,
    suspendedProgress: null,
    expiryWatch: null,
    writing: false,
  };

  on('session.start', async ($, e, next) => {
    suspendProgress(state);
    state.progressReady = false;
    await startTaskDetails(taskDetails, {
      readPreferences: () => callBackend($, options, 'read_ui_preferences', {}, undefined, true),
      listCommands: () => $.command.list(),
      registerCommand: (command) => $.command.register(command),
      log: (message) => $.ui.log(message),
    });
    // Both command descriptions use the same saved language read at session start.
    state.uiLanguage = taskDetails.language;
    state.ownsCommand = false;
    if (state.view.editor?.packages) await closePackage(state.view.editor.packages,{request:(operation,payload)=>callBackend($,options,operation,payload),control:(control,operation,payload)=>callBackend($,options,operation,payload,control)});
    await releaseSources($, state.view.editor, options);
    state.opening = null;
    discard(state);
    await releaseRetiredSources($, state, options);
    const open = await $.ui.panes();
    if (open.some((p) => p.id === PANE)) {
      await $.ui.close({ id: PANE });
      $.ui.toast(tr('slash.native_reloaded'));
    }
    const commands = await $.command.list();
    const collision = commands.find((command) => command.name === COMMAND);
    if (collision && collision.plugin !== 'statusline-native') {
      $.ui.log(tr('slash.command_conflict', { command: '/' + COMMAND }));
    } else {
      await $.command.register({
        name: 'statusline-configure-native',
        description: tr("native.hooks.register.open_the_experimental_in_session_client_tui"),
      });
      state.ownsCommand = true;
    }
    return next(e);
  });

  on(
    'command.run',
    { command: 'statusline-configure-native' },
    async ($, e, next) => {
      if (!state.ownsCommand) return next(e);
      const help = noArgumentCommandText(e.args, 'slash.native_usage', state.uiLanguage);
      if (help !== undefined) return { text: help };
      return openEditor($, state, options);
    },
  );

  on('ui.close', { id: 'statusline-native' }, async ($, e, next) => {
    if (e.origin.kind !== 'unload' && !allowClose($, state))
      return { deny: state.writing || state.view.uncertain ? viewMessage(state.view, 'error') : tr('native.close.title') };
    const decision = beginClose(state);
    try {
      if (state.view.editor?.packages) await closePackage(state.view.editor.packages,{request:(operation,payload)=>callBackend($,options,operation,payload),control:(control,operation,payload)=>callBackend($,options,operation,payload,control)});
      const result = await next(e);
      if (!result.deny) await confirmPaneClosed($, state, options, decision);
      return result;
    } finally { finishClose(state, decision); }
  });

  // Namespace registration remains valid on hosts predating ui.fault.
  on('ui.*', { component: 'Pane' }, async ($, e, next) => {
    if (String(next.event) !== 'ui.fault') return next(e);
    handleTaskClientFault(taskDetails, e);
    if (state.ownsCommand) {
      const fault = e as unknown as { component?: string; requestId?: string; element?: string; module?: string; surface?: string; reason?: unknown };
      if (fault.component === 'Pane' && fault.requestId === PANE && fault.element === 'statusline-client-' + state.epoch && fault.module === 'ui/client/surface.ts' && fault.surface === 'terminal') {
        state.clientFault = failureText(fault.reason).slice(0, 200);
        suspendPreview(state);
        suspendProgress(state);
      }
    }
    return next(e);
  });

  on('ui.message', { component: 'Pane' }, async ($, e, next) => {
    if (
      e.requestId !== PANE ||
      e.element !== 'statusline-client-' + state.epoch ||
      e.module !== 'ui/client/surface.ts' ||
      e.surface !== 'terminal' ||
      !state.ownsCommand
    )
      return next(e);
    const fault = e.data as { epoch?: unknown; fault?: unknown } | null;
    if (
      fault &&
      typeof fault === 'object' &&
      Object.keys(fault).sort().join(',') === 'epoch,fault' &&
      fault.epoch === state.epoch &&
      typeof fault.fault === 'string' &&
      fault.fault.length > 0 &&
      fault.fault.length <= 200
    ) {
      state.clientFault = failureText(fault.fault);
      suspendPreview(state);
      suspendProgress(state);
      $.ui.invalidate('ui.render');
      return {};
    }
    const batch = parseBatch(e.data);
    if (!batch) {
      setMessage(state.view, "error", localizedText("native.hooks.register.invalid_client_input_retry_the_client_region"));
      return clientReply($, state, options);
    }
    const run = state.inputChain.then(async () => {
      if (batch.epoch !== state.epoch || !state.placed || state.closePrompt) return {};
      const currentEpoch = state.epoch;
      // Some hosts report the terminal viewport on a Client key event. Page
      // navigation must use the region the enclosing pane actually assigned.
      const columns = Math.min(batch.columns, state.pane.columns);
      const rows = Math.min(batch.rows, state.pane.rows);
      // The Client can paint a reply directly. Keep the enclosing render for
      // other operations, including modal changes, resizing and host effects.
      let navigation = batch.events.length > 0 && state.columns === columns && state.rows === rows &&
        !!state.view.editor?.inDraftView && !state.view.input && !state.view.preferenceReload &&
        !state.view.busy && !state.view.uncertain && !state.clientFault;
      if (state.columns !== columns || state.rows !== rows) {
        state.columns = columns;
        state.rows = rows;
        state.projectionCeiling = null;
        props(state);
      }
      for (const message of batch.events) {
        if (message.seq <= state.ack) continue;
        if (message.seq !== state.ack + 1) {
          navigation = false;
          setMessage(state.view, "error", localizedText("native.hooks.register.client_input_sequence_is_incomplete_retry_the_client"));
          break;
        }
        state.ack = message.seq;
        state.focusReturn = null;
        state.view.resumeFocus = false;
        state.view.message = '';
        const editor = state.view.editor;
        const quick = editor?.quick;
        const request = quick?.request, compared = quick?.compare, candidate = quick?.candidate;
        const scenario = editor?.previewScenario, width = editor?.previewWidth;
        const effect = handleKey(
          state.view,
          message.event,
          state.displayColumns,
          state.displayRows,
        );
        navigation &&= isArrow(message.event) && !effect && !!editor?.inDraftView;
        if (!effect) followProgress($, state, options);
        const nextQuick = editor?.quick;
        if (quick !== nextQuick || quick && (quick.request !== request || quick.compare !== compared ||
            quick.candidate !== candidate || editor?.previewScenario !== scenario || editor?.previewWidth !== width)) {
          if (quick !== nextQuick || request !== nextQuick?.request) stopPresetRead(state);
          clearPreview(state);
        }
        if (effect === 'save' || effect === 'finish') {
          await save($, state, options, effect === 'finish');
        } else if ((effect === 'read-shortcuts' || effect === 'save-shortcuts') && state.view.editor) {
          const editor = state.view.editor;
          state.writing = true;
          try {
            await editor.shortcuts.perform(effect, (operation, payload) => callBackend($, options, operation, payload),
              () => state.epoch === currentEpoch && state.view.editor === editor);
          } finally { if (state.epoch === currentEpoch) state.writing = false; }
        } else if ((effect === 'changes' || effect === 'reuse') && state.view.editor) {
          const editor = state.view.editor;
          state.writing = true;
          try {
            if (effect === 'changes') await performToolChanges($, state, options, editor);
            else await performReuse(editor, { request: (operation, payload) => callBackend($, options, operation, payload) });
          } finally { state.writing = false; clearPreview(state); }
        } else if (effect === 'close') await close($, state, options);
        else if (effect === 'reloadPreference') await reloadPreference($, state);
        else if (effect === 'reload') {
          const editor = state.view.editor;
          if (editor) {
            openChanges(editor);
            if (editor.modified) editor.changeReview!.confirm = true;
            else {
              editor.changeReview!.effect = 'reload';
              state.writing = true;
              try { await performToolChanges($, state, options, editor); }
              finally { state.writing = false; clearPreview(state); }
            }
          } else {
            await load($, state, options);
            if (state.epoch === currentEpoch + 1) state.placed = true;
          }
        } else if (effect === 'reconcile') await reconcile($, state, options);
        else if (effect === 'transfer') await transferDraft($, state, options);
        else if(effect==='diagnoseFile'&&state.view.editor) {
          const editor=state.view.editor,view=editor.diagnosis!,generation=view.generation;
          const payload=diagnosisRequest(editor,previewWidth(contentColumns(state.displayColumns,state.displayRows),editor.previewWidth));
          view.busy=true;
          state.diagnosisTimer?.cancel();
          const timer:Timer=$.clock.after(0,async()=>{
            try {
              const result=await callBackend($,options,'diagnose_file',payload);
              if (editor.diagnosis === view && view.generation === generation && state.epoch === currentEpoch) receiveDiagnosis(view, result);
            }catch(failure){
              if (editor.diagnosis === view && view.generation === generation && state.epoch === currentEpoch)
                receiveDiagnosisFailure(view, failure instanceof BackendError && failure.localization ? failure.localization : failureMessage(failure));
            }finally{view.busy=false;if(state.diagnosisTimer===timer)state.diagnosisTimer=null;$.ui.invalidate('ui.render');}
          });
          state.diagnosisTimer=timer;
        }
        else if (effect === 'packages' && editor?.packages) {
          const view = editor.packages;
          if (view.effect === 'status') {
            view.effect = null;
            followProgress($, state, options, 'manual');
          } else {
            suspendProgress(state);
            state.writing = true;
            try {
              await performPackage(view, {
                request: (operation, payload) => callBackend($, options, operation, payload),
                control: (control, operation, payload) => callBackend($, options, operation, payload, control),
              }, editor, () => $.ui.invalidate('ui.render'));
            } finally {
              if (state.epoch === currentEpoch) {
                state.writing = false;
                state.view.uncertain = editor.saveState === 'unknown';
                if (state.view.uncertain) state.saveOutcome = 'unknown';
              }
            }
            if (view.closed && editor.packages === view) editor.packages = null;
          }
        }
        else if (effect === 'sources' && editor) {
          const view = editor.sources;
          if (view?.effect === 'observe-job' && followProgress($, state, options, 'manual')) view.effect = null;
          else {
            suspendProgress(state);
            state.writing = true;
            try {
              await performSourceAction(editor, { request: async (operation, payload) => {
                if (operation === 'source_context') {
                  const context = payload as { project: string | null; session: string | null; agent: string | null };
                  try { payload = { ...context, project: context.project ?? await $.session.cwd(), session: context.session ?? await $.session.id() }; }
                  catch { /* Preserve unknown ownership when host context is unavailable. */ }
                }
                return callBackend($, options, operation, payload);
              } });
            } finally {
              if (state.epoch === currentEpoch) state.writing = false;
            }
          }
        }
        else if (effect === 'profiles' && state.view.editor) {
          state.writing = true;
          try { await performProfileAction(state.view.editor, { request: (operation, payload) => callBackend($, options, operation, payload) }); }
          finally { state.writing = false; clearPreview(state); state.view.uncertain = state.view.editor?.saveState === 'unknown'; if(state.view.uncertain)state.saveOutcome='unknown'; }
        }
        else if (effect === 'applyPreferences')
          await applyPreferences($, state);
        else if (effect === 'retry') clearPreview(state);
        else if (effect === 'reviewPreview' || effect === 'explain') {
          clearPreview(state);
        }
        else if (effect === 'uiLanguage') {
          const requested = state.view.language ?? 'en';
          try {
            const preference = await callBackend($, options, 'set_ui_language', {ui_language: requested});
            if (state.epoch === currentEpoch) {
              state.uiLanguage = preference.ui_language;
              state.view.language = preference.ui_language;
              if (state.view.localized?.error?.key === 'native.language_save_failed') state.view.error = '';
              setMessage(state.view, 'message', localizedText('native.language_saved'));
            }
          } catch (failure) {
            if (state.epoch === currentEpoch) {
              state.view.language = state.uiLanguage;
              setMessage(state.view, 'error', localizedText('native.language_save_failed', {detail: failureMessage(failure)}));
            }
          }
        }
        else if (effect === 'previewBackground') {
          const background = previewBackground(state.view.previewBackground);
          try {
            await $.store.set(PREVIEW_BACKGROUND_KEY, background);
            if (state.epoch === currentEpoch) {
              state.previewBackground = background;
              if (state.view.localized?.error?.key === 'native.remember_preview_failed') state.view.error = '';
              setMessage(state.view, "message", localizedText("native.hooks.register.preview_background_remembered_status_line_colors_unchanged"));
            }
          } catch {
            if (state.epoch === currentEpoch) {
              state.view.previewBackground = state.previewBackground;
              setMessage(state.view, 'error', localizedText('native.remember_preview_failed'));
            }
          }
        }
        if (state.epoch !== currentEpoch || state.closePrompt) break;
      }
      if (!navigation) $.ui.invalidate('ui.render');
      if (state.epoch !== currentEpoch || state.closePrompt) return {};
      followProgress($, state, options);
      return clientReply($, state, options);
    });
    state.inputChain = run.then(
      () => {},
      () => {},
    );
    return run;
  }).catch(($, e, next) => {
    if (e.requestId !== PANE || !state.ownsCommand) return next(e);
    if (e.element !== 'statusline-client-' + state.epoch) return {};
    state.clientFault = failureText(next.error.message ?? 'Client reply failed').slice(0, 200);
    suspendPreview(state);
    suspendProgress(state);
    $.ui.invalidate('ui.render');
    return {};
  });

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE || !state.ownsCommand) return next(e);
    const ui = $.ui.resolve(e);
    if (e.surface !== 'terminal')
      return ui.Text({
        ...styles.text,
        children: [tr("native.hooks.register.open_this_editor_in_the_claude_code_terminal")],
      });
    const { Box, Text, Button, Client } = $.ui.resolve(e);
    const width = Math.max(2, Math.min(10000, e.props.bodyColumns));
    const height = Math.max(0, Math.min(10000, e.props.scroll.bodyRows));
    if (state.pane.columns !== width || state.pane.rows !== height || state.columns !== width || state.rows !== height)
      state.projectionCeiling = null;
    // Older or ordinary panes never report the full-seat Client focus ring.
    state.fullPane = String(e.props.placement) === 'full';
    state.pane = { columns: width, rows: height };
    state.columns = width;
    state.rows = height;
    const closePrompt = state.closePrompt;
    if (closePrompt) return drawClosePrompt(
      { Box, Text, Button }, state.view, width, height, closePrompt.keyboardReady && e.props.isFocused,
      () => keepEditorOpen($, state, closePrompt),
      () => close($, state, options, closePrompt),
    );
    const editor = state.view.editor;
    followPreset($, state, options, editor);
    const retry = async () => {
      if (state.writing || state.view.uncertain) return;
      if (!state.view.editor) {
        const opening = state.epoch + 1;
        await load($, state, options);
        if (state.epoch !== opening) return;
      }
      else {
        state.epoch++;
        state.ack = 0;
        state.clientFault = '';
        state.view.error = '';
        clearPreview(state);
        state.projectionCeiling = null;
      }
      state.placed = true;
      $.ui.invalidate('ui.render');
    };
    if (
      editor &&
      !state.clientFault &&
      width >= MIN_COLUMNS &&
      height >= MIN_ROWS
    ) {
      const projected = props(state);
      const controls = recoveryControls(width, state.view.language);
      const button = controls.plain ? { ...recoveryButton, plain: true as const } : recoveryButton;
      const tree = projected ? Box({
        width,
        height,
        flexDirection: 'column',
        children: [
          Client({
            key: 'statusline-client-' + state.epoch,
            module: '../ui/client/surface.ts',
            width,
            height,
            props: projected.props,
          }),
          Box({
            position: 'absolute',
            top: 0,
            right: 0,
            width: controls.width,
            height: 1,
            flexDirection: 'row',
            columnGap: RECOVERY_CONTROL_GAP,
            children: [
              Button({ ...button, key: 'retry-client', label: controls.retry, onPress: retry }),
              Button({
                ...button,
                key: 'close',
                label: controls.close,
                onPress: () => close($, state, options),
              }),
            ],
          }),
        ],
      }) : null;
      if (tree && projected && withinBudget(tree)) {
        followPreview($, state, options, projected.sample);
        followProgress($, state, options, 'render');
        return tree;
      }
      state.clientFault ||= tr('native.capacity.failed');
    }
    suspendPreview(state);
    state.progressReady = false;
    suspendProgress(state);
    const summary = width < MIN_COLUMNS || height < MIN_ROWS
      ? editorBodySizeLines(width, height, state.view.language ?? 'en')
      : [state.clientFault
        ? tr('native.hooks.register.client_failed_received_draft_kept')
        : viewMessage(state.view, 'busy') || tr('native.hooks.register.could_not_open_the_client_editor')];
    return Box({
      backgroundColor: styles.text.backgroundColor,
      flexDirection: 'column',
      width,
      // Keep the requested height while undersized; otherwise an inline host
      // measures the short error tree and never grows it after a terminal resize.
      height: Math.max(24, height),
      children: [
        ...summary.map(value => Text({
          ...styles.text,
          bold: true,
          wrap: 'truncate',
          children: [value],
        })),
        Text({
          ...styles.error,
          wrap: 'truncate',
          children: [clip((state.clientFault || viewMessage(state.view, 'error') || ' ').slice(0, 200), Math.min(width, 200))],
        }),
        Text({ ...styles.text, wrap: 'truncate', children: [clip(
          state.saveOutcome === 'saved' ? tr('native.capacity.saved') : state.view.uncertain ? tr('native.capacity.unknown') : state.writing ? viewMessage(state.view, 'busy') : tr('native.capacity.retained'),
          Math.min(width, 200),
        )] }),
        ...(state.view.uncertain
          ? [
              Button({
                ...recoveryButton,
                key: 'reconcile',
                label: tr("native.hooks.register.check_saved_state"),
                hotkey: 'k',
                onPress: () => reconcile($, state, options),
              }),
            ]
          : []),
        ...(!state.view.busy && !state.view.uncertain
          ? [
              Button({
                ...recoveryButton,
                key: 'retry-client',
                label: tr("native.hooks.register.retry_client"),
                hotkey: 'r',
                onPress: retry,
              }),
            ]
          : []),
        Button({
          ...recoveryButton,
          key: 'close',
          label: tr("native.hooks.register.close"),
          hotkey: 'q',
          onPress: () => close($, state, options),
        }),
      ],
    });
  }).catch(($, e, next) => {
    if (e.requestId !== PANE || !state.ownsCommand || e.surface !== 'terminal') return next(e);
    state.clientFault = failureText(next.error.message ?? 'Pane rendering failed').slice(0, 200);
    suspendPreview(state);
    suspendProgress(state);
    $.ui.invalidate('ui.render');
    const { Box, Text, Button } = $.ui.resolve(e);
    return Box({ flexDirection: 'column', children: [
      Text({ children: [tr('native.capacity.failed')] }),
      Text({ children: [state.saveOutcome === 'saved' ? tr('native.capacity.saved') : state.view.uncertain ? tr('native.capacity.unknown') : tr('native.capacity.retained')] }),
      Button({ ...recoveryButton, key: 'retry-client', label: tr('native.hooks.register.retry_client'), onPress: () => {
        if (state.writing || state.view.uncertain) return;
        state.epoch++; state.ack = 0; state.clientFault = '';
        clearPreview(state);
        state.projectionCeiling = null;
        $.ui.invalidate('ui.render');
      } }),
      ...(state.view.uncertain ? [Button({ ...recoveryButton, key: 'reconcile', label: tr('native.hooks.register.check_saved_state'), onPress: () => reconcile($, state, options) })] : []),
      Button({ ...recoveryButton, key: 'close', label: tr('native.hooks.register.close'), onPress: () => close($, state, options) }),
    ] });
  });
};
