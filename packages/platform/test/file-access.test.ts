import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
    guardArtifactPath, inspectOwnedDirectory, inspectOwnedFile, OwnedFileError, probeDirectory,
    readOwnedFile, readOwnedFileSnapshot, restoreFileMode, UnsafeArtifactPath,
} from '../src/file-access.js';
import { atomicWrite, durableUnlink, FileChangedError, isLinkOrReparse, lock, privateDirectory, readWithExistingLock } from '../src/files.js';
import { readPackageManifest } from '../src/npm.js';
import { PrivateStateError, readPrivateState } from '../src/private-state.js';
import { removeTree } from '../src/remove-tree.js';

const windows = process.platform === 'win32';
const maximum = 4096;

function directory(t: TestContext): string {
    const path = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'owned artifacts ')));
    t.after(() => { removeTree(path); assert.equal(fs.existsSync(path), false); });
    return path;
}

function ownedReason(reason: OwnedFileError['reason']) {
    return (error: unknown) => error instanceof OwnedFileError && error.reason === reason;
}

test('private publication stops before writing bytes if the filesystem ignores the requested mode', { skip: windows }, t => {
    const folder = directory(t), path = join(folder, 'preference.json');
    fs.writeFileSync(path, 'original', { mode: 0o600 });
    const open = fs.openSync;
    let staged = false;
    const forced = t.mock.method(fs, 'openSync', (...args: Parameters<typeof open>) => {
        const fd = open(...args);
        if (args[1] === 'wx' && String(args[0]).startsWith(join(folder, '.preference.json.statusline-'))) {
            staged = true;
            fs.fchmodSync(fd, 0o644);
        }
        return fd;
    });
    syncBuiltinESMExports();
    const phases: string[] = [];
    try { assert.throws(() => atomicWrite(path, 'private data', phase => phases.push(phase)), /0600/u); }
    finally { forced.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(staged, true);
    assert.deepEqual(phases, []);
    assert.deepEqual(fs.readdirSync(folder), ['preference.json']);
    assert.equal(fs.readFileSync(path, 'utf8'), 'original');
    assert.equal(fs.statSync(path).mode & 0o777, 0o600);
});

test('owned file snapshots report identity and permissions without changing the file', t => {
    const folder = directory(t), path = join(folder, 'native 中文.json');
    assert.equal(inspectOwnedFile(path, maximum), null);
    assert.equal(readOwnedFile(path, maximum), null);
    assert.equal(readOwnedFileSnapshot(path, maximum), null);
    assert.deepEqual(fs.readdirSync(folder), []);

    const bytes = Buffer.from('{"native_editor":false}\n');
    fs.writeFileSync(path, bytes);
    if (!windows) fs.chmodSync(path, 0o644);
    const actualMode = fs.statSync(path).mode;
    const info = inspectOwnedFile(path, maximum);
    assert.ok(info?.identity);
    assert.equal(info.mode, windows ? null : 0o644);
    assert.deepEqual(readOwnedFileSnapshot(path, maximum), { ...info, bytes });
    assert.deepEqual(readOwnedFile(path, maximum), bytes);
    if (!windows) assert.throws(() => readPrivateState(path, maximum), (error: unknown) => error instanceof PrivateStateError && error.reason === 'permissions');
    assert.throws(() => inspectOwnedFile(path, bytes.length - 1), ownedReason('size'));
    assert.throws(() => readOwnedFile(path, bytes.length - 1), ownedReason('size'));
    assert.throws(() => readOwnedFile(folder, maximum), ownedReason('target'));
    assert.deepEqual(fs.readFileSync(path), bytes);
    assert.equal(fs.statSync(path).mode, actualMode);

    atomicWrite(path, bytes);
    const replaced = inspectOwnedFile(path, maximum)!;
    assert.notEqual(replaced.identity, info.identity);
    assert.equal(replaced.mode, windows ? null : 0o600);
    assert.deepEqual(readPrivateState(path), bytes);
});

test('strict owned readers and mutations refuse hard links while ordinary npm manifests remain readable', t => {
    const folder = directory(t), path = join(folder, 'package.json'), alias = join(folder, 'install.lock');
    const manifest = { name: '@fbincon/claude-code-statusline', version: '3.16.5' };
    const bytes = Buffer.from(JSON.stringify(manifest) + '\n');
    fs.writeFileSync(path, bytes);
    if (!windows) fs.chmodSync(path, 0o644);
    fs.linkSync(path, alias);
    const actualMode = fs.statSync(path).mode;

    assert.throws(() => inspectOwnedFile(path, maximum), ownedReason('target'));
    assert.throws(() => readOwnedFile(alias, maximum), ownedReason('target'));
    assert.throws(() => readWithExistingLock(alias, () => assert.fail('unsafe lock was opened')), /Unsafe lock target/);
    assert.throws(() => lock(alias), /Unsafe lock target/);
    assert.throws(() => atomicWrite(alias, 'changed'), /Unsafe publication target/);
    assert.throws(() => durableUnlink(alias), /Unsafe deletion target/);
    assert.deepEqual(readPackageManifest(folder), manifest);
    assert.deepEqual(fs.readdirSync(folder).sort(), ['install.lock', 'package.json']);
    for (const candidate of [path, alias]) {
        assert.deepEqual(fs.readFileSync(candidate), bytes);
        assert.equal(fs.statSync(candidate).mode, actualMode);
        assert.equal(fs.statSync(candidate).nlink, 2);
    }
});

test('managed path checks reject links and preserve the contents of their target directory', t => {
    const folder = directory(t), config = join(folder, '配置 space &'), outside = join(folder, 'outside');
    privateDirectory(config);
    privateDirectory(outside);
    const file = join(outside, 'cache.json'), alias = join(config, 'runtime');
    fs.writeFileSync(file, 'original');
    const fileMode = fs.statSync(file).mode, outsideMode = fs.statSync(outside).mode;
    fs.symlinkSync(outside, alias, windows ? 'junction' : 'dir');

    guardArtifactPath(config, join(config, 'new-cache', 'cache.json'));
    assert.equal(fs.existsSync(join(config, 'new-cache')), false);
    assert.throws(() => guardArtifactPath(config, file), UnsafeArtifactPath);
    assert.throws(() => guardArtifactPath(config, join(alias, 'cache.json')), /symbolic link or reparse point/);
    assert.throws(() => guardArtifactPath(alias, join(alias, 'cache.json')), /symbolic link or reparse point/);
    assert.throws(() => inspectOwnedDirectory(alias), ownedReason('target'));
    assert.throws(() => privateDirectory(alias), /Unsafe directory/);
    assert.throws(() => probeDirectory(alias), ownedReason('target'));
    assert.throws(() => lock(join(alias, 'install.lock')), /Unsafe directory/);
    assert.throws(() => atomicWrite(join(alias, 'cache.json'), 'changed'), /Unsafe directory/);
    assert.deepEqual(fs.readdirSync(outside), ['cache.json']);
    assert.equal(fs.readFileSync(file, 'utf8'), 'original');
    assert.equal(fs.statSync(file).mode, fileMode);
    assert.equal(fs.statSync(outside).mode, outsideMode);
});

test('Windows attributes detect dangling junctions and retain lookup errors and stale observations', { skip: !windows }, t => {
    const folder = directory(t), ordinary = join(folder, 'ordinary.json'), missing = join(folder, 'missing.json');
    const denied = join(folder, 'denied.json'), outside = join(folder, 'outside'), alias = join(folder, 'junction');
    fs.writeFileSync(ordinary, '{}');
    privateDirectory(outside);
    fs.symlinkSync(outside, alias, 'junction');
    const observed = fs.lstatSync(ordinary), link = fs.lstatSync(alias);
    removeTree(outside);
    assert.equal(fs.existsSync(outside), false);

    const lstat = fs.lstatSync;
    const error = Object.assign(new Error('metadata access denied'), { code: 'EPERM' });
    const checked: string[] = [];
    const stat = t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstat>) => {
        checked.push(String(args[0]));
        if (args[0] === denied) throw error;
        return lstat(...args);
    });
    syncBuiltinESMExports();
    try {
        assert.equal(isLinkOrReparse(ordinary), false);
        assert.equal(isLinkOrReparse(alias), true);
        assert.equal(isLinkOrReparse(alias, observed), true);
        assert.equal(isLinkOrReparse(alias, link), true);
        assert.equal(isLinkOrReparse(missing, observed), true);
        assert.equal(isLinkOrReparse(missing), false);
        assert.throws(() => isLinkOrReparse(denied), failure => failure === error);
        const invalid = ordinary + '\0suffix';
        assert.throws(() => isLinkOrReparse(invalid), { code: 'ERR_INVALID_ARG_VALUE' });
        assert.deepEqual(checked, [missing, denied, invalid]);
    } finally { stat.mock.restore(); syncBuiltinESMExports(); }
});

test('private directory and lock creation leaves existing permissions for review', t => {
    const folder = directory(t), owned = join(folder, 'runtime');
    assert.equal(inspectOwnedDirectory(owned), null);
    assert.throws(() => probeDirectory(owned), ownedReason('target'));
    assert.equal(fs.existsSync(owned), false);
    privateDirectory(owned);
    const lockPath = join(owned, 'install.lock');
    lock(lockPath)();
    assert.deepEqual(inspectOwnedDirectory(owned), { mode: windows ? null : 0o700 });
    assert.equal(inspectOwnedFile(lockPath, maximum)?.mode, windows ? null : 0o600);

    if (!windows) {
        fs.chmodSync(owned, 0o755);
        fs.chmodSync(lockPath, 0o644);
    }
    privateDirectory(owned);
    lock(lockPath)();
    assert.equal(readWithExistingLock(lockPath, locked => locked), true);
    probeDirectory(owned);
    assert.deepEqual(inspectOwnedDirectory(owned), { mode: windows ? null : 0o755 });
    assert.equal(inspectOwnedFile(lockPath, maximum)?.mode, windows ? null : 0o644);
    assert.deepEqual(fs.readdirSync(owned), ['install.lock']);
    assert.deepEqual(fs.readFileSync(lockPath), Buffer.alloc(0));
});

test('directory write probes remove the temporary file when a write fails', t => {
    const folder = directory(t);
    const before = fs.statSync(folder).mode;
    const failure = new Error('injected probe write failure');
    const write = t.mock.method(fs, 'writeSync', () => { throw failure; });
    syncBuiltinESMExports();
    try { assert.throws(() => probeDirectory(folder), { message: failure.message }); }
    finally { write.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(fs.readdirSync(folder), []);
    assert.equal(fs.statSync(folder).mode, before);
});

test('mode restoration preserves bytes and refuses a linked or changed POSIX file', t => {
    const folder = directory(t), path = join(folder, 'native.json'), alias = join(folder, 'linked.json');
    const replacement = join(folder, 'replacement.json');
    fs.writeFileSync(path, 'original', { mode: 0o600 });
    const originalMode = fs.statSync(path).mode;
    restoreFileMode(path, 0o644);
    assert.equal(fs.readFileSync(path, 'utf8'), 'original');
    if (windows) {
        assert.equal(fs.statSync(path).mode, originalMode);
        return;
    }
    assert.equal(fs.statSync(path).mode & 0o777, 0o644);

    fs.linkSync(path, alias);
    assert.throws(() => restoreFileMode(path, 0o600), ownedReason('target'));
    assert.equal(fs.statSync(alias).mode & 0o777, 0o644);
    fs.unlinkSync(alias);

    fs.writeFileSync(replacement, 'replacement', { mode: 0o600 });
    const open = fs.openSync;
    const injected = t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
        if (args[0] === path)
            fs.renameSync(replacement, path);
        return open(...args);
    });
    syncBuiltinESMExports();
    try { assert.throws(() => restoreFileMode(path, 0o640), FileChangedError); }
    finally { injected.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(fs.readFileSync(path, 'utf8'), 'replacement');
    assert.equal(fs.statSync(path).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(folder), ['native.json']);
});

test('ownership checks use the effective POSIX user for both metadata and file operations', { skip: windows }, t => {
    const folder = directory(t), path = join(folder, 'native.json');
    fs.writeFileSync(path, 'original', { mode: 0o644 });
    const actualMode = fs.statSync(path).mode;
    const otherUser = fs.statSync(path).uid ^ 1;
    const effectiveUser = t.mock.method(process as NodeJS.Process & { geteuid(): number }, 'geteuid', () => otherUser);
    try {
        assert.throws(() => inspectOwnedFile(path, maximum), ownedReason('owner'));
        assert.throws(() => readOwnedFile(path, maximum), ownedReason('owner'));
        assert.throws(() => inspectOwnedDirectory(folder), ownedReason('owner'));
        assert.throws(() => privateDirectory(folder), /Unsafe directory/);
        assert.throws(() => lock(path), /Unsafe lock target/);
        assert.throws(() => atomicWrite(path, 'changed'), /Unsafe publication target/);
    } finally { effectiveUser.mock.restore(); }
    assert.equal(fs.readFileSync(path, 'utf8'), 'original');
    assert.equal(fs.statSync(path).mode, actualMode);
});
