import assert from 'node:assert/strict';
import { closeSync, openSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { spec } from 'node:test/reporters';

export const sourceFileEnv = 'STATUSLINE_SOURCE_FILE';
export const sourceFileEventsEnv = 'STATUSLINE_SOURCE_FILE_EVENTS';
export const sourceReporterQuietEnv = 'STATUSLINE_SOURCE_REPORTER_QUIET';
export const sourceEventsEnv = 'STATUSLINE_TEST_EVENTS';
export const sourceCountFields = Object.freeze(['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo']);
const summaryDiagnostic = /^(?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) [0-9]+(?:\.[0-9]+)?$/u;

// Capture these before Node starts loading tests. They must not reach nested
// Node processes, which belong to the test cases themselves.
const selectedFile = process.env[sourceFileEnv];
const eventsPath = process.env[sourceFileEventsEnv];
const quiet = process.env[sourceReporterQuietEnv] === '1';
delete process.env[sourceFileEnv];
delete process.env[sourceFileEventsEnv];
delete process.env[sourceReporterQuietEnv];

function testOutcome(event, data) {
    if (data.todo) return { status: 'todo', ...(typeof data.todo === 'string' && { reason: data.todo }) };
    if (data.skip) return {
        status: 'skip',
        reason: typeof data.skip === 'string' ? data.skip : 'Node test reported a skip without a reason',
        reason_source: typeof data.skip === 'string' ? 'node' : 'unspecified',
    };
    if (event === 'test:pass') return { status: 'pass' };
    const failure = data.details.error;
    const status = ['cancelledByParent', 'testAborted', 'testTimeoutFailure'].includes(failure?.failureType)
        ? 'cancelled' : 'fail';
    return { status, ...(failure?.message && { reason: failure.message }) };
}

export function canonicalPath(path) {
    const absolute = resolve(path);
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

export function syntheticFileTest(data, file) {
    // Node can report a module that registered nothing as a passing test
    // named after the module. That is file loading, not a test case.
    return data.nesting === 0 && data.line === 1 && data.column === 1 && canonicalPath(data.name) === file;
}

function belongsToFile(data, file, processIsolation) {
    // The isolated process launcher also reports its own wrapper events.
    // 'entryFile' binds assertions in imported helpers to the selected file.
    if (processIsolation) return typeof data.entryFile === 'string' && canonicalPath(data.entryFile) === file;
    return true;
}

function caseLocation(data, selected) {
    if (typeof data.file !== 'string' || canonicalPath(data.file) !== selected ||
        ![data.line, data.column].every(position => Number.isSafeInteger(position) && position > 0)) return {};
    return { line: data.line, column: data.column };
}

function testCounts(counts) {
    const row = {
        tests: counts.tests, suites: counts.suites, pass: counts.passed, fail: counts.failed,
        cancelled: counts.cancelled, skipped: counts.skipped, todo: counts.todo,
    };
    assert(Object.values(row).every(count => Number.isSafeInteger(count) && count >= 0), 'Invalid Node test counts');
    assert.equal(row.tests, row.pass + row.fail + row.cancelled + row.skipped + row.todo, 'Inconsistent Node test counts');
    return row;
}

async function* observeSourceFile(source, file, path) {
    const fd = openSync(path, 'wx', 0o600);
    const write = record => writeFileSync(fd, JSON.stringify({ ...record, file }) + '\n');
    const pending = new Set();
    const completed = new Set();
    const observed = { tests: 0, suites: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
    const processIsolation = !process.execArgv.some((arg, index) => arg === '--test-isolation=none' ||
        (arg === '--test-isolation' && process.execArgv[index + 1] === 'none'));
    const selected = canonicalPath(file);
    let summary, skippedSuites = 0;
    try {
        write({ event: 'start' });
        for await (const row of source) {
            const { data, type } = row;
            if (type === 'test:summary' && belongsToFile(data, selected, processIsolation)) {
                assert(!summary, 'Multiple Node summaries for a selected file');
                assert(Number.isFinite(data.duration_ms) && data.duration_ms >= 0, 'Invalid Node test duration');
                summary = { counts: testCounts(data.counts), duration_ms: data.duration_ms, success: data.success };
            }
            if (['test:enqueue', 'test:pass', 'test:fail'].includes(type) &&
                belongsToFile(data, selected, processIsolation) && !syntheticFileTest(data, selected)) {
                assert(Number.isSafeInteger(data.testId) && data.testId > 0, 'Missing Node test identity');
                if (type === 'test:enqueue') {
                    assert(!pending.has(data.testId) && !completed.has(data.testId), 'Duplicate Node test identity');
                    pending.add(data.testId);
                } else {
                    assert(pending.delete(data.testId), 'Node reported a test without registration');
                    completed.add(data.testId);
                    const identity = { id: String(data.testId), name: data.name, ...caseLocation(data, selected) };
                    const outcome = testOutcome(type, data);
                    if (data.details.type === 'suite') {
                        observed.suites++;
                        if (outcome.status === 'skip') {
                            skippedSuites++;
                            write({ event: 'suite_skip', ...identity, reason: outcome.reason, reason_source: outcome.reason_source });
                        }
                    } else {
                        observed.tests++;
                        observed[outcome.status === 'skip' ? 'skipped' : outcome.status]++;
                        write({ event: 'case', ...identity, ...outcome });
                    }
                }
            }
            if (type !== 'test:diagnostic' || data.file || !summaryDiagnostic.test(data.message)) yield row;
        }
        const hasSuiteOnlySkip = skippedSuites > 0 && skippedSuites === observed.suites;
        if (!summary || pending.size || (!observed.tests && !hasSuiteOnlySkip)) return;
        const { counts, duration_ms: durationMs, success } = summary;
        // Failing launches retain every actual terminal case even if Node's
        // accounting for the failed suite includes a synthetic wrapper.
        if (sourceCountFields.some(key => counts[key] !== observed[key])) {
            if (success) throw new Error(`Node test case counts differ from the summary for ${file}`);
            return;
        }
        const result = { counts, duration_ms: durationMs };
        write({ event: 'end', ...result });
        if (success) writeFileSync(path + '.summary', JSON.stringify(result) + '\n', { flag: 'wx', mode: 0o600 });
    } finally {
        closeSync(fd);
    }
}

export default async function* reportSourceFile(source) {
    assert(selectedFile && eventsPath, 'Source file reporter requires the selected file and evidence path');
    const events = observeSourceFile(source, selectedFile, eventsPath);
    if (quiet) {
        for await (const _ of events) { /* The companion reporter prints diagnostics. */ }
    } else {
        yield* Readable.from(events).compose(new spec());
    }
}
