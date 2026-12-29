import { editorPreview, previewCaption, previewRowHint, samplePreview, secondaryPreviewCaption } from '@fbincon/statusline-core/editor/preview-view';
import { diagnosisOutput } from '@fbincon/statusline-core/editor/diagnosis-view';
import { componentDetailPending } from '@fbincon/statusline-core/editor/component-detail';
/** External-editor frame composition. Existing drawing exports remain stable. */
import { displayWidth } from '@fbincon/statusline-core/unicode/index';
import { clipSpans } from '@fbincon/statusline-core/terminal/spans';
import { targetLabel } from '@fbincon/statusline-core/editor/profile-manager';
import { EDITOR_PAGES } from '@fbincon/statusline-core/editor/draft';
import { usesFullEditorBody } from '@fbincon/statusline-core/editor/navigation';
import { settingNotice } from '@fbincon/statusline-core/editor/settings';
import { wrapText } from '@fbincon/statusline-core/editor/text';
import { renderMessage, t } from '@fbincon/statusline-core/i18n/messages';
import type { State } from './state.js';
import { dimensions, MIN_COLUMNS, MIN_ROWS } from './layout.js';
import { paint, heading } from './theme.js';
import { Canvas, paintLine, type Frame } from './drawing/canvas.js';
import { drawPage } from './drawing/pages.js';
import { contentTitle } from './drawing/presentation.js';
import { catalogSearchRow, footer, notice, shortcuts } from './drawing/shortcuts.js';
import {
    SHORTCUT_PANEL_MIN_COLUMNS, SHORTCUT_PANEL_MIN_ROWS, shortcutPanelFits, shortcutPanelView,
} from '@fbincon/statusline-core/editor/shortcut-settings';

export type { Paint } from './theme.js';
export type { Frame } from './drawing/canvas.js';
export { ansiFrame } from './drawing/canvas.js';
export { shortcuts } from './drawing/shortcuts.js';

function drawTabs(canvas: Canvas, language: State['language'], active: (typeof EDITOR_PAGES)[number], y: number): void {
    const labels = EDITOR_PAGES.map(page => t('ui.drawing.' + page, language));
    const gap = displayWidth(labels.join('  ')) > canvas.columns ? 1 : 2;
    let x = 0;
    for (const [index, page] of EDITOR_PAGES.entries()) {
        const label = labels[index]!;
        canvas.put(y, x, [paint(label, page === active, page === active)]);
        x += displayWidth(label) + gap;
    }
}

export function frame(state: State, columns: number, rows: number, readingTask = false): Frame {
    const canvas = new Canvas(columns, rows);
    const e = state.editor;
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, state.language, params);
    const size = dimensions(canvas.columns, canvas.rows, Boolean(e.quick));
    const reportPage = usesFullEditorBody(e, rows);
    const panel = reportPage ? size.report : size.content;

    if (state.exitChoice !== null) {
        const choices = ['keep', 'discard'] as const;
        const first = canvas.rows >= 3 ? 1 : 0;
        if (first) canvas.put(0, 0, [heading(tr('ui.exit.unsaved'))]);
        const visible = canvas.rows === 1 ? [state.exitChoice] : choices;
        visible.forEach((choice, index) => {
            const selected = choice === state.exitChoice;
            canvas.line(first + index, (selected ? '› ' : '  ') + tr('ui.exit.' + choice), false, selected);
        });
        if (canvas.rows >= 4) canvas.put(canvas.rows - 1, 0, shortcuts([
            ['↑↓', tr('ui.hints.select')], ['Enter', tr('ui.hints.accept')], ['Esc/Ctrl+G', tr('ui.hints.back')],
        ], canvas.columns));
        return canvas.frame();
    }

    const editorTitle = () => e.profileDecision ? '* ' + targetLabel(e, state.language)
        : tr('ui.drawing.configure_status_line') + (state.modified ? ' *' : '') + ' · ' + targetLabel(e, state.language);
    if (e.shortcuts.panel && shortcutPanelFits(canvas.columns, canvas.rows)) {
        const view = shortcutPanelView(e.shortcuts, state.language, canvas.columns, canvas.rows);
        canvas.put(0, 0, [heading(view.fullTitle ? editorTitle() : tr('ui.drawing.settings'))]);
        const panel = {
            y: 1, width: canvas.columns, height: canvas.rows - 1 - view.footer.length,
            framed: view.framed, innerY: 2, innerX: (canvas.columns - view.innerWidth) / 2,
            innerWidth: view.innerWidth, innerHeight: view.bodyHeight,
        };
        canvas.panel(panel, tr('shortcuts.title'));
        const shortcutSpans = (values: NonNullable<typeof view.body[number]['spans']>) => values.map(({ text, kind }) =>
            kind === 'button' ? heading(text) : paint(text, kind === 'key' || kind === 'focused', kind === 'focused'));
        view.toolbar.forEach((row, index) => canvas.content(panel, index, shortcutSpans(row)));
        const drawRow = (row: typeof view.body[number], index: number) => {
            const spans = row.spans ? shortcutSpans(row.spans)
                : row.kind === 'group' || row.kind === 'review-title' || row.kind === 'review-section' ? [heading(row.text)]
                : row.kind === 'columns' ? [paint(row.text, true)]
                : paintLine(row, view.innerWidth, row.selected);
            canvas.content(panel, index, spans, row.selected && !row.caret);
        };
        view.body.forEach((row, index) => drawRow(row, view.toolbar.length + index));
        view.bottom.forEach((row, index) => drawRow(row, view.bottomOffset + index));
        view.footer.forEach((row, index) => canvas.put(canvas.rows - view.footer.length + index, 0, paintLine(row, canvas.columns)));
        return canvas.frame();
    }

    if (!size.available) {
        canvas.put(0, 0, [heading(tr('ui.drawing.configure_status_line'))]);
        const message = tr('ui.drawing.terminal_too_small_need_x_current_x', {
            MIN_TERMINAL_WIDTH: e.shortcuts.panel ? SHORTCUT_PANEL_MIN_COLUMNS : MIN_COLUMNS,
            MIN_TERMINAL_HEIGHT: e.shortcuts.panel ? SHORTCUT_PANEL_MIN_ROWS : MIN_ROWS,
            width: canvas.columns, height: canvas.rows,
        });
        const start = canvas.rows > 3 ? 2 : 0;
        wrapText([message], canvas.columns).slice(0, Math.max(0, canvas.rows - start - 1))
            .forEach((line, offset) => canvas.line(start + offset, line));
        canvas.put(canvas.rows - 1, 0, shortcuts([
            e.saveState === 'unknown' ? ['Ctrl+K', tr('editor.check_saved')] : ['Esc', tr('ui.hints.cancel')],
            ['Ctrl+C', tr('ui.hints.interrupt')],
        ], canvas.columns));
        return canvas.frame();
    }

    if (!reportPage) state.ensureSelection();
    canvas.put(0, 0, [heading(editorTitle())]);
    canvas.panel(panel, contentTitle(state, panel.innerWidth - 4));
    const summary = drawPage(canvas, state, size, panel, readingTask);
    const pickerNotice = !state.input && !e.detail && !e.changeReview ? e.picker?.notice : null;
    const settingScope = !state.input && !e.detail && e.inDraftView && e.page === 'settings'
        ? settingNotice(state.selectedRow(), state.language, canvas.columns) : '';
    const description = e.quick ? tr('quick.steps')
        : pickerNotice ? renderMessage(pickerNotice, state.language)
        : e.explanation || e.guidanceScroll !== null
            ? componentDetailPending(e, state.language) || tr('ui.refresh.read_only')
        : e.detail ? tr('ui.drawing.edit_item_format') + state.detailLabel
        : e.adding ? ''
        : settingScope ? settingScope
        : tr('ui.drawing.' + (e.page === 'layout' ? 'set_explicit_rows_priorities_and_widths'
            : e.page === 'main' ? 'choose_main_status_line_items_and_their'
                : e.page === 'subagents' ? 'choose_subagent_row_items_and_their_order'
                    : 'adjust_display_and_tool_refresh_settings'));
    const { actions, help, primaryActions } = footer(state);
    const visibleHelp = shortcuts(help, canvas.columns);
    const status = notice(state, canvas.columns);
    const remainingHelp = e.quick && !status.length
        ? shortcuts(help.slice(visibleHelp.filter(span => span.bold).length), canvas.columns) : [];
    const search = !reportPage && catalogSearchRow(state, canvas.columns, visibleHelp);
    if (!reportPage) {
        const message = search && status.length ? status : pickerNotice ? [paint(description)] : [];
        const separator = ' · ';
        const messageWidth = displayWidth(message.map(span => span.text).join(''));
        const saveNotice = e.reviewedSave || state.localized.message?.key.startsWith('editor.');
        const reserve = saveNotice ? messageWidth : Math.min(messageWidth, Math.floor(canvas.columns / 3));
        const gap = message.length ? displayWidth(separator) : 0;
        const controls = search ? shortcuts(search.remaining, canvas.columns - reserve - gap) : [];
        const top = message.length && controls.length
            ? [...clipSpans(message, canvas.columns - displayWidth(controls.map(span => span.text).join('')) - gap), paint(separator), ...controls]
            : [...message, ...controls];
        canvas.put(1, 0, top.length ? top : [paint(description)]);
        if (!e.quick) drawTabs(canvas, state.language, e.page, 2);
    }
    canvas.put(reportPage ? 1 : panel.y - 1, 0, search ? search.spans : status.length ? status : remainingHelp);
    const summaryLine = typeof summary === 'string' ? { text: summary } : summary;
    const summaryHints = state.form && !e.diagnosis && !e.packages && !e.taskViewer && !e.profiles && !e.sources && !e.groupManager && !e.alignmentManager && !e.explanation && !e.quick && !e.review && e.guidanceScroll === null
        ? shortcuts([['↑↓', tr('ui.hints.select')]], panel.innerWidth - displayWidth(summaryLine.text + ' · '))
        : [];
    if (!e.quick) canvas.content(panel, panel.innerHeight - 1, [
        ...paintLine(summaryLine, panel.innerWidth), ...(summaryHints.length ? [paint(' · '), ...summaryHints] : []),
    ]);
    canvas.put(size.actionsY, 0, shortcuts(actions, canvas.columns, primaryActions));
    canvas.put(size.helpY, 0, visibleHelp);
    if (reportPage) return canvas.frame();

    const previewHeight = size.preview.innerHeight;
    const diagnostic = diagnosisOutput(e.diagnosis, state.language, canvas.columns - (size.preview.framed ? 6 : 4), previewHeight);
    if (diagnostic) {
        canvas.panel(size.preview, diagnostic.title);
        if (!diagnostic.rows.length) canvas.content(size.preview, 0, [paint(diagnostic.empty)]);
        diagnostic.rows.forEach((row, index) => canvas.content(size.preview, index, row));
        return canvas.frame();
    }
    if (e.diagnosis) {
        canvas.panel(size.preview, tr('diagnosis.output'));
        canvas.content(size.preview, 0, [paint(tr('diagnosis.read_only'))]);
        return canvas.frame();
    }

    const preview = editorPreview(e, size.preview.innerWidth);
    const { display } = preview.draft;
    const error = renderMessage(state.previewError ?? '', state.language);
    const sample = samplePreview(e, display, state.preview, state.language, { error });
    const otherScope = preview.scope === 'main' ? 'subagent' : 'main';
    const other = size.secondaryPreview && e.quick && (e.quick.load === 'ready' || e.quick.compare) && state.preview && !error
        ? samplePreview(e, display, state.preview, state.language, { scope: otherScope }) : null;
    const capacity = previewHeight - (other ? 2 : 0);
    const overflow = sample.rows.length > capacity && capacity > 1;
    const next = !state.input && sample.rows.length ? previewRowHint(e, state.preview, state.language, state.shortcutContext) : '';
    const palette = display.use_colors
        ? tr('native.preview.palette', { palette: e.quick ? tr('values.' + display.palette) : display.palette })
        : tr('ui.drawing.colors_off');
    const caption = previewCaption(preview, state.language, size.preview.width - (size.preview.framed ? 6 : 4), [overflow ? '' : next, palette]);
    canvas.panel(size.preview, caption);
    const count = overflow ? capacity - 1 : capacity;
    if (!sample.rows.length) canvas.content(size.preview, 0, [paint(sample.empty)]);
    sample.rows.slice(0, count).forEach((row, index) => canvas.content(size.preview, index, row));
    if (overflow) {
        const remaining = sample.rows.length - count;
        const more = tr(remaining === 1 ? 'ui.drawing.more_line' : 'ui.drawing.more_lines', { remaining });
        canvas.content(size.preview, count, [paint(next ? next + ' · ' + more : more)]);
    } else if (next && sample.rows.length < capacity && !caption.includes(next)) canvas.content(size.preview, sample.rows.length, [paint(next)]);
    if (other) {
        canvas.content(size.preview, capacity, [heading(secondaryPreviewCaption(preview, otherScope, state.language))]);
        canvas.content(size.preview, capacity + 1, other.rows[0] ?? [paint(other.empty)]);
    }
    return canvas.frame();
}
