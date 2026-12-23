import type { Draft } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import type { Editor } from './draft.js';
import { semantic } from './history.js';
import { gradientName, GRADIENT_PRESETS } from './gradients.js';
import { iconModeLabel } from './forms.js';
import { wrapEditorLine, type EditorLine } from './hints.js';
import { differences, SECTIONS } from './import-differences.js';
import { targetLabel } from './profile-manager.js';
import { appearanceControls, isAppearanceField } from './quick-appearance.js';
import { QUICK_GROUPS, QUICK_ORDER, quickGroup } from './quick-catalog.js';
import type { QuickSetup } from './quick-setup.js';

type QuickRow = EditorLine & { selected: boolean; kind?: 'heading' | 'detail' };
interface QuickContext {
  target: string;
  fullTarget: string;
  saveAction: string;
  pending: boolean;
  saved: Draft | null;
  sharedProjects?: readonly string[];
}

export interface QuickViewport extends Partial<QuickContext> {
  language: Language;
  width: number;
  height: number;
}

export function quickContext(editor: Editor, language: Language, surface: 'native' | 'terminal'): QuickContext {
  const detached = editor.profileDecision;
  const target = detached ? t('profiles.detached_compact', language, { name: detached.name })
    : editor.baseline.configuration?.profile_name ?? t('profiles.user', language);
  return {
    target, fullTarget: targetLabel(editor, language), pending: editor.modified, saved: detached ? null : editor.baseline.draft,
    sharedProjects: detached ? [] : editor.baseline.configuration?.shared_projects,
    saveAction: detached ? t('quick.fine_tune', language) + ' → ' + t('quick.choose_target', language)
      : t(surface === 'native' ? 'quick.save_stay' : 'quick.save_exit', language),
  };
}

function status(quick: QuickSetup, language: Language): string {
  if (quick.stale) return t('history.stale', language);
  if (quick.compare) return t('preview.subject.opening-draft.short', language);
  if (quick.load === 'error') return t('quick.failed', language);
  return t(quick.load === 'pending' ? 'quick.wait' : 'quick.only', language);
}

export function quickHeading(quick: QuickSetup, language: Language, width?: number): string {
  const name = t('presets.' + quick.preset, language);
  const heading = name + ' · ' + status(quick, language);
  return width !== undefined && displayWidth(heading) > width ? name : heading;
}

function glyphLabel(d: Draft['display'], language: Language): string {
  return d.powerline_glyph === 'ascii' ? 'ASCII' : t('quick.powerline.solid', language);
}

function description(quick: QuickSetup, language: Language): string {
  const d = quick.candidate.display;
  const parts = [t('values.' + d.theme, language), t('values.' + d.separator_style, language)];
  if (d.separator_style === 'powerline') {
    if (d.powerline.separator === 'arrow' || d.powerline.separator === 'slash') parts.push(glyphLabel(d, language));
    parts.push(t('values.' + d.powerline.color_mode, language));
    const name = gradientName(d.powerline.row_background_gradient);
    if (name === 'off') parts.push(t('quick.powerline.gradient_off', language));
    else parts.push(t(Object.hasOwn(GRADIENT_PRESETS, name) ? 'gradients.preset.' + name :
      'fields.global.powerline.row_background_gradient.label', language));
  }
  if (!d.use_colors) parts.push(t('ui.drawing.colors_off', language));
  if (Object.keys(quick.adjustments).length) parts.push(t('quick.custom', language));
  return parts.join(' · ');
}

/** Include the effective gradient even when both the opening draft and the result omit it. */
export function quickAppearanceReview(q: QuickSetup, language: Language): string[] {
  const d = q.candidate.display;
  const details = [description(q, language)];
  if (d.use_colors && d.powerline_glyph === 'powerline' && appearanceControls(q.preset, d).includes('powerline_glyph'))
    details.push(t('quick.powerline.font', language));
  if (d.formatting.icons !== 'legacy' || q.adjustments.icons !== undefined)
    details.push(t('icons.summary', language, { value: iconModeLabel(d.formatting.icons, language) }));
  return details;
}

const fieldLabels = {
  theme: 'fields.global.theme.label', use_colors: 'settings.colors', palette: 'settings.palette',
  separator_style: 'settings.separator-style', powerline_glyph: 'quick.powerline.glyph', color_mode: 'quick.powerline.colors',
  icons: 'fields.global.formatting.icons.label',
};

function appearanceMenu(quick: QuickSetup, language: Language): string[] {
  const d = quick.candidate.display;
  return appearanceControls(quick.preset, d).map(key => {
    if (!isAppearanceField(key)) return t(key === 'combine' ? 'quick.powerline.apply' : 'quick.' + key, language);
    const value = key === 'color_mode' ? d.powerline.color_mode : key === 'icons' ? d.formatting.icons : d[key];
    const label = key === 'powerline_glyph' ? glyphLabel(d, language) :
      key === 'icons' ? iconModeLabel(d.formatting.icons, language) :
        t('values.' + (typeof value === 'boolean' ? value ? 'on' : 'off' : value), language);
    const manual = Object.hasOwn(quick.adjustments, key) ? ' · ' + t('quick.custom', language) : '';
    return t(fieldLabels[key], language) + ': ' + label + manual;
  });
}

function appearanceDetails(q: QuickSetup, language: Language): string[] {
  const d = q.candidate.display;
  const control = appearanceControls(q.preset, d)[q.selected];
  const lines: string[] = [];
  if (control === 'combine') {
    lines.push(t(d.powerline.row_background_gradient ? 'quick.powerline.disable_gradient' : 'quick.powerline.gradient_off', language));
  }
  if (control === 'combine' || control === 'powerline_glyph') {
    lines.push(t('quick.powerline.font', language), t('quick.powerline.fallback', language));
  }
  if (control === 'color_mode' && d.powerline.row_background_gradient) lines.push(t('quick.powerline.gradient', language));
  if (control === 'icons') lines.push(t('icons.mode-help', language));
  return lines;
}

/** Keep the decision and its consequence within the smallest usable detail window. */
function reviewDetails(q: QuickSetup, v: QuickViewport): string[] {
  const { language, saved, sharedProjects = [] } = v;
  const tr = (key: string) => t(key, language);
  const changes = differences(q.base, q.candidate);
  const sameSaved = saved && semantic(saved) === semantic(q.candidate);
  const result: string[] = [];
  if (q.selected === 2) result.push(tr('quick.copy_note'));
  else if (q.selected === 1) {
    if (saved === null && changes.length) result.push(tr('quick.stage_note'));
    if (sharedProjects.length) result.push(t('profiles.shared', language, { count: sharedProjects.length }));
    if (saved && semantic(q.candidate.host) !== semantic(saved.host)) result.push(tr('quick.host'));
  } else if (q.selected === 0 && changes.length && !sameSaved) result.push(tr('quick.stage_note'));
  if (!changes.length) result.push(tr('quick.same'));
  if (sameSaved) result.push(tr('quick.saved'));
  if (changes.length) {
    const enabled = (rows: Draft['display']['instances']) => rows.filter(item => item.enabled).length;
    const from = q.base.display, to = q.candidate.display;
    result.push([tr('review.sections.main') + ' ' + enabled(from.instances) + ' → ' + enabled(to.instances),
      tr('review.sections.subagent') + ' ' + enabled(from.subagents.instances) + ' → ' + enabled(to.subagents.instances)]
      .join(' · '));
    if (q.selected < 2) result.push(tr('quick.replace'));
    const [appearance, ...notes] = quickAppearanceReview(q, language);
    result.push([tr('values.' + from.theme), tr('values.' + from.separator_style)].join(' / ') + ' → ' + appearance, ...notes);
    const counts = SECTIONS.flatMap(section => {
      const n = changes.filter(change => change.section === section).length;
      return n ? [tr('review.sections.' + section) + ' ' + n] : [];
    });
    result.push(tr('quick.changed') + ' · ' + counts.join(' · '));
  }
  if (v.fullTarget && v.fullTarget !== v.target) result.push(v.fullTarget);
  if (q.selected === 1) result.push(...sharedProjects);
  return result;
}

function browserMenu(q: QuickSetup, language: Language, width: number): string[] {
  const group = quickGroup(q.preset);
  const names = group.ids.map(id => t('presets.' + id, language));
  const padding = Math.max(...names.map(displayWidth)) + 3;
  return names.map((name, i) => {
    const purpose = t('quick.purpose.' + group.ids[i], language);
    return width - padding >= 16 ? name + ' '.repeat(padding - displayWidth(name)) + clip(purpose, width - padding) : name;
  });
}

export function quickLayout(q: QuickSetup, v: QuickViewport) {
  const { language, width, height } = v;
  const tr = (key: string) => t(key, language);
  const browsing = q.step === 'scenario', reviewing = q.step === 'review';
  const group = quickGroup(q.preset);
  const selected = browsing ? group.ids.findIndex(id => id === q.preset) : q.selected;
  const names = browsing ? browserMenu(q, language, width - 2) : reviewing ?
    [tr('quick.fine_tune'), v.saveAction ?? tr('quick.save'), tr('quick.copy'), tr('quick.back')] : appearanceMenu(q, language);
  const position = (QUICK_ORDER.indexOf(q.preset) + 1) + '/' + QUICK_ORDER.length;
  const heading = browsing ? position + ' · ' + tr('quick.group.' + group.id) : quickHeading(q, language);
  const headers: string[] = [];
  if (height >= 3 && browsing) {
    const groups = QUICK_GROUPS.map(item => {
      const label = tr('quick.group.' + item.id);
      return group === item ? '[' + label + ']' : label;
    }).join('  ');
    const suffix = ' · ' + status(q, language);
    headers.push([position + ' · ' + groups + suffix, heading + suffix].find(line => displayWidth(line) <= width) ?? heading);
  } else if (height >= 3) headers.push(heading);
  const draftStatus = tr(v.pending ? 'quick.pending' : 'quick.clean');
  const destination = v.saved === null ? v.target ?? '' : tr('quick.target') + ' ' + v.target;
  const target = v.target ? [destination, draftStatus].join(' · ') : '';
  if (target && height >= 6) {
    const left = width - displayWidth(draftStatus) - 3;
    headers.push(left > 8 ? clip(destination, left) + ' · ' + draftStatus : draftStatus);
  }
  const menu: QuickRow[] = headers.map(text => ({ text: clip(text, width), selected: false, kind: 'heading' }));
  const available = Math.max(1, height - menu.length);
  const menuHeight = Math.min(names.length, Math.max(1, available - (available >= 5 ? 2 : 1)));
  const start = Math.max(0, Math.min(names.length - menuHeight, selected - Math.floor(menuHeight / 2)));
  for (let index = start; index < start + menuHeight; index++) {
    const active = index === selected;
    menu.push({ text: (active ? '› ' : '  ') + clip(names[index]!, Math.max(0, width - 2)), selected: active });
  }
  const capacity = Math.max(0, height - menu.length);
  const texts: string[] = [];
  if (reviewing) texts.push(...reviewDetails(q, v));
  if (q.step === 'appearance') texts.push(...appearanceDetails(q, language));
  if (browsing) {
    const purpose = tr('quick.purpose.' + q.preset);
    if (!names[selected]!.includes(purpose)) texts.push(purpose);
    if (q.load === 'ready' && !q.compare) {
      texts.push(description(q, language));
      const d = q.candidate.display;
      if (d.powerline_glyph === 'ascii' && appearanceControls(q.preset, d).includes('combine'))
        texts.push(tr('quick.appearance') + ' → ' + tr('quick.powerline.apply'));
    }
  }
  if (!headers[0]?.includes(status(q, language))) texts.push(status(q, language));
  if (target && (headers.length < 2 || headers[1] !== target)) texts.push(target);
  if (displayWidth(names[selected]!) > width - 2) texts.push(names[selected]!);
  if (!browsing && !headers[0]?.includes(tr('presets.' + q.preset))) texts.push(tr('presets.' + q.preset));
  if (!q.base.display.subagents.enabled && (group.id === 'agents' || q.preset === 'multi-agent' || q.previewScope === 'subagent'))
    texts.push(tr('quick.subagents_off'));
  texts.push(tr('quick.requirements.' + q.preset));
  const detail = texts.flatMap(text => wrapEditorLine({ text }, width));
  // Show what a sample may hide (for example an unobserved or lower-priority component).
  if (browsing && q.load === 'ready' && !q.compare && capacity - detail.length >= 2) {
    const d = q.candidate.display;
    const contents = (['main', 'subagent'] as const).flatMap(scope => {
      const instances = scope === 'main' ? d.instances : d.subagents.instances;
      const labels = instances.filter(item => item.enabled).map(item => tr('items.' + scope + '.' + item.type_id + '.label'));
      return wrapEditorLine({ text: tr('review.sections.' + scope) + ' · ' + labels.join(' · ') }, width);
    });
    if (contents.length <= capacity - detail.length) detail.push(...contents);
  }
  const last = Math.max(0, detail.length - capacity);
  const offset = Math.min(q.detailScroll, last);
  return { menu, detail, capacity, last, offset };
}

export function quickView(quick: QuickSetup, language: Language, width: number, height: number, context?: QuickContext): QuickRow[] {
  if (width <= 0 || height <= 0) return [];
  const { menu, detail, offset, capacity } = quickLayout(quick, {
    language, width, height, ...context,
  });
  return [...menu, ...detail.slice(offset, offset + capacity).map(line => ({ ...line, kind: 'detail' as const, selected: false }))];
}
