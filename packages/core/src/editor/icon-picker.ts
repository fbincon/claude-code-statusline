import type { Draft, PreviewResult, Scope } from '../contracts/ui.js';
import { t, text, type Language, type LocalizedText } from '../i18n/messages.js';
import { iconChoices, iconNameKey } from '../icons.js';
import { clip, displayWidth } from '../unicode/index.js';
import { targetIdentity } from './change-review.js';
import { copyDraft, type Editor } from './draft.js';
import type { EditorLine } from './hints.js';
import { compactInstanceName, nodes } from './instances.js';
import { applyPreviewShortcut } from './preview-settings.js';
import type { TextKey } from './text-input.js';

export const CHOOSE_ICON = 'choose-icon';

export interface IconPicker {
  scope: Scope;
  id: string;
  generation: number;
  revision: string;
  target: string;
  values: readonly (string | null)[];
  cursor: number;
}

export function iconPickerAvailable(editor: Editor): boolean {
  const detail = editor.detail;
  if (!detail || editor.adding) return false;
  const node = editor.instance(detail.scope, detail.id);
  return !!node && iconChoices(detail.scope, node.type_id).length > 0;
}

export function openIconPicker(editor: Editor): boolean {
  if (!editor.inDraftView || !iconPickerAvailable(editor) || !editor.canMutateDraft()) return false;
  const { scope, id } = editor.detail!;
  const node = editor.instance(scope, id)!;
  const values = [null, ...iconChoices(scope, node.type_id), ''];
  const selected = values.indexOf(node.options.icon);
  editor.iconPicker = { scope, id, values, cursor: selected < 0 ? values.length : selected,
    generation: editor.mutationGeneration, revision: editor.baseline.revision, target: targetIdentity(editor.baseline) };
  delete editor.previewOffsets[`icon-picker:${scope}`];
  return true;
}

function ownsIconPicker(editor: Editor, picker: IconPicker): boolean {
  return editor.mutationGeneration === picker.generation && editor.baseline.revision === picker.revision &&
    targetIdentity(editor.baseline) === picker.target &&
    editor.detail?.scope === picker.scope && editor.detail.id === picker.id;
}

export function iconPickerDraft(editor: Editor): Draft {
  const picker = editor.iconPicker;
  if (!picker || !ownsIconPicker(editor, picker)) return editor.draft;
  const value = picker.values[picker.cursor];
  if (value === undefined || editor.instance(picker.scope, picker.id)?.options.icon === value) return editor.draft;
  const draft = copyDraft(editor.draft);
  const node = nodes(draft, picker.scope).find(node => node.id === picker.id);
  if (!node) return editor.draft;
  node.options.icon = value;
  return draft;
}

function listHeight(height: number): number {
  return Math.max(1, height - Number(height > 1));
}

export function iconPickerView(editor: Editor, language: Language, width: number, height: number): (EditorLine & { selected: boolean })[] {
  const picker = editor.iconPicker!;
  const capacity = listHeight(height), first = Math.floor(picker.cursor / capacity) * capacity;
  const instance = editor.instanceIdentity(picker.scope, picker.id, language);
  const rows: (EditorLine & { selected: boolean })[] = [];
  if (instance && height > 1) {
    const prefix = t('component_detail.' + picker.scope, language) + (instance.enabled ? ' [x] ' : ' [ ] ');
    const name = compactInstanceName(instance.name, instance.count > 1 ? instance.ordinal : undefined, width - displayWidth(prefix));
    rows.push({ text: clip(prefix + name, width), selected: false });
  }
  const current = editor.instance(picker.scope, picker.id)?.options.icon;
  [...picker.values, undefined].slice(first, first + capacity).forEach((value, offset) => {
    const selected = first + offset === picker.cursor;
    const label = value === null ? t('icons.inherit', language) : value === '' ? t('values.hidden', language) :
      value === undefined ? t('icons.custom', language) : value + ' ' + t(iconNameKey(value), language);
    const applied = value === current && value !== undefined ? ' ✓' : '';
    rows.push({ text: clip((selected ? '› ' : '  ') + label + applied, width), selected });
  });
  return rows;
}

export function iconPickerKey(editor: Editor, event: TextKey, height: number, preview: PreviewResult | null): 'custom' | LocalizedText | null {
  const picker = editor.iconPicker!;
  if (event.meta || event.text || event.paste || event.overflow) return null;
  const { key, ctrl } = event;
  if (ctrl && key.toLowerCase() === 'g' || !ctrl && key === 'escape') {
    editor.iconPicker = null;
    return null;
  }
  if (applyPreviewShortcut(editor, editor.shortcuts.action('icon-picker', event), preview) || ctrl) return null;
  const { cursor, values, scope } = picker;
  if (key === 'return') {
    if (!editor.canMutateDraft()) return editor.compositionError;
    if (!ownsIconPicker(editor, picker)) return text('history.stale');
    if (values[cursor] === undefined) {
      editor.iconPicker = null;
      return 'custom';
    }
    if (!editor.commitDraft(iconPickerDraft(editor))) return text('composition.invalid');
    editor.iconPicker = null;
    return null;
  }
  if (key === 'home') picker.cursor = 0;
  else if (key === 'end') picker.cursor = values.length;
  else if (key === 'up' || key === 'down' || key === 'pageup' || key === 'pagedown') {
    const delta = key === 'up' ? -1 : key === 'down' ? 1 : key === 'pageup' ? -listHeight(height) : listHeight(height);
    picker.cursor = Math.max(0, Math.min(values.length, cursor + delta));
  }
  if (picker.cursor !== cursor) delete editor.previewOffsets[`icon-picker:${scope}`];
  return null;
}
