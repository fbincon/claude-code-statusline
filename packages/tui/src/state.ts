import { openChanges, changesKey, isDraftHistoryNotice, stepDraftHistory } from '@fbincon/statusline-core/editor/change-review';
import { openReuse, reuseKey } from '@fbincon/statusline-core/editor/reuse-manager';
import { packageManager, packageKey } from '@fbincon/statusline-core/editor/package-manager';
import { packageView } from '@fbincon/statusline-core/editor/package-view';
import { taskViewer, taskViewerKey } from '@fbincon/statusline-core/editor/task-viewer';
import { openDiagnosis, diagnosisKey } from '@fbincon/statusline-core/editor/diagnosis-view';
import { openColors, colorsKey } from '@fbincon/statusline-core/editor/color-manager';
import { CHOOSE_ICON, iconPickerAvailable, iconPickerKey, openIconPicker } from '@fbincon/statusline-core/editor/icon-picker';
import { applyPreviewShortcut, SCENARIO_IDS, PREVIEW_WIDTHS, cyclePreview, setPreviewScenario } from '@fbincon/statusline-core/editor/preview-settings';
import { openAlignments, alignmentsKey } from '@fbincon/statusline-core/editor/alignment-manager';
import { openGroups, groupsKey } from '@fbincon/statusline-core/editor/group-manager';
import { openSources, sourcesKey } from '@fbincon/statusline-core/editor/source-manager';
import { graphemes } from '@fbincon/statusline-core/unicode/index';
import { openProfiles, profilesKey } from '@fbincon/statusline-core/editor/profile-manager';
import { openExplanation } from '@fbincon/statusline-core/editor/explanation';
import { componentDetailPage, openItemInspection } from '@fbincon/statusline-core/editor/component-detail';
import { formSelection, initialItemSetting, listSelection, searchHandoff, usesFullEditorBody } from '@fbincon/statusline-core/editor/navigation';
import { openEditorQuick, controlQuick, presetDraftResult, quickContext } from '@fbincon/statusline-core/editor/quick-setup';
import { inputKey, inputView, textInput, type TextInput } from '@fbincon/statusline-core/editor/text-input';
import type { EditorLine } from '@fbincon/statusline-core/editor/hints';
import { Editor, copyDraft, cycleEditorPage, type NumericField, type Page } from '@fbincon/statusline-core/editor/draft';
import { formRows, setFormValue, adjustForm, formInputBuffer, formInputLimit, type FormRow, type SettingRow } from '@fbincon/statusline-core/editor/forms';
import { globalSettings, type GlobalSettingsRow } from '@fbincon/statusline-core/editor/settings';
import { acceptImport, importReviewCapacity, navigateReview, reviewShortcutContext } from '@fbincon/statusline-core/editor/import-review';
import { LANGUAGES, text, t, type Language, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import type { DescribeResult, ReadResult, PreviewResult, Scope } from '@fbincon/statusline-core/contracts/ui';
import type { Key } from '@fbincon/statusline-core/terminal/key';
import { canvasSize, dimensions, usesReportRows } from './layout.js';
import { externalTaskRows } from './report-refresh.js';
import { taskHelpKey } from './drawing/shortcuts.js';
import { isUnsupportedShortcut, type ShortcutContext } from '@fbincon/statusline-core/editor/shortcut-map';
import { shortcutPanelFits, type ShortcutEffect } from '@fbincon/statusline-core/editor/shortcut-settings';
export type Effect = 'changes' | 'reuse' | 'packages' | 'tasks' | 'diagnoseFile' | 'save' | 'reconcile' | 'cancel' | 'interrupt' | 'language' | 'transfer' | 'explain' | 'profiles' | 'sources' | ShortcutEffect | null;
type Input = ({
    kind: 'search';
    original: string;
    selected: string;
} | {
    kind: 'category';
    selected: string;
} | {
    kind: 'field' | 'path';
    key: string;
    buffer: string;
    original?: string;
} | {
    kind: 'numeric';
    field: NumericField;
    buffer: string;
}) & { edit?: TextInput };
export interface Row extends SettingRow, Partial<Pick<GlobalSettingsRow, 'labelKey' | 'action' | 'adjustable' | 'noticeKey' | 'detailKey'>> {
    kind: GlobalSettingsRow['kind'];
    form?: FormRow;
}
const backspace = (value: string) => graphemes(value).slice(0, -1).join('');
const printable = (key: Key) => !key.ctrl && !key.meta && [...key.key].length === 1 && !/[\p{Cc}\p{Cs}]/u.test(key.key);
const listNavigationKeys = new Set(['up', 'down', 'pageup', 'pagedown', 'home', 'end']);
/** External-editor navigation and drafts. All persistence is supplied by Session. */
export class State {
    editor: Editor;
    input: Input | null = null;
    exitChoice: 'keep' | 'discard' | null = null;
    preview: PreviewResult | null = null;
    previewError: LocalizedText | string | null = null;
    message = '';
    localized: {
        message?: LocalizedText;
    } = {};
    pendingLanguage: Language | null = null;
    private readonly pageSettings: Partial<Record<Page, string>> = { settings: 'colors', layout: 'layout-mode' };
    private lastTaskIdentity: { session: string; prompt: string | null } | null = null;
    constructor(description: DescribeResult, current: ReadResult, public language: Language = 'en') { this.editor = new Editor(description, current, 'terminal'); }
    get scope(): Scope { return this.editor.page === 'subagents' ? 'subagent' : 'main'; }
    get form(): boolean { return !!this.editor.detail || ['settings', 'layout'].includes(this.editor.page); }
    get shortcutContext(): ShortcutContext {
        const e = this.editor;
        if (e.detail) return 'detail';
        if (e.adding) return 'picker';
        if (e.page === 'layout') return 'layout';
        if (e.page !== 'settings') return 'list';
        const row = this.selectedRow();
        if (row.key === 'padding') return 'numeric-settings';
        if (row.key === 'refresh_interval') return 'refresh-settings';
        return 'settings';
    }
    get detailItem() { return this.editor.detailItem; }
    get detailLabel(): string {
        const e = this.editor, detail = e.detail;
        if (!detail) return '';
        return e.adding ? t(`items.${detail.scope}.${detail.id}.label`, this.language) : e.instanceLabel(detail.scope, detail.id, this.language);
    }
    itemDetailPage(width: number, capacity: number, key?: string) {
        return componentDetailPage(this.editor, this.language, width, capacity, key);
    }
    get modified(): boolean {
        const input = this.input;
        return this.editor.modified || (input?.kind === 'field' && input.buffer !== input.original);
    }
    private requestExit(): Effect {
        if (!this.modified) return 'cancel';
        this.exitChoice = 'keep';
        return null;
    }
    notice(value: string | LocalizedText): void { this.message = typeof value === 'string' ? value : value.fallback; this.localized = typeof value === 'string' ? {} : { message: value }; }
    rows(): Row[] {
        const e = this.editor;
        if (!e.detail && e.page !== 'layout') return globalSettings(this, 'terminal');
        const fields = (e.adding && e.detail ? [] : formRows(this)).map(form => ({ ...form, key: form.key === 'layout.mode' ? 'layout-mode' : form.key, form, kind: form.spec.kind }));
        const row = (key: string, label: string, value: string, group: string, kind: Row['kind']): Row => ({ key, label, value, group, kind, editable: true });
        if (e.detail) {
            const icon = fields.findIndex(field => field.key === 'item:icon');
            const picker: Row[] = icon >= 0 && iconPickerAvailable(e)
                ? [...fields.slice(0, icon), { ...row(CHOOSE_ICON, 'Choose icon', '', 'Item format', 'action'), labelKey: 'icons.choose' }, ...fields.slice(icon)]
                : fields;
            return [...(!e.adding ? [row('item-explain','Configuration and sample explanation','','Item format','action')] : []), row('item-guidance', 'Sources and requirements', '', 'Item format', 'action'),...(!e.adding?[row('diagnose-file','Diagnose input file','','Item format','action'),row('reuse-style','Copy / paste visual style','','Item format','action')]:[]), ...picker];
        }
        return e.draft.display.instances.length ? [fields[0]!, row('row-alignment', 'Align explicit main rows', 'Enter', 'Layout', 'action'), ...fields.slice(1)] : fields;
    }
    selectedRow(): Row { const rows = this.rows(); return rows.find(row => row.key === this.editor.setting) ?? rows[0]!; }
    ensureSelection(): void {
        const e = this.editor;
        if (e.picker?.instances) return;
        if (this.form) {
            e.setting = this.selectedRow()?.key ?? '';
            if (!e.detail) this.pageSettings[e.page] = e.setting;
        } else {
            const { selected } = e.listContext(this.scope);
            const items = e.visible(this.scope);
            if (!items.some(item => item.id === selected)) e.selectItem(this.scope, items[0]?.id ?? '');
        }
    }
    search(value: string): void {
        if ([...value].length > 256) { this.notice(text('input.limit', {limit:256})); return; }
        this.editor.filter(this.scope, value);
    }
    inputDisplay(width: number): EditorLine {
        const input = this.input;
        if (!input || input.kind === 'category') return { text: '' };
        const value = input.kind === 'search' ? this.editor.listContext(this.scope).search : input.buffer;
        if (input.edit?.value !== value) input.edit = textInput(value);
        return inputView(input.edit, width);
    }
    adjust(delta: -1 | 1): Effect {
        const e = this.editor, row = this.selectedRow(), candidate = copyDraft(e.draft), d = candidate.display;
        if (row.key === 'preview-scenario') { setPreviewScenario(e, cyclePreview(SCENARIO_IDS, e.previewScenario, delta)); return null; }
        if(row.key==='preview-width'){e.previewWidth=cyclePreview(PREVIEW_WIDTHS,e.previewWidth as typeof PREVIEW_WIDTHS[number],delta);return null;}
        if (row.key !== 'ui-language' && !e.canMutateDraft()) {this.notice(e.compositionError);return null;}
        if (row.form) {
            if (adjustForm(this, row.form, delta) && this.localized.message?.key.startsWith('native.lib.client.forms.'))
                this.notice('');
            return null;
        }
        const cycle = <T>(values: readonly T[], value: T): T => values[(values.indexOf(value) + delta + values.length) % values.length]!;
        switch (row.key) {
            case 'ui-language':
                this.pendingLanguage = cycle(LANGUAGES, this.language);
                return 'language';
            case 'colors':
                d.use_colors = !d.use_colors;
                break;
            case 'palette':
                d.palette = cycle(e.description.options.palette.choices, d.palette) as typeof d.palette;
                break;
            case 'directory-style':
                d.directory_style = cycle(e.description.options['directory-style'].choices, d.directory_style) as typeof d.directory_style;
                break;
            case 'separator-style':
                d.separator_style = cycle(e.description.options['separator-style'].choices, d.separator_style) as typeof d.separator_style;
                break;
            case 'scope-labels':
                d.scope_labels = cycle(e.description.options['scope-labels'].choices, d.scope_labels) as typeof d.scope_labels;
                break;
            case 'vim-indicator':
                candidate.host.hide_vim_mode_indicator = !candidate.host.hide_vim_mode_indicator;
                break;
            case 'custom-subagent-rows':
                d.subagents.enabled = !d.subagents.enabled;
                break;
            case 'padding':
                candidate.host.padding = Math.max(0, Math.min(32, candidate.host.padding + delta));
                e.cancelNumeric('padding');
                break;
            case 'refresh_interval': {
                const current = candidate.host.refresh_interval;
                const choices: (number | 'event')[] = ['event', ...[...new Set([1, 2, 5, 10, 30, 60, 300, 600, 3600, ...(current === 'event' ? [] : [current])])].sort((a, b) => a - b)];
                candidate.host.refresh_interval = cycle(choices, current);
                e.cancelNumeric('refresh_interval');
                break;
            }
        }
        e.commitDraft(candidate);
        e.cancelNumeric();
        return null;
    }
    private numeric(field: NumericField, value?: string): void {
        const e = this.editor;
        const buffer = value ?? String(e.draft.host[field]);
        if (this.input?.kind === 'numeric') this.input.buffer = buffer;
        else this.input = { kind: 'numeric', field, buffer };
        e.setBuffer(field, buffer);
        if (value === undefined) return;
        // Preserve the last valid number while showing an invalid partial edit.
        if (e.acceptNumeric(field, true)) this.notice('');
        else
            this.notice(e.fieldErrorMessages[field] ?? e.fieldErrors[field] ?? '');
    }
    private openQuick(): void {
        const e = this.editor;
        if (!e.acceptNumeric()) return;
        e.quick = openEditorQuick(e);
        this.notice('');
    }
    key(event: Key, columns = 80, rows = 24): Effect {
        const e = this.editor, k = event.key, ctrl = event.ctrl === true;
        const unsupported = isUnsupportedShortcut(event);
        if (unsupported && !e.shortcuts.panel) return null;
        const command = !unsupported && !event.paste && !event.text && !event.overflow;
        const cancel = command && (ctrl ? k === 'g' : k === 'escape');
        const size = dimensions(columns, rows, Boolean(e.quick));
        if (!unsupported && isDraftHistoryNotice(this.localized.message)) this.notice('');
        if (command && ctrl && k === 'c' && !e.shortcuts.panel?.capture)
            return 'interrupt';
        if (this.exitChoice !== null) {
            if (!command) return null;
            if (cancel) this.exitChoice = null;
            else if (!ctrl && k === 'up') this.exitChoice = 'keep';
            else if (!ctrl && k === 'down') this.exitChoice = 'discard';
            else if (!ctrl && k === 'return') {
                const discard = this.exitChoice === 'discard';
                this.exitChoice = null;
                if (discard) return 'cancel';
            }
            return null;
        }
        if (e.saveState === 'unknown' && command && ctrl && k.toLowerCase() === 'k') return 'reconcile';
        if (e.saveState === 'pending') return null;
        if (!size.available && !cancel && !(e.shortcuts.panel && shortcutPanelFits(columns, rows))) return null;
        if (event.overflow && !e.diagnosis?.input && !e.taskViewer) { this.notice(text('input.overflow')); return null; }
        if (e.shortcuts.panel) {
            const viewport = canvasSize(columns, rows);
            return e.shortcuts.key(event, this.language, viewport.columns, viewport.rows, event.shift);
        }
        const fullBody = usesFullEditorBody(e, rows);
        const body = fullBody ? size.report : size.content;
        if (e.itemInspection) {
            if (cancel) e.itemInspection = null;
            else if (!ctrl && !event.meta && !event.text && !event.paste && listNavigationKeys.has(k)) {
                e.itemInspection.scroll = this.itemDetailPage(body.innerWidth, body.innerHeight - 1, k).start;
            }
            return null;
        }
        if (!this.input && openItemInspection(e, event)) return null;
        if (e.changeReview) {
            const result = changesKey(e, event, this.language, body.innerWidth, body.innerHeight - 1);
            if (!e.changeReview) this.ensureSelection();
            if (result === 'adopted' || result === 'target-changed') { this.notice(''); return null; }
            return result;
        }
        if (e.reuse) return reuseKey(e, event, this.language, body.innerWidth, body.innerHeight - 1);
        // Several decoded keys can arrive before the next terminal draw.
        if (e.packages) {
            if (usesReportRows(event))
                packageView(e.packages, this.language, size.report.innerWidth, size.report.innerHeight - 1, e.shortcuts, true);
            return packageKey(e.packages, event, e.shortcuts);
        }
        if (e.packageLocked) { this.notice(text('package.ui.editor_locked')); return cancel ? this.requestExit() : null; }
        if (e.taskViewer) {
            const view = e.taskViewer;
            if (taskHelpKey(view, event)) return null;
            const confirmingIdentity = view.input === 'session' || view.input === 'prompt';
            if (!view.input && usesReportRows(event))
                externalTaskRows(view, size.report.innerWidth, size.report.innerHeight - 1);
            const effect = taskViewerKey(view, event, e.shortcuts);
            if (effect === 'read' && confirmingIdentity)
                this.lastTaskIdentity = { session: view.session, prompt: view.prompt };
            if (effect === 'close') e.taskViewer = null;
            return effect === 'read' ? 'tasks' : null;
        }
        if (e.diagnosis) return diagnosisKey(e, event, this.language, size.content.innerWidth, size.content.innerHeight - 1, size.preview.innerHeight);
        if (e.colors) {
            const message = colorsKey(e, event, this.language, body.innerWidth, body.innerHeight - 1, this.preview);
            if (message) this.notice(message);
            return null;
        }
        if (e.iconPicker) {
            const effect = iconPickerKey(e, event, body.innerHeight - 1, this.preview);
            if (effect === 'custom') {
                e.setting = 'item:icon';
                const field = this.selectedRow();
                this.input = { kind: 'field', key: field.key, buffer: field.value, original: field.value };
            } else if (effect) this.notice(effect);
            return null;
        }
        if (e.alignmentManager) return alignmentsKey(e, event, this.language, body.innerWidth, body.innerHeight - 1);
        if (e.groupManager) return groupsKey(e, event, fullBody ? null : this.preview, this.language, body.innerWidth, body.innerHeight - 1);
        if (e.sources) return sourcesKey(e, event, this.language, body.innerWidth, body.innerHeight - 1);
        if (e.profiles) return profilesKey(e, event, this.language, body.innerWidth, body.innerHeight - 1);
        if ((event.paste || event.text) && (!this.input || this.input.kind === 'category')) return null;
        const context = e.quick ? 'quick' : e.review ? reviewShortcutContext(e.review) : this.shortcutContext;
        const action = this.input ? null : e.shortcuts.action(context, event);
        if ((e.inDraftView || e.quick || e.review) && applyPreviewShortcut(e, action, this.preview)) return null;
        const pickerHistory = context === 'picker' && e.guidanceScroll === null && !e.explanation;
        if ((e.inDraftView || pickerHistory) && (action === 'undo' || action === 'redo')) {
            if (e.saveState === 'idle') {
                this.notice(stepDraftHistory(e, action === 'redo'));
                this.ensureSelection();
            }
            return null;
        }
        if (e.inDraftView) {
            if (action === 'history') { openChanges(e); return null; }
            if (action === 'diagnose') { openDiagnosis(e); return null; }
            if (action === 'groups') { openGroups(e); return null; }
            if (action === 'sources') { openSources(e); return 'sources'; }
            if (action === 'profiles') {
                if (e.acceptNumeric()) { openProfiles(e); return 'profiles'; }
                return null;
            }
        }
        if (e.explanation) {
            if (cancel) e.explanation = null;
            else if (!ctrl && !event.meta && listNavigationKeys.has(k))
                e.explanation.scroll = this.itemDetailPage(size.content.innerWidth, size.content.innerHeight - 1, k).start;
            return null;
        }
        if (e.quick) {
            const quick = e.quick;
            const generation = e.mutationGeneration;
            const effect = controlQuick(e, cancel ? 'cancel' : ctrl || event.meta ? '' : k.toLowerCase(), {
                language: this.language, width: size.content.innerWidth, height: size.content.innerHeight,
                ...quickContext(e, this.language, 'terminal'),
            });
            if (effect === 'accepted') {
                this.notice(presetDraftResult(e, text('presets.' + quick.preset), e.mutationGeneration !== generation,
                    e.shortcuts.hint(this.shortcutContext, 'save')));
                return null;
            }
            if (!e.quick) this.notice('');
            return effect;
        }
        if (e.saveState === 'unknown') return null;
        if (action === 'quick-setup' && e.inDraftView) {
            this.openQuick();
            return null;
        }
        if (e.review) {
            if (cancel || action === 'cancel-import') {
                e.review = null;
                this.notice(text('review.cancelled'));
            } else if (action === 'accept-import') {
                const result = acceptImport(e, () => e.shortcuts.hint(this.shortcutContext, 'save'));
                if (result) this.notice(result);
            } else if (!event.meta) {
                this.notice('');
                navigateReview(e.review, ctrl ? '' : k, this.language, size.content.innerWidth,
                    importReviewCapacity(e.review, size.content.innerHeight - 1), action);
            }
            return null;
        }
        if (e.guidanceScroll !== null) {
            if (cancel) {
                e.guidanceScroll = null;
                if (e.adding)
                    e.detail = null;
            } else if (!ctrl && !event.meta && listNavigationKeys.has(k)) {
                e.guidanceScroll = this.itemDetailPage(size.content.innerWidth, size.content.innerHeight - 1, k).start;
            }
            return null;
        }
        const handoff = this.input?.kind === 'search' && !cancel ? searchHandoff(e, this.scope, event) : null;
        if (handoff) {
            this.input = null;
            this.notice('');
            if (handoff === 'results') return null;
        }
        const input = this.input;
        if (input) {
            if (cancel) {
                if (input.kind === 'search') {
                    e.filter(this.scope, input.original);
                    e.selectItem(this.scope, input.selected);
                }
                if (input.kind === 'numeric') e.cancelNumeric(input.field);
                this.input = null;
                this.notice('');
                return null;
            }
            if (input.kind === 'category') {
                if (ctrl || event.meta) return null;
                const categories = e.categories(this.scope);
                if (k === 'return') {
                    e.chooseCategory(this.scope, input.selected);
                    this.input = null;
                } else {
                    input.selected = listSelection(categories, input.selected, size.categoryHeight, k === 'left' ? 'up' : k === 'right' ? 'down' : k);
                }
            }
            else {
                if (command && !ctrl && k === 'return') {
                    if (input.kind === 'search') this.input = null;
                    else if (input.kind === 'numeric') {
                        if (e.acceptNumeric(input.field)) { this.input = null; this.notice(''); }
                    } else if (input.kind === 'path') {
                        if (!input.buffer.trim()) { this.notice(text('native.lib.client.keys.enter_a_file_path')); return null; }
                        const action = input.key === 'import-file' ? 'import' : 'export';
                        e.transferPaths[action] = input.buffer;
                        e.pendingTransfer = action;
                        return 'transfer';
                    } else {
                        const field = this.rows().find(row => row.key === input.key)?.form;
                        if (field && setFormValue(this, field, input.buffer)) { this.input = null; this.notice(''); }
                    }
                } else {
                    const value = input.kind === 'search' ? e.listContext(this.scope).search : input.buffer;
                    const limit = input.kind === 'path' ? 4096 : input.kind === 'numeric' ? 32 : input.kind === 'field' ? formInputLimit(input.key) : 256;
                    const result = inputKey(value, input.edit, event, limit);
                    input.edit = result.state;
                    if (result.error) this.notice(text('input.' + result.error, {limit}));
                    else {
                        this.notice('');
                        if (input.kind === 'search') {
                            if (result.state.value !== value) this.search(result.state.value);
                        } else if (input.kind === 'numeric') this.numeric(input.field, result.state.value);
                        else input.buffer = result.state.value;
                    }
                }
            }
            this.ensureSelection();
            return null;
        }
        if (cancel && e.detail) {
            e.detail = null;
            this.ensureSelection();
            return null;
        }
        if (!this.form) {
            if (e.adding && cancel) {
                e.closePicker();
                this.ensureSelection();
                return null;
            }
            if (e.adding && (k === 'return' || k === ' ')) {
                if (!ctrl && !event.meta) e.activatePicker(this.scope);
                return null;
            }
            const instancePicker = e.picker?.instances;
            if (instancePicker) {
                if (!ctrl && !event.meta && listNavigationKeys.has(k)) {
                    const ids = e.pickerInstances(this.scope).map(item => item.id);
                    e.selectPickerInstance(this.scope, listSelection(ids, instancePicker.selectedId, size.listHeight, k));
                }
                return action === 'save' ? 'save' : null;
            }
            if (cancel && k === 'g') {
                e.clearListFilters(this.scope);
                this.ensureSelection();
                return null;
            }
            const { category, search, selected } = e.listContext(this.scope);
            if (action === 'add-item') {
                e.openPicker(this.scope);
                return null;
            }
            if (action === 'copy-item' || action === 'remove-item') {
                if (!e.instanceAction(this.scope, action === 'copy-item' ? 'copy' : 'remove'))
                    this.notice(e.compositionError);
                this.ensureSelection();
                return null;
            }
            if (action === 'category') {
                this.input = { kind: 'category', selected: category };
                return null;
            }
            if (action === 'search') {
                this.input = { kind: 'search', original: search, selected };
                return null;
            }
            if ((action === 'item-details' || handoff === 'item-details') && selected) {
                e.detail = { scope: this.scope, id: selected };
                e.setting = initialItemSetting(this.rows());
                if (e.adding)
                    e.guidanceScroll = 0;
                return null;
            }
        }
        if (action === 'save') return 'save';
        if (action === 'close' || !size.available && cancel && k === 'escape') return this.requestExit();
        if (action === 'toggle-item' || action === 'move-left' || action === 'move-right') {
            const changed = action === 'toggle-item' ? e.toggle(this.scope, e.selected[this.scope]) : e.move(this.scope, action === 'move-left' ? -1 : 1);
            if (!changed && e.visible(this.scope).length)
                this.notice(e.filtered(this.scope) && action !== 'toggle-item' ? text('catalog.search.order_disabled') : e.compositionError);
            this.ensureSelection();
            return null;
        }
        if (event.meta) return null;
        if (k === 'return' && !ctrl) {
            if (!this.form) return null;
            const row = this.selectedRow();
            if (row.key === 'padding' || row.key === 'refresh_interval') { this.numeric(row.key); return null; }
            if (row.key === 'keyboard-shortcuts') { e.shortcuts.open(); return null; }
            if(row.key==='change-history'){openChanges(e);return null;}
            if(row.key==='reuse-style'||row.key==='reuse-groups'){openReuse(e,row.key==='reuse-style'?'style':'groups');return null;}
            if(row.key==='package-management'){e.packages=packageManager();return 'packages';}
            if (row.key === 'task-details') {
                const view = taskViewer('', null, this.language);
                if (this.lastTaskIdentity) {
                    view.sessionInput = textInput(this.lastTaskIdentity.session);
                    view.promptInput = textInput(this.lastTaskIdentity.prompt ?? '');
                }
                e.taskViewer = view;
                return null;
            }
            if(row.key==='diagnose-file'){openDiagnosis(e);return null;}
            if(openColors(e,row.key))return null;
            if (row.key === CHOOSE_ICON) { if (openIconPicker(e)) this.notice(''); return null; }
            if (row.key === 'row-alignment') { openAlignments(e); return null; }
            if (row.key === 'component-groups') { openGroups(e); return null; }
            if (row.key === 'sources') { openSources(e); return 'sources'; }
            if (row.key === 'profiles') { if (e.acceptNumeric()) { openProfiles(e); return 'profiles'; } }
            else if (row.key === 'quick-setup') this.openQuick();
            else if (row.key === 'item-explain' && e.detail) { e.explanation=openExplanation(e.detail.scope,e.detail.id); return 'explain'; }
            else if (row.key === 'item-guidance')
                e.guidanceScroll = 0;
            else if (row.key === 'import-file' || row.key === 'export-file')
                this.input = { kind: 'path', key: row.key, buffer: e.transferPaths[row.key === 'import-file' ? 'import' : 'export'] };
            else if (row.kind === 'integer' || row.kind === 'text') {
                const buffer = row.form ? formInputBuffer(row.form) : row.value;
                this.input = { kind: 'field', key: row.key, buffer, original: buffer };
            }
            else
                return this.adjust(1);
            return null;
        }
        if (action === 'event-refresh') {
            const candidate = copyDraft(e.draft);
            candidate.host.refresh_interval = 'event';
            e.commitDraft(candidate);
            e.cancelNumeric('refresh_interval');
            return null;
        }
        if (k === 'tab' && !e.adding) {
            if (this.form && !e.detail) this.pageSettings[e.page] = e.setting;
            e.page = cycleEditorPage(e.page, event.shift);
            e.detail = null;
            e.setting = this.pageSettings[e.page] ?? e.setting;
        }
        else if (listNavigationKeys.has(k)) {
            if (this.form) {
                const fields = this.rows();
                e.setting = k === 'pageup' || k === 'pagedown'
                    ? formSelection(fields, e.setting, size.formHeight, k === 'pageup' ? -1 : 1)
                    : listSelection(fields.map(row => row.key), e.setting, size.formHeight, k);
            } else {
                const ids = e.visible(this.scope).map(item => item.id);
                e.selectItem(this.scope, listSelection(ids, e.listContext(this.scope).selected, size.listHeight, k));
            }
        }
        else if (k === 'left' || k === 'right' || k === ' ') {
            if (this.form) {
                const effect = this.adjust(k === 'left' ? -1 : 1);
                if (effect) return effect;
            }
        }
        else if (!this.form) {
            if (ctrl && k === 'u')
                this.search('');
            else if (k === 'backspace')
                this.search(backspace(e.listContext(this.scope).search));
            else if (printable(event))
                this.search(e.listContext(this.scope).search + k);
        }
        else if (!e.detail && e.page === 'settings' && !ctrl) {
            const row = this.selectedRow();
            if (/^\d$/u.test(k) && (row.key === 'padding' || row.key === 'refresh_interval'))
                this.numeric(row.key, k);
        }
        this.ensureSelection();
        return null;
    }
}
