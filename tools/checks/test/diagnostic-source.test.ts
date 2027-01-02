import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { runSourceDiagnostic } from '../diagnostic-source.js';

function fixture(t: TestContext) {
    const oldCwd = process.cwd();
    const root = mkdtempSync(join(tmpdir(), 'statusline source diagnostic '));
    process.chdir(root);
    t.after(() => {
        process.chdir(oldCwd);
        removeTree(root);
        assert(!existsSync(root));
    });
    const write = (file: string, source: string) => {
        const path = join(root, file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, source);
    };
    const output = (name: string) => {
        const path = join(root, name);
        mkdirSync(path);
        return path;
    };
    write('tools/testing/no-python.mjs', 'process.env.STATUSLINE_SOURCE_DIAGNOSTIC_PRELOAD = "loaded";\n');
    return { write, output };
}

test('source group diagnostics invoke Node with the selected suite and require both nonempty reports', async t => {
    const { write, output } = fixture(t);
    const script = `
        import assert from 'node:assert/strict';
        import { appendFileSync, writeFileSync } from 'node:fs';
        import { basename, dirname } from 'node:path';
        assert.equal(process.env.STATUSLINE_SOURCE_DIAGNOSTIC_PRELOAD, 'loaded');
        assert.equal(process.env.STATUSLINE_PRODUCT_GRANT, undefined);
        const runtime = process.argv.includes('--runtime');
        const groups = [
            { name: 'isolated', files: runtime ? 2 : 3, exit_code: 0 },
            { name: 'serial', files: 1, exit_code: 0 },
        ];
        for (const { name } of groups) {
            for (const event of ['start', 'end']) {
                appendFileSync(process.env.TS05_PHASE_EVENTS, JSON.stringify({ name, event }) + '\\n');
            }
        }
        if (basename(dirname(process.env.TS05_SOURCE_GROUP_REPORT)) === 'incomplete') groups[1].files = 0;
        writeFileSync(process.env.TS05_SOURCE_GROUP_REPORT, JSON.stringify(groups), { flag: 'wx' });
        console.log(runtime ? 'runtime source fixture' : 'platform source fixture');
    `;
    write('tools/typescript/test.mjs', script);

    for (const [kind, files] of [['runtime', 2], ['platform', 3]] as const) {
        const directory = output(kind);
        await runSourceDiagnostic(kind, directory, { ...process.env, STATUSLINE_PRODUCT_GRANT: join(directory, 'outer-workers') });
        const groups = JSON.parse(readFileSync(join(directory, 'source-groups.json'), 'utf8'));
        assert.deepEqual(groups, [
            { name: 'isolated', files, exit_code: 0 },
            { name: 'serial', files: 1, exit_code: 0 },
        ]);
        assert.match(readFileSync(join(directory, kind + '.log'), 'utf8'), new RegExp(kind + ' source fixture', 'u'));
    }

    const incomplete = output('incomplete');
    await assert.rejects(runSourceDiagnostic('runtime', incomplete), /Incomplete source test group: serial/u);
    assert.match(readFileSync(join(incomplete, 'runtime.log'), 'utf8'), /runtime source fixture/u);
});

test('PTY diagnostics select the native suite and reject exit-zero runs without concrete assertions', {
    skip: !(process.platform === 'linux' || process.platform === 'darwin' ||
        (process.platform === 'win32' && process.arch === 'x64')),
}, async t => {
    const { write, output } = fixture(t);
    const stem = process.platform === 'win32' ? 'windows-pty' : 'editor-pty';
    const source = `tools/migration/ts-04/test/${stem}.test.ts`;
    const file = `build-output/terminal/${stem}.test.js`;
    const inventoryPath = 'dist/typescript/test-inventory.json';
    const inventory = { schema: 1, outputs: ['build-output'], tests: [{ source, output: file, groups: ['source'] }] };
    write(inventoryPath, JSON.stringify(inventory));
    write(`dist/typescript/tools/migration/ts-04/test/${stem}.test.js`, 'throw new Error("Stale compiled test was selected");\n');
    write(file, `
        const test = require('node:test');
        const assert = require('node:assert/strict');
        test('selected PTY fixture', () => assert.equal(process.env.STATUSLINE_SOURCE_DIAGNOSTIC_PRELOAD, 'loaded'));
    `);
    const passed = output('passed');
    await runSourceDiagnostic('pty', passed);
    assert.match(readFileSync(join(passed, 'pty.log'), 'utf8'), /# pass 1/u);

    write(file, "require('node:test').skip('PTY was unavailable', () => {});\n");
    const incomplete = output('incomplete');
    await assert.rejects(runSourceDiagnostic('pty', incomplete), /PTY diagnostic did not run all selected assertions/u);
    assert.match(readFileSync(join(incomplete, 'pty.log'), 'utf8'), /# skipped 1/u);

    write(file, '// The file exits successfully without registering any tests.\n');
    const empty = output('empty');
    await assert.rejects(runSourceDiagnostic('pty', empty), /PTY diagnostic did not run all selected assertions/u);
    const fileOnly = readFileSync(join(empty, 'pty.log'), 'utf8');
    assert.match(fileOnly, /^ok 1 - [^\r\n]+-pty\.test\.js\r?$/mu);
    assert.match(fileOnly, /^# pass 1\r?$/mu);

    write(inventoryPath, JSON.stringify({ ...inventory, tests: [], unmapped: [{ source, reason: 'missing-output', output: file }] }));
    const uncompiled = output('uncompiled');
    await assert.rejects(runSourceDiagnostic('pty', uncompiled), error => error instanceof Error &&
        error.message.includes(source) && error.message.includes('missing-output'));
    assert(!existsSync(join(uncompiled, 'pty.log')), 'The diagnostic must fail before launching a substitute');
});

test('platform-specific diagnostics refuse a runner that would skip their native assertions', async () => {
    if (process.platform !== 'win32') {
        await assert.rejects(runSourceDiagnostic('windows-source', '.'), /requires Windows/u);
        await assert.rejects(runSourceDiagnostic('windows-supervisor', '.'), /requires Windows/u);
    }
    if (process.platform !== 'darwin') {
        await assert.rejects(runSourceDiagnostic('macos-process', '.'), /requires Darwin/u);
    }
});
