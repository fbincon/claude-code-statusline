import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { library } from '../src/native.js';
import { processAlive, processToken } from '../src/processes.js';
import { removeTree } from '../src/remove-tree.js';
import { runSourceProcess } from '../src/source-process.js';
import { windowsCommand } from '../src/windows-command.js';
import { createSuspendedSource } from '../src/windows-source-target.js';

const windows = process.platform === 'win32' && process.arch === 'x64';

test('a source target belongs to its job at creation and inherits only the selected standard handles',
    { skip: !windows, timeout: 15000 }, () => {
        const k = library('kernel32.dll'), close = k.func('bool CloseHandle(void *handle)');
        const wait = k.func('uint32_t WaitForSingleObject(void *handle, uint32_t timeout)');
        const peek = k.func('bool PeekNamedPipe(void *pipe, void *buffer, uint32_t size, void *read, void *available, void *left)');
        const error = k.func('uint32_t GetLastError()');
        const job = k.func('void *CreateJobObjectW(void *security, const char16_t *name)')(null, null);
        assert(job);
        const read = [null], write = [null];
        let child: ReturnType<typeof createSuspendedSource> | undefined, jobClosed = false, writerClosed = false;
        try {
            const limits = Buffer.alloc(144);
            limits.writeUInt32LE(0x2000, 16); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            assert(k.func('bool SetInformationJobObject(void *job, int kind, void *data, uint32_t size)')(job, 9, limits, limits.length));
            assert(k.func('bool CreatePipe(_Out_ void **readEnd, _Out_ void **writeEnd, void *security, uint32_t size)')(read, write, null, 4096));
            assert(k.func('bool SetHandleInformation(void *handle, uint32_t mask, uint32_t flags)')(write[0], 1, 1));
            const command = Buffer.from(windowsCommand([process.execPath, '--version']) + '\0', 'utf16le');
            child = createSuspendedSource(job, process.execPath, process.cwd(), command, Buffer.alloc(4));
            const member = [0];
            assert(k.func('bool IsProcessInJob(void *process, void *job, _Out_ int32_t *member)')(child.handle, job, member));
            assert.equal(member[0], 1);
            assert.equal(wait(child.handle, 0), 258, 'target must still be suspended');
            writerClosed = !!close(write[0]);
            assert(writerClosed);
            const open = peek(read[0], null, 0, null, null, null), code = error();
            assert(!open, 'target inherited an unrelated pipe');
            assert.equal(code, 109, 'the last writer must be closed');
            // Simulate loss of the supervisor before it can resume the target.
            jobClosed = !!close(job);
            assert(jobClosed);
            assert.equal(wait(child.handle, 5000), 0, 'target outlived its job');
        } finally {
            if (!jobClosed) close(job);
            if (!writerClosed && write[0]) close(write[0]);
            if (read[0]) close(read[0]);
            if (child) {
                if (wait(child.handle, 0) === 258) {
                    k.func('bool TerminateProcess(void *handle, uint32_t code)')(child.handle, 125);
                    wait(child.handle, 5000);
                }
                close(child.thread);
                close(child.handle);
            }
        }
    });

test('cancelling a running source stops both the command and a descendant holding all three pipes',
    { skip: !windows, timeout: 25000 }, async t => {
        const root = mkdtempSync(join(tmpdir(), 'source cancellation ')), ready = join(root, 'ready');
        t.after(() => { removeTree(root); assert(!existsSync(root)); });
        const controller = new AbortController();
        const script = [
            'const fs = require("node:fs");',
            'const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 40000)"],',
            '    { stdio: "inherit", windowsHide: true });',
            'child.once("spawn", () => {',
            '    fs.writeFileSync("pending", JSON.stringify([process.pid, child.pid]));',
            '    fs.renameSync("pending", "ready");',
            '});',
        ].join('\n');
        const pending = runSourceProcess({ executable: process.execPath, args: ['-e', script], cwd: root,
            input: '{}\n', timeoutMs: 15000, signal: controller.signal });
        const identities: [number, string][] = [];
        let result: Awaited<typeof pending>;
        try {
            const until = performance.now() + 10000;
            while (!existsSync(ready) && performance.now() < until) await delay(20);
            assert(existsSync(ready), 'command failed to start a descendant');
            for (const pid of JSON.parse(readFileSync(ready, 'utf8'))) {
                const token = processToken(pid);
                assert(token);
                identities.push([pid, token]);
            }
            assert.equal(identities.length, 2);
        } finally {
            controller.abort();
            result = await pending;
        }
        assert.equal(result.reason, 'cancelled');
        const until = performance.now() + 5000;
        for (const [pid, token] of identities) {
            while (processAlive(pid, token) !== false && performance.now() < until) await delay(25);
            assert.equal(processAlive(pid, token), false);
        }
    });
