import assert from 'node:assert/strict';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import type { ReadStream, WriteStream } from 'node:tty';
import { applyPreset } from '@fbincon/statusline-core/config/presets';
import type { Draft, PreviewResult } from '@fbincon/statusline-core/contracts/ui';
import { copyDraft } from '@fbincon/statusline-core/editor/draft';
import { BackendError } from '@fbincon/statusline-core/editor/backend';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { Session, type Backend } from '../src/session.js';
import { paint } from '../src/theme.js';
import { fixture } from './fixtures.js';

const open = '\x10', cancel = '\x07', down = '\x1b[B', enter = '\r';
const sample = (label: string, scenario?: string): PreviewResult => ({
    sample: true, scenario, main: [[paint(label)]], subagents: [],
});

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

async function until(ready: () => boolean, label: string): Promise<void> {
    for (let attempts = 0; attempts < 60; attempts++) {
        if (ready()) return;
        await setImmediate();
    }
    assert.fail('Timed out waiting for ' + label);
}

function terminalSession(state: ReturnType<typeof fixture>, backend: Backend) {
    const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false,
        setRawMode(value: boolean) { this.isRaw = value; return this; } });
    const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
    const frames: string[] = [];
    output.on('data', value => frames.push(String(value).replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, '')));
    const run = new Session(state, backend).run({
        input: input as unknown as ReadStream, output: output as unknown as WriteStream, term: 'xterm-256color',
    });
    return {
        frames, key: (value: string) => input.write(value), screen: () => frames.at(-1) ?? '',
        resize: (width: number, height = output.rows) => { output.columns = width; output.rows = height; output.emit('resize'); },
        stop: async () => { input.end(); await run; output.destroy(); },
    };
}

function editorTerminal(delayPreviews = true) {
    const state = fixture(), editor = state.editor;
    type Payload = { draft: Draft; preset: string; width: number; scenario: string };
    const presets: ({ payload: Payload } & ReturnType<typeof deferred<{ draft: Draft }>>)[] = [];
    const previews: ({ payload: Payload } & ReturnType<typeof deferred<PreviewResult>>)[] = [];
    const calls: string[] = [];
    const backend = { request(operation: string, payload: Payload) {
        calls.push(operation);
        if (operation === 'preset') {
            const pending = { ...deferred<{ draft: Draft }>(), payload };
            presets.push(pending);
            return pending.promise;
        }
        assert.equal(operation, 'preview');
        if (payload.draft.display.theme === 'classic') return sample('Opening draft sample values', payload.scenario);
        if (!delayPreviews) return sample('Ready scheme values', payload.scenario);
        const pending = { ...deferred<PreviewResult>(), payload };
        previews.push(pending);
        return pending.promise;
    } } as Backend;
    const resolvePreset = (index: number) => {
        const { payload, resolve } = presets[index]!;
        resolve({ draft: { ...payload.draft, display: applyPreset(payload.draft.display, payload.preset, () => 'repeat') } });
    };
    return {
        state, editor, presets, previews, calls, resolvePreset, ...terminalSession(state, backend),
    };
}

test('the terminal coalesces key bursts and rejects superseded candidate or sample responses', { timeout: 5000 }, async () => {
    const ui = editorTerminal();
    const original = structuredClone({ draft: ui.editor.draft, history: ui.editor.history });
    try {
        await until(() => ui.frames.length >= 2, 'the opening editor');
        ui.key(open);
        await until(() => ui.presets.length === 1, 'the first candidate');
        assert.equal(ui.presets[0]!.payload.preset, 'daily-development');
        ui.key(down + down);
        await until(() => ui.screen().includes(t('presets.light-readable', 'en')), 'the last highlight');
        assert.equal(ui.presets.length, 1, 'a backend without cancellation retains one in-flight candidate');
        assert(!ui.screen().includes('Opening draft sample values'));
        ui.presets[0]!.reject(new Error('Older candidate failed'));
        await until(() => ui.presets.length === 2, 'the last candidate while the first is pending');
        assert.equal(ui.presets[1]!.payload.preset, 'light-readable');
        ui.resolvePreset(1);
        await until(() => ui.previews.length === 1, 'the sample for the latest candidate');
        assert.equal(ui.previews[0]!.payload.draft.display.theme, 'light');
        assert.equal(ui.previews[0]!.payload.width, 76);
        ui.resize(110);
        await until(() => ui.screen().includes('106c'), 'the new preview width');
        assert.equal(ui.previews.length, 1, 'resize only replaces the pending sample');
        ui.previews[0]!.resolve(sample('Old narrow sample', 'normal'));
        await until(() => ui.previews.length === 2, 'the wider sample');
        assert.equal(ui.previews[1]!.payload.width, 106);
        ui.previews[1]!.resolve(sample('New wide sample', 'normal'));
        await until(() => ui.screen().includes('New wide sample'), 'the wide sample to render');
        assert(ui.screen().includes('New wide sample'));
        assert(!ui.frames.some(frame => frame.includes('Older candidate failed') || frame.includes('Old narrow sample')));
        assert.equal(ui.editor.quick?.step, 'scenario');
        assert.deepEqual({ draft: ui.editor.draft, history: ui.editor.history }, original);
        assert(!ui.calls.includes('apply'));
    } finally { await ui.stop(); }
});

test('cancel and reopen invalidate a pending review and allow retrying a failed candidate', { timeout: 5000 }, async () => {
    const ui = editorTerminal(false);
    try {
        await until(() => ui.frames.length >= 2, 'the opening editor');
        ui.key(open + enter + enter);
        await until(() => ui.presets.length === 1, 'the pending review candidate');
        const old = ui.editor.quick;
        assert.equal(old?.step, 'scenario');
        assert.equal(old?.intent, 'review');
        ui.key(cancel + open);
        await until(() => ui.editor.quick !== null && ui.editor.quick !== old, 'a fresh wizard after reopening');
        assert.notEqual(ui.editor.quick, old);
        assert.equal(ui.presets.length, 1);
        ui.resolvePreset(0);
        await until(() => ui.presets.length === 2, 'a fresh candidate after the old read settles');
        assert.equal(ui.editor.quick?.load, 'pending');
        ui.presets[1]!.reject(new Error('Current candidate failed'));
        await until(() => ui.editor.quick?.load === 'error', 'a retryable failure');
        assert.equal(ui.editor.quick?.load, 'error');
        assert(ui.screen().includes(t('quick.failed', 'en')));
        assert.equal(ui.editor.quick?.step, 'scenario');
        assert.equal(ui.editor.history.undo.length, 0);
        ui.key(enter);
        await until(() => ui.presets.length === 3, 'the retry');
        ui.resolvePreset(2);
        await until(() => ui.screen().includes('Ready scheme values'), 'the recovered sample');
        assert.equal(ui.editor.quick?.step, 'scenario');
        assert.equal(ui.editor.history.undo.length, 0);
        assert(!ui.calls.includes('apply'));
    } finally { await ui.stop(); }
});

test('Quick retries a failed sample after input without reading the candidate again', { timeout: 5000 }, async () => {
    const ui = editorTerminal();
    try {
        ui.key(open);
        await until(() => ui.presets.length === 1, 'the initial candidate');
        ui.resolvePreset(0);
        await until(() => ui.previews.length === 1, 'the first candidate sample');
        const first = ui.previews[0]!;
        first.reject(new Error('Candidate sample unavailable'));
        await until(() => ui.screen().includes('Candidate sample unavailable'), 'the sample failure');
        ui.key('\x1b[6~');
        await until(() => ui.previews.length === 2, 'sample retry after Page Down');
        assert.deepEqual(ui.previews[1]!.payload, first.payload);
        assert.equal(ui.presets.length, 1);
        ui.previews[1]!.resolve(sample('Recovered candidate sample', 'normal'));
        await until(() => ui.screen().includes('Recovered candidate sample'), 'the recovered sample');
    } finally { await ui.stop(); }
});

test('terminal input retries failed samples once, while idle and height-only resizing leave them alone', { timeout: 5000 }, async () => {
    let reads = 0;
    const backend = { request(operation: string) {
        assert.equal(operation, 'preview');
        if (++reads <= 2) throw new Error('Sample unavailable ' + reads);
        return sample('Recovered draft sample');
    } } as Backend;
    const ui = terminalSession(fixture(), backend);
    try {
        await until(() => ui.screen().includes('Sample unavailable 1'), 'the first failure');
        let before = ui.frames.length;
        ui.resize(80, 26);
        await until(() => ui.frames.length > before, 'the height-only repaint');
        assert.equal(reads, 1);
        ui.key(down + down);
        await until(() => ui.screen().includes('Sample unavailable 2'), 'one retry for the input burst');
        await delay(275);
        assert.equal(reads, 2, 'an idle session never retries an unchanged failure');
        ui.key(down);
        await until(() => ui.screen().includes('Recovered draft sample'), 'a successful retry');
        before = ui.frames.length;
        ui.key(down);
        await until(() => ui.frames.length > before, 'navigation after recovery');
        assert.equal(reads, 3, 'navigation leaves the matching successful sample in place');
    } finally { await ui.stop(); }
});

test('single-key callers can retry a failed sample with ordinary navigation', async () => {
    const state = fixture();
    let reads = 0;
    const backend = { request(operation: string) {
        assert.equal(operation, 'preview');
        if (++reads === 1) throw new Error('Sample unavailable');
        return sample('Recovered draft sample');
    } } as Backend;
    const session = new Session(state, backend);
    await session.preview(80, 24);
    assert.equal(state.previewError, 'Sample unavailable');
    await session.key({ key: 'resize' }, 80, 26);
    assert.equal(reads, 1);
    await session.key({ key: 'down' }, 80, 26);
    assert.equal(state.previewError, null);
    assert.equal(state.preview?.main[0]?.[0]?.text, 'Recovered draft sample');
    assert.equal(reads, 2);
});

test('ordinary previews publish the saved comparison on return from a read or a save conflict', { timeout: 5000 }, async () => {
    for (const conflict of [false, true]) {
        const state = fixture(), editor = state.editor;
        editor.setBuffer('padding', '2');
        assert(editor.acceptNumeric('padding'));
        const winning = copyDraft(editor.baseline.draft);
        winning.host.padding = 7;
        const current = { ...editor.baseline, revision: 'a'.repeat(64), draft: winning };
        const calls: string[] = [];
        const backend = { request(operation: string, payload: { draft: Draft }) {
            calls.push(operation);
            if (operation === 'preview') return sample('Padding sample ' + payload.draft.host.padding, 'normal');
            if (operation === 'read') return current;
            if (operation === 'apply') throw new BackendError('configuration_conflict', 'Saved revision changed');
            throw new Error('Unexpected operation ' + operation);
        } } as Backend;
        const session = new Session(state, backend);
        await session.preview(80, 24);
        assert.equal(state.preview?.main[0]?.[0]?.text, 'Padding sample 2');
        if (conflict) await assert.rejects(session.save(), { code: 'configuration_conflict' });
        else {
            await session.key({ key: 't', ctrl: true });
            await session.key({ key: 'c' });
        }
        assert.equal(editor.changeReview?.comparison, 1);
        assert.equal(state.preview?.main[0]?.[0]?.text, 'Padding sample 7');
        assert.equal(editor.draft.host.padding, 2);
        assert.equal(editor.history.undo.length, 1);
        assert.equal(calls.filter(operation => operation === 'apply').length, conflict ? 1 : 0);
    }
});

test('the terminal keeps only the latest ordinary preview while comparison and width change', { timeout: 5000 }, async () => {
    const state = fixture(), editor = state.editor, draft = copyDraft(editor.draft);
    draft.host.padding = 2;
    assert(editor.commitDraft(draft));
    const winning = copyDraft(editor.baseline.draft);
    winning.host.padding = 7;
    const calls: ({ payload: { draft: Draft; width: number }; signal: AbortSignal } &
        ReturnType<typeof deferred<PreviewResult>>)[] = [];
    const backend = {
        request(operation: string) {
            assert.equal(operation, 'read');
            return { ...editor.baseline, revision: 'a'.repeat(64), draft: winning };
        },
        observe(operation: string, payload: { draft: Draft; width: number }, signal: AbortSignal) {
            assert.equal(operation, 'preview');
            const pending = { payload, signal, ...deferred<PreviewResult>() };
            calls.push(pending);
            return pending.promise;
        },
    } as Backend;
    const ui = terminalSession(state, backend);
    try {
        await until(() => calls.length === 1, 'the opening sample read');
        assert.equal(calls[0]!.payload.draft.host.padding, 2);
        ui.key('\x14c');
        ui.resize(111);
        await until(() => editor.changeReview?.comparison === 1 && ui.screen().includes('107c'), 'the saved comparison at its new width');
        assert(calls[0]!.signal.aborted);
        assert.equal(calls.length, 1);
        calls[0]!.resolve(sample('Stale draft sample', 'normal'));
        await until(() => calls.length === 2, 'the latest saved comparison');
        assert.equal(calls[1]!.payload.width, 107);
        assert.equal(calls[1]!.payload.draft.host.padding, 7);
        calls[1]!.resolve(sample('Verified saved sample', 'normal'));
        await until(() => ui.screen().includes('Verified saved sample'), 'the saved result without further input');
        assert(!ui.frames.some(frame => frame.includes('Stale draft sample')));
        assert.equal(editor.draft.host.padding, 2);
    } finally { await ui.stop(); }
});
