import type { InstanceDraft, Scope } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import type { Editor } from './draft.js';
import { explanationRows } from './explanation.js';
import { guidanceRows } from './guidance.js';
import { compactInstanceName } from './instances.js';
import { itemDetailWindow, wrapItemDetailRows, type ItemDetailBlock, type ItemDetailRow } from './item-detail.js';
import { keyToken } from './shortcut-map.js';
import type { TextKey } from './text-input.js';

interface ItemTarget { scope: Scope; id: string; field: string }
export interface ItemInspection extends ItemTarget { scroll: number }

function layoutTarget(editor: Editor, key: string): ItemTarget | null {
  if (editor.detail || editor.page !== 'layout') return null;
  const [kind, id, field] = key.split(':');
  if (!id || kind !== 'fit' && kind !== 'break') return null;
  return { scope: 'main', id, field: kind === 'break' ? 'break' : field! };
}

function targetField(field: string, language: Language): string {
  return t(field === 'break' ? 'component_detail.layout_break' : `fields.item.${field}.label`, language);
}

/** The field and occurrence number take precedence over the variable name. */
export function compactLayoutField(editor: Editor, key: string, language: Language, width: number): string | null {
  const target = layoutTarget(editor, key);
  const item = target && editor.instanceIdentity(target.scope, target.id, language);
  if (!target || !item) return null;
  const prefix = item.count > 1 ? `#${item.ordinal} ` : '';
  const field = prefix + targetField(target.field, language);
  const label = t('component_detail.fitting_field', language, { field, item: item.name });
  return displayWidth(label) <= width ? label : (displayWidth(field) + 5 <= width ? clip(label, width) : clip(field, width));
}

export function layoutTargetCaption(editor: Editor, language: Language, width: number): string | null {
  const target = layoutTarget(editor, editor.setting);
  const item = target && editor.instanceIdentity(target.scope, target.id, language);
  if (!item) return null;
  const prefix = t('native.tabs.layout', language) + ' · ';
  return prefix + compactInstanceName(item.name, item.count > 1 ? item.ordinal : undefined, width - displayWidth(prefix));
}

function inspectionTarget(editor: Editor): ItemTarget | null {
  const color = editor.colors;
  if (color?.key.startsWith('item:') && !color.input) {
    return { scope: color.scope, id: color.id, field: color.key.slice(5) };
  }
  return editor.inDraftView ? layoutTarget(editor, editor.setting) : null;
}

// Ctrl+U remains available when all three assignable keys are used. Active inputs handle it first.
const inspectBindings = [{ key: 'e', ctrl: true }, { key: '?' }, { key: 'i' }];

export function inspectItemKey(editor: Editor): string | null {
  if (!inspectionTarget(editor)) return null;
  const binding = inspectBindings.find(event => !editor.shortcuts.action(editor.colors ? 'colors' : 'layout', event));
  return keyToken(binding ?? { key: 'u', ctrl: true });
}

export function openItemInspection(editor: Editor, event: TextKey): boolean {
  const key = inspectItemKey(editor);
  if (!key || key !== keyToken(event)) return false;
  const target = inspectionTarget(editor);
  if (!target || !editor.instance(target.scope, target.id)) return false;
  editor.itemInspection = { ...target, scroll: 0 };
  return true;
}

export function componentDetailPending(editor: Editor, language: Language): string {
  if (!editor.modified || !editor.explanation && editor.guidanceScroll === null) return '';
  const save = editor.shortcuts.hint(editor.adding ? 'picker' : 'detail', 'save');
  return save ? t(editor.profileDecision ? 'component_detail.return_target' : 'component_detail.return_save', language, { save }) : '';
}

export function componentDetailPage(editor: Editor, language: Language, width: number, capacity: number, key?: string, showExplanationResult = true) {
  const explanation = editor.explanation;
  const inspect = editor.itemInspection;
  const detail = inspect ?? explanation ?? editor.detail;
  if (!detail) return itemDetailWindow([], 0, capacity, key);
  const catalog = !explanation && !inspect && editor.picker?.scope === detail.scope;
  const instance = catalog ? undefined : editor.instanceIdentity(detail.scope, detail.id, language);
  const definition = editor.catalog(detail.scope).find(item => item.id === (instance?.typeId ?? detail.id));
  if (!definition) return itemDetailWindow([], 0, capacity, key);

  const tr = (label: string, params: Record<string, unknown> = {}) => t('component_detail.' + label, language, params);
  const scope = tr(detail.scope), typeName = t(`items.${detail.scope}.${definition.id}.label`, language, {}, definition.label);
  const type = tr('type', { scope, name: typeName });
  const ordinal = instance ? ` #${instance.ordinal}` : '';
  const state = instance ? t(instance.enabled ? 'values.on' : 'values.off', language) : '';
  const fullName = instance ? tr('display_name', { name: instance.name }) : '';
  const describesInstance = !!(explanation || inspect);
  let context: string;
  if (describesInstance) context = tr('scope_name', { scope, name: instance?.name ?? typeName });
  else if (instance) context = tr('from_instance', { ordinal, state, name: instance.name });
  else {
    const configured = editor.typeStates(detail.scope).get(definition.id);
    context = configured ? tr('catalog_status', { enabled: configured.enabledCount, count: configured.count }) : tr('not_added');
  }
  const facts: ItemDetailBlock[] = [{ kind: 'heading', text: describesInstance ? tr('instance', { ordinal, state }) : type },
    { kind: 'body', text: context }];
  // Reserve a scrollable row on the minimum pane. Both facts are visible as space permits.
  const pinned = facts.slice(0, Math.max(1, capacity - 1)).map(row => ({ ...row, text: clip(row.text.replace(/[\p{Cc}\p{Cs}]/gu, ' '), width) }));
  const full = pinned.length < facts.length || displayWidth(context) > width;
  const extra: ItemDetailBlock[] = full ? [{ kind: 'body', text: fullName || context }] : [];
  if (!describesInstance && displayWidth(type) > width) extra.unshift({ kind: 'body', text: type });
  const identifiers: ItemDetailBlock[] = instance ? [{ kind: 'note', text: tr('instance_id', { id: `${detail.scope}:${detail.id}` }) }] : [];
  let rows: ItemDetailRow[];
  if (inspect) {
    const node = editor.instance(inspect.scope, inspect.id);
    const value = inspect.field === 'break' ? editor.draft.display.layout.rows.slice(1).some(row => row[0] === inspect.id)
      : node?.options[inspect.field as keyof InstanceDraft['options']];
    const current = Array.isArray(value) ? value.join(', ') : typeof value === 'boolean' ? t(value ? 'values.on' : 'values.off', language)
      : value === 'default' ? t('colors.default', language) : value ?? t(inspect.field.endsWith('_gradient') ? 'values.off' : 'values.inherit', language);
    rows = wrapItemDetailRows([...extra, { kind: 'body', text: type },
      { kind: 'body', text: tr('layout_field', { field: targetField(inspect.field, language) }) },
      { kind: 'body', text: tr('draft_value', { value: current }) }, ...identifiers], width);
  } else if (explanation) {
    rows = [...explanationRows(editor, language, width, false, showExplanationResult), ...wrapItemDetailRows(extra, width)];
  } else {
    const guidance = guidanceRows(definition, language, width, false);
    rows = [...wrapItemDetailRows(extra, width), ...guidance.slice(0, -1), ...wrapItemDetailRows(identifiers, width), ...guidance.slice(-1)];
  }
  const page = itemDetailWindow(rows, inspect?.scroll ?? explanation?.scroll ?? editor.guidanceScroll ?? 0, capacity - pinned.length, key);
  return { ...page, rows: [...pinned, ...page.rows] };
}
