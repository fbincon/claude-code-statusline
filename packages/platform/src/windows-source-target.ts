import { library, nativeApi, winError } from './native.js';

const JOB_LIST = 0x0002000d, HANDLE_LIST = 0x00020002;
const NO_WINDOW = 0x08000000, EXTENDED_STARTUP = 0x00080000, UNICODE_ENVIRONMENT = 0x400, SUSPENDED = 4;

/** The supervisor may be stopped even while CreateProcessW is returning.
 * Assign the target during creation so closing the job always removes it.
 * https://devblogs.microsoft.com/oldnewthing/20230209-00/?p=107812 */
export function createSuspendedSource(job: unknown, executable: string, cwd: string, command: Buffer, environment: Buffer) {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows x64 supervisor required');
    const k = library('kernel32.dll'), api = nativeApi();
    const initialize = k.func('bool InitializeProcThreadAttributeList(void *list, uint32_t count, uint32_t flags, _Inout_ size_t *size)');
    const update = k.func('bool UpdateProcThreadAttribute(void *list, uint32_t flags, uintptr_t key, void *value, size_t size, void *previous, void *returned)');
    const release = k.func('void DeleteProcThreadAttributeList(void *list)');
    const close = k.func('bool CloseHandle(void *handle)');
    const duplicate = k.func('bool DuplicateHandle(void *from, void *source, void *to, _Out_ void **copy, uint32_t access, bool inherit, uint32_t options)');
    const current = k.func('void *GetCurrentProcess()')();
    const standard = k.func('void *GetStdHandle(int kind)');
    const size = [0];
    initialize(null, 2, 0, size);
    if (!size[0]) throw winError('InitializeProcThreadAttributeList size');
    const attributes = Buffer.alloc(size[0]), jobs = Buffer.alloc(8), handles = Buffer.alloc(24);
    const copies: unknown[] = [];
    if (!initialize(attributes, 2, 0, size)) throw winError('InitializeProcThreadAttributeList');
    try {
        // STARTUPINFOEXW, three standard handles and PROCESS_INFORMATION on x64.
        const startup = Buffer.alloc(112), info = Buffer.alloc(24);
        startup.writeUInt32LE(startup.length);
        startup.writeUInt32LE(0x100, 60); // STARTF_USESTDHANDLES
        for (let i = 0; i < 3; i++) {
            const output = [null];
            if (!duplicate(current, standard(-10 - i), current, output, 0, true, 2)) throw winError('DuplicateHandle');
            copies.push(output[0]);
            api.encode(handles.subarray(i * 8), 'void *', output[0]);
        }
        handles.copy(startup, 80);
        api.encode(jobs, 'void *', job);
        if (!update(attributes, 0, JOB_LIST, jobs, jobs.length, null, null) ||
            !update(attributes, 0, HANDLE_LIST, handles, handles.length, null, null))
            throw winError('UpdateProcThreadAttribute');
        startup.writeBigUInt64LE(api.address(attributes), 104);
        const flags = NO_WINDOW | EXTENDED_STARTUP | UNICODE_ENVIRONMENT | SUSPENDED;
        const create = k.func('bool CreateProcessW(const char16_t *app, void *command, void *ps, void *ts, bool inherit, uint32_t flags, void *env, const char16_t *cwd, void *startup, void *info)');
        if (!create(executable, command, null, null, true, flags, environment, cwd, startup, info)) throw winError('CreateProcessW');
        return { handle: api.decode(info, 'void *'), thread: api.decode(info.subarray(8), 'void *') };
    } finally {
        release(attributes);
        // The attribute list retains pointers to both arrays until deletion.
        jobs.fill(0);
        handles.fill(0);
        for (const handle of copies) close(handle);
    }
}
