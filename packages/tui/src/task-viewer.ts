import { taskViewerKey, type TaskViewer } from '@fbincon/statusline-core/editor/task-viewer';
import { isUnsupportedShortcut } from '@fbincon/statusline-core/editor/shortcut-map';
import { renderMessage, t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { terminal, type TerminalOptions } from '@fbincon/statusline-platform/terminal/session';
import { Canvas, ansiFrame } from './drawing/canvas.js';
import { taskReportStatus, taskRowSpans } from './drawing/presentation.js';
import { shortcuts, taskFooter, taskHelpKey } from './drawing/shortcuts.js';
import { heading, paint } from './theme.js';
import type { Backend } from './session.js';
import { ForegroundRefresh } from './foreground-refresh.js';
import { externalTaskRows, taskRefresh } from './report-refresh.js';
import { canvasSize, usesReportRows } from './layout.js';

const MIN_TASK_VIEW_ROWS = 4;

function standaloneRows(view: TaskViewer, columns: number, rows: number) {
    const size = canvasSize(columns, rows);
    return externalTaskRows(view, size.columns, Math.max(1, size.rows - 3));
}

export function taskFrame(view: TaskViewer, columns: number, rows: number, reading = false) {
    const canvas = new Canvas(columns, rows);
    const title = t('task.title', view.language);
    if (canvas.rows < MIN_TASK_VIEW_ROWS) {
        canvas.put(0, 0, [heading(title)]);
        if (canvas.rows > 1) canvas.line(1, t('task.controls.too_small', view.language));
        if (canvas.rows > 2) canvas.put(2, 0, shortcuts(view.input
            ? [['Esc/Ctrl+G', t('ui.hints.cancel', view.language)], ['Ctrl+C', t('ui.hints.interrupt', view.language)]]
            : [[view.evidence ? 'Q' : 'Q/Esc', t('task.close', view.language)]], canvas.columns));
        return canvas.frame();
    }
    if (canvas.rows === MIN_TASK_VIEW_ROWS && view.input && view.inputError)
        canvas.put(0, 0, [paint(renderMessage(view.inputError, view.language), true)]);
    else canvas.put(0, 0, [heading(title), paint(' · ' + taskReportStatus(view, reading))]);
    standaloneRows(view, canvas.columns, canvas.rows).forEach((row, index) => {
        const y = index + 1;
        if (row.selected) canvas.line(y, ' '.repeat(canvas.columns), false, true);
        canvas.put(y, 0, taskRowSpans(row, canvas.columns));
    });
    const { actions, help } = taskFooter(view);
    canvas.put(canvas.rows - 2, 0, shortcuts(actions, canvas.columns));
    canvas.put(canvas.rows - 1, 0, shortcuts(help, canvas.columns));
    return canvas.frame();
}
export async function runTaskViewer(view: TaskViewer, backend: Backend, options: TerminalOptions = {}, language?: Language): Promise<number> {
    const output = options.output ?? process.stdout;
    const refresh = new ForegroundRefresh(() => {
        // The title and two control rows need space alongside the report.
        return canvasSize(output.columns || 80, output.rows || 24).rows >= MIN_TASK_VIEW_ROWS ? taskRefresh(view, backend, language) : null;
    }, options.now);
    let colors = 16;
    return terminal<number>({
        ready: capability => { colors = capability.colors; },
        observe: submit => { refresh.bind(submit); refresh.tick(); },
        closing: () => refresh.close(),
        draw: (columns, rows) => ansiFrame(taskFrame(view, columns, rows, refresh.isReading(view)), colors),
        key: (event, columns, rows) => {
            if (isUnsupportedShortcut(event)) return null;
            if (event.ctrl && !event.paste && !event.text && !event.overflow && event.key.toLowerCase() === 'c')
                return 130;
            if (taskHelpKey(view, event)) return null;
            if (!view.input && usesReportRows(event)) standaloneRows(view, columns, rows);
            const effect = taskViewerKey(view, event);
            if (effect === 'close')
                return 0;
            if (effect === 'read')
                refresh.immediate();
            return null;
        },
        interrupted: signal => signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 129,
        timeout: () => 0,
    }, options);
}
