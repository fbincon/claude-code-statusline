import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { fileRule, roleRelative, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import { emptyProfiles } from '@fbincon/statusline-core/config/profiles';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import type { SourceDefinition, SourceRegistry } from '@fbincon/statusline-core/contracts/ui';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { settingsWithHost } from '../src/config/host.js';
import { layoutOf, rolePath } from '../src/config/layout.js';
import { ConfigurationService, UNCHANGED } from '../src/config/service.js';
import { configurationLockPath, createStorage, jsonBytes } from '../src/config/storage.js';
import { install, installContext, uninstall } from '../src/integration/install.js';
import { observeTransactions, pending } from '../src/recovery/journal.js';
import { restoreBackup, reviewBackup } from '../src/recovery/restore.js';
import { restoreRegistry } from '../src/recovery/restore-sources.js';

function put(path: string, raw: Buffer): void {
    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path, raw, { mode: 0o600 });
}

function fixture(t: TestContext) {
    const directory = fs.mkdtempSync(join(tmpdir(), 'statusline restore data 中文 & '));
    t.after(() => { removeTree(directory); assert.equal(fs.existsSync(directory), false); });
    const launch = { executable: process.execPath, args: [join(directory, 'original entry.js')] };
    const service = new ConfigurationService({ configDir: directory, launch, hostVersion: () => [2, 1, 358] },
        createStorage(() => new Date('2026-12-29T10:14:00Z')));
    const path = (role: FileRole) => rolePath(directory, role);
    const backup = (entries: ReadonlyArray<readonly [FileRole, Buffer | null]>) => {
        const action = 'config-apply', name = 'cli-' + action + '-20261228-112233';
        const root = join(directory, roleRelative('backups', 'legacy'), name);
        const artifacts = entries.map(([role, raw]) => {
            const state = raw === null ? 'absent' : 'before';
            put(join(root, fileRule(role).path + '.' + state), raw ?? Buffer.alloc(0));
            return { path: join(directory, roleRelative(role, 'legacy')), state };
        });
        put(join(root, 'metadata.json'), jsonBytes({ action, created_at: '2026-12-28T11:22:33+0000', artifacts,
            ...(artifacts.some(item => item.path === join(directory, 'settings.json')) ? { settings_path: join(directory, 'settings.json') } : {}),
        }));
        return { root, id: 'legacy:' + name };
    };
    return { directory, service, launch, path, backup };
}

function display(colors: boolean): Buffer {
    const value = defaultDisplay();
    value.use_colors = colors;
    return jsonBytes(storageDisplay(value));
}

function configError(key: string, code?: string): (cause: unknown) => boolean {
    return cause => cause instanceof ConfigError && cause.key === key && (code === undefined || cause.code === code);
}

test('restoring the UI language requests an editor reopen only while the saved preference would change', t => {
    const f = fixture(t), language = jsonBytes({ schema_version: 1, ui_language: 'zh-CN' });
    const { id } = f.backup([['ui-language', language]]);
    const review = reviewBackup(f.service, id);
    assert(review.warnings.includes('editor_reopen'));
    assert.equal(restoreBackup(f.service, id, review.revision).changed, true);
    assert.deepEqual(fs.readFileSync(f.path('ui-language')), language);
    assert(!reviewBackup(f.service, id).warnings.includes('editor_reopen'));
});

test('[storage-restore-legacy] a legacy backup restores active-layout bytes and removes only a reviewed absent-role target', t => {
    const f = fixture(t), original = display(false), latest = display(true);
    const profiles = jsonBytes(emptyProfiles()), binding = jsonBytes({ evidence: 'historical integration metadata' });
    const shortcuts = jsonBytes({ schema_version: 1, bindings: { save: 'Z', undo: 'Ctrl+Z', redo: 'U',
        'task-identity': 'Ctrl+D', 'event-refresh': 'Enter', 'reload-sources': 'Left' } });
    const { id, root } = f.backup([['display', original], ['profiles', null], ['binding', binding], ['shortcuts', shortcuts]]);
    claimLayoutRoot(f.directory, 'current');
    put(f.path('display'), latest);
    put(f.path('profiles'), profiles);
    const protectedRecord = join(root, fileRule('binding').path + '.before');
    const before = fs.statSync(f.path('display')).mode;
    const review = reviewBackup(f.service, id);
    assert.equal(review.legacy, true);
    assert.equal(review.preserved_count, 1);
    assert.ok(review.warnings.includes('integration_preserved'));
    assert.ok(review.warnings.includes('shortcut_compatibility'));
    assert.ok(review.warnings.includes('editor_reopen'));
    assert.deepEqual(review.files.map(row => [row.role, row.path, row.state, row.action]), [
        ['display', f.path('display'), 'before', 'replace'],
        ['profiles', f.path('profiles'), 'absent', 'remove'],
        ['shortcuts', f.path('shortcuts'), 'before', 'replace'],
    ]);
    assert.equal(fs.existsSync(configurationLockPath(f.directory)), false);
    assert.deepEqual(fs.readFileSync(f.path('display')), latest);
    assert.deepEqual(fs.readFileSync(f.path('profiles')), profiles);
    assert.equal(fs.statSync(f.path('display')).mode, before);
    const result = restoreBackup(f.service, id, review.revision);
    assert.equal(result.changed, true);
    assert.ok(result.backup_dir);
    assert.deepEqual(fs.readFileSync(f.path('display')), original);
    assert.equal(fs.existsSync(f.path('profiles')), false);
    assert.deepEqual(fs.readFileSync(f.path('shortcuts')), shortcuts);
    assert.equal(fs.existsSync(f.path('binding')), false);
    assert.deepEqual(fs.readFileSync(protectedRecord), binding);
    assert.equal(fs.existsSync(join(f.directory, roleRelative('display', 'legacy'))), false);
    assert.equal(pending(f.directory).length, 0);
    const second = reviewBackup(f.service, id);
    assert(!second.warnings.includes('editor_reopen'));
    assert.ok(second.files.every(row => row.action === 'unchanged'));
    assert.equal(restoreBackup(f.service, id, second.revision).backup_dir, null);
    const undoId = 'current:' + basename(result.backup_dir), undo = reviewBackup(f.service, undoId);
    assert.equal(undo.legacy, false);
    assert.equal(restoreBackup(f.service, undoId, undo.revision).changed, true);
    assert.deepEqual(fs.readFileSync(f.path('display')), latest);
    assert.deepEqual(fs.readFileSync(f.path('profiles')), profiles);
    assert.equal(fs.existsSync(f.path('shortcuts')), false);
});

test('[storage-restore-refusal] a changed backup or target identity requires a new review without writes', t => {
    const f = fixture(t), original = display(false), latest = display(true);
    const { id, root } = f.backup([['display', original]]);
    put(f.path('display'), latest);
    const review = reviewBackup(f.service, id);
    const before = fs.statSync(f.path('display')).mode;
    if (process.platform !== 'win32') fs.chmodSync(f.path('display'), 0o640);
    else {
        const replacement = f.path('display') + '.replacement';
        put(replacement, latest);
        fs.renameSync(replacement, f.path('display'));
    }
    assert.throws(() => restoreBackup(f.service, id, review.revision), configError('storage.restore.changed', 'configuration_conflict'));
    assert.equal(fs.existsSync(configurationLockPath(f.directory)), false);
    assert.deepEqual(fs.readFileSync(f.path('display')), latest);
    if (process.platform !== 'win32') assert.notEqual(fs.statSync(f.path('display')).mode, before);
    const again = reviewBackup(f.service, id), snapshot = join(root, fileRule('display').path + '.before');
    put(snapshot, Buffer.concat([original, Buffer.from('\n')]));
    assert.throws(() => restoreBackup(f.service, id, again.revision), configError('storage.restore.changed', 'configuration_conflict'));
    assert.equal(fs.existsSync(configurationLockPath(f.directory)), false);
    assert.deepEqual(fs.readFileSync(f.path('display')), latest);
    const future = jsonBytes({ schema_version: 99999, newField: true });
    put(f.path('display'), future);
    assert.throws(() => reviewBackup(f.service, id), configError('storage.restore.future_configuration', 'unsupported_schema'));
    assert.equal(fs.existsSync(configurationLockPath(f.directory)), false);
    assert.deepEqual(fs.readFileSync(f.path('display')), future);
});

test('a settings before-image merges only reviewed options for the currently owned renderer', t => {
    const f = fixture(t), command = commandFor(f.launch, 'render');
    const saved = { statusLine: { type: 'command', command, padding: 3, refreshInterval: 1, hideVimModeIndicator: true },
        hooks: { historical: [] }, permissions: { allow: ['Old'] } };
    const latest = { statusLine: { type: 'command', command, padding: 9, additionalOption: 'keep' },
        hooks: { unrelated: [{ matcher: 'current' }] }, permissions: { allow: ['Keep'] } };
    const { id } = f.backup([['settings', jsonBytes(saved)]]);
    put(f.path('settings'), jsonBytes(latest));
    const review = reviewBackup(f.service, id);
    assert.equal(review.files[0]?.action, 'merge');
    assert.deepEqual(review.files[0]?.fields, ['statusLine.padding', 'statusLine.refreshInterval', 'statusLine.hideVimModeIndicator']);
    const changed = { ...latest, statusLine: { ...latest.statusLine, command: 'another command' } };
    put(f.path('settings'), jsonBytes(changed));
    assert.throws(() => restoreBackup(f.service, id, review.revision), configError('storage.restore.changed', 'configuration_conflict'));
    assert.deepEqual(fs.readFileSync(f.path('settings')), jsonBytes(changed));
    const foreign = reviewBackup(f.service, id);
    assert.equal(foreign.files[0]?.action, 'preserve');
    assert.equal(restoreBackup(f.service, id, foreign.revision).changed, false);
    put(f.path('settings'), jsonBytes(latest));
    assert.equal(restoreBackup(f.service, id, reviewBackup(f.service, id).revision).changed, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(f.path('settings'), 'utf8')), {
        ...latest, statusLine: { ...latest.statusLine, ...saved.statusLine },
    });
});

test('an absent shared settings snapshot cannot delete a user file', t => {
    const f = fixture(t);
    const latest = jsonBytes({ permissions: { allow: ['Existing Claude config'] } });
    put(f.path('settings'), latest);
    const { id } = f.backup([['settings', null]]);
    const review = reviewBackup(f.service, id);
    assert.equal(review.files[0]?.action, 'preserve');
    assert.ok(review.warnings.includes('host_settings_preserved'));
    assert.deepEqual(restoreBackup(f.service, id, review.revision), { version: 1, action: 'restore', id,
        changed: false, backup_dir: null });
    assert.equal(fs.existsSync(configurationLockPath(f.directory)), false);
    assert.deepEqual(fs.readFileSync(f.path('settings')), latest);
});

test('[storage-restore-takeover] restoring owned host options keeps the separately reviewed disconnection available', t => {
    const f = fixture(t), prior = { type: 'command', command: 'previous-statusline', padding: 3 };
    put(f.path('settings'), jsonBytes({ statusLine: prior, unrelated: 'keep' }));
    const context = installContext(f.directory, f.launch, [2, 1, 201], f.service.io, () => ({
        listing: () => [[], []],
        run: () => { throw new Error('Unexpected official host mutation'); },
    }));
    const connected = install(context, { force: true, native: false, external: false, nativeTiming: false, liveMetrics: false });
    assert.equal(connected.failed, false);
    const changed = f.service.mutate('config-set', (_display, settings, host) =>
        [UNCHANGED, settingsWithHost(settings, f.launch, { ...host, padding: 8 })]);
    assert.ok(changed.backup_dir);
    const id = layoutOf(f.directory) + ':' + basename(changed.backup_dir);
    const review = reviewBackup(f.service, id);
    assert.equal(review.preserved_count, 1);
    assert.equal(restoreBackup(f.service, id, review.revision).changed, true);
    const reverted = JSON.parse(fs.readFileSync(f.path('settings'), 'utf8'));
    assert.equal(reverted.statusLine.command, commandFor(f.launch, 'render'));
    assert.equal(reverted.statusLine.padding, 3);
    const detach = uninstall(context, { restoreStatusLine: true, dryRun: true }).review;
    assert.ok(detach.statusLineRestoration);
    assert.equal(uninstall(context, { restoreStatusLine: true, expectedRevision: detach.revision }).failed, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(f.path('settings'), 'utf8')), { statusLine: prior, unrelated: 'keep' });
});

function commandSource(root: string, id: string, revision: string, arg: string): SourceDefinition {
    return { id, name: id, revision, kind: 'command', enabled: true, ttl_seconds: 60,
        scope: { project: null, session: null, agent: null },
        settings: { executable: process.execPath, cwd: root, args: [arg], input: {}, output: 'json', timeout_ms: 5000 },
    };
}

test('[storage-restore-authorization] a backup restores definitions with new revisions and preserves only current matching grants', t => {
    const f = fixture(t);
    const current = [commandSource(f.directory, 'same', 'same-current', 'literal'),
        commandSource(f.directory, 'edited', 'edited-current', 'current')];
    const historical = [commandSource(f.directory, 'same', 'same-old', 'literal'),
        commandSource(f.directory, 'edited', 'edited-old', 'previous'),
        commandSource(f.directory, 'removed', 'removed-old', 'never execute')];
    const github: SourceDefinition = { id: 'remote', revision: 'remote-old', name: 'remote', kind: 'github', enabled: true,
        ttl_seconds: 60, scope: { project: f.directory, session: null, agent: null },
        settings: { host: 'github.com', repository: 'example/project', branch: null, account: 'example', pr: null } };
    const policy = (sources: SourceDefinition[]): SourceRegistry => ({ version: 4, sources, bindings: [],
        automatic: sources.map(source => ({ source_id: source.id, enabled: true, review_revision: source.revision,
            interval_seconds: 300, auth_revision: '0'.repeat(64) })),
    });
    put(f.path('sources'), jsonBytes(policy(current)));
    const { id } = f.backup([['sources', jsonBytes(policy([...historical, github]))]]);
    const review = reviewBackup(f.service, id);
    assert.ok(review.warnings.includes('source_permissions_review'));
    assert.equal(fs.existsSync(f.path('source-state')), false);
    assert.deepEqual(restoreRegistry(fs.readFileSync(f.path('sources'))), policy(current));
    const result = restoreBackup(f.service, id, review.revision);
    assert.equal(result.changed, true);
    const restored = restoreRegistry(fs.readFileSync(f.path('sources')));
    assert.deepEqual(restored.sources[0], current[0]);
    assert.deepEqual(restored.automatic, policy(current).automatic.slice(0, 1));
    assert.deepEqual(restored.sources.slice(1).map(source => [source.id, source.enabled]), [['edited', false], ['removed', false], ['remote', false]]);
    assert.deepEqual(restored.sources[1]?.settings, historical[1]?.settings);
    assert.ok(restored.sources.slice(1).every(source => ![...current, ...historical, github].some(old => source.revision === old.revision)));
    assert.equal(fs.existsSync(f.path('source-state')), false);
    const saved = reviewBackup(f.service, id);
    assert.equal(saved.files[0]?.current, review.files[0]?.proposed);
    assert.equal(restoreBackup(f.service, id, saved.revision).changed, false);
});

test('[storage-restore-references] an unselected display protects its current source binding during restore', t => {
    const f = fixture(t), source = commandSource(f.directory, 'source', 'revision', 'never execute');
    const current = jsonBytes({ version: 2, sources: [source], bindings: [{ id: 'binding', source_id: source.id }], automatic: [] });
    put(f.path('sources'), current);
    const savedDisplay = defaultDisplay(), node = newInstance('external-value', savedDisplay.instances);
    node.source = { binding: 'binding', hint: 'Source' };
    savedDisplay.instances.push(node);
    const displayBytes = jsonBytes(storageDisplay(savedDisplay));
    put(f.path('display'), displayBytes);
    const { id } = f.backup([['sources', null]]);
    assert.throws(() => reviewBackup(f.service, id), configError('storage.restore.binding_conflict', 'configuration_conflict'));
    assert.equal(fs.existsSync(configurationLockPath(f.directory)), false);
    assert.deepEqual(fs.readFileSync(f.path('sources')), current);
    assert.deepEqual(fs.readFileSync(f.path('display')), displayBytes);
});

test('[storage-restore-interruption] an interrupted ordinary restore rolls back selected bytes and file permissions', t => {
    const f = fixture(t), latest = display(true), profiles = jsonBytes(emptyProfiles());
    const { id } = f.backup([['display', display(false)], ['profiles', null]]);
    put(f.path('display'), latest);
    put(f.path('profiles'), profiles);
    if (process.platform !== 'win32') fs.chmodSync(f.path('display'), 0o640);
    const modes = [fs.statSync(f.path('display')).mode, fs.statSync(f.path('profiles')).mode];
    const review = reviewBackup(f.service, id);
    const stop = observeTransactions((stage, transaction) => {
        if (transaction.action === 'backup-restore' && stage === 'applied:0') throw new Error('Injected restoration failure');
    });
    try { assert.throws(() => restoreBackup(f.service, id, review.revision), configError('storage.restore.unverified', 'io_error')); }
    finally { stop(); }
    assert.deepEqual(fs.readFileSync(f.path('display')), latest);
    assert.deepEqual(fs.readFileSync(f.path('profiles')), profiles);
    assert.deepEqual([fs.statSync(f.path('display')).mode, fs.statSync(f.path('profiles')).mode], modes);
    assert.deepEqual(pending(f.directory), []);
});
