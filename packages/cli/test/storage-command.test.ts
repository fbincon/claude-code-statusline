import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { PROTOCOL_VERSION, type Operation, type StorageEntry, type StorageInventory } from '@fbincon/statusline-core/contracts/ui';
import { parseResponse, requestText } from '@fbincon/statusline-core/editor/backend';
import { storageAge, storageBytes, storageText } from '@fbincon/statusline-core/editor/storage-format';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { ConfigurationService } from '../src/config/service.js';
import { rolePath } from '../src/config/layout.js';
import { artifact, jsonBytes } from '../src/config/storage.js';
import { ConfigurationProtocol } from '../src/ui/protocol.js';
import { main } from '../src/main.js';

function fixture(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'storage CLI 空间 $& ')));
    t.after(() => {
        removeTree(root);
        assert.equal(existsSync(root), false);
    });
    const configDir = join(root, 'Claude settings');
    const launch = { executable: process.execPath, args: [join(root, 'statusline.js')] };
    const context = { configDir, launch, hostVersion: () => [2, 1, 332] };
    const service = new ConfigurationService(context);
    const protocol = new ConfigurationProtocol(service);
    const run = async (args: string[], status = 0) => {
        let stdout = '', stderr = '';
        const exitCode = await main(args, { ...context, stdout: s => stdout += s, stderr: s => stderr += s,
            stdin() { throw new Error('Storage commands must not read stdin'); } });
        assert.equal(exitCode, status, stderr + stdout);
        assert.equal(stderr, '');
        assert(stdout.endsWith('\n'));
        return stdout;
    };
    const json = async (args: string[], status = 0) => {
        const raw = await run([...args, '--json'], status);
        assert.equal(raw.indexOf('\n'), raw.length - 1);
        return JSON.parse(raw);
    };
    function send<O extends Operation>(operation: O, payload: unknown) {
        const { status, response } = protocol.handle(requestText(operation, payload), error => assert.fail(String(error)));
        return parseResponse(operation, { exitCode: status, stdout: JSON.stringify(response), stderr: '' });
    }
    function backup() {
        mkdirSync(configDir, { mode: 0o700 });
        const target = rolePath(configDir, 'display');
        const original = jsonBytes(storageDisplay({ ...defaultDisplay(), use_colors: false }));
        const current = jsonBytes(storageDisplay({ ...defaultDisplay(), use_colors: true }));
        writeFileSync(target, current, { mode: 0o600 });
        const path = service.io.lock(configDir, () => service.io.backup(configDir, 'config-save',
            [artifact(target, original, FILE_RULES.display.path)]));
        return { target, path, original, current, id: 'legacy:' + basename(path) };
    }
    return { root, configDir, json, run, send, backup, protocol };
}

function files(path: string): unknown[] {
    const stat = lstatSync(path);
    if (!stat.isDirectory()) return [stat.mode, readFileSync(path)];
    return [stat.mode, readdirSync(path).sort().map(name => [name, files(join(path, name))])];
}

test('[storage-cli-refusal] storage inventory and invalid requests do not initialize a fresh installation', async t => {
    const { root, configDir, json, send, run } = fixture(t);
    const inventory = await json(['storage', '--config-dir=' + configDir]);
    assert.deepEqual(inventory.rows, []);
    assert.deepEqual(inventory.recovery, []);
    assert.equal(inventory.total_bytes, 0);
    assert.deepEqual(send('storage_inventory', { prefix: null, offset: 0 }), inventory);
    const rev = 'a'.repeat(64);
    for (const args of [
        ['--config-dir', ''], ['--config-dir', configDir, '--config-dir=other'], ['--prefix= '],
        ['--offset', '-1'], ['--offset', '0', '--id', 'cache-a'], ['--offset=3.2'], ['--offset', '9007199254740992'],
        ['--id', '../outside'], ['--id', 'selected', '--id=another'], ['--apply'], ['restore', 'abc'],
        ['restore', 'abc', '--dry-run', '--prefix', root], ['restore', 'abc', '--apply'],
        ['cleanup', 'abc', '--apply', '--dry-run', '--expected-revision', rev],
        ['cleanup', 'abc', '--dry-run', '--expected-revision', rev],
        ['cleanup', 'abc', '--expected-revision', rev], ['cleanup', 'abc', '--apply', '--expected-revision', 'short'],
    ]) {
        assert.equal((await json(['storage', ...args], 2)).error.code, 'invalid_request', args.join(' '));
    }
    assert.equal((await json(['--language=unknown', 'storage'], 2)).error.code, 'invalid_request');
    assert.match(await run(['--language=zh-CN', 'storage', '--help']), /storage restore ID.*--dry-run/u);
    assert.deepEqual(readdirSync(root), []);
});

test('[storage-editor-review] CLI and editor reviews share a revision and cannot restore or delete a stale selection', async t => {
    const f = fixture(t);
    const { current, original, target, id, path } = f.backup();
    const before = files(f.configDir);
    const inventory: StorageInventory = await f.json(['storage', '--id', id]);
    const row = inventory.rows[0]!;
    assert(row.restorable && row.removable);
    assert.deepEqual(row, await f.json(['storage', 'cleanup', id, '--dry-run']));
    assert.deepEqual(f.send('storage_inventory', { prefix: null, offset: 0, id }), inventory);
    const plan = f.send('backup_review', { id });
    const args = ['storage', 'restore', id, '--config-dir', f.configDir];
    assert.deepEqual(await f.json([...args, '--dry-run']), plan);
    assert.match(await f.run(['--language', 'zh-CN', ...args, '--dry-run']), /还原审阅.*\n.*\.before/u);
    assert.deepEqual(files(f.configDir), before);
    const apply = [...args, '--apply', '--expected-revision', plan.revision];
    writeFileSync(target, Buffer.concat([current, Buffer.from(' ')]));
    const afterEdit = files(f.configDir);
    assert.equal((await f.json(apply, 2)).error.code, 'configuration_conflict');
    assert.throws(() => f.send('backup_restore', { id, revision: plan.revision }), { code: 'configuration_conflict' });
    assert.deepEqual(files(f.configDir), afterEdit);
    const renewed = await f.json([...args, '--dry-run']);
    const result = f.send('backup_restore', { id, revision: renewed.revision });
    assert(result.changed && result.backup_dir && existsSync(result.backup_dir));
    assert.deepEqual(readFileSync(target), original);
    const fresh = f.send('storage_inventory', { prefix: null, offset: 0, id }).rows[0]!;
    const clean = ['storage', '--config-dir=' + f.configDir, 'cleanup', id, '--apply', '--expected-revision', fresh.revision];
    assert.deepEqual(await f.json(clean), { version: 1, action: 'cleanup', id, changed: true, backup_dir: null });
    assert(!existsSync(path));
    const after = files(f.configDir);
    assert.equal((await f.json(clean, 2)).error.code, 'configuration_conflict');
    assert.deepEqual(files(f.configDir), after);
});

test('editor storage payloads require the precise ID, selection and review fields', t => {
    const f = fixture(t);
    const { id } = f.backup();
    const before = files(f.configDir);
    const row = f.send('storage_inventory', { prefix: null, offset: 0, id }).rows[0]!;
    for (const [operation, payload] of [
        ['storage_inventory', { prefix: null, offset: true }],
        ['storage_inventory', { prefix: null, offset: 1, id }],
        ['storage_inventory', { prefix: null, offset: -1 }],
        ['storage_inventory', { prefix: '  ', offset: 0 }],
        ['storage_inventory', { prefix: null, offset: 0, id: null }],
        ['backup_review', { id: row.path }],
        ['backup_restore', { id, revision: row.revision, target: row.path }],
        ['storage_cleanup', { id, prefix: null, revision: null }],
        ['storage_cleanup', { id, prefix: null, revision: row.revision, ids: [id] }],
    ] as const) assert.throws(() => f.send(operation, payload), { code: 'invalid_request' });
    const old = f.protocol.handle(JSON.stringify({ protocol_version: PROTOCOL_VERSION - 1, operation: 'storage_cleanup',
        payload: { id, prefix: null, revision: row.revision } }));
    assert.equal(old.status, 2);
    assert.deepEqual(files(f.configDir), before);
    assert(f.send('storage_cleanup', { id, prefix: null, revision: row.revision }).changed);
    assert(!existsSync(row.path));
});

test('a malformed storage result cannot become an editor confirmation', t => {
    const f = fixture(t);
    const { id } = f.backup();
    const inventory = f.send('storage_inventory', { prefix: null, offset: 0, id });
    const parse = (value: unknown) => parseResponse('storage_inventory', { exitCode: 0,
        stdout: JSON.stringify({ protocol_version: PROTOCOL_VERSION, result: value }), stderr: '' });
    for (const changes of [
        { kind: 'unknown', removable: true }, { revision: '' }, { bytes: -1 }, { reasons: ['pending'], removable: true },
        { id: '../other' }, { path: 'a\0b' }, { restorable: true, kind: 'cache' }, { command: 'extra' },
    ]) assert.throws(() => parse({ ...inventory, rows: [{ ...inventory.rows[0], ...changes }] }));
    assert.throws(() => parse({ ...inventory, reclaimable_bytes: inventory.total_bytes + 1 }));
    assert.throws(() => parse({ ...inventory, rows: [...inventory.rows, ...inventory.rows], total: 2 }));
});

test('storage reports retain exact unknown filenames in JSON and escape terminal controls in text', async t => {
    const f = fixture(t);
    const { path } = f.backup();
    const name = process.platform === 'win32' ? 'user-\u202efile' : 'user\x1b[31m\nfile';
    const unknown = join(path, '..', name);
    writeFileSync(unknown, 'user');
    const rows = f.send('storage_inventory', { prefix: null, offset: 0 }).rows;
    const item = rows.find(row => row.path === unknown) as StorageEntry;
    assert(item && !item.removable && !item.restorable);
    const raw = await f.run(['storage']);
    assert(!raw.includes(name));
    assert(raw.includes(storageText(name)));
    assert.deepEqual(readFileSync(unknown, 'utf8'), 'user');
    assert.equal(storageBytes(0, 'en'), '0 B');
    assert.equal(storageBytes(1024, 'en'), '1.0 KiB');
    assert.equal(storageBytes(null, 'en'), 'Unknown');
    assert.equal(storageAge('2026-12-25T00:00:00Z', 'en', Date.parse('2026-12-26T01:00:00Z')), '1 d');
});
