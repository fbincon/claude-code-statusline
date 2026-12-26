/** External-editor labels and values; editable text remains canonical. */
import type { CatalogItem } from '@fbincon/statusline-core/contracts/ui';
import { fieldMessage, iconModeLabel, itemDecorationValue, scopeLabelStyleValue } from '@fbincon/statusline-core/editor/forms';
import { CHOOSE_ICON } from '@fbincon/statusline-core/editor/icon-picker';
import { settingGroupKey } from '@fbincon/statusline-core/editor/settings';
import { packageTitle } from '@fbincon/statusline-core/editor/package-view';
import { colorsTitle } from '@fbincon/statusline-core/editor/color-manager';
import { changesTitle } from '@fbincon/statusline-core/editor/change-review';
import { layoutTargetCaption } from '@fbincon/statusline-core/editor/component-detail';
import { compactInstanceName } from '@fbincon/statusline-core/editor/instances';
import { displayWidth } from '@fbincon/statusline-core/unicode/index';
import { groupsTitle } from '@fbincon/statusline-core/editor/group-manager';
import { sourcesTitle } from '@fbincon/statusline-core/editor/source-manager';
import { profilesTitle } from '@fbincon/statusline-core/editor/profile-manager';
import type { TaskRow, TaskViewer } from '@fbincon/statusline-core/editor/task-viewer';
import { t, renderMessage, LANGUAGE_NAMES, type Language } from '@fbincon/statusline-core/i18n/messages';
import type { State, Row } from '../state.js';
import { taskRefreshInterval } from '../report-refresh.js';
import { paint } from '../theme.js';
import { paintLine } from './canvas.js';

export const groupKey = settingGroupKey;

export function itemExample(item: CatalogItem, language: Language): string {
    return item.examples.length ? t('ui.drawing.item_example', language, { examples: item.examples.join(' · ') }) : '';
}

export function taskReportStatus(view: TaskViewer, reading = false): string {
    const readOnly = t('ui.refresh.read_only', view.language);
    if (view.input) return readOnly;
    const status: string[] = [];
    if (reading) status.push(t('task.viewer.reading', view.language));
    if (view.paused) status.push(t('ui.refresh.paused', view.language));
    else if (!reading && taskRefreshInterval(view) !== null) status.push(t('ui.refresh.auto', view.language));
    return [...status, readOnly].join(' · ');
}

export function taskRowSpans(row: TaskRow, width: number) {
    // Report headings carry actual values. Keep them bold and use the
    // terminal's default color pair for selected content on either palette.
    if (row.alert || row.heading && !row.muted) return [paint(row.text, true, row.selected)];
    return paintLine(row, width, row.selected);
}

export function fieldLabel(row: Row, state: State): string {
    if (row.labelKey) return t(row.labelKey, state.language, {}, row.label);
    if (/^(?:field|item|fit|break):/u.test(row.key)) {
        return renderMessage(fieldMessage(row, state), state.language);
    }
    return t('settings.' + row.key, state.language, {}, row.label);
}

export function fieldValue(row: Row, state: State): string {
    const { language, editor, input } = state;
    if (input?.kind === 'numeric' && input.field === row.key) {
        return '[' + input.buffer + '_]';
    }
    if (input && (input.kind === 'field' || input.kind === 'path') && input.key === row.key) {
        return input.buffer + ' _';
    }
    if (row.key === 'item:cost_rate_basis') return t('cost_rate.basis.' + row.value, language);
    if (row.key === 'item:effort_fallback' && row.value === 'session') return t('effort_fallback.session', language);
    if(row.key==='preview-scenario')return t('preview.scenario.'+row.value,language);
    if(row.key==='preview-width')return row.value==='auto'?t('preview.auto',language):row.value;
    if (row.key === 'item:presentation') return t('indicators.presentation.' + row.value, language);
    if (row.key === 'field:statusline_language') {
        return LANGUAGE_NAMES[editor.draft.display.statusline_language];
    }
    if (row.key === 'ui-language') {
        return LANGUAGE_NAMES[language];
    }
    if (row.key === 'quick-setup') return editor.shortcuts.hint(state.shortcutContext, 'quick-setup');
    if (row.key === 'keyboard-shortcuts' || row.key === CHOOSE_ICON) return '';
    if (row.key === 'field:formatting.icons' || row.key === 'item:icons') return iconModeLabel(row.value, language);
    if (row.kind === 'action') {
        return t('ui.actions.' + row.key, language);
    }
    if (row.form?.spec.key.endsWith('_gradient')) {
        return row.value === 'off' ? t('values.off', language) : t('gradients.preset.' + row.value, language, {}, row.value);
    }
    const decoration = itemDecorationValue(row.key, row.form?.valueRaw, language);
    if (decoration !== undefined) return decoration;
    const labelStyle = scopeLabelStyleValue(row.form, language);
    if (labelStyle !== undefined) return labelStyle;
    if (row.form?.valueRaw === null) {
        return t('values.inherit', language);
    }
    if (row.kind === 'text') {
        return String(row.form?.valueRaw ?? row.value);
    }
    return t('values.' + row.value, language, {}, row.value);
}

export function contentTitle(state: State, width: number): string {
    const e = state.editor;
    const tr = (key: string) => t(key, state.language);
    if (e.changeReview) return changesTitle(e, state.language);
    if (e.reuse) return tr('reuse.' + e.reuse.kind);
    if (e.packages) return packageTitle(e.packages, state.language);
    if(e.taskViewer)return t('task.title',e.taskViewer.language);
    if(e.diagnosis)return tr('diagnosis.title');
    if (e.itemInspection) return tr('component_detail.inspect');
    if (e.colors) return colorsTitle(e, state.language);
    if (e.iconPicker) return tr('icons.choose');
    if (e.alignmentManager) return tr('alignment.title');
    if (e.groupManager) return groupsTitle(e, state.language);
    if (e.sources) return sourcesTitle(e, state.language);
    if (e.profiles) return profilesTitle(e, state.language);
    if (e.explanation) return tr('explain.title');
    if (e.quick) return tr('quick.title') + ' · ' + tr('quick.'+e.quick.step);
    if (e.review) return tr(e.review.choosing ? 'review.selection_title' : 'review.title');
    if (e.guidanceScroll !== null) return tr('guidance.title');
    if (state.input?.kind === 'category') return tr('catalog.search.categories');
    if (e.picker?.instances) return tr('composition.picker_instances');
    if (e.adding) return tr('composition.picker');
    if (e.detail) {
        const scope = tr(e.detail.scope === 'main' ? 'ui.drawing.main_items' : 'ui.drawing.subagent_items');
        const prefix = tr('ui.drawing.item_format_2') + scope + ': ';
        const item = e.instanceIdentity(e.detail.scope, e.detail.id, state.language);
        return prefix + (item ? compactInstanceName(item.name, item.count > 1 ? item.ordinal : undefined, width - displayWidth(prefix))
            : state.detailLabel);
    }
    if (e.page === 'layout') return layoutTargetCaption(e, state.language, width) ?? tr('ui.drawing.layout_rows_and_fitting');
    if (e.page === 'settings') return tr('ui.drawing.settings_global_options');
    return tr('composition.configured_title');
}
