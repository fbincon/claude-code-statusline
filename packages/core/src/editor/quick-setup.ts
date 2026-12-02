import type { Editor } from './draft.js';
import type { Draft, Scope } from '../contracts/ui.js';
import { THEME_VALUES, PALETTE_VALUES, SEPARATORSTYLE_VALUES, PRESETS } from '../contracts/ui.js';
import { copyDraft, sameDraft } from './draft.js';
import { t, text, type Language, type LocalizedText } from '../i18n/messages.js';
import { saveProfileCopy } from './profile-manager.js';
import { hintLine, prependLine, wrapEditorLine, type EditorLine } from './hints.js';
import { displayWidth } from '../unicode/index.js';

const nextIndex = 4;
const reviewActions = ['quick.fine_tune', 'quick.save', 'quick.copy', 'quick.back'] as const;
type QuickRow = EditorLine & { selected: boolean };
export interface QuickViewport {
  language: Language;
  width: number;
  height: number;
  sharedProjects?: readonly string[];
}

export interface QuickSetup {
  base: Draft;
  candidate: Draft;
  step: 'scenario' | 'appearance' | 'review';
  selected: number;
  preset: string;
  previewScope: Scope;
  detailScroll: number;
}
export function openQuick(draft: Draft, preset = 'developer'): QuickSetup {
  return {base:copyDraft(draft),candidate:copyDraft(draft),step:'scenario',selected:Math.max(0, PRESETS.findIndex(p=>p.id===preset)),preset,previewScope:'main',detailScroll:0};
}
export function receivePreset(quick: QuickSetup, draft: Draft): void {
  quick.candidate = copyDraft(draft); quick.step = 'appearance'; quick.selected = 0; quick.detailScroll = 0;
}

export function quickPreviewDraft(quick: QuickSetup): Draft {
  return quick.step === 'scenario' ? quick.base : quick.candidate;
}

export function quickHeading(quick: QuickSetup, language: Language, width?: number): string {
  if (quick.step === 'scenario') return '';
  const preset = t('quick.purpose.' + quick.preset, language);
  const heading = t('quick.candidate_heading', language, { preset });
  return width !== undefined && displayWidth(heading) > width
    ? t('preview.subject.preset.short', language) + ' · ' + preset
    : heading;
}

export function presetDraftResult(editor: Editor, preset: LocalizedText, changed: boolean, save: string): LocalizedText {
  if (editor.profileDecision) return text(changed ? 'preset.staged_choose_target' : 'preset.same_choose_target', { preset, save });
  if (editor.modified) return text(changed ? 'preset.staged' : 'preset.same_pending', { preset, save });
  return text(changed ? 'preset.matches_saved' : 'preset.same', { preset });
}

export function expandPresetDraft(editor: Editor, candidate: Draft, save: () => string): LocalizedText {
  const changed = !sameDraft(editor.draft, candidate);
  if (changed && !editor.replaceDraft(candidate)) return editor.compositionError;
  return presetDraftResult(editor, text('presets.' + editor.preset), changed, save());
}

export function quickAdjusts(quick: QuickSetup): boolean {
  return quick.step === 'appearance' && quick.selected < nextIndex;
}

export function quickAction(quick: QuickSetup): string {
  if (quick.step === 'scenario') return 'quick.choose';
  if (quick.step === 'appearance') return quickAdjusts(quick) ? 'ui.hints.adjust' : 'quick.next';
  return reviewActions[quick.selected]!;
}

export function quickKey(quick: QuickSetup, key: string, viewport?: QuickViewport): 'preset' | 'accept' | 'save' | 'copy' | 'cancel' | null {
  const count = quick.step === 'scenario' ? PRESETS.length : quick.step === 'appearance' ? nextIndex + 1 : reviewActions.length;
  if (key === 'escape' || key === 'cancel') return 'cancel';
  if (key === 'pageup' || key === 'pagedown') {
    if (viewport) {
      const { offset, capacity, last } = quickLayout(quick, viewport);
      quick.detailScroll = Math.max(0, Math.min(last, offset + (key === 'pageup' ? -capacity : capacity)));
    }
    return null;
  }
  if (key === 'tab') { quick.previewScope = quick.previewScope === 'main' ? 'subagent' : 'main'; return null; }
  if (key === 'backspace' || quick.step === 'review' && quick.selected === 3 && key === 'return') {
    if (quick.step === 'scenario') return 'cancel';
    quick.step = quick.step === 'review' ? 'appearance' : 'scenario';
    quick.selected = quick.step === 'scenario' ? Math.max(0, PRESETS.findIndex(p => p.id === quick.preset)) : 0;
    quick.detailScroll = 0; return null;
  }
  if (key === 'up' || key === 'down' || key === 'home' || key === 'end') {
    quick.selected = key === 'home' ? 0 : key === 'end' ? count - 1 : Math.max(0,Math.min(count-1,quick.selected+(key==='up'?-1:1)));
    quick.detailScroll = 0; return null;
  }
  if (quick.step === 'scenario' && key === 'return') { quick.preset = PRESETS[quick.selected]!.id; return 'preset'; }
  if (quick.step === 'review' && key === 'return') return quick.selected === 0 ? 'accept' : quick.selected === 1 ? 'save' : 'copy';
  if (quick.step !== 'appearance' || !['left','right','return'].includes(key)) return null;
  const d = quick.candidate.display, delta = key === 'left' ? -1 : 1;
  const cycle = <T>(values: readonly T[], value: T): T => values[(values.indexOf(value)+delta+values.length)%values.length]!;
  if (quick.selected === 0) d.theme = cycle(THEME_VALUES,d.theme);
  if (quick.selected === 1) d.use_colors = !d.use_colors;
  if (quick.selected === 2) d.palette = cycle(PALETTE_VALUES,d.palette);
  if (quick.selected === 3) d.separator_style = cycle(SEPARATORSTYLE_VALUES,d.separator_style);
  if (quick.selected === nextIndex && key === 'return') { quick.step='review'; quick.selected=0; quick.detailScroll=0; }
  return null;
}
/** Both adapters use the same menu, selection window and scrollable requirement text. */
export function quickSampleHelp(language: Language): EditorLine {
  return hintLine('quick.sample', language, { tab: 'Tab', page: 'PgUp/PgDn' });
}

export function quickNextHelp(language: Language): EditorLine {
  return hintLine('quick.next-with-keys', language, { end: 'End', enter: 'Enter' }, { action: t('quick.next', language) });
}

function quickLayout(quick: QuickSetup, { language, width, height, sharedProjects = [] }: QuickViewport) {
  const tr = (key:string,params:Record<string,unknown>={}) => t(key,language,params);
  const preset = PRESETS.find(p=>p.id === (quick.step === 'scenario' ? PRESETS[quick.selected]!.id : quick.preset))!;
  const d=quickPreviewDraft(quick).display;
  const rows = quick.step === 'scenario' ? PRESETS.map(p=>(p.example ? tr('quick.example')+': ' : '')+tr('quick.purpose.'+p.id))
    : quick.step === 'appearance' ? [
      tr('fields.global.theme.label')+': '+tr('values.'+d.theme),
      tr('settings.colors')+': '+tr('values.'+(d.use_colors?'on':'off')),
      tr('settings.palette')+': '+d.palette,
      tr('settings.separator-style')+': '+tr('values.'+d.separator_style), tr('quick.next'),
    ] : reviewActions.map(key => tr(key));
  const projects = quick.step === 'review' && quick.selected === 1 && sharedProjects.length
    ? [tr('profiles.shared', { count: sharedProjects.length }), ...sharedProjects] : [];
  const heading = quickHeading(quick, language, width);
  const pinHeading = !!heading && height >= 3;
  const bodyHeight = height - Number(pinHeading);
  const paragraphs: EditorLine[] = [...projects.map(text => ({ text })), { text: tr(preset.requirements_key) }, quickSampleHelp(language)];
  if (!d.subagents.enabled && ['multi-agent', 'agent-focus', 'agent-workbench'].includes(preset.id)) paragraphs.push({ text: tr('quick.subagents_off') });
  if (quick.step === 'review') paragraphs.push({ text: tr('quick.replace') });
  const headingRows = pinHeading ? wrapEditorLine({ text: heading }, width) : [];
  // Keep the first line visible and allow long names to be read in full.
  if (headingRows.length > 1) paragraphs.unshift(...headingRows.slice(1));
  if (heading && !pinHeading) paragraphs.push({ text: tr(preset.purpose_key) });
  const detail = paragraphs.flatMap(line => wrapEditorLine(line, width));
  const pinNext = quick.step === 'appearance' && bodyHeight >= 3;
  const menuRows = pinNext ? rows.slice(0, nextIndex) : rows;
  const menuHeight = Math.max(1, Math.min(menuRows.length, Math.floor(bodyHeight / 2), bodyHeight - 1 - Number(pinNext)));
  const current = Math.min(quick.selected, menuRows.length - 1);
  const start = Math.max(0, Math.min(current, menuRows.length - menuHeight, current - menuHeight + 1));
  const menu: QuickRow[] = menuRows.slice(start, start + menuHeight).map((text, index) => {
    const selected = start + index === quick.selected;
    return { text: (selected ? '› ' : '  ') + text, selected };
  });
  if (pinNext) {
    const selected = quick.selected === nextIndex;
    menu.push(selected ? { text: '› ' + rows[nextIndex], selected } : { ...prependLine('  ', quickNextHelp(language)), selected });
  }
  if (pinHeading) menu.unshift({ ...headingRows[0]!, selected: false });
  const capacity = Math.max(0, height - menu.length);
  const last = Math.max(0, detail.length - capacity);
  const offset = Math.min(quick.detailScroll, last);
  return { menu, detail, capacity, last, offset };
}

export function quickView(quick: QuickSetup, language: Language, width: number, height: number, sharedProjects?: readonly string[]): QuickRow[] {
  const { menu, detail, offset, capacity } = quickLayout(quick, { language, width, height, sharedProjects });
  return [...menu, ...detail.slice(offset, offset + capacity).map(line => ({ ...line, selected: false }))];
}

export function controlQuick(editor: Editor, key: string, viewport?: QuickViewport): 'transfer' | 'save' | 'profiles' | 'accepted' | null {
  const quick = editor.quick;
  if (!quick) return null;
  if (!editor.canMutateDraft() && !['cancel','escape','tab','up','down','home','end','pageup','pagedown'].includes(key)) return null;
  const effect = quickKey(quick,key,viewport);
  if (effect === 'cancel') editor.quick = null;
  if (effect === 'preset') { editor.pendingTransfer='preset'; return 'transfer'; }
  if (effect === 'copy') { saveProfileCopy(editor, quick.candidate.display, quick.preset); editor.quick=null; return 'profiles'; }
  if ((effect === 'accept' || effect === 'save') && (sameDraft(editor.draft, quick.candidate) || editor.replaceDraft(quick.candidate))) {
    editor.quick = null;
    return effect === 'save' ? 'save' : 'accepted';
  }
  return null;
}
