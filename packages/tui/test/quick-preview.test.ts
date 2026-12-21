import assert from 'node:assert/strict';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import type { ReadStream, WriteStream } from 'node:tty';
import { applyPreset } from '@fbincon/statusline-core/config/presets';
import type { Draft, PreviewResult } from '@fbincon/statusline-core/contracts/ui';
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

function editorTerminal(delayPreviews = true) {
    const state = fixture(), editor = state.editor;
    const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false,
        setRawMode(value: boolean) { this.isRaw = value; return this; } });
    const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
    const frames: string[] = [];
    output.on('data', value => frames.push(String(value).replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, '')));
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
    const run = new Session(state, backend).run({
        input: input as unknown as ReadStream, output: output as unknown as WriteStream, term: 'xterm-256color',
    });
    const key = (value: string) => input.write(value);
    const screen = () => frames.at(-1) ?? '';
    const resolvePreset = (index: number) => {
        const { payload, resolve } = presets[index]!;
        resolve({ draft: { ...payload.draft, display: applyPreset(payload.draft.display, payload.preset, () => 'repeat') } });
    };
    const resize = (width: number) => {
        output.columns = width;
        output.emit('resize');
    };
    return {
        state, editor, presets, previews, calls, frames, key, screen, run, resolvePreset, resize,
        stop: async () => { input.end(); await run; output.destroy(); },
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
        await until(() => ui.presets.length === 2, 'the last candidate while the first is pending');
        assert.equal(ui.presets[1]!.payload.preset, 'light-readable');
        assert(ui.screen().includes(t('presets.light-readable', 'en')));
        assert(!ui.screen().includes('Opening draft sample values'));
        ui.resolvePreset(1);
        await until(() => ui.previews.length === 1, 'the sample for the latest candidate');
        assert.equal(ui.previews[0]!.payload.draft.display.theme, 'light');
        assert.equal(ui.previews[0]!.payload.width, 76);
        ui.resize(110);
        await until(() => ui.screen().includes('106c'), 'the new preview width');
        ui.presets[0]!.reject(new Error('Older candidate failed'));
        await until(() => ui.previews.length === 2, 'the wider sample');
        assert.equal(ui.previews[1]!.payload.width, 106);
        ui.previews[1]!.resolve(sample('New wide sample', 'normal'));
        await until(() => ui.screen().includes('New wide sample'), 'the wide sample to render');
        ui.previews[0]!.resolve(sample('Old narrow sample', 'normal'));
        await setImmediate();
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
        await until(() => ui.presets.length === 2, 'a fresh candidate after reopening');
        assert.notEqual(ui.editor.quick, old);
        ui.presets[1]!.reject(new Error('Current candidate failed'));
        await until(() => ui.editor.quick?.load === 'error', 'a retryable failure');
        ui.resolvePreset(0);
        await setImmediate();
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
