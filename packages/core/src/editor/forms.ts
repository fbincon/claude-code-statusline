import { GRADIENT_KEYS, GRADIENT_DEFAULTS, GRADIENT_PRESETS, parseGradient, gradientName } from './gradients.js';
import { COST_RATE_DEFAULTS } from './cost-rate.js';
import { effortFallback } from './effort-fallback.js';
import { INDICATOR_DEFAULTS } from './indicators.js';
import { nodes } from './instances.js';
import { rowStarts, rowsFromStarts } from './layout-rows.js';
import { t, text as localizedText, type Language, type LocalizedText } from '../i18n/messages.js';
import { isAutoIconMode } from '../icons.js';
/** Canonical descriptors drive tool forms in both editors. */
import { ITEM_DEFAULTS, SCOPE_LABEL_TEXT_MAX_CODE_POINTS, isScopeLabelText } from '../contracts/ui.js';
import { itemFields, normalizeColor, scopeLabelColorKey } from './appearance.js';
import { isDraft } from './backend.js';
import { copyDraft } from './draft.js';
import { hintLine } from './hints.js';
import type { Draft, EditorField } from '../contracts/ui.js';
import type { Editor } from './draft.js';
export interface FormView {
    editor: Editor | null;
    language?: Language;
    message: string;
    localized?: {
        message?: LocalizedText;
    };
}
export interface SettingRow {
    key: string;
    label: string;
    group: string;
    value: string;
    editable: boolean;
}
function setMessage(view: FormView, slot: 'message', value: LocalizedText): void { view.message = value.fallback; (view.localized ??= {}).message = value; }
export function fieldMessage(row: SettingRow, view: FormView) {
    const key = row.key;
    if (key.startsWith('field:'))
        return localizedText('fields.global.' + key.slice(6) + '.label');
    if (key.startsWith('item:'))
        return localizedText('fields.item.' + key.slice(5) + '.label');
    if (key.startsWith('fit:')) {
        const [, id, field] = key.split(':');
        return localizedText('native.fitting_label', { item: view.editor!.instanceLabel('main', id!, view.language), field: localizedText('fields.item.' + field + '.label') });
    }
    if (key.startsWith('break:'))
        return localizedText('layout.break_before', { item: view.editor!.instanceLabel('main', key.slice(6), view.language) });
    if (['reuse-style', 'reuse-groups', 'change-history', 'profiles', 'package-management'].includes(key)) return localizedText('settings.' + key);
    return localizedText('native.settings.' + key);
}
export interface FormRow extends SettingRow {
    spec: EditorField;
    valueRaw: unknown;
}

const scopeLabelText = 'field:scope_label_style.text';

/** Keep localized value labels out of editable buffers. */
export function formInputBuffer(row: FormRow): string {
    return row.key === scopeLabelText && row.valueRaw === null ? '' : row.value;
}

export function formInputLimit(key: string): number {
    return key === scopeLabelText ? SCOPE_LABEL_TEXT_MAX_CODE_POINTS : 256;
}

export function scopeLabelStyleValue(row: FormRow | undefined, language: Language): string | undefined {
    if (!row || row.key !== scopeLabelText && !scopeLabelColorKey(row.key)) return undefined;
    if (row.valueRaw === null) return t('values.inherit', language);
    if (row.key !== scopeLabelText && row.valueRaw === 'default') return t('colors.default', language);
    return row.value;
}

const decorationFields = ['labels', 'label', 'icons', 'icon'];
const itemGroups = ['Item format', 'Conditional visibility', 'Item colors', 'Item fitting'];
function decorationRank(key: string): number {
    const index = decorationFields.indexOf(key);
    return index < 0 ? decorationFields.length : index;
}

export function itemDecorationKind(key: string): 'preset' | 'custom' | undefined {
    if (key === 'item:labels' || key === 'item:icons') return 'preset';
    if (key === 'item:label' || key === 'item:icon') return 'custom';
}

export function itemDecorationValue(key: string, raw: unknown, language: Language): string | undefined {
    if (itemDecorationKind(key) !== 'custom') return undefined;
    if (raw === null) return t('item-decoration.use-preset', language);
    if (raw === '') return t('values.hidden', language);
    return typeof raw === 'string' ? raw : undefined;
}

export function iconModeLabel(value: string, language: Language): string {
    const family = isAutoIconMode(value) ? 'icons.mode.' : 'values.';
    return t(family + value, language, {}, value);
}

export function itemDecorationNotice(view: FormView): string {
    const e = view.editor;
    if (!e?.detail || !e.inDraftView) return '';
    const language = view.language ?? 'en';
    const kind = itemDecorationKind(e.setting);
    if (kind === 'custom') return t('item-decoration.text-help', language);
    const options = e.instance(e.detail.scope, e.detail.id)?.options;
    if (kind === 'preset' && options && options[e.setting === 'item:labels' ? 'label' : 'icon'] !== null)
        return t('item-decoration.custom-active', language);
    if (e.setting === 'item:icons') return t('icons.mode-help', language);
    return '';
}

export function automaticRowBoundary(view: FormView): boolean {
    const e = view.editor;
    return !!e && !e.detail && e.page === 'layout' && e.setting.startsWith('break:') && e.draft.display.layout.mode === 'auto';
}

export function layoutFormNotice(view: FormView) {
    const e = view.editor;
    if (!e || e.detail || e.page !== 'layout' || !e.inDraftView) return null;
    const language = view.language ?? 'en';
    if (automaticRowBoundary(view)) return hintLine('layout.review_boundary', language, { enter: 'Enter' });
    const layout = e.draft.display.layout;
    if (layout.mode === 'explicit' && ['layout.mode', 'layout-mode'].includes(e.setting)) {
        if (e.draft.display.instances.some(node => node.type_id === 'spacer')) return { text: t('layout.auto_remove_spacers', language) };
        if (layout.rows.length > 1) return { text: t('layout.review_automatic', language) };
    }
    if (layout.mode === 'auto' && e.baseline.draft.display.layout.mode === 'explicit') {
        const label = t(e.profileDecision ? 'profiles.choose_save_target' : 'ui.hints.save', language);
        return hintLine('layout.automatic_pending', language, { save: e.shortcuts.hint('layout', 'save') }, { label });
    }
    if (e.draft.display.layout.mode === 'explicit' && e.baseline.draft.display.layout.mode === 'auto')
        return hintLine('layout.explicit_pending', language, { save: e.shortcuts.hint('layout', 'save') });
    return null;
}

function read(data: unknown, path: string): unknown {
    return path.split('.').reduce((v, key) => (v as Record<string, unknown>)[key], data);
}
function write(data: unknown, path: string, value: unknown): void {
    const parts = path.split('.');
    const key = parts.pop()!;
    const target = parts.reduce((v, part) => (v as Record<string, unknown>)[part], data);
    (target as Record<string, unknown>)[key] = value;
}
function format(raw: unknown): string {
    return raw === null ? 'inherit' : typeof raw === 'boolean' ? raw ? 'on' : 'off' : String(raw);
}
function row(spec: EditorField, key: string, valueRaw: unknown): FormRow {
    return { ...spec, spec, key, valueRaw, value: ((GRADIENT_KEYS as readonly string[]).includes(spec.key) || spec.key === 'powerline.row_background_gradient') ? gradientName(valueRaw) : format(valueRaw), editable: true };
}
export function formRows(view: FormView): FormRow[] {
    const e = view.editor!;
    const d = e.draft.display;
    if (e.detail) {
        const node = e.instance(e.detail.scope, e.detail.id)!;
        const options = node.options;
        return itemFields(e.description.editor_fields.item!, e.detail.scope, node.type_id, e.definition(e.detail.scope,node.id)?.capabilities).map((spec) => row(spec, 'item:' + spec.key, spec.key === 'text' ? node.text : spec.key === 'link' ? options.link ?? 'off' : spec.key === 'effort_fallback' ? effortFallback(options) : spec.key in e.description.formatting_options ? options.formatting[spec.key] ?? 'inherit' :
            options[spec.key as keyof typeof options] ?? INDICATOR_DEFAULTS[spec.key as keyof typeof INDICATOR_DEFAULTS] ?? COST_RATE_DEFAULTS[spec.key as keyof typeof COST_RATE_DEFAULTS] ?? GRADIENT_DEFAULTS[spec.key as keyof typeof GRADIENT_DEFAULTS] ?? ITEM_DEFAULTS[spec.key as keyof typeof ITEM_DEFAULTS]))
            .sort((a, b) => itemGroups.indexOf(a.group) - itemGroups.indexOf(b.group) ||
                (node.type_id === 'text' ? 0 : decorationRank(a.spec.key) - decorationRank(b.spec.key)));
    }
    if (e.page === 'layout') {
        const result = [row({ key: 'layout.mode', label: 'Layout mode', group: 'Layout', kind: 'choice', choices: ['auto', 'explicit'], minimum: 0, maximum: 0, nullable: false }, 'layout.mode', d.layout.mode)];
        const starts = rowStarts(d.layout);
        for (const id of d.instances.map(i => i.id)) {
            const label = e.definition('main', id)!.label;
            if (id !== d.instances[0]?.id)
                result.push(row({ key: 'break:' + id, label: 'New row before ' + label, group: 'Row boundaries', kind: 'boolean', choices: [], minimum: 0, maximum: 0, nullable: false }, 'break:' + id, starts.has(id)));
        }
        for (const id of d.instances.filter(i => i.type_id !== 'spacer').map(i => i.id)) {
            const label = e.definition('main', id)!.label;
            for (const name of ['priority', 'max_width']) {
                const spec = e.description.editor_fields.item!.find((s) => s.key === name)!;
                result.push(row({ ...spec, label: label + ' ' + spec.label, group: 'Item fitting' }, 'fit:' + id + ':' + name, e.instance('main', id)?.options[name as 'priority' | 'max_width'] ?? (name === 'priority' ? 50 : null)));
            }
        }
        return result;
    }
    return e.description.editor_fields.global!.map((spec) => row(spec, 'field:' + spec.key, read(d, spec.key) ?? null));
}
function options(draft: Draft, scope: 'main' | 'subagent', id: string) {
    return nodes(draft, scope).find(i => i.id === id)!.options;
}
export function setFormValue(view: FormView, current: FormRow, raw: string | boolean): boolean {
    const e = view.editor!;
    if (!e.canMutateDraft()) { setMessage(view, 'message', e.compositionError); return false; }
    const spec = current.spec;
    let value: unknown = raw;
    if (spec.kind === 'integer') {
        value = spec.nullable && (raw === 'inherit' || raw === 'none') ? null :
            typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
        if (value !== null && (!Number.isInteger(value) || Number(value) < spec.minimum || Number(value) > spec.maximum)) {
            setMessage(view, "message", localizedText("native.lib.client.forms.enter", { label: fieldMessage(current, view), minimum: spec.minimum, maximum: spec.maximum, value3: (spec.nullable ? localizedText("native.lib.client.forms.or_none") : localizedText("native.lib.client.forms.detail")) }));
            return false;
        }
    }
    else if (current.key === scopeLabelText) {
        if (!isScopeLabelText(raw)) {
            const limit = SCOPE_LABEL_TEXT_MAX_CODE_POINTS;
            const tooLong = typeof raw === 'string' && [...raw].length > limit;
            setMessage(view, 'message', localizedText(tooLong ? 'input.limit' : 'input.invalid', tooLong ? { limit } : {}));
            return false;
        }
        value = raw.trim() ? raw : null;
    }
    else if (spec.kind === 'text')
        value = spec.nullable && raw === 'inherit' ? null : raw;
    else if (spec.kind === 'choice' && !spec.choices.includes(String(raw)))
        return false;
    if (spec.key === "foreground" || spec.key === "background" || scopeLabelColorKey(current.key))
        value = normalizeColor(value);
    if (((GRADIENT_KEYS as readonly string[]).includes(spec.key) || spec.key === 'powerline.row_background_gradient')) {
        try { value = parseGradient(value); } catch { setMessage(view, 'message', localizedText('gradients.invalid')); return false; }
    }
    const draft = copyDraft(e.draft);
    let confirmation: LocalizedText | undefined;
    if (current.key === 'layout.mode') {
        const layout = draft.display.layout;
        if (value === layout.mode) return true;
        if (value === 'auto') {
            if (draft.display.instances.some(node => node.type_id === 'spacer')) {
                setMessage(view, 'message', localizedText('layout.auto_remove_spacers'));
                return false;
            }
            if (layout.rows.length > 1) {
                const alignments = layout.alignments?.length ?? 0;
                confirmation = localizedText(alignments ? 'layout.confirm_automatic_alignments' : 'layout.confirm_automatic', { rows: layout.rows.length, alignments });
            }
        }
        draft.display.layout = { ...layout, mode: value as 'auto' | 'explicit', rows: value === 'explicit' && draft.display.instances.length ? [draft.display.instances.map(node => node.id)] : [] };
    }
    else if (current.key.startsWith('break:')) {
        const auto = draft.display.layout.mode === 'auto';
        const starts = rowStarts(draft.display.layout);
        const id = current.key.slice(6);
        if (auto) {
            if (!value) return true;
            confirmation = localizedText('layout.confirm_auto_boundary', { item: e.instanceLabel('main', id, view.language) });
        }
        if (value)
            starts.add(id);
        else
            starts.delete(id);
        const rows = rowsFromStarts(draft.display.instances, starts);
        draft.display.layout = { ...draft.display.layout, mode: 'explicit', rows };
    }
    else if (current.key.startsWith('fit:')) {
        const [, id, key] = current.key.split(':');
        (options(draft, 'main', id!) as unknown as Record<string, unknown>)[key!] = value;
    }
    else if (e.detail) {
        const option = options(draft, e.detail.scope, e.detail.id);
        if (spec.key === "text") {
            nodes(draft, e.detail.scope).find(i => i.id === e.detail!.id)!.text = String(value);
        }
        else if (spec.key in e.description.formatting_options) {
            if (value === 'inherit')
                delete option.formatting[spec.key];
            else
                option.formatting[spec.key] = String(value);
        }
        else
            (option as unknown as Record<string, unknown>)[spec.key] = value;
    }
    else
        write(draft.display, spec.key, value);
    if (!e.applyStructure(draft, confirmation)) {
        setMessage(view, 'message', e.compositionError.key === 'composition.invalid' ? localizedText('native.lib.client.forms.invalid_value_check_thresholds_text_and_width_constraints') : e.compositionError);
        return false;
    }
    return true;
}
export function adjustForm(view: FormView, current: FormRow, delta: -1 | 1): boolean {
    const spec = current.spec;
    if (((GRADIENT_KEYS as readonly string[]).includes(spec.key) || spec.key === 'powerline.row_background_gradient')) {
        const choices = ['off', ...Object.keys(GRADIENT_PRESETS)], index = choices.indexOf(gradientName(current.valueRaw));
        return setFormValue(view, current, choices[(index + delta + choices.length) % choices.length]!);
    }
    if (spec.kind === 'boolean')
        return setFormValue(view, current, !current.valueRaw);
    else if (spec.kind === 'choice') {
        const index = spec.choices.indexOf(String(current.valueRaw));
        return setFormValue(view, current, spec.choices[(index + delta + spec.choices.length) % spec.choices.length]!);
    }
    else if (spec.kind === 'integer') {
        return setFormValue(view, current, String(Math.max(spec.minimum, Math.min(spec.maximum, Number(current.valueRaw ?? spec.minimum) + delta))));
    }
    return false;
}
