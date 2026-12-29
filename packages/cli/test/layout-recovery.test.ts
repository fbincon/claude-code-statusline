import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FILE_RULES, modCachePath, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { withLock } from '@fbincon/statusline-platform/files';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { UnconfirmedOperation } from '@fbincon/statusline-platform/plugin-host';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { duringMigration, layoutPath, withLayout } from '../src/config/layout.js';
import { createStorage } from '../src/config/storage.js';
import { NATIVE, OWNER, OWNER_FILE, type Host, type InstallContext } from '../src/integration/model.js';
import { commit } from '../src/recovery/files.js';
import {
    assertClear, base, complete, hash, journalLayout, journalPath, observeTransactions, pending, persist,
    readJournal, RecoveryRequired, type FileJournal,
} from '../src/recovery/journal.js';
import { trackedHost } from '../src/recovery/official.js';
import { recover, recoverOfficialStage } from '../src/recovery/service.js';

const noHost = () => { throw new Error('Unexpected official host operation'); };

function fixture(t: TestContext, host: () => Host = noHost): InstallContext {
    const configDir = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'statusline layout 空间 & ')));
    t.after(() => {
        removeTree(configDir);
        assert.equal(fs.existsSync(configDir), false);
    });
    return { configDir, launch: { executable: process.execPath, args: [] }, version: null, io: createStorage(), host };
}

function write(path: string, content: Buffer | string): void {
    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path, content, { mode: 0o600 });
}

function tree(dir: string): unknown {
    return fs.readdirSync(dir).sort().map(name => {
        const path = join(dir, name), stat = fs.lstatSync(path);
        return [name, stat.mode, stat.isDirectory() ? tree(path) : fs.readFileSync(path)];
    });
}

function checkpoint(dir: string, initial: Buffer, published: Buffer): FileJournal {
    const legacy = roleRelative('display', 'legacy'), path = join(dir, legacy), io = createStorage();
    const backup = io.backup(dir, 'install', [{ name: legacy, path, raw: initial }]);
    write(path, published);
    const relativeBackup = roleRelative('backups', 'legacy') + '/' + basename(backup);
    const journal: FileJournal = {
        ...base(dir, 'install', 'files'), kind: 'files', backup: relativeBackup, phase: 'applying', progress: 1,
        entries: [{ path: legacy, snapshot: relativeBackup + '/' + legacy + '.before',
            before: hash(initial), after: hash(published), mode: process.platform === 'win32' ? null : 0o600 }],
    };
    persist(journal);
    return journal;
}

test('[layout-recovery-history] the active layout still discovers and restores a legacy v1 journal', t => {
    const context = fixture(t), dir = context.configDir;
    const initial = Buffer.from('historical display\n'), published = Buffer.from('partial legacy publication\n');
    const journal = checkpoint(dir, initial, published), legacyPath = join(dir, roleRelative('display', 'legacy'));
    assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(journalPath(journal), 'utf8')), 'layout'), false);
    claimLayoutRoot(dir, 'current');
    const activePath = join(dir, roleRelative('display', 'current')), current = Buffer.from('current display\n');
    write(activePath, current);
    assert.throws(() => assertClear(dir), RecoveryRequired);

    const reviewed = tree(dir);
    assert.equal(recover(context, true).transactions[0]?.outcome, 'rollback');
    assert.deepEqual(tree(dir), reviewed);
    const legacyLock = join(dir, roleRelative('config-lock', 'legacy'));
    const guarded: InstallContext = { ...context, io: {
        ...context.io,
        lock(directory, action) {
            assert.throws(() => withLock(legacyLock, () => undefined, true), /Recursive acquisition/u);
            return context.io.lock(directory, action);
        },
    } };
    assert.equal(recover(guarded).transactions[0]?.outcome, 'rollback');
    assert.deepEqual(pending(dir), []);
    assert.deepEqual(fs.readFileSync(legacyPath), initial);
    assert.deepEqual(fs.readFileSync(activePath), current);
    assert.deepEqual(fs.readFileSync(join(dir, journal.entries[0]!.snapshot!)), initial);
    if (process.platform !== 'win32') assert.equal(fs.lstatSync(legacyPath).mode & 0o777, 0o600);
});

test('[layout-recovery-current] a committed transaction clears its current journal and keeps its current backup', t => {
    const context = fixture(t), dir = context.configDir;
    claimLayoutRoot(dir, 'current');
    const path = layoutPath(dir, FILE_RULES.display.path), raw = Buffer.from('previous\n'), desired = Buffer.from('applied\n');
    write(path, raw);
    const stop = observeTransactions(stage => {
        if (stage === 'committed') throw new Error('interrupted after the commit checkpoint');
    });
    try {
        assert.throws(() => context.io.lock(dir, () => commit(dir, 'layout-test',
            [{ name: FILE_RULES.display.path, path, raw, desired }], context.io)), /recovery verification/u);
    } finally { stop(); }
    const [file] = pending(dir);
    assert.ok(file);
    assert.equal(dirname(file), join(dir, roleRelative('transactions', 'current')));
    const journal = readJournal(dir, file);
    assert.equal(journalLayout(journal), 'current');
    assert.strictEqual(journal.kind, 'files');
    const snapshot = journal.entries[0]?.snapshot;
    assert.ok(snapshot?.startsWith(roleRelative('backups', 'current') + '/'));
    const before = tree(dir);
    assert.equal(recover(context, true).transactions[0]?.outcome, 'committed');
    assert.deepEqual(tree(dir), before);
    assert.equal(recover(context).transactions[0]?.outcome, 'committed');
    assert.deepEqual(pending(dir), []);
    assert.deepEqual(fs.readFileSync(path), desired);
    assert.deepEqual(fs.readFileSync(join(dir, snapshot!)), raw);
});

test('[layout-recovery-target] a legacy journal cannot restore a file in the current layout', t => {
    const context = fixture(t), dir = context.configDir;
    const journal = checkpoint(dir, Buffer.from('before'), Buffer.from('after'));
    claimLayoutRoot(dir, 'current');
    const current = roleRelative('display', 'current');
    write(join(dir, current), 'after');
    const [entry] = journal.entries;
    persist({ ...journal, entries: [{ ...entry!, path: current }] });
    const state = tree(dir);
    assert.throws(() => recover(context, true), /Invalid file recovery entry/u);
    assert.deepEqual(tree(dir), state);

    const otherBackup = roleRelative('backups', 'current') + '/' + basename(journal.backup!);
    persist({ ...journal, backup: otherBackup, entries: [{ ...entry!, snapshot: otherBackup + '/' + FILE_RULES.display.path + '.before' }] });
    const foreignSnapshot = tree(dir);
    assert.throws(() => recover(context, true), /Invalid file recovery checkpoint/u);
    assert.deepEqual(tree(dir), foreignSnapshot);

    // A caller holding a pre-cutover file target cannot publish it as a new transaction.
    complete(journal);
    const path = join(dir, roleRelative('display', 'legacy'));
    // Establish the lock file before taking the snapshot. Windows prevents
    // byte reads of that file while the transaction holds the lock.
    context.io.lock(dir, () => {});
    const before = tree(dir);
    context.io.lock(dir, () => {
        assert.throws(() => commit(dir, 'outdated-layout', [{ name: FILE_RULES.display.path,
            path, raw: Buffer.from('after'), desired: Buffer.from('wrong layout') }], context.io),
        /active layout changed/u);
        assert.deepEqual(pending(dir), []);
    });
    assert.deepEqual(tree(dir), before);
});

test('[layout-recovery-official] registration recovery observes the checkpointed source without reissuing the operation', t => {
    for (const operation of ['applied', 'not-applied', 'unexpected enablement'] as const) {
        let mutations = 0;
        const markets: Record<string, unknown>[] = [], plugins: Record<string, unknown>[] = [];
        const host: Host = {
            listing: () => [markets, plugins],
            run(args) {
                if (args[0] === 'configure') return { inputs: { backendVersion: '3.18.0' } };
                mutations++;
                assert.deepEqual(args.slice(0, 2), ['marketplace', 'add']);
                if (operation !== 'not-applied') markets[0]!.path = args[2];
                if (operation === 'unexpected enablement') plugins[0]!.enabled = true;
                throw new UnconfirmedOperation('test interrupted during marketplace registration');
            },
        };
        const context = fixture(t, () => host), dir = context.configDir;
        claimLayoutRoot(dir, 'legacy');
        const source = join(dir, roleRelative('native-mod', 'current'));
        const previous = join(dir, roleRelative('native-mod', 'legacy'));
        const version = '3.18.0', cache = join(dir, modCachePath(NATIVE), version);
        const marketplace = '.claude-plugin/marketplace.json', pluginManifest = '.claude-plugin/plugin.json';
        const manifest = Buffer.from('{}\n'), pluginResource = 'plugins/' + NATIVE.name + '/' + pluginManifest;
        for (const root of [previous, source]) {
            write(join(root, marketplace), manifest);
            write(join(root, pluginResource), manifest);
            write(join(root, OWNER_FILE), JSON.stringify({
                owner: OWNER, schema_version: 1, backend_version: version, protocol_version: NATIVE.protocol,
                mod_version: version, suspended: false, cache_inventories: [],
                files: { [marketplace]: hash(manifest), [pluginResource]: hash(manifest) },
            }));
        }
        write(join(cache, pluginManifest), manifest);
        markets.push({ name: NATIVE.marketplace, path: previous, source: 'directory' });
        plugins.push({ id: NATIVE.plugin, scope: 'user', version, installPath: cache, enabled: false });
        const adminLock = layoutPath(dir, FILE_RULES['admin-lock'].path);
        withLock(adminLock, () => duringMigration(dir, () => withLayout(dir, 'current', () => {
            const tracked = trackedHost(context, NATIVE, host, { migrationFrom: 'legacy' });
            assert.throws(() => tracked.run(['marketplace', 'add', source]), /test interrupted/u);
        })));

        const [file] = pending(dir);
        assert.ok(file);
        assert.equal(journalLayout(readJournal(dir, file)), 'current');
        assert.equal(mutations, 1);
        const state = tree(dir);
        if (operation === 'unexpected enablement') {
            assert.throws(() => recoverOfficialStage(context, true), /ambiguous/u);
            assert.throws(() => withLock(adminLock, () => duringMigration(dir, () => recoverOfficialStage(context))), /ambiguous/u);
            assert.deepEqual(tree(dir), state);
            assert.deepEqual(pending(dir), [file]);
        }
        else {
            const outcome = operation === 'applied' ? 'confirmed' : 'not-applied';
            assert.equal(recoverOfficialStage(context, true).transactions[0]?.outcome, outcome);
            assert.deepEqual(tree(dir), state);
            const result = withLock(adminLock, () => duringMigration(dir, () => recoverOfficialStage(context)));
            assert.equal(result.transactions[0]?.outcome, outcome);
            assert.deepEqual(pending(dir), []);
            assert.equal(plugins[0]?.enabled, false);
        }
        assert.equal(mutations, 1);
    }
});
