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
});
