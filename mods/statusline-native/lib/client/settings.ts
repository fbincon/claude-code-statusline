import { copyDraft } from '../editor/draft.ts';
import { SCENARIO_IDS, PREVIEW_WIDTHS, cyclePreview, setPreviewScenario } from '../editor/preview-settings.ts';
import { globalSettings, type GlobalSettingsRow } from '../editor/settings.ts';
import { setMessage } from '../i18n/messages.ts';
import type { View } from '../session.ts';
import { formRows, adjustForm } from './forms.ts';
import { PREFERENCE_SPECS, specFor, canEdit, preferenceForKey } from '../preferences.ts';
import { LANGUAGES } from '../i18n/index.ts';
import type { ShortcutContext } from '../editor/shortcut-map.ts';
import type { EditorLine } from '../editor/hints.ts';
import type { SettingRow as FormSettingRow } from '../editor/forms.ts';
import { CHOOSE_ICON, iconPickerAvailable } from '../editor/icon-picker.ts';

export function shortcutContext(view: View): ShortcutContext {
  const e = view.editor!;
  if (e.detail) return 'detail';
  if (e.adding) return 'picker';
  if (e.page === 'settings') return e.advanced ? 'host-settings' : 'settings';
  return e.page === 'layout' ? 'layout' : 'list';
}

export interface SettingRow extends FormSettingRow, Partial<Pick<GlobalSettingsRow, 'labelKey' | 'action' | 'adjustable' | 'noticeKey' | 'detailKey' | 'form'>> {
  valueHint?: EditorLine;
  host?: { current: string; pending: string; reason: string; result: string };
}

const enter = 'Enter';
const enterHint = { text: enter, keys: [{ start: 0, end: enter.length }] };
function enterRow(key: string, label: string, group: string): SettingRow {
  return { key, label, group, value: enter, editable: true, valueHint: enterHint };
}

export function settingRows(view: View): SettingRow[] {
  const e = view.editor!;
  if (e.detail) {
    const fields: SettingRow[] = formRows(view);
    const icon = fields.findIndex(field => field.key === 'item:icon');
    if (icon >= 0 && iconPickerAvailable(e))
      fields.splice(icon, 0, { ...enterRow(CHOOSE_ICON, 'Choose icon', 'Item format'), labelKey: 'icons.choose' });
    return [
      ...(!e.adding ? [enterRow('item-explain', 'Configuration and sample explanation', 'Item format')] : []),
      enterRow('item-guidance', 'Sources and requirements', 'Item format'),
      ...(!e.adding ? [enterRow('diagnose-file', 'Diagnose input file', 'Item format'), enterRow('reuse-style', 'Copy / paste visual style', 'Item format')] : []),
      ...fields,
    ];
  }
  if (e.page === 'layout') {
    const fields = formRows(view);
    if (!e.draft.display.instances.length) return fields;
    return [fields[0]!, enterRow('row-alignment', 'Align explicit main rows', 'Layout'), ...fields.slice(1)];
  }
  const rows: SettingRow[] = globalSettings(view, 'native', view.previewBackground).map(row =>
    row.kind === 'action' && row.action === 'open' ? { ...row, value: enter, valueHint: enterHint } : row);
  if (e.advanced) {
    for (const spec of PREFERENCE_SPECS) {
      const p = view.preferences.find((p) => specFor(p)?.id === spec.id);
      rows.push({ key: 'host-' + (p?.row.key ?? spec.id), label: p?.row.label || spec.label,
        group: spec.group + ' (apply separately)', value: p ? String(p.value) : '', editable: !!p && canEdit(p),
        noticeKey: 'native.host_applies_separately' });
    }
  }
  return rows;
}

export function adjustSetting(view: View, delta: -1 | 1): void {
  const e = view.editor!;
  if (e.setting === 'preview-scenario') { setPreviewScenario(e, cyclePreview(SCENARIO_IDS, e.previewScenario, delta)); return; }
  if(e.setting==='preview-width'){e.previewWidth=cyclePreview(PREVIEW_WIDTHS,e.previewWidth as typeof PREVIEW_WIDTHS[number],delta);return;}
  if (e.setting.startsWith('host-')) {
    const p = preferenceForKey(view.preferences, e.setting);
    if (!p || !canEdit(p) || p.row.kind === 'text') return;
    if (p.row.kind === 'boolean') p.value = !p.value;
    else if (p.row.kind === 'number') p.value = Number(p.value) + delta;
    else if (p.row.kind === 'choice') {
      const choices = p.row.options!;
      p.value = choices[(choices.indexOf(String(p.value)) + delta + choices.length) % choices.length]!;
    }
    p.result = '';
    delete p.localizedResult;
    return;
  }
  if (!e.canMutateDraft() && !['ui-language','preview-background'].includes(e.setting)) { setMessage(view, 'message', e.compositionError);return; }
  const candidate = copyDraft(e.draft), d = candidate.display;
  const form = formRows(view).find((row) => row.key === e.setting);
  if (form) { adjustForm(view, form, delta); return; }
  const choice = (
    key: keyof typeof e.description.options,
    current: string,
  ): string => {
    const values = (
      e.description.options[key] as { choices: (string | boolean)[] }
    ).choices as string[];
    return values[
      (values.indexOf(current) + delta + values.length) % values.length
    ]!;
  };
  switch (e.setting) {
    case 'ui-language':
      view.language = LANGUAGES[(LANGUAGES.indexOf(view.language ?? 'en') + delta + LANGUAGES.length) % LANGUAGES.length]!;
      break;
    case 'preview-background':
      view.previewBackground = view.previewBackground === 'light' ? 'dark' : 'light';
      break;
    case 'colors':
      d.use_colors = !d.use_colors;
      break;
    case 'palette':
      d.palette = choice('palette', d.palette) as typeof d.palette;
      break;
    case 'directory-style':
      d.directory_style = choice(
        'directory-style',
        d.directory_style,
      ) as typeof d.directory_style;
      break;
    case 'separator-style':
      d.separator_style = choice(
        'separator-style',
        d.separator_style,
      ) as typeof d.separator_style;
      break;
    case 'scope-labels':
      d.scope_labels = choice(
        'scope-labels',
        d.scope_labels,
      ) as typeof d.scope_labels;
      break;
    case 'vim-indicator':
      candidate.host.hide_vim_mode_indicator = !candidate.host.hide_vim_mode_indicator;
      break;
    case 'settings-subagent-statusline':
      d.subagents.enabled = !d.subagents.enabled;
      break;
    case 'padding':
    case 'refresh_interval': {
      const field = e.setting;
      const range =
        field === 'padding'
          ? e.description.options.padding
          : e.description.options['refresh-interval'];
      const current = e.draft.host[field];
      e.setBuffer(
        field,
        String(
          Math.max(
            range.minimum,
            Math.min(
              range.maximum,
              (typeof current === 'number' ? current : range.minimum) + delta,
            ),
          ),
        ),
      );
      e.acceptNumeric(field);
      return;
    }
    default: return;
  }
  e.commitDraft(candidate);
}
