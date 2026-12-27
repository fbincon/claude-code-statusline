import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { nativeApi, nativeFunction, nativeLoaded } from '../src/native.js';
import { samePipeProcess, withLogonSecurity } from '../src/windows-pipe-identity.js';

const windows = process.platform === 'win32';

test('invalid process IDs and unsupported systems do not initialize pipe identity APIs', () => {
    const loaded = nativeLoaded();
    for (const pid of [0, -1, 1.5, NaN, Infinity, 0x1_0000_0000])
        assert.equal(samePipeProcess(pid), false);
    if (!windows) {
        assert.equal(samePipeProcess(process.pid), false);
        assert.throws(() => withLogonSecurity(() => assert.fail('Unexpected pipe creation')), /identity unavailable/u);
    }
    assert.equal(nativeLoaded(), loaded);
});

function systemDirectory(): string {
    const output = Buffer.alloc(32768 * 2);
    const length = nativeFunction('kernel32.dll', 'uint32_t __stdcall GetSystemDirectoryW(_Out_ void *output, uint32_t size)')(output, output.length / 2);
    assert.ok(length > 0 && length < output.length / 2);
    return output.toString('utf16le', 0, length * 2);
}

test('logon security supplies a protected DACL and a noninheritable handle request', { skip: !windows }, () => {
    const api = nativeApi();
    const library = join(systemDirectory(), 'advapi32.dll');
    const security = (signature: string) => nativeFunction(library, signature);
    const attributesType = api.struct({ length: 'uint32_t', descriptor: 'void *', inherit: 'int32_t' });
    const result = withLogonSecurity(attributes => {
        const { length, descriptor, inherit } = api.decode(attributes, attributesType);
        assert.equal(length, api.sizeof(attributesType));
        assert.equal(inherit, 0);
        assert.ok(security('int32_t __stdcall IsValidSecurityDescriptor(void *descriptor)')(descriptor));
        const control = [0], revision = [0];
        assert.ok(security('int32_t __stdcall GetSecurityDescriptorControl(void *descriptor, _Out_ uint16_t *control, _Out_ uint32_t *revision)')(
            descriptor, control, revision));
        assert.equal(control[0]! & 0x1000, 0x1000);
        const present = [0], defaulted = [0], acl = Buffer.alloc(api.sizeof('void *'));
        assert.ok(security('int32_t __stdcall GetSecurityDescriptorDacl(void *descriptor, _Out_ int32_t *present, _Out_ void *acl, _Out_ int32_t *defaulted)')(
            descriptor, present, acl, defaulted));
        assert.notEqual(present[0], 0);
        assert.equal(defaulted[0], 0);
        const pointer = api.decode(acl, 'void *');
        assert.ok(pointer);
        const sizeInfo = Buffer.alloc(12);
        assert.ok(security('int32_t __stdcall GetAclInformation(void *acl, _Out_ void *info, uint32_t size, int32_t kind)')(
            pointer, sizeInfo, sizeInfo.length, 2)); // AclSizeInformation
        assert.equal(sizeInfo.readUInt32LE(0), 2);
        const ace = (index: number): bigint => {
            const out = Buffer.alloc(api.sizeof('void *'));
            assert.ok(security('int32_t __stdcall GetAce(void *acl, uint32_t index, _Out_ void *ace)')(pointer, index, out));
            return api.decode(out, 'void *');
        };
        const denied = ace(0), allowed = ace(1);
        assert.equal(api.decode.uint8(denied), 1); // ACCESS_DENIED_ACE_TYPE
        assert.equal(api.decode.uint32(denied + 4n), 0x000c0000);
        assert.ok(security('int32_t __stdcall IsWellKnownSid(void *sid, int32_t kind)')(denied + 8n, 71));
        assert.equal(api.decode.uint8(allowed), 0); // ACCESS_ALLOWED_ACE_TYPE
        assert.equal(api.decode.uint32(allowed + 4n), 0x0012019f);
        // The allow ACE contains a SID of the documented S-1-5-5-X-Y form.
        assert.equal(api.decode.uint8(allowed + 8n + 1n), 3);
        assert.equal(api.decode.uint8(allowed + 8n + 7n), 5);
        assert.equal(api.decode.uint32(allowed + 8n + 8n), 5);
        return 'created';
    });
    assert.equal(result, 'created');
    assert.throws(() => withLogonSecurity(async () => {}), /must be synchronous/u);
});

async function checkProcess(executable: string, args: string[], accepted: boolean): Promise<void> {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 15_000 });
    const finished = new Promise<void>(resolve => child.once('close', () => resolve()));
    const output = createInterface({ input: child.stdout });
    child.stdin.on('error', () => { /* The readiness result accounts for early exit. */ });
    try {
        const ready = await Promise.race([
            once(output, 'line').then(([line]) => String(line).trim()),
            once(child, 'error').then(([error]) => { throw error; }),
            finished.then(() => ''),
        ]);
        assert.equal(ready, 'ready');
        assert.ok(child.pid);
        assert.equal(samePipeProcess(child.pid), accepted);
    } finally {
        output.close();
        child.stdin.end('done\r\n');
        await finished;
    }
    assert.equal(samePipeProcess(child.pid!), false);
}

test('a live matching Node process is eligible and a different image or an exited process is refused', { skip: !windows }, async () => {
    assert.equal(samePipeProcess(process.pid), true);
    await checkProcess(process.execPath, ['-e', 'console.log("ready"); process.stdin.resume()'], true);
    const command = join(systemDirectory(), 'cmd.exe');
    await checkProcess(command, ['/d', '/q', '/c', 'echo ready && set /p STATUSLINE_PIPE_IDENTITY_TEST='], false);
});
