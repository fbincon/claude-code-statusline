import { DIAGNOSTIC_PATH_MAX_CODE_POINTS, type DiagnoseResult, type Draft, type Scope } from '../contracts/ui.js';
import type { Editor } from './draft.js';
import { copyDraft } from './draft.js';
import { inputKey, prefixedInputView, textInput, type TextInput, type TextKey } from './text-input.js';
import { renderMessage, t, text, type Language, type LocalizedText } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import { targetDescription, targetLabel } from './profile-manager.js';
import { presentationDetails, presentationEvidence } from './preview-evidence.js';
import type { EditorLine } from './hints.js';
import { itemDetailBullet, itemDetailSection, itemDetailWindow, wrapItemDetailRows, type ItemDetailBlock, type ItemDetailRow } from './item-detail.js';

type DiagnosisPayload = { draft: Draft; path: string; scope: Scope; observed_at: string | null; include_local: boolean };
type DiagnosisSelection = { payload: DiagnosisPayload; target: LocalizedText };

export interface DiagnosisView {
    path: string;
    scope: Scope;
    observedAt: string;
    includeLocal: boolean;
    cursor: number;
    input: TextInput | null;
    inputError: LocalizedText | null;
    result: DiagnoseResult | null;
    visibleOutput: DiagnoseResult['output'];
    error: LocalizedText | string | null;
    request: DiagnosisSelection | null;
    reportRequest: DiagnosisSelection | null;
    reportError: LocalizedText | string | null;
    scroll: number;
    outputScroll: number;
    reportFocus: 'details' | 'output';
    busy: boolean;
    report: boolean;
    generation: number;
}

export function openDiagnosis(e: Editor): void {
    e.diagnosis = { path: '', scope: e.detail?.scope ?? (e.page === 'subagents' ? 'subagent' : 'main'),
        observedAt: '', includeLocal: false, cursor: 0, input: null, inputError: null, result: null, visibleOutput: [], error: null, scroll: 0,
        request: null, reportRequest: null, reportError: null, outputScroll: 0, reportFocus: 'details', busy: false, report: false, generation: 0 };
}

export function receiveDiagnosis(view: DiagnosisView, result: DiagnoseResult): void {
    const previous = view.result;
    const request = view.request;
    const reread = !!previous && view.report && !!request && request === view.reportRequest;
    if ((request && result.scope !== request.payload.scope) || (reread && (result.source !== previous.source ||
        result.include_local !== previous.include_local || result.observed_at !== previous.observed_at))) {
        receiveDiagnosisFailure(view, text('diagnose.error.read'));
        return;
    }
    if (!reread) view.reportRequest = request ? { ...request, payload: { ...request.payload, path: result.source } } : null;
    view.request = null;
    view.result = result;
    // The callback retains an empty record for each hidden task. Only painted
    // cells belong in the editor's output count, scroll window and focus order.
    view.visibleOutput = result.output.filter(row => row.spans.some(span =>
        displayWidth(span.background === null ? span.text.trim() : span.text) > 0));
    view.reportError = null;
    if (!reread) view.error = null;
    view.report = true;
    if (!reread) {
        view.scroll = 0;
        view.outputScroll = 0;
    }
    if (!reread || view.visibleOutput.length <= 1) view.reportFocus = 'details';
}

export function receiveDiagnosisFailure(view: DiagnosisView, message: LocalizedText | string): void {
    view.request = null;
    if (view.report) {
        view.reportError = message;
        return;
    }
    view.error = message;
    if (typeof message === 'string') return;
    switch (message.key) {
        case 'diagnose.error.path':
        case 'diagnose.error.file':
        case 'diagnose.error.read':
        case 'diagnose.error.json':
        case 'diagnose.error.input':
            view.cursor = 0;
            break;
        case 'diagnose.error.scope':
            view.cursor = 1;
            break;
        case 'diagnose.error.time':
            view.cursor = 2;
            break;
    }
}

const formActions = ['edit', 'adjust', 'edit', 'toggle', 'read file', 'previous report', 'back'] as const;
export function diagnosisControls(view: DiagnosisView) {
    if (view.report) return {
        enter: null,
        tab: view.visibleOutput.length > 1 ? view.reportFocus === 'details' ? 'report output' : 'report details' : null,
        refresh: !!view.reportRequest && !view.busy,
    } as const;
    return { enter: view.input ? 'accept' : view.cursor === 4 && view.busy ? null : formActions[view.cursor], tab: null, refresh: false };
}

export function diagnosisRequest(e: Editor, width: number) {
    const v = e.diagnosis!;
    v.request = v.report && v.reportRequest ? v.reportRequest : {
        payload: { draft: copyDraft(e.draft), path: v.path, scope: v.scope, observed_at: v.observedAt || null, include_local: v.includeLocal },
        target: targetDescription(e),
    };
    return { ...v.request.payload, width };
}
export function diagnosisKey(e: Editor, event: TextKey, language: Language = 'en', width = 80, capacity = 8, outputCapacity = 2): 'diagnoseFile' | null {
    const v = e.diagnosis!, key = event.key;
    const cancel = !event.text && !event.paste && !event.meta && (key === 'escape' || event.ctrl && key.toLowerCase() === 'g');
    if (v.input) {
        if (cancel) {
            v.input = null;
            v.inputError = null;
            return null;
        }
        if (key === 'return' && !event.text && !event.paste && !event.ctrl && !event.meta) {
            v.generation++;
            if (v.cursor === 0)
                v.path = v.input.value;
            else
                v.observedAt = v.input.value;
            v.input = null;
            v.inputError = null;
            v.error = null;
        }
        else if (event.overflow) {
            v.inputError = text('input.overflow');
        }
        else {
            const limit = v.cursor === 0 ? DIAGNOSTIC_PATH_MAX_CODE_POINTS : 128;
            const edited = inputKey(v.input.value, v.input, event, limit);
            if (edited.error) v.inputError = text('input.' + edited.error, { limit });
            else if (edited.state.value !== v.input.value) v.inputError = null;
            v.input = edited.state;
        }
        return null;
    }
    if (event.text || event.paste || event.meta || event.overflow)
        return null;
    if (cancel) {
        if (v.report) {
            v.report = false;
            v.generation++;
        }
        else
            e.diagnosis = null;
        return null;
    }
    if (v.report && v.result) {
        if (event.ctrl) return null;
        if (key.toLowerCase() === 'r' && diagnosisControls(v).refresh) {
            v.generation++;
            v.reportError = null;
            return 'diagnoseFile';
        }
        if (key === 'tab' && diagnosisControls(v).tab) {
            v.reportFocus = v.reportFocus === 'details' ? 'output' : 'details';
        } else if (['up', 'down', 'pageup', 'pagedown', 'home', 'end'].includes(key)) {
            if (v.reportFocus === 'output')
                v.outputScroll = itemDetailWindow(v.visibleOutput, v.outputScroll, outputCapacity, key).start;
            else v.scroll = itemDetailWindow(reportLines(e, language, width), v.scroll, capacity, key).start;
        }
        return null;
    }
    if (event.ctrl)
        return null;
    if (['up', 'down', 'tab'].includes(key)) {
        v.cursor = Math.max(0, Math.min(6, v.cursor + (key === 'up' ? -1 : 1)));
        if (v.cursor === 5 && !v.result) v.cursor = key === 'up' ? 4 : 6;
    }
    if (key === 'home')
        v.cursor = 0;
    if (key === 'end')
        v.cursor = 6;
    if (['return', 'left', 'right'].includes(key)) {
        if (v.cursor === 0 || v.cursor === 2) {
            v.generation++;
            v.input = textInput(v.cursor === 0 ? v.path : v.observedAt);
        }
        if (v.cursor === 1) {
            v.generation++;
            v.scope = v.scope === 'main' ? 'subagent' : 'main';
            v.error = null;
        }
        if (v.cursor === 3) {
            v.generation++;
            v.includeLocal = !v.includeLocal;
            v.error = null;
        }
        if (key !== 'return') return null;
        if (v.cursor === 4 && !v.busy) {
            if (!v.path.trim()) {
                v.cursor = 0;
                v.error = text('diagnosis.path_required');
                return null;
            }
            v.error = null;
            v.generation++;
            return 'diagnoseFile';
        }
        if (v.cursor === 5 && v.result) {
            v.generation++;
            v.report = true;
        }
        if (v.cursor === 6)
            e.diagnosis = null;
    }
    return null;
}
function reportLines(e: Editor, language: Language, width: number): ItemDetailRow[] {
    const view = e.diagnosis!, r = view.result!;
    const request = view.reportRequest;
    const presentation = request && presentationEvidence('supplied', 'draft', r.scope, r.width, request.payload.draft.host.padding);
    const tr = (key: string, params: Record<string, unknown> = {}) => t('diagnose.' + key, language, params);
    const lines: ItemDetailBlock[] = [
        { kind: 'heading', text: t('diagnosis.visible_rows', language, { rows: view.visibleOutput.length, width: r.width }) },
        ...(view.reportError ? [{ kind: 'note' as const, text: t('task.viewer.retained', language, { time: r.diagnosed_at }) }] : []),
        { kind: 'body', text: t(r.include_local ? 'diagnosis.with_local' : 'diagnosis.input_only', language) },
        ...presentationDetails(presentation ?? undefined, language).map(text => ({ kind: 'body' as const, text })),
        { kind: 'body', text: tr('source', { value: r.source }) },
        ...(request ? [{ kind: 'body' as const, text: t('diagnosis.report_target', language, { target: request.target }) }] : []),
        { kind: 'body', text: t('diagnosis.scope', language) + ' · ' + t('review.sections.' + r.scope, language) },
        { kind: 'body', text: tr('times', { input: r.observed_at ?? tr('unknown'), now: r.diagnosed_at }) },
        { kind: 'body', text: tr('identity', { session: r.session_id ?? tr('unknown'), prompt: r.prompt_id ?? tr('unknown') }) },
    ];
    if (r.scope_label_condition) lines.push({ kind: 'body', text: tr('scope.' + r.scope_label_condition) });
    for (const item of r.instances) {
        const component: ItemDetailBlock[] = [];
        for (const row of item.rows) {
            component.push(itemDetailBullet(row.row_id + ': ' + tr('layout.' + row.outcome) + (row.truncated ? ' · ' + tr('layout.truncated') : '')));
            for (const reason of row.style_reasons ?? [])
                component.push(itemDetailBullet(t('explain.style.' + reason.code, language) + (reason.owner_id ? ' (' + reason.owner_id + ')' : '')));
        }
        for (const { code } of item.reasons)
            component.push(itemDetailBullet(t(code === 'host_supported' ? 'diagnosis.host_supported' : 'explain.reason.' + code, language)));
        for (const evidence of item.evidence) {
            component.push(itemDetailBullet(tr('evidence', { source: evidence.source, scope: evidence.scope,
                status: tr('status.' + evidence.status), time: evidence.observed_at ?? tr('unknown'), freshness: tr('freshness.' + evidence.freshness) })));
            for (const field of evidence.fields)
                component.push({ kind: 'body', prefix: 'indent', text: field.path + ': ' + tr('status.' + field.status) });
        }
        lines.push(...itemDetailSection(e.instanceLabel(r.scope, item.id, language) + ' (' + item.id + ')', component));
    }
    lines.push({ kind: 'body', text: '' }, { kind: 'note', text: tr('limits') });
    return wrapItemDetailRows(lines, width);
}

export function diagnosisOutput(view: DiagnosisView | null, language: Language, titleWidth: number, capacity: number) {
    if (!view?.report || !view.result) return null;
    const output = view.visibleOutput;
    const window = itemDetailWindow(output, view.outputScroll, capacity);
    const active = view.reportFocus === 'output' ? '› ' : '';
    const range = output.length > capacity ? ' ' + window.summary : '';
    const title = t('diagnosis.output', language);
    const label = displayWidth(active + title + range) <= titleWidth ? title : t('diagnosis.output_short', language);
    return { title: active + label + range, rows: window.rows.map(row => row.spans), empty: t('diagnosis.no_output', language) };
}

type DiagnosisLine = EditorLine & { kind?: ItemDetailRow['kind'] };

export function diagnosisPage(e: Editor, language: Language, width: number, capacity: number): { lines: readonly DiagnosisLine[]; summary: EditorLine } {
    const v = e.diagnosis!;
    const count = Math.max(1, capacity);
    if (v.report && v.result) {
        const window = itemDetailWindow(reportLines(e, language, width), v.scroll, count);
        const focus = v.reportFocus === 'details' ? '› ' : '';
        const status = v.busy ? t('diagnosis.busy', language) : v.reportError && renderMessage(v.reportError, language);
        return { lines: window.rows, summary: { text: status || focus + t('diagnosis.details', language) + ' ' + window.summary } };
    }

    const fields = [
        [t('diagnosis.path', language), v.path],
        [t('diagnosis.scope', language), t('review.sections.' + v.scope, language)],
        [t('diagnosis.time', language), v.observedAt || t('diagnose.unknown', language)],
        [t('diagnosis.local', language), t(v.includeLocal ? 'values.on' : 'values.off', language)],
        [t(v.busy ? 'diagnosis.busy' : 'diagnosis.run', language)],
        [t('diagnosis.previous', language)],
        [t('colors.cancel', language)],
    ] as const;
    const lines: DiagnosisLine[] = [{ text: clip(t('diagnosis.target', language, { target: targetLabel(e, language) }), width) }];
    let selected = 0;
    for (const [index, [label, value]] of fields.entries()) {
        if (index === 5 && !v.result) continue;
        if (index === v.cursor) selected = lines.length;
        if (index === v.cursor && v.input) {
            const prefix = '› ' + clip(label, Math.floor(width / 2)) + ' ';
            lines.push(prefixedInputView(prefix, { ...v.input }, width));
        } else {
            const content = value === undefined ? label : label + ': ' + value;
            lines.push({ text: clip((index === v.cursor ? '› ' : '  ') + content, width) });
        }
    }
    const fieldError = v.input && v.inputError
        ? wrapItemDetailRows([{ kind: 'error', text: renderMessage(v.inputError, language) }], width)
        : [];
    const error = v.error && !fieldError.length
        ? wrapItemDetailRows([{ kind: 'error', text: renderMessage(v.error, language) }], width)
        : [];
    const visibleFieldError = fieldError.slice(0, count - 1);
    const visibleError = error.slice(0, count - 1);
    const available = count - visibleError.length - visibleFieldError.length;
    const start = Math.max(0, selected + 1 - available);
    const visibleFields = lines.slice(start, start + available);
    visibleFields.splice(selected + 1 - start, 0, ...visibleFieldError);
    const hiddenError = !visibleError.length && !visibleFieldError.length ? fieldError[0] ?? error[0] : undefined;
    return { lines: [...visibleError, ...visibleFields],
        summary: { text: hiddenError?.text ?? t('diagnosis.read_only', language) } };
}
