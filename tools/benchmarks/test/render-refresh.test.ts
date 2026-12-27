import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFrames, summarizeFrames } from '../render-refresh.js';
import { FIXTURE, MODEL, observeOutput } from '../refresh-fixture.js';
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
    assert.throws(() => observeOutput(frame('updated').replace('~1?2', '~1?7'), 'updated'), /Unexpected fixture observation/u);
    assert.throws(() => observeOutput(frame('updated').replace('out 30005', 'out 123'), 'updated'), /Unexpected fixture observation/u);
});

test('refresh diagnostics retain slow and stale samples and fail if the final callback stays stale', () => {
    const stale = { ...observeOutput(frame('initial'), 'updated'), elapsed_ms: 150, start_ms: 0, end_ms: 150 };
    const current = { ...observeOutput(frame('updated'), 'updated'), elapsed_ms: 320, start_ms: 1000, end_ms: 1320 };
    assert.throws(() => checkFrames([stale]), /Final callback did not show current/u);
    assert.throws(() => checkFrames([stale, current, stale, current]), /returned prior values/u);
    const summary = summarizeFrames([stale, current]);
    assert.equal(summary.cold_elapsed_ms, 150);
    assert.equal(summary.first_git_ms, 1320);
    assert.equal(summary.first_complete_ms, 1320);
    assert.equal(summary.complete, 1);
    assert.equal(summary.total, 2);
    assert.equal(checkFrames([stale, current]), current.output_sha256);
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
