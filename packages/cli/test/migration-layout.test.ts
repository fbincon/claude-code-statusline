import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import type { StorageInventory } from '@fbincon/statusline-core/contracts/storage';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { PROTOCOL_VERSION, type ProfilesResult, type SourcesResult } from '@fbincon/statusline-core/contracts/ui';
import { sessionTokenCounts } from '@fbincon/statusline-core/runtime/usage';
import { withLock } from '@fbincon/statusline-platform/files';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { processAlive, processToken } from '@fbincon/statusline-platform/processes';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { configurationLockPath } from '../src/config/storage.js';
import { assertLayoutWritable, ensureLayout, runtimeOverrideLockRoot, withInstallationLayout } from '../src/config/layout.js';
import { install, installContext } from '../src/integration/install.js';
import { RUNTIME } from '../src/integration/model.js';
import { planModSource } from '../src/integration/mods.js';
import { hasOwnedUninstallBackup } from '../src/integration/ownership.js';
import { runtimeContext } from '../src/runtime/context.js';
import { TaskService } from '../src/runtime/tasks/service.js';
import { UsageCollector } from '../src/runtime/usage.js';
import { writeLines } from './runtime-support.js';

const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
const launch = { executable: process.execPath, args: [entry] };
const migrationModule = new URL('../src/migration/service.js', import.meta.url).href;
const posix = process.platform !== 'win32';
const product = 'claude-statusline';
const oldLanguage = 'statusline-ui.json';
const newLanguage = product + '/config/ui-language.json';
const oldLedger = 'statusline_usage_v2/state.json';
const newLedger = product + '/state/usage/ledger.json';

type Layout = 'legacy' | 'current';
type Invocation = { input?: string; runtimeDir?: string; preload?: string };
interface MigrationReview {
    from: Layout;
    to: Layout;
    expected_revision: string;
    entries: unknown[];
    conflicts: unknown[];
}
interface ProtocolReply<T> {
    protocol_version: number;
    result?: T;
    error?: { code: string; message: string };
}

function snapshot(path: string): unknown {
    const stat = fs.lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return null;
    const mode = posix ? stat.mode & 0o777 : null;
    if (stat.isSymbolicLink()) return { mode, link: fs.readlinkSync(path) };
    if (stat.isFile()) return { mode, bytes: fs.readFileSync(path).toString('hex') };
    assert(stat.isDirectory(), 'unexpected fixture entry ' + path);
    return { mode, entries: fs.readdirSync(path).sort().map(name => [name, snapshot(join(path, name))]) };
}

function write(path: string, raw: string | Buffer, mode = 0o600): void {
    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path, raw, { mode });
    if (posix) fs.chmodSync(path, mode);
}

function fixture(t: TestContext) {
    const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'statusline-migration-')));
    t.after(() => {
        removeTree(root);
        assert.equal(fs.existsSync(root), false);
    });
    const config = join(root, '配置 & statusline');
    const path = (relative: string) => join(config, relative);
    const overrides = new Set(['PATH', 'CLAUDE_CONFIG_DIR', 'CLAUDE_STATUSLINE_RUNTIME_DIR', 'CLAUDE_STATUSLINE_SESSIONS_DIR']);
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !overrides.has(key.toUpperCase())));

    function run(command: string, args: readonly string[], options: Invocation = {}) {
        const preload = options.preload ? ['--import', options.preload] : [];
        const child = spawnSync(process.execPath, [...preload, entry, '--language', 'en', command, '--config-dir', config, ...args], {
            cwd: root, input: options.input ?? '', encoding: 'utf8', windowsHide: true, timeout: 15000,
            env: { ...inherited, PATH: '', CLAUDE_CONFIG_DIR: join(root, 'unused-config'),
                CLAUDE_STATUSLINE_RUNTIME_DIR: options.runtimeDir ?? '', CLAUDE_STATUSLINE_SESSIONS_DIR: join(root, 'host-sessions'),
                DISABLE_AUTOUPDATER: '1' },
        });
        assert.ifError(child.error);
        return child;
    }
    function migrate(args: readonly string[] = [], options: Invocation = {}) {
        return run('migrate', [...args, '--json'], options);
    }
    function preview(args: readonly string[] = [], options: Invocation = {}): MigrationReview {
        const before = snapshot(root);
        const result = migrate(args, options);
        assert.deepEqual(snapshot(root), before, 'migration preview changed the fixture');
        assert.equal(result.status, 0, result.stderr + result.stdout);
        const report = JSON.parse(result.stdout) as MigrationReview;
        assert.equal(typeof report.expected_revision, 'string');
        assert.ok(report.expected_revision);
        assert(Array.isArray(report.entries));
        assert.deepEqual(report.conflicts, []);
        return report;
    }
    function apply(report: MigrationReview, args: readonly string[] = [], options: Invocation = {}) {
        return migrate([...args, '--expected-revision', report.expected_revision, '--yes'], options);
    }
    function ui<T>(operation: string, payload: unknown = {}) {
        const reply = run('ui', [], { input: JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation, payload }) });
        const response = JSON.parse(reply.stdout) as ProtocolReply<T>;
        assert.equal(response.protocol_version, PROTOCOL_VERSION);
        return { ...reply, response };
    }
    function read<T>(operation: string): T {
        const reply = ui<T>(operation);
        assert.equal(reply.status, 0, reply.stdout + reply.stderr);
        assert(reply.response.result);
        return reply.response.result;
    }
    return { root, config, path, run, migrate, preview, apply, ui, read };
}

type Fixture = ReturnType<typeof fixture>;

function exitAfter(stage: string) {
    const init = 'import {observeMigration} from ' + JSON.stringify(migrationModule) +
        '; observeMigration(stage => { if (stage === ' + JSON.stringify(stage) + ') process.exit(77); });';
    return 'data:text/javascript;base64,' + Buffer.from(init).toString('base64');
}

/** Stop after the filesystem created the directory, before any subsequent
 * staging callback. The replacement lives only in this fixture's child. */
function exitAfterDirectory(directory: string) {
    const init = `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const mkdir = fs.mkdirSync;
        fs.mkdirSync = (path, ...options) => {
            const result = mkdir(path, ...options);
            if (path === ${JSON.stringify(directory)}) process.exit(77);
            return result;
        };
        syncBuiltinESMExports();`;
    return 'data:text/javascript;base64,' + Buffer.from(init).toString('base64');
}

function preference(language: string): string {
    return '{ "schema_version": 1, "ui_language": ' + JSON.stringify(language) + ' }\r\n';
}

function seedLegacy(f: Fixture) {
    const display = storageDisplay(defaultDisplay());
    const project = join(f.root, 'Project 甲');
    fs.mkdirSync(project);
    const profile = { id: 'reviewed-profile', name: '迁移用方案', display };
    const binding = { root: project, profile_id: profile.id };
    const sentinel = join(f.root, 'source-executed');
    const source = {
        id: 'count', name: 'Local counter', kind: 'command', revision: 'approved-r1', enabled: true, ttl_seconds: 300,
        scope: { project, session: null, agent: null },
        settings: { executable: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(sentinel)}, 'ran')`],
            cwd: project, input: {}, output: 'json', timeout_ms: 5000 },
    };
    const automatic = { source_id: source.id, enabled: true, review_revision: source.revision, interval_seconds: 60,
        auth_revision: revision([source.id, source.revision]) };
    const roleFiles = [
        ['claude-statusline.json', product + '/config/display.json', JSON.stringify(display) + '\r\n'],
        ['claude-statusline-profiles.json', product + '/config/profiles.json', JSON.stringify({ version: 1, profiles: [profile], bindings: [binding] }) + '\n'],
        ['claude-statusline-sources.json', product + '/config/sources.json', JSON.stringify({
            version: 4, sources: [source], bindings: [{ id: 'display-count', source_id: source.id }], automatic: [automatic],
        }) + '\n'],
        ['claude-statusline-features.json', product + '/config/external-editor.json', '{ "schema_version": 1, "experimental_slash_tui": false }\r\n'],
        ['claude-statusline-native.json', product + '/config/native-editor.json', '{ "schema_version": 1, "native_editor": false }\n'],
        ['claude-statusline-runtime.json', product + '/config/collection.json', '{"schema_version":2,"native_timing":true,"live_metrics":false}\n'],
        [oldLanguage, newLanguage, preference('zh-CN')],
        ['statusline-shortcuts.json', product + '/config/shortcuts.json', '{"schema_version":1,"bindings":{"save":"J"}}\n'],
    ] as const;
    for (const [old, , bytes] of roleFiles) write(f.path(old), bytes);

    // An uninstall backup with a historical file name is still evidence of a prior installation.
    const historical = 'backups/statusline/cli-uninstall-20260102-030405';
    const historicalBinding = 'statusline_runtime/installation.json';
    write(f.path(historical + '/' + historicalBinding + '.before'),
        JSON.stringify({ owner: 'claude-code-statusline', schema_version: 1, backend_version: '3.16.4', launch }));
    write(f.path(historical + '/metadata.json'),
        JSON.stringify({ action: 'uninstall', artifacts: [{ path: f.path(historicalBinding), state: 'before' }] }));
    write(f.path('settings.json'), '{ "permissions": { "allow": ["Read"] } }\r\n', 0o644);
    write(f.path('statusline/user-data.txt'), 'user-managed directory\n', 0o644);
    return { roleFiles, historical, profile, binding, source, automatic, sentinel };
}

test('[migration-legacy-compatibility] repeated migration and downgrade preserve bytes, choices and usable history', t => {
    const f = fixture(t), legacy = seedLegacy(f);
    const preserved = ['settings.json', 'statusline', legacy.historical].map(name => [name, snapshot(f.path(name))] as const);
    const oldLock = configurationLockPath(f.config);
    assert(hasOwnedUninstallBackup(f.config));
    const proposed = f.preview();
    assert.equal(proposed.from, 'legacy');
    assert.equal(proposed.to, 'current');
    assert(proposed.entries.length >= legacy.roleFiles.length);
    const applied = f.apply(proposed);
    assert.equal(applied.status, 0, applied.stderr + applied.stdout);
    assert.equal(configurationLockPath(f.config), oldLock, 'old and current writers must share the configuration lock during transition');
    for (const [, target, bytes] of legacy.roleFiles) {
        assert.deepEqual(fs.readFileSync(f.path(target)), Buffer.from(bytes), target);
        if (posix) assert.equal(fs.statSync(f.path(target)).mode & 0o777, 0o600, target);
    }
    assert(hasOwnedUninstallBackup(f.config), 'old uninstall evidence is still readable');
    const profiles = f.read<ProfilesResult>('profiles_read');
    assert.equal(profiles.profiles[0]?.id, legacy.profile.id);
    assert.deepEqual(profiles.bindings, [legacy.binding]);
    const sources = f.read<SourcesResult>('sources_read');
    assert.deepEqual(sources.sources, [legacy.source]);
    assert.deepEqual(sources.automatic, [legacy.automatic]);
    assert.equal(fs.existsSync(legacy.sentinel), false, 'migration must not run the approved source');

    const current = f.preview(['--dry-run']);
    assert.equal(current.from, 'current');
    const beforeRepeat = snapshot(f.config);
    const repeated = f.apply(current);
    assert.equal(repeated.status, 0, repeated.stderr + repeated.stdout);
    assert.deepEqual(snapshot(f.config), beforeRepeat, 'repeat must not add another backup or rewrite files');

    const edited = f.ui('set_ui_language', { ui_language: 'ja' });
    assert.equal(edited.status, 0, edited.stdout + edited.stderr);
    const reviewedBytes = fs.readFileSync(f.path(newLanguage));
    const downgrade = ['--to', 'legacy'] as const;
    const reverse = f.preview([...downgrade, '--dry-run']);
    assert.equal(reverse.from, 'current');
    assert.equal(reverse.to, 'legacy');
    const rolledBack = f.apply(reverse, downgrade);
    assert.equal(rolledBack.status, 0, rolledBack.stderr + rolledBack.stdout);
    assert.deepEqual(fs.readFileSync(f.path(oldLanguage)), reviewedBytes);
    for (const [target, , bytes] of legacy.roleFiles) {
        if (target === oldLanguage) continue;
        assert.deepEqual(fs.readFileSync(f.path(target)), Buffer.from(bytes), target);
    }
    for (const [name, original] of preserved) assert.deepEqual(snapshot(f.path(name)), original, name);
    assert(hasOwnedUninstallBackup(f.config));
    assert.equal(fs.existsSync(legacy.sentinel), false);
});

test('[migration-fresh-install] an empty-root first install uses one product entry and previews without creating it', t => {
    const f = fixture(t);
    const context = installContext(f.config, launch, [2, 1, 205], undefined, () => assert.fail('unexpected plugin command'));
    const before = snapshot(f.root);
    const planned = install(context, { dryRun: true });
    assert.equal(planned.failed, false);
    assert(planned.changedPaths.includes(f.path(product + '/config/display.json')));
    assert(planned.changedPaths.includes(f.path(product + '/layout.json')));
    assert(!planned.review.backupPaths.includes(f.path(product + '/layout.json')));
    assert.deepEqual(snapshot(f.root), before);
    const installed = install(context);
    assert.equal(installed.failed, false, JSON.stringify(installed));
    assert(installed.changedPaths.includes(f.path(product + '/layout.json')));
    assert.deepEqual(fs.readdirSync(f.config).filter(name => !['settings.json', 'skills'].includes(name)), [product]);
    assert(fs.existsSync(f.path(product + '/config/display.json')));
    assert(fs.existsSync(f.path(product + '/state/integration/binding.json')));
});

test('a first installation cannot select new paths over a legacy writer or its unfinished save', t => {
    const f = fixture(t);
    const lock = configurationLockPath(f.config), transaction = f.path('statusline_runtime/transactions/save.json');
    withInstallationLayout(f.config, () => {
        withLock(lock, () => {
            assert.throws(() => ensureLayout(f.config), { key: 'migration.changed' });
            assert(!fs.existsSync(f.path(product)));
            write(transaction, '{}\n');
        });
        const pending = snapshot(f.root);
        assert.throws(() => ensureLayout(f.config), { key: 'migration.changed' });
        assert.deepEqual(snapshot(f.root), pending);
        removeTree(transaction);
        assert(!fs.existsSync(transaction));
        ensureLayout(f.config);
    });
    assert.equal(JSON.parse(fs.readFileSync(f.path(product + '/layout.json'), 'utf8')).active, 'current');
});

test('a new legacy save refuses an unmarked reserved root without claiming it', t => {
    const f = fixture(t);
    fs.mkdirSync(f.path(product), { recursive: true, mode: 0o700 });
    const before = snapshot(f.root);
    assert.throws(() => assertLayoutWritable(f.config, oldLanguage), { key: 'migration.ownership' });
    assert.deepEqual(snapshot(f.root), before);
});

test('migration refuses an unapproved or stale review and preserves the newly edited role', t => {
    const f = fixture(t);
    write(f.path(oldLanguage), preference('zh-CN'));
    const reviewed = f.preview(['--dry-run']);
    const before = snapshot(f.root);
    for (const flags of [['--yes'], ['--expected-revision', reviewed.expected_revision]]) {
        const incomplete = f.migrate(flags);
        assert.equal(incomplete.status, 2, incomplete.stdout + incomplete.stderr);
        assert.deepEqual(snapshot(f.root), before);
    }
    write(f.path(oldLanguage), preference('de'), posix ? 0o640 : 0o600);
    const edited = snapshot(f.path(oldLanguage));
    const stale = f.apply(reviewed);
    assert.equal(stale.status, 2, stale.stdout + stale.stderr);
    assert.deepEqual(snapshot(f.path(oldLanguage)), edited);
    assert.equal(fs.existsSync(f.path(newLanguage)), false);
});

test('[migration-refusal] migration reports conflicting copies and rejects writes after an old writer restarts', t => {
    const f = fixture(t);
    write(f.path(oldLanguage), preference('zh-CN'));
    const applied = f.apply(f.preview());
    assert.equal(applied.status, 0, applied.stderr + applied.stdout);
    const edit = f.ui('set_ui_language', { ui_language: 'fr' });
    assert.equal(edit.status, 0, edit.stdout + edit.stderr);
    write(f.path(oldLanguage), fs.readFileSync(f.path(newLanguage)));
    const identical = f.preview();
    write(f.path(oldLanguage), preference('de'));
    const before = snapshot(f.config);
    const refusal = f.migrate(['--dry-run']);
    const report = JSON.parse(refusal.stdout) as MigrationReview;
    assert(report.conflicts.length > 0, refusal.stdout + refusal.stderr);
    const stale = f.apply(identical);
    assert.equal(stale.status, 2, stale.stdout + stale.stderr);
    assert.equal(f.read<{ ui_language: string }>('read_ui_preferences').ui_language, 'fr');
    const save = f.ui('set_ui_language', { ui_language: 'ja' });
    assert.equal(save.status, 2, save.stdout + save.stderr);
    assert.equal(save.response.error?.code, 'configuration_conflict');
    assert.deepEqual(snapshot(f.config), before, 'refusal changed one of the copies or their modes');
});

test('a fresh review can reconcile matching inactive copies without switching layouts or overwriting the selected files', t => {
    const f = fixture(t);
    write(f.path(oldLanguage), preference('ja'));
    const oldDisplay = f.path('claude-statusline.json'), currentDisplay = f.path(product + '/config/display.json');
    write(oldDisplay, JSON.stringify(storageDisplay(defaultDisplay())));
    assert.equal(f.apply(f.preview()).status, 0);
    const changed = f.ui('set_ui_language', { ui_language: 'de' });
    assert.equal(changed.status, 0, changed.stdout + changed.stderr);
    write(f.path(oldLanguage), preference('fr'));
    write(oldDisplay, '{}');
    const conflict = f.migrate();
    assert.equal(conflict.status, 2);
    assert.equal(JSON.parse(conflict.stdout).conflicts.length, 2);
    write(f.path(oldLanguage), fs.readFileSync(f.path(newLanguage)));
    write(oldDisplay, fs.readFileSync(currentDisplay));
    const before = snapshot(f.path(newLanguage));
    const review = f.preview();
    assert.equal(review.from, 'current');
    assert.equal(review.to, 'current');
    assert.equal(f.apply(review).status, 0);
    assert.deepEqual(snapshot(f.path(newLanguage)), before);
    const next = f.ui('set_ui_language', { ui_language: 'en' });
    assert.equal(next.status, 0, next.stdout + next.stderr);
    assert.equal(f.read<{ ui_language: string }>('read_ui_preferences').ui_language, 'en');
});

test('an unrelated product-root name blocks migration but does not redirect an existing installation', t => {
    const f = fixture(t);
    write(f.path(oldLanguage), preference('de'));
    write(f.path(product), 'owned by someone else\n');
    const before = snapshot(f.path(product));
    assert.equal(f.read<{ ui_language: string }>('read_ui_preferences').ui_language, 'de');
    assert.equal(f.migrate().status, 2);
    const changed = f.ui('set_ui_language', { ui_language: 'ja' });
    assert.equal(changed.status, 0, changed.stdout + changed.stderr);
    assert.equal(JSON.parse(fs.readFileSync(f.path(oldLanguage), 'utf8')).ui_language, 'ja');
    assert.deepEqual(snapshot(f.path(product)), before);
});

test('migration refuses an unowned destination and an internal directory link', t => {
    for (const target of ['unowned', 'linked']) {
        const f = fixture(t);
        write(f.path(oldLanguage), preference('zh-CN'));
        const reviewed = f.preview();
        if (target === 'unowned') write(f.path(product + '/custom.txt'), 'do not take ownership\n');
        else {
            const destination = join(f.root, 'outside');
            write(join(destination, 'keep.txt'), 'outside root\n');
            fs.symlinkSync(destination, f.path(product), posix ? 'dir' : 'junction');
        }
        const before = snapshot(f.root);
        const refused = f.migrate(['--dry-run']);
        assert((JSON.parse(refused.stdout) as MigrationReview).conflicts.length > 0, refused.stdout + refused.stderr);
        const attempted = f.apply(reviewed);
        assert.equal(attempted.status, 2, attempted.stdout + attempted.stderr);
        assert.deepEqual(snapshot(f.root), before);
    }
});

test('[migration-external-runtime] migration leaves an external runtime override and Claude session files in place by default', t => {
    const f = fixture(t), external = join(f.root, 'external runtime');
    write(f.path(oldLanguage), preference('zh-CN'));
    write(join(external, 'turns', 'held.json'), '{ "external": "retained" }\r\n');
    write(join(external, 'unknown.txt'), 'external owner data\n', 0o644);
    // A fixed PID may belong to a running system process on a hosted runner.
    // Record the real identity of a completed child, including for PID reuse.
    const processes = import.meta.resolve('@fbincon/statusline-platform/processes');
    const probe = 'import {processToken} from ' + JSON.stringify(processes) +
        '; console.log(JSON.stringify(processToken(process.pid)));';
    const child = spawnSync(process.execPath, ['--input-type=module', '--eval', probe],
        { cwd: f.root, encoding: 'utf8', timeout: 15000, windowsHide: true });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    const procStart: unknown = JSON.parse(child.stdout);
    assert(typeof procStart === 'string' && procStart.length > 0);
    assert.equal(processAlive(child.pid, procStart), false);
    write(join(f.root, 'host-sessions', child.pid + '.json'),
        JSON.stringify({ pid: child.pid, procStart, sessionId: 'finished-session' }) + '\n', 0o644);
    const options = { runtimeDir: external };
    const externalBefore = snapshot(external), hostBefore = snapshot(join(f.root, 'host-sessions'));
    const migrated = f.apply(f.preview(['--dry-run'], options), [], options);
    assert.equal(migrated.status, 0, migrated.stderr + migrated.stdout);
    assert.equal(fs.existsSync(f.path(newLanguage)), true);
    assert.deepEqual(snapshot(external), externalBefore);
    assert.deepEqual(snapshot(join(f.root, 'host-sessions')), hostBefore);
    const runtime = runtimeContext(f.config, { CLAUDE_STATUSLINE_RUNTIME_DIR: external });
    assert.equal(runtime.runtimeRoot, external);
    assert.equal(runtime.cacheRoot, external);
});

test('[migration-runtime-move] an approved external runtime move copies state and makes the previous runtime root read-only', t => {
    const f = fixture(t), source = join(f.root, 'source runtime');
    const target = join(f.root, 'separate storage', 'new runtime');
    const runtime = (directory: string) => new TaskService(runtimeContext(f.config, { CLAUDE_STATUSLINE_RUNTIME_DIR: directory }));
    const event = (prompt: string) => ({ session_id: 'session', prompt_id: prompt, hook_event_name: 'UserPromptSubmit' });
    write(f.path(oldLanguage), preference('zh-CN'));
    write(join(source, 'untouched.txt'), 'owner data outside managed roles\n', 0o644);
    fs.mkdirSync(dirname(target), { mode: 0o700 });
    const staleWriter = runtime(source);
    assert(staleWriter.handle(event('before-move')));
    assert(staleWriter.handle({ ...event('before-move'), hook_event_name: 'SessionEnd' }));
    const initial = staleWriter.store.load('session');
    assert(initial);
    assert.equal(staleWriter.store.state('session', 'before-move')?.status, 'interrupted');
    const originalFile = staleWriter.store.path('session'), original = snapshot(originalFile);
    const flags = ['--runtime-dir', target] as const, options = { runtimeDir: source };

    const beforeText = snapshot(f.root);
    const textPreview = f.run('migrate', [...flags, '--dry-run'], options);
    assert.equal(textPreview.status, 0, textPreview.stdout + textPreview.stderr);
    assert.match(textPreview.stdout, /CLAUDE_STATUSLINE_RUNTIME_DIR/u);
    assert(textPreview.stdout.includes(target), textPreview.stdout);
    assert.deepEqual(snapshot(f.root), beforeText);
    assert.equal(fs.existsSync(target), false, 'review must not create the target');

    const applied = f.apply(f.preview([...flags, '--dry-run'], options), flags, options);
    assert.equal(applied.status, 0, applied.stdout + applied.stderr);
    const retired = runtime(source), active = runtime(target);
    assert.deepEqual(retired.store.load('session'), initial);
    assert.deepEqual(active.store.load('session'), initial);
    assert.deepEqual(snapshot(active.store.path('session')), original);
    assert.equal(fs.existsSync(join(target, 'untouched.txt')), false);
    assert.equal(fs.readFileSync(join(source, 'untouched.txt'), 'utf8'), 'owner data outside managed roles\n');

    for (const previous of [retired, staleWriter]) {
        assert.throws(() => previous.handle(event('old-write')), error =>
            error instanceof ConfigError && error.code === 'configuration_conflict' && error.key === 'migration.runtime');
        assert.deepEqual(snapshot(originalFile), original);
    }
    assert(active.handle(event('new-write')));
    assert.equal(active.store.load('session')?.current_prompt_id, 'new-write');
    assert.deepEqual(retired.store.load('session'), initial);
    assert.deepEqual(snapshot(originalFile), original);

    // A second move keeps the first lock namespace. A new destination
    // must not be compared against the previous source's older contents.
    const next = join(f.root, 'next runtime'), nextFlags = ['--runtime-dir', next] as const;
    const fromTarget = { runtimeDir: target };
    const previous = snapshot(active.store.path('session'));
    const nested = join(source, 'statusline_usage_v2', sha256('old-session'), 'new-runtime');
    fs.mkdirSync(dirname(nested), { recursive: true, mode: 0o700 });
    const beforeNested = snapshot(f.root);
    const unsafe = f.migrate(['--runtime-dir', nested, '--dry-run'], fromTarget);
    assert.equal(unsafe.status, 2, unsafe.stdout + unsafe.stderr);
    assert.deepEqual(snapshot(f.root), beforeNested);

    // This session exists only on the first volume, so checking the active
    // volume's list of sessions alone would silently miss the old writer.
    const unseen = join(source, 'turns', sha256('old-writer') + '.json');
    const reviewed = f.preview(nextFlags, fromTarget);
    write(unseen, '{"session_id":"old-writer"}\n');
    const beforeConflict = snapshot(f.root);
    const conflict = f.migrate(nextFlags, fromTarget);
    assert.equal(conflict.status, 2, conflict.stdout + conflict.stderr);
    assert.deepEqual(JSON.parse(conflict.stdout).conflicts, [unseen]);
    assert.equal(f.apply(reviewed, nextFlags, fromTarget).status, 2);
    assert.deepEqual(snapshot(f.root), beforeConflict);
    removeTree(unseen);
    assert(!fs.existsSync(unseen));

    const again = f.apply(f.preview(nextFlags, fromTarget), nextFlags, fromTarget);
    assert.equal(again.status, 0, again.stdout + again.stderr);
    const latest = runtime(next);
    assert.deepEqual(snapshot(latest.store.path('session')), previous);
    assert.equal(runtimeOverrideLockRoot(f.config, next), source);
    assert.throws(() => active.handle(event('retired-second')), { key: 'migration.runtime' });
    assert.throws(() => staleWriter.handle(event('retired-first')), { key: 'migration.runtime' });
    assert(latest.handle(event('latest')));
    assert.equal(latest.store.load('session')?.current_prompt_id, 'latest');
    assert.deepEqual(snapshot(active.store.path('session')), previous);
    assert.deepEqual(snapshot(originalFile), original);
});

test('external runtime relocation refuses occupied or overlapping destinations', t => {
    const f = fixture(t), source = join(f.root, 'source runtime'), occupied = join(f.root, 'unrelated directory');
    write(f.path(oldLanguage), preference('zh-CN'));
    write(join(source, 'untouched.txt'), 'source directory\n');
    const target = join(f.root, 'destination');
    const options = { runtimeDir: source };
    const reviewed = f.preview(['--runtime-dir', target, '--dry-run'], options);
    write(join(target, 'new-user-file.txt'), 'appeared after review\n');
    write(join(occupied, 'existing.txt'), 'preexisting data\n');
    const before = snapshot(f.root);
    for (const invalid of [occupied, f.config, f.path('override'), join(source, 'nested'), f.root]) {
        const blocked = f.migrate(['--runtime-dir', invalid, '--dry-run'], options);
        assert.equal(blocked.status, 2, blocked.stdout + blocked.stderr);
        assert(blocked.stdout || blocked.stderr);
        assert.deepEqual(snapshot(f.root), before, invalid);
    }
    const stale = f.apply(reviewed, ['--runtime-dir', target], options);
    assert.equal(stale.status, 2, stale.stdout + stale.stderr);
    assert.deepEqual(snapshot(f.root), before);
});

test('[migration-session-refusal] live and unverifiable Claude session records block layout changes until the sessions are clear', t => {
    const f = fixture(t);
    write(f.path(oldLanguage), preference('ja'));
    const reviewed = f.preview(['--dry-run']);
    const pid = process.pid, token = processToken(pid);
    assert(token, 'the fixture process has a verifiable creation identity');
    const registry = join(f.root, 'host-sessions', pid + '.json');
    for (const procStart of [token, null]) {
        write(registry, JSON.stringify({ pid, procStart, sessionId: 'reviewed-session', status: 'idle', statusUpdatedAt: Date.now() }));
        const before = snapshot(f.root);
        const blocked = f.migrate(['--dry-run']);
        assert.equal(blocked.status, 2, blocked.stdout + blocked.stderr);
        assert.match(blocked.stdout + blocked.stderr, /session|process/iu);
        const refused = f.apply(reviewed);
        assert.equal(refused.status, 2, refused.stdout + refused.stderr);
        assert.deepEqual(snapshot(f.root), before, 'blocking a live or unknown session must not change the installation or the host evidence');
    }
    removeTree(registry);
    assert.equal(fs.existsSync(registry), false);
    const migrated = f.apply(f.preview());
    assert.equal(migrated.status, 0, migrated.stdout + migrated.stderr);
    assert.equal(f.read<{ ui_language: string }>('read_ui_preferences').ui_language, 'ja');
});

test('[migration-usage-replay] usage migration restores the ledger and deduplication pages before replay', t => {
    const f = fixture(t), transcript = join(f.root, '会话 replay.jsonl'), session = 'reviewed-session';
    write(f.path(oldLanguage), preference('zh-CN'));
    const count = 5001;
    const row = (index: number, tokens = 1) => ({ type: 'assistant', message: { id: 'msg-' + index, usage: { input_tokens: tokens } } });
    const rows = Array.from({ length: count }, (_, index) => row(index));
    writeLines(transcript, rows);
    const input = { session_id: session, transcript_path: transcript };
    function collect() {
        const result = new UsageCollector(runtimeContext(f.config, {})).collect(input);
        assert(result);
        return sessionTokenCounts(result[4])?.input_tokens;
    }
    assert.equal(collect(), BigInt(count));
    const ledger = fs.readFileSync(f.path(oldLedger));
    const oldPages = f.path('statusline_usage_v2/' + sha256(session));
    assert(fs.readdirSync(oldPages).some(name => /^b-[a-f0-9]{64}\.json$/u.test(name)), 'fixture has persisted deduplication pages');
    const pages = snapshot(oldPages);
    const migrated = f.apply(f.preview());
    assert.equal(migrated.status, 0, migrated.stderr + migrated.stdout);
    assert.deepEqual(fs.readFileSync(f.path(newLedger)), ledger);
    const newPages = join(dirname(f.path(newLedger)), basename(oldPages));
    assert.deepEqual(snapshot(newPages), pages);
    assert.equal(collect(), BigInt(count));
    const replacement = transcript + '.new';
    writeLines(replacement, [...rows, row(0, 2)]);
    fs.renameSync(replacement, transcript);
    assert.equal(collect(), BigInt(count + 1), 'replaying the same identities adds only the increased count');
});

test('[migration-recovery] a process exit after publication permits reviewed resume or rollback', t => {
    for (const [stage, recovery] of [['created:0', '--resume'], ['staged:0', '--resume'],
        ['published:0', '--resume'], ['switched', '--rollback']] as const) {
        const f = fixture(t);
        write(f.path(oldLanguage), preference('ja'));
        const old = snapshot(f.path(oldLanguage));
        const reviewed = f.preview(['--dry-run']);
        const preload = exitAfter(stage);
        const interrupted = f.apply(reviewed, [], { preload });
        assert.equal(interrupted.status, 77, interrupted.stderr + interrupted.stdout);
        if (stage === 'published:0') {
            const migration = () => {
                const result = f.run('storage', ['--json']);
                assert.equal(result.status, 0, result.stderr + result.stdout);
                const report = JSON.parse(result.stdout) as StorageInventory;
                const row = report.recovery.find(item => item.kind === 'migration');
                assert(row);
                return row;
            };
            const admin = f.path(roleRelative('admin-lock', 'legacy'));
            const before = snapshot(f.config);
            const active = withLock(admin, migration);
            assert.equal(active.blocked, true);
            assert.deepEqual(active.reasons, ['active_work']);
            assert.deepEqual(active.args, []);
            const ready = migration();
            assert.equal(ready.blocked, false);
            assert.deepEqual(ready.args, ['migrate', '--resume', '--config-dir', f.config, '--dry-run']);
            assert.deepEqual(snapshot(f.config), before);
        }
        const settings = '{ "permissions": { "allow": ["Read"] } }\r\n';
        write(f.path('settings.json'), settings);
        const pending = snapshot(f.config);
        const blocked = f.apply(reviewed);
        assert.equal(blocked.status, 2, blocked.stderr + blocked.stdout);
        assert.deepEqual(snapshot(f.config), pending);

        const plan = f.preview([recovery, '--dry-run']);
        const finished = f.apply(plan, [recovery]);
        assert.equal(finished.status, 0, finished.stderr + finished.stdout);
        const active = recovery === '--resume' ? 'current' : 'legacy';
        assert.equal(f.preview(['--dry-run']).from, active);
        assert.equal(f.read<{ ui_language: string }>('read_ui_preferences').ui_language, 'ja');
        assert.equal(fs.readFileSync(f.path('settings.json'), 'utf8'), settings);
        assert.deepEqual(snapshot(f.path(active === 'legacy' ? oldLanguage : newLanguage)), old);
        if (active === 'legacy') assert.equal(fs.existsSync(f.path(newLanguage)), false);
    }
});

test('[migration-directory-recovery] rollback after creating a marketplace directory leaves no unowned source', t => {
    const f = fixture(t), context = installContext(f.config, launch, null);
    write(f.path(oldLanguage), preference('zh-CN'));
    for (const change of planModSource(context, RUNTIME, null).changes) {
        assert(change.desired);
        write(change.path, change.desired);
    }
    const original = snapshot(f.path(RUNTIME.name));
    const market = f.path(product + '/marketplaces/' + RUNTIME.name);
    const stopped = f.apply(f.preview(), [], { preload: exitAfterDirectory(market) });
    assert.equal(stopped.status, 77, stopped.stderr + stopped.stdout);
    assert.deepEqual(fs.readdirSync(market), []);
    const rollback = ['--rollback'];
    const result = f.apply(f.preview(rollback), rollback);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(fs.existsSync(market), false);
    assert.deepEqual(snapshot(f.path(RUNTIME.name)), original);
    assert.equal(f.preview().from, 'legacy');
});

test('[migration-external-recovery] an external move refuses an extra writer and leaves the destination reusable after rollback', t => {
    for (const stage of ['prepared', 'parent', 'created:0', 'staged:0', 'published:0']) {
        const f = fixture(t), source = join(f.root, 'old runtime'), target = join(f.root, 'new runtime');
        const name = join('turns', sha256('old') + '.json');
        write(f.path(oldLanguage), preference('zh-CN'));
        write(join(source, name), '{"session_id":"old"}\n');
        const args = ['--runtime-dir', target], env = { runtimeDir: source };
        const folder = join(target, 'turns');
        const preload = stage === 'parent' ? exitAfterDirectory(folder) : exitAfter(stage);
        const interrupted = f.apply(f.preview(args, env), args, { ...env, preload });
        assert.equal(interrupted.status, 77, interrupted.stdout + interrupted.stderr);
        if (stage === 'parent') assert.deepEqual(fs.readdirSync(folder), []);
        const extra = join(target, 'turns', sha256('other') + '.json');
        write(extra, 'different history\n');
        const refused = snapshot(f.root);
        assert.equal(f.migrate(['--resume'], env).status, 2);
        assert.deepEqual(snapshot(f.root), refused);
        removeTree(extra);
        assert(!fs.existsSync(extra));
        if (stage === 'prepared') {
            removeTree(dirname(extra));
            assert(!fs.existsSync(dirname(extra)));
        }
        const rollback = ['--rollback'];
        const result = f.apply(f.preview(rollback, env), rollback, env);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.deepEqual(fs.readdirSync(target), []);
        assert.equal(f.preview(args, env).from, 'legacy');
    }
});

test('a reserved staging name alone never permits discarding another writer’s bytes', t => {
    const f = fixture(t);
    write(f.path(oldLanguage), preference('ja'));
    const result = f.apply(f.preview(), [], { preload: exitAfter('created:0') });
    assert.equal(result.status, 77, result.stderr + result.stdout);
    const cursor = JSON.parse(fs.readFileSync(f.path(product + '/recovery/migration.json'), 'utf8'));
    assert.equal(cursor.staged.identity, null);
    const path = join(dirname(f.path(newLanguage)), cursor.staged.name);
    assert.equal(fs.statSync(path).size, 0);
    write(path, preference('ja'));
    const blocked = snapshot(f.root);
    for (const operation of ['--resume', '--rollback']) {
        assert.equal(f.migrate([operation, '--dry-run']).status, 2);
        assert.deepEqual(snapshot(f.root), blocked);
    }
});
