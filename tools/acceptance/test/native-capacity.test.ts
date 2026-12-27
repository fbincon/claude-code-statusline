import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { sha256 } from '../../build/files.js';
import { repoRoot } from '../../migration/ts-03/common.js';
import { nativeCapacity, nativeCapacitySourceInventory, NATIVE_CAPACITY_TEST_FILES, NATIVE_CAPACITY_TIMEOUT_MS, NATIVE_CAPACITY_TOTAL_CASES } from '../native-capacity.js';
import { officialTestInventory, verifyOfficialTestBatches } from '../official-tests.js';
import { checkTaskHostCallbacks, waitForWindowsTaskRead } from '../editor-usability/tasks.js';
import type { EditorRequest } from '../editor-usability/transport.js';

test('a late Native reply cannot conceal a host input or button timeout', () => {
    for (const hook of ['ui.input', 'ui.press']) {
        const log = '[ERROR] statusline-native: ' + hook + ' hook skipped: threw ui.press: statusline-native did not answer within 10000ms\r\n';
        assert.throws(() => checkTaskHostCallbacks(log + 'Completed'), /missed the host deadline \(10000 ms\)/u);
    }
    checkTaskHostCallbacks('[ERROR] ui.press other: other did not answer within 10000ms');
    checkTaskHostCallbacks('statusline-native did not answer within 10000ms');
});

test('the ConPTY manual-read barrier requires new successful preferences and task results', async () => {
    const rows: EditorRequest[] = ['read_ui_preferences', 'task_details'].map(operation =>
        ({ operation, phase: 'complete', status: 0 }));
    const observed: string[] = [];
    await waitForWindowsTaskRead({
        requests: () => rows,
        async until(ready, label, timeout) {
            const operation = observed.length === 0 ? 'read_ui_preferences' : 'task_details';
            observed.push(label);
            assert.equal(timeout, 30_000);
            assert.equal(ready('old data'), false);
            rows.push({ operation, phase: 'request' }, { operation, phase: 'complete', status: 1 });
            assert.equal(ready('old data'), false);
            rows.push({ operation, phase: 'complete', status: 0 });
            assert.equal(ready(''), true);
        },
    }, 'refresh', rows.length);
    assert.deepEqual(observed, ['refresh preferences', 'refresh backend']);
});

function fixture(t: test.TestContext) {
    const root = fs.mkdtempSync(join(tmpdir(), 'capacity-batches-')), destination = join(root, 'capacity source 中文'), logs = join(root, 'retained-logs');
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    return { root, destination, logs };
}

test('Windows ConPTY checks architecture and the exact installed Native English task journey before installing', { skip: process.platform !== 'win32' }, t => {
    const { root, logs } = fixture(t), collector = fileURLToPath(new URL('../native-capacity-pty.js', import.meta.url));
    const args = [collector, '--artifact', join(root, 'absent.tgz'), '--commit', '0'.repeat(40), '--output', logs,
        '--editor-usability', 'tasks', '--only-case'];
    for (const [name, error] of [
        ['native-en-tasks', /ENOENT.*absent\.tgz/u],
        ['native-zh-CN-tasks', /Windows ConPTY requires --editor-usability tasks --only-case native-en-tasks/u],
        ['external-en-tasks', /Windows ConPTY requires --editor-usability tasks --only-case native-en-tasks/u],
    ] as const) {
        // The missing candidate stops the supported path before any install or host process.
        const result = spawnSync(process.execPath, [...args, name], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
        assert.ifError(result.error);
        assert.equal(result.status, 1);
        assert.match(result.stderr, process.arch === 'x64' ? error : /Windows x64 ConPTY required/u);
        assert(!fs.existsSync(logs));
    }
});

test('capacity source transformation binds exact hooks, entrypoint ranges and retained supporting files', () => {
    const hash = sha256('original source\r\n'), original = {
        '.claude-plugin/types/host-version.ts': hash, 'lib/types/declaration.ts': hash, 'node_modules/module/index.ts': hash,
        'hooks/hooks.json': hash, 'lib/production.ts': hash, 'tests/ordinary.test.ts': hash, 'tests/nested/ui.test.tsx': hash,
        'tests/helper.ts': hash, 'tests/capacity-register.ts': hash,
    }, unchanged = structuredClone(original), transformed = nativeCapacitySourceInventory(original);
    assert.deepEqual(original, unchanged);
    assert.deepEqual(Object.keys(transformed), [
        'hooks/hooks.json', 'lib/production.ts', 'tests/capacity-0.test.ts', 'tests/capacity-100.test.ts',
        'tests/capacity-150.test.ts', 'tests/capacity-200.test.ts', 'tests/capacity-250.test.ts', 'tests/capacity-300.test.ts',
        'tests/capacity-50.test.ts', 'tests/capacity-register.ts', 'tests/helper.ts',
    ]);
    assert.equal(transformed['lib/production.ts'], hash); assert.equal(transformed['tests/helper.ts'], hash);
    assert.equal(transformed['hooks/hooks.json'], sha256('{"modules":["../tests/capacity-register.ts"]}\n'));
    assert.equal(transformed['tests/capacity-0.test.ts'], sha256("import {registerCapacityCases} from './integration/capacity-cases.ts';\nregisterCapacityCases(0,50);\n"));
    assert.equal(transformed['tests/capacity-300.test.ts'], sha256("import {registerCapacityCases} from './integration/capacity-cases.ts';\nregisterCapacityCases(300,313);\n"));
    assert.equal(NATIVE_CAPACITY_TEST_FILES, 7); assert.equal(NATIVE_CAPACITY_TOTAL_CASES, 313);
});

test('capacity executes all unchanged generated files serially with exact source receipts and retained logs', t => {
    const f = fixture(t), source = join(repoRoot, 'mods/statusline-native'), original = officialTestInventory(source).source_files;
    const expected = nativeCapacitySourceInventory(original), seen: number[] = [], deadlines: number[] = [];
    let validations = 0;
    const result = nativeCapacity({ executable: 'fixture-host', args: ['literal host argument'] }, f.destination, f.logs, (_executable, args, options) => {
        deadlines.push(options.timeout); assert.equal(options.timeout, 300_000);
        assert.equal(args[0], 'literal host argument');
        assert.equal(options.env.CLAUDE_CONFIG_DIR, f.destination + '-config');
        if (args[2] === 'validate') {
            validations++; assert.deepEqual(officialTestInventory(args.at(-1)!).source_files, expected);
            return { status: 0, stdout: 'Validation passed\n' };
        }
        assert.equal(args[2], 'test');
        const copy = args.at(-1)!, inventory = officialTestInventory(copy);
        assert.equal(inventory.test_files.length, 1);
        assert(!fs.existsSync(join(copy, 'config')), 'Host configuration must stay outside source inputs');
        const file = inventory.test_files[0]!, text = fs.readFileSync(join(copy, file), 'utf8');
        const range = text.match(/^import \{registerCapacityCases\} from '\.\/integration\/capacity-cases\.ts';\nregisterCapacityCases\((\d+),(\d+)\);\n$/u);
        assert(range, 'Only the unchanged generated capacity entrypoint may run');
        const start = Number(range[1]), end = Number(range[2]);
        for (let index = start; index < end; index++) seen.push(index);
        const count = end - start;
        return { status: 0, stdout: file + ':\n' + Array.from({ length: count }, (_, index) => '(pass) capacity ' + (start + index) + ' [1ms]\n').join('') + `\n ${count} pass\n 0 fail\nRan ${count} tests across 1 file. [0.1s]\n` };
    });
    assert.equal(validations, 1); assert.equal(deadlines.length, 8);
    assert.deepEqual(seen.sort((a, b) => a - b), Array.from({ length: 313 }, (_, index) => index));
    assert.deepEqual(result.execution.totals, { files: 7, tests: 313, pass: 313, fail: 0, skip: 0 });
    verifyOfficialTestBatches(result.execution, expected, NATIVE_CAPACITY_TIMEOUT_MS);
    assert.deepEqual(officialTestInventory(source).source_files, original);
    assert.deepEqual(officialTestInventory(f.destination).source_files, expected);
    assert(!fs.existsSync(f.destination + '-batches'));
    assert.equal(result.validation.log, 'native-capacity-validate.log');
    for (const batch of result.execution.batches) {
        assert(batch.log.startsWith('native-capacity-batch-'));
        assert.equal(sha256(fs.readFileSync(join(f.logs, batch.log))), batch.log_sha256);
    }
    const omitted = { ...expected }; delete omitted['tests/capacity-300.test.ts'];
    assert.throws(() => verifyOfficialTestBatches(result.execution, omitted, NATIVE_CAPACITY_TIMEOUT_MS));
});

test('capacity validation and batch failures preserve diagnostics without relaxing command budgets', t => {
    for (const validate of [true, false]) {
        const f = fixture(t);
        assert.throws(() => nativeCapacity({ executable: 'fixture-host', args: [] }, f.destination, f.logs, (_executable, args, options) => {
            assert.equal(options.timeout, NATIVE_CAPACITY_TIMEOUT_MS);
            if (!validate && args[1] === 'validate') return { status: 0, stdout: 'Validation passed\n' };
            return { status: null, stderr: 'retained partial capacity diagnostic\n', error: new Error('ETIMEDOUT') };
        }), validate ? /capacity validation failed/u : /batch failed/u);
        const log = fs.readFileSync(join(f.logs, validate ? 'native-capacity-validate.log' : 'native-capacity-batch-0001.log'), 'utf8');
        assert.match(log, /retained partial capacity diagnostic/u); assert.match(log, /ETIMEDOUT/u);
        assert(!fs.existsSync(f.destination + '-batches'));
    }
});

test('capacity uses the pinned Native validator and rejects an unrelated warning before running any cases', t => {
    for (const version of ['2.1.326', '2.1.332', '2.1.310']) {
        const f = fixture(t), strict = version === '2.1.310';
        const calls: string[][] = [];
        assert.throws(() => nativeCapacity({ executable: 'fixture-host', args: [], version }, f.destination, f.logs, (_, args) => {
            calls.push([...args]);
            if (strict) return { status: 1, stderr: 'strict rejection' };
            return { status: 0, stdout: JSON.stringify({
                target: join(f.destination, '.claude-plugin/plugin.json'), success: true, strict: false,
                manifest: { errors: [], warnings: [] },
                contents: [{ type: 'hooks', file: join(f.destination, 'tests/capacity-register.ts'), errors: [],
                    warnings: [{ message: 'error TS5097: An import path can only end with a \'.ts\' extension when \'allowImportingTsExtensions\' is enabled.' },
                        { message: 'error TS2345: incompatible icon picker' }] }],
            }) };
        }), strict ? /capacity validation failed/u : /TS2345: incompatible icon picker/u);
        assert.deepEqual(calls, [['plugin', 'validate', strict ? '--strict' : '--json', f.destination]]);
        assert(fs.existsSync(join(f.logs, 'native-capacity-validate.log')));
    }
    const f = fixture(t);
    assert.throws(() => nativeCapacity({ executable: 'fixture-host', args: [], version: '2.1.332' }, f.destination, f.logs,
        () => ({ status: 0, stdout: '{}', stderr: 'unexpected diagnostic' })), /Unexpected capacity validator stderr/u);
});

test('capacity refuses reused destinations and validation logs before copying source or invoking a host', t => {
    for (const destinationExists of [true, false]) {
        const f = fixture(t), directory = destinationExists ? f.destination : f.logs;
        fs.mkdirSync(directory);
        const preserved = join(directory, destinationExists ? 'owned-marker.txt' : 'native-capacity-validate.log');
        fs.writeFileSync(preserved, 'preserve earlier evidence\n');
        let invoked = false;
        assert.throws(() => nativeCapacity({ executable: 'fixture-host', args: [] }, f.destination, f.logs, () => {
            invoked = true; throw new Error('A reused location must fail before invoking the host');
        }), destinationExists ? /fresh destination/u : /new native capacity log directory/u);
        assert.equal(invoked, false);
        assert.equal(fs.readFileSync(preserved, 'utf8'), 'preserve earlier evidence\n');
        if (!destinationExists) assert(!fs.existsSync(f.destination));
    }
});
