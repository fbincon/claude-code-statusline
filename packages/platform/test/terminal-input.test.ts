import test from 'node:test';
import assert from 'node:assert/strict';
import { KeyDecoder, type Key } from '../src/terminal/input.js';

test('a confirmed escape prefix survives delays and unknown frames never dispatch their suffix', () => {
    for (const [frame, expected] of [
        ['\x1b[A', [{key:'up'}]], ['\x1bOD', [{key:'left'}]], ['\x1b[Z', [{key:'tab',shift:true}]],
        ['\x1b[[F', []], ['\x1b\x1b[A', []], ['\x1b[1;5C', []], ['\x1b[1;5R', []], ['\x1b[<'+'123;'.repeat(100)+'1M', []],
        ['\x1b[M'+String.fromCharCode(32,65,113), []],
    ] as const) {
        const decoder = new KeyDecoder(), raw = Buffer.from(frame + 'x'), actual: Key[] = [];
        for (const byte of raw) {
            actual.push(...decoder.push(Buffer.from([byte])));
            // A delay only has a meaning when all we have seen is the Esc key itself.
            if (!decoder.pendingEscape) assert.deepEqual(decoder.flushEscape(), []);
        }
        assert.deepEqual(actual, [...expected, {key:'x'}], frame);
    }
    const decoder = new KeyDecoder();
    decoder.push('\x1b['); assert.equal(decoder.pendingEscape, false);
    assert.deepEqual(decoder.flushEscape(), []); assert.deepEqual(decoder.push('B'), [{key:'down'}]);
    decoder.push('\x1b\x1b'); assert.deepEqual(decoder.flushEscape(), [{key:'escape'},{key:'escape'}]);
    decoder.push('\x1b[' + '1'.repeat(100)); assert.deepEqual(decoder.push('\x13Q'), []);
    decoder.push('\x1b['); assert.deepEqual(decoder.push('\x03'), [{key:'c',ctrl:true}]);
});

test('function keys and Ctrl+/ preserve their identity across chunks', () => {
    const functions = [
        ['OP', '[[A', '[11~'], ['OQ', '[[B', '[12~'], ['OR', '[[C', '[13~'], ['OS', '[[D', '[14~'],
        ['[15~', '[[E'], ['[17~'], ['[18~'], ['[19~'], ['[20~'], ['[21~'], ['[23~'], ['[24~'],
    ];
    for (const [index, frames] of functions.entries()) for (const frame of frames) {
        const decoder = new KeyDecoder();
        const bytes = Buffer.from('\x1b' + frame + '\x1fx');
        const keys = [...bytes].flatMap(byte => decoder.push(Buffer.from([byte])));
        assert.deepEqual(keys, [{ key: 'f' + (index + 1) }, { key: '_', ctrl: true }, { key: 'x' }], frame);
        assert.deepEqual(decoder.flushEscape(), []);
    }
    const decoder = new KeyDecoder();
    assert.deepEqual(decoder.push('\x1b\x1bOP\x1b\x1fX'), [{ key: 'unsupported-modifiers', meta: true }, { key: 'X' }]);
});

test('Ctrl letters and slash survive explicit encodings but releases never dispatch', () => {
    for (const [frame, key] of [
        ['[47;5u', '/'], ['[27;5;47~', '/'], ['[95;5u', '_'], ['[115;5u', 's'], ['[27;5;83~', 's'],
        ['[115:83;5:2u', 's'], ['[122;5:1u', 'z'],
    ]) {
        const decoder = new KeyDecoder();
        const bytes = Buffer.from('\x1b' + frame + '\x1b[115:83;5:3ux');
        assert.deepEqual([...bytes].flatMap(byte => decoder.push(Buffer.from([byte]))),
            [{ key, ctrl: true }, { key: 'x' }], frame);
    }
});

test('modified key encodings emit an inert event without ordinary key actions', () => {
    for (const frame of [
        '[115;6u', '[99;6u', '[103;6u', '[13;5u', '[27;3;13~', '[1;2D', '[15;2~', '[3;6~',
        '[115:83;6:1u', '[115:83;6:2u', '\r', 'f', '界', '🎹',
    ]) {
        const decoder = new KeyDecoder();
        const keys = [...Buffer.from('\x1b' + frame + 'x')].flatMap(byte => decoder.push(Buffer.from([byte])));
        assert.deepEqual(keys, [{ key: 'unsupported-modifiers', meta: true }, { key: 'x' }], frame);
    }
    for (const frame of ['[u', '[?6u', '[115;1u', '[115;6:3u', '[;6u', '[1;5R', '[?1;5R']) {
        const decoder = new KeyDecoder();
        assert.deepEqual(decoder.push('\x1b' + frame + 'x'), [{ key: 'x' }], frame);
    }
});

test('split bracketed paste retains UTF-8 and embedded control bytes in one bounded text event', () => {
    const text = '界👩🏽‍💻\x1b[20x\x13\r\x1f\x1b[15~\x1b[115;6u';
    const decoder = new KeyDecoder();
    assert.deepEqual([...Buffer.from('\x1b[200~' + text + '\x1b[201~')].flatMap(byte => decoder.push(Buffer.from([byte]))), [{key:text,paste:true}]);
    assert.deepEqual(decoder.push('\x1b[201~'), []);
    assert.deepEqual(decoder.push('\x1b[200~' + 'a'.repeat(17000) + '\x13\x1b[201~z'), [{key:'input-overflow',overflow:true},{key:'z'}]);
});
