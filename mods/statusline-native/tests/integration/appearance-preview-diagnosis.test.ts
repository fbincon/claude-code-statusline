import { t } from '../../lib/i18n/index.ts';
import { expect, test } from 'claude-code/testing';
import { setup, START, RUN, PANE, keys, selectSetting, previewDraft, clientKey, reply, presentation, nodeText } from '../fixtures.ts';
import { withinBudget } from '../../ui/frame.ts';
import { Editor } from '../../lib/editor/draft.ts';
import { openColors, colorsKey, colorDraft } from '../../lib/editor/color-manager.ts';
import { diagnosisRequest, openDiagnosis, receiveDiagnosis } from '../../lib/editor/diagnosis-view.ts';
import { description, readResult } from '../fixtures.ts';
import { LANGUAGES } from '../../lib/i18n/index.ts';
import { clientProps } from '../../lib/session.ts';
import type { View } from '../../lib/session.ts';
import type { ProcessRunResult } from 'claude-code';
test('new color pages retain complete candidates outside bounded visible projections in six languages', () => {
    for (const language of LANGUAGES)
        for (const key of ['field:powerline.row_background_gradient','field:theme', 'item:foreground', 'item:background_gradient']) {
            const e = new Editor(description(), readResult());
            e.detail = { scope: 'main', id: e.draft.display.instances[0]!.id };
            openColors(e, key);
            if (key === 'field:theme') {
                e.colors!.cursor = 4;
                colorsKey(e, { key: 'return' }, language);
                expect(colorDraft(e).display.theme).toBe('ocean');
            }
            const view: View = { editor: e, language, input: null, preview: null, preferences: [], preferencesError: '', error: '', previewError: '', previewBusy: false, message: '', busy: '', uncertain: false };
            for (const [columns, rows] of [[32, 12], [72, 213], [200, 50]]) {
                const projected = clientProps(view, 1, 0, 1, columns!, rows!);
                expect(withinBudget(projected)).toBe(true);
                expect(JSON.stringify(projected).includes('"candidate":')).toBe(false);
                expect(projected.frame.some(node => typeof node[1].color === 'string')).toBe(true);
            }
            colorsKey(e, { key: 'escape' }, language);
            expect(e.draft.display.theme).toBe('classic');
        }
});
test('native color selector, temporary scenario controls and cancel preserve the saved display', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(PANE), before = JSON.stringify(f.store.draft);
    await keys(ui, '4');
    await selectSetting(ui, 'field:theme');
    await keys(ui, 'return', 'down', 'down', 'down', 'down', 'return');
    expect(previewDraft(f).display.theme).toBe('ocean');
    expect(JSON.stringify(f.store.draft)).toBe(before);
    await keys(ui, { key: 'g', ctrl: true }, { key: 'v', ctrl: true }, { key: 'w', ctrl: true });
    const preview = f.calls.filter(c => c.operation === 'preview').at(-1)!;
    expect(preview.payload.scenario).toBe('warning');
    expect(preview.payload.width <= 40).toBe(true);
    expect(f.calls.some(c => c.operation === 'apply')).toBe(false);
    await ui.unmount();
});
test('native explicit file diagnosis retains a large report in the host and returns to the same unsaved draft', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    f.behavior.process = (request, next) => request.operation === 'diagnose_file' ? { value: reply({ sample: false, scope: 'main', width: request.payload.width, source: '/tmp/input 中文.json', observed_at: null, diagnosed_at: '2026-10-28T12:00:00Z', session_id: 'session', prompt_id: null, host_version: '2.1.310', include_local: false,
            output: Array.from({ length: 64 }, (_, i) => ({ id: 'main:' + i, spans: [{ text: 'Actual input ' + i, bold: false, foreground: { kind: 'rgb', value: '#67e8f9' }, background: null }] })),
            instances: [{ id: request.payload.draft.display.instances[0].id, type_id: request.payload.draft.display.instances[0].type_id, enabled: true, reasons: [], evidence: [], rows: Array.from({ length: 512 }, (_, i) => ({ row_id: 'agent:' + i, outcome: 'visible', truncated: false, style_reasons: [{ code: 'color_quantized', owner_id: null }] })) }], host_fields: { worktree: { session_name: null, git_name: null, selected_source: null }, cache_miss: { status: 'not_observed', causes: [], last_miss_at: null, tools_added: null, tools_removed: null, system_char_delta: null } } }) } : next();
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(PANE), before = JSON.stringify(f.store.draft);
    await keys(ui, '4');
    await selectSetting(ui, 'diagnose-file');
    await keys(ui, 'return', 'return', '/tmp/input 中文.json', 'return', 'down', 'down', 'down', 'down', 'return');
    const call = f.calls.find(c => c.operation === 'diagnose_file')!;
    expect(call.payload.include_local).toBe(false);
    expect(call.payload.path).toBe('/tmp/input 中文.json');
    const body = await clientKey(ui);
    const output = (index: number) => ui.find({ in: body, type: 'Text', text: new RegExp('^Actual input ' + index + '\\b') });
    const client = await ui.find({ key: body });
    expect(await output(0)).toBeDefined();
    const origin = t('preview.evidence.input.supplied', 'en') + ' · ' + t('preview.evidence.settings.draft', 'en');
    expect(await ui.find({ in: body, type: 'Text', text: origin })).toBeDefined();
    const geometry = t('preview.evidence.geometry', 'en', { width: call.payload.width, padding: 0 });
    expect(await ui.find({ in: body, type: 'Text', text: geometry })).toBeDefined();
    expect(withinBudget(client!.props.props)).toBe(true);
    expect(JSON.stringify(client!.props.props).includes('style_reasons')).toBe(false);
    const position = async () => {
        const current = await ui.find({ key: await clientKey(ui) });
        const range = JSON.stringify(current!.props.props).match(/(\d+)–(\d+)\/(\d+)/);
        expect(range).toBeDefined();
        return range!.slice(1).map(Number);
    };
    await keys(ui, 'end');
    const [first, last, total] = await position();
    expect(last).toBe(total);
    await keys(ui, 'up');
    expect((await position())[0]).toBe(first! - 1);
    await keys(ui, 'pageup');
    expect((await position())[0]).toBe(first! - 1 - (last! - first! + 1));
    await keys(ui, 'tab', 'end');
    expect(await output(63)).toBeDefined();
    await keys(ui, 'up');
    expect(await output(63)).toBeUndefined();
    await keys(ui, 'home');
    expect(await output(0)).toBeDefined();
    const reads = () => f.calls.filter(c => c.operation === 'diagnose_file');
    expect(reads()).toHaveLength(1);
    await keys(ui, 'r');
    expect(reads()).toHaveLength(2);
    expect(reads()[1]!.payload).toEqual(call.payload);
    expect(await output(0)).toBeDefined();
    f.behavior.process = (request, next) => request.operation === 'diagnose_file' ? { deny: 'read failed' } : next();
    await keys(ui, 'R');
    expect(reads()).toHaveLength(3);
    expect(await output(0)).toBeDefined();
    await keys(ui, { key: 'g', ctrl: true }, { key: 'g', ctrl: true });
    expect(JSON.stringify(f.store.draft)).toBe(before);
    expect(f.calls.some(c => c.operation === 'apply')).toBe(false);
    await ui.unmount();
});
test('short native diagnosis pane keeps the active path and selected action visible', async ($, on) => {
    const f = setup(on);
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } });
    await keys(ui, { key: 'l', ctrl: true }, 'return', '目录/'.repeat(25) + '📁尾', 'left');
    const { frame } = await presentation(ui);
    expect(frame.some(([kind], index) => kind === 'Text' && nodeText(frame, index).endsWith('📁尾'))).toBe(true);
    expect(frame.some(([kind, props, children]) => kind === 'Text' && props.color === 'inverseText' &&
        props.backgroundColor === 'text' && children.join('') === '尾')).toBe(true);
    await keys(ui, { key: 'g', ctrl: true }, 'end');
    expect(await ui.find({ in: await clientKey(ui), type: 'Text', text: new RegExp('› ' + t('colors.cancel', 'en')) })).toBeDefined();
    expect(f.calls.some(c => c.operation === 'apply' || c.operation === 'diagnose_file')).toBe(false);
    await ui.unmount();
});
test('narrow Native diagnosis preserves a path and shows why an edit was rejected', async ($, on) => {
    const f = setup(on);
    f.store.uiLanguage = 'zh-CN';
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } });
    await keys(ui, { key: 'l', ctrl: true }, 'return', 'known-path', 'two\nlines');
    const screen = async () => {
        const { frame } = await presentation(ui);
        return frame.filter(([kind]) => kind === 'Text').flatMap(node =>
            node[2].filter(segment => typeof segment === 'string')).join(' ');
    };
    expect(await screen()).toContain('known-path');
    expect(await screen()).toContain(t('input.invalid', 'zh-CN').slice(0, 8));
    await keys(ui, 'x'.repeat(4097));
    expect(await screen()).toContain(t('input.limit', 'zh-CN', { limit: 4096 }).slice(0, 8));
    expect(await screen()).toContain('known-path');
    await keys(ui, { key: 'u', ctrl: true }, '📁'.repeat(4095) + '🚦');
    expect(await screen()).toContain('🚦');
    expect(await screen()).not.toContain(t('input.limit', 'zh-CN', { limit: 4096 }).slice(0, 8));
    await keys(ui, '📁');
    expect(await screen()).toContain('🚦');
    expect(await screen()).toContain(t('input.limit', 'zh-CN', { limit: 4096 }).slice(0, 8));
    await keys(ui, { key: 'g', ctrl: true });
    expect(await screen()).not.toContain('🚦');
    expect(f.calls.some(call => call.operation === 'diagnose_file' || call.operation === 'apply')).toBe(false);
    await ui.unmount();
});

test('narrow Native settings and search identify what is saved and what is counted', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const editor = new Editor(description(), readResult());
        const view: View = { editor, language, input: null, preview: null, preferences: [], preferencesError: '',
            error: '', previewError: '', previewBusy: false, message: '', busy: '', uncertain: false };
        const rows = () => {
            const { frame } = clientProps(view, 1, 0, 1, 32, 12);
            return frame.flatMap(([kind], index) => kind === 'Text' ? [nodeText(frame, index)] : []);
        };
        editor.page = 'settings';
        editor.setting = 'ui-language';
        expect(rows().some(row => row === t('settings.language_saves_now', language))).toBe(true);
        editor.page = 'main';
        editor.filter('main', 'zxq-unmatched-333-zxq');
        expect(rows().some(row => row.includes(t('composition.match_counts', language, { count: 0, enabled: 0 })))).toBe(true);
    }
});

test('native diagnosis at 32x12 shows the visible row count for hidden and mixed task records', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const editor = new Editor(description(), readResult());
        openDiagnosis(editor);
        editor.draft.host.padding = 12;
        editor.diagnosis!.scope = 'subagent';
        editor.diagnosis!.path = 'agent-file';
        const view: View = { editor, language, input: null, preview: null, preferences: [], preferencesError: '',
            error: '', previewError: '', previewBusy: false, message: '', busy: '', uncertain: false };
        for (const visible of [false, true]) {
            diagnosisRequest(editor, 28);
            receiveDiagnosis(editor.diagnosis!, { sample: false, scope: 'subagent', width: 28, source: 'agent-file',
                observed_at: null, diagnosed_at: '2026-11-29T00:00:00Z', session_id: null, prompt_id: null, host_version: null,
                include_local: false, instances: [], output: [{ id: 'hidden', spans: [] }, { id: 'second',
                    spans: visible ? [{ text: 'running-now', bold: false, foreground: null, background: null }] : [] }],
                host_fields: { worktree: { session_name: null, git_name: null, selected_source: null },
                    cache_miss: { status: 'not_observed', causes: [], last_miss_at: null, tools_added: null, tools_removed: null, system_char_delta: null } } });
            const { frame } = clientProps(view, 1, 0, 1, 32, 12);
            const screen = frame.flatMap(([kind], index) => kind === 'Text' ? [nodeText(frame, index)] : []);
            expect(screen.includes(t('diagnosis.visible_rows', language, { rows: Number(visible), width: 28 }))).toBe(true);
            expect(screen.some(line => line.includes(visible ? 'running-now' : t('diagnosis.no_output', language)))).toBe(true);
        }
    }
});
test('closing a pending file diagnosis keeps the editor responsive and rejects its late report', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    let finish!: (value: ProcessRunResult) => void, started!: () => void;
    const pending = new Promise<ProcessRunResult>(resolve => { finish = resolve; }), begun = new Promise<void>(resolve => { started = resolve; });
    f.behavior.process = async (request, next) => { if (request.operation !== 'diagnose_file')
        return next(); started(); return { value: await pending }; };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(PANE), before = JSON.stringify(f.store.draft);
    const diagnosing = keys(ui, { key: 'l', ctrl: true }, 'return', '/tmp/explicit.json', 'return', 'down', 'down', 'down', 'down', 'return');
    await begun;
    await keys(ui, { key: 'g', ctrl: true });
    finish(reply({ sample: false, scope: 'main', width: 60, source: 'late input report', observed_at: null, diagnosed_at: '2026-10-28T12:00:00Z', session_id: null, prompt_id: null, host_version: null, include_local: false, output: [], instances: [], host_fields: { worktree: { session_name: null, git_name: null, selected_source: null }, cache_miss: { status: 'not_observed', causes: [], last_miss_at: null, tools_added: null, tools_removed: null, system_char_delta: null } } }));
    await diagnosing;
    await ui.redraw();
    expect(await ui.find({ in: await clientKey(ui), type: 'Text', text: /late input report/ })).toBeUndefined();
    expect(JSON.stringify(f.store.draft)).toBe(before);
    await ui.unmount();
});


for(const language of LANGUAGES) test('localized actual settings entries / '+language,{timeoutMs:20000},async($,on)=>{
    const f=setup(on);f.store.uiLanguage=language;
    await $.session.start(START);await $.command.run(RUN);const ui=await $.ui.mount(PANE);
    await keys(ui,{key:'e',ctrl:true});await selectSetting(ui,'reuse-style');
    expect(await ui.find({in:await clientKey(ui),type:'Text',text:new RegExp(t('settings.reuse-style',language))})).toBeDefined();
    await keys(ui,'escape','4');
    for(const key of ['change-history','reuse-groups']){await selectSetting(ui,key);expect(await ui.find({in:await clientKey(ui),type:'Text',text:new RegExp(t('settings.'+key,language))})).toBeDefined();}
    expect(f.calls.some(c=>c.operation==='apply')).toBe(false);await ui.unmount();
});
