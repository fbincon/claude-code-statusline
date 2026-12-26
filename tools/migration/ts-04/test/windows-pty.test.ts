import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { nativeFunction } from '@fbincon/statusline-platform/native';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { openPty } from './pty.js';

const options = {
    skip: !(process.platform === 'win32' && process.arch === 'x64') && 'Windows x64 ConPTY required',
    timeout: 20000,
};

test('ConPTY preserves literal argv, UTF-8, native terminal handles and resize', options, async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'statusline 中文 & tty '));
    const argument = '"中文" & $literal \\';
    const code = `
        const assert = require('node:assert/strict');
        const text = require('node:fs').realpathSync(process.cwd());
        assert.equal(text.toLowerCase(), require('node:fs').realpathSync(process.argv[1]).toLowerCase());
        assert.equal(process.argv[2], process.env.STATUSLINE_PTY_ARG);
        assert(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY);
        process.stdin.setRawMode(true);
        process.stdin.setEncoding('utf8');
        process.stdout.write('size-' + process.stdout.columns + 'x' + process.stdout.rows + ' windows 中文\\n');
        process.stdout.on('resize', () => process.stdout.write('resized-' +
            process.stdout.columns + 'x' + process.stdout.rows + '\\n'));
        let input = '';
        process.stdin.on('data', bytes => {
            input += bytes;
            if (!input.includes('!')) return;
            assert.equal(input, '按键!');
            assert.equal(process.stdout.columns, 100);
            assert.equal(process.stdout.rows, 34);
            process.stdout.write('verified-100x34\\n', () => {
                process.stdin.setRawMode(false);
                process.stdin.pause();
                process.exitCode = 7;
            });
        });
    `;
    try {
        const terminal = openPty(cwd, 72, 23, { STATUSLINE_PTY_ARG: argument }, 'en', {
            executable: process.execPath, args: ['-e', code, '--', cwd, argument],
            cwd, windowsConPty: true,
        });
        try {
            await terminal.wait(output => output.includes('size-72x23 windows 中文'));
            const offset = terminal.captured().length;
            assert.throws(() => terminal.resize(-1, 34), /Invalid ConPTY dimensions/u);
            terminal.resize(100, 34);
            await terminal.wait(output => output.includes('resized-100x34'));
            terminal.send('按键!');
            await terminal.wait(output => output.includes('verified-100x34'));
            assert(terminal.captured(offset).toString('utf8').includes('verified-100x34'));
            await terminal.exited();
            assert.equal(terminal.child.exitCode, 7);
        } finally {
            await terminal.close();
        }
        assert.equal(terminal.child.exitCode, 7);
        assert.deepEqual(terminal.windowsEvidence(), { transport: 'windows-conpty', job_active_processes_after: 0,
            job_total_processes: 1, output_pipe_closed: true });
        assert(terminal.captured().toString('utf8').includes('verified-100x34'));
        await terminal.close();
    } finally {
        removeTree(cwd);
        assert(!existsSync(cwd), 'ConPTY fixture directory remained after cleanup');
    }
});

test('ConPTY cleanup terminates the child and its live descendants and closes the output pipe', options, async () => {
    const child = `
        const runner = require('node:child_process').spawn(process.execPath,
            ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
        runner.on('spawn', () => process.stdout.write('grandchild-' + runner.pid + '\\n'));
        setInterval(() => {}, 1000);
    `;
    const terminal = openPty(tmpdir(), 72, 23, {}, 'en', {
        executable: process.execPath, args: ['-e', child], windowsConPty: true,
    });
    try {
        await terminal.wait(output => /grandchild-\d+/u.test(output));
        assert.equal(terminal.child.exitCode, null);
        assert.equal(terminal.windowsEvidence(), null);
    } finally {
        await terminal.close();
    }
    assert.notEqual(terminal.child.exitCode, null);
    const evidence = terminal.windowsEvidence();
    assert.equal(evidence?.job_active_processes_after, 0);
    assert.equal(evidence?.output_pipe_closed, true);
    assert((evidence?.job_total_processes ?? 0) >= 2);
});

test('ConPTY startup failure releases native process, job and pipe handles', options, () => {
    const cwd = mkdtempSync(join(tmpdir(), 'statusline failed tty '));
    const executable = join(cwd, 'missing.exe');
    const processHandle = nativeFunction('kernel32.dll', 'void *GetCurrentProcess()')();
    const countHandles = nativeFunction('kernel32.dll', 'bool GetProcessHandleCount(void *process, _Out_ uint32_t *count)');
    const handles = () => {
        const count = [0];
        assert(countHandles(processHandle, count) && count[0]! > 0, 'Native handle count is unavailable');
        return count[0];
    };
    const fail = () => assert.throws(() => openPty(cwd, 80, 24, {}, 'en', {
        executable, args: [], cwd, windowsConPty: true,
    }), { message: /^CreateProcessW \(ConPTY\): Win32 (2|3)$/u });
    try {
        fail(); // Initialize the native library and package functions before the baseline.
        const before = handles();
        for (let i = 0; i < 3; i++) fail();
        assert.equal(handles(), before);
    } finally {
        removeTree(cwd);
        assert(!existsSync(cwd), 'ConPTY startup failure left its fixture directory');
    }
});
