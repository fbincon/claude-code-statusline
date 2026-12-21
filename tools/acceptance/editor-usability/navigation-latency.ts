import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { EDITOR_SHORTCUTS_FILENAME, type Draft } from '@fbincon/statusline-core/contracts/ui';
import { isDraft } from '@fbincon/statusline-core/editor/backend';
import { t } from '@fbincon/statusline-core/i18n/messages';
import type { Capture } from '../../migration/ts-04/capture.js';
import { down, end, enter, home, snapshot, up, type EditorJourney } from './terminal.js';

const ROW_COUNT = 40;
const POLL_MS = 2;
const FRAME_GAP_MS = 6;
const OBSERVATION_MS = 1200;
const QUIET_MS = 400;
const TIMEOUT_MS = 9000;
const SYNC_START = Buffer.from('\x1b[?2026h');
const SYNC_END = Buffer.from('\x1b[?2026l');
const label = (row: number) => 'Nav-' + String(row).padStart(2, '0');
const keyBytes = { up, down, enter };
type NavigationKey = keyof typeof keyBytes;
interface Selection { row: number; enabled: boolean }
interface TimedSelection { elapsed_ms: number; selection: Selection | null }
interface Output { bytes: Buffer; offset: number }
interface TimedOutput extends Output { elapsed_ms: number }
interface Frame extends TimedSelection { end_offset: number; boundary: 'synchronized' | 'pty-read' }
interface Pty { send(bytes: string): void; read(): Output; exited(): boolean }
interface Scenario { name: string; interval: number; keys: NavigationKey[]; start?: 'home' | 'end' }

export function prepareNavigationLatency(draft: Draft): void {
    const original = draft.display.instances;
    const template = original.find(node => node.type_id === 'model-with-effort');
    assert(template?.enabled && original.length < ROW_COUNT, 'Navigation fixture requires the default main sample');
    draft.display.instances = Array.from({ length: ROW_COUNT }, (_, index) => {
        const node = original[index] ?? template;
        return { ...node, id: 'navigation-' + (index + 1), enabled: index < original.length && node.enabled,
            options: { ...node.options, label: label(index + 1) } };
    });
    draft.display.groups = [];
    draft.display.layout = { mode: 'auto', rows: [] };
    assert(isDraft(draft), 'Invalid Native navigation fixture');
}

function selection(screen: Capture): Selection | null {
    const rows = screen.buffer.flatMap(row => {
        const match = /› \[([ x])\] Nav-(\d{2})(?!\d)/u.exec(row.map(cell => cell.data).join(''));
        return match ? [{ row: Number(match[2]), enabled: match[1] === 'x' }] : [];
    });
    return rows.length === 1 ? rows[0]! : null;
}

function sameSelection(left: Selection | null, right: Selection | null): boolean {
    return left?.row === right?.row && left?.enabled === right?.enabled;
}

/** Decode outside the input loop. Each offset points into the retained terminal.ansi stream. */
export function navigationFrames(screen: Capture, chunks: readonly TimedOutput[]): Frame[] {
    const frames: Frame[] = [];
    if (!chunks.length) return frames;
    const bytes = Buffer.concat(chunks.map(chunk => chunk.bytes));
    const start = chunks[0]!.offset;
    let offset = 0;
    const feed = (endOffset: number, elapsed_ms: number, boundary: Frame['boundary']) => {
        // Bound the work in Capture's terminal decoder when the host paints a large frame.
        for (; offset < endOffset; offset += 512) screen.feed(bytes.subarray(offset, Math.min(endOffset, offset + 512)));
        offset = endOffset;
        frames.push({ elapsed_ms, selection: selection(screen), boundary, end_offset: start + endOffset });
    };
    // Read a synchronized paint as one unit, even when its markers straddle
    // reads. Retain plain reads before, between and after synchronized paints.
    let open = bytes.indexOf(SYNC_START), close = bytes.indexOf(SYNC_END);
    for (const chunk of chunks) {
        const endOffset = chunk.offset + chunk.bytes.length - start;
        while (close !== -1 && close + SYNC_END.length <= endOffset) {
            feed(close + SYNC_END.length, chunk.elapsed_ms, 'synchronized');
            open = bytes.indexOf(SYNC_START, offset);
            close = bytes.indexOf(SYNC_END, offset);
        }
        if (endOffset > offset && (open === -1 || open >= endOffset)) feed(endOffset, chunk.elapsed_ms, 'pty-read');
    }
    assert.equal(offset, bytes.length, 'Unfinished synchronized paint at the end of the observation');
    return frames;
}

/** Complete frames may skip intermediate selections but may only advance through the input sequence. */
export function assertNavigationOrder(initial: Selection, expected: readonly TimedSelection[], frames: readonly Frame[]): void {
    let cursor = 0, prior = initial;
    for (const [i, frame] of frames.entries()) {
        // A plain PTY read can split a paint. Check the last observation in
        // each burst, and all explicit end-of-frame markers when provided.
        const next = frames[i + 1];
        if (frame.boundary === 'pty-read' && next && next.elapsed_ms - frame.elapsed_ms < FRAME_GAP_MS) continue;
        if (!frame.selection || sameSelection(frame.selection, prior)) continue;
        while (cursor < expected.length && !sameSelection(frame.selection, expected[cursor]!.selection)) cursor++;
        assert(cursor < expected.length && expected[cursor]!.elapsed_ms <= frame.elapsed_ms,
            'Native painted a selection outside the order of the submitted keys: ' + JSON.stringify(frame));
        cursor++;
        prior = frame.selection;
    }
}

const repeats = (key: 'up' | 'down', count: number): NavigationKey[] => Array<NavigationKey>(count).fill(key);
const scenarios: readonly Scenario[] = [
    { name: 'single-down', interval: 0, start: 'home', keys: ['down'] },
    { name: 'single-up', interval: 0, keys: ['up'] },
    { name: 'down-33ms', interval: 33, start: 'home', keys: repeats('down', 27) },
    { name: 'up-33ms', interval: 33, keys: repeats('up', 24) },
    { name: 'down-16ms', interval: 16, keys: repeats('down', 28) },
    { name: 'up-16ms', interval: 16, keys: repeats('up', 24) },
    { name: 'reverse-16ms', interval: 16, start: 'home', keys: [...repeats('down', 30), ...repeats('up', 12)] },
    { name: 'upper-edge', interval: 16, start: 'home', keys: [...repeats('up', 12), 'down'] },
    { name: 'lower-edge', interval: 16, start: 'end', keys: [...repeats('down', 12), 'up'] },
    { name: 'hold-then-reverse', interval: 33, start: 'home', keys: [...repeats('down', 90), ...repeats('up', 8)] },
    { name: 'one-write', interval: 0, start: 'home', keys: repeats('down', 29) },
    { name: 'one-write-then-enter', interval: 0, start: 'home', keys: [...repeats('down', 17), 'enter'] },
];

async function measure(pty: Pty, screen: Capture, scenario: Scenario, initial: Selection, enabled: readonly boolean[]) {
    const expected: TimedSelection[] = [], chunks: TimedOutput[] = [];
    const writes: { elapsed_ms: number; keys: readonly NavigationKey[]; bytes: number }[] = [];
    const targetEnabled = [...enabled];
    let target = initial;
    const start = performance.now();
    let index = 0, next = 0, lastPoll = 0, maxPollGap = 0, lastOutput = 0;
    for (;;) {
        assert(!pty.exited(), 'Claude exited during ' + scenario.name);
        const now = performance.now() - start;
        if (index < scenario.keys.length && now >= next) {
            const keys = scenario.interval ? [scenario.keys[index]!] : scenario.keys;
            const bytes = keys.map(key => keyBytes[key]).join('');
            const elapsed_ms = performance.now() - start;
            pty.send(bytes);
            writes.push({ elapsed_ms, keys, bytes: Buffer.byteLength(bytes) });
            for (const key of keys) {
                const row = key === 'enter' ? target.row : Math.max(1, Math.min(enabled.length, target.row + (key === 'down' ? 1 : -1)));
                if (key === 'enter') targetEnabled[row - 1] = !targetEnabled[row - 1];
                target = { row, enabled: targetEnabled[row - 1]! };
                expected.push({ elapsed_ms, selection: target });
            }
            index += keys.length;
            next = index * scenario.interval;
        }
        const output = pty.read(), elapsed_ms = performance.now() - start;
        maxPollGap = Math.max(maxPollGap, elapsed_ms - lastPoll);
        lastPoll = elapsed_ms;
        if (output.bytes.length) {
            lastOutput = elapsed_ms;
            chunks.push({ ...output, bytes: Buffer.from(output.bytes), elapsed_ms });
        }
        if (index === scenario.keys.length) {
            const afterLastWrite = elapsed_ms - writes.at(-1)!.elapsed_ms;
            if (afterLastWrite >= TIMEOUT_MS || (afterLastWrite >= OBSERVATION_MS && elapsed_ms - lastOutput >= QUIET_MS)) break;
        }
        await wait(POLL_MS);
    }

    const frames = navigationFrames(screen, chunks);
    const changes: Frame[] = [];
    for (const frame of frames) {
        if (frame.selection && !sameSelection(frame.selection, changes.at(-1)?.selection ?? initial)) changes.push(frame);
    }
    const final = selection(screen), lastChange = changes.at(-1);
    return {
        name: scenario.name, requested_interval_ms: scenario.interval, initial, expected: target, final, writes, frames,
        output_bytes: chunks.reduce((sum, chunk) => sum + chunk.bytes.length, 0),
        first_change_ms: changes.length ? changes[0]!.elapsed_ms - writes[0]!.elapsed_ms : null,
        stop_to_final_ms: lastChange && sameSelection(lastChange.selection, target)
            ? Math.max(0, lastChange.elapsed_ms - writes.at(-1)!.elapsed_ms) : null,
        selection_changes: changes.length, maximum_poll_gap_ms: maxPollGap,
        maximum_send_delay_ms: Math.max(...writes.map((write, i) => write.elapsed_ms - i * scenario.interval)),
        synchronized_frames: frames.filter(frame => frame.boundary === 'synchronized').length,
        assertOrder: () => assertNavigationOrder(initial, expected, frames),
    };
}

export async function navigationLatencyJourney(journey: EditorJourney, pty: Pty, screen: Capture, draft: Draft): Promise<void> {
    const files = ['claude-statusline.json', 'settings.json', 'statusline-ui.json', EDITOR_SHORTCUTS_FILENAME].map(file => join(journey.config, file));
    const before = files.map(snapshot);
    const enabled = draft.display.instances.map(node => node.enabled);
    const sample = t('preview.subject.draft', journey.language);
    await journey.until(text => {
        const lines = text.split('\n');
        const heading = lines.findIndex(line => /[┌╭]─/u.test(line) && line.includes(sample));
        return heading >= 0 && !!lines[heading + 1]?.includes(label(1));
    }, 'the draft sample is painted before measuring navigation');
    const latestPreview = (): Draft | undefined => journey.requests().findLast(request =>
        request.operation === 'preview' && request.phase === 'complete' && request.status === 0)?.payload?.draft;
    const opening = latestPreview();
    assert(isDraft(opening), 'Missing installed preview draft');
    const results: unknown[] = [];
    try {
        for (const scenario of scenarios) {
            if (scenario.start) {
                const row = scenario.start === 'home' ? 1 : enabled.length;
                await journey.key(scenario.start === 'home' ? home : end, 'select fixture row ' + row);
                await journey.until(() => selection(screen)?.row === row, 'fixture row ' + row + ' selected');
            }
            const initial = selection(screen);
            assert(initial && initial.enabled === enabled[initial.row - 1], 'Navigation needs the original fixture selection');
            const previews = journey.requestCount('preview');
            const { assertOrder, ...result } = await measure(pty, screen, scenario, initial, enabled);
            const observed = { ...result, additional_preview_requests: journey.requestCount('preview') - previews };
            results.push(observed);
            assert.deepEqual(result.final, result.expected, scenario.name + ' ended on the wrong row or toggled the wrong item');
            assertOrder();
            if (!scenario.keys.includes('enter')) {
                assert.equal(observed.additional_preview_requests, 0, scenario.name + ' reread an unchanged sample');
            } else {
                const toggled: Draft = structuredClone(opening);
                const item = toggled.display.instances[result.expected.row - 1]!;
                item.enabled = !item.enabled;
                await journey.until(() => journey.requestCount('preview') > previews &&
                    latestPreview()?.display.instances[result.expected.row - 1]?.enabled === item.enabled,
                    'the preview received the toggle on the final selected item');
                observed.additional_preview_requests = journey.requestCount('preview') - previews;
                assert.equal(observed.additional_preview_requests, 1, 'Enter must request one changed sample');
                assert.deepEqual(latestPreview(), toggled, 'Enter changed more than the final selected item');
            }
        }
        assert.equal(journey.requestCount('apply'), 0, 'Navigation requested a configuration write');
        assert.deepEqual(files.map(snapshot), before, 'Navigation changed saved display or editor settings');
    } finally {
        journey.evidence('navigation-latency', {
            row_count: enabled.length, sample: 'warm draft', plain_frame_gap_ms: FRAME_GAP_MS, scenarios: results,
        });
    }
}
