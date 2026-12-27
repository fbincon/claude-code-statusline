import { isAbsolute, join } from 'node:path';
import { nativeApi, nativeFunction } from './native.js';

const TOKEN_QUERY = 0x0008;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SYNCHRONIZE = 0x00100000;
const WAIT_TIMEOUT = 0x102;
const PROCESS_NAME_NATIVE = 1;
const TOKEN_USER = 1;
const TOKEN_ELEVATION_TYPE = 18;
const TOKEN_ELEVATION = 20;
const TOKEN_INTEGRITY_LEVEL = 25;
const TOKEN_LOGON_SID = 28;
const SE_GROUP_LOGON_ID = 0xc0000000;
const SID_HEADER_BYTES = 8;
const SID_MAX_SUB_AUTHORITIES = 15;
const MAX_TOKEN_BYTES = 4096;
const MAX_NAME_CHARS = 32768;
const WIN_CREATOR_OWNER_RIGHTS_SID = 71;
const WRITE_DAC_AND_OWNER = 0x000c0000;
const FILE_GENERIC_READ_AND_WRITE = 0x0012019f;
const FILE_ALL_ACCESS = 0x001f01ff;
const INHERIT_FILES_AND_DIRECTORIES = 3;
const ACL_REVISION = 2;
const ACL_HEADER_BYTES = 8;
const ACE_HEADER_AND_MASK_BYTES = 8;
const SECURITY_DESCRIPTOR_REVISION = 1;
const SE_DACL_PROTECTED = 0x1000;

function unavailable(): never { throw new Error('Windows named pipe identity unavailable'); }

function bind() {
    const api = nativeApi();
    const kernel = (signature: string) => nativeFunction('kernel32.dll', signature);
    const systemDirectory = Buffer.alloc(MAX_NAME_CHARS * 2);
    const length = kernel('uint32_t __stdcall GetSystemDirectoryW(_Out_ void *buffer, uint32_t size)')(systemDirectory, MAX_NAME_CHARS);
    if (!Number.isInteger(length) || length < 1 || length >= MAX_NAME_CHARS) unavailable();
    const path = systemDirectory.toString('utf16le', 0, length * 2);
    if (!isAbsolute(path)) unavailable();
    const securityLibrary = join(path, 'advapi32.dll');
    const security = (signature: string) => nativeFunction(securityLibrary, signature);
    const sidAttributes = api.struct({ sid: 'void *', attributes: 'uint32_t' });
    const tokenGroups = api.struct({ groupCount: 'uint32_t', first: sidAttributes });
    const descriptor = api.struct({
        revision: 'uint8_t', reserved: 'uint8_t', control: 'uint16_t',
        owner: 'void *', group: 'void *', sacl: 'void *', dacl: 'void *',
    });
    const attributes = api.struct({ length: 'uint32_t', descriptor: 'void *', inherit: 'int32_t' });
    return {
        api, attributes, descriptor,
        logonGroupOffset: api.offsetof(tokenGroups, 'first'),
        groupAttributesOffset: api.offsetof(sidAttributes, 'attributes'),
        pointerBytes: api.sizeof('void *'),
        currentProcess: kernel('void * __stdcall GetCurrentProcess()'),
        openProcess: kernel('void * __stdcall OpenProcess(uint32_t access, int32_t inherit, uint32_t pid)'),
        close: kernel('int32_t __stdcall CloseHandle(void *handle)'),
        wait: kernel('uint32_t __stdcall WaitForSingleObject(void *handle, uint32_t timeout)'),
        image: kernel('int32_t __stdcall QueryFullProcessImageNameW(void *process, uint32_t flags, _Out_ void *name, _Inout_ uint32_t *size)'),
        openToken: security('int32_t __stdcall OpenProcessToken(void *process, uint32_t access, _Out_ void *token)'),
        tokenInfo: security('int32_t __stdcall GetTokenInformation(void *token, int32_t info, _Out_ void *buffer, uint32_t size, _Out_ uint32_t *written)'),
        validSid: security('int32_t __stdcall IsValidSid(void *sid)'),
        wellKnownSid: security('int32_t __stdcall CreateWellKnownSid(int32_t kind, void *domain, _Out_ void *sid, _Inout_ uint32_t *size)'),
        initAcl: security('int32_t __stdcall InitializeAcl(void *acl, uint32_t size, uint32_t revision)'),
        deny: security('int32_t __stdcall AddAccessDeniedAce(void *acl, uint32_t revision, uint32_t mask, void *sid)'),
        allow: security('int32_t __stdcall AddAccessAllowedAceEx(void *acl, uint32_t revision, uint32_t flags, uint32_t mask, void *sid)'),
        initDescriptor: security('int32_t __stdcall InitializeSecurityDescriptor(void *descriptor, uint32_t revision)'),
        setDacl: security('int32_t __stdcall SetSecurityDescriptorDacl(void *descriptor, int32_t present, void *acl, int32_t defaulted)'),
        setControl: security('int32_t __stdcall SetSecurityDescriptorControl(void *descriptor, uint16_t interest, uint16_t control)'),
    };
}

type Bindings = ReturnType<typeof bind>;
let bindings: Bindings | undefined;
function windows(): Bindings { return bindings ??= bind(); }

function withToken<T>(win: Bindings, processHandle: unknown, use: (token: unknown) => T): T {
    const out = Buffer.alloc(win.pointerBytes);
    if (!win.openToken(processHandle, TOKEN_QUERY, out)) unavailable();
    const token = win.api.decode(out, 'void *');
    if (!token) unavailable();
    try { return use(token); }
    finally { if (!win.close(token)) unavailable(); }
}

function tokenInfo(win: Bindings, token: unknown, kind: number): Buffer {
    // Windows rejects an oversized buffer for the fixed-width elevation classes.
    const fixed = kind === TOKEN_ELEVATION || kind === TOKEN_ELEVATION_TYPE;
    const out = Buffer.alloc(fixed ? 4 : MAX_TOKEN_BYTES), size = [0];
    if (!win.tokenInfo(token, kind, out, out.length, size)) unavailable();
    const length = size[0]!;
    if (!Number.isInteger(length) || length < 1 || length > out.length) unavailable();
    return out.subarray(0, length);
}

function sidAt(win: Bindings, info: Buffer, fieldOffset: number): Buffer {
    if (info.length < fieldOffset + win.pointerBytes) unavailable();
    const pointer: unknown = win.api.decode(info, fieldOffset, 'void *');
    if (typeof pointer !== 'bigint') unavailable();
    const offset = pointer - win.api.address(info);
    if (offset < 0n || offset > BigInt(info.length - SID_HEADER_BYTES)) unavailable();
    const start = Number(offset), count = info[start + 1]!;
    const end = start + SID_HEADER_BYTES + count * 4;
    // Check the complete SID lies inside the returned token buffer before native validation.
    if (count > SID_MAX_SUB_AUTHORITIES || end > info.length) unavailable();
    const sid = info.subarray(start, end);
    if (!win.validSid(sid)) unavailable();
    return Buffer.from(sid);
}

function logonSid(win: Bindings, token: unknown): Buffer {
    const groups = tokenInfo(win, token, TOKEN_LOGON_SID);
    const attributes = win.logonGroupOffset + win.groupAttributesOffset;
    if (groups.length < attributes + 4 || groups.readUInt32LE(0) !== 1 ||
        ((groups.readUInt32LE(attributes) & SE_GROUP_LOGON_ID) >>> 0) !== SE_GROUP_LOGON_ID) unavailable();
    return sidAt(win, groups, win.logonGroupOffset);
}

function tokenIdentity(win: Bindings, processHandle: unknown) {
    return withToken(win, processHandle, token => {
        const elevation = tokenInfo(win, token, TOKEN_ELEVATION), type = tokenInfo(win, token, TOKEN_ELEVATION_TYPE);
        if (elevation.length !== 4 || type.length !== 4) unavailable();
        const elevationType = type.readUInt32LE(0);
        if (elevationType < 1 || elevationType > 3) unavailable();
        // TOKEN_USER and TOKEN_MANDATORY_LABEL each begin with SID_AND_ATTRIBUTES.
        return {
            user: sidAt(win, tokenInfo(win, token, TOKEN_USER), 0),
            logon: logonSid(win, token),
            integrity: sidAt(win, tokenInfo(win, token, TOKEN_INTEGRITY_LEVEL), 0),
            elevated: elevation.readUInt32LE(0) !== 0,
            elevationType,
        };
    });
}

function imageName(win: Bindings, processHandle: unknown): string {
    const out = Buffer.alloc(MAX_NAME_CHARS * 2), size = [MAX_NAME_CHARS];
    if (!win.image(processHandle, PROCESS_NAME_NATIVE, out, size)) unavailable();
    const length = size[0]!;
    if (!Number.isInteger(length) || length < 1 || length >= MAX_NAME_CHARS || out.readUInt16LE(length * 2) !== 0)
        unavailable();
    return out.toString('utf16le', 0, length * 2);
}

/** Compare the identity of the live process identified by a local pipe peer query. */
export function samePipeProcess(pid: number): boolean {
    if (process.platform !== 'win32' || !Number.isInteger(pid) || pid < 1 || pid > 0xffffffff) return false;
    try {
        const win = windows(), current = win.currentProcess();
        const peer = win.openProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, 0, pid);
        if (!peer) return false;
        try {
            if (win.wait(peer, 0) !== WAIT_TIMEOUT || imageName(win, peer) !== imageName(win, current)) return false;
            const actual = tokenIdentity(win, peer), expected = tokenIdentity(win, current);
            return actual.elevated === expected.elevated && actual.elevationType === expected.elevationType &&
                actual.user.equals(expected.user) && actual.logon.equals(expected.logon) && actual.integrity.equals(expected.integrity) &&
                win.wait(peer, 0) === WAIT_TIMEOUT;
        } finally { if (!win.close(peer)) unavailable(); }
    } catch { return false; }
}

function securityBuffers(win: Bindings, directory: boolean) {
    const logon = withToken(win, win.currentProcess(), token => logonSid(win, token));
    const owner = Buffer.alloc(SID_HEADER_BYTES + SID_MAX_SUB_AUTHORITIES * 4), size = [owner.length];
    if (!win.wellKnownSid(WIN_CREATOR_OWNER_RIGHTS_SID, null, owner, size)) unavailable();
    const ownerBytes = size[0]!;
    if (!Number.isInteger(ownerBytes) || ownerBytes < SID_HEADER_BYTES || ownerBytes > owner.length) unavailable();
    const acl = Buffer.alloc(ACL_HEADER_BYTES + 2 * ACE_HEADER_AND_MASK_BYTES + ownerBytes + logon.length);
    const descriptor = Buffer.alloc(win.descriptor.size);
    const attributes = Buffer.alloc(win.attributes.size);
    // Owner Rights suppresses the implicit owner access rights. Only the logon SID is granted access.
    if (!win.initAcl(acl, acl.length, ACL_REVISION) ||
        !win.deny(acl, ACL_REVISION, WRITE_DAC_AND_OWNER, owner) ||
        !win.allow(acl, ACL_REVISION, directory ? INHERIT_FILES_AND_DIRECTORIES : 0,
            directory ? FILE_ALL_ACCESS : FILE_GENERIC_READ_AND_WRITE, logon) ||
        !win.initDescriptor(descriptor, SECURITY_DESCRIPTOR_REVISION) ||
        !win.setDacl(descriptor, 1, acl, 0) ||
        !win.setControl(descriptor, SE_DACL_PROTECTED, SE_DACL_PROTECTED)) unavailable();
    win.api.encode(attributes, win.attributes, { length: attributes.length, descriptor: win.api.address(descriptor), inherit: 0 });
    return { attributes, descriptor, acl };
}

/** The attributes and their referenced buffers are owned for the synchronous pipe creation call. */
export function withLogonSecurity<T>(action: (securityAttributes: Buffer) => T, directory = false): T {
    if (process.platform !== 'win32') unavailable();
    let buffers: ReturnType<typeof securityBuffers>;
    try { buffers = securityBuffers(windows(), directory); }
    catch { unavailable(); }
    try {
        const result = action(buffers.attributes);
        if (result && typeof (result as { then?: unknown }).then === 'function')
            throw new TypeError('Windows named pipe creation must be synchronous');
        return result;
    } finally {
        // Keep every referenced buffer alive until CreateNamedPipeW has consumed it.
        buffers.attributes.fill(0);
        buffers.descriptor.fill(0);
        buffers.acl.fill(0);
    }
}
