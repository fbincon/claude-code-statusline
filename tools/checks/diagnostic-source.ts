import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { retainLog } from '../acceptance/diagnostics.js';
import { superviseInstalled } from '../acceptance/installed-supervisor.js';
import { sourcePhases } from '../acceptance/physical-budgets.js';
import { prepareWindowsPowerShell } from '../acceptance/windows-shell.js';
import { SCOPED_COMMAND_MS } from './impact-budget.js';
import { runScopedTestFiles } from './impact-runner.js';

export const SOURCE_DIAGNOSTICS = [
    'runtime', 'process', 'filesystem', 'windows-source', 'macos-process', 'agent-rows',
    'pty', 'platform', 'windows-supervisor',
] as const;
export type SourceDiagnostic = typeof SOURCE_DIAGNOSTICS[number];

const PROCESS_TESTS = [
    'packages/platform/dist/test/processes.test.js',
    'packages/platform/dist/test/source-process.test.js',
    'packages/platform/dist/test/observation-process.test.js',
    'packages/cli/dist/test/source-process-timeouts.test.js',
];
const WINDOWS_PROCESS_TESTS = [
    'packages/platform/dist/test/windows-source-target.test.js',
    'packages/platform/dist/test/windows-pipe-identity.test.js',
];
const FILESYSTEM_TESTS = [
    'packages/platform/dist/test/file-access.test.js',
    'packages/platform/dist/test/private-state.test.js',
    'packages/platform/dist/test/readonly-lock.test.js',
    'packages/platform/dist/test/remove-tree.test.js',
    'packages/cli/dist/test/recovery-file-identity.test.js',
    'packages/cli/dist/test/ordinary-backups.test.js',
    'packages/cli/dist/test/package-storage.test.js',
];
const WINDOWS_SOURCE_TESTS = [
    'packages/platform/dist/test/windows-source-target.test.js',
    'packages/cli/dist/test/source-process-timeouts.test.js',
    'packages/cli/dist/test/windows-main.test.js',
    'packages/platform/dist/test/windows-render-collector.test.js',
    'packages/platform/dist/test/windows-render-pipe.test.js',
];

function runNode(args: string[], output: string, name: string, env: NodeJS.ProcessEnv): string {
    const result = spawnSync(process.execPath, args, {
        env, encoding: 'utf8', windowsHide: true, timeout: SCOPED_COMMAND_MS, killSignal: 'SIGKILL',
        maxBuffer: 8 * 1024 * 1024,
    });
    const status = { exit_code: result.status, signal: result.signal, error: result.error?.message ?? null };
    const log = retainLog(output, name + '.log', (result.stdout ?? '') + (result.stderr ?? '') + '\n' + JSON.stringify(status) + '\n');
    if (result.error || result.status !== 0 || result.signal) {
        throw new Error('Source diagnostic failed. See ' + join(output, log), { cause: result.error });
    }
    return result.stdout;
}

function tapCount(tap: string, label: string): number {
    const rows = [...tap.matchAll(new RegExp('^# ' + label + ' (\\d+)\\r?$', 'gmu'))];
    assert.equal(rows.length, 1, 'Missing or duplicated source test summary: ' + label);
    const value = Number(rows[0]?.[1]);
    assert(Number.isSafeInteger(value), 'Invalid source test count');
    return value;
}

function hasPassingCases(tap: string, file: string): boolean {
    if (tapCount(tap, 'pass') === 0) return false;
    // Node reports a passing file when the program registers no tests.
    const fileOnly = tapCount(tap, 'tests') === 1 && [...tap.matchAll(/^ok 1 - ([^\r\n]+)$/gmu)].some(row => {
        // The TAP reporter escapes the backslashes in Windows file names.
        const name = row[1]!.trim().replaceAll('\\\\', '\\').replaceAll('\\', '/');
        return name === file || name.endsWith('/' + file);
    });
    return !fileOnly;
}

function repeatTest(file: string, rounds: number, output: string, name: string, env: NodeJS.ProcessEnv, pattern?: string): void {
    const args = ['--test', '--test-reporter=tap', ...(pattern ? ['--test-name-pattern', pattern] : []), '--', file];
    for (let round = 1; round <= rounds; round++) {
        const roundName = name + '-' + round;
        const tap = runNode(args, output, roundName, env);
        assert(hasPassingCases(tap, file), 'Source diagnostic selected no passing tests. See ' + join(output, roundName + '.log'));
    }
}

function warmWindowsPowerShell(output: string): void {
    const result = prepareWindowsPowerShell();
    const log = retainLog(output, 'shell-setup.json', JSON.stringify(result, null, 2) + '\n');
    assert.equal(result.status, 'pass', 'System PowerShell preparation failed. See ' + join(output, log));
}

async function runSourceGroups(runtime: boolean, output: string, env: NodeJS.ProcessEnv): Promise<void> {
    const name = runtime ? 'runtime' : 'platform';
    const groupReport = join(output, 'source-groups.json');
    let tail = '';
    const capture = new Writable({
        write(chunk: Buffer, _encoding, callback) {
            // Keep the end of TAP output, including the summary and failures.
            tail = (tail + chunk.toString('utf8')).slice(-1024 * 1024);
            callback();
        },
    });
    try {
        await superviseInstalled(['tools/typescript/test.mjs', ...(runtime ? ['--runtime'] : [])],
            sourcePhases(!runtime), { ...env, TS05_SOURCE_GROUP_REPORT: groupReport }, join(output, name),
            { output: { stdout: capture, stderr: capture } });
        const groups: unknown = JSON.parse(readFileSync(groupReport, 'utf8'));
        assert(Array.isArray(groups) && groups.length === 2, 'Incomplete source test group receipt');
        for (const [index, expected] of ['isolated', 'serial'].entries()) {
            const group = groups[index];
            assert(group?.name === expected && Number.isSafeInteger(group.files) &&
                group.files > 0 && group.exit_code === 0, 'Incomplete source test group: ' + expected);
        }
    } finally {
        retainLog(output, name + '.log', tail);
    }
}

function runPty(output: string, env: NodeJS.ProcessEnv): void {
    const windows = process.platform === 'win32';
    assert(windows ? process.arch === 'x64' : ['linux', 'darwin'].includes(process.platform),
        'PTY diagnostics require Windows x64 Node or a supported POSIX platform');
    const file = 'dist/typescript/tools/migration/ts-04/test/' + (windows ? 'windows-pty' : 'editor-pty') + '.test.js';
    const tap = runNode(['--test', '--test-reporter=tap', '--', file], output, 'pty', env);
    const tests = tapCount(tap, 'tests');
    assert(hasPassingCases(tap, file) && tests === tapCount(tap, 'pass') &&
        ['fail', 'cancelled', 'skipped', 'todo'].every(label => tapCount(tap, label) === 0),
        'PTY diagnostic did not run all selected assertions. See ' + join(output, 'pty.log'));
}

export async function runSourceDiagnostic(kind: SourceDiagnostic, output: string, environment = process.env): Promise<void> {
    assert(SOURCE_DIAGNOSTICS.includes(kind), 'Unknown source diagnostic');
    const directory = resolve(output);
    const noPython = pathToFileURL(resolve('tools/testing/no-python.mjs'));
    const env: NodeJS.ProcessEnv = { ...environment, NODE_OPTIONS: '--import=' + noPython.href };
    delete env.NODE_TEST_CONTEXT;
    delete env.TS05_PHASE_EVENTS;
    delete env.TS05_SOURCE_GROUP_REPORT;
    // This supervisor owns its phase deadlines and source-group receipt.
    delete env.STATUSLINE_PRODUCT_GRANT;
    if (kind === 'macos-process') assert.equal(process.platform, 'darwin', 'macOS process diagnostic requires Darwin');
    if (kind === 'windows-source' || kind === 'windows-supervisor') {
        assert.equal(process.platform, 'win32', 'Windows diagnostic requires Windows');
    }
    const windows = process.platform === 'win32';
    if (windows && ['process', 'runtime', 'platform', 'windows-source', 'windows-supervisor'].includes(kind)) {
        warmWindowsPowerShell(directory);
    }
    switch (kind) {
        case 'runtime':
        case 'platform':
            return runSourceGroups(kind === 'runtime', directory, env);
        case 'process':
            return runScopedTestFiles(windows ? [...PROCESS_TESTS, ...WINDOWS_PROCESS_TESTS] : PROCESS_TESTS,
                join(directory, 'process'), env);
        case 'filesystem':
            return runScopedTestFiles(FILESYSTEM_TESTS, join(directory, 'filesystem'), env);
        case 'windows-source':
            await runScopedTestFiles(WINDOWS_SOURCE_TESTS, join(directory, 'process-exit'), env);
            repeatTest('packages/cli/dist/test/package-management.test.js', 20, directory, 'package-cleanup', env,
                'protected cleanup retains');
            await runSourceGroups(true, directory, env);
            repeatTest('packages/cli/dist/test/git.test.js', 10, directory, 'git', env);
            return;
        case 'macos-process':
            runNode(['--test', '--', 'packages/platform/dist/test/processes.test.js'], directory, 'processes', env);
            repeatTest('packages/cli/dist/test/sources-editor.test.js', 20, directory, 'source-editor', env);
            return;
        case 'agent-rows': {
            const agentRows = readdirSync('packages/cli/test', { withFileTypes: true })
                .filter(entry => entry.isFile() && /agent-row.*\.test\.ts$/u.test(entry.name))
                .map(entry => 'packages/cli/dist/test/' + entry.name.slice(0, -3) + '.js').sort();
            assert(agentRows.length, 'No Agent Rows source tests found');
            return runScopedTestFiles([
                ...agentRows,
                'packages/cli/dist/test/package-management.test.js',
                'packages/cli/dist/test/recovery-file-identity.test.js',
            ], join(directory, 'agent-rows'), env);
        }
        case 'pty':
            runPty(directory, env);
            return;
        case 'windows-supervisor':
            runNode(['dist/typescript/tools/benchmarks/windows-supervisor.js', join(directory, 'supervisor.json')],
                directory, 'supervisor', env);
            return;
    }
}
