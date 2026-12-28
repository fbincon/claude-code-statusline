import { setImmediate as yieldTurn } from 'node:timers/promises';
import { nativeApi, nativeFunction } from './native.js';
import { samePipeProcess, withLogonSecurity } from './windows-pipe-identity.js';

// One connection carries one complete input and its output. Never pass a
// server name, a path or a command from a message to a Windows launch API.
export const PIPE_LIMIT = 128 * 1024;
const OVERLAPPED = 0x40000000, FIRST_INSTANCE = 0x80000, SECURITY_SQOS_PRESENT = 0x100000;
const ERROR_FILE_NOT_FOUND = 2, ERROR_PIPE_BUSY = 231, WAIT_TIMEOUT = 258, ERROR_PIPE_CONNECTED = 535, ERROR_IO_PENDING = 997;
class RenderTimeout extends Error {}
const INVALID_HANDLE = 0xffffffffffffffffn;
const kernel = (signature: string) => nativeFunction('kernel32.dll', signature);
const close = (handle: unknown) => kernel('bool CloseHandle(void *handle)')(handle);
const valid = (handle: unknown) => !!handle && nativeApi().address(handle) !== INVALID_HANDLE;
const supported = (key: string) => process.platform === 'win32' && process.arch === 'x64' && /^[a-f0-9]{64}$/u.test(key);
const name = (key: string) => '\\\\.\\pipe\\fbincon-statusline-render-v1-' + key;

function peer(pipe: unknown, side: 'Client' | 'Server'): boolean {
    const id = [0];
    return !!kernel('bool GetNamedPipe' + side + 'ProcessId(void *pipe, _Out_ uint32_t *id)')(pipe, id) &&
        samePipeProcess(id[0]!);
}

/** Only one operation is outstanding on this handle. Keep both pinned buffers
 * until Windows confirms completion, including cancellation after a deadline.
 * https://learn.microsoft.com/windows/win32/api/ioapiset/nf-ioapiset-cancelioex */
function transfer(pipe: unknown, kind: 'connect' | 'read' | 'write', wait: number, data?: Buffer): Buffer {
    const api = nativeApi();
    const connect = kernel('bool ConnectNamedPipe(void *pipe, void *overlapped)');
    const read = kernel('bool ReadFile(void *pipe, void *buffer, uint32_t size, void *count, void *overlapped)');
    const write = kernel('bool WriteFile(void *pipe, const void *buffer, uint32_t size, void *count, void *overlapped)');
    const last = kernel('uint32_t GetLastError()');
    const finish = kernel('bool GetOverlappedResultEx(void *pipe, void *overlapped, _Out_ uint32_t *count, uint32_t timeout, bool alertable)');
    const cancel = kernel('bool CancelIoEx(void *pipe, void *overlapped)');
    const drain = kernel('bool GetOverlappedResult(void *pipe, void *overlapped, _Out_ uint32_t *count, bool wait)');
    const operation = api.alloc('uint8_t', 32); // OVERLAPPED, Windows x64.
    let bytes;
    try {
        Buffer.from(api.view(operation, 32)).fill(0);
        const count = [0], size = data?.length ?? PIPE_LIMIT;
        if (!size || size > PIPE_LIMIT) throw new Error('Invalid render message length');
        if (kind !== 'connect') bytes = api.alloc('uint8_t', size);
        if (data) data.copy(Buffer.from(api.view(bytes, size)));
        const started = kind === 'connect' ? connect(pipe, operation) :
            (kind === 'read' ? read : write)(pipe, bytes, size, null, operation);
        if (!started) {
            const code = last();
            if (kind === 'connect' && code === ERROR_PIPE_CONNECTED) return Buffer.alloc(0);
            if (code !== ERROR_IO_PENDING) throw new Error('Local render pipe unavailable');
        }
        if (!finish(pipe, operation, count, Math.max(0, Math.ceil(wait)), false)) {
            const code = last();
            cancel(pipe, operation);
            drain(pipe, operation, count, true);
            if (code === WAIT_TIMEOUT) throw new RenderTimeout();
            throw new Error('Local render transfer failed');
        }
        if (kind === 'write' && count[0] !== size) throw new Error('Incomplete render message');
        if (kind !== 'read') return Buffer.alloc(0);
        if (!count[0] || count[0] > size) throw new Error('Invalid render response length');
        return Buffer.from(new Uint8Array(api.view(bytes, count[0])));
    } finally {
        if (bytes) api.free(bytes);
        api.free(operation);
    }
}

export type RenderReply = { state: 'missing' | 'unavailable' | 'busy' } | { state: 'ok'; output: Buffer };
export function requestRender(key: string, input: Buffer, timeout: number): RenderReply {
    const unavailable = { state: 'unavailable' } as const;
    if (!supported(key) || !input.length || input.length > PIPE_LIMIT || !(timeout > 0 && timeout <= 1000)) return unavailable;
    try {
        const open = kernel('void *CreateFileW(const char16_t *name, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)');
        const last = kernel('uint32_t GetLastError()');
        // SECURITY_ANONYMOUS prevents the listener from impersonating this process.
        const pipe = open(name(key), 0xc0000000, 0, null, 3, OVERLAPPED | SECURITY_SQOS_PRESENT, null);
        const error = last();
        if (!valid(pipe)) return error === ERROR_FILE_NOT_FOUND ? { state: 'missing' } :
            error === ERROR_PIPE_BUSY ? { state: 'busy' } : unavailable;
        try {
            if (!peer(pipe, 'Server')) return unavailable;
            const mode = Buffer.alloc(4);
            mode.writeUInt32LE(2); // PIPE_READMODE_MESSAGE
            if (!kernel('bool SetNamedPipeHandleState(void *pipe, void *mode, void *maximum, void *timeout)')(pipe, mode, null, null))
                return unavailable;
            const deadline = performance.now() + timeout;
            transfer(pipe, 'write', timeout, input);
            const output = transfer(pipe, 'read', deadline - performance.now());
            // DisconnectNamedPipe discards unread data. Let the server know we have it.
            try { transfer(pipe, 'write', deadline - performance.now(), Buffer.from([1])); }
            catch { /* A complete response is usable even if the listener exited. */ }
            return { state: 'ok', output };
        } finally { close(pipe); }
    } catch (error) { return error instanceof RenderTimeout ? { state: 'busy' } : unavailable; }
}

/** A detached render-only worker owns a single instance. Idle waiting uses a
 * kernel event, so there is no periodic polling, TCP listener or discovery file.
 * https://learn.microsoft.com/windows/win32/ipc/named-pipe-security-and-access-rights */
export async function serveRenders(key: string, idle: number, render: (input: Buffer) => Promise<Buffer | null>,
    delivered?: () => void, afterDisconnect?: () => void): Promise<void> {
    if (!supported(key) || !(idle > 0 && idle <= 10000)) return;
    const create = kernel('void *CreateNamedPipeW(const char16_t *name, uint32_t access, uint32_t mode, uint32_t instances, uint32_t outSize, uint32_t inSize, uint32_t timeout, void *security)');
    const disconnect = kernel('bool DisconnectNamedPipe(void *pipe)');
    // Duplex, message type/read mode, reject remote clients, never inherit handles.
    const pipe = withLogonSecurity(security => create(name(key), OVERLAPPED | FIRST_INSTANCE | 3, 4 | 2 | 8, 1,
        PIPE_LIMIT, PIPE_LIMIT, 0, security));
    if (!valid(pipe)) return;
    try {
        let deadline = performance.now() + idle;
        while (performance.now() < deadline) {
            try { transfer(pipe, 'connect', deadline - performance.now()); }
            catch { break; }
            try {
                if (!peer(pipe, 'Client')) continue;
                const request = transfer(pipe, 'read', 150);
                const output = await render(request);
                if (!output) continue;
                transfer(pipe, 'write', 100, output);
                const ack = transfer(pipe, 'read', 100);
                if (ack.length === 1 && ack[0] === 1) {
                    deadline = performance.now() + idle;
                    delivered?.();
                }
            } catch { /* A cancelled caller cannot keep the worker alive or affect the next frame. */ }
            finally { disconnect(pipe); afterDisconnect?.(); await yieldTurn(); }
        }
    } finally { close(pipe); }
}
