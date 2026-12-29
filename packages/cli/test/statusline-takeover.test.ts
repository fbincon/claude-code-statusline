import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FILE_RULES, roleRelative, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { layoutOf, rolePath } from '../src/config/layout.js';
import { ConfigurationService, draft } from '../src/config/service.js';
import { createStorage, jsonBytes } from '../src/config/storage.js';
import { install, installContext, uninstall } from '../src/integration/install.js';
import { NATIVE } from '../src/integration/model.js';
import { stage } from '../src/integration/mods.js';
import { main } from '../src/main.js';
import { loadMigration } from '../src/migration/journal.js';
import { readBackup, takeoverBackupId } from '../src/recovery/backups.js';
import { observeTransactions, pending } from '../src/recovery/journal.js';

const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
const launch = { executable: process.execPath, args: [entry] };
const original = { type: 'command', command: 'previous-example --label "项目 $ data"', padding: 4,
    refreshInterval: 13, custom: { keep: ['a', 'b'] } };
const later = { type: 'command', command: 'new-example', padding: 8 };

function bytes(path: string) { return readFileSync(path); }

function snapshot(path: string): unknown {
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry) return null;
    const mode = process.platform === 'win32' ? null : entry.mode & 0o777;
    if (entry.isFile()) return { mode, raw: bytes(path) };
    assert(entry.isDirectory(), path);
    return { mode, entries: readdirSync(path).sort().map(name => [name, snapshot(join(path, name))]) };
}

function fixture(t: TestContext, layout: Layout = 'current') {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'statusline-original-')));
    t.after(() => {
        removeTree(root);
        assert.equal(existsSync(root), false);
    });
    const configDir = join(root, '配置 $ root');
    const context = installContext(configDir, launch, null, createStorage(), () => ({
        listing() { return assert.fail('no official host inventory expected'); },
        run() { return assert.fail('no official host operation expected'); },
    }));
    claimLayoutRoot(configDir, layout);
    const settingsPath = join(configDir, 'settings.json');
    const userFile = join(configDir, 'other settings.txt');
    writeFileSync(userFile, 'retained unrelated file\n', { mode: 0o600 });
    const read = () => JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
    const write = (patch: Record<string, unknown>) => {
        const current = existsSync(settingsPath) ? read() : {};
        writeFileSync(settingsPath, jsonBytes({ ...current, ...patch }), { mode: 0o600 });
    };
    const marker = () => rolePath(configDir, 'statusline-takeover');
    const takeOver = () => {
        write({ statusLine: original, theme: 'light', permissions: { allow: ['Read'] } });
        const initial = snapshot(configDir);
        const reviewed = install(context, { force: true, dryRun: true });
        assert.deepEqual(snapshot(configDir), initial);
        assert.equal(existsSync(marker()), false);
        const result = install(context, { force: true, expectedRevision: reviewed.review.revision });
        assert(!result.failed, JSON.stringify(result));
        assert(result.backupDir);
        assert(existsSync(marker()));
        assert.equal((read().statusLine as typeof original).command, commandFor(launch, 'render'));
        const record = JSON.parse(readFileSync(marker(), 'utf8'));
        const backup = readBackup(configDir, takeoverBackupId(layout, record.id));
        assert.equal(backup.directory, result.backupDir);
        assert(backup.protectedReasons.includes('takeover_evidence'));
        assert.equal(backup.statuslineTakeover?.id, record.id);
        return backup.directory;
    };
    const review = () => {
        const result = uninstall(context, { restoreStatusLine: true, dryRun: true });
        assert(result.review.statusLineRestoration);
        return result.review;
    };
    const apply = (expectedRevision: string) => uninstall(context, { restoreStatusLine: true, expectedRevision });
    async function cli(args: string[]) {
        let stdout = '', stderr = '';
        const status = await main(['--language', 'en', 'uninstall', '--config-dir', configDir, ...args], {
            launch, hostVersion() { return assert.fail('takeover review must work without version detection'); },
            installation: context, stdout: value => { stdout += value; }, stderr: value => { stderr += value; },
        });
        return { status, stdout, stderr };
    }
    function migrate(flags: string[], status = 0, preload?: string) {
        const skipped = new Set(['CLAUDE_CONFIG_DIR', 'CLAUDE_STATUSLINE_RUNTIME_DIR', 'CLAUDE_STATUSLINE_SESSIONS_DIR', 'PATH']);
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !skipped.has(name.toUpperCase())));
        const child = spawnSync(process.execPath, [
            ...(preload ? ['--import', preload] : []), entry, '--language', 'en', 'migrate', '--config-dir', configDir, '--json', ...flags,
        ], {
            cwd: root, env: { ...env, PATH: '', CLAUDE_STATUSLINE_RUNTIME_DIR: '', CLAUDE_STATUSLINE_SESSIONS_DIR: join(root, 'sessions') },
            encoding: 'utf8', windowsHide: true, timeout: 20000,
        });
        assert.ifError(child.error);
        assert.equal(child.status, status, child.stderr + child.stdout);
        return status === 0 ? JSON.parse(child.stdout) as { expected_revision: string } : null;
    }
    return { configDir, settingsPath, userFile, context, read, write, marker, takeOver, review, apply, cli, migrate };
}

test('[takeover-restore] CLI reviews and restores the previous field while disconnecting owned integration', async t => {
    const f = fixture(t);
    const backup = f.takeOver();
    const originalSnapshot = snapshot(backup);
    const userFileState = snapshot(f.userFile);
    f.write({
        theme: 'dark', permissions: { deny: ['Write'] },
        hooks: { Stop: [{ hooks: [{ type: 'command', command: 'unrelated-example' }] }] },
        subagentStatusLine: later,
    });
    const selected = snapshot(f.configDir);
    assert.equal((await f.cli(['--restore-statusline'])).status, 2);
    const preview = await f.cli(['--restore-statusline', '--dry-run']);
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /Previous statusLine.*previous-example/u);
    assert(preview.stdout.includes(backup));
    const revision = /Reviewed revision · ([0-9a-f]{64})/u.exec(preview.stdout)?.[1];
    assert(revision);
    assert.deepEqual(snapshot(f.configDir), selected, 'previews and argument errors preserve bytes and modes');
    const result = await f.cli(['--restore-statusline', '--expected-revision', revision]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Restored the reviewed statusLine/u);
    assert.deepEqual(f.read(), {
        statusLine: original, theme: 'dark', permissions: { deny: ['Write'] },
        hooks: { Stop: [{ hooks: [{ type: 'command', command: 'unrelated-example' }] }] },
        subagentStatusLine: later,
    });
    assert.equal(existsSync(f.marker()), false);
    assert.equal(existsSync(rolePath(f.configDir, 'binding')), false);
    assert.deepEqual(snapshot(f.userFile), userFileState);
    assert.deepEqual(snapshot(backup), originalSnapshot);
    assert.throws(() => f.apply(revision), { key: 'install.takeover.missing' });
});

test('[takeover-conflict] stale reviews and later third-party statusLine edits are refused without writes', t => {
    const f = fixture(t);
    f.takeOver();
    const old = f.review();
    f.write({ theme: 'dark' });
    const changed = snapshot(f.configDir);
    assert.throws(() => f.apply(old.revision), { code: 'configuration_conflict' });
    assert.deepEqual(snapshot(f.configDir), changed);
    const current = f.review();
    const owned = f.read().statusLine as typeof original;
    for (const statusLine of [{ ...owned, padding: 7 }, later]) {
        f.write({ statusLine });
        const thirdParty = snapshot(f.configDir);
        assert.throws(() => f.review(), { key: 'install.takeover.conflict' });
        assert.throws(() => f.apply(current.revision), { key: 'install.takeover.conflict' });
        assert.deepEqual(snapshot(f.configDir), thirdParty);
    }
});

test('reinstallation and product settings changes keep the valid original takeover', t => {
    const f = fixture(t);
    const backup = f.takeOver();
    const firstMarker = bytes(f.marker());
    assert(!install(f.context, { force: true }).failed);
    assert.deepEqual(bytes(f.marker()), firstMarker);
    const service = new ConfigurationService({ configDir: f.configDir, launch, hostVersion: () => null });
    const current = service.read();
    const candidate = draft(current);
    candidate.host.padding = 9;
    service.apply(candidate, current.revision);
    assert.notDeepEqual(bytes(f.marker()), firstMarker);
    assert.equal((f.read().statusLine as typeof original).padding, 9);
    const reviewed = f.review();
    assert.equal(reviewed.statusLineRestoration?.backup, backup);
    assert(!f.apply(reviewed.revision).failed);
    assert.deepEqual(f.read().statusLine, original);
});

test('[takeover-migration] legacy and current layout switches retain a selected original archive', t => {
    const f = fixture(t, 'legacy');
    const backup = f.takeOver();
    const marker = snapshot(f.marker());
    const legacyRevision = f.review().revision;
    for (const layout of ['current', 'legacy', 'current'] as const) {
        const preview = f.migrate(['--to', layout, '--dry-run']);
        assert(preview);
        f.migrate(['--to', layout, '--expected-revision', preview.expected_revision, '--yes']);
        assert.equal(layoutOf(f.configDir), layout);
        assert.deepEqual(snapshot(f.marker()), marker);
        assert.equal(f.review().statusLineRestoration?.backup, backup);
        assert(existsSync(join(backup, 'settings.json.before')));
    }
    assert.throws(() => f.apply(legacyRevision), { code: 'configuration_conflict' });
    const reviewed = f.review();
    assert(!f.apply(reviewed.revision).failed);
    assert.deepEqual(f.read().statusLine, original);
    assert(!existsSync(join(f.configDir, roleRelative('statusline-takeover', 'current'))));
});

test('an interrupted migration with no takeover role uses the historical inventory on resume', t => {
    const f = fixture(t, 'legacy');
    assert(!install(f.context).failed);
    const preview = f.migrate(['--dry-run']);
    assert(preview);
    const module = new URL('../src/migration/service.js', import.meta.url).href;
    const init = 'import {observeMigration} from ' + JSON.stringify(module) +
        '; observeMigration(stage => { if (stage === "prepared") process.exit(77); });';
    const preload = 'data:text/javascript;base64,' + Buffer.from(init).toString('base64');
    f.migrate(['--expected-revision', preview.expected_revision, '--yes'], 77, preload);
    const { plan } = loadMigration(f.configDir);
    assert(plan.entries.every(entry => entry.role !== 'statusline-takeover'));
    const resume = f.migrate(['--resume', '--dry-run']);
    assert(resume);
    f.migrate(['--resume', '--expected-revision', resume.expected_revision, '--yes']);
    assert.equal(layoutOf(f.configDir), 'current');
    assert(!existsSync(f.marker()));
});

test('a changed original backup cannot restore anything', t => {
    const f = fixture(t);
    const backup = f.takeOver(), reviewed = f.review();
    writeFileSync(join(backup, 'settings.json.before'), jsonBytes({ statusLine: later }), { mode: 0o600 });
    const after = snapshot(f.configDir);
    assert.throws(() => f.review(), { key: 'install.takeover.unverified' });
    assert.throws(() => f.apply(reviewed.revision), { key: 'install.takeover.unverified' });
    assert.deepEqual(snapshot(f.configDir), after);
});

test('a later deliberate takeover reviews only its own selected original field', t => {
    const f = fixture(t);
    const first = f.takeOver(), archive = snapshot(first);
    const firstReview = f.review();
    f.write({ statusLine: later });
    const preview = install(f.context, { force: true, dryRun: true });
    const second = install(f.context, { force: true, expectedRevision: preview.review.revision });
    assert(!second.failed);
    assert(second.backupDir && second.backupDir !== first);
    assert.throws(() => f.apply(firstReview.revision), { code: 'configuration_conflict' });
    const selected = f.review();
    assert.equal(selected.statusLineRestoration?.backup, second.backupDir);
    assert(!f.apply(selected.revision).failed);
    assert.deepEqual(f.read().statusLine, later);
    assert.deepEqual(snapshot(first), archive);
});

test('an ordinary disconnect keeps the archive but closes its takeover, even after later installation', t => {
    const f = fixture(t);
    const backup = f.takeOver();
    const archived = snapshot(backup);
    assert(!uninstall(f.context).failed);
    assert.equal(f.read().statusLine, undefined);
    assert.equal(existsSync(f.marker()), false);
    assert(!install(f.context).failed);
    const afterReinstall = snapshot(f.configDir);
    assert.throws(() => f.review(), { key: 'install.takeover.missing' });
    assert.deepEqual(snapshot(f.configDir), afterReinstall);
    assert.deepEqual(snapshot(backup), archived);
});

test('an older disconnect and reconnect at the same path cannot reuse the original takeover', t => {
    const f = fixture(t);
    f.takeOver();
    const bindingPath = rolePath(f.configDir, 'binding');
    const settingsRaw = bytes(f.settingsPath), binding = bytes(bindingPath);
    f.context.io.backup(f.configDir, 'uninstall', [
        { name: 'settings.json', path: f.settingsPath, raw: settingsRaw },
        { name: FILE_RULES.binding.path, path: bindingPath, raw: binding },
    ]);
    f.context.io.remove(bindingPath);
    f.write({ statusLine: null });
    f.context.io.write(bindingPath, binding);
    f.context.io.write(f.settingsPath, settingsRaw);
    assert(existsSync(f.marker()), 'the older flow leaves the newer record in place');
    const after = snapshot(f.configDir);
    assert.throws(() => f.review(), { key: 'install.takeover.conflict' });
    assert.deepEqual(snapshot(f.configDir), after);
});

test('rolling back an unsuccessful restore preserves evidence for another reviewed attempt', t => {
    const f = fixture(t);
    const backup = f.takeOver();
    const originalSnapshot = snapshot(backup), currentField = snapshot(f.settingsPath), currentMarker = snapshot(f.marker());
    const before = f.review();
    const resetObserver = observeTransactions((phase, journal) => {
        if (journal.action === 'uninstall' && phase === 'applied:0')
            throw new Error('restore fixture interruption');
    });
    try { assert.throws(() => f.apply(before.revision), /restore fixture interruption/u); }
    finally { resetObserver(); }
    assert.deepEqual(snapshot(f.settingsPath), currentField);
    assert.deepEqual(snapshot(f.marker()), currentMarker);
    assert.deepEqual(snapshot(backup), originalSnapshot);
    assert.deepEqual(pending(f.configDir), []);
    const reviewed = f.review();
    assert(!f.apply(reviewed.revision).failed);
    assert.deepEqual(f.read().statusLine, original);
});

test('plugin removal preserves unrelated settings edits and reports later changes to statusLine', async t => {
    for (const changeField of [false, true]) {
        await t.test(changeField ? 'changed statusLine' : 'unrelated settings edit', subtest => {
            const f = fixture(subtest);
            f.takeOver();
            stage(f.context, NATIVE, null);
            let calls = 0;
            const context = { ...f.context, host: () => ({
                run() { return assert.fail('no installed plugin in this fixture'); },
                listing(): [Record<string, unknown>[], Record<string, unknown>[]] {
                    if (calls++ === 0) f.write(changeField ? { statusLine: later } : { theme: 'host edit' });
                    return [[], []];
                },
            }) };
            const reviewed = uninstall(context, { restoreStatusLine: true, dryRun: true });
            assert.equal(calls, 0);
            const result = uninstall(context, { restoreStatusLine: true, expectedRevision: reviewed.review.revision });
            assert(calls > 0, 'must edit between review and final file publication');
            assert.equal(result.failed, changeField);
            assert(result.pluginStages.some(row => row.plugin === NATIVE.plugin && row.completed.includes('remove-resources')));
            assert.deepEqual(f.read().statusLine, changeField ? later : original);
            if (changeField) {
                assert(existsSync(rolePath(f.configDir, 'binding')));
                assert(existsSync(f.marker()));
            } else assert.equal(f.read().theme, 'host edit');
        });
    }
});
