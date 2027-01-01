import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { library, nativeApi, winError } from '@fbincon/statusline-platform/native';
import { windowsCommand } from '@fbincon/statusline-platform/windows-command';

interface Command {
    executable: string;
    args: string[];
    cwd?: string;
}

const PIPE_END = new Set([109, 232, 233]); // broken pipe, closing pipe, disconnected pipe
const CAPTURE_LIMIT = 64 * 1024 * 1024;
const INPUT_LIMIT = 64 * 1024;
const CLEANUP_MS = 5000;
const JOB_LIST_ATTRIBUTE = 0x0002000d;
const PSEUDOCONSOLE_ATTRIBUTE = 0x00020016;
const CREATE_SUSPENDED = 0x00000004;
const CREATE_UNICODE_ENVIRONMENT = 0x00000400;
const EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
const STARTF_USESTDHANDLES = 0x00000100;
const JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION = 1;
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9;
const KILL_ON_JOB_CLOSE = 0x00002000;

function createTerminalJob() {
    const kernel = library('kernel32.dll');
    const job = kernel.func('void *CreateJobObjectW(void *security, const char16_t *name)')(null, null);
    if (!job) throw winError('CreateJobObjectW');
    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION (Windows x64).
    const limits = Buffer.alloc(144);
    limits.writeUInt32LE(KILL_ON_JOB_CLOSE, 16);
    if (!kernel.func('bool SetInformationJobObject(void *job, int kind, void *data, uint32_t size)')(
        job, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION, limits, limits.length)) {
        const error = winError('SetInformationJobObject');
        kernel.func('bool CloseHandle(void *handle)')(job);
        throw error;
    }
    return job;
}

/** A real console can start input-method helpers that outlive the console itself.
 * Call once in the dedicated test process before it opens any consoles. */
export function attachConsoleTestJob(): void {
    const kernel = library('kernel32.dll');
    const current = kernel.func('void *GetCurrentProcess()')();
    const job = createTerminalJob();
    if (!kernel.func('bool AssignProcessToJobObject(void *job, void *process)')(job, current)) {
        const error = winError('AssignProcessToJobObject');
        kernel.func('bool CloseHandle(void *handle)')(job);
        throw error;
    }
    // Windows closes this non-inheritable handle at process exit. Closing it
    // here would terminate the test process along with its descendants.
}

function dimensions(x: number, y: number) {
    if (![x, y].every(value => Number.isInteger(value) && value > 0 && value <= 32767))
        throw new RangeError('Invalid ConPTY dimensions');
    return { x, y };
}

function environmentBlock(env: NodeJS.ProcessEnv) {
    const variables = new Map<string, string>();
    for (const name of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']) {
        const value = process.env[name];
        if (value !== undefined) variables.set(name.toUpperCase(), name + '=' + value);
    }
    for (const [name, value] of Object.entries(env)) {
        if (value === undefined) continue;
        if (!name || /[=\0]/u.test(name) || value.includes('\0')) throw new Error('Invalid ConPTY environment');
        variables.set(name.toUpperCase(), name + '=' + value);
    }
    return Buffer.from([...variables.keys()].sort().map(key => variables.get(key)).join('\0') + '\0\0', 'utf16le');
}

function checkStatus(status: number, operation: string) {
    if (status !== 0) throw new Error(`${operation} failed (HRESULT 0x${(status >>> 0).toString(16)})`);
}

/**
 * ConPTY uses synchronous Win32 pipes. Keep writes and pseudoconsole close off
 * the JS thread and service output while they run. A closed output pipe and the
 * platform's own job accounting are both required for a cleanup receipt.
 */
export function openWindowsPty(command: Command, columns: number, rows: number, env: NodeJS.ProcessEnv) {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows x64 ConPTY required');
    if (!isAbsolute(command.executable) || !/\.exe$/iu.test(command.executable) ||
        (command.cwd !== undefined && (!isAbsolute(command.cwd) || command.cwd.includes('\0'))))
        throw new Error('ConPTY requires an absolute executable and working directory');
    const initialSize = dimensions(columns, rows);
    const line = Buffer.from(windowsCommand([command.executable, ...command.args]) + '\0', 'utf16le');
    const block = environmentBlock(env);
    const kernel = library('kernel32.dll'), api = nativeApi();
    const coord = api.struct({ x: 'int16_t', y: 'int16_t' });
    const closeHandle = kernel.func('bool CloseHandle(void *handle)');
    const closeConsole = kernel.func('void ClosePseudoConsole(void *console)');
    const lastError = kernel.func('uint32_t GetLastError()');
    const waitProcess = kernel.func('uint32_t WaitForSingleObject(void *handle, uint32_t timeout)');
    const terminateJob = kernel.func('bool TerminateJobObject(void *job, uint32_t code)');
    const terminateProcess = kernel.func('bool TerminateProcess(void *process, uint32_t code)');
    const createPipe = kernel.func('bool CreatePipe(_Out_ void **readEnd, _Out_ void **writeEnd, void *security, uint32_t size)');
    const initialize = kernel.func('bool InitializeProcThreadAttributeList(void *list, uint32_t count, uint32_t flags, _Inout_ size_t *size)');
    const update = kernel.func('bool UpdateProcThreadAttribute(void *list, uint32_t flags, uintptr_t key, void *value, size_t size, void *previous, void *returned)');
    const deleteList = kernel.func('void DeleteProcThreadAttributeList(void *list)');
    const createConsole = kernel.func('CreatePseudoConsole', 'int32_t', [coord, 'void *', 'void *', 'uint32_t', api.out('void **')]);
    const resizeConsole = kernel.func('ResizePseudoConsole', 'int32_t', ['void *', coord]);
    const getExitCode = kernel.func('bool GetExitCodeProcess(void *handle, _Out_ uint32_t *code)');
    const peek = kernel.func('bool PeekNamedPipe(void *pipe, void *buffer, uint32_t size, void *read, _Out_ uint32_t *available, void *left)');
    const read = kernel.func('bool ReadFile(void *file, void *buffer, uint32_t count, _Out_ uint32_t *read, void *overlapped)');
    const write = kernel.func('bool WriteFile(void *file, void *buffer, uint32_t count, _Out_ uint32_t *written, void *overlapped)');
    const queryJob = kernel.func('bool QueryInformationJobObject(void *job, int kind, void *data, uint32_t size, void *returned)');
    const inputRead = [null], input = [null], output = [null], outputWrite = [null], console = [null];
    const job = createTerminalJob();
    let childHandle: unknown, childThread: unknown, pid: number;
    try {
        if (!createPipe(inputRead, input, null, INPUT_LIMIT) || !createPipe(output, outputWrite, null, 65536))
            throw winError('CreatePipe');
        checkStatus(createConsole(initialSize, inputRead[0], outputWrite[0], 0, console), 'CreatePseudoConsole');

        const size = [0];
        initialize(null, 2, 0, size);
        if (!size[0]) throw winError('InitializeProcThreadAttributeList size');
        const attributes = Buffer.alloc(size[0]), jobList = Buffer.alloc(api.sizeof('void *'));
        if (!initialize(attributes, 2, 0, size)) throw winError('InitializeProcThreadAttributeList');
        try {
            api.encode(jobList, 'void *', job);
            if (!update(attributes, 0, PSEUDOCONSOLE_ATTRIBUTE, console[0], api.sizeof('void *'), null, null) ||
                !update(attributes, 0, JOB_LIST_ATTRIBUTE, jobList, jobList.length, null, null))
                throw winError('UpdateProcThreadAttribute');

            // STARTUPINFOEXW and PROCESS_INFORMATION (Windows x64).
            const startup = Buffer.alloc(112), info = Buffer.alloc(24);
            startup.writeUInt32LE(startup.length);
            // Explicit null standard handles let the child open its ConPTY
            // streams when this process's I/O is redirected by the scheduler.
            startup.writeUInt32LE(STARTF_USESTDHANDLES, 60);
            startup.writeBigUInt64LE(api.address(attributes), 104);
            const flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED;
            const create = kernel.func('bool CreateProcessW(const char16_t *app, void *line, void *processSecurity, void *threadSecurity, bool inherit, uint32_t flags, void *environment, const char16_t *cwd, void *startup, void *info)');
            // The job-list attribute joins our private job during creation.
            // No handle inheritance or breakaway flags are used.
            if (!create(command.executable, line, null, null, false, flags, block, command.cwd ?? null, startup, info))
                throw winError('CreateProcessW (ConPTY)');
            childHandle = api.decode(info, 'void *');
            childThread = api.decode(info.subarray(8), 'void *');
            pid = info.readUInt32LE(16);
            const membership = [0];
            if (!kernel.func('bool IsProcessInJob(void *process, void *job, _Out_ int32_t *member)')(
                childHandle, job, membership) || membership[0] !== 1)
                throw new Error('ConPTY child job membership could not be verified');
            if (kernel.func('uint32_t ResumeThread(void *thread)')(childThread) !== 1)
                throw new Error('ConPTY child could not be started');
        } finally {
            deleteList(attributes);
            // The native attribute list stores this pointer until deletion.
            jobList.fill(0);
        }
    } catch (error) {
        let cleanupError: Error | undefined;
        if (childHandle) {
            terminateJob(job, 125);
            // Job membership may itself be what failed. Keep the original
            // handle pinned until even an unassigned suspended child is gone.
            if (waitProcess(childHandle, 0) !== 0) {
                terminateProcess(childHandle, 125);
                if (waitProcess(childHandle, CLEANUP_MS) !== 0)
                    cleanupError = new Error('Could not confirm ConPTY process exit after startup failure');
            }
            closeHandle(childHandle);
        }
        for (const handle of [...input, ...output]) if (handle) closeHandle(handle);
        closeHandle(job);
        if (console[0]) closeConsole(console[0]); // no output reader remains to block closing
        if (cleanupError) throw new AggregateError([error, cleanupError], cleanupError.message);
        throw error;
    } finally {
        for (const handle of [childThread, inputRead[0], outputWrite[0]]) if (handle) closeHandle(handle);
    }

    const scratch = Buffer.alloc(65536), chunks: Buffer[] = [], empty = Buffer.alloc(0);
    let capturedBytes = 0, pendingBytes = 0, outputEnded = false, stopped = false;
    let pending = Promise.resolve(), closing: Promise<void> | undefined;
    let exitCode: number | null = null, failure: Error | undefined;
    let cleanup: { transport: 'windows-conpty'; job_active_processes_after: 0; job_total_processes: number; output_pipe_closed: true } | null = null;

    const drain = () => {
        for (let i = 0; i < 16 && !outputEnded; i++) {
            const available = [0];
            if (!peek(output[0], null, 0, null, available, null)) {
                if (!PIPE_END.has(lastError())) throw winError('PeekNamedPipe');
                outputEnded = true;
                break;
            }
            if (!available[0]) break;
            const count = [0], size = Math.min(available[0], scratch.length);
            if (!read(output[0], scratch, size, count, null)) {
                if (!PIPE_END.has(lastError())) throw winError('ReadFile (ConPTY)');
                outputEnded = true;
                break;
            }
            if (!count[0]) break;
            const kept = Math.min(count[0], CAPTURE_LIMIT - capturedBytes);
            if (kept) {
                chunks.push(Buffer.from(scratch.subarray(0, kept)));
                capturedBytes += kept;
            }
            if (kept < count[0]) failure ??= new Error('ConPTY capture exceeded 64 MiB');
        }
    };
    const captured = (offset = 0) => {
        drain();
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > capturedBytes) throw new Error('Invalid PTY offset');
        if (offset === capturedBytes) return empty;
        if (!offset) return Buffer.concat(chunks);
        let start = chunks.length, skipped = capturedBytes;
        while (skipped > offset) skipped -= chunks[--start]!.length;
        return Buffer.concat(chunks.slice(start)).subarray(offset - skipped);
    };
    const child = {
        pid,
        get exitCode() {
            if (exitCode !== null || stopped) return exitCode;
            const state = waitProcess(childHandle, 0);
            if (state === 258) return null; // WAIT_TIMEOUT
            if (state !== 0) throw winError('WaitForSingleObject');
            const code = [0];
            if (!getExitCode(childHandle, code)) throw winError('GetExitCodeProcess');
            return exitCode = code[0]!;
        },
        kill(_signal?: NodeJS.Signals | number) {
            if (stopped) return false;
            if (!terminateJob(job, 1)) throw winError('TerminateJobObject');
            return true;
        },
    };
    const poll = async (predicate: ((output: string) => boolean) | null, limit = 8000) => {
        const stop = performance.now() + limit;
        let decoded = '', seen = 0;
        do {
            drain();
            if (failure) throw failure;
            // An exit wait only has to drain the pipe. Reuse the decoded
            // snapshot between reads when waiting for visible output.
            if (predicate && capturedBytes !== seen) {
                decoded = Buffer.concat(chunks, capturedBytes).toString('utf8');
                seen = capturedBytes;
            }
            if (predicate?.(decoded)) return;
            if (child.exitCode !== null) {
                if (!predicate) return;
                break;
            }
            await delay(20);
        } while (performance.now() < stop);
        const tail = captured(Math.max(0, capturedBytes - 6000));
        throw new Error('ConPTY expectation failed: ' + tail.toString('utf8').slice(-1500));
    };

    const stop = async () => {
        const accounting = Buffer.alloc(48); // JOBOBJECT_BASIC_ACCOUNTING_INFORMATION (x64)
        const activeProcesses = () => {
            if (!queryJob(job, JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION, accounting, accounting.length, null))
                throw winError('QueryInformationJobObject');
            return accounting.readUInt32LE(40);
        };
        const waitUntil = async (done: () => boolean, message: string) => {
            const deadline = performance.now() + CLEANUP_MS;
            while (!done()) {
                drain();
                if (performance.now() >= deadline) throw new Error(message);
                await delay(10);
            }
        };
        let consoleClosing = false, consoleClosed = false, closeError: Error | undefined;
        try {
            if (activeProcesses()) child.kill();
            await waitUntil(() => activeProcesses() === 0 && child.exitCode !== null, 'ConPTY job cleanup could not be confirmed');
            closeConsole.async(console[0], (error: Error | null) => { closeError = error ?? undefined; consoleClosed = true; });
            consoleClosing = true;
            await waitUntil(() => consoleClosed && outputEnded, 'ConPTY output pipe closure could not be confirmed');
            if (closeError) throw closeError;
            await waitUntil(() => pendingBytes === 0, 'ConPTY pending input cleanup could not be confirmed');
            await pending;
            if (failure) throw failure;
            cleanup = { transport: 'windows-conpty', job_active_processes_after: 0,
                job_total_processes: accounting.readUInt32LE(36), output_pipe_closed: true };
        } finally {
            // Release the output reader and the kill-on-close job before a
            // synchronous fallback can wait for conhost or its clients.
            stopped = true;
            outputEnded = true;
            closeHandle(output[0]);
            closeHandle(input[0]);
            closeHandle(childHandle);
            closeHandle(job);
            if (!consoleClosing) closeConsole(console[0]);
        }
    };
    const unavailable = () => { throw new Error('ConPTY does not expose a POSIX slave terminal'); };
    return {
        child, captured,
        wait: (predicate: (output: string) => boolean, limit?: number) => poll(predicate, limit),
        get before(): Buffer { return unavailable(); },
        attributes: unavailable,
        readInput: unavailable,
        windowsEvidence: () => cleanup,
        send(value: string | Buffer) {
            if (closing || child.exitCode !== null) throw new Error('ConPTY process has exited');
            if (failure) throw failure;
            const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
            if (pendingBytes + bytes.length > INPUT_LIMIT) throw new Error('ConPTY input queue exceeded 64 KiB');
            if (bytes.length === 0) return;
            pendingBytes += bytes.length;
            pending = pending.then(() => new Promise<void>(resolve => {
                if (closing || failure) { pendingBytes -= bytes.length; resolve(); return; }
                const written = [0];
                const finish = (error: unknown, ok: boolean) => {
                    if (!closing && (error || !ok || written[0] !== bytes.length))
                        failure ??= error instanceof Error ? error : new Error('ConPTY input write was incomplete');
                    pendingBytes -= bytes.length;
                    resolve();
                };
                try { write.async(input[0], bytes, bytes.length, written, null, finish); }
                catch (error) { finish(error, false); }
            }));
        },
        resize(width: number, height: number) {
            if (closing || child.exitCode !== null) throw new Error('ConPTY process has exited');
            checkStatus(resizeConsole(console[0], dimensions(width, height)), 'ResizePseudoConsole');
        },
        exited: () => poll(null),
        close: () => closing ??= stop(),
    };
}
