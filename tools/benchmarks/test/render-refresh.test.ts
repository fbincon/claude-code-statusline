import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { checkFrames, scheduleUpdate, summarizeFrames } from '../render-refresh.js';
import { FIXTURE, MODEL, gitCacheTiming, observeOutput } from '../refresh-fixture.js';
import { summarizeGitTrace } from '../refresh-resources.js';

const frame = (state: 'initial' | 'updated') => {
    const updated = state === 'updated', n = FIXTURE.rows + Number(updated);
    return [
        MODEL, 'Git perf-' + state + ' ~1?' + (updated ? 2 : 1),
        'Diff 1 files +' + (updated ? 5 : 2) + '/-0', 'in ' + n * 22 + ' | out ' + n * 5,
    ].join('\n') + '\n';
};

test('refresh diagnostics require current Git, diff and usage values before reporting a complete frame', () => {
    for (const state of ['initial', 'updated'] as const) {
        const output = observeOutput(frame(state), state);
        assert.equal(output.complete, true);
        assert.equal(output.git, 'current');
        assert.equal(output.diff, 'current');
        assert.equal(output.usage, 'current');
        assert.match(output.output_sha256!, /^[a-f0-9]{64}$/u);
    }
    const prior = observeOutput(frame('initial'), 'updated');
    assert.deepEqual(prior, { git: 'previous', diff: 'previous', usage: 'previous', complete: false, output_sha256: null });
    assert.deepEqual(observeOutput(MODEL + '\nGit …\nDiff —\n', 'initial'),
        { git: 'unavailable', diff: 'unavailable', usage: 'unavailable', complete: false, output_sha256: null });
    const intermediate = observeOutput(frame('updated').replace('~1?2', '~1?1'), 'updated');
    assert.equal(intermediate.git, 'transitional');
    assert.equal(intermediate.complete, false);
    assert.throws(() => observeOutput(frame('updated').replace('~1?2', '~1?7'), 'updated'), /updated, git.*perf-updated ~1\?7/u);
    assert.throws(() => observeOutput(frame('updated').replace('~1?2', 'private data'), 'updated'), (error: Error) =>
        error.message.includes('updated, git') && !error.message.includes('private'));
    assert.throws(() => observeOutput(frame('updated').replace('out 30005', 'out 123'), 'updated'), /Unexpected fixture observation/u);
});

test('refresh diagnostics retain slow and stale samples and fail if the final callback stays stale', () => {
    const stale = { ...observeOutput(frame('initial'), 'updated'), elapsed_ms: 150, start_ms: 0, end_ms: 150 };
    const current = { ...observeOutput(frame('updated'), 'updated'), elapsed_ms: 320, start_ms: 1000, end_ms: 1320 };
    assert.throws(() => checkFrames([stale]), /Final callback did not show current/u);
    assert.throws(() => checkFrames([stale, current, stale, current]), /returned prior values/u);
    const summary = summarizeFrames([stale, current]);
    assert.equal(summary.first_model_ms, 150);
    assert.equal(summary.cold_elapsed_ms, 150);
    assert.equal(summary.first_git_ms, 1320);
    assert.equal(summary.first_git_callback, 2);
    assert.equal(summary.first_usage_callback, 2);
    assert.equal(summary.first_complete_ms, 1320);
    assert.equal(summary.first_complete_callback, 2);
    assert.deepEqual(summary.availability.git, { current: 1, previous: 1, transitional: 0, unavailable: 0 });
    assert.equal(summary.complete, 1);
    assert.equal(summary.total, 2);
    assert.equal(checkFrames([stale, current]), current.output_sha256);
});

test('mutation phases share a nominal next start and bound the idle gap', () => {
    const last = { start: 9000, end: 9120 };
    assert.deepEqual(scheduleUpdate(3, 0, last), { phase: 'after-return', at: 9120, next: 12000 });
    assert.deepEqual(scheduleUpdate(3, 1, last), { phase: 'mid-idle-gap', at: 10560, next: 12000 });
    assert.deepEqual(scheduleUpdate(1, 1, { start: 1000, end: 2150 }), { phase: 'mid-idle-gap', at: 2150, next: 2000 });
    assert.deepEqual(scheduleUpdate(null, 1, last), { phase: 'event', at: 9120, next: null });
});

test('Git cache timing exposes only relative timestamps and preserves uncertainty', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'refresh-git-cache-'));
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    const path = join(root, 'display-' + 'a'.repeat(64) + '.json');
    const change = { start: 2000, end: 2020 };
    const write = (sample: number | null, pending: number | null) => fs.writeFileSync(path, JSON.stringify({
        version: 1, key: 'fixture secret',
        sample: sample === null ? null : { checked: sample, status: { path: 'fixture secret' } },
        pending: pending === null ? null : { at: pending, id: 'fixture secret' },
    }), { mode: 0o600 });
    assert.deepEqual(gitCacheTiming(root, change), { state: 'absent' });
    write(1990, 2001);
    const before = gitCacheTiming(root, change);
    assert(before.state === 'observed', 'Expected timing for the valid fixture cache');
    assert.equal(before.checked_relative_to_change, 'before');
    assert.equal(before.checked_ms_from_change_end, -30);
    assert.equal(before.pending_ms_from_change_end, -19);
    assert(!JSON.stringify(before).includes('fixture secret'));
    write(2020, null);
    const boundary = gitCacheTiming(root, change);
    assert.equal(boundary.state === 'observed' && boundary.checked_relative_to_change, 'overlapping_or_boundary');
    write(2090, null);
    const after = gitCacheTiming(root, change);
    assert.equal(after.state === 'observed' && after.checked_relative_to_change, 'after');
    write(null, 2030);
    const empty = gitCacheTiming(root, change);
    assert.equal(empty.state === 'observed' && empty.checked_relative_to_change, 'unknown');
    fs.writeFileSync(path, '{"version":1,"sample":{"checked":-1},"pending":null}');
    assert.deepEqual(gitCacheTiming(root, change), { state: 'unavailable' });
});

test('Git resource summaries retain only matched start and exit counts', () => {
    const lines = [
        { event: 'start', sid: 'first', argv: ['private', 'do not return'] },
        { event: 'start', sid: 'second', argv: ['another command'] },
        { event: 'exit', sid: 'first', code: 1 },
        { event: 'exit', sid: 'unknown', code: 0 },
        { event: 'exit', sid: 'unknown', code: 0 },
    ].map(row => JSON.stringify(row)).join('\n');
    assert.deepEqual(summarizeGitTrace(lines), { started: 2, exited: 1, exit_unobserved: 1 });
    assert.deepEqual(summarizeGitTrace(''), { started: 0, exited: 0, exit_unobserved: 0 });
});
