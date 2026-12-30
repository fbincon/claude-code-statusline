import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveExternalEditorEnabled, resolveNativeEditorEnabled, loadRuntime } from '../src/config/backend-preferences.js';
import { createStorage, jsonBytes } from '../src/config/storage.js';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { FEATURE_FILENAME, NATIVE_FILENAME, RUNTIME_FILENAME, classifyInstallationPreference, parseRuntime, parseNative, parseFeature } from '@fbincon/statusline-core/config/backend-preferences';
import { fileRule } from '@fbincon/statusline-core/config/file-rules';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { inspectInstallationPreference } from '../src/config/installation-preferences.js';
import { localizedError } from '../src/errors.js';
test('independent runtime preferences retain v1 opt-outs and reject numeric boolean or duplicate fields', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'ts03-preferences-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'absent');
    assert.deepEqual(loadRuntime(directory), { schema_version: 2, native_timing: false, live_metrics: false });
    assert.equal(fs.existsSync(directory), false);
    for (const enabled of [true, false])
        assert.deepEqual(parseRuntime(JSON.stringify({ schema_version: 1, live_metrics: enabled })), { schema_version: 2, native_timing: enabled, live_metrics: enabled });
    assert.deepEqual(parseRuntime('{"schema_version":2,"native_timing":false,"live_metrics":true}'), { schema_version: 2, native_timing: false, live_metrics: true });
    for (const raw of ['[]', '{"schema_version":true,"live_metrics":false}', '{"schema_version":1.0,"live_metrics":false}', '{"schema_version":1,"live_metrics":0}', '{"schema_version":1,"live_metrics":true,"live_metrics":false}', '{"schema_version":2,"native_timing":1,"live_metrics":false}', '{"schema_version":3,"live_metrics":false}'])
        assert.throws(() => parseRuntime(raw), (error: unknown) => error instanceof ConfigError && localizedError(error).fallback.startsWith('Invalid'));
    assert.deepEqual(loadRuntime(directory, createStorage(), false, true), { schema_version: 2, native_timing: true, live_metrics: false });
});
test('native and external editor preferences remain independent, strict, private and read only until an explicit write', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'ts03-editor-preferences-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'absent');
    for (const version of ['1.3.0', '1.3.0a2', '1.3.0b1', '1.3.0rc1', '1.3.0.dev1']) {
        assert.equal(resolveExternalEditorEnabled(directory, version), version === '1.3.0');
        assert.equal(resolveNativeEditorEnabled(directory, undefined, version), version === '1.3.0');
    }
    assert.equal(fs.existsSync(directory), false);
    fs.mkdirSync(directory, { mode: 0o700 });
    const path = join(directory, FEATURE_FILENAME);
    fs.writeFileSync(path, jsonBytes({ schema_version: 1, experimental_slash_tui: false }), { mode: 0o600 });
    assert.equal(resolveExternalEditorEnabled(directory), false);
    assert.equal(resolveNativeEditorEnabled(directory), true);
    if (process.platform !== 'win32')
        assert.equal(fs.statSync(path).mode & 0o777, 0o600);
    for (const raw of ['[]', '{"schema_version":1}', '{"schema_version":1,"experimental_slash_tui":true,"extra":1}', '{"schema_version":true,"experimental_slash_tui":true}', '{"schema_version":2,"experimental_slash_tui":true}', '{"schema_version":1,"experimental_slash_tui":"true"}', '{"schema_version":1,"experimental_slash_tui":0}', '{"schema_version":1,"schema_version":1,"experimental_slash_tui":true}'])
        assert.throws(() => parseFeature(raw), ConfigError);
    for (const raw of ['{"schema_version":true,"native_editor":true}', '{"schema_version":1,"native_editor":1}', '{"schema_version":1,"native_editor":true,"native_editor":false}'])
        assert.throws(() => parseNative(raw), ConfigError);
    assert.equal(parseNative('{"schema_version":1,"native_editor":false}'), false);
});

test('installation preference checks distinguish missing, legacy, current, damaged and future bytes', t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'installation-preference-'));
    t.after(() => { removeTree(directory); assert.equal(fs.existsSync(directory), false); });
    const cases = [
        ['external-editor', FEATURE_FILENAME, { schema_version: 1, experimental_slash_tui: true }],
        ['native-editor', NATIVE_FILENAME, { schema_version: 1, native_editor: false }],
        ['collection', RUNTIME_FILENAME, { schema_version: 2, native_timing: false, live_metrics: true }],
    ] as const;
    for (const [kind, filename, value] of cases) {
        const path = join(directory, filename);
        const read = () => inspectInstallationPreference(directory, kind);
        assert.deepEqual(read(), { state: 'missing', kind, filename, path, raw: null, mode: null, identity: null });
        const currentRaw = Buffer.from('  ' + JSON.stringify(value) + '\r\n');
        fs.writeFileSync(path, currentRaw, { mode: 0o600 });
        const current = read();
        assert.equal(current.state, 'current');
        assert.deepEqual(current.raw, currentRaw);
        assert.equal(current.mode, process.platform === 'win32' ? null : 0o600);
        assert.ok(current.identity);
        assert.deepEqual(fs.readFileSync(path), currentRaw);

        const futureRaw = Buffer.from('{"schema_version":9007199254740993,"new_field":{"enabled":true}}\r\n');
        fs.writeFileSync(path, futureRaw);
        const future = inspectInstallationPreference(directory, kind, createStorage());
        assert.equal(future.state, 'future');
        assert.equal(future.schema, '9007199254740993');
        assert.deepEqual(future.raw, futureRaw);
        assert.deepEqual(fs.readFileSync(path), futureRaw);

        for (const raw of [Buffer.from([0xff]), Buffer.from('{"schema_version":1.0}'), Buffer.from('{"schema_version":1,"schema_version":1}')]) {
            fs.writeFileSync(path, raw);
            const damaged = read();
            assert.equal(damaged.state, 'damaged');
            assert.ok(damaged.error instanceof ConfigError);
            assert.deepEqual(fs.readFileSync(path), raw);
        }
    }
    assert.deepEqual(classifyInstallationPreference('collection', '{"schema_version":1,"live_metrics":true}'), {
        state: 'legacy', schema: 1, value: { schema_version: 2, native_timing: true, live_metrics: true },
    });
});

test('installation preference inspection rejects unsafe or oversized paths before attempting an injected read', t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'preference-reader-'));
    t.after(() => { removeTree(directory); assert.equal(fs.existsSync(directory), false); });
    const path = join(directory, FEATURE_FILENAME), foreign = join(directory, 'other.json');
    const expectBlocked = () => assert.throws(
        () => inspectInstallationPreference(directory, 'external-editor', { read() { assert.fail('unexpected read'); } }),
        error => error instanceof ConfigError && error.key === 'errors.features.cannot_read' &&
            !String(error.params.exc).includes('unexpected read'),
    );
    const raw = jsonBytes({ schema_version: 1, experimental_slash_tui: true });
    fs.writeFileSync(foreign, raw, { mode: 0o600 });
    fs.linkSync(foreign, path);
    expectBlocked();
    assert.deepEqual(fs.readFileSync(foreign), raw);
    fs.unlinkSync(path);
    const oversized = Buffer.alloc(fileRule('external-editor').maxBytes + 1);
    fs.writeFileSync(path, oversized, { mode: 0o600 });
    expectBlocked();
    assert.deepEqual(fs.readFileSync(path), oversized);
});

test('installation preference inspection rejects mode changes during a supplied read', { skip: process.platform === 'win32' }, t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'preference-mode-'));
    t.after(() => { removeTree(directory); assert.equal(fs.existsSync(directory), false); });
    const path = join(directory, NATIVE_FILENAME), raw = jsonBytes({ schema_version: 1, native_editor: true });
    fs.writeFileSync(path, raw, { mode: 0o600 });
    assert.throws(() => inspectInstallationPreference(directory, 'native-editor', {
        read(target) {
            assert.equal(target, path);
            fs.chmodSync(path, 0o644);
            return fs.readFileSync(path);
        },
    }), error => error instanceof ConfigError && error.params.exc === 'file_changed');
    assert.deepEqual(fs.readFileSync(path), raw);
    assert.equal(fs.statSync(path).mode & 0o777, 0o644);
});
