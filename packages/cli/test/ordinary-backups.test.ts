import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { FILE_RULES, roleRelative, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { inspectOwnedFile } from '@fbincon/statusline-platform/file-access';
import { atomicWrite, FileChangedError, isLinkOrReparse, retryWindows } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { layoutPath } from '../src/config/layout.js';
import { ConfigurationService } from '../src/config/service.js';
import { artifact, createStorage, jsonBytes } from '../src/config/storage.js';
import {
    backupEntries, inspectBackup, InvalidBackup, readBackup, takeoverBackupId,
} from '../src/recovery/backups.js';
import { commit, recoverFiles } from '../src/recovery/files.js';
import { observeTransactions, pending, readJournal, RecoveryRequired } from '../src/recovery/journal.js';
import { restoreBackup, reviewBackup } from '../src/recovery/restore.js';

const isWindows = process.platform === 'win32';
const localTime = new Date(2026, 11, 29, 7, 8, 9, 120);
const backupName = 'cli-config-apply-20261229-070809';

function fixture(t: TestContext) {
    const parent = process.env.STATUSLINE_TEST_STORAGE_ROOT ?? tmpdir();
    const scratch = fs.realpathSync.native(fs.mkdtempSync(join(parent, 'statusline backups 空间 & ')));
    t.after(() => { removeTree(scratch); assert.equal(fs.existsSync(scratch), false); });
    const configDir = join(scratch, 'Claude & config');
    fs.mkdirSync(configDir, { mode: 0o700 });
    const io = createStorage(() => localTime);
    return { scratch, configDir, io };
}

function write(path: string, raw: Buffer | string, mode = 0o600): void {
    fs.mkdirSync(dirname(path), { mode: 0o700, recursive: true });
    fs.writeFileSync(path, raw, { mode });
}

function privateBackup(configDir: string, layout: Layout = 'legacy', name = backupName) {
    const directory = join(configDir, roleRelative('backups', layout), name);
    const target = join(configDir, roleRelative('display', layout));
    const snapshot = join(directory, FILE_RULES.display.path + '.before'), metadata = join(directory, 'metadata.json');
    const raw = Buffer.from('{ "theme": "light" }\r\n');
    write(snapshot, raw);
    write(metadata, JSON.stringify({
        action: 'config-apply', artifacts: [{ path: target, state: 'before' }],
    }));
    return { directory, target, snapshot, metadata, raw, id: layout + ':' + name };
}

function tree(path: string): unknown {
    const stat = fs.lstatSync(path);
    return [stat.mode, stat.isDirectory()
        ? fs.readdirSync(path).sort().map(name => [name, tree(join(path, name))])
        : fs.readFileSync(path)];
}

test('[storage-backup-legacy] old backups retain bytes and logical roles across layout selection', t => {
    const { configDir, io } = fixture(t);
    const old = privateBackup(configDir);
    claimLayoutRoot(configDir, 'current');
    const currentTarget = layoutPath(configDir, FILE_RULES.display.path);
    const current = io.lock(configDir, () => commit(configDir, 'config-apply', [
        { ...artifact(currentTarget, null, FILE_RULES.display.path), desired: Buffer.from('{}\n') },
    ], io));
    assert.equal(basename(current!), backupName);
    const before = tree(configDir);
    const index = backupEntries(configDir);
    assert.deepEqual(index.entries.map(row => row.id), [old.id, 'current:' + backupName]);
    assert.equal(index.incomplete, false);
    assert.deepEqual(index.other, []);

    const backup = readBackup(configDir, old.id);
    assert.equal(backup.createdAt, null, 'an older record can omit the creation timestamp');
    assert.equal(backup.directory, old.directory);
    assert.equal(backup.verification, 'legacy');
    assert.deepEqual(backup.artifacts, [{
        name: FILE_RULES.display.path, originalPath: old.target, role: 'display', state: 'before',
        raw: old.raw, sha256: sha256(old.raw), mode: null, afterSha256: null, afterKnown: false,
    }]);
    assert.equal(inspectBackup(configDir, old.id).revision, backup.revision);
    assert.equal(inspectBackup(configDir, old.id).bytes, fs.statSync(old.metadata).size + old.raw.length);
    assert.deepEqual(tree(configDir), before);
    assert.equal(fs.existsSync(old.target), false);

    const next = Buffer.from('{ "theme": "dark" }\r\n');
    write(old.snapshot, next);
    const changed = readBackup(configDir, old.id);
    assert.notEqual(changed.revision, backup.revision);
    assert.deepEqual(changed.artifacts[0]?.raw, next);
});

test('[storage-backup-alias] an original root alias still identifies the selected Claude directory', t => {
    const { configDir, scratch } = fixture(t);
    const old = privateBackup(configDir);
    const alias = join(scratch, 'Historically selected target');
    fs.symlinkSync(configDir, alias, isWindows ? 'junction' : 'dir');
    const aliasPath = join(alias, FILE_RULES.display.path);
    write(old.metadata, JSON.stringify({
        action: 'config-apply', artifacts: [{ path: aliasPath, state: 'before' }],
    }));
    const record = readBackup(configDir, old.id);
    assert.equal(record.artifacts[0]?.originalPath, aliasPath);
    assert.deepEqual(record.artifacts[0]?.raw, old.raw);
    assert.equal(fs.existsSync(aliasPath), false);
});

test('[storage-backup-case-root] a case variant must identify the same existing installation directory', t => {
    const { configDir, scratch } = fixture(t);
    const backup = privateBackup(configDir);
    const otherRoot = join(scratch, basename(configDir).toLowerCase());
    const sameDirectory = fs.existsSync(otherRoot);
    const expected = process.env.STATUSLINE_TEST_STORAGE_CASE;
    if (expected) assert.equal(sameDirectory ? 'insensitive' : 'sensitive', expected);
    if (!sameDirectory) fs.mkdirSync(otherRoot, { mode: 0o700 });
    const path = join(otherRoot, FILE_RULES.display.path);
    write(backup.metadata, jsonBytes({ action: 'config-apply', artifacts: [{ path, state: 'before' }] }));
    const before = tree(configDir);
    if (sameDirectory) {
        assert.deepEqual(readBackup(configDir, backup.id).artifacts[0]?.raw, backup.raw);
    } else {
        assert.throws(() => readBackup(configDir, backup.id), InvalidBackup);
        assert.deepEqual(fs.readdirSync(otherRoot), []);
    }
    assert.deepEqual(tree(configDir), before);

    const wrongRolePath = join(configDir, FILE_RULES.display.path.toUpperCase());
    write(backup.metadata, jsonBytes({
        action: 'config-apply', artifacts: [{ path: wrongRolePath, state: 'before' }],
    }));
    assert.throws(() => readBackup(configDir, backup.id), InvalidBackup);
});

test('[storage-backup-integrity] publication binds original bytes, mode, absence and intended bytes', t => {
    const { configDir, io } = fixture(t);
    const settings = join(configDir, 'settings.json'), display = join(configDir, FILE_RULES.display.path);
    const before = Buffer.from('{ "unrelatedSetting": 0 }\r\n'), after = Buffer.from('{ "unrelatedSetting": 1 }\n');
    const displayBytes = Buffer.from('{}\n');
    write(settings, before, 0o640);
    if (!isWindows) fs.chmodSync(settings, 0o640);
    const backupDir = io.lock(configDir, () => commit(configDir, 'config-apply', [
        { ...artifact(settings, before), desired: after },
        { ...artifact(display, null), desired: displayBytes },
    ], io))!;
    const id = 'legacy:' + basename(backupDir), metadata = join(backupDir, 'metadata.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(metadata, 'utf8')).artifacts, [
        { path: settings, state: 'before' }, { path: display, state: 'absent' },
    ]);
    const reviewed = readBackup(configDir, id);
    assert.equal(reviewed.createdAt, localTime.toISOString());
    assert.equal(reviewed.verification, 'verified');
    assert.deepEqual(reviewed.artifacts, [
        { name: 'settings.json', role: 'settings', originalPath: settings, state: 'before',
            raw: before, sha256: sha256(before), mode: isWindows ? null : 0o640, afterSha256: sha256(after), afterKnown: true },
        { name: FILE_RULES.display.path, role: 'display', originalPath: display, state: 'absent',
            raw: null, sha256: null, mode: null, afterSha256: sha256(displayBytes), afterKnown: true },
    ]);
    const unchanged = tree(configDir);
    assert.equal(inspectBackup(configDir, id, reviewed.bytes).revision, reviewed.revision);
    assert.throws(() => inspectBackup(configDir, id, reviewed.bytes - 1), InvalidBackup);
    assert.throws(() => inspectBackup(configDir, id, fs.statSync(metadata).size - 1), InvalidBackup);
    assert.deepEqual(tree(configDir), unchanged);

    const snapshot = join(backupDir, 'settings.json.before');
    atomicWrite(snapshot, before);
    assert.notEqual(readBackup(configDir, id).revision, reviewed.revision, 'an identical replacement invalidates a review');
    const altered = Buffer.from('{ "unrelatedSetting": 9 }\r\n');
    write(snapshot, altered);
    assert.throws(() => readBackup(configDir, id), InvalidBackup);
    assert.deepEqual(fs.readFileSync(settings), after);
    assert.deepEqual(fs.readFileSync(snapshot), altered);
});

test('[storage-backup-malformed] uncertain references and unknown directory contents are left intact', t => {
    const { configDir, scratch } = fixture(t);
    const backup = privateBackup(configDir);
    const outside = join(scratch, FILE_RULES.display.path);
    const malformed = [
        JSON.stringify({ action: 'config-apply', artifacts: [{ path: outside, state: 'before' }] }),
        JSON.stringify({ action: 'config-apply', artifacts: [
            { path: backup.target, state: 'before' }, { path: backup.target, state: 'absent' },
        ] }),
        JSON.stringify({ action: 'config-apply', artifacts: [{ path: backup.target, state: 'before' }], schema_version: 2 }),
        '{"action":"config-apply","action":"config-apply","artifacts":[{"path":' +
            JSON.stringify(backup.target) + ',"state":"before"}]}',
    ];
    write(outside, 'unrelated file\n');
    for (const metadata of malformed) {
        write(backup.metadata, metadata);
        const before = tree(configDir);
        assert.throws(() => inspectBackup(configDir, backup.id), InvalidBackup);
        assert.deepEqual(tree(configDir), before);
        assert.equal(fs.readFileSync(outside, 'utf8'), 'unrelated file\n');
    }
    write(backup.metadata, JSON.stringify({ action: 'config-apply', artifacts: [{ path: backup.target, state: 'before' }] }));
    const unknown = join(backup.directory, 'notes.txt');
    write(unknown, 'retain\n');
    assert.throws(() => readBackup(configDir, backup.id), InvalidBackup);
    assert.equal(fs.readFileSync(unknown, 'utf8'), 'retain\n');
    assert.equal(fs.existsSync(backup.target), false);
    assert.throws(() => readBackup(configDir, 'legacy:../' + backupName), InvalidBackup);
});

test('[storage-backup-absence] an absent marker must have exactly zero bytes', t => {
    const { configDir } = fixture(t);
    const backup = privateBackup(configDir);
    const absent = join(backup.directory, FILE_RULES.display.path + '.absent');
    fs.renameSync(backup.snapshot, absent);
    write(backup.metadata, JSON.stringify({ action: 'config-apply', artifacts: [{ path: backup.target, state: 'absent' }] }));
    assert.throws(() => readBackup(configDir, backup.id), InvalidBackup);
    write(absent, '');
    assert.deepEqual(readBackup(configDir, backup.id).artifacts[0]?.raw, null);
    assert.equal(fs.statSync(absent).size, 0);
    assert.equal(fs.existsSync(backup.target), false);
});

test('[storage-backup-delete-retry] a reviewed deletion preserves an identical replacement on retry', t => {
    const { configDir, io } = fixture(t);
    const role = FILE_RULES.display, path = join(configDir, role.path), original = Buffer.from('{}\r\n');
    write(path, original);
    const reviewed = inspectOwnedFile(path, role.maxBytes)!;
    let attempts = 0;
    let replacement: ReturnType<typeof inspectOwnedFile> = null;
    const retrying = {
        ...io,
        remove(target: string, beforeRemove?: () => void) {
            assert.equal(target, path);
            retryWindows(() => {
                attempts++;
                beforeRemove?.();
                if (attempts === 1) throw Object.assign(new Error('Simulated sharing violation'), { winerror: 32 });
                io.remove(target);
            }, true, () => {
                atomicWrite(path, original);
                replacement = inspectOwnedFile(path, role.maxBytes);
            });
        },
    };
    assert.throws(() => io.lock(configDir, () => commit(configDir, 'storage-restore', [
        { ...artifact(path, original), desired: null, reviewed },
    ], retrying)), (error: unknown) => error instanceof ConfigError && error.code === 'configuration_conflict');
    assert.equal(attempts, 2);
    assert.notDeepEqual(replacement, reviewed);
    assert.deepEqual(inspectOwnedFile(path, role.maxBytes), replacement);
    assert.deepEqual(fs.readFileSync(path), original);
    assert.deepEqual(pending(configDir), []);

    const disappeared = {
        ...io,
        remove(target: string, beforeRemove?: () => void, removed?: () => void) {
            beforeRemove?.();
            assert.equal(io.remove(target), true, 'independent removal before the transaction reaches unlink');
            return io.remove(target, undefined, removed);
        },
    };
    assert.throws(() => io.lock(configDir, () => commit(configDir, 'storage-restore', [
        { ...artifact(path, original), desired: null, reviewed: inspectOwnedFile(path, role.maxBytes)! },
    ], disappeared)), RecoveryRequired);
    assert.equal(fs.existsSync(path), false);
    assert.deepEqual(pending(configDir), []);
});

function interruptWrite(configDir: string, changes: { path: string; desired: string | null }[], checkpoint: string): void {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', [
        'import { inspectOwnedFile } from "@fbincon/statusline-platform/file-access";',
        'import { CONFIGURATION_LIMIT } from "@fbincon/statusline-core/config/file-rules";',
        'import { createStorage, artifact } from ' + JSON.stringify(new URL('../src/config/storage.js', import.meta.url).href) + ';',
        'import { commit } from ' + JSON.stringify(new URL('../src/recovery/files.js', import.meta.url).href) + ';',
        'import { observeTransactions } from ' + JSON.stringify(new URL('../src/recovery/journal.js', import.meta.url).href) + ';',
        'const [configDir, inputs, checkpoint] = process.argv.slice(1), io = createStorage();',
        'observeTransactions(stage => { if (stage === checkpoint) process.exit(77); });',
        'const changes = JSON.parse(inputs).map(({ path, desired }) => ({ ...artifact(path, io.read(path)),',
        '    desired: desired === null ? null : Buffer.from(desired), reviewed: inspectOwnedFile(path, CONFIGURATION_LIMIT) }));',
        'io.lock(configDir, () => commit(configDir, "storage-restore", changes, io));',
    ].join('\n'), '--', configDir, JSON.stringify(changes), checkpoint], { encoding: 'utf8', timeout: 15000 });
    assert.equal(child.status, 77, child.error?.message ?? child.stderr);
}

test('[storage-backup-delete-recovery] interruption after reviewed deletion restores the original bytes and mode', t => {
    const { configDir, io } = fixture(t);
    const role = FILE_RULES.display, path = join(configDir, role.path), original = Buffer.from('{}\r\n');
    write(path, original);
    if (!isWindows) fs.chmodSync(path, 0o640);
    const mode = inspectOwnedFile(path, role.maxBytes)!.mode;
    interruptWrite(configDir, [{ path, desired: null }], 'applied:0');
    assert.equal(fs.existsSync(path), false);
    const [checkpoint] = pending(configDir);
    assert.ok(checkpoint);
    const journal = readJournal(configDir, checkpoint);
    assert.equal(journal.kind, 'files');
    if (journal.kind !== 'files') assert.fail('Expected the file recovery journal');
    const interrupted = tree(configDir);
    assert.equal(recoverFiles(journal, io, true), 'rollback');
    assert.deepEqual(tree(configDir), interrupted);
    assert.equal(io.lock(configDir, () => recoverFiles(journal, io)), 'rollback');
    assert.deepEqual(fs.readFileSync(path), original);
    assert.equal(inspectOwnedFile(path, role.maxBytes)!.mode, mode);
    assert.deepEqual(pending(configDir), []);
});

test('[storage-backup-partial-rollback] a later review conflict rolls back only the published file', t => {
    const { configDir, io } = fixture(t);
    const files = [FILE_RULES.display, FILE_RULES.profiles];
    const [first, second] = files.map(role => join(configDir, role.path)) as [string, string];
    const original = Buffer.from('{}\r\n'), desired = Buffer.from('{"changed":true}\n');
    const newer = isWindows ? Buffer.from('{"independent":true}\n') : original;
    const changes = files.map((role, index) => {
        const path = index === 0 ? first : second;
        write(path, original);
        if (!isWindows) fs.chmodSync(path, 0o640);
        return { ...artifact(path, original), desired, reviewed: inspectOwnedFile(path, role.maxBytes)! };
    });
    const observer = observeTransactions(stage => {
        if (stage !== 'applied:0') return;
        if (isWindows) atomicWrite(second, newer);
        else fs.chmodSync(second, 0o600);
    });
    try {
        assert.throws(() => io.lock(configDir, () => commit(configDir, 'storage-restore', changes, io)),
            (error: unknown) => error instanceof ConfigError && error.code === 'configuration_conflict');
    } finally { observer(); }
    assert.deepEqual(fs.readFileSync(first), original);
    assert.deepEqual(fs.readFileSync(second), newer);
    if (!isWindows) {
        assert.equal(fs.lstatSync(first).mode & 0o777, 0o640);
        assert.equal(fs.lstatSync(second).mode & 0o777, 0o600);
    }
    assert.deepEqual(pending(configDir), []);
});

test('[storage-backup-sync-uncertain] roll back known output while retaining an unacknowledged publication', t => {
    const { configDir, io } = fixture(t);
    const first = join(configDir, FILE_RULES.display.path), second = join(configDir, FILE_RULES.profiles.path);
    const original = Buffer.from('{}\r\n'), desired = Buffer.from('{"changed":true}\n');
    const changes = [first, second].map(path => {
        write(path, original);
        return { ...artifact(path, original), desired, reviewed: inspectOwnedFile(path, original.length)! };
    });
    const broken = {
        ...io,
        write(path: string, raw: Buffer, check?: () => void, published?: () => void) {
            if (path !== second) return io.write(path, raw, check, published);
            io.write(path, raw, check);
            throw new Error('Lost the publication acknowledgement');
        },
    };
    assert.throws(() => io.lock(configDir, () => commit(configDir, 'storage-restore', changes, broken)), RecoveryRequired);
    assert.deepEqual(fs.readFileSync(first), original);
    assert.deepEqual(fs.readFileSync(second), desired);
    const [checkpoint] = pending(configDir);
    assert.ok(checkpoint);
    const journal = readJournal(configDir, checkpoint);
    if (journal.kind !== 'files') assert.fail('Expected the file recovery journal');
    assert.equal(journal.progress, 1);
    assert.equal(io.lock(configDir, () => recoverFiles(journal, io)), 'rollback');
    assert.deepEqual(fs.readFileSync(second), original);
    assert.deepEqual(pending(configDir), []);
});

test('[storage-backup-crash-range] v1 progress protects files beyond the unacknowledged operation', t => {
    const { configDir, io } = fixture(t);
    const original = '{}\r\n', desired = '{"changed":true}\n';
    const [first, second, third] = [FILE_RULES.display, FILE_RULES.profiles, FILE_RULES.shortcuts]
        .map(role => join(configDir, role.path)) as [string, string, string];
    for (const path of [first, second, third]) {
        write(path, original);
        if (!isWindows) fs.chmodSync(path, 0o640);
    }
    interruptWrite(configDir, [first, second, third].map(path => ({ path, desired })), 'before-write:1');
    assert.equal(fs.readFileSync(first, 'utf8'), desired);
    if (!isWindows) fs.chmodSync(second, 0o600);
    atomicWrite(third, desired);
    const untouched = inspectOwnedFile(third, desired.length);
    const [checkpoint] = pending(configDir);
    assert.ok(checkpoint);
    const journal = readJournal(configDir, checkpoint);
    if (journal.kind !== 'files') assert.fail('Expected the file recovery journal');
    assert.equal(journal.progress, 1);
    assert.equal(io.lock(configDir, () => recoverFiles(journal, io)), 'rollback');
    assert.equal(fs.readFileSync(first, 'utf8'), original);
    assert.equal(fs.readFileSync(second, 'utf8'), original);
    assert.equal(fs.readFileSync(third, 'utf8'), desired);
    assert.deepEqual(inspectOwnedFile(third, desired.length), untouched);
    if (!isWindows) {
        assert.equal(fs.lstatSync(first).mode & 0o777, 0o640);
        assert.equal(fs.lstatSync(second).mode & 0o777, 0o600);
    }
    assert.deepEqual(pending(configDir), []);
});

test('[storage-backup-restore-outcome] a published restore needing recovery retains a different result from a refusal', t => {
    const { configDir, io } = fixture(t);
    const path = layoutPath(configDir, FILE_RULES.display.path);
    const saved = jsonBytes(storageDisplay({ ...defaultDisplay(), use_colors: false }));
    const latest = jsonBytes(storageDisplay({ ...defaultDisplay(), use_colors: true, theme: 'dark' }));
    const newer = jsonBytes(storageDisplay({ ...defaultDisplay(), use_colors: true, theme: 'light' }));
    write(path, latest);
    const directory = io.backup(configDir, 'config-apply', [artifact(path, saved)]);
    const id = 'legacy:' + basename(directory);
    const service = new ConfigurationService({ configDir, launch: { executable: process.execPath, args: [] },
        hostVersion: () => null }, io);
    const matches = (key: string, code: string) => (error: unknown) =>
        error instanceof ConfigError && error.key === key && error.code === code;

    const firstReview = reviewBackup(service, id);
    write(path, newer);
    const beforeRefusal = tree(configDir);
    assert.throws(() => restoreBackup(service, id, firstReview.revision), matches('storage.restore.changed', 'configuration_conflict'));
    assert.deepEqual(tree(configDir), beforeRefusal);
    assert.deepEqual(pending(configDir), []);

    const finalReview = reviewBackup(service, id);
    const stop = observeTransactions((stage, journal) => {
        if (stage === 'committed' && journal.action === 'backup-restore')
            throw new Error('Interrupted before clearing the committed restore journal');
    });
    try {
        assert.throws(() => restoreBackup(service, id, finalReview.revision), matches('storage.restore.pending', 'io_error'));
    } finally { stop(); }
    assert.deepEqual(fs.readFileSync(path), saved);
    const journals = pending(configDir);
    assert.equal(journals.length, 1);
    const journal = readJournal(configDir, journals[0]!);
    assert.equal(journal.kind, 'files');
    if (journal.kind !== 'files') assert.fail('Expected the restore file journal');
    assert.equal(journal.phase, 'committed');

    const beforeRecovery = tree(configDir);
    assert.throws(() => restoreBackup(service, id, finalReview.revision), matches('storage.restore.pending', 'configuration_conflict'));
    assert.equal(recoverFiles(journal, io, true), 'committed');
    assert.deepEqual(tree(configDir), beforeRecovery);
    assert.equal(io.lock(configDir, () => recoverFiles(journal, io)), 'committed');
    assert.deepEqual(pending(configDir), []);
    assert.deepEqual(fs.readFileSync(path), saved);
    assert.equal(restoreBackup(service, id, reviewBackup(service, id).revision).changed, false);
});

test('[storage-backup-links] reject linked folders and snapshots without modifying either copy', t => {
    const { configDir, scratch } = fixture(t);
    const backup = privateBackup(configDir);
    const moved = join(scratch, 'separate directory');
    fs.renameSync(backup.directory, moved);
    fs.symlinkSync(moved, backup.directory, isWindows ? 'junction' : 'dir');
    assert.equal(backupEntries(configDir).entries[0]?.id, backup.id);
    assert.throws(() => inspectBackup(configDir, backup.id), InvalidBackup);
    assert.deepEqual(fs.readFileSync(join(moved, basename(backup.snapshot))), backup.raw);

    removeTree(backup.directory);
    assert.equal(fs.existsSync(backup.directory), false);
    fs.renameSync(moved, backup.directory);
    const duplicate = join(scratch, 'other copy');
    fs.linkSync(backup.snapshot, duplicate);
    assert.throws(() => inspectBackup(configDir, backup.id), InvalidBackup);
    assert.deepEqual(fs.readFileSync(duplicate), backup.raw);
    assert.deepEqual(fs.readFileSync(backup.snapshot), backup.raw);
});

test('[storage-backup-permissions] reject invalid mode evidence and non-private backup content', t => {
    const { configDir } = fixture(t);
    const backup = privateBackup(configDir);
    const record = {
        action: 'config-apply',
        created_at: localTime.toISOString(),
        artifacts: [{ path: backup.target, state: 'before' }],
        schema_version: 1,
        evidence: [{ mode: isWindows ? null : 0o600, sha256: sha256(backup.raw) }],
    };
    write(backup.metadata, jsonBytes(record));
    assert.equal(inspectBackup(configDir, backup.id).artifacts[0]?.mode, isWindows ? null : 0o600);
    write(backup.metadata, jsonBytes({ ...record, evidence: [{ ...record.evidence[0], mode: 0o4600 }] }));
    const invalid = tree(configDir);
    assert.throws(() => inspectBackup(configDir, backup.id), InvalidBackup);
    assert.deepEqual(tree(configDir), invalid);
    write(backup.metadata, jsonBytes(record));

    if (isWindows) return;
    fs.chmodSync(backup.snapshot, 0o644);
    assert.throws(() => inspectBackup(configDir, backup.id), InvalidBackup);
    assert.equal(fs.statSync(backup.snapshot).mode & 0o777, 0o644);
    fs.chmodSync(backup.snapshot, 0o600);
    fs.chmodSync(backup.directory, 0o770);
    assert.throws(() => inspectBackup(configDir, backup.id), InvalidBackup);
    assert.equal(fs.statSync(backup.directory).mode & 0o777, 0o770);
});

test('[storage-backup-delete-guard] delete only verified members and preserve an unexpected item', t => {
    const { configDir } = fixture(t);
    const stable = privateBackup(configDir), reviewed = inspectBackup(configDir, stable.id);
    removeTree(stable.directory, reviewed.removalGuard);
    assert.equal(fs.existsSync(stable.directory), false);

    const backup = privateBackup(configDir), check = inspectBackup(configDir, backup.id);
    const newFile = join(backup.directory, 'another-user-file');
    assert.throws(() => removeTree(backup.directory, (path, stat, removing) => {
        check.removalGuard(path, stat, removing);
        if (path === backup.directory && !removing) write(newFile, 'keep this file\n');
    }), InvalidBackup);
    assert.equal(fs.readFileSync(newFile, 'utf8'), 'keep this file\n');
    assert.equal(fs.existsSync(backup.target), false);
});

test('ordinary backup removal refuses an ancestor linked back to the reviewed tree during its first leaf check', t => {
    const { configDir } = fixture(t), backup = privateBackup(configDir);
    const { removalGuard } = inspectBackup(configDir, backup.id), before = tree(backup.directory);
    const ancestor = dirname(backup.directory), moved = join(dirname(ancestor), 'backups moved during cleanup');
    const lstat = fs.lstatSync;
    let checkingLeaf = false, linked = false;
    t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof fs.lstatSync>) => {
        if (checkingLeaf && !linked && args[0] === backup.directory) {
            // The forward path check already accepted the higher ancestor.
            fs.renameSync(ancestor, moved);
            fs.symlinkSync(moved, ancestor, isWindows ? 'junction' : 'dir');
            linked = true;
        }
        return lstat(...args);
    });
    syncBuiltinESMExports();
    try {
        assert.throws(() => removeTree(backup.directory, (path, stat, removing) => {
            checkingLeaf = removing && !stat.isDirectory();
            try { removalGuard(path, stat, removing); }
            finally { checkingLeaf = false; }
        }), FileChangedError);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
    assert(linked, 'the link must be created during the leaf guard');
    assert(isLinkOrReparse(ancestor));
    assert.deepEqual(tree(join(moved, basename(backup.directory))), before);
});

test('ordinary backup removal preserves a same-name replacement after sampling its first leaf', t => {
    const { configDir, scratch } = fixture(t), backup = privateBackup(configDir);
    const { removalGuard } = inspectBackup(configDir, backup.id);
    const moved = join(scratch, 'retained original backup leaf'), replacement = Buffer.from('replacement bytes\n');
    const observed: { path?: string; original?: unknown; replacement?: unknown } = {};
    assert.throws(() => removeTree(backup.directory, (path, stat, removing) => {
        if (removing && stat.isFile() && !observed.path) {
            observed.path = path;
            observed.original = tree(path);
            fs.renameSync(path, moved);
            write(path, replacement);
            observed.replacement = tree(path);
        }
        removalGuard(path, stat, removing);
    }), FileChangedError);
    assert(observed.path, 'the leaf must be replaced after removal sampled it');
    assert.deepEqual(tree(moved), observed.original);
    assert.deepEqual(tree(observed.path), observed.replacement);
});

test('[storage-backup-takeover] keep new takeover evidence and possible historical originals', t => {
    const { configDir, io } = fixture(t);
    const settings = join(configDir, 'settings.json');
    const old = Buffer.from('{"statusLine":{"type":"command","command":"previous"},"separateSetting":1}\r\n');
    const updated = Buffer.from('{"statusLine":{"type":"command","command":"installed"},"separateSetting":1}\n');
    write(settings, old);
    const backupName = 'cli-install-20260101-083000', backupDir = join(configDir, roleRelative('backups', 'legacy'), backupName);
    write(join(backupDir, 'settings.json.before'), old);
    write(join(backupDir, 'metadata.json'), JSON.stringify({ action: 'install', artifacts: [{ path: settings, state: 'before' }] }));
    assert.deepEqual(inspectBackup(configDir, 'legacy:' + backupName).protectedReasons, ['takeover_evidence']);

    claimLayoutRoot(configDir, 'current');
    const id = '4b659d90-42f2-4d6a-83be-efd36a50dd23';
    const takeover = { id, before: sha256(old), after: sha256(updated) };
    const marker = layoutPath(configDir, FILE_RULES['statusline-takeover'].path);
    const retained = io.lock(configDir, () => commit(configDir, 'install', [
        { ...artifact(settings, old), desired: updated },
        { ...artifact(marker, null), desired: jsonBytes({ id }) },
    ], io, true, { statusline_takeover: takeover }));
    assert.equal(basename(retained!), 'cli-install-' + id);
    const row = readBackup(configDir, takeoverBackupId('current', id));
    assert.deepEqual(row.statusLineTakeover, takeover);
    assert.deepEqual(row.protectedReasons, ['takeover_evidence']);
    assert.deepEqual(row.artifacts[0]?.raw, old);
    assert.equal(indexedUninstallEvidence(configDir, io), true);
});

function indexedUninstallEvidence(configDir: string, io: ReturnType<typeof createStorage>): boolean {
    const name = FILE_RULES.binding.path, path = layoutPath(configDir, name);
    const raw = jsonBytes({ owner: 'claude-code-statusline' });
    write(path, raw);
    const directory = io.lock(configDir, () => commit(configDir, 'uninstall', [
        { ...artifact(path, raw, name), desired: null },
    ], io))!;
    return inspectBackup(configDir, 'current:' + basename(directory)).protectedReasons.includes('uninstall_evidence');
}

test('[storage-backup-unowned] keep an unclaimed current recovery directory outside managed entries', t => {
    const { configDir } = fixture(t);
    assert.deepEqual(backupEntries(configDir), { entries: [], other: [], incomplete: false });
    assert.deepEqual(fs.readdirSync(configDir), []);
    const backup = privateBackup(configDir, 'current');
    const before = tree(configDir);
    assert.deepEqual(backupEntries(configDir), { entries: [], other: [dirname(backup.directory)], incomplete: true });
    assert.throws(() => inspectBackup(configDir, backup.id), InvalidBackup);
    assert.deepEqual(tree(configDir), before);
});
