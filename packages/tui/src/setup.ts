import { previewWidth, type PreviewScenario } from '@fbincon/statusline-core/editor/preview-settings';
import type { Draft, PreviewResult } from '@fbincon/statusline-core/contracts/ui';
import { SetupState, type SetupEffect, type SetupViewport } from '@fbincon/statusline-core/editor/setup';
import { quickAction, quickAdjusts, quickPreviewDraft, quickView } from '@fbincon/statusline-core/editor/quick-setup';
import { isUnsupportedShortcut } from '@fbincon/statusline-core/editor/shortcut-map';
import { quickAppearanceReview } from '@fbincon/statusline-core/editor/quick-view';
import { previewCaption } from '@fbincon/statusline-core/editor/preview-view';
import { wrapText } from '@fbincon/statusline-core/editor/text';
import { t, renderMessage, type Language } from '@fbincon/statusline-core/i18n/messages';
import { terminal, type TerminalOptions } from '@fbincon/statusline-platform/terminal/session';
import { colorCapacity } from './session.js';
import { Canvas, ansiFrame, paintLine, safe } from './drawing/canvas.js';
import { heading, paint } from './theme.js';
import { shortcuts, type Hint } from './drawing/shortcuts.js';
import { canvasSize, MIN_COLUMNS, MIN_ROWS } from './layout.js';

export interface SetupAdapter {
    preset(draft: Draft, id: string): Draft;
    preview(draft: Draft, width: number,scenario?:PreviewScenario): PreviewResult;
    review(draft: Draft, language: Language): string[];
    language(language: Language): void;
}
function setupPage(state: SetupState, adapter: SetupAdapter, columns: number, rows: number) {
    const tr = (key: string) => t('setup.' + key, state.language);
    const quick = state.phase === 'quick' ? state.quick : null;
    const waiting = quick && !quick.compare && quick.load !== 'ready';
    const draft = waiting ? null : quick ? quickPreviewDraft(quick) : state.candidate;
    const target = t('profiles.user', state.language);
    const context = quick ? { target, fullTarget: target, pending: false, saved: quick.base, saveAction: tr('save') } : undefined;
    const previewRows = (draft || quick) && state.phase !== 'checks' ? Math.max(2, Math.min(6, Math.floor((rows - 10) / 4))) : 0;
    const bottom = rows - 3 - previewRows - Number(previewRows > 0);
    const width = columns - 2, height = bottom - 3;
    const menu = state.choices.map(choice => tr(choice === 'keep' && !state.facts.hasDisplay ? 'keep_defaults' : choice));
    const action = state.choices[state.selected];
    const checks = (select?: 'ok' | 'issues') => state.facts.checks.filter(check => !select || (check.level === 'OK') === (select === 'ok'))
        .map(check => '[' + check.level + '] ' + renderMessage(check.message, state.language));
    const notes = state.facts.notes.map(note => renderMessage(note, state.language));
    let detail: string[] = [];
    if (state.phase === 'checks') {
        detail = state.facts.canSave ? [...checks(), ...notes] : [tr('blocked'), ...checks('issues'), ...notes, ...checks('ok')];
    } else if (state.phase === 'review') {
        const effects = action === 'integrate' ? [tr('review_note')]
            : action === 'save' ? [tr('review_save_only')] : [];
        if (state.quick && state.candidate?.display.separator_style === 'powerline')
            effects.push(...quickAppearanceReview(state.quick, state.language));
        if (action === 'integrate') effects.push(...state.facts.resources.map(path => tr('resource') + ': ' + path));
        detail = [...(!state.facts.canIntegrate ? [tr('integration_blocked'), ...checks('issues')] : []), ...notes.slice(0, 1), ...effects, ...notes.slice(1),
            ...adapter.review(state.candidate!, state.language)];
    }
    const lines = wrapText(detail.map(safe), width), detailCapacity = Math.max(0, height - menu.length);
    const viewport: SetupViewport = { language: state.language, width, height, detailCount: lines.length, detailCapacity, ...context };
    return { quick, context, draft, previewRows, bottom, viewport, menu, lines };
}

export function setupFrame(state: SetupState, adapter: SetupAdapter, terminalColumns: number, terminalRows: number, colors = colorCapacity()): string {
    const canvas = new Canvas(terminalColumns, terminalRows), { columns, rows } = canvas;
    const tr = (key: string) => t('setup.' + key, state.language);
    canvas.line(0, tr('title'), true);
    if (columns < MIN_COLUMNS || rows < MIN_ROWS) {
        canvas.line(2, tr('small'));
        canvas.line(rows - 1, 'Esc ' + tr('cancel'));
        return ansiFrame(canvas.frame(), colors);
    }
    const { quick, context, draft, previewRows, bottom, viewport, menu, lines } = setupPage(state, adapter, columns, rows);
    const preset = state.quick ? t('presets.' + state.quick.preset, state.language) : '';
    const section = quick ? t('quick.' + quick.step, state.language) : state.phase === 'review' ? preset : '';
    canvas.line(1, tr(state.phase) + (section ? ' · ' + section : ''), true);
    const { connection, draft: initial, hasDisplay } = state.facts;
    canvas.line(2, tr('display_state.' + (!initial ? 'unknown' : hasDisplay ? 'existing' : 'default')) + ' · ' + tr('connection.' + connection));
    const { width, height, detailCapacity } = viewport;
    if (quick) {
        quickView(quick, state.language, width, height, context)
            .forEach((row, index) => canvas.put(index + 3, 1,
                row.kind === 'heading' ? [heading(row.text)] : paintLine(row, width, row.selected), width));
    } else {
        menu.forEach((text, index) => canvas.line(3 + index, (state.selected === index ? '> ' : '  ') + text, false, state.selected === index, 1));
        const offset = Math.min(state.scroll, Math.max(0, lines.length - detailCapacity));
        lines.slice(offset, offset + detailCapacity).forEach((line, i) => canvas.line(3 + menu.length + i, line, false, false, 1));
    }
    if (previewRows && draft) {
        const columns = previewWidth(width, state.previewWidth);
        const preview = adapter.preview(draft, columns, state.previewScenario);
        const allRows = quick ? preview[quick.previewScope === 'subagent' ? 'subagents' : 'main'] : [...preview.main, ...preview.subagents];
        const offset = state.previewOffset % Math.max(1, allRows.length);
        const sample = allRows.slice(offset, offset + previewRows);
        const subject = quick ? quick.compare ? 'opening-draft' : 'preset'
            : state.phase === 'review' ? 'candidate' : 'draft';
        canvas.line(bottom, previewCaption({ draft, subject, scope: quick?.previewScope ?? 'both', scenario: state.previewScenario, width: columns },
            state.language, width, quick && !quick.compare ? [preset] : []), true);
        if (sample.length) {
            sample.forEach((row, index) => canvas.put(bottom + 1 + index, 1, row.map(span => ({ ...paint(span.text), ...span })), width));
        } else {
            const subagents = quick?.previewScope === 'subagent';
            const empty = subagents && !draft.display.subagents.enabled ? 'preview.empty_subagents_off'
                : subagents && ['no-agents', 'missing'].includes(state.previewScenario) ? 'preview.empty_no_agents' : 'preview.empty_no_values';
            canvas.line(bottom + 1, t(empty, state.language), false, false, 1);
        }
    } else if (quick) {
        canvas.line(bottom, t(quick.load === 'error' ? 'quick.failed' : 'quick.wait', state.language), true);
    }
    const hint = (key: string, label: string): Hint => [key, t(label, state.language)];
    const action = quick ? t(quickAction(quick), state.language) : menu[state.selected]!;
    const browsing = quick?.step === 'scenario';
    const sampleControls: Hint[] = quick ? [
        ...(browsing ? [hint('A', 'quick.appearance'), hint('C', quick.compare ? 'quick.candidate' : 'quick.compare')] : []),
        hint('Tab', 'ui.hints.preview'),
    ] : [];
    if (state.message) canvas.line(rows - 3, renderMessage(state.message, state.language));
    else canvas.put(rows - 3, 0, shortcuts(sampleControls, columns));
    const controls: Hint[] = [
        hint('L', 'setup.change_language'),
        ...(quick || menu.length > 1 ? [hint('↑↓', 'ui.hints.select')] : []),
        ...(browsing ? [hint('←→', 'quick.group')] : quick && quickAdjusts(quick) ? [hint('←→', 'ui.hints.adjust')] : []),
        ...(quick || lines.length > detailCapacity ? [hint('PgUp/PgDn', 'ui.hints.scroll')] : []),
        ...(previewRows ? [hint('Ctrl+V/W/N', 'preview.controls')] : []),
    ];
    canvas.put(rows - 2, 0, shortcuts([
        ['Enter', action], ['Esc', tr('cancel')],
        ...(state.phase !== 'checks' ? [hint('Backspace', 'ui.hints.back')] : []),
    ], columns));
    canvas.put(rows - 1, 0, shortcuts(controls, columns));
    return ansiFrame(canvas.frame(), colors);
}
export async function runSetup(state: SetupState, adapter: SetupAdapter, options: TerminalOptions = {}): Promise<SetupEffect> {
    let colors = 16;
    let displayedReview: Draft | null = null;
    return terminal<SetupEffect>({
        ready: capability => { colors = capability.colors; },
        draw: (columns, rows) => {
            const frame = setupFrame(state, adapter, columns, rows, colors);
            displayedReview = state.phase === 'review' && columns >= MIN_COLUMNS && rows >= MIN_ROWS ? state.candidate : null;
            return frame;
        },
        key: (event, terminalColumns, terminalRows) => {
            if (event.paste || event.text || event.overflow || isUnsupportedShortcut(event)) return null;
            const { columns, rows } = canvasSize(terminalColumns, terminalRows);
            const key = event.ctrl&&['v','w','n'].includes(event.key)?({'v':'preview-scenario','w':'preview-width','n':'preview-next'}[event.key]!) : event.ctrl && event.key === 'c' ? 'interrupt' : event.ctrl && event.key === 'g' ? 'cancel' : event.ctrl ? '' : event.key;
            if ((columns < MIN_COLUMNS || rows < MIN_ROWS) && !['escape','cancel','interrupt'].includes(key)) return null;
            const viewport = key === 'pageup' || key === 'pagedown' ? setupPage(state, adapter, columns, rows).viewport : undefined;
            const oldLanguage = state.language, result = state.key(key, viewport);
            if (state.phase !== 'review') displayedReview = null;
            // Raw input may include the Enter that opens review and another that applies it.
            if ((result === 'save' || result === 'integrate') && (!displayedReview || displayedReview !== state.candidate)) return null;
            if (result === 'language') {
                try { adapter.language(state.language); state.message = null; }
                catch { state.language = oldLanguage; state.message = { key: 'setup.language_failed', params: {}, fallback: t('setup.language_failed', oldLanguage) }; }
            } else if (result === 'preset') {
                const { base, preset } = state.quick!;
                try { state.receive(adapter.preset(base, preset)); }
                catch { state.presetFailed(); }
            } else return result;
            return null;
        },
        interrupted: () => 'interrupt', timeout: () => 'interrupt',
    }, options);
}
