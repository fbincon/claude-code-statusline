/** Run serial file obligations inside one externally supervised process tree. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { phaseEvent } from './installed-supervisor.js';

const CASE_FIELDS = ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo'] as const;

export function scopedCaseCounts(path: string) {
    const { counts } = JSON.parse(readFileSync(path + '.summary', 'utf8')) as {
        counts: Record<typeof CASE_FIELDS[number], number>;
    };
    assert(counts && CASE_FIELDS.every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0) &&
        counts.tests + counts.suites > 0 && counts.tests === counts.pass + counts.skipped &&
        !counts.fail && !counts.cancelled && !counts.todo,
    'Invalid scoped test case results: ' + path);
    return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const budget = Number(process.argv[2]), admission = Number(process.argv[3]), argumentsList = process.argv.slice(4);
    const files: string[] = argumentsList[0] === '--selection'
        ? JSON.parse(readFileSync(argumentsList[1]!, 'utf8')) : argumentsList;
    assert(process.env.TS05_PHASE_EVENTS && Number.isSafeInteger(budget) && budget > 0 &&
        Number.isSafeInteger(admission) && admission > 0 && Array.isArray(files) && files.length &&
        files.every(file => typeof file === 'string' && file.length > 0) && new Set(files).size === files.length,
        'Scoped test files require their external deadline supervisor');
    // Only this wrapper reports file boundaries. Nested runners own their own events.
    const childEnv = { ...process.env };
    const casesDirectory = childEnv.STATUSLINE_SCOPED_CASES;
    const reporter = new URL('../../../../tools/typescript/source-test-reporter.mjs', import.meta.url);
    for (const key of Object.keys(childEnv)) {
        const normalized = process.platform === 'win32' ? key.toUpperCase() : key;
        if (['TS05_PHASE_EVENTS', 'STATUSLINE_SCOPED_CASES', 'STATUSLINE_SOURCE_FILE', 'STATUSLINE_SOURCE_FILE_EVENTS',
            'STATUSLINE_TEST_EVENTS'].includes(normalized)) delete childEnv[key];
    }
    if (casesDirectory) mkdirSync(casesDirectory, { mode: 0o700 });
    let exitCode = 0;
    const deadline = performance.now() + admission;
    for (const [index, file] of files.entries()) {
        phaseEvent(file, 'start');
        if (performance.now() >= deadline) {
            phaseEvent(file, 'fail');
            throw new Error('Scoped family admission expired before starting ' + file + '; partition the workload');
        }
        const start = performance.now();
        // The parent owns the hard timer and the entire process tree. Retain Node's
        // normal test isolation, console output and behavior after an assertion fails.
        const args = ['--test', '--test-concurrency=1'];
        const cases = casesDirectory && join(casesDirectory, (index + 1) + '.ndjson');
        const env = cases ? {
            ...childEnv,
            STATUSLINE_SOURCE_FILE: relative(process.cwd(), resolve(file)).replaceAll('\\', '/'),
            STATUSLINE_SOURCE_FILE_EVENTS: cases,
        } : childEnv;
        if (cases) args.push('--test-reporter=' + reporter.href);
        const result = spawnSync(process.execPath, [...args, '--', file], { stdio: 'inherit', env });
        let evidenceError: string | undefined;
        if (cases && result.status === 0 && !result.error && !result.signal) {
            try { scopedCaseCounts(cases); }
            catch (error) { evidenceError = error instanceof Error ? error.message : String(error); }
        }
        const elapsed = performance.now() - start;
        const passed = !evidenceError && !result.error && !result.signal && result.status === 0 && elapsed <= budget;
        if (!passed) {
            console.error(JSON.stringify({ scoped_test_file: file, exit_code: result.status, signal: result.signal,
                error: evidenceError ?? result.error?.message ?? null, elapsed_ms: elapsed, budget_ms: budget }));
            exitCode ||= result.status || 1;
        }
        phaseEvent(file, passed ? 'end' : 'fail');
    }
    process.exitCode = exitCode;
}
