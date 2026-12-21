import { taskControls, taskNotice } from '../ui/task-controls.ts';
import { openChanges, openSaveConflict, performChanges } from '../lib/editor/change-review.ts';
import { performReuse } from '../lib/editor/reuse-manager.ts';
import { performPackage, closePackage } from '../lib/editor/package-manager.ts';
import { diagnosisRequest, receiveDiagnosis, receiveDiagnosisFailure } from '../lib/editor/diagnosis-view.ts';
import { previewWidth } from '../lib/editor/preview-settings.ts';
import { editorPreview } from '../lib/editor/preview-view.ts';
import { defaultShortcuts } from '../lib/editor/shortcut-settings.ts';
import { performSourceAction, closeSources, closeSourceDraft, type SourceBackend } from '../lib/editor/source-manager.ts';
import { SOURCE_MAX_BACKOFF_MS, sourceObservationTarget } from '../lib/editor/source-observation.ts';
import { taskViewer, taskViewerView, taskViewerKey, replaceTaskField, receiveTask, taskReadFailure, taskIdentityHelp, type TaskViewer } from '../lib/editor/task-viewer.ts';
import { failPreset, receivePreset, type QuickSetup } from '../lib/editor/quick-setup.ts';
import { chooseProfileSaveTarget, performProfileAction } from '../lib/editor/profile-manager.ts';
import type {
  Register,
  On,
  EngineInterface,
  PluginOptions,
  Timer,
} from 'claude-code';
import {
  BackendError,
  parseResponse,
  processFailure,
  requestText,
} from '../lib/backend.ts';
import { Editor, copyDraft, sameDraft, isSaveConflict, sharedHostSaved } from '../lib/editor/draft.ts';
import { createReview } from '../lib/editor/import-review.ts';
import { canEdit, matchesPreference, validPreferenceValue, preferences, preferenceChanged, specFor } from '../lib/preferences.ts';
import type {
  Draft,
  TaskDetails,
  Operation,
  ResultFor,
} from '../lib/generated-contracts.ts';
import { MIN_COLUMNS, MIN_ROWS, RECOVERY_CONTROL_GAP, recoveryControls, contentColumns, clip, editorBodySizeLines } from '../ui/layout.ts';
import { recoveryButton, styles } from '../ui/theme.ts';
import { clientProps } from '../lib/session.ts';
import type { View } from '../lib/session.ts';
import { withinBudget, frameElements, frameTree, CapacityError } from '../ui/frame.ts';
import { parseBatch } from '../lib/client/messages.ts';
import { handleKey } from '../lib/client/keys.ts';
import { DEFAULT_PREVIEW_BACKGROUND, PREVIEW_BACKGROUND_KEY, previewBackground } from '../lib/preview-preferences.ts';
import type { PreviewBackground } from '../lib/preview-preferences.ts';
import { text as localizedText, t } from '../lib/i18n/index.ts';
import { renderMessage, type Language, type LocalizedText } from '../lib/i18n/index.ts';
import { setMessage, failureMessage, setResult, viewMessage } from '../lib/i18n/messages.ts';
import { binding } from '../lib/launch.ts';
import { pendingCloseParts } from '../lib/client/draft-context.ts';
import { drawClosePrompt } from '../ui/close.ts';

const PANE = 'statusline-native';
const COMMAND = 'statusline-configure-native';
const QUICK_READ_LIMIT = 2;

function noArgumentCommandText(raw: unknown, usageKey: string, language: Language): string | undefined {
  const args = raw ?? '';
  const value = typeof args === 'string' ? args.trim() : null;
  if (value === '') return;
  if (value === 'help' || value === '-h' || value === '--help') return t(usageKey, language);
  return t('slash.no_arguments', language, { usage: localizedText(usageKey) });
}

async function callBackend<O extends Operation>(
  $: EngineInterface,
  options: PluginOptions,
  operation: O,
  payload: unknown = {},
  control?: import('../lib/generated-contracts.ts').PackageControl,
): Promise<ResultFor<O>> {
  try {
    const launch = control ?? binding(options, await $.env.get('CLAUDE_STATUSLINE_NATIVE_EXECUTABLE') || undefined);
    const directory = control?.config_dir ?? ((await $.env.get('CLAUDE_CONFIG_DIR')) ||
      (typeof options.configDir === 'string' ? options.configDir : undefined));
    const argv = directory
      ? [launch.executable, ...launch.args, 'ui', '--config-dir', directory]
      : [launch.executable, ...launch.args, 'ui'];
    const output = await $.process.run(argv, {
      stdin: requestText(operation, payload),
      timeoutMs: 30000,
    });
    const result = parseResponse(operation, output);
    if (
      'backend_version' in result &&
      typeof options.backendVersion === 'string' &&
      options.backendVersion &&
      result.backend_version !== options.backendVersion
    ) {
      throw new BackendError(
        'backend_version_mismatch',
        localizedText("native.hooks.register.the_installed_mod_and_backend_versions_differ_reinstall"),
      );
    }
    return result;
  } catch (error) {
    throw processFailure(error);
  }
}

function emptyView(language: Language = 'en'): View {
  return {
    language,
    previewBackground: DEFAULT_PREVIEW_BACKGROUND,
    editor: null,
    input: null,
    preview: null,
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
  displayColumns: number;
  displayRows: number;
  saveOutcome: 'none' | 'pending' | 'saved' | 'unknown' | 'refused';
  placed: boolean;
  clientFault: string;
  inputChain: Promise<void>;
  opening: Promise<{ text?: string }> | null;
  closing: { epoch: number; decided: Promise<void>; finish: () => void } | null;
  closePrompt: ClosePrompt | null;
  unreleased: Set<Editor>;
  epoch: number;
  previewKey: string;
  previewGeneration: number;
  previewTimer: Timer | null;
  presetRead: { quick: QuickSetup; request: number; epoch: number; timer: Timer | null } | null;
  presetReads: number;
  quickPreviewReads: number;
  diagnosisTimer:Timer|null;
  sourceWatch: { owner: object; key: string; timer: Timer | null } | null;
  writing: boolean;
}

function stopSourceWatch(state: Session): void {
  state.sourceWatch?.timer?.cancel();
  state.sourceWatch = null;
}

function followSource($: EngineInterface, state: Session, options: PluginOptions, retry = 0): void {
  const editor = state.view.editor;
  const target = editor && state.placed && !state.clientFault && !state.writing && !state.view.uncertain && !editor.packageLocked &&
    state.columns >= MIN_COLUMNS && state.rows >= MIN_ROWS ? sourceObservationTarget(editor) : null;
  if (!target || target.interval === null) { stopSourceWatch(state); return; }
  if (state.sourceWatch?.owner === target.owner && state.sourceWatch.key === target.key) return;
  stopSourceWatch(state);
  const epoch = state.epoch;
  const watch: NonNullable<Session['sourceWatch']> = { owner: target.owner, key: target.key, timer: null };
  state.sourceWatch = watch;
  const active = () => state.sourceWatch === watch && state.epoch === epoch && !state.writing && !state.view.uncertain;
  watch.timer = $.clock.after(retry || target.interval, async () => {
    if (!active()) return;
    watch.timer = null;
    let nextRetry = 0;
    try {
      const apply = await target.read({ request: (operation, payload) => callBackend($, options, operation, payload) }, false, active);
      if (apply()) $.ui.invalidate('ui.render');
    } catch (error) {
      if (active() && target.failed(error)) $.ui.invalidate('ui.render');
      nextRetry = Math.min(SOURCE_MAX_BACKOFF_MS, 2 * (retry || target.interval!));
    } finally {
      if (state.sourceWatch === watch) {
        state.sourceWatch = null;
        followSource($, state, options, nextRetry);
      }
    }
  });
}

function beginClose(state: Session): NonNullable<Session['closing']> {
  if (state.closing) return state.closing;
  let finish!: () => void;
  const decided = new Promise<void>(resolve => { finish = resolve; });
  return state.closing = { epoch: state.epoch, decided, finish };
}

function finishClose(state: Session, decision: NonNullable<Session['closing']>): void {
  if (state.closing !== decision) return;
  state.closing = null;
  decision.finish();
}

function clearPreview(state: Session): void {
  state.previewTimer?.cancel();
  state.previewTimer = null;
  state.previewKey = '';
  state.view.preview = null;
  state.view.previewBusy = false;
  state.view.previewError = '';
}

function stopPresetRead(state: Session): void {
  state.presetRead?.timer?.cancel();
  state.presetRead = null;
}

function discard(state: Session): void {
  clearPreview(state);
  stopPresetRead(state);
  state.diagnosisTimer?.cancel();state.diagnosisTimer=null;
  stopSourceWatch(state);
  state.epoch += 1;
  state.view = emptyView(state.uiLanguage);
  state.writing = false;
  state.ack = 0;
  state.inputChain = Promise.resolve();
  state.placed = false;
  state.closePrompt = null;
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
    const projected = clientProps(state.view, state.epoch, state.ack, ++state.generation, state.columns, state.rows, state.pane.columns);
    state.displayColumns = projected.displayColumns;
    state.displayRows = projected.displayRows;
    return projected;
  } catch (error) {
    state.clientFault = failureText(error).slice(0, 200);
    return null;
  }
}

function clientReply($: EngineInterface, state: Session) {
  const projected = props(state);
  if (projected && !state.clientFault) return { props: projected };
  $.ui.invalidate('ui.render');
  return {};
}

async function load(
  $: EngineInterface,
  state: Session,
  options: PluginOptions,
) {
  const previous = state.epoch;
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
    const current = await callBackend($, options, 'read', { target: { kind: 'project', path: await $.session.cwd() } });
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
  if (!editor || !quick || quick.load !== 'pending' || !state.placed || state.clientFault ||
      state.writing || state.view.uncertain || state.columns < MIN_COLUMNS || state.rows < MIN_ROWS) {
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
    !state.clientFault && !state.writing && !state.view.uncertain;
  read.timer = $.clock.after(0, async () => {
    read.timer = null;
    if (!active()) return;
    state.presetReads++;
    try {
      const result = await callBackend($, options, 'preset', { draft: copyDraft(quick.base), preset });
      if (active()) {
        receivePreset(quick, result.draft, request);
        if (!quick.compare) clearPreview(state);
      }
    } catch (failure) {
      if (active()) {
        failPreset(quick, request);
        setMessage(state.view, 'message', failureMessage(failure));
      }
    } finally {
      state.presetReads--;
      if (state.presetRead === read) {
        state.presetRead = null;
        $.ui.invalidate('ui.render');
      } else if (state.placed && !state.presetRead && state.view.editor?.quick?.load === 'pending') {
        // A newer highlight may be waiting for this process slot.
        $.ui.invalidate('ui.render');
      }
    }
  });
}

function followPreview($: EngineInterface, state: Session, options: PluginOptions, editor: Editor | null): void {
  const { columns, rows } = state.pane;
  if (!editor || state.clientFault || state.writing || editor.diagnosis || editor.packages || columns < MIN_COLUMNS || rows < MIN_ROWS) return;
  const quick = editor.quick;
  if (quick && !quick.compare && quick.load !== 'ready') return;
  const { draft, width, scenario } = editorPreview(editor, contentColumns(columns, rows));
  const explanation = editor.explanation;
  const explainedItem = explanation ? explanation.scope + ':' + explanation.id : '';
  const key = JSON.stringify([state.epoch, width, scenario, explainedItem, draft]);
  if (state.previewKey === key) return;
  if (quick && state.quickPreviewReads >= QUICK_READ_LIMIT) {
    clearPreview(state);
    state.view.previewBusy = true;
    return;
  }
  state.previewKey = key;
  const epoch = state.epoch;
  const generation = ++state.previewGeneration;
  const payload = { draft: copyDraft(draft), width, scenario };
  state.previewTimer?.cancel();
  state.view.previewBusy = true;
  if (explanation) { explanation.result = null; explanation.error = ''; }
  const active = () => state.epoch === epoch && state.previewKey === key &&
    state.previewGeneration === generation && state.view.editor === editor && editor.quick === quick &&
    editor.explanation === explanation && !state.clientFault;
  state.previewTimer = $.clock.after(0, async () => {
    if (!active()) return;
    state.previewTimer = null;
    if (quick) state.quickPreviewReads++;
    try {
      const explained = explanation ? await callBackend($, options, 'explain', { ...payload, scope: explanation.scope }) : null;
      if (explained && (explained.scope !== explanation?.scope || explained.width !== width ||
          explained.preview.scenario && explained.preview.scenario !== scenario))
        throw new Error('Explanation response does not match the request');
      const preview = explained?.preview ?? await callBackend($, options, 'preview', payload);
      if (quick && preview.scenario && preview.scenario !== scenario)
        throw new Error('Preview response does not match the request');
      if (active()) {
        if (explanation && explained) { explanation.result = explained; explanation.error = ''; }
        state.view.preview = preview;
        state.view.previewError = '';
      }
    } catch (failure) {
      if (active()) {
        if (explanation) {
          explanation.error = renderMessage(failureMessage(failure), state.view.language ?? 'en');
          explanation.scroll = 0;
        }
        state.view.preview = null;
        setMessage(state.view, 'previewError', failureMessage(failure));
      }
    } finally {
      if (quick) state.quickPreviewReads--;
      if (active()) {
        state.view.previewBusy = false;
        $.ui.invalidate('ui.render');
      } else if (quick && state.placed && state.view.editor?.quick && !state.previewKey) {
        $.ui.invalidate('ui.render');
      }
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
    state.closePrompt = prompt;
    // Removing the Client can hand keyboard focus back to Claude. Take it
    // after the new host buttons have replaced the previous frame.
    $.clock.after(0, async () => {
      if (state.closePrompt !== prompt || !state.placed) return;
      prompt.focus = (async () => {
        try {
          const pane = await editorPane($, state);
          if (pane.isPlaced && state.closePrompt === prompt && !state.closing) {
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
  const opened = await editorPane($, state);
  if (state.epoch !== epoch) return {};
  state.placed = opened.isPlaced;
  if (!opened.isPlaced) {
    const detail = [...(opened.reason ?? '').replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim()].slice(0, 300).join('')
      || tr('native.hooks.register.open_this_editor_in_the_claude_code_terminal');
    return { text: tr('slash.native_open_failed', { detail }) };
  }
  return {};
}

/** Task host calls stay in this statically inspected entry; presentation is shared in core. */
const TASK_COMMAND = 'statusline-task', TASK_PANE = 'statusline-task-details';
export interface TaskPaneState extends TaskViewer {
  owned: boolean; epoch: number; ack: number; frameGeneration: number; form: number; fromClient: boolean; focusDenied: boolean; chain: Promise<void>;
}
export function taskPaneState(): TaskPaneState {
  return {...taskViewer(),input:null,owned:false,epoch:0,ack:0,frameGeneration:0,form:0,fromClient:false,focusDenied:false,chain:Promise.resolve()};
}

async function taskLanguage($: EngineInterface, options: PluginOptions, state: TaskPaneState, epoch: number): Promise<boolean> {
  try {
    const preference=await callBackend($,options,'read_ui_preferences');
    if(state.generation!==epoch)return false;
    state.language=preference.ui_language;state.warning=preference.warning;
  }catch {
    if(state.generation!==epoch)return false;
    state.language='en';state.warning=localizedText('task.language_unavailable');
  }
  return true;
}
async function taskCommand($: EngineInterface, state: TaskPaneState, epoch: number): Promise<boolean> {
  const commands=await $.command.list();
  if(state.generation!==epoch)return false;
  state.owned=!commands.some(c=>c.name===TASK_COMMAND && c.plugin!=='statusline-native');
  if(state.owned)await $.command.register({name:TASK_COMMAND,description:t('slash.task_description',state.language)});
  else $.ui.log(t('slash.command_conflict', state.language, { command: '/' + TASK_COMMAND }));
  return state.owned && state.generation===epoch;
}
export async function startTaskDetails($: EngineInterface, state: TaskPaneState, options: PluginOptions): Promise<void> {
  const generation=state.generation+1,epoch=state.epoch+1;
  Object.assign(state,taskPaneState(),{generation,epoch});
  if(await taskLanguage($,options,state,generation))await taskCommand($,state,generation);
}
async function refreshTaskDetails($: EngineInterface, options: PluginOptions, state: TaskPaneState, readLanguage=true): Promise<void> {
  if(state.busy||state.closed)return;
  state.busy=true;const generation=state.generation;
  $.ui.invalidate('ui.render');
  try {
    if(readLanguage) {
      const previous=state.language;
      if(!await taskLanguage($,options,state,generation)||!await taskCommand($,state,generation))return;
      if(previous!==state.language)await $.ui.open({id:TASK_PANE,title:t('task.title',state.language),closeOnEscape:true,rows:24,columns:88});
    }
    const session=await $.session.id();
    if(!state.session)state.session=session;
    let host_agents: { observed_at:number; agents:{id:string;name:string|null}[] } | undefined;
    if(state.session===session)try {
      const agents=await $.agent.list();
      host_agents={observed_at:await $.clock.now(),agents:agents.slice(0,256).map(a=>({id:a.id,name:[...(a.name ?? a.description ?? '').replace(/[\p{Cc}\p{Cs}]/gu,'')].slice(0,256).join('') || null}))};
    }catch { /* Published evidence remains usable without a host snapshot. */ }
    if(state.generation!==generation)return;
    const result=await callBackend($,options,'task_details',{session_id:state.session,prompt_id:state.prompt,...(host_agents?{host_agents}:{})});
    if(state.generation!==generation)return;
    receiveTask(state,result);
  }catch(failure) {
    if(state.generation===generation)state.error=taskReadFailure(state,failure,failureMessage(failure));
  }finally {
    if(state.generation===generation){state.busy=false;$.ui.invalidate('ui.render');}
  }
}

type TaskField = NonNullable<TaskViewer['input']>;
const fieldInfo = {
  session: { label: 'task.viewer.session_required', buffer: 'sessionInput' },
  prompt: { label: 'task.viewer.prompt_optional', buffer: 'promptInput' },
  search: { label: 'ui.hints.search', buffer: 'searchInput' },
} as const;
const taskAliases = new Map([['g', '/'], ['n', 'down'], ['p', 'up'], ['z', 'enter']]);
function fieldKey(field: TaskField) { return 'task-field-' + field; }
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
  if (state.closed) return;
  const previous = state.input;
  const name = !previous && !event.ctrl && !event.meta && !event.text
    ? taskAliases.get(event.key.toLowerCase()) ?? event.key : event.key;
  const action = taskViewerKey(state, {...event, key: name});
  if (action === 'close') { await $.ui.close({id:TASK_PANE}); return; }
  const generation = state.generation;
  const changed = state.input !== previous;
  if (changed) {
    state.form++;
    state.fromClient = !!state.input && fromClient;
    state.focusDenied = false;
  }
  $.ui.invalidate('ui.render');
  // Client focus and the pane's keyboard ring are separate. Reopen the same
  // pane to request the ring for a field, respecting refusals over chat text.
  if (changed && state.fromClient) {
    await $.ui.open({id:TASK_PANE,title:t('task.title',state.language),focus:true,closeOnEscape:true,rows:24,columns:88});
    if (generation !== state.generation || state.closed) return;
  }
  if (changed) await focusTaskField($, state, state.input ? fieldKey(state.input) : 'task-search');
  if (action === 'read' && generation === state.generation) await refreshTaskDetails($,options,state);
}

export function registerTaskDetails(on: On, options: PluginOptions, state: TaskPaneState): void {
  const tr=(key:string)=>t(key,state.language);
  on('command.run',{command:'statusline-task'},async($,e,next)=>{
    if(!state.owned)return next(e);
    const help = noArgumentCommandText(e.args, 'slash.task_usage', state.language);
    if (help !== undefined) return { text: help };
    await startTaskDetails($,state,options);
    if(!state.owned)return next(e);
    const opened=await $.ui.open({id:TASK_PANE,title:tr('task.title'),focus:true,closeOnEscape:true,rows:24,columns:88});
    if(!opened.isPlaced)return {text:tr('task.fallback')};
    await refreshTaskDetails($,options,state,false);return {};
  });
  on('ui.close',{id:'statusline-task-details'},async($,e,next)=>{
    state.generation++;state.epoch++;state.closed=true;state.busy=false;state.report=null;return next(e);
  });
  on('ui.focus',{component:'Pane',requestId:'statusline-task-details'},async($,e,next)=>{
    const epoch=state.epoch, form=state.form;
    const result=await next(e);
    if (!result.deny && state.input && state.focusDenied && epoch===state.epoch && form===state.form &&
        e.element?.startsWith('task-field-')) {
      state.focusDenied=false;
      $.ui.invalidate('ui.render');
    }
    return result;
  });
  on('ui.message',{component:'Pane'},async($,e,next)=>{
    if(e.requestId!==TASK_PANE||e.element!=='task-client-'+state.epoch||e.module!=='ui/client/surface.ts'||e.surface!=='terminal'||!state.owned||state.closed)return next(e);
    const batch=parseBatch(e.data);
    if(!batch){state.error=localizedText('task.input_unavailable');$.ui.invalidate('ui.render');return {};}
    const run=state.chain.then(async()=>{
      if(batch.epoch!==state.epoch||state.closed)return {};
      for(const message of batch.events){
        if(message.seq<=state.ack)continue;
        if(message.seq!==state.ack+1){state.error=localizedText('task.input_unavailable');break;}
        state.ack=message.seq;
        // Once an actual host text field opens it exclusively owns new input;
        // a late batch from the unmounted reading region cannot edit the field.
        if (!state.input) await handleTaskKey($,options,state,message.event,true);
        if (state.closed) break;
      }
      $.ui.invalidate('ui.render');return {};
    });
    state.chain=run.then(()=>{},()=>{});return run;
  });
  on('ui.render',{component:'Pane',requestId:'statusline-task-details'},async($,e,next)=>{
    if(!state.owned)return next(e);
    if(e.surface!=='terminal')return $.ui.resolve(e).Text({...styles.text,children:[tr('task.fallback')]});
    const ui=$.ui.resolve(e), {Box,Text,Button,Input,Client}=ui;
    const widthLimit=Math.max(1,Math.min(10000,e.props.bodyColumns)), heightLimit=Math.max(1,Math.min(10000,e.props.scroll.bodyRows));
    const activeEpoch=state.epoch, activeForm=state.form;
    const active=()=>!state.closed && activeEpoch===state.epoch && activeForm===state.form;
    const textLine=(value:string,width:number)=>Text({...styles.text,wrap:'truncate',children:[taskNotice(value,width)]});
    const needsFocus=!e.props.isFocused||state.focusDenied;
    let width=widthLimit,height=heightLimit;
    const title=(reduced=false)=>Text({...styles.accent,bold:true,wrap:'truncate',children:[clip(
      (reduced?t('native.capacity.reduced',state.language,{columns:width,rows:height})+' · ':'')+
      tr('task.title')+' · '+(state.busy?tr('profiles.loading'):tr('task.readonly')),width)]});
    const notice = state.error ? renderMessage(state.error,state.language) :
      state.warning ? renderMessage(state.warning,state.language) : '';
    const fallback = () => {
      const edit = !!state.input;
      const pane = Box({flexDirection:'column',children:[
        textLine(notice || tr('task.fallback'),width),
        Button({...recoveryButton,key:edit?'task-cancel':'task-identity',hotkey:edit?'c':'s',
          label:tr(edit?'profiles.cancel':'task.controls.identity'),onPress:()=>handleTaskKey($,options,state,edit?{key:'g',ctrl:true}:{key:'s'})}),
        Button({...recoveryButton,key:'task-close',label:tr('task.close'),hotkey:'q',onPress:()=>$.ui.close({id:TASK_PANE})}),
      ]});
      if (!withinBudget(pane)) throw new CapacityError();
      return pane;
    };
    if (state.input) {
      const fields: TaskField[] = state.input === 'search' ? ['search'] : ['session','prompt'];
      const inputs=fields.map(field=>{
        const replace=(value:string)=>{
          if(!active() || !state.input)return false;
          const wasDenied=state.focusDenied, previousError=state.error;
          state.focusDenied=false;
          const ok=replaceTaskField(state,field,value);
          if(previousError!==state.error || wasDenied)$.ui.invalidate('ui.render');
          return ok;
        };
        return Input({key:fieldKey(field),label:tr(fieldInfo[field].label),value:state[fieldInfo[field].buffer].value,
          ...(field===state.input?{autoFocus:true}:{}),submitLabel:tr(field === 'search' ? 'ui.hints.accept' : 'ui.refresh.read_now'),onInput:(value)=>{replace(value);},
          onSubmit:async(value)=>{if(replace(value))await handleTaskKey($,options,state,{key:'return'});}});
      });
      const cancel=Button({...recoveryButton,key:'task-cancel',label:tr('profiles.cancel'),onPress:()=>active()&&handleTaskKey($,options,state,{key:'g',ctrl:true})});
      const note=needsFocus?tr('task.controls.focus_field'):tr('task.controls.field_help');
      let instructions = textLine(note,width);
      if (state.fromClient) {
        // Keep the clicked instance across the transfer. If the host declines
        // focus, ordinary keys stay in that region until the person chooses
        // the actual field. The native Input alone owns text and paste.
        const {elements,frame}=frameElements();
        elements.Text({...styles.muted,wrap:'truncate',children:[clip(note,width)]});
        const props={epoch:state.epoch,ack:state.ack,generation:++state.frameGeneration,columns:width,rows:1,
          displayColumns:width,displayRows:1,language:state.language,busy:true,frame};
        if (!withinBudget(props) || !withinBudget(frameTree(frame))) return fallback();
        instructions=Client({key:'task-client-'+state.epoch,module:'../ui/client/surface.ts',width,height:1,props});
      }
      const identityHelp = state.input !== 'search' ? taskIdentityHelp(state.language, width).slice(0, Math.max(0, height - 6)) : [];
      const pane = Box({width,flexDirection:'column',children:[title(),instructions,...inputs,cancel,
        ...identityHelp.map(value => textLine(value, width)),
        ...(notice?[textLine(notice,width)]:[])]});
      return withinBudget(pane) ? pane : fallback();
    }
    for(;;) {
      if(width<28||height<4)return fallback();
      const reportRows=height-3;
      const lines=taskViewerView(state,width,reportRows);
      try {
        const {elements,frame}=frameElements();
        elements.Box({width,flexDirection:'column',children:lines.map(row=>elements.Text({
          ...styles.text,bold:row.selected || row.heading,wrap:'truncate',children:[
            row.key==='error'||row.key==='warning'?taskNotice(row.text,width):row.text,
          ],
        }))});
        const reduced=width<widthLimit||height<heightLimit;
        const buttons=taskControls(ui,state.language,width,(name)=>{if(active()&&!state.input)return handleTaskKey($,options,state,{key:name});});
        const props={epoch:state.epoch,ack:state.ack,generation:++state.frameGeneration,
          columns:width,rows:reportRows,displayColumns:width,displayRows:reportRows,language:state.language,busy:false,frame};
        if(!withinBudget(props)||!withinBudget(frameTree(frame)))throw new CapacityError();
        const heading=needsFocus?tr('task.title')+' · '+tr('task.controls.focus'):reportRows===1?notice:'';
        const pane=Box({width,height,flexDirection:'column',children:[
          heading?textLine(heading,width):title(reduced),
          Client({key:'task-client-'+state.epoch,module:'../ui/client/surface.ts',width,height:reportRows,props}),
          ...buttons,
        ]});
        if(withinBudget(pane))return pane;
      } catch(error) { if(!(error instanceof CapacityError))throw error; }
      if(height>4)height=Math.max(4,Math.floor(height*.75));
      else if(width>28)width=Math.max(28,Math.floor(width*.75));
      else return fallback();
    }
  });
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
    displayColumns: 72,
    displayRows: 24,
    saveOutcome: 'none',
    placed: false,
    clientFault: '',
    inputChain: Promise.resolve(),
    opening: null,
    closing: null,
    closePrompt: null,
    unreleased: new Set(),
    previewKey: '',
    previewGeneration: 0,
    previewTimer: null,
    presetRead: null,
    presetReads: 0,
    quickPreviewReads: 0,
    diagnosisTimer:null,
    sourceWatch: null,
    writing: false,
  };

  on('session.start', async ($, e, next) => {
    await startTaskDetails($, taskDetails, options);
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
  on('ui.*', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (String(next.event) === 'ui.fault' && state.ownsCommand) {
      const fault = e as unknown as { component?: string; requestId?: string; element?: string; module?: string; surface?: string; reason?: unknown };
      if (fault.component === 'Pane' && fault.requestId === PANE && fault.element === 'statusline-client-' + state.epoch && fault.module === 'ui/client/surface.ts' && fault.surface === 'terminal') {
        state.clientFault = failureText(fault.reason).slice(0, 200);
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
      $.ui.invalidate('ui.render');
      return {};
    }
    const batch = parseBatch(e.data);
    if (!batch) {
      setMessage(state.view, "error", localizedText("native.hooks.register.invalid_client_input_retry_the_client_region"));
      return clientReply($, state);
    }
    const run = state.inputChain.then(async () => {
      if (batch.epoch !== state.epoch || !state.placed || state.closePrompt) return {};
      const currentEpoch = state.epoch;
      // Some hosts report the terminal viewport on a Client key event. Page
      // navigation must use the region the enclosing pane actually assigned.
      const columns = Math.min(batch.columns, state.pane.columns);
      const rows = Math.min(batch.rows, state.pane.rows);
      if (state.columns !== columns || state.rows !== rows) {
        state.columns = columns;
        state.rows = rows;
        props(state);
      }
      for (const message of batch.events) {
        if (message.seq <= state.ack) continue;
        if (message.seq !== state.ack + 1) {
          setMessage(state.view, "error", localizedText("native.hooks.register.client_input_sequence_is_incomplete_retry_the_client"));
          break;
        }
        state.ack = message.seq;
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
          } finally { state.writing = false; state.previewKey = ''; }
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
              finally { state.writing = false; state.previewKey = ''; }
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
        else if (effect === 'packages' && state.view.editor?.packages) {
          const view=state.view.editor.packages;state.writing=true;
          try{await performPackage(view,{request:(operation,payload)=>callBackend($,options,operation,payload),control:(control,operation,payload)=>callBackend($,options,operation,payload,control)},state.view.editor,
            ()=>$.ui.invalidate('ui.render'));}
          finally{state.writing=false;state.view.uncertain=state.view.editor.saveState==='unknown';if(state.view.uncertain)state.saveOutcome='unknown';}
          if(view.closed)state.view.editor.packages=null;
        }
        else if (effect === 'sources' && state.view.editor) {
          stopSourceWatch(state);
          state.writing=true;
          try { await performSourceAction(state.view.editor,{request:async(operation,payload)=>{
            if(operation==='source_context'){
              const context=payload as {project:string|null;session:string|null;agent:string|null};
              try{payload={...context,project:context.project??await $.session.cwd(),session:context.session??await $.session.id()};}catch{/* Preserve unknown ownership when host context is unavailable. */}
            }
            return callBackend($,options,operation,payload);
          }}); }
          finally {state.writing=false;state.previewKey='';}
        }
        else if (effect === 'profiles' && state.view.editor) {
          state.writing = true;
          try { await performProfileAction(state.view.editor, { request: (operation, payload) => callBackend($, options, operation, payload) }); }
          finally { state.writing = false; state.previewKey = ''; state.view.uncertain = state.view.editor?.saveState === 'unknown'; if(state.view.uncertain)state.saveOutcome='unknown'; }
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
      $.ui.invalidate('ui.render');
      if (state.epoch !== currentEpoch) return {};
      followSource($, state, options);
      return clientReply($, state);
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
    state.pane = { columns: width, rows: height };
    state.columns = width;
    state.rows = height;
    const closePrompt = state.closePrompt;
    if (closePrompt) return drawClosePrompt(
      { Box, Text, Button }, state.view, width, height, closePrompt.keyboardReady && e.props.isFocused,
      () => {
        if (state.closePrompt !== closePrompt || state.closing) return;
        state.closePrompt = null;
        $.ui.invalidate('ui.render');
      },
      () => close($, state, options, closePrompt),
    );
    followSource($, state, options);
    const editor = state.view.editor;
    followPreset($, state, options, editor);
    followPreview($, state, options, editor);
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
            props: projected,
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
      if (tree && withinBudget(tree)) return tree;
      state.clientFault ||= tr('native.capacity.failed');
    }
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
    $.ui.invalidate('ui.render');
    const { Box, Text, Button } = $.ui.resolve(e);
    return Box({ flexDirection: 'column', children: [
      Text({ children: [tr('native.capacity.failed')] }),
      Text({ children: [state.saveOutcome === 'saved' ? tr('native.capacity.saved') : state.view.uncertain ? tr('native.capacity.unknown') : tr('native.capacity.retained')] }),
      Button({ ...recoveryButton, key: 'retry-client', label: tr('native.hooks.register.retry_client'), onPress: () => {
        if (state.writing || state.view.uncertain) return;
        state.epoch++; state.ack = 0; state.clientFault = '';
        $.ui.invalidate('ui.render');
      } }),
      ...(state.view.uncertain ? [Button({ ...recoveryButton, key: 'reconcile', label: tr('native.hooks.register.check_saved_state'), onPress: () => reconcile($, state, options) })] : []),
      Button({ ...recoveryButton, key: 'close', label: tr('native.hooks.register.close'), onPress: () => close($, state, options) }),
    ] });
  });
};
