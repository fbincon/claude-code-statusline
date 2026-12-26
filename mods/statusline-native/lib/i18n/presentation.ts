/** Presentation of canonical descriptors and actual host rows, without editing values. */
import type { View } from '../session.ts';
import type { SettingRow } from '../client/settings.ts';
import { PREFERENCE_SPECS, specFor, canEdit, matchesPreference, preferenceChanged, preferenceForKey } from '../preferences.ts';
import { preferenceResult } from './messages.ts';
import { t, text, LANGUAGE_NAMES } from './index.ts';
import type { Language } from './index.ts';
import type { Shortcut } from '../../ui/components/shortcuts.ts';

export function translatedShortcuts(groups: Shortcut[][], language: Language = 'en'): Shortcut[][] {
  const label = (value: string) => t('ui.hints.' + value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), language, {}, value);
  return groups.map(group => group.map(h => ({ ...h, label: h.labelKey ? t(h.labelKey, language) : label(h.label),
    ...(h.short ? { short: label(h.short) } : {}) })));
}

export function noticeShortcuts(view: View): readonly string[] {
  const notice = view.localized?.message;
  if (!notice || notice.fallback !== view.message) return [];
  switch (notice.key) {
    case 'shortcuts.host-preferences-pending': return ['apply', 'close'];
    case 'preset.staged':
    case 'preset.staged_choose_target':
    case 'preset.same_pending':
    case 'preset.same_choose_target': return ['save'];
    default: return [];
  }
}

export function preferenceLabel(preference: View['preferences'][number], language: Language = 'en'): string {
  const spec = specFor(preference);
  return spec ? t('preferences.' + spec.id + '.label', language, {}, preference.row.label) : preference.row.label;
}

export { fieldMessage } from '../editor/forms.ts';
import { fieldMessage, iconModeLabel, itemDecorationValue, scopeLabelStyleValue } from '../editor/forms.ts';
import { settingGroupKey } from '../editor/settings.ts';
import { hintLine } from '../editor/hints.ts';

const VALUE_KEYS = new Set(['on','off','inherit','default','ansi','full','home','project-relative','basename','classic','compact','powerline','terminal','git-dirty','nonzero','used-at-least',
  'when-subagents','always','event','hide','show','auto','explicit','original','short','legacy','grouped','unicode','ascii',
  'remaining','used','countdown','time','datetime','local','UTC','all','running','light','dark','hidden','shown']);

function valueLabel(value: string, language: Language) {
  return VALUE_KEYS.has(value) ? t('values.' + value, language, {}, value) : value;
}

export function settingPresentation(view: View, rows: SettingRow[]): SettingRow[] {
  const language = view.language ?? 'en';
  return rows.map(row => {
    let label = row.labelKey ? text(row.labelKey) : fieldMessage(row, view);
    let group = t(settingGroupKey(row.group), language, {}, row.group);
    let value = ('valueRaw' in row ? itemDecorationValue(row.key, row.valueRaw, language) : undefined) ?? row.value;
    const labelStyle = scopeLabelStyleValue(row.form, language);
    let valueHint = row.valueHint;
    let host: SettingRow['host'];
    if (row.key.startsWith('host-')) {
      const p = preferenceForKey(view.preferences, row.key);
      const spec = p ? specFor(p) : PREFERENCE_SPECS.find(s => 'host-' + s.id === row.key);
      if (spec) {
        label = text('preferences.' + spec.id + '.label');
        group = t('native.host_group', language, {group: text(settingGroupKey(spec.group))});
        const entry = text('preferences.' + spec.id + '.entry');
        const actual = p?.latest === undefined ? p?.row : p.latest;
        const format = (value: View['preferences'][number]['value']) => typeof value === 'boolean'
          ? t('values.' + (value ? 'on' : 'off'), language) : actual?.kind === 'choice' && spec.id !== 'model'
            ? valueLabel(String(value), language) : String(value);
        const state = !actual ? 'unavailable' : actual.isLocked ? 'locked' : p && matchesPreference(p, actual) && !canEdit(p) ? 'unsupported' : '';
        host = {
          current: actual ? t('native.host_current_value', language, {value: format(actual.value)}) : '',
          pending: p && preferenceChanged(p) ? t('native.host_pending_value', language, {value: format(p.value)}) : '',
          reason: state ? t('native.host_status_' + state, language, {entry}) : '',
          result: p?.result ? preferenceResult(p, language) : '',
        };
        value = [host.reason, host.current, host.pending].filter(Boolean).join(' · ');
      }
    } else if(row.key==='preview-scenario')value=t('preview.scenario.'+value,language);
    else if(row.key==='preview-width')value=value==='auto'?t('preview.auto',language):value;
    else if (row.key === 'ui-language') {
      // All autonyms remain recognizable in either interface language.
    } else if (row.key === 'item:cost_rate_basis') value = t('cost_rate.basis.' + value, language);
    else if (row.key === 'field:formatting.icons' || row.key === 'item:icons') value = iconModeLabel(value, language);
    else if (row.key === 'item:effort_fallback' && value === 'session') value = t('effort_fallback.session', language);
    else if (row.key === 'item:foreground_gradient' || row.key === 'item:background_gradient' || row.key === 'field:powerline.row_background_gradient')
      value = value === 'off' ? t('values.off', language) : t('gradients.preset.' + value, language, {}, value);
    else if (row.key === 'item:presentation') value = t('indicators.presentation.' + value, language);
    else if (row.key === 'field:statusline_language') {
      value = LANGUAGE_NAMES[view.editor!.draft.display.statusline_language];
    } else if (row.key === 'item-guidance') {
      valueHint = hintLine('native.actions.item-guidance', language, { enter: 'Enter' });
      value = valueHint.text;
    } else if (row.key === 'import-file' || row.key === 'export-file') value = t('native.actions.' + row.key, language);
    else if (labelStyle !== undefined) value = labelStyle;
    else if (row.form?.valueRaw === null) value = t('values.inherit', language);
    else if (row.labelKey && !row.key.endsWith('base_ref')) value = t('values.' + value, language, {}, value);
    else if (!row.key.endsWith(':label') && !row.key.endsWith(':icon') && !row.key.endsWith(':text') && !row.key.endsWith('base_ref')) value = valueLabel(value, language);
    return {...row, label: t(label.key, language, label.params, row.label), group, value, ...(valueHint && { valueHint }), ...(host && {host})};
  });
}
