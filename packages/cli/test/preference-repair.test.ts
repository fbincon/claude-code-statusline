import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { renderMessage } from '@fbincon/statusline-core/i18n/messages';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { createStorage, jsonBytes, type Storage } from '../src/config/storage.js';
import { PREFERENCE_ROLES, type PreferenceRole } from '../src/integration/arguments.js';
import { doctor } from '../src/integration/doctor.js';
import { installContext } from '../src/integration/install.js';
import { main } from '../src/main.js';
import { hash, observeTransactions, pending } from '../src/recovery/journal.js';
import { recover } from '../src/recovery/service.js';

const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
const launch = { executable: process.execPath, args: [entry] };
const posix = process.platform !== 'win32';
const damaged = Buffer.from('{"private": "do not print these bytes",');
const disabled = {
    'external-editor': { schema_version: 1, experimental_slash_tui: false },
    'native-editor': { schema_version: 1, native_editor: false },
    collection: { schema_version: 2, native_timing: false, live_metrics: false },
} as const;
const valid = {
    ...disabled,
    collection: { schema_version: 1, live_metrics: true },
    'ui-language': { schema_version: 1, ui_language: 'zh-CN' },
    shortcuts: { schema_version: 1, bindings: { save: 'J' } },
} as const;

function snapshot(directory: string): unknown {
    return fs.readdirSync(directory).sort().map(name => {
        const path = join(directory, name), stat = fs.lstatSync(path);
        return [name, stat.mode, stat.isDirectory() ? snapshot(path) : stat.isSymbolicLink() ? fs.readlinkSync(path) : hash(fs.readFileSync(path))];
    });
}

function fixture(t: TestContext) {
    const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'review & 配置 ')));
    t.after(() => { removeTree(root); assert.equal(fs.existsSync(root), false); });
    const io = createStorage();
    const path = (role: PreferenceRole) => join(root, FILE_RULES[role].path);
    const flags = (role: PreferenceRole) => ['recover', '--config-dir', root, '--repair-preference', role];
    async function run(args: string[], files: Storage = io, language = 'en') {
        let out = '', err = '';
        const status = await main(['--language', language, ...args], {
            launch, installation: { io: files, host: () => assert.fail('unexpected plugin operation') },
            hostVersion: () => assert.fail('unexpected Claude Code detection'),
            stdout: value => { out += value; }, stderr: value => { err += value; },
        });
        return { status, out, err };
    }
    async function preview(role: PreferenceRole, language = 'en') {
        const before = snapshot(root);
        const { status, out, err } = await run([...flags(role), '--dry-run'], io, language);
        assert.equal(status, 0, err);
        assert.equal(err, '');
        assert.deepEqual(snapshot(root), before);
        assert.ok(out.includes(path(role)) && out.includes(join(root, FILE_RULES.backups.path)), out);
        assert.equal(out.includes('do not print these bytes'), false);
        const revision = /--expected-revision ([a-f0-9]{64}) --yes\b/u.exec(out)?.[1];
        assert.ok(revision, out);
        return { args: [...flags(role), '--expected-revision', revision, '--yes'], out };
    }
    return { root, io, path, flags, run, preview };
}

test('recover requires a complete, unambiguous review for the selected role', async t => {
    const f = fixture(t), role = 'native-editor';
    fs.writeFileSync(f.path(role), damaged, { mode: 0o600 });
    const before = snapshot(f.root), { args } = await f.preview(role);
    for (const invalid of [
        f.flags(role), [...f.flags(role), '--yes'], args.slice(0, -1), [...args, '--dry-run'], [...args, '--force'],
        [...args, '--yes'], [...args, '--repair-preference=collection'], [...args, '--config-dir=' + f.root],
        ['recover', '--yes'], ['recover', '--repair-preference=unknown', '--dry-run'],
        ['recover', '--config-dir=', '--repair-preference=native-editor', '--dry-run'],
        ['install', '--config-dir', f.root, '--repair-preference', role, '--dry-run'],
    ]) {
        const result = await f.run(invalid);
        assert.equal(result.status, 2, JSON.stringify(invalid));
        assert.ok(result.err && !result.out);
        assert.deepEqual(snapshot(f.root), before);
    }
    const help = await f.run(['recover', '--help']);
    assert.equal(help.status, 0);
    for (const role of PREFERENCE_ROLES) assert.ok(help.out.includes(role));
    assert.deepEqual(snapshot(f.root), before);
});

test('repair backs up only the selected damaged preference and never opts in or runs a host operation', async t => {
    for (const role of Object.keys(disabled) as Array<keyof typeof disabled>) {
        const f = fixture(t), path = f.path(role), unrelated = join(f.root, 'settings.json');
        fs.writeFileSync(path, damaged, { mode: 0o600 });
        fs.writeFileSync(unrelated, '{ "other": 1 }\r\n', { mode: 0o644 });
        const mode = fs.statSync(unrelated).mode;
        const { args, out } = await f.preview(role);
        assert.ok(out.includes(JSON.stringify(disabled[role], null, 2)), out);
        const result = await f.run(args);
        assert.equal(result.status, 0, result.err);
        assert.deepEqual(JSON.parse(fs.readFileSync(path, 'utf8')), disabled[role]);
        if (posix) assert.equal(fs.statSync(path).mode & 0o777, 0o600);
        const backups = join(f.root, FILE_RULES.backups.path), names = fs.readdirSync(backups);
        assert.equal(names.length, 1);
        const backup = join(backups, names[0]!);
        assert.ok(result.out.includes(backup));
        assert.deepEqual(fs.readFileSync(join(backup, FILE_RULES[role].path + '.before')), damaged);
        assert.equal(fs.readFileSync(unrelated, 'utf8'), '{ "other": 1 }\r\n');
        assert.equal(fs.statSync(unrelated).mode, mode);
        const before = snapshot(f.root);
        assert.equal((await f.run(args)).status, 2, 'a successful repair cannot be replayed');
        assert.deepEqual(snapshot(f.root), before);
        const unchanged = await f.run([...f.flags(role), '--dry-run']);
        assert.equal(unchanged.status, 0);
        assert.doesNotMatch(unchanged.out, /--yes/u);
        assert.deepEqual(snapshot(f.root), before);
    }
});

test('future, linked and oversized files do not produce a replacement or a repair revision', async t => {
    for (const role of PREFERENCE_ROLES) {
        const f = fixture(t), path = f.path(role);
        fs.writeFileSync(path, '{"schema_version":999,"unknown":true}\n', { mode: 0o644 });
        const before = snapshot(f.root), result = await f.run([...f.flags(role), '--dry-run']);
        assert.equal(result.status, 2);
        assert.match(result.err, /newer|upgrade/iu);
        assert.equal(result.out, '');
        assert.deepEqual(snapshot(f.root), before);
        fs.writeFileSync(path, Buffer.alloc(FILE_RULES[role].maxBytes + 1));
        const tooLarge = snapshot(f.root), invalid = await f.run([...f.flags(role), '--dry-run']);
        assert.equal(invalid.status, 2);
        assert.match(invalid.err, /safely inspect/u);
        assert.deepEqual(snapshot(f.root), tooLarge);
        fs.writeFileSync(path, damaged);
        fs.linkSync(path, join(f.root, 'unrelated'));
        const linked = snapshot(f.root);
        assert.equal((await f.run([...f.flags(role), '--dry-run'])).status, 2);
        assert.deepEqual(snapshot(f.root), linked);
    }
});

test('doctor reports each private mode and a reviewed permission repair retains the original formatting and schema', { skip: !posix }, async t => {
    const f = fixture(t);
    for (const role of PREFERENCE_ROLES) {
        fs.writeFileSync(f.path(role), ' ' + JSON.stringify(valid[role]) + '\r\n');
        fs.chmodSync(f.path(role), 0o644);
    }
    const before = snapshot(f.root);
    const rows = doctor(installContext(f.root, launch, null), () => null);
    for (const role of PREFERENCE_ROLES) {
        const level = role === 'ui-language' || role === 'shortcuts' ? 'WARN' : 'ERROR';
        const details = rows.filter(row => row.level === level).map(row => renderMessage(row.message));
        assert.ok(details.some(line => line.includes(f.path(role)) && line.includes('0644') &&
            line.includes('0600') && line.includes('--repair-preference ' + role)), details.join('\n'));
    }
    assert.deepEqual(snapshot(f.root), before);
    for (const role of PREFERENCE_ROLES) {
        const raw = fs.readFileSync(f.path(role)), { args, out } = await f.preview(role, 'zh-CN');
        assert.match(out, /0644.*0600/u);
        assert.ok(!out.includes(JSON.stringify(valid[role])));
        const result = await f.run(args);
        assert.equal(result.status, 0, result.err);
        assert.equal(fs.statSync(f.path(role)).mode & 0o777, 0o600);
        assert.deepEqual(fs.readFileSync(f.path(role)), raw);
    }
});

test('[preference-repair-conflict] stale reviews reject byte, mode, role, directory and file identity changes', async t => {
    const f = fixture(t), role = 'native-editor', target = f.path(role);
    fs.writeFileSync(target, damaged, { mode: 0o600 });
    const { args } = await f.preview(role);
    const other = fixture(t);
    fs.writeFileSync(other.path(role), damaged, { mode: 0o600 });
    fs.writeFileSync(f.path('external-editor'), damaged, { mode: 0o600 });
    const conflict = async (args: string[], io = f.io) => {
        const state = snapshot(other.root);
        const result = await f.run(args, io);
        assert.equal(result.status, 2, result.out);
        assert.match(result.err, /changed.*review/iu);
        assert.deepEqual(snapshot(other.root), state);
    };
    const before = snapshot(f.root);
    await conflict(args.map(arg => arg === role ? 'external-editor' : arg));
    await conflict(args.map(arg => arg === f.root ? other.root : arg));
    assert.deepEqual(snapshot(f.root), before);
    fs.writeFileSync(target, 'other edit');
    await conflict(args);
    assert.equal(fs.readFileSync(target, 'utf8'), 'other edit');
    fs.writeFileSync(target, damaged);
    const original = await f.preview(role);
    fs.renameSync(target, join(f.root, 'original'));
    fs.writeFileSync(target, damaged, { mode: 0o600 });
    await conflict(original.args);
    assert.deepEqual(fs.readFileSync(target), damaged);
    if (posix) {
        const same = await f.preview(role);
        fs.chmodSync(target, 0o640);
        await conflict(same.args);
        assert.equal(fs.statSync(target).mode & 0o777, 0o640);
    }
    const reviewed = await f.preview(role);
    await conflict(reviewed.args, { ...f.io, lock(dir, run) {
        fs.writeFileSync(target, 'edited while waiting');
        return f.io.lock(dir, run);
    } });
    assert.equal(fs.readFileSync(target, 'utf8'), 'edited while waiting');
    assert.equal(fs.existsSync(join(f.root, 'backups')), false);
});

test('the transaction rechecks permission-only repairs immediately before publication', { skip: !posix }, async t => {
    const f = fixture(t), path = f.path('native-editor'), raw = JSON.stringify(valid['native-editor']);
    fs.writeFileSync(path, raw);
    fs.chmodSync(path, 0o644);
    const { args } = await f.preview('native-editor');
    const release = observeTransactions(point => {
        if (point === 'before-write:0') fs.chmodSync(path, 0o640);
    });
    try {
        const result = await f.run(args);
        assert.equal(result.status, 2);
        assert.match(result.err, /changed.*review/iu);
        assert.equal(fs.statSync(path).mode & 0o777, 0o640);
        assert.equal(fs.readFileSync(path, 'utf8'), raw);
        assert.deepEqual(pending(f.root), []);
    } finally { release(); }
});

function interruptRepair(args: string[], point: string): void {
    const journal = new URL('../src/recovery/journal.js', import.meta.url).href;
    const init = `import {observeTransactions} from ${JSON.stringify(journal)};
        observeTransactions((stage, journal) => {
            if (journal.action === 'repair-native-editor' && stage === ${JSON.stringify(point)}) process.exit(77);
        });`;
    const preload = 'data:text/javascript;base64,' + Buffer.from(init).toString('base64');
    const child = spawnSync(process.execPath, ['--import', preload, entry, ...args], { encoding: 'utf8', timeout: 15000 });
    assert.equal(child.status, 77, child.error?.message ?? child.stderr);
}

test('[unpublished-repair] recovery preserves an independent repair after a crash before publication', async t => {
    const desired = jsonBytes(disabled['native-editor']);
    for (const original of posix ? [desired, damaged] : [damaged]) {
        const f = fixture(t), path = f.path('native-editor');
        fs.writeFileSync(path, original, { mode: 0o600 });
        if (posix) fs.chmodSync(path, 0o644);
        const { args } = await f.preview('native-editor');
        interruptRepair(args, 'prepared');
        assert.equal(pending(f.root).length, 1);
        assert.deepEqual(fs.readFileSync(path), original);
        if (!original.equals(desired)) fs.writeFileSync(path, desired);
        if (posix) fs.chmodSync(path, 0o600);
        const before = snapshot(f.root), context = installContext(f.root, launch, null);
        assert.equal(recover(context, true).transactions[0]?.outcome, 'rollback');
        assert.deepEqual(snapshot(f.root), before);
        assert.equal(recover(context).transactions[0]?.outcome, 'rollback');
        assert.deepEqual(fs.readFileSync(path), desired);
        if (posix) assert.equal(fs.statSync(path).mode & 0o777, 0o600);
        assert.deepEqual(pending(f.root), []);
    }
});

test('a process exit after publishing a repair rolls back the original bytes and mode through standard recovery', async t => {
    const f = fixture(t), path = f.path('native-editor');
    fs.writeFileSync(path, damaged, { mode: 0o600 });
    if (posix) fs.chmodSync(path, 0o640);
    const { args, out } = await f.preview('native-editor');
    if (posix) assert.match(out, /0640.*0600/u);
    assert.match(out, /"native_editor": false/u);
    interruptRepair(args, 'applied:0');
    assert.equal(pending(f.root).length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(path, 'utf8')), disabled['native-editor']);
    const before = snapshot(f.root);
    const blocked = await f.run([...f.flags('native-editor'), '--dry-run']);
    assert.equal(blocked.status, 2);
    assert.match(blocked.err, /recover/u);
    const context = installContext(f.root, launch, null);
    assert.equal(recover(context, true).transactions[0]?.outcome, 'rollback');
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(recover(context).transactions[0]?.outcome, 'rollback');
    assert.deepEqual(fs.readFileSync(path), damaged);
    if (posix) assert.equal(fs.statSync(path).mode & 0o777, 0o640);
    assert.deepEqual(pending(f.root), []);
});

test('repair refuses an occupied backup location before creating a lock or issuing a confirmation', async t => {
    for (const occupied of ['backups', FILE_RULES.backups.path]) {
        const f = fixture(t), path = f.path('collection');
        fs.writeFileSync(path, damaged, { mode: 0o600 });
        if (occupied !== 'backups') fs.mkdirSync(join(f.root, 'backups'));
        fs.writeFileSync(join(f.root, occupied), 'preserve');
        const before = snapshot(f.root);
        const result = await f.run([...f.flags('collection'), '--dry-run']);
        assert.equal(result.status, 2);
        assert.equal(result.out, '');
        assert.match(result.err, /backup/u);
        assert.deepEqual(snapshot(f.root), before);
    }
});

test('a late edit after staging blocks rename and leaves no temporary file or pending rollback', async t => {
    const f = fixture(t), path = f.path('collection');
    fs.writeFileSync(path, damaged, { mode: 0o600 });
    const { args } = await f.preview('collection'), newer = '{"schema_version":7,"future":true}';
    const { atomicWrite } = await import('@fbincon/statusline-platform/files');
    let staged = false;
    const result = await f.run(args, { ...f.io, write(target, bytes, guard) {
        assert.equal(target, path);
        assert.ok(guard);
        atomicWrite(target, bytes, stage => {
            if (stage !== 'before-replace') return;
            staged = true;
            fs.writeFileSync(target, newer);
        }, true, guard);
    } });
    assert.equal(staged, true);
    assert.equal(result.status, 2);
    assert.match(result.err, /changed.*review/iu);
    assert.equal(fs.readFileSync(path, 'utf8'), newer);
    assert.deepEqual(pending(f.root), []);
    assert.equal(fs.readdirSync(f.root).some(entry => entry.endsWith('.tmp')), false);
});

test('committed permission-only repair cannot be confirmed after the original mode reappears', { skip: !posix }, async t => {
    const f = fixture(t), path = f.path('collection'), raw = JSON.stringify(valid.collection);
    fs.writeFileSync(path, raw);
    fs.chmodSync(path, 0o644);
    const { args } = await f.preview('collection');
    const release = observeTransactions(stage => {
        if (stage === 'committed') throw new Error('interrupted before journal cleanup');
    });
    try { assert.equal((await f.run(args)).status, 2); }
    finally { release(); }
    assert.equal(fs.statSync(path).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(path, 'utf8'), raw);
    assert.equal(pending(f.root).length, 1);
    fs.chmodSync(path, 0o644);
    const before = snapshot(f.root), context = installContext(f.root, launch, null);
    for (const dryRun of [true, false]) {
        assert.throws(() => recover(context, dryRun), /permissions changed/u);
        assert.deepEqual(snapshot(f.root), before);
    }
    fs.chmodSync(path, 0o600);
    assert.equal(recover(context).transactions[0]?.outcome, 'committed');
    assert.deepEqual(pending(f.root), []);
});

test('doctor checks effective runtime and cache paths, reports private mode drift and leaves shared roots alone', t => {
    const f = fixture(t), runtime = join(f.root, 'other root'), state = join(f.root, 'statusline_runtime');
    const sessions = join(f.root, 'sessions are inputs');
    const previous = { runtime: process.env.CLAUDE_STATUSLINE_RUNTIME_DIR, sessions: process.env.CLAUDE_STATUSLINE_SESSIONS_DIR };
    t.after(() => {
        if (previous.runtime === undefined) delete process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
        else process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = previous.runtime;
        if (previous.sessions === undefined) delete process.env.CLAUDE_STATUSLINE_SESSIONS_DIR;
        else process.env.CLAUDE_STATUSLINE_SESSIONS_DIR = previous.sessions;
    });
    process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = runtime;
    process.env.CLAUDE_STATUSLINE_SESSIONS_DIR = sessions;
    fs.mkdirSync(state);
    if (posix) fs.chmodSync(state, 0o755);
    fs.writeFileSync(sessions, 'unrelated');
    const inspect = () => {
        const before = snapshot(f.root);
        const rows = doctor(installContext(f.root, launch, null), () => null);
        assert.deepEqual(snapshot(f.root), before);
        return rows.flatMap(row => typeof row.message === 'string' ? [] : [{ level: row.level, ...row.message }]);
    };
    const missing = inspect();
    assert.ok(missing.some(row => row.key === 'doctor.directory_missing' && row.params.path === runtime));
    if (posix) assert.ok(missing.some(row => row.key === 'doctor.private_directory_mode' && row.params.path === state &&
        row.params.mode === '0755' && row.level === 'WARN'));
    fs.writeFileSync(runtime, 'not a directory');
    assert.ok(inspect().some(row => row.level === 'ERROR' && row.key === 'doctor.directory_failed' && row.params.path === runtime));
    fs.unlinkSync(runtime);
    fs.mkdirSync(runtime);
    const git = join(runtime, FILE_RULES['git-cache'].path), usage = join(runtime, FILE_RULES.usage.path);
    fs.mkdirSync(git, { mode: 0o700 });
    fs.writeFileSync(usage, 'not a directory');
    if (posix) fs.chmodSync(runtime, 0o755);
    const rows = inspect();
    assert.ok(rows.some(row => row.key === 'doctor.directory_probe' && row.params.path === git));
    assert.ok(rows.some(row => row.level === 'ERROR' && row.params.path === usage));
    assert.ok(rows.every(row => row.params.path !== sessions));
    assert.ok(!rows.some(row => row.key === 'doctor.private_directory_mode' && row.params.path === runtime));
});
