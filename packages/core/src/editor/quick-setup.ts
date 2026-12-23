import type { Draft, Scope } from '../contracts/ui.js';
import { text, type LocalizedText } from '../i18n/messages.js';
import { targetIdentity } from './change-review.js';
import { copyDraft, sameDraft, type Editor } from './draft.js';
import { saveProfileCopy } from './profile-manager.js';
import { appearanceControls, isAppearanceField, adjustQuickAppearance, applyQuickAppearance, type QuickAppearance } from './quick-appearance.js';
import { QUICK_ORDER, nextGroup } from './quick-catalog.js';
import { quickLayout, type QuickViewport } from './quick-view.js';

export { QUICK_GROUPS, QUICK_ORDER } from './quick-catalog.js';
export { quickContext, quickHeading, quickView, type QuickViewport } from './quick-view.js';

type Step = 'scenario' | 'appearance' | 'review';
export interface QuickSetup {
  base: Draft;
  /** Untouched expansion of the currently highlighted ID, before manual adjustments. */
  original: Draft | null;
  candidate: Draft;
  adjustments: QuickAppearance;
  step: Step;
  selected: number;
  preset: string;
  request: number;
  load: 'pending' | 'ready' | 'error';
  stale?: boolean;
  intent: Exclude<Step, 'scenario'> | null;
  compare: boolean;
  previewScope: Scope;
  detailScroll: number;
  owner?: { generation: number; target: string; revision: string };
}

export function openQuick(draft: Draft, preset = QUICK_ORDER[0]!): QuickSetup {
  const selected = Math.max(0, QUICK_ORDER.indexOf(preset));
  const base = copyDraft(draft);
  return {
    base, candidate: base, original: null, adjustments: {}, step: 'scenario', selected, preset: QUICK_ORDER[selected]!,
    request: 0, load: 'pending', intent: null, compare: false, previewScope: 'main', detailScroll: 0,
  };
}

function firstPreviewRow(editor: Editor): void {
  delete editor.previewOffsets['quick:main'];
  delete editor.previewOffsets['quick:subagent'];
}

export function openEditorQuick(editor: Editor): QuickSetup {
  firstPreviewRow(editor);
  return { ...openQuick(editor.draft), owner: {
    generation: editor.mutationGeneration, target: targetIdentity(editor.baseline), revision: editor.baseline.revision,
  } };
}

/** A pre-existing preview shortcut, including an old custom binding, always wins. */
export function quickKeys(editor: Editor) {
  const free = (key: string) => !editor.shortcuts.action('quick', { key });
  return { appearance: [...'AETFBS'].find(free)!, compare: [...'CDOPIM'].find(free)! };
}

function select(quick: QuickSetup, index: number): void {
  if (index === quick.selected && quick.load !== 'error') return;
  quick.selected = index;
  quick.preset = QUICK_ORDER[index]!;
  quick.request++;
  quick.load = 'pending';
  quick.intent = null;
  quick.compare = false;
  quick.original = null;
  quick.candidate = quick.base;
  quick.detailScroll = 0;
}

function enter(quick: QuickSetup, step: Step): void {
  quick.step = step;
  quick.selected = step === 'scenario' ? QUICK_ORDER.indexOf(quick.preset) : 0;
  quick.intent = null;
  quick.compare = false;
  quick.detailScroll = 0;
}

function refreshAppearance(quick: QuickSetup): void {
  quick.candidate = applyQuickAppearance(quick.original!, quick.adjustments, quick.preset);
}

/** Adapters verify the live modal identity. The request number also distinguishes A → B → A. */
export function receivePreset(quick: QuickSetup, draft: Draft, request = quick.request): void {
  if (request !== quick.request || quick.load !== 'pending') return;
  quick.original = copyDraft(draft);
  quick.load = 'ready';
  refreshAppearance(quick);
  if (quick.intent) enter(quick, quick.intent);
}

export function failPreset(quick: QuickSetup, request = quick.request): void {
  if (request !== quick.request || quick.load !== 'pending') return;
  quick.load = 'error';
  quick.intent = null;
}

export function quickPreviewDraft(quick: QuickSetup): Draft {
  return quick.compare ? quick.base : quick.candidate;
}

export function presetDraftResult(editor: Editor, preset: LocalizedText, changed: boolean, save: string): LocalizedText {
  if (editor.profileDecision) return text(changed ? 'preset.staged_choose_target' : 'preset.same_choose_target', { preset, save });
  if (editor.modified) return text(changed ? 'preset.staged' : 'preset.same_pending', { preset, save });
  return text(changed ? 'preset.matches_saved' : 'preset.same', { preset });
}

function appearanceSelection(quick: QuickSetup) {
  return appearanceControls(quick.preset, quick.candidate.display)[quick.selected]!;
}

export function quickAdjusts(quick: QuickSetup): boolean {
  return quick.step === 'appearance' && isAppearanceField(appearanceSelection(quick));
}

export function quickAction(quick: QuickSetup): string {
  if (quick.step === 'scenario') {
    if (quick.stale) return 'ui.hints.close';
    if (quick.compare) return 'quick.candidate';
    if (quick.load === 'error') return 'quick.retry';
    return quick.load === 'pending' ? 'quick.wait' : 'quick.choose';
  }
  if (quick.step === 'appearance') {
    const control = appearanceSelection(quick);
    if (isAppearanceField(control)) return 'ui.hints.adjust';
    return control === 'combine' ? 'ui.hints.apply' : 'quick.' + control;
  }
  return ['quick.fine_tune', 'quick.save', 'quick.copy', 'quick.back'][quick.selected]!;
}

function browse(quick: QuickSetup, key: string): void {
  if (key === 'left' || key === 'right') {
    select(quick, QUICK_ORDER.indexOf(nextGroup(quick.preset, key === 'left' ? -1 : 1)));
  } else if (key === 'c' || key === 'C' || key === 'return' && quick.compare) {
    quick.compare = !quick.compare;
    quick.intent = null;
    quick.detailScroll = 0;
  } else if (key === 'return' || key === 'a' || key === 'A') {
    if (quick.load === 'error') { select(quick, quick.selected); return; }
    const step = key === 'return' ? 'review' : 'appearance';
    quick.compare = false;
    if (quick.load === 'pending') quick.intent = step;
    else enter(quick, step);
  }
}

export function quickKey(quick: QuickSetup, key: string, viewport?: QuickViewport): 'accept' | 'save' | 'copy' | 'cancel' | null {
  if (key === 'escape' || key === 'cancel') return 'cancel';
  if (quick.stale) return key === 'return' || key === 'backspace' ? 'cancel' : null;
  if (key === 'pageup' || key === 'pagedown') {
    if (viewport) {
      const { offset, capacity, last } = quickLayout(quick, viewport);
      quick.detailScroll = Math.max(0, Math.min(last, offset + (key === 'pageup' ? -capacity : capacity)));
    }
    return null;
  }
  if (key === 'tab') { quick.previewScope = quick.previewScope === 'main' ? 'subagent' : 'main'; return null; }
  if (key === 'backspace') {
    if (quick.step === 'scenario' && !quick.compare) return 'cancel';
    enter(quick, 'scenario');
  } else if (['up','down','home','end'].includes(key)) {
    const last = quick.step === 'scenario' ? QUICK_ORDER.length - 1 :
      quick.step === 'appearance' ? appearanceControls(quick.preset, quick.candidate.display).length - 1 : 3;
    const selected = key === 'home' ? 0 : key === 'end' ? last : Math.max(0, Math.min(last, quick.selected + (key === 'up' ? -1 : 1)));
    if (quick.step === 'scenario') select(quick, selected);
    else quick.selected = selected;
    quick.detailScroll = 0;
  } else if (quick.step === 'scenario') {
    browse(quick, key);
  } else if (quick.load === 'ready' && key === 'return' && quick.step === 'review') {
    if (quick.selected < 3) return (['accept', 'save', 'copy'] as const)[quick.selected]!;
    enter(quick, 'scenario');
  } else if (quick.step === 'appearance' && ['left', 'right', 'return'].includes(key)) {
    const control = appearanceSelection(quick);
    if (isAppearanceField(control)) {
      Object.assign(quick.adjustments, adjustQuickAppearance(quick.candidate.display, control, key === 'left' ? -1 : 1));
    } else if (key !== 'return') return null;
    else if (control === 'back') { enter(quick, 'scenario'); return null; }
    else if (control === 'reset') {
      quick.adjustments = {};
    } else {
      quick.adjustments = { ...quick.adjustments, powerline_glyph: 'powerline', color_mode: 'continuous', disableSchemeGradient: true };
    }
    refreshAppearance(quick);
    if (control === 'reset') quick.selected = appearanceControls(quick.preset, quick.candidate.display).indexOf('reset');
    quick.detailScroll = 0;
  }
  return null;
}

export function controlQuick(editor: Editor, key: string, viewport?: QuickViewport): 'save' | 'profiles' | 'accepted' | null {
  const quick = editor.quick;
  if (!quick) return null;
  if (!editor.canMutateDraft() && !['cancel','escape','tab','up','down','home','end','pageup','pagedown'].includes(key)) return null;
  if (quick.step === 'scenario' && key.length === 1) {
    const keys = quickKeys(editor);
    key = key.toUpperCase() === keys.appearance ? 'a' : key.toUpperCase() === keys.compare ? 'c' : '';
  }
  const { request, compare, candidate } = quick;
  const effect = quickKey(quick, key, viewport);
  if (quick.request !== request || quick.compare !== compare || quick.candidate !== candidate) firstPreviewRow(editor);
  if (effect === 'cancel') { editor.quick = null; return null; }
  if (!effect || quick.load !== 'ready') return null;
  const owner = quick.owner;
  if (!sameDraft(editor.draft, quick.base) || owner && (!editor.canMutateDraft(owner.generation) ||
      owner.revision !== editor.baseline.revision || owner.target !== targetIdentity(editor.baseline))) {
    enter(quick, 'scenario');
    quick.stale = true;
    quick.load = 'error';
    return null;
  }
  if (effect === 'copy') {
    saveProfileCopy(editor, quick.candidate.display, quick.preset);
    editor.quick = null;
    return 'profiles';
  }
  if (sameDraft(editor.draft, quick.candidate) || editor.replaceDraft(quick.candidate)) {
    editor.quick = null;
    return effect === 'save' ? 'save' : 'accepted';
  }
  return null;
}
