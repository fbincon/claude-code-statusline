import { LANGUAGE_NAMES, t, type Language } from '../i18n/messages.js';
import { displayWidth } from '../unicode/index.js';
import { formRows, type FormRow, type FormView, type SettingRow } from './forms.js';
import { scopeLabelColorKey } from './appearance.js';
import type { EditorSurface } from './shortcut-map.js';

const sections = [
    ['groups.appearance', [
        'colors', 'palette', 'field:theme', 'directory-style', 'separator-style', 'scope-labels',
        'field:scope_label_style.text', 'field:scope_label_style.foreground', 'field:scope_label_style.background',
        'field:statusline_language',
    ]],
    ['groups.powerline', [
        'field:powerline_glyph', 'field:powerline.separator', 'field:powerline.padding', 'field:powerline.start_cap',
        'field:powerline.end_cap', 'field:powerline.color_mode', 'field:powerline.row_background_gradient',
    ]],
    ['groups.shared-across-schemes', ['padding', 'refresh_interval', 'vim-indicator']],
    ['groups.formatting', [
        'field:formatting.model_name', 'field:formatting.number_format', 'field:formatting.labels', 'field:formatting.icons',
        'field:formatting.allowance', 'field:formatting.reset_format', 'field:formatting.reset_timezone',
    ]],
    ['groups.risk-colors', ['field:formatting.thresholds.enabled', 'field:formatting.thresholds.warning', 'field:formatting.thresholds.critical']],
    ['groups.subagent-rows', [
        'custom-subagent-rows', 'field:subagents.visibility', 'field:subagents.hide_completed', 'field:subagents.row_limit', 'field:subagents.task_max_width',
    ]],
    ['groups.schemes-and-files', ['quick-setup', 'profiles', 'import-file', 'export-file']],
    ['groups.groups-and-history', ['component-groups', 'reuse-groups', 'change-history']],
    ['groups.data-and-diagnostics', ['field:metrics.branch_diff_base_ref', 'sources', 'diagnose-file']],
    ['groups.preview', ['preview-scenario', 'preview-width', 'preview-background']],
    ['groups.inspection', ['task-details', 'package-management']],
    ['groups.interface', ['ui-language', 'keyboard-shortcuts']],
] as const;

type SettingId = typeof sections[number][1][number];
type FieldId = Extract<SettingId, `field:${string}`>;
type FixedId = Exclude<SettingId, FieldId>;
type SettingKind = FormRow['spec']['kind'] | 'action';
type SettingAction = 'open' | 'toggle' | 'adjust' | 'edit';

interface Control {
    kind: SettingKind;
    value?: string;
    noticeKey?: string;
    detailKey?: string;
    surface?: EditorSurface;
    action?: SettingAction;
}

export interface GlobalSettingsRow extends SettingRow {
    id: SettingId;
    labelKey: string;
    kind: SettingKind;
    action: SettingAction;
    adjustable: boolean;
    noticeKey: string;
    detailKey?: string;
    form?: FormRow;
}

export function settingGroupKey(group: string): string {
    return group.startsWith('groups.') ? group : 'groups.' + group.toLowerCase().replaceAll(' / ', '.').replaceAll(' ', '-');
}

export function settingActionKey(action: SettingAction): string {
    return action === 'open' ? 'settings.action.open' : 'ui.hints.' + action;
}

export function compactScopeLabelField(key: string, label: string, language: Language, width: number): string {
    if (displayWidth(label) <= width) return label;
    const field = key === 'field:scope_label_style.text' ? 'text' : scopeLabelColorKey(key);
    return field ? t('settings.scope-label-' + field + '-short', language) : label;
}

export function settingNotice(row: { noticeKey?: string; detailKey?: string } | undefined, language: Language, width: number): string {
    const scope = row?.noticeKey ? t(row.noticeKey, language) : '';
    if (!row?.detailKey) return scope;
    const detail = t(row.detailKey, language);
    const combined = scope ? detail + ' · ' + scope : detail;
    return displayWidth(combined) <= width ? combined : detail;
}

const actions: Record<SettingKind, SettingAction> = {
    action: 'open', boolean: 'toggle', choice: 'adjust', integer: 'edit', text: 'edit',
};

function isField(id: SettingId): id is FieldId { return id.startsWith('field:'); }

/** Base settings share order and presentation. The frontends own input and persistence. */
export function globalSettings(view: FormView, surface: EditorSurface, previewBackground = 'dark'): GlobalSettingsRow[] {
    const e = view.editor!, { display: d, host: h } = e.draft;
    const onOff = (enabled: boolean) => enabled ? 'on' : 'off';
    const shared = 'settings.scope.shared';
    const sample = 'settings.scope.preview';
    const manager = 'settings.scope.manager';
    const controls: Record<FixedId, Control> = {
        colors: { kind: 'boolean', value: onOff(d.use_colors) },
        palette: { kind: 'choice', value: d.palette },
        'directory-style': { kind: 'choice', value: d.directory_style },
        'separator-style': { kind: 'choice', value: d.separator_style, detailKey: 'settings.separator.' + d.separator_style },
        'scope-labels': { kind: 'choice', value: d.scope_labels },
        padding: { kind: 'integer', value: e.buffers.padding, noticeKey: shared },
        refresh_interval: { kind: 'integer', value: e.buffers.refresh_interval, noticeKey: shared },
        'vim-indicator': { kind: 'boolean', value: h.hide_vim_mode_indicator ? 'hide' : 'show', noticeKey: shared },
        'custom-subagent-rows': { kind: 'boolean', value: onOff(d.subagents.enabled) },
        'quick-setup': { kind: 'action', noticeKey: 'settings.scope.quick_setup' },
        profiles: { kind: 'action', noticeKey: manager },
        'import-file': { kind: 'action', action: 'edit', noticeKey: 'settings.scope.import' },
        'export-file': { kind: 'action', action: 'edit', noticeKey: 'settings.scope.export' },
        'component-groups': { kind: 'action' },
        'reuse-groups': { kind: 'action' },
        'change-history': { kind: 'action' },
        sources: { kind: 'action', noticeKey: manager },
        'diagnose-file': { kind: 'action', noticeKey: 'ui.refresh.read_only' },
        'preview-scenario': { kind: 'choice', value: e.previewScenario, noticeKey: sample },
        'preview-width': { kind: 'choice', value: e.previewWidth, noticeKey: sample },
        'preview-background': { kind: 'choice', value: previewBackground, noticeKey: 'settings.scope.preview_background', surface: 'native' },
        'task-details': { kind: 'action', noticeKey: 'ui.refresh.read_only', surface: 'terminal' },
        'package-management': { kind: 'action', noticeKey: manager },
        'ui-language': { kind: 'choice', value: LANGUAGE_NAMES[view.language ?? 'en'], noticeKey: 'settings.language_saves_now' },
        'keyboard-shortcuts': { kind: 'action', noticeKey: 'settings.scope.shortcuts' },
    };
    const fields = new Map(formRows(view).map(row => [row.key, row]));
    const result: GlobalSettingsRow[] = [];
    for (const [group, ids] of sections) for (const id of ids) {
        const field = isField(id);
        const form = field ? fields.get(id) : undefined;
        const control = field ? undefined : controls[id];
        if ((!form && !control) || (control?.surface && control.surface !== surface)) continue;
        const gradient = id === 'field:powerline.row_background_gradient';
        const kind = form?.spec.kind ?? control!.kind;
        const action = gradient || id === 'field:theme' || scopeLabelColorKey(id) ? 'open' : control?.action ?? actions[kind];
        const detailKey = id === 'field:formatting.icons' ? 'icons.mode-help'
            : id === 'field:scope_label_style.text' ? 'settings.scope-label-text-help'
            : id === 'field:scope_label_style.background' ? 'settings.scope-label-background-help'
            : control?.detailKey;
        const labelKey = field ? 'fields.global.' + id.slice(6) + '.label' : (id === 'preview-background' ? 'native.settings.' : 'settings.') + id;
        const key = id === 'custom-subagent-rows' && surface === 'native' ? 'settings-subagent-statusline' : id;
        result.push({ id, key, group, labelKey, label: t(labelKey, 'en', {}, form?.label ?? id),
            value: form?.value ?? control?.value ?? '', kind, action, adjustable: gradient || (kind !== 'text' && kind !== 'action'),
            editable: true, noticeKey: control?.noticeKey ?? 'settings.scope.display',
            ...(detailKey && { detailKey }), ...(form && { form }) });
    }
    return result;
}
