import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertNavigationOrder, navigationFrames } from '../editor-usability/navigation-latency.js';
import { Capture } from '../../migration/ts-04/capture.js';

test('navigation sampling ends frames at synchronized boundaries even across PTY reads', () => {
    const first = Buffer.from('\x1b[?2026h\x1b[1;1H› [x] Nav-01　模型\x1b[?2026l');
    const second = Buffer.from('\x1b[?2026h\x1b[1;1H\x1b[2K› [ ] Nav-02\x1b[?2026l');
    const start = 105, split = first.length - 3;
    const frames = navigationFrames(new Capture(44, 8), [
        { elapsed_ms: 7, offset: start, bytes: first.subarray(0, split) },
        { elapsed_ms: 13, offset: start + split, bytes: Buffer.concat([first.subarray(split), second]) },
    ]);
    assert.deepEqual(frames, [
        { elapsed_ms: 13, end_offset: start + first.length, boundary: 'synchronized', selection: { row: 1, enabled: true } },
        { elapsed_ms: 13, end_offset: start + first.length + second.length, boundary: 'synchronized', selection: { row: 2, enabled: false } },
    ]);
});

test('navigation sampling reports plain terminal output at the read boundary', () => {
    const bytes = Buffer.from('› [ ] Nav-40');
    assert.deepEqual(navigationFrames(new Capture(44, 8), [{ elapsed_ms: 9, offset: 0, bytes }]), [
        { elapsed_ms: 9, end_offset: bytes.length, boundary: 'pty-read', selection: { row: 40, enabled: false } },
    ]);
});

test('sampling preserves plain reads between synchronized paints and rejects a truncated paint', () => {
    const chunk = (row: number, synchronized: boolean) => {
        const line = '\x1b[1;1H\x1b[2K› [ ] Nav-0' + row;
        return Buffer.from(synchronized ? '\x1b[?2026h' + line + '\x1b[?2026l' : line);
    };
    let offset = 0;
    const chunks = [1, 2, 3, 4].map(row => {
        const part = { elapsed_ms: 10 * row, offset, bytes: chunk(row, row % 2 === 0) };
        offset += part.bytes.length;
        return part;
    });
    const frames = navigationFrames(new Capture(44, 8), chunks);
    assert.deepEqual(frames.map(frame => frame.selection?.row), [1, 2, 3, 4]);
    assert.deepEqual(frames.map(frame => frame.boundary), ['pty-read', 'synchronized', 'pty-read', 'synchronized']);
    const last = chunks.at(-1)!;
    last.bytes = last.bytes.subarray(0, -1);
    assert.throws(() => navigationFrames(new Capture(44, 8), chunks), /Unfinished synchronized paint/u);
});

test('navigation order accepts skipped frames and detects early or incorrectly ordered actions', () => {
    const initial = { row: 1, enabled: true }, middle = { row: 2, enabled: true }, target = { row: 3, enabled: false };
    const accepted = { ...target, enabled: true };
    const expected = [{ elapsed_ms: 10, selection: middle }, { elapsed_ms: 20, selection: target }, { elapsed_ms: 21, selection: accepted }];
    const frame = (elapsed_ms: number, selection: { row: number; enabled: boolean }) =>
        ({ elapsed_ms, selection, end_offset: 90, boundary: 'synchronized' as const });
    assert.doesNotThrow(() => assertNavigationOrder(initial, expected, [frame(45, accepted)]));
    assert.throws(() => assertNavigationOrder(initial, expected, [frame(20, accepted)]), /outside the order/u);
    assert.throws(() => assertNavigationOrder(initial, expected, [frame(45, target), frame(50, middle)]), /outside the order/u);
    assert.throws(() => assertNavigationOrder(initial, expected, [frame(45, { row: 2, enabled: false })]), /outside the order/u);
    const read = (elapsed: number, selection: typeof initial) => ({ ...frame(elapsed, selection), boundary: 'pty-read' as const });
    assert.doesNotThrow(() => assertNavigationOrder(initial, expected, [read(40, target), read(42, middle), read(62, accepted)]));
    assert.throws(() => assertNavigationOrder(initial, expected, [read(40, target), read(53, middle), read(62, accepted)]), /outside the order/u);
});
