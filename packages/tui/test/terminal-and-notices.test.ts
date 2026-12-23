import test from 'node:test';
import assert from 'node:assert/strict';
import { t, text } from '@fbincon/statusline-core/i18n/messages';
import type { Draft } from '@fbincon/statusline-core/contracts/ui';
import { colorCapacity } from '../src/session.js';
import { ansiFrame, frame } from '../src/drawing.js';
import { fixture, plain } from './fixtures.js';
import { PassThrough } from 'node:stream';
import { Session, type Backend } from '../src/session.js';
import { runSetup } from '../src/setup.js';
import { SetupState } from '@fbincon/statusline-core/editor/setup';

test('monochrome TERM and NO_COLOR override truecolor hints without emitting explicit colors', () => {
    const value = frame(fixture(), 80, 24);
    for (const TERM of ['vt100', 'vt220', 'xterm-mono', 'dumb']) {
        for (const COLORTERM of [undefined, 'truecolor', '24bit']) {
            const capacity = colorCapacity({ TERM, COLORTERM });
            assert.equal(capacity, 0, `${TERM}/${COLORTERM}`);
            const ansi = ansiFrame(value, capacity);
            assert.ok(!/\x1b\[(?:3[0-9]|4[0-9]|9[0-7]|10[0-7])(?:;|m)/u.test(ansi));
            assert.ok(ansi.includes('\x1b[0m'));
        }
    }
    for (const NO_COLOR of ['', '1']) assert.equal(colorCapacity({ TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR }), 0);
    for (const [TERM, capacity] of [['linux', 8], ['xterm', 16], ['xterm-256color', 256], ['xterm-direct', 256]] as const)
        assert.equal(colorCapacity({ TERM }), capacity);
    assert.equal(colorCapacity({ TERM: 'xterm', COLORTERM: '24bit' }), 256);
});
test('setup and configure select one capability for the session and restore after cancellation', async () => {
    for (const kind of ['setup','configure']) {
        const state=fixture();
        const input=Object.assign(new PassThrough(),{isTTY:true,isRaw:false,setRawMode(value:boolean){this.isRaw=value;return this;}});
        const output=Object.assign(new PassThrough(),{isTTY:true,columns:80,rows:24});
        let captured='', resized=false;
        const environment: NodeJS.ProcessEnv={TERM:'xterm-256color',NO_COLOR:''};
        output.on('data',(chunk:Buffer)=>{
            captured+=chunk.toString();
            if (!resized && captured.includes(kind === 'setup' ? 'Environment and configuration checks' : 'Draft sample')) {
                resized=true; delete environment.NO_COLOR;
                setImmediate(()=>{output.columns=100;output.emit('resize');input.write('\x1b');});
            }
        });
        const options={input:input as never,output:output as never,environment};
        if(kind==='setup') {
            const setup=new SetupState({checks:[],resources:[],notes:[],draft:state.editor.draft,hasDisplay:true,connection:'owned',canSave:true,canIntegrate:true},'en');
            assert.equal(await runSetup(setup,{preset:d=>d,preview:()=>state.preview!,review:()=>[],language:()=>{}},options),'cancel');
        } else {
            const backend={request:async()=>state.preview} as never;
            assert.equal((await new Session(state,backend).run(options)).outcome,'cancelled');
        }
        assert(resized);assert.equal(input.isRaw,false);assert(captured.includes('\x1b[?1049l'));
        assert(!/\x1b\[(?:3[0-9]|4[0-9]|9[0-7]|10[0-7])(?:;|m)/u.test(captured));
    }
});

test('terminal resize retains a field error and leaves shortcut capture waiting for a key', { timeout: 10000 }, async () => {
    for (const mode of ['path', 'shortcut'] as const) {
        const state = fixture(), editor = state.editor;
        editor.page = 'settings';
        editor.setting = mode === 'path' ? 'import-file' : 'keyboard-shortcuts';
        state.key({ key: 'return' });
        if (mode === 'path') state.key({ key: 'u', ctrl: true });
        state.key({ key: 'return' });
        const inputField = state.input, panel = editor.shortcuts.panel;
        const error = state.localized.message;
        if (mode === 'path') {
            assert.equal(inputField?.kind, 'path');
            assert.equal(error?.key, 'native.lib.client.keys.enter_a_file_path');
        } else {
            assert.equal(panel?.capture, true);
            assert.equal(panel?.message, null);
        }
        const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false,
            setRawMode(value: boolean) { this.isRaw = value; return this; } });
        const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
        const preview = state.preview;
        const backend = { request: async () => preview } as unknown as Backend;
        let rendered: (() => void) | undefined;
        const nextFrame = () => new Promise<void>(resolve => { rendered = resolve; });
        output.on('data', chunk => { if (String(chunk).startsWith('\x1b[H')) rendered?.(); });
        const opening = nextFrame();
        const running = new Session(state, backend).run({ input: input as never, output: output as never,
            term: 'xterm', deadline: performance.now() + 5000 });
        const endedBeforeFrame = running.then(result => assert.fail('Session ended with ' + result.outcome + ' before the expected frame'));
        try {
            await Promise.race([opening, endedBeforeFrame]);
            await new Promise<void>(resolve => setImmediate(resolve));
            const resized = nextFrame();
            output.columns = 100;
            output.emit('resize');
            await Promise.race([resized, endedBeforeFrame]);
            assert.equal(state.input, inputField);
            assert.equal(state.localized.message, error);
            assert.equal(editor.shortcuts.panel, panel);
            if (panel) {
                assert.equal(panel.capture, true);
                assert.equal(panel.message, null);
            }
        } finally {
            input.end();
            assert.equal((await running).outcome, 'interrupted');
            output.destroy();
        }
    }
});

test('first setup waits for each review frame before accepting a separate confirmation', { timeout: 5000 }, async () => {
    const sample = fixture(), draft = sample.editor.draft;
    const state = new SetupState({
        checks: [], resources: [], notes: [], draft, hasDisplay: false, connection: 'absent', canSave: true, canIntegrate: true,
    }, 'en');
    const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false,
        setRawMode(value: boolean) { this.isRaw = value; return this; } });
    const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
    let started = false;
    const reviews: string[] = [];
    output.on('data', chunk => {
        const frame = String(chunk).replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, '');
        if (!started && frame.includes(t('setup.checks', 'en'))) {
            started = true;
            input.write('\r\r\r\r');
        } else if (frame.includes(t('setup.review', 'en'))) {
            reviews.push(frame);
            if (reviews.length === 1) input.write('\x7f\r\x1b[B\r');
            if (reviews.length === 2) input.write('\r');
        }
    });
    try {
        const action = await runSetup(state, {
            preset: value => value, preview: () => sample.preview!, review: () => [], language: () => {},
        }, { input: input as never, output: output as never, term: 'xterm-256color', deadline: performance.now() + 4000 });
        assert.equal(action, 'save');
        assert.equal(reviews.length, 2);
        assert(reviews[0]!.includes('> ' + t('setup.integrate', 'en')));
        assert(reviews[1]!.includes('> ' + t('setup.save', 'en')));
        assert.equal(input.isRaw, false);
    } finally {
        input.end();
        output.destroy();
    }
});

test('accepted form adjustments clear the previous validation message and localized copy', () => {
    const state = fixture(), e = state.editor;
    e.page = 'settings';
    e.setting = 'field:formatting.thresholds.warning';
    e.draft.display.formatting.thresholds.warning = 89;
    state.key({ key: 'right' });
    assert.equal(e.draft.display.formatting.thresholds.warning, 89);
    assert.ok(state.message);
    assert.ok(state.localized.message);
    assert.ok(plain(state).join('\n').includes('Invalid value'));
    state.key({ key: 'left' });
    assert.equal(e.draft.display.formatting.thresholds.warning, 88);
    assert.equal(state.message, '');
    assert.equal(state.localized.message, undefined);
    state.language = 'zh-CN';
    assert.equal(frame(state, 80, 24).rows[3]!.some(span => span.text.includes('Invalid value')), false);
    assert.equal(state.localized.message, undefined);
});

test('project settings label shared fields before Save and report the fields that were saved', async () => {
    for (const [language, display] of [['en', false], ['zh-CN', true]] as const) {
        const state = fixture(language), editor = state.editor;
        const target = { kind: 'project', path: '/work' } as const;
        editor.baseline.configuration = { target, profile_id: 'profile-a', profile_name: 'Scheme A', project_root: '/work',
            reason: 'profile', shared_projects: ['/work'] };
        editor.shortcuts.snapshot.bindings = { save: 'B' };
        editor.page = 'settings';
        for (const field of ['padding', 'refresh_interval', 'vim-indicator']) {
            editor.setting = field;
            const screen = plain(state, 64, 18).join('\n');
            assert(screen.includes(t('groups.shared-across-schemes', language)));
        }
        editor.setting = 'padding';
        const revision = editor.baseline.revision;
        state.key({ key: 'right' }, 64, 18);
        if (display) editor.toggle('main', editor.selected.main);
        assert.equal(state.key({ key: 'b' }, 64, 18), 'save');
        let applies = 0;
        const backend = { request(operation: string, payload: { draft: Draft; target: unknown; expected_revision: string }) {
            assert.equal(operation, 'apply');
            assert.deepEqual(payload.target, target);
            assert.equal(payload.expected_revision, revision);
            assert.equal(payload.draft.host.padding, editor.baseline.draft.host.padding + 1);
            applies++;
            return { ...editor.baseline, revision: '1'.repeat(64), draft: payload.draft, changed: true, backup_dir: null };
        } } as Backend;
        const result = await new Session(state, backend).save();
        const key = display ? 'settings.display_and_shared_host_saved' : 'settings.shared_host_saved';
        assert.equal(result.message, t(key, language, { name: 'Scheme A' }));
        assert.equal(applies, 1);
        assert.equal(editor.modified, false);
    }
});

test('redraw and non-adjustable fields do not dismiss backend or review notices', () => {
    const state = fixture();
    state.editor.page = 'settings';
    state.editor.setting = 'field:metrics.branch_diff_base_ref';
    const message = text('review.cancelled');
    state.notice(message);
    frame(state, 80, 24);
    state.key({ key: 'right' });
    assert.equal(state.localized.message, message);
    assert.equal(state.message, message.fallback);
    state.editor.setting = 'field:formatting.icons';
    state.key({ key: 'right' });
    assert.equal(state.localized.message, message, 'An unrelated successful edit dismissed a backend/review notice');
});
