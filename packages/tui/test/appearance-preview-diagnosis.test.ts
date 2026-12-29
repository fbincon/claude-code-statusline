import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import type { ReadStream, WriteStream } from 'node:tty';
import { fixture, plain } from './fixtures.js';
import { LANGUAGES, t, text } from '@fbincon/statusline-core/i18n/messages';
import type { DiagnoseResult } from '@fbincon/statusline-core/contracts/ui';
import { BackendError } from '@fbincon/statusline-core/editor/backend';
import { openColors, colorsKey, colorDraft } from '@fbincon/statusline-core/editor/color-manager';
import { receivePreset } from '@fbincon/statusline-core/editor/quick-setup';
import { openDiagnosis, diagnosisKey, diagnosisPage, diagnosisRequest, receiveDiagnosis, receiveDiagnosisFailure,
    diagnosisControls, diagnosisOutput } from '@fbincon/statusline-core/editor/diagnosis-view';
import { THEME_IDS } from '@fbincon/statusline-core/editor/themes';
import { SetupState } from '@fbincon/statusline-core/editor/setup';
import { frame } from '../src/drawing.js';
import { dimensions } from '../src/layout.js';
import { Session, type Backend } from '../src/session.js';
import { paint } from '../src/theme.js';

const diagnosticReport = (source: string, lines: string[]): DiagnoseResult => ({
    sample: false, scope: 'main', width: 60, source, observed_at: null, diagnosed_at: '2026-11-01T10:00:00Z',
    session_id: null, prompt_id: null, host_version: null, include_local: false, instances: [],
    output: lines.map((line, index) => ({ id: String(index), spans: [paint(line)] })),
    host_fields: { worktree: { session_name: null, git_name: null, selected_source: null },
        cache_miss: { status: 'not_observed', causes: [], last_miss_at: null, tools_added: null, tools_removed: null, system_char_delta: null } },
});

test('diagnosis keeps the current field and grapheme caret visible on short terminals', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const s = fixture(language);
        s.key({ key: 'l', ctrl: true });
        s.key({ key: 'return' });
        const path = '目录/'.repeat(25) + '📁尾';
        s.key({ key: path, paste: true });
        for (const rows of [18, 19, 20, 24]) {
            const screen = frame(s, 64, rows);
            assert(screen.rows.some(row => row.some((span, index) => span.reverse && span.text === ' ' &&
                row[index - 1]?.text.endsWith('📁尾'))));
        }
        s.key({ key: 'left' });
        s.key({ key: 'left' });
        assert(frame(s, 64, 18).rows.some(row => row.some(span => span.reverse && span.text === '📁')));
        assert.equal(s.editor.diagnosis!.input?.value, path);
        s.key({ key: 'g', ctrl: true });
        s.key({ key: 'end' }, 64, 18);
        assert(plain(s, 64, 18).join('\n').includes('› ' + t('colors.cancel', language)));
        assert.equal(s.editor.diagnosis!.path, '');
    }
});

test('diagnosis describes rejected path input next to the preserved field', async () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language);
        let reads = 0;
        const session = new Session(state, { request(operation: string, payload: { path: string; width: number }) {
            assert.equal(operation, 'diagnose_file');
            assert.equal(payload.path, '/fixture.json');
            reads++;
            return { ...diagnosticReport(payload.path, []), width: payload.width };
        } } as Backend);
        await session.key({ key: 'l', ctrl: true }, 64, 18);
        await session.key({ key: 'return' }, 64, 18);
        const paste = (key: string) => session.key({ key, paste: true }, 64, 18);
        const v = state.editor.diagnosis!, before = structuredClone(state.editor.draft);
        const unicodePath = '📁'.repeat(4096);
        await paste(unicodePath);
        const accepted = structuredClone(v.input);
        assert.equal(accepted?.value, unicodePath);
        assert.equal(Boolean(v.inputError), false);
        await paste('📁');
        assert.deepEqual(v.input, accepted);
        assert.equal(v.inputError?.key, 'input.limit');
        await session.key({ key: 'u', ctrl: true }, 64, 18);
        await paste('/fixture');
        const original = structuredClone(v.input);
        for (const [input, expected] of [
            ['broken\npath', 'input.invalid'],
            ['界'.repeat(4089), 'input.limit'],
        ] as const) {
            await paste(input);
            assert.deepEqual(v.input, original);
            assert.equal(v.inputError?.key, expected);
            for (const [width, height] of [[64, 18], [120, 30]] as const) {
                const frame = plain(state, width, height);
                const field = frame.findIndex(line => line.includes('/fixture'));
                assert(field >= 0);
                assert(frame[field + 1]?.includes(t(expected, language, { limit: 4096 }).slice(0, 16)));
            }
        }
        await session.key({ key: 'input-overflow', overflow: true }, 64, 18);
        assert.equal(v.inputError?.key, 'input.overflow');
        assert.deepEqual(v.input, original);
        assert.equal(v.path, '');
        assert.equal(reads, 0);
        await paste('.json');
        assert.equal(v.inputError, null);
        await session.key({ key: 'return' }, 64, 18);
        for (let i = 0; i < 4; i++) await session.key({ key: 'down' }, 64, 18);
        await session.key({ key: 'return' }, 64, 18);
        assert.equal(reads, 1);
        assert.deepEqual(state.editor.draft, before);
    }
});

test('file diagnosis starts at the first output row and both panes scroll by their visible capacity', () => {
    const s = fixture();
    s.preview = { sample: true, main: [[paint('First sample row')], [paint('Second sample row')]], subagents: [] };
    s.key({ key: 'n', ctrl: true }, 64, 18);
    openDiagnosis(s.editor);
    const view = s.editor.diagnosis!;
    view.path = 'test file';
    s.editor.draft.host.padding = 3;
    const request = diagnosisRequest(s.editor, dimensions(64, 18).preview.innerWidth);
    const report = diagnosticReport(request.path, Array.from({ length: 40 }, (_, i) => 'report line ' + i));
    receiveDiagnosis(view, { ...report, width: request.width });
    const compact = plain(s, 64, 18).join('\n');
    assert(compact.includes('report line 0'));
    assert(compact.includes(t('preview.evidence.input.supplied', 'en')));
    assert(compact.includes(t('preview.evidence.geometry', 'en', { width: request.width, padding: 3 })));
    const window = (rows: number) => {
        const summary = plain(s, 80, rows).join('\n').match(/(\d+)–(\d+)\/(\d+)/u);
        assert(summary, 'missing page position');
        return summary.slice(1).map(Number);
    };
    s.key({ key: 'end' }, 80, 24);
    const [first, last, total] = window(24);
    assert.equal(last, total);
    assert(first! > 1, 'the fixture must span multiple pages of report details');
    s.key({ key: 'up' }, 80, 24);
    assert.deepEqual(window(24), [first! - 1, total! - 1, total]);
    const [resized] = window(18);
    s.key({ key: 'pageup' }, 80, 18);
    assert.equal(window(18)[0], Math.max(1, resized! - (dimensions(80, 18).content.innerHeight - 1)));
    s.key({ key: 'home' }, 80, 18);
    assert.equal(window(18)[0], 1);
    s.key({ key: 'tab' }, 64, 18);
    s.key({ key: 'end' }, 64, 18);
    assert(plain(s, 64, 18).some(row => row.includes('report line 39')));
    s.key({ key: 'up' }, 64, 18);
    assert(!plain(s, 64, 18).some(row => row.includes('report line 39')));
    s.key({ key: 'home' }, 64, 18);
    assert(plain(s, 64, 18).some(row => row.includes('report line 0')));
    assert.equal(s.editor.diagnosis!.scroll, 0);
    s.key({ key: 'g', ctrl: true }, 64, 18);
    s.key({ key: 'g', ctrl: true }, 64, 18);
    assert(plain(s, 64, 18).some(row => row.includes('Second sample row')));
});

test('file diagnosis retains the original draft, target and fitting evidence across refresh and failure', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), e = state.editor;
        e.baseline = { ...e.baseline, configuration: { target: { kind: 'profile', id: 'old-profile' },
            profile_id: 'old-profile', profile_name: 'Original scheme', project_root: null, reason: 'named', shared_projects: [] } };
        e.draft.host.padding = 11;
        openDiagnosis(e);
        const view = e.diagnosis!;
        view.path = 'capture.json';
        const initial = diagnosisRequest(e, 16);
        assert(!Object.hasOwn(initial, 'target'));
        assert.equal(initial.draft.host.padding, 11);
        receiveDiagnosis(view, { ...diagnosticReport('/fixture/capture.json', ['saved output']), width: 16 });
        e.baseline = { ...e.baseline, configuration: { ...e.baseline.configuration!, profile_name: 'Other scheme' } };
        e.draft.host.padding = 5;
        const details = () => diagnosisPage(e, language, 64, 20).lines.map(row => row.text).join('\n');
        assert(details().includes(t('preview.evidence.input.supplied', language)));
        assert(details().includes(t('preview.evidence.settings.draft', language)));
        assert(details().includes(t('preview.evidence.geometry', language, { width: 16, padding: 11 })));
        assert(details().includes('Original scheme'));
        assert(!details().includes('Other scheme'));
        const replay = diagnosisRequest(e, 8);
        assert.equal(replay.path, '/fixture/capture.json');
        assert.deepEqual(replay.draft, initial.draft);
        receiveDiagnosisFailure(view, text('diagnose.error.read'));
        assert(details().includes(t('preview.evidence.geometry', language, { width: 16, padding: 11 })));
        assert.equal(diagnosisRequest(e, 8).width, 8);
        receiveDiagnosis(view, { ...diagnosticReport(replay.path, ['new fitting']), width: 8 });
        assert(details().includes(t('preview.evidence.geometry', language, { width: 8, padding: 6 })));
        assert(details().includes('Original scheme'));
        assert.equal(e.draft.host.padding, 5);
        assert.equal(e.history.undo.length, 0);
    }
});

test('diagnosis counts and pages just visible callback rows while retaining each task ID', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language);
        openDiagnosis(state.editor);
        const view = state.editor.diagnosis!;
        for (const lines of [[], ['', ''], ['', 'running'], ['running', '', 'waiting', '']]) {
            const result = diagnosticReport('callback', lines);
            const wire = structuredClone(result.output);
            receiveDiagnosis(view, result);
            const visible = lines.filter(Boolean);
            assert(plain(state, 64, 18).join('\n').includes(t('diagnosis.visible_rows', language, { rows: visible.length, width: 60 })));
            assert.deepEqual(diagnosisOutput(view, language, 62, 1)!.rows.map(row => row[0]!.text), visible.slice(0, 1));
            assert.equal(Boolean(diagnosisControls(view).tab), visible.length > 1);
            if (visible.length > 1) {
                diagnosisKey(state.editor, { key: 'tab' }, language, 62, 6, 1);
                diagnosisKey(state.editor, { key: 'end' }, language, 62, 6, 1);
                assert.equal(diagnosisOutput(view, language, 62, 1)!.rows[0]![0]!.text, visible.at(-1));
            }
            assert.deepEqual(view.result!.output, wire);
        }
    }
});

test('file diagnosis isolates empty output and keeps the failed path available for correction', async () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), editor = state.editor, before = JSON.stringify(editor.draft);
        state.preview = null;
        state.previewError = 'OLD TEST SAMPLE ERROR';
        const session = new Session(state, { request(operation: string, payload: { path: string; width: number }) {
            assert.equal(operation, 'diagnose_file');
            if (payload.path === '/missing.json') throw new BackendError('io_error', text('diagnose.error.file', { value: payload.path }));
            return { ...diagnosticReport(payload.path, []), width: payload.width };
        } } as Backend);
        const key = (key: string, ctrl = false, paste = false) => state.key({ key, ctrl, paste }, 64, 18);
        const screen = () => plain(state, 64, 18).join('\n');
        key('l', true);
        const pathAndRun = async (path: string) => {
            key('home'); key('return'); key('u', true); key(path, false, true); key('return');
            for (let row = 0; row < 4; row++) key('down');
            await session.key({ key: 'return' }, 64, 18);
        };
        await pathAndRun('/ok.json');
        assert(screen().includes(t('diagnosis.no_output', language)));
        assert(!screen().includes('OLD TEST SAMPLE ERROR'));
        key('g', true);
        await pathAndRun('/missing.json');
        assert(screen().includes(t('diagnose.error.file', language, { value: '/missing.json' })));
        assert.equal(editor.diagnosis!.path, '/missing.json');
        assert.equal(editor.diagnosis!.cursor, 0);
        assert.equal(editor.diagnosis!.result?.source, '/ok.json');
        assert.equal(editor.diagnosis!.report, false);
        assert.equal(JSON.stringify(editor.draft), before);
    }
});

test('external diagnosis keeps the previous report during an explicit reread and drops a reply after leaving', { timeout: 5000 }, async () => {
    const state = fixture(), editor = state.editor, sample = state.preview;
    openDiagnosis(editor);
    const view = editor.diagnosis!;
    view.path = '/fixture.json';
    view.cursor = 4;
    const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false,
        setRawMode(value: boolean) { this.isRaw = value; return this; } });
    const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
    const frames: string[] = [];
    output.on('data', bytes => frames.push(String(bytes).replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, '')));
    const reads: { path: string; width: number; signal: AbortSignal; resolve: (result: DiagnoseResult) => void }[] = [];
    const backend = { request(operation: string) {
        assert.equal(operation, 'preview');
        return sample;
    }, observe(operation: string, payload: { path: string; width: number }, signal: AbortSignal) {
        if (operation === 'preview') return Promise.resolve(sample);
        assert.equal(operation, 'diagnose_file');
        return new Promise<DiagnoseResult>(resolve => reads.push({ ...payload, signal, resolve }));
    } } as Backend;
    const run = new Session(state, backend).run({
        input: input as unknown as ReadStream, output: output as unknown as WriteStream, term: 'xterm-256color',
    });
    const until = async (ready: () => boolean) => {
        for (let attempts = 0; attempts < 60; attempts++) {
            if (ready()) return;
            await setImmediate();
        }
        assert.fail('Diagnostic editor did not reach the expected state');
    };
    try {
        await until(() => frames.length >= 2);
        assert.equal(reads.length, 0, 'opening a form does not read the file');
        input.write('\r');
        await until(() => reads.length === 1);
        assert(view.busy);
        assert(frames.at(-1)!.includes(t('diagnosis.busy', 'en')));
        const first = reads[0]!;
        assert.equal(first.path, '/fixture.json');
        first.resolve({ ...diagnosticReport(first.path, ['Verified diagnostic output']), width: first.width });
        await until(() => Boolean(frames.at(-1)?.includes('Verified diagnostic output')));
        input.write('r');
        await until(() => reads.length === 2);
        assert(view.busy);
        assert(frames.at(-1)!.includes('Verified diagnostic output'));
        input.write('\x07');
        await until(() => !view.report);
        const pending = reads[1]!;
        assert(pending.signal.aborted);
        assert(!view.busy);
        pending.resolve({ ...diagnosticReport(pending.path, ['Expired diagnostic reply']), width: pending.width });
        await setImmediate();
        assert(!frames.some(frame => frame.includes('Expired diagnostic reply')));
        assert.equal(view.result?.output[0]?.spans[0]?.text, 'Verified diagnostic output');
    } finally {
        input.end();
        await run;
        output.destroy();
    }
});

test('sample preview positions follow scope and workflow, while empty states follow the current draft and scenario', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), editor = state.editor, before = JSON.stringify(editor.draft);
        const screen = () => plain(state, 64, 18).join('\n');
        state.preview = { sample: true, scenario: 'normal', main: [[paint('main A')], [paint('main B')]],
            subagents: [[paint('agent A')], [paint('agent B')]] };
        state.key({ key: 'n', ctrl: true }, 64, 18);
        assert(!screen().includes('main A') && screen().includes('main B'));
        state.key({ key: 'tab' }, 64, 18);
        assert(screen().includes('agent A'));
        state.key({ key: 'p', ctrl: true }, 64, 18);
        assert(editor.quick);
        assert(!screen().includes('main A') && !screen().includes('agent A'));
        receivePreset(editor.quick, editor.draft);
        assert(screen().includes('main A'));
        state.key({ key: 'g', ctrl: true }, 64, 18);
        assert.equal(JSON.stringify(editor.draft), before);

        editor.previewScenario = 'no-agents';
        state.preview = { ...state.preview, scenario: 'no-agents', subagents: [] };
        assert(screen().includes(t('preview.empty_no_agents', language)));
        assert(!screen().includes(t('ui.drawing.no_enabled_items', language)));
        editor.draft.display.subagents.enabled = false;
        assert(screen().includes(t('preview.empty_subagents_off', language)));
    }
});

test('sample paging follows the active binding and groups show the scope they edit', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), editor = state.editor;
        const screen = () => plain(state, 64, 18).join('\n');
        const key = (key: string, ctrl = false) => state.key({ key, ctrl }, 64, 18);
        const binding = language === 'en' ? 'M' : 'Ctrl+N';
        if (language === 'en') editor.shortcuts.snapshot.bindings = { 'preview-row': binding };
        const next = () => key(binding.at(-1)!.toLowerCase(), binding.startsWith('Ctrl+'));
        const main = ['MAIN-1', 'MAIN-2', 'MAIN-3'].map(name => [paint(name)]);
        const subagents = ['AGENT-1', 'AGENT-2', 'AGENT-3'].map(name => [paint(name)]);
        state.preview = { sample: true, main, subagents };
        const hint = t('preview.next_row_hint', language, { key: binding });
        assert(screen().includes(hint));
        next();
        assert(screen().includes('MAIN-2') && !screen().includes('MAIN-1'));
        key('b', true);
        assert(screen().includes('MAIN-1'));
        assert(screen().includes(hint));
        next(); next();
        assert(screen().includes('MAIN-3') && !screen().includes('MAIN-2'));
        key('return');
        assert(screen().includes(t('preview.subject.draft', language) + ' · ' + t('preview.scope.subagent', language)));
        assert(screen().includes('AGENT-1') && !screen().includes('MAIN-1'));
        for (const action of ['f', '/']) {
            const before = screen();
            assert(!before.includes('Ctrl+F') && before.includes(hint));
            key(action, action === 'f');
            assert.equal(screen(), before);
        }
        next();
        assert(screen().includes('AGENT-2') && !screen().includes('AGENT-1'));
        key('return');
        assert(screen().includes('MAIN-3') && !screen().includes('MAIN-1'));
        key('return');
        assert(screen().includes('AGENT-2') && !screen().includes('AGENT-1'));
        key('end'); key('return'); key('end'); key('return');
        assert.equal(editor.draft.display.subagents.groups.length, 1);
        assert.equal(editor.draft.display.groups.length, 0);
        assert.equal(editor.baseline.draft.display.subagents.groups.length, 0);
        key('g', true);
        assert(screen().includes('MAIN-2') && !screen().includes('MAIN-1'));
        key('l', true);
        assert(!screen().includes('Ctrl+F') && !screen().includes(hint));
        key('g', true);
        key('/'); key('m');
        assert.equal(editor.listContext('main').search, 'm');
        assert(!screen().includes(hint));
        key('g', true); next(); next();
        assert(screen().includes('MAIN-1'));
    }
});

test('group availability, member details and default cancellation follow the active scope', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), e = state.editor;
        const opening = structuredClone(e.baseline.draft);
        opening.display.subagents.instances = [];
        const [primary, other] = opening.display.instances;
        other!.options.label = '项目'.repeat(25) + 'member-tail';
        opening.display.groups = [{ id: 'reviewed-group', member_ids: [primary!.id, other!.id], primary_id: primary!.id, link_visibility: true, shared_powerline: false }];
        e.committed({ ...e.baseline, draft: opening });
        const key = (key: string, ctrl = false) => state.key({ key, ctrl }, 64, 18);
        const screen = () => plain(state, 64, 18).join('\n');
        key('b', true); key('return');
        assert.equal(e.groupManager?.scope, 'subagent');
        assert(!screen().includes(t('composition.groups.create', language)));
        assert(screen().includes('Ctrl+A') && screen().includes('Ctrl+B'));
        key('end');
        assert.equal(e.groupManager!.cursor, 0);
        key('return'); key('down'); key('return'); // Main scope and the existing group.
        assert(screen().includes('reviewed-group'));
        key('v'); key('end');
        assert(screen().includes('member-tail'));
        key('g', true); key('end'); key('return');
        assert.equal(e.groupManager!.page, 'confirm');
        assert(screen().includes(t('composition.structure.keep', language)));
        assert(screen().includes('reviewed-group'));
        key('return');
        assert.deepEqual(e.draft, opening);
        assert.equal(e.history.undo.length, 0);
        key('return'); key('down'); key('return');
        assert.deepEqual(e.draft.display.groups, []);
        assert.deepEqual(e.draft.display.instances, opening.display.instances);
        assert.deepEqual(e.baseline.draft, opening);
        assert.equal(e.history.undo.length, 1);
        assert(screen().includes('Ctrl+S'));
    }
});

test('theme picker stages choices with colors off and omits all colored sample chips', () => {
    for (const language of ['en', 'zh-CN'] as const) for (const [columns, rows] of [[64, 18], [120, 32]] as const) {
        const state = fixture(language), e = state.editor;
        const draft = structuredClone(e.baseline.draft);
        draft.display.use_colors = false;
        e.committed({ ...e.baseline, draft });
        e.page = 'settings'; e.setting = 'field:theme';
        const press = (key: string, ctrl = false) => state.key({ key, ctrl }, columns, rows);
        press('return');
        const palette = frame(state, columns, rows);
        assert(palette.rows.some(row => row.map(span => span.text).join('').includes(t('ui.drawing.colors_off', language))));
        assert(!palette.rows.some(row => row.some(span => span.text.includes('██'))));
        press('down'); press('return'); press('s', true);
        assert.equal(e.colors, null);
        assert.equal(e.draft.display.use_colors, false);
        assert.notEqual(e.draft.display.theme, draft.display.theme);
        assert.deepEqual(e.baseline.draft, draft);
        assert.equal(e.history.undo.length, 1);
    }
});

test('color selectors identify an inherited field and stage only the selected channel', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), editor = state.editor;
        const key = (key: string, ctrl = false) => state.key({ key, ctrl }, 64, 18);
        const screen = () => plain(state, 64, 18).join('\n');
        state.preview = { sample: true, main: ['COLOR-1', 'COLOR-2', 'COLOR-3'].map(name => [paint(name)]), subagents: [] };
        editor.shortcuts.snapshot.bindings = { 'preview-row': 'J', 'apply-color': 'J' };
        key('e', true);
        const id = editor.detail!.id;
        for (const field of ['foreground', 'background'] as const) {
            editor.setting = 'item:' + field;
            key('return');
            assert(screen().includes(t('colors.' + field, language) + ' · '));
            assert(screen().includes(t('colors.inherit', language)));
            const hint = t('preview.next_row_hint', language, { key: 'Ctrl+N' });
            assert(screen().includes(hint));
            key('n', true);
            assert(screen().includes('COLOR-2') && !screen().includes('COLOR-1'));
            key('end'); key('up'); key('up'); key('return'); key('u', true); key('j');
            assert.equal(editor.colors!.input!.value, 'j');
            assert(!screen().includes(hint) && screen().includes('COLOR-2'));
            key('g', true); key('home');
            key('n', true); key('n', true);
            key('down'); key('return');
            if (field === 'foreground') key('g', true);
            else key('j');
        }
        assert.equal(editor.instance('main', id)!.options.foreground, null);
        assert.equal(editor.instance('main', id)!.options.background, 'default');
        assert.equal(editor.baseline.draft.display.instances.find(node => node.id === id)!.options.background, null);
        assert.equal(key('s', true), 'save');
    }
});
test('selected theme bands retain their actual colors while their labels remain highlighted', () => {
    const s = fixture();
    openColors(s.editor, 'field:theme');
    s.editor.colors!.cursor = 4;
    const selected = frame(s, 120, 30).rows.find(row => row.some(span => span.text.includes('› ')) && row.some(span => span.text.includes('Ocean')))!;
    assert(selected);
    const bands = selected.filter(span => span.text.includes('██'));
    assert(bands.length > 0);
    assert(bands.every(span => span.foreground !== null && !span.reverse));
    assert(selected.some(span => span.text.includes('Ocean') && span.reverse));
});

test('compact color selection separates the cursor, candidate, display draft and saved value', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), e = state.editor;
        e.page = 'settings';
        openColors(e, 'field:theme');
        const screen = () => plain(state, 64, 18).join('\n');
        const label = (name: string, theme: string) => t('colors.' + name, language, { value: t('values.' + theme, language) });
        state.key({ key: 'down' }, 64, 18);
        assert(screen().includes('› ' + t('values.dark', language)));
        assert(screen().includes(label('saved', 'classic')));
        assert(screen().includes(label('draft', 'classic')));
        assert(screen().includes(label('candidate', 'classic')));
        state.key({ key: 'return' }, 64, 18);
        assert(screen().includes('› ' + t('values.dark', language) + ' ✓'));
        assert(screen().includes(label('candidate', 'dark')));
        assert.equal(e.draft.display.theme, 'classic');
        assert.equal(e.history.undo.length, 0);
        state.key({ key: 's', ctrl: true }, 64, 18);
        assert.equal(e.colors, null);
        assert.equal(e.draft.display.theme, 'dark');
        assert.equal(e.baseline.draft.display.theme, 'classic');
        assert.equal(e.history.undo.length, 1);
        assert(screen().includes(t('colors.staged', language, { save: e.shortcuts.hint('settings', 'save') })));
        openColors(e, 'field:theme');
        assert(!screen().includes(t('colors.staged', language, { save: e.shortcuts.hint('settings', 'save') })));
        assert(screen().includes(label('saved', 'classic')));
        assert(screen().includes(label('draft', 'dark')));
        assert(screen().includes(label('candidate', 'dark')));
        state.key({ key: 's', ctrl: true }, 64, 18);
        assert.equal(e.history.undo.length, 1);
        assert(screen().includes(t('colors.no_changes', language)));
    }
});

test('a remapped color form distinguishes choosing a display target from saving', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), e = state.editor;
        e.page = 'settings';
        e.setting = 'field:theme';
        e.shortcuts.snapshot.bindings = { save: 'Z' };
        e.retainProfileDraft({ kind: 'deleted', name: 'Archived' });
        const screen = () => plain(state, 64, 18).join('\n');
        for (const key of ['return', 'down', 'return']) state.key({ key }, 64, 18);
        state.key({ key: 's', ctrl: true }, 64, 18);
        const notice = t('colors.staged_choose_target', language, { save: 'Z' });
        assert(screen().includes(notice));
        assert(!screen().includes(t('colors.staged', language, { save: 'Z' })));
        state.key({ key: 'return' }, 64, 18);
        assert(!screen().includes(notice));
        assert.equal(state.key({ key: 'z' }, 64, 18), null);
        assert(e.colors);
        state.key({ key: 'g', ctrl: true }, 64, 18);
        assert(screen().includes(notice));
        assert.equal(state.key({ key: 'z' }, 64, 18), 'save');
        assert.equal(e.baseline.draft.display.theme, 'classic');
        assert.equal(e.history.undo.length, 1);
    }
});
test('the terminal color panel shows its active apply key and both ways to cancel an edit', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), editor = state.editor;
        editor.shortcuts.snapshot.bindings = { 'apply-color': 'J' };
        state.key({ key: 'e', ctrl: true });
        openColors(editor, 'item:foreground');
        const screen = () => plain(state).join('\n');
        const help = t('shortcuts.color-help', language, { enter: 'Enter', apply: 'J', back: 'Esc/Ctrl+G' });
        assert(screen().includes(help));
        for (const key of ['end', 'up', 'up', 'return']) state.key({ key });
        assert(screen().includes(t('shortcuts.color-input-help', language, { enter: 'Enter', back: 'Esc/Ctrl+G', clear: 'Ctrl+U' })));
        const caret = () => frame(state, 64, 18).rows.find(row => row.some(span => span.reverse && span.text === ' '));
        state.key({ key: 'u', ctrl: true });
        assert.deepEqual(caret()?.filter(span => span.reverse).map(span => span.text), [' ']);
        state.key({ key: '#123456', paste: true });
        assert(caret()?.some((span, index, row) => span.reverse && span.text === ' ' &&
            !row[index - 1]?.reverse && row[index - 1]?.text.endsWith('#123456') && !row[index + 1]?.reverse));
        state.key({ key: 'escape' });
        state.key({ key: 's', ctrl: true });
        assert(screen().includes(help));
        state.key({ key: 'j' });
        assert.equal(editor.colors, null);
    }
});
test('six-language color candidates cancel, apply only to the draft and preserve unknown-save protection', () => {
    for (const language of LANGUAGES) {
        const s = fixture(language), e = s.editor, baseline = JSON.stringify(e.draft);
        openColors(e, 'field:theme');
        e.colors!.cursor = 4;
        colorsKey(e, { key: 'return' }, language);
        assert.equal(colorDraft(e).display.theme, 'ocean');
        assert.equal(e.draft.display.theme, 'classic');
        assert(plain(s).join('\n').includes(t('colors.title', language)));
        colorsKey(e, { key: 'escape' }, language);
        assert.equal(JSON.stringify(e.draft), baseline);
        openColors(e, 'field:theme');
        e.colors!.cursor = 5;
        colorsKey(e, { key: 'return' }, language);
        colorsKey(e, { key: 's', ctrl: true }, language);
        assert.equal(e.draft.display.theme, 'ember');
        assert.equal(e.baseline.draft.display.theme, 'classic');
        openColors(e, 'field:theme');
        e.colors!.cursor = 6;
        colorsKey(e, { key: 'return' }, language);
        e.setSaveState('unknown');
        colorsKey(e, { key: 's', ctrl: true }, language);
        assert.equal(e.draft.display.theme, 'ember');
        assert(e.colors);
        colorsKey(e, { key: 'escape' }, language);
    }
});
test('preview controls preserve the entire draft in normal, quick and review contexts and diagnosis defaults to explicit input only', () => {
    const s = fixture(), e = s.editor, before = JSON.stringify(e.draft);
    s.key({ key: 'v', ctrl: true });
    s.key({ key: 'w', ctrl: true });
    assert.equal(e.previewScenario, 'warning');
    assert.equal(e.previewWidth, '40');
    assert.equal(JSON.stringify(e.draft), before);
    openDiagnosis(e);
    assert.equal(e.diagnosis!.includeLocal, false);
    e.diagnosis!.path = '/tmp/中文 input.json';
    const request = diagnosisRequest(e, 80);
    assert.equal(request.path, e.diagnosis!.path);
    assert.equal(request.include_local, false);
    assert.deepEqual(request.draft, e.draft);
    diagnosisKey(e, { key: 'escape' });
    assert.equal(e.diagnosis, null);
    assert.equal(JSON.stringify(e.draft), before);
    assert.equal(THEME_IDS.length, 8);
});
test('gradient candidates reverse and edit individual RGB stops, bound stop counts and retain the component form on acceptance', () => {
    const s = fixture(), e = s.editor;
    e.detail = { scope: 'main', id: e.draft.display.instances[0]!.id };
    const detail = { ...e.detail };
    openColors(e, 'item:background_gradient');
    const m = e.colors!;
    m.cursor = 1;
    colorsKey(e, { key: 'return' }, 'en');
    assert.equal((m.candidate as string[]).length, 2);
    const before = [...(m.candidate as string[])];
    m.cursor = 13;
    colorsKey(e, { key: 'return' }, 'en');
    assert.deepEqual(m.candidate, before.reverse());
    m.cursor = 14;
    colorsKey(e, { key: 'return' }, 'en');
    colorsKey(e, { key: 'u', ctrl: true }, 'en');
    colorsKey(e, { key: '#123456', text: true }, 'en');
    colorsKey(e, { key: 'return' }, 'en');
    assert.equal(m.candidate![0], '#123456');
    for (let i = 0; i < 4; i++) {
        m.cursor = 14 + (m.candidate as string[]).length;
        colorsKey(e, { key: 'return' }, 'en');
    }
    assert.equal((m.candidate as string[]).length, 5);
    for (let i = 0; i < 5; i++) {
        m.cursor = 15 + (m.candidate as string[]).length;
        colorsKey(e, { key: 'return' }, 'en');
    }
    assert.equal((m.candidate as string[]).length, 2);
    colorsKey(e, { key: 's', ctrl: true }, 'en');
    assert.deepEqual(e.detail, detail);
    assert.equal(e.instance(detail.scope, detail.id)!.options.background_gradient![0], '#123456');
});
test('standalone setup shares temporary preview controls without changing its candidate or integration choices', () => {
    const draft = fixture().editor.draft, state = new SetupState({ checks: [], resources: [], notes: [], draft, hasDisplay: true, connection: 'owned', canSave: true, canIntegrate: true }, 'en'), before = JSON.stringify(state.candidate);
    state.key('preview-scenario');
    state.key('preview-width');
    state.key('preview-next');
    assert.equal(state.previewScenario, 'warning');
    assert.equal(state.previewWidth, '40');
    assert.equal(JSON.stringify(state.candidate), before);
    assert.equal(state.phase, 'checks');
});

test('literal escape is editable text in color and file diagnosis fields', () => {
    const s=fixture(), e=s.editor;
    openColors(e,'field:powerline.row_background_gradient');
    e.colors!.input={value:'',cursor:0,scroll:0};
    for(const flag of ['text','paste']) colorsKey(e,{key:'escape',[flag]:true},'en');
    assert.equal(e.colors!.input?.value,'escapeescape');
    colorsKey(e,{key:'escape'},'en'); assert.equal(e.colors!.input,null);
    openDiagnosis(e); diagnosisKey(e,{key:'return'});
    for(const flag of ['text','paste']) diagnosisKey(e,{key:'escape',[flag]:true});
    assert.equal(e.diagnosis!.input?.value,'escapeescape');
    diagnosisKey(e,{key:'escape'}); assert.equal(e.diagnosis!.input,null); assert.equal(e.diagnosis!.path,'');
});
