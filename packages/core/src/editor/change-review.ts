/** Shared review/recovery UI. File effects are injected by each editor host. */
import type { Editor } from './draft.js';
import type { Draft, Operation, ReadResult, ResultFor } from '../contracts/ui.js';
import { text, t, renderMessage, type Language, type LocalizedText } from '../i18n/messages.js';
import { createReview, navigateReview, reviewRows, type ReviewState } from './import-review.js';
import { differences } from './import-differences.js';
import { clone, semantic } from './history.js';
import { inputKey, pathInputWindow, textInput, type TextInput, type TextKey } from './text-input.js';
import { wrapText } from './text.js';
import { hintLine, joinEditorLines, wrapEditorHints, wrapEditorLine, type EditorLine } from './hints.js';
import { fileActionFailure } from './backend.js';
import { confirmationFacts, itemDetailWindow, wrapItemDetailRows } from './item-detail.js';
import { changedProjectDecision, type ProjectTargetChange } from './profile-target.js';

type ChangeRow = EditorLine & { selected?: boolean };

export interface ChangeReview {
  kind: 'changes' | 'structure'; generation: number; target: string; comparison: number;
  review: ReviewState; current: ReadResult | null; external: ReviewState | null; replacement: ReviewState | null;
  confirm: boolean; input: TextInput | null; message: LocalizedText | null;
  detailScroll: number;
  effect: 'read' | 'export' | 'reload' | null;
  saveRefused: boolean;
  targetChange: ProjectTargetChange | null;
}
export function configurationIdentity(configuration: ReadResult['configuration']): string {
  return semantic([configuration?.target ?? { kind: 'user' }, configuration?.profile_id ?? null, configuration?.project_root ?? null]);
}
export function targetIdentity(current: ReadResult): string {
  return semantic([configurationIdentity(current.configuration), current.installation, current.backend_version, current.installed]);
}
export function openChanges(e: Editor, structure = false): void {
  const candidate = structure ? e.structureProposal!.draft : e.draft;
  e.changeReview = { kind: structure ? 'structure' : 'changes', generation: e.mutationGeneration, target: targetIdentity(e.baseline), comparison: 0,
    review: createReview({ draft: clone(candidate), changes: differences(structure ? e.draft : e.baseline.draft, candidate) }),
    current: null, external: null, replacement: null, confirm: false, input: null, message: null, detailScroll: 0, effect: null,
    saveRefused: false, targetChange: null };
}

export function openSaveConflict(e: Editor): void {
  openChanges(e);
  e.changeReview!.saveRefused = true;
  e.changeReview!.effect = 'read';
}

export function changesTitle(e: Editor, language: Language): string {
  const proposal = e.structureProposal;
  if (!proposal?.confirmation) return t('history.title', language);
  return t(proposal.draft.display.layout.mode === 'auto' ? 'layout.review_auto_title' : 'layout.review_title', language);
}

function active(m: ChangeReview): ReviewState { return m.comparison === 1 ? m.external ?? m.review : m.comparison === 2 ? m.replacement ?? m.review : m.review; }
export function changePreview(e: Editor): Draft { return e.changeReview ? active(e.changeReview).result.draft : e.draft; }
export function reviewedSaveNotice(e: Editor, language: Language): string {
  return e.reviewedSave && e.saveState === 'idle' ? t(e.modified ? 'history.adopted_pending' : 'history.adopted_equal', language) : '';
}
export function stepDraftHistory(e: Editor, redo: boolean): LocalizedText {
  return e.undo(redo)
    ? text('history.counts', { undo: e.history.undo.length, redo: e.history.redo.length })
    : e.compositionError;
}

export function isDraftHistoryNotice(message: LocalizedText | undefined): boolean {
  return message?.key === 'history.counts' || message?.key === 'history.no_undo' || message?.key === 'history.no_redo';
}

function exportPathPage(m: ChangeReview, language: Language, width: number, height: number, key?: string) {
  return pathInputWindow(t('history.export_path', language), m.input!, renderMessage(m.message ?? '', language),
    width, height, m.detailScroll, key);
}

function layoutReview(e: Editor, m: ChangeReview, language: Language, width: number, height: number, key?: string) {
  const confirmation = renderMessage(e.structureProposal!.confirmation!, language);
  const intro = wrapItemDetailRows(confirmation.split('\n').map(text => ({ kind: 'body', text })), width);
  const rows: EditorLine[] = [...intro, ...reviewRows(m.review, language, width)];
  const showPosition = height > 1 && rows.length > height;
  return { ...itemDetailWindow(rows, m.detailScroll, height - Number(showPosition), key), showPosition };
}

function leaveChanges(e: Editor, m: ChangeReview): 'target-changed' | null {
  if (m.targetChange && e.saveState === 'idle' && m.generation === e.mutationGeneration && m.target === targetIdentity(e.baseline)) {
    e.retainProfileDraft(m.targetChange);
    return 'target-changed';
  }
  e.changeReview = null;
  e.structureProposal = null;
  return null;
}

function targetName(current: ReadResult, language: Language): string {
  return current.configuration?.profile_name ?? t('profiles.user', language);
}

function targetPaths(current: ReadResult, language: Language): EditorLine[] {
  const configuration = current.configuration;
  if (configuration?.target.kind !== 'project') return [];
  const path = configuration.target.path;
  return [{ text: t('profiles.confirm_project', language, { path }) },
    ...(configuration.project_root && configuration.project_root !== path
      ? [{ text: t('profiles.match_root', language, { path: configuration.project_root }) }] : [])];
}

function discardPage(e: Editor, m: ChangeReview, language: Language, width: number, height: number, key?: string) {
  const target = { text: t('history.review_target', language, { name: targetName(e.baseline, language) }) };
  const back = e.shortcuts.surface === 'native' ? 'Ctrl+G' : 'Esc/Ctrl+G';
  const prompt = hintLine('history.confirm_discard', language, { enter: 'Enter', back });
  const [summary, ...full] = confirmationFacts([target], width);
  const body = [...wrapEditorLine(prompt, width), ...full, ...targetPaths(e.baseline, language).flatMap(row => wrapEditorLine(row, width))];
  const page = itemDetailWindow(body, m.detailScroll, height - 1, key);
  return { start: page.start, rows: [summary!, ...page.rows].slice(0, height) };
}

const pageKeys = new Set(['pageup', 'pagedown', 'home', 'end']);

function historyPage(e: Editor, m: ChangeReview, language: Language, width: number, height: number) {
  const tr = (key: string, params?: Record<string, unknown>) => t(key, language, params);
  const current = m.current;
  const canAdopt = current && !m.targetChange && e.canAdoptRevision(current, m.generation, m.target);
  const canChange = !m.targetChange && !e.packageLocked && e.saveState === 'idle';
  const keys = e.shortcuts;
  const action = (key: string, label: string) => hintLine('history.action', language, { key }, { label: tr(label) });
  const hints = [
    ...(!e.profileDecision ? [action(keys.hint('history', 'compare-saved'), 'history.compare')] : []),
    ...(current ? [action('Tab', 'history.direction')] : []),
    ...(canAdopt ? [action('K', 'history.adopt')] : []),
    ...(active(m).selected ? [action('Enter', 'ui.hints.details')] : []),
    action(keys.hint('history', 'export-draft'), 'history.export'),
    ...(canChange ? [action(keys.hint('history', 'discard-to-saved'), 'history.discard_reload'),
      action(keys.hint('history', 'undo'), 'ui.hints.undo'), action(keys.hint('history', 'redo'), 'ui.hints.redo')] : []),
  ];
  const help = wrapEditorHints(hints.reduce((first, second) => joinEditorLines(first, ' · ', second)), width);
  const direction = { text: tr('history.comparison.' + (e.reviewedSave && m.comparison === 0 ? 2 : m.comparison)) };
  const observed = m.targetChange?.observed ?? current;
  const targets = [
    { text: tr(m.targetChange ? 'history.draft_target' : 'history.review_target', { name: targetName(e.baseline, language) }) },
    ...(m.targetChange && observed ? [{ text: tr('history.current_target', { name: targetName(observed, language) }) }] : []),
  ];
  const targetFacts = confirmationFacts(targets, width);
  const status = m.message ? renderMessage(m.message, language) : m.targetChange ? tr('history.review_target_changed')
    : m.saveRefused ? tr('history.save_refused') : '';
  const message = status ? wrapEditorLine({ text: status }, width) : [];
  const header = [direction, ...targetFacts.slice(0, targets.length), ...message.slice(0, 1), ...help];
  const pinned = header.slice(0, Math.max(0, height - 1));
  const view = active(m);
  const changes: ChangeRow[] = view.result.changes.length
    ? reviewRows(view, language, width).map(row => ({ text: row.text, selected: row.heading && row.section === view.selected }))
    : wrapEditorLine({ text: tr('history.values_equal') }, width);
  const history = [...targetFacts.slice(targets.length), ...targetPaths(e.baseline, language)
    .flatMap(row => wrapEditorLine(row, width)), ...message.slice(1),
    ...wrapEditorLine({ text: tr('history.counts', { undo: e.history.undo.length, redo: e.history.redo.length }) }, width),
    ...(e.history.trimmed ? wrapEditorLine({ text: tr('history.trimmed') }, width) : [])];
  return { pinned, capacity: Math.max(1, height - pinned.length), rows: [...changes, ...header.slice(pinned.length), ...history] };
}

export function changesKey(e: Editor, event: TextKey, language: Language, width: number, height: number): 'changes' | 'adopted' | 'target-changed' | null {
  const m = e.changeReview!, key = event.key === 'enter' ? 'return' : event.key;
  if (event.overflow) return null;
  const command = !event.text && !event.paste && !event.meta;
  if (command && (key === 'escape' || event.ctrl && key.toLowerCase() === 'g')) {
    if (m.input) { m.input = null; m.message = null; }
    else if (m.confirm) m.confirm = false;
    else return leaveChanges(e, m);
    return null;
  }
  if (m.input) {
    if (command && !event.ctrl && key === 'return') {
      if (m.input.value.trim()) { m.effect = 'export'; return 'changes'; }
      m.message = text('ui.forms.enter_a_file_path'); m.detailScroll = 0;
    } else if (command && !event.ctrl && (key === 'pageup' || key === 'pagedown')) {
      m.detailScroll = exportPathPage(m, language, width, height, key).start;
    } else {
      const edited = inputKey(m.input.value, m.input, event, 4096);
      if (edited.state.value !== m.input.value || edited.error) {
        m.message = edited.error ? text('input.' + edited.error, { limit: 4096 }) : null;
        m.detailScroll = 0;
      }
      m.input = edited.state;
    }
    return null;
  }
  if (!command) return null;
  if (m.confirm) {
    if (!event.ctrl && key === 'return' && e.canMutateDraft()) { m.effect = 'reload'; return 'changes'; }
    if (!event.ctrl && (pageKeys.has(key) || key === 'up' || key === 'down'))
      m.detailScroll = discardPage(e, m, language, width, height, key).start;
    return null;
  }
  const action = e.shortcuts.action(m.kind === 'changes' ? 'history' : 'repair', event);
  if (action === 'close-history') return leaveChanges(e, m);
  if (action === 'accept-repair') {
    if (!e.acceptProposal()) m.message = text('history.stale');
    return null;
  }
  if (m.kind === 'structure' && e.structureProposal?.confirmation) {
    if (!event.ctrl) {
      if (key === 'return') navigateReview(m.review, key, language, width, height, null);
      m.detailScroll = layoutReview(e, m, language, width, height, key).start;
    }
    return null;
  }
  if (m.kind === 'changes') {
    if (action === 'undo' || action === 'redo') {
      if (m.targetChange) return null;
      if (e.undo(action === 'redo')) openChanges(e);
      else m.message = e.compositionError;
      return null;
    }
    if (action === 'compare-saved') { m.effect = 'read'; return 'changes'; }
    if (action === 'export-draft') {
      m.input = textInput('statusline-draft.json'); m.message = null; m.detailScroll = 0; return null;
    }
    if (action === 'discard-to-saved') {
      if (m.targetChange) return null;
      if (!e.canMutateDraft()) m.message = e.compositionError;
      else { m.confirm = true; m.detailScroll = 0; }
      return null;
    }
    if (!event.ctrl && key.toLowerCase() === 'k') {
      if (m.targetChange) return null;
      if (m.current && e.adoptRevision(m.current, m.generation, m.target)) { e.changeReview = null; return 'adopted'; }
      m.message = text('history.retry_blocked');
      return null;
    }
    if (!event.ctrl && key === 'tab' && m.current) { m.comparison = (m.comparison + 1) % 3; return null; }
    if (!event.ctrl) {
      const page = historyPage(e, m, language, width, height), view = active(m);
      if (pageKeys.has(key)) view.scroll = itemDetailWindow(page.rows, view.scroll, page.capacity, key).start;
      else navigateReview(view, key, language, width, page.capacity, null);
    }
    return null;
  }
  if (!event.ctrl) navigateReview(active(m), key, language, width, Math.max(1, height - 3), null);
  return null;
}
export function changesView(e: Editor, language: Language, width: number, height: number): ChangeRow[] {
  const m = e.changeReview!, title = t(m.kind === 'structure' ? 'history.structure' : 'history.title', language);
  if (m.input) return exportPathPage(m, language, width, height).rows;
  if (m.confirm) return discardPage(e, m, language, width, height).rows;
  if (m.kind === 'structure' && e.structureProposal?.confirmation) {
    if (m.message) return wrapItemDetailRows([{ kind: 'error', text: renderMessage(m.message, language) }], width).slice(0, height);
    const page = layoutReview(e, m, language, width, height);
    return [...page.rows, ...(page.showPosition ? [{ text: page.summary }] : [])];
  }
  if (m.kind === 'changes') {
    const page = historyPage(e, m, language, width, height);
    return [...page.pinned, ...itemDetailWindow(page.rows, active(m).scroll, page.capacity).rows];
  }
  const view = active(m), rows = reviewRows(view, language, width), capacity = Math.max(1, height - 3);
  const scroll = Math.max(0, Math.min(view.scroll, rows.length - capacity));
  const summary = t('history.repairs', language, { ids: e.structureProposal?.repairs.map(r => r.id).join(', ') ?? '' });
  const keys = e.shortcuts;
  const help = hintLine('history.structure_help', language, { accept: keys.hint('repair', 'accept-repair'), enter: 'Enter', close: keys.hint('repair', 'close-history') });
  return [{ text: title }, { text: wrapText([m.message ? renderMessage(m.message, language) : summary], width)[0] ?? '' },
    ...rows.slice(scroll, scroll + capacity).map(row => ({ text: row.text, selected: row.heading && row.section === view.selected })),
    { ...help, text: help.text + (e.history.trimmed ? ' · ' + t('history.trimmed', language) : '') }].slice(0, height);
}
export interface ReviewBackend { request<O extends Operation>(operation: O, payload?: unknown): Promise<ResultFor<O>> | ResultFor<O> }
export async function performChanges(e: Editor, backend: ReviewBackend): Promise<'target-changed' | void> {
  const m = e.changeReview, effect = m?.effect;
  if (!m || !effect) return;
  m.effect = null;
  const input = m.input;
  const permitted = () => e.changeReview === m && m.generation === e.mutationGeneration && m.target === targetIdentity(e.baseline);
  try {
    if (!permitted()) { m.message = text('history.stale'); return; }
    if (effect === 'export') {
      if (!input) return;
      await backend.request('export', { draft: clone(e.draft), path: input.value, overwrite: false });
      if (permitted() && m.input === input) { m.input = null; m.message = text('history.exported'); }
      return;
    }
    if (e.profileDecision) { m.confirm = false; m.message = text('profiles.resolve_before_save'); return; }
    const current = await backend.request('read', e.baseline.configuration ? { target: e.baseline.configuration.target } : {});
    if (!permitted()) { m.message = text('history.stale'); return; }
    m.targetChange = e.saveState === 'idle' ? changedProjectDecision(e, current) : null;
    if (effect === 'reload') {
      if (m.targetChange) return leaveChanges(e, m) ?? undefined;
      if (!e.canMutateDraft()) { m.message = e.compositionError; return; }
      e.committed(current); e.changeReview = null; return;
    }
    m.current = clone(current); m.external = createReview({ draft: clone(current.draft), changes: differences(e.baseline.draft, current.draft) });
    m.replacement = createReview({ draft: clone(e.draft), changes: differences(current.draft, e.draft) });
    m.comparison = 1; m.message = null;
  } catch (error) {
    if (e.changeReview === m && (effect !== 'export' || m.input === input)) {
      if (effect === 'read') {
        m.current = m.external = m.replacement = null;
        m.comparison = 0;
      }
      m.message = fileActionFailure(error); m.detailScroll = 0;
    }
  }
}
