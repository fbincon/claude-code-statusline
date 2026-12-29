import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { PACKAGE_COMPATIBILITY, PAUSE_PROGRESS_PROTOCOL, SCOPED_SHORTCUTS_PROTOCOL } from '@fbincon/statusline-core/management/compatibility';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { FEATURE_FILENAME, NATIVE_FILENAME, RUNTIME_FILENAME } from '@fbincon/statusline-core/config/backend-preferences';
import { CONFIG_FILENAME, defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { EDITOR_SHORTCUTS_FILENAME } from '@fbincon/statusline-core/contracts/ui';
import { Npm, globalPackageRoot, globalPackageBin, productIdentity, type NpmLayout, type RegistryPackage } from '@fbincon/statusline-platform/npm';
import { managementOptions, managementRequest } from '../src/management/arguments.js';
import { manage, mutationAuthorized, type ManagementEnvironment } from '../src/management/service.js';
import { pendingPath, readInstallation, readOperation, operationPath, saveOperation, startOperation, observeOperation } from '../src/management/store.js';
import { processToken } from '@fbincon/statusline-platform/processes';
import { assertConfiguration, CONFIG_FILES, configurationBytes, configurationCompatibility, configurationHashes, packageConfigurationBytes, readSnapshot, saveSnapshot } from '../src/management/configuration.js';
import { AGENT_ROW_ROUTE_FILE } from '../src/integration/agent-row-paths.js';
import { idleRoute } from '../src/integration/agent-row-state.js';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { shellQuote } from '@fbincon/statusline-platform/terminal/launchers';
import { t as translate, type Language } from '@fbincon/statusline-core/i18n/messages';
import { BINDING_FILE } from '../src/integration/ownership.js';
import { NATIVE, OWNER } from '../src/integration/model.js';
import { main } from '../src/main.js';
import { readEditorShortcuts, setEditorShortcuts } from '../src/config/editor-shortcuts.js';
import { EDITOR_SHORTCUTS_MAX_BYTES } from '../src/config/shortcut-document.js';
import { createStorage } from '../src/config/storage.js';
function product(prefix: string, version: string, compatibility = PACKAGE_COMPATIBILITY) {
    const root = globalPackageRoot(prefix);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(join(root, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version, bin: { 'claude-statusline': 'bin/claude-statusline.js' }, statuslineCompatibility: compatibility }));
    const files: Record<string, string> = {};
    for (const path of ['bin/claude-statusline.js', 'node_modules/@fbincon/statusline-cli/dist/src/entry.js', 'node_modules/@fbincon/statusline-core/dist/src/release.js']) {
        const absolute = join(root, path);
        fs.mkdirSync(dirname(absolute), { recursive: true });
        fs.writeFileSync(absolute, version);
        files[path] = createHash('sha256').update(version).digest('hex');
    }
    fs.writeFileSync(join(root, 'candidate.json'), JSON.stringify({ name: PACKAGE_NAME, version, application_version: version, files }));
    return productIdentity(root, prefix)!;
}
function fixture(t: TestContext) {
    const temporary = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'package management 中文 ')));
    t.after(() => removeTree(temporary));
    const prefix = join(temporary, 'prefix'), configDir = join(temporary, 'config'), origin = globalPackageRoot(join(temporary, 'cache'));
    product(prefix, '3.8.0');
    const bytes = Buffer.from('verified archive'), integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    const layout: NpmLayout = { prefix, root: globalPackageRoot(prefix), bin: globalPackageBin(prefix), cache: join(temporary, 'cache'), registry: 'https://registry.npmjs.org/', npmVersion: '11.19.0' };
    const npm = new Npm({}, undefined, 'test-npm');
    let output = '', replacements = 0, metadata = 0;
    npm.layout = async () => layout;
    npm.verify = async () => { };
    npm.nodeCompatible = async () => true;
    npm.metadata = async (selector) => { metadata++; return { version: selector === 'latest' ? '3.9.0' : selector, registry: layout.registry, integrity, nodeEngine: '>=22', compatibility: PACKAGE_COMPATIBILITY, legacy: false }; };
    npm.download = async (target, directory) => { fs.mkdirSync(directory, { recursive: true }); const path = join(directory, 'package.tgz'); fs.writeFileSync(path, bytes); return path; };
    npm.installArchive = async (_archive, where) => {
        if (where === prefix)
            replacements++;
        product(where, '3.9.0');
    };
    npm.validateStaged = async (where, target) => { const found = productIdentity(globalPackageRoot(where), where)!; assert.equal(found.version, target.version); return { ...found, integrity: target.integrity, registry: target.registry }; };
    const options: ManagementEnvironment = { origin, environment: {}, tty: true, npm, stdout: s => output += s, stderr: s => output += s, confirm: async () => true };
    const args = (command = 'update', extra: string[] = []) => [command, '--prefix', prefix, '--config-dir', configDir, ...extra];
    const write = (name: string, value: unknown) => { fs.mkdirSync(dirname(join(configDir, name)), { recursive: true, mode: 0o700 }); fs.writeFileSync(join(configDir, name), JSON.stringify(value), { mode: 0o600 }); };
    const state = () => ({ output, replacements, metadata });
    const clear = () => { output = ''; };
    return { temporary, prefix, configDir, layout, npm, options, args, write, state, clear };
}

const preferenceFiles = [FEATURE_FILENAME, NATIVE_FILENAME, RUNTIME_FILENAME] as const;
function packagePreferenceFixture(t: TestContext, integrated = true) {
    const f = fixture(t), current = productIdentity(f.layout.root, f.prefix)!;
    if (integrated) f.write(BINDING_FILE, { owner: OWNER, schema_version: 1, backend_version: current.version,
        launch: { executable: process.execPath, args: [current.entry] } });
    f.write(FEATURE_FILENAME, { schema_version: 1, experimental_slash_tui: false });
    f.write(NATIVE_FILENAME, { schema_version: 1, native_editor: false });
    f.write(RUNTIME_FILENAME, { schema_version: 2, native_timing: false, live_metrics: false });
    const phases: boolean[] = [];
    f.options.host = () => [2, 1, 358];
    f.options.integrate = async (_root, _identity, _configuration, _host, _hashes, _workspace, dryRun) => { phases.push(dryRun); };
    const inspect = () => inspectPackage({ configDir: f.configDir, origin: f.options.origin, hostVersion: f.options.host! }, f.prefix);
    const path = (name: typeof preferenceFiles[number]) => join(f.configDir, name);
    const snapshot = () => preferenceFiles.map(name => ({ bytes: fs.readFileSync(path(name)), mode: fs.statSync(path(name)).mode }));
    return { ...f, current, phases, path, snapshot, inspect };
}
test('script mutations require exact version, prefix and yes; help and legacy recovery stay separate', () => {
    for (const args of [['update', '--yes'], ['rollback', '--prefix', '/p', '--yes'], ['recover', '--package', '--yes'], ['update', '--version', 'latest'], ['update', '--version', '3.8.0', '--channel', 'latest'], ['rollback', '--channel', 'beta'], ['recover', '--package', '--restore-config', 'pkg-' + 'a'.repeat(36)]])
        assert.throws(() => mutationAuthorized(managementOptions(args), false));
    mutationAuthorized(managementOptions(['update', '--version', '3.8.0', '--prefix', '/p', '--yes']), false);
    mutationAuthorized(managementOptions(['update', '--check', '--json']), false);
    for (const command of ['update', 'rollback']) {
        mutationAuthorized(managementOptions([command, '--check', '--json']), false);
        mutationAuthorized(managementOptions([command, '--dry-run', '--json']), false);
        assert.throws(() => managementOptions([command, '--check', '--dry-run']), /mutually exclusive/);
    }
    assert(managementRequest(['--language', 'ja', 'recover', '--package']));
    assert(!managementRequest(['recover', '--dry-run']));
    assert(!managementRequest(['update', '--help']));
});
test('ordinary recovery reports handoff to the verified package prefix and keeps the pending work', async t => {
    const f = fixture(t), before = productIdentity(f.layout.root, f.prefix)!;
    const operation = startOperation(f.configDir, f.prefix, '3.9.0', f.layout.registry, before, 'update');
    operation.integrated = true;
    operation.stage = 'integrating';
    saveOperation(operation);
    f.write(BINDING_FILE, {
        owner: OWNER, schema_version: 1, backend_version: before.version,
        launch: { executable: process.execPath, args: [before.entry] },
        refresh_disabled: [NATIVE.name],
    });
    removeTree(before.entry);
    assert(!fs.existsSync(before.entry));
    const paths = [pendingPath(f.prefix), operationPath(operation), join(f.configDir, BINDING_FILE)];
    const snapshot = () => paths.map(path => ({ bytes: fs.readFileSync(path), mode: fs.statSync(path).mode }));
    const original = snapshot(), untouched = join(f.temporary, 'other configuration');
    const quote = process.platform === 'win32' ? (path: string) => "'" + path.replaceAll("'", "''") + "'" : shellQuote;
    let output = '', stderr = '';
    const run = async (language: Language, command: string, ...flags: string[]) => {
        output = stderr = '';
        return main(['--language', language, command, '--config-dir', f.configDir, ...flags], {
            configDir: untouched, hostVersion: () => [2, 1, 258],
            stdout: value => { output += value; }, stderr: value => { stderr += value; },
        });
    };
    for (const language of ['en', 'zh-CN'] as const) {
        for (const dryRun of [true, false]) {
            assert.equal(await run(language, 'recover', ...(dryRun ? ['--dry-run'] : [])), 0, stderr);
            const suffix = `recover --package --prefix ${quote(f.prefix)} --config-dir ${quote(f.configDir)}`;
            const waiting = translate('recovery.package_pending', language, { id: NATIVE.name, command: '' });
            assert(waiting.includes(NATIVE.name), waiting);
            assert(output.startsWith(waiting) && output.trimEnd().endsWith(suffix), output);
            assert.equal(stderr, '');
            assert.deepEqual(snapshot(), original);
        }
        assert.equal(await run(language, 'doctor'), 1, stderr);
        const pending = output.split('\n').find(line => line.startsWith('[ERROR]') && line.includes('restore-disabled'));
        assert(pending && pending.includes(NATIVE.name), output);
        assert(pending.endsWith(`recover --config-dir ${quote(f.configDir)} --dry-run`), output);
        assert.deepEqual(snapshot(), original);
        assert(!fs.existsSync(untouched));
    }
});
test('check, preview, refusal and unknown prerelease channels never mutate installation or configuration', async (t) => {
    const f = fixture(t);
    assert.equal(await manage(f.args('update', ['--check', '--json']), f.options), 0, f.state().output);
    const review = JSON.parse(f.state().output);
    assert.equal(review.artifact_verified, false);
    assert.equal(review.config_dir, f.configDir);
    assert.equal(review.npm_entry, f.npm.entry);
    f.clear();
    assert.equal(await manage(f.args('update', ['--dry-run', '--json']), f.options), 0, f.state().output);
    f.clear();
    assert.equal(await manage(f.args(), { ...f.options, confirm: async () => false }), 0, f.state().output);
    assert.equal(f.state().replacements, 0);
    assert(!fs.existsSync(f.configDir));
    assert(!fs.existsSync(pendingPath(f.prefix)));
    product(f.prefix, '3.9.0-beta.1');
    f.clear();
    assert.equal(await manage(f.args('update', ['--check']), f.options), 2);
    assert.match(f.state().output, /channel/);
});
test('verified update preserves configuration and records original identity, snapshots and history', async (t) => {
    const f = fixture(t);
    f.write('claude-statusline.json', defaultDisplay());
    f.write('settings.json', { env: { KEEP: 'yes' } });
    const before = configurationBytes(f.configDir);
    assert.equal(await manage(f.args(), f.options), 0, f.state().output);
    assert.deepEqual(configurationBytes(f.configDir), before);
    assert.equal(f.state().replacements, 1);
    const history = readInstallation(f.configDir, f.prefix)!;
    assert.equal(history.current.version, '3.9.0');
    assert.equal(history.previous?.version, '3.8.0');
    assert(!fs.existsSync(pendingPath(f.prefix)));
    const operation = readOperation(f.configDir, f.prefix, history.transaction);
    assert.equal(operation.stage, 'complete');
    assert(operation.snapshot);
    assert.deepEqual(operation.results, { package: true, integration: true });
});
test('an integrated replacement reviews private preference permissions before staging a package', { skip: process.platform === 'win32' }, async t => {
    const f = packagePreferenceFixture(t);
    for (const name of preferenceFiles) fs.chmodSync(f.path(name), 0o644);
    const original = f.snapshot();
    f.npm.download = async () => assert.fail('unexpected archive download');
    f.options.beforeMutation = () => assert.fail('unexpected mutation');
    f.options.operationStarted = () => assert.fail('unexpected operation');
    assert.equal(await manage(f.args('update', ['--check', '--json']), f.options), 0, f.state().output);
    assert.deepEqual(JSON.parse(f.state().output).reasons, []);
    f.clear();
    assert.equal(await manage(f.args('update', ['--version', f.current.version]), f.options), 2, f.state().output);
    f.clear();
    assert.equal(await manage(f.args('update', ['--dry-run', '--json']), f.options), 2, f.state().output);
    const review = JSON.parse(f.state().output);
    assert.deepEqual(review.reasons, ['configuration']);
    assert.deepEqual(review.configuration_conflicts, [...preferenceFiles]);
    assert.equal(review.artifact_verified, false);
    f.clear();
    assert.equal(await manage(f.args(), f.options), 2, f.state().output);
    for (const kind of ['external-editor', 'native-editor', 'collection'])
        assert.ok(f.state().output.includes('recover --repair-preference ' + kind));
    assert.doesNotMatch(f.state().output, /--restore-config/u);
    assert.deepEqual(f.snapshot(), original);
    assert.deepEqual(productIdentity(f.layout.root, f.prefix), f.current);
    assert.deepEqual(f.phases, []);
    assert.equal(f.state().replacements, 0);
    assert(!fs.existsSync(join(f.configDir, FILE_RULES['package-state'].path)));
    assert(!fs.existsSync(join(f.prefix, FILE_RULES['prefix-lock'].path)));
    assert(!fs.existsSync(pendingPath(f.prefix)));
});

test('[package-runtime-refusal] package integration refuses an invalid external runtime root before switching packages', async t => {
    for (const when of ['preview', 'before-mutation'] as const) {
        const f = packagePreferenceFixture(t), root = join(f.temporary, 'runtime base');
        const occupy = () => fs.writeFileSync(root, 'other file');
        f.options.environment = { CLAUDE_STATUSLINE_RUNTIME_DIR: root };
        if (when === 'preview') {
            occupy();
            f.npm.download = async () => assert.fail('unexpected download');
        } else f.options.beforeMutation = occupy;
        const original = f.snapshot();
        const args = when === 'preview' ? f.args('update', ['--dry-run']) : f.args();
        assert.equal(await manage(args, f.options), 2, f.state().output);
        assert.ok(f.state().output.includes(root), f.state().output);
        assert.equal(f.state().replacements, 0);
        assert.equal(fs.readFileSync(root, 'utf8'), 'other file');
        assert.deepEqual(f.snapshot(), original);
        assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
        assert.equal(fs.existsSync(join(f.configDir, 'statusline_runtime', 'package-management')), false);
    }
});

test('[package-probe-refusal] only a confirmed integrated replacement probes for actual create access before npm', async t => {
    const f = packagePreferenceFixture(t), root = join(f.temporary, 'readable runtime'), original = f.snapshot();
    fs.mkdirSync(root, { mode: 0o700 });
    f.options.environment = { CLAUDE_STATUSLINE_RUNTIME_DIR: root };
    // Simulate a directory that passes metadata checks but refuses new files.
    const open = mutableFs.openSync, attempts: string[] = [];
    const denied = t.mock.method(mutableFs, 'openSync', (...args: Parameters<typeof open>) => {
        const path = String(args[0]);
        if (dirname(path) === root && args[1] === 'wx') {
            attempts.push(path);
            throw Object.assign(new Error('create denied'), { code: 'EACCES' });
        }
        return open(...args);
    });
    syncBuiltinESMExports();
    try {
        assert.equal(await manage(f.args('update', ['--dry-run']), f.options), 0, f.state().output);
        assert.deepEqual(attempts, []);
        assert.equal(await manage(f.args(), { ...f.options, confirm: async () => false }), 0, f.state().output);
        assert.deepEqual(attempts, []);
        f.clear();
        assert.equal(await manage(f.args(), f.options), 2, f.state().output);
        assert.equal(attempts.length, 1);
        assert.ok(f.state().output.includes(root), f.state().output);
        assert.equal(f.state().replacements, 0);
        assert.deepEqual(f.phases, [true, true, true]);
        assert.deepEqual(f.snapshot(), original);
        assert.deepEqual(fs.readdirSync(root), []);
        assert.deepEqual(productIdentity(f.layout.root, f.prefix), f.current);
        assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
        assert.equal(fs.existsSync(join(f.configDir, FILE_RULES['package-state'].path)), false);
    } finally { denied.mock.restore(); syncBuiltinESMExports(); }
});

test('unconnected package replacement retains the contents and permissions of its preferences', { skip: process.platform === 'win32' }, async t => {
    const f = packagePreferenceFixture(t, false);
    for (const name of preferenceFiles) fs.chmodSync(f.path(name), 0o644);
    const original = f.snapshot();
    assert.equal(await manage(f.args(), f.options), 0, f.state().output);
    assert.equal(f.state().replacements, 1);
    assert.deepEqual(f.snapshot(), original);
    assert.deepEqual(f.phases, []);
});

for (const phase of ['confirmation', 'before mutation', 'installing'] as const) {
    const changesMode = phase !== 'before mutation';
    test('a preference ' + (changesMode ? 'mode change' : 'replacement with identical bytes') + ' during ' + phase + ' stops the package replacement',
        { skip: process.platform === 'win32' && changesMode }, async t => {
        const f = packagePreferenceFixture(t), path = f.path(NATIVE_FILENAME), original = f.snapshot();
        const revision = f.inspect().revision, failures: string[] = [];
        let changed = false, operations = 0;
        const change = () => {
            if (changesMode) fs.chmodSync(path, 0o644);
            else {
                const replacement = path + '.replacement';
                fs.writeFileSync(replacement, fs.readFileSync(path), { mode: 0o600, flag: 'wx' });
                assert.notEqual(fs.statSync(replacement, { bigint: true }).ino, fs.statSync(path, { bigint: true }).ino);
                fs.renameSync(replacement, path);
            }
            changed = true;
        };
        if (phase === 'confirmation') f.options.confirm = async () => { change(); return true; };
        else if (phase === 'before mutation') f.options.beforeMutation = change;
        else f.options.checkpoint = stage => { if (stage === 'installing') change(); };
        f.options.operationStarted = () => { operations++; };
        f.options.failure = reason => failures.push(reason);
        assert.equal(await manage(f.args(), f.options), 2, f.state().output);
        assert.deepEqual(failures, ['conflict']);
        assert.equal(changed, true);
        assert.equal(f.state().replacements, 0);
        assert.deepEqual(f.phases, [true]);
        assert.deepEqual(productIdentity(f.layout.root, f.prefix), f.current);
        assert.deepEqual(f.snapshot().map(item => item.bytes), original.map(item => item.bytes));
        assert.equal(fs.statSync(path).mode & 0o777, changesMode ? 0o644 : original[1]!.mode & 0o777);
        if (changesMode) assert.match(f.state().output, /recover --repair-preference native-editor/u);
        assert.notEqual(f.inspect().revision, revision);
        assert(!fs.existsSync(pendingPath(f.prefix)));
        assert.equal(readInstallation(f.configDir, f.prefix), null);
        if (phase === 'installing') {
            assert.equal(operations, 1);
            const row = f.inspect().history[0]!;
            assert.equal(row.stage, 'reviewed');
            assert.deepEqual(readOperation(f.configDir, f.prefix, row.id).results, { package: false, integration: false, error: 'conflict' });
        } else {
            assert.equal(operations, 0);
            assert(!fs.existsSync(join(f.configDir, FILE_RULES['package-state'].path)));
        }
    });
}
test('unknown npm result is reconciled from disk without a second replacement', async (t) => {
    const f = fixture(t), install = f.npm.installArchive.bind(f.npm);
    let failed = false;
    f.npm.installArchive = async (archive, prefix) => {
        await install(archive, prefix);
        if (prefix === f.prefix && !failed) {
            failed = true;
            throw new PackageError('timeout');
        }
    };
    assert.equal(await manage(f.args(), f.options), 2);
    assert.equal(productIdentity(f.layout.root)?.version, '3.9.0');
    assert.equal(readOperation(f.configDir, f.prefix).stage, 'uncertain');
    f.clear();
    assert.equal(await manage(f.args(), f.options), 2);
    assert.equal(f.state().replacements, 1);
    f.clear();
    assert.equal(await manage(f.args('recover', ['--package', '--version', '3.9.0', '--yes']), f.options), 0, f.state().output);
    assert.equal(f.state().replacements, 1);
    assert(!fs.existsSync(pendingPath(f.prefix)));
});

test('a package review binds the renderer preference while its snapshot keeps the historical key set', t => {
    const f = fixture(t);
    f.write(AGENT_ROW_ROUTE_FILE, idleRoute('legacy', 'legacy', 'legacy'));
    const bytes = configurationBytes(f.configDir), expected = configurationHashes(bytes);
    const transaction = join(f.configDir, 'statusline_runtime', 'package-management', 'transactions', 'snapshot-compat');
    const saved = saveSnapshot(f.configDir, transaction, bytes);
    assert.deepEqual(Object.keys(saved).sort(), [...CONFIG_FILES].sort());
    assert.equal(Object.hasOwn(saved, AGENT_ROW_ROUTE_FILE), false);
    assert.deepEqual(Object.keys(readSnapshot(f.configDir, transaction, saved)).sort(), Object.keys(saved).sort());
    assertConfiguration(f.configDir, expected);
    f.write(AGENT_ROW_ROUTE_FILE, idleRoute('mod', 'builtin', 'not-installed'));
    assert.throws(() => assertConfiguration(f.configDir, expected), error => error instanceof PackageError && error.code === 'conflict');
});

test('package recovery refuses a third inventory with the same version as the verified archive', async t => {
    const f = fixture(t), install = f.npm.installArchive.bind(f.npm);
    f.npm.installArchive = async (archive, prefix) => {
        await install(archive, prefix);
        if (prefix === f.prefix) throw new PackageError('timeout');
    };
    assert.equal(await manage(f.args(), f.options), 2);
    const inventory = join(f.layout.root, 'candidate.json');
    fs.appendFileSync(inventory, '\n');
    const changed = fs.readFileSync(inventory);
    f.clear();
    assert.equal(await manage(f.args('recover', ['--package', '--version', '3.9.0', '--yes']), f.options), 2);
    assert.match(f.state().output, /conflict|changed/iu);
    assert.deepEqual(fs.readFileSync(inventory), changed);
    assert.equal(f.state().replacements, 1);
    assert(fs.existsSync(pendingPath(f.prefix)));
});
test('post-install integration failure remains incomplete and recovery preserves explicit disabled settings', async (t) => {
    const f = fixture(t), entry = productIdentity(f.layout.root)!.entry;
    f.write('statusline_runtime/installation.json', { owner: 'claude-code-statusline', schema_version: 1, backend_version: '3.8.0', launch: { executable: process.execPath, args: [entry] } });
    f.write('claude-statusline-native.json', { schema_version: 1, native_editor: false });
    let failure = true;
    f.options.host = () => [2, 1, 258];
    f.options.integrate = async (_root, _identity, _config, _host, _hashes, _workspace, dry) => {
        if (!dry && failure)
            throw new PackageError('integration_failed', 'Official validator: invalid hooks JSON');
    };
    assert.equal(await manage(f.args(), f.options), 2);
    assert.match(f.state().output, /Official validator: invalid hooks JSON/);
    const pending = readOperation(f.configDir, f.prefix);
    assert.equal(pending.results?.package, true);
    assert.equal(pending.results?.integration, false);
    assert.equal(pending.results?.error, 'integration_failed');
    failure = false;
    f.clear();
    assert.equal(await manage(f.args('recover', ['--package', '--version', '3.9.0', '--yes']), f.options), 0, f.state().output);
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, 'claude-statusline-native.json'), 'utf8')).native_editor, false);
    assert.equal(f.state().replacements, 1);
});
test('concurrent configuration changes block integration, then explicit recovery accepts the newly reviewed revision', async (t) => {
    const f = fixture(t);
    f.write('claude-statusline.json', defaultDisplay());
    f.options.checkpoint = (stage) => {
        if (stage === 'package_verified')
            f.write('claude-statusline.json', { ...defaultDisplay(), use_colors: false });
    };
    assert.equal(await manage(f.args(), f.options), 2);
    assert.match(f.state().output, /changed after review/);
    f.options.checkpoint = undefined;
    f.clear();
    assert.equal(await manage(f.args('recover', ['--package', '--version', '3.9.0', '--yes']), f.options), 0, f.state().output);
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, 'claude-statusline.json'), 'utf8')).use_colors, false);
});
test('configuration restoration is separate, revision checked and never restores execution grants or opt-outs', async (t) => {
    const f = fixture(t);
    f.write('claude-statusline.json', defaultDisplay());
    f.write('claude-statusline-native.json', { schema_version: 1, native_editor: true });
    assert.equal(await manage(f.args(), f.options), 0, f.state().output);
    const id = readInstallation(f.configDir, f.prefix)!.transaction;
    f.write('claude-statusline.json', { ...defaultDisplay(), schema_version: PACKAGE_COMPATIBILITY.read.display[1] + 1 });
    f.write('claude-statusline-native.json', { schema_version: 1, native_editor: false });
    f.write('settings.json', { env: { NEW: 'preserved' } });
    f.write(EDITOR_SHORTCUTS_FILENAME, { schema_version: 2, bindings: { terminal: { save: 'F8' } } });
    const shortcutsPath = join(f.configDir, EDITOR_SHORTCUTS_FILENAME);
    const shortcutsBefore = { bytes: fs.readFileSync(shortcutsPath), mode: fs.statSync(shortcutsPath).mode };
    f.clear();
    const args = f.args('recover', ['--restore-config', id]);
    assert.equal(await manage(args, { ...f.options, confirm: async () => { f.write('claude-statusline.json', { ...defaultDisplay(), use_colors: false }); return true; } }), 2);
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, 'claude-statusline.json'), 'utf8')).use_colors, false);
    f.clear();
    assert.equal(await manage(args, f.options), 0, f.state().output);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(f.configDir, 'claude-statusline.json'), 'utf8')), defaultDisplay());
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, 'claude-statusline-native.json'), 'utf8')).native_editor, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(f.configDir, 'settings.json'), 'utf8')), { env: { NEW: 'preserved' } });
    assert.deepEqual({ bytes: fs.readFileSync(shortcutsPath), mode: fs.statSync(shortcutsPath).mode }, shortcutsBefore);
    const transaction = readOperation(f.configDir, f.prefix, id);
    assert(transaction.snapshot && !Object.hasOwn(transaction.snapshot, EDITOR_SHORTCUTS_FILENAME));
    fs.unlinkSync(join(dirname(operationPath(transaction)), 'snapshot', 'claude-statusline.json'));
    f.clear();
    assert.equal(await manage(args, f.options), 2);
    assert.match(f.state().output, /snapshot/);
});
test('nested profile schemas, corrupt sources and unknown configuration formats fail before replacement', async (t) => {
    const f = fixture(t);
    f.write('claude-statusline-profiles.json', { version: 1, profiles: [{ id: 'profile', name: 'Future', display: { ...defaultDisplay(), schema_version: PACKAGE_COMPATIBILITY.read.display[1] + 1 } }], bindings: [] });
    assert.deepEqual(configurationCompatibility(configurationBytes(f.configDir), PACKAGE_COMPATIBILITY), ['claude-statusline-profiles.json']);
    assert.equal(await manage(f.args(), f.options), 2);
    assert.equal(f.state().replacements, 0);
    assert(!fs.existsSync(pendingPath(f.prefix)));
});

test('rollback to 3.18.0 detects new icon styles in displays and unbound Profiles before replacement', async t => {
    const f = fixture(t), previousVersion = '3.18.0';
    const current = product(f.prefix, '3.18.1');
    const compatibility = structuredClone(PACKAGE_COMPATIBILITY);
    compatibility.read.display = [1, 17];
    compatibility.editor_protocol = 33;
    const metadata = f.npm.metadata.bind(f.npm);
    f.npm.metadata = async (...args) => ({ ...await metadata(...args), compatibility });
    const conflicts: string[][] = [];
    f.options.review = review => { if ('configuration_conflicts' in review) conflicts.push(review.configuration_conflicts); };
    f.npm.installArchive = async (_archive, where) => {
        assert.notEqual(where, f.prefix, 'Review and cancellation must leave the installation in place');
        product(where, previousVersion, compatibility);
    };
    const paths = [CONFIG_FILENAME, PROFILES_FILENAME];
    const snapshot = () => paths.map(name => {
        const path = join(f.configDir, name);
        return { bytes: fs.readFileSync(path), mode: fs.statSync(path).mode };
    });
    const classic = defaultDisplay();
    classic.instances[0]!.options.icon = '🤖';
    const graphic = structuredClone(classic);
    graphic.formatting.icons = 'featured';
    const library = (display: Parameters<typeof storageDisplay>[0]) => ({
        version: 1, profiles: [{ id: 'p', name: 'Unbound', display: storageDisplay(display) }], bindings: [],
    });
    const rollback = f.args('rollback', ['--version', previousVersion]);
    for (const [display, profile, expected] of [
        [graphic, classic, [CONFIG_FILENAME]],
        [classic, graphic, [PROFILES_FILENAME]],
        [graphic, graphic, paths],
    ] as const) {
        f.clear();
        f.write(CONFIG_FILENAME, storageDisplay(display));
        f.write(PROFILES_FILENAME, library(profile));
        const before = snapshot();
        assert.equal(await manage([...rollback, '--dry-run'], f.options), 2);
        assert.deepEqual(conflicts.at(-1), expected);
        assert.match(f.state().output, /"icon_schema"/);
        assert.match(f.state().output, /v17/);
        assert.deepEqual(snapshot(), before);
        assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
    }
    f.write(CONFIG_FILENAME, storageDisplay(classic));
    f.write(PROFILES_FILENAME, library(classic));
    const before = snapshot();
    assert.equal(await manage([...rollback, '--dry-run'], f.options), 0, f.state().output);
    assert.deepEqual(conflicts.at(-1), []);
    assert.deepEqual(snapshot(), before);
    let confirmed = false;
    assert.equal(await manage(rollback, { ...f.options, confirm: async () => { confirmed = true; return false; } }), 0, f.state().output);
    assert.equal(confirmed, true);
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(productIdentity(f.layout.root, f.prefix), current);
    assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
});

test('rollback metadata checks distinguish legacy and scoped shortcut files without touching the installation', async t => {
    const f = fixture(t), current = product(f.prefix, '3.18.1');
    const targetVersion = '3.18.0', path = join(f.configDir, EDITOR_SHORTCUTS_FILENAME);
    const metadata = f.npm.metadata.bind(f.npm);
    let protocol: number;
    f.npm.metadata = async (...args) => ({ ...await metadata(...args), compatibility: { ...PACKAGE_COMPATIBILITY, editor_protocol: protocol } });
    f.npm.download = async () => assert.fail('A metadata check or incompatible target must not download an archive');
    const scoped = { schema_version: 2, bindings: { save: 'Z', terminal: { 'remove-item': 'J' } } };
    const legacy = { schema_version: 1, bindings: { save: 'Z' } };
    const pause = { schema_version: 1, bindings: { save: 'Z', 'pause-progress': 'M' } };
    const projectedPause = { schema_version: 1, bindings: { save: 'Z', 'pause-progress': 'Ctrl+D' } };
    const future = { ...scoped, schema_version: 3 };
    const invalid = { schema_version: 1, bindings: { save: 'Ctrl+A' } };
    const cases = [
        [legacy, PAUSE_PROGRESS_PROTOCOL - 2, true],
        [legacy, PAUSE_PROGRESS_PROTOCOL - 1, true],
        [pause, PAUSE_PROGRESS_PROTOCOL - 1, false],
        [pause, PAUSE_PROGRESS_PROTOCOL, true],
        [projectedPause, PAUSE_PROGRESS_PROTOCOL - 1, false],
        [projectedPause, PAUSE_PROGRESS_PROTOCOL, true],
        [pause, PAUSE_PROGRESS_PROTOCOL - 1, false, EDITOR_SHORTCUTS_MAX_BYTES],
        [pause, PAUSE_PROGRESS_PROTOCOL - 1, true, EDITOR_SHORTCUTS_MAX_BYTES + 1],
        [scoped, SCOPED_SHORTCUTS_PROTOCOL - 1, false],
        [scoped, SCOPED_SHORTCUTS_PROTOCOL, true],
        [future, SCOPED_SHORTCUTS_PROTOCOL - 1, true],
        [invalid, SCOPED_SHORTCUTS_PROTOCOL - 1, true],
    ] as const;
    for (const [document, version, compatible, size] of cases) {
        protocol = version;
        f.write(EDITOR_SHORTCUTS_FILENAME, document);
        if (size !== undefined) fs.writeFileSync(path, JSON.stringify(document).padEnd(size, ' '));
        if (document === projectedPause) {
            const current = readEditorShortcuts(f.configDir, createStorage());
            assert.equal(current.warning?.key, 'shortcuts.ignored-bindings');
            assert.deepEqual(current.bindings, { save: 'Z' });
        }
        if (size !== undefined && size > EDITOR_SHORTCUTS_MAX_BYTES)
            assert.equal(readEditorShortcuts(f.configDir, createStorage()).warning?.key, 'shortcuts.read-failed');
        const initial = { bytes: fs.readFileSync(path), mode: fs.statSync(path).mode };
        for (const flag of compatible ? ['--check'] : ['--check', '--dry-run']) {
            f.clear();
            assert.equal(await manage(f.args('rollback', ['--version', targetVersion, flag, '--json']), f.options), compatible ? 0 : 2, f.state().output);
            const review = JSON.parse(f.state().output);
            assert.deepEqual(review.reasons, compatible ? [] : ['shortcut_schema']);
            assert.deepEqual(review.configuration_conflicts, compatible ? [] : [EDITOR_SHORTCUTS_FILENAME]);
            assert.equal(review.target, targetVersion);
            assert.equal(review.compatible, compatible);
            assert.equal(review.artifact_verified, false);
            assert.deepEqual({ bytes: fs.readFileSync(path), mode: fs.statSync(path).mode }, initial);
            assert.deepEqual(productIdentity(f.layout.root, f.prefix), current);
            assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
            assert.equal(fs.existsSync(join(f.configDir, 'statusline_runtime', 'install.lock')), false);
        }
    }
});

test('rollback metadata checks skip staging and dry runs verify an isolated archive', async t => {
    const f = fixture(t), previousVersion = '3.7.1', current = productIdentity(f.layout.root, f.prefix);
    const download = f.npm.download.bind(f.npm);
    let downloads = 0, staged = 0;
    f.npm.download = async (candidate, where) => {
        downloads++;
        return download(candidate, where);
    };
    f.npm.installArchive = async (_archive, prefix) => {
        assert.notEqual(prefix, f.prefix);
        staged++;
        product(prefix, previousVersion);
    };
    for (const [flag, verified, count] of [['--check', false, 0], ['--dry-run', true, 1]] as const) {
        f.clear();
        assert.equal(await manage(f.args('rollback', ['--version', previousVersion, flag, '--json']), f.options), 0, f.state().output);
        const review = JSON.parse(f.state().output);
        assert.equal(review.target, previousVersion);
        assert.equal(review.artifact_verified, verified);
        assert.equal(downloads, count);
        assert.equal(staged, count);
        assert.deepEqual(productIdentity(f.layout.root, f.prefix), current);
        assert(!fs.existsSync(f.configDir));
        assert(!fs.existsSync(pendingPath(f.prefix)));
    }
});

for (const phase of ['confirmation', 'before mutation', 'installing'] as const) {
    test('shortcut changes during ' + phase + ' invalidate the package review before replacement', async t => {
        const f = fixture(t), context = { configDir: f.configDir, origin: f.options.origin, hostVersion: () => null };
        const current = productIdentity(f.layout.root, f.prefix)!;
        const initialRevision = inspectPackage(context, f.prefix).revision;
        const shortcutFile = { schema_version: 1, bindings: { save: 'Z' } };
        const change = () => f.write(EDITOR_SHORTCUTS_FILENAME, shortcutFile);
        const options: ManagementEnvironment = { ...f.options };
        if (phase === 'confirmation') options.confirm = async () => { change(); return true; };
        else if (phase === 'before mutation') options.beforeMutation = change;
        else options.checkpoint = stage => { if (stage === 'installing') change(); };
        const failures: string[] = [];
        options.failure = reason => failures.push(reason);
        assert.equal(await manage(f.args(), options), 2, f.state().output);
        assert.deepEqual(failures, ['conflict']);
        assert.equal(f.state().replacements, 0);
        assert.deepEqual(productIdentity(f.layout.root, f.prefix), current);
        const path = join(f.configDir, EDITOR_SHORTCUTS_FILENAME);
        assert.equal(fs.readFileSync(path, 'utf8'), JSON.stringify(shortcutFile));
        assert.notEqual(inspectPackage(context, f.prefix).revision, initialRevision);
        assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
        assert.equal(readInstallation(f.configDir, f.prefix), null);
        if (phase === 'installing') {
            const row = inspectPackage(context, f.prefix).history[0]!;
            assert.equal(row.stage, 'reviewed');
            assert.deepEqual(readOperation(f.configDir, f.prefix, row.id).results,
                { package: false, integration: false, error: 'conflict' });
            f.clear();
            assert.equal(await manage(f.args(), f.options), 0, f.state().output);
            assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
            assert.equal(fs.readFileSync(path, 'utf8'), JSON.stringify(shortcutFile));
        }
    });
}

test('a rejected rollback before npm leaves new scoped keys usable and permits a fresh package review', async t => {
    const f = fixture(t), original = product(f.prefix, '3.18.1');
    const old = { ...PACKAGE_COMPATIBILITY, editor_protocol: SCOPED_SHORTCUTS_PROTOCOL - 1 };
    const metadata = f.npm.metadata.bind(f.npm);
    f.npm.metadata = async (...args) => ({ ...await metadata(...args), compatibility: old });
    f.npm.installArchive = async (_archive, prefix) => {
        assert.notEqual(prefix, f.prefix);
        product(prefix, '3.18.0', old);
    };
    const args = f.args('rollback', ['--version', '3.18.0']);
    const document = { schema_version: 2, bindings: { native: { save: null }, terminal: { save: 'F8' } } };
    const reasons: string[] = [];
    assert.equal(await manage(args, { ...f.options, failure: reason => reasons.push(reason), checkpoint(stage) {
        if (stage === 'installing') f.write(EDITOR_SHORTCUTS_FILENAME, document);
    } }), 2);
    assert.deepEqual(reasons, ['conflict']);
    assert.deepEqual(productIdentity(f.layout.root, f.prefix), original);
    assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
    assert.equal(readInstallation(f.configDir, f.prefix), null);
    f.clear();
    assert.equal(await manage([...args, '--check', '--json'], f.options), 2);
    assert.deepEqual(JSON.parse(f.state().output).reasons, ['shortcut_schema']);
    assert.deepEqual(readEditorShortcuts(f.configDir, createStorage()).bindings, document.bindings);
});

test('a change during final verification preserves the replaced package transaction for recovery', async t => {
    const f = fixture(t), validate = f.npm.validateStaged.bind(f.npm);
    let passes = 0;
    const changed = { terminal: { save: 'F8' } };
    f.npm.validateStaged = async (prefix, target) => {
        const result = await validate(prefix, target);
        if (prefix === f.prefix && ++passes === 2) setEditorShortcuts(f.configDir, changed, null, createStorage());
        return result;
    };
    assert.equal(await manage(f.args(), f.options), 2);
    const pending = readOperation(f.configDir, f.prefix);
    assert.equal(pending.stage, 'uncertain');
    assert.deepEqual(pending.results, { package: true, integration: false, error: 'conflict' });
    assert.equal(readInstallation(f.configDir, f.prefix), null);
    assert.equal(await manage(f.args('recover', ['--package', '--yes']), f.options), 0, f.state().output);
    assert.equal(f.state().replacements, 1);
    assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
    assert.deepEqual(readEditorShortcuts(f.configDir, createStorage()).bindings, changed);
});

for (const installFails of [false, true]) {
    test('a shortcut writer cannot overlap npm replacement and can save after npm ' + (installFails ? 'fails' : 'completes'), async t => {
        const f = fixture(t), io = createStorage(), original = setEditorShortcuts(f.configDir, { save: 'Z' }, null, io);
        const path = join(f.configDir, EDITOR_SHORTCUTS_FILENAME);
        const snapshot = () => ({ bytes: fs.readFileSync(path), mode: fs.statSync(path).mode });
        const initial = snapshot(), changed = { terminal: { save: 'F8' } };
        const { spawnSync } = await import('node:child_process');
        const writer = `
            import { setEditorShortcuts } from ${JSON.stringify(new URL('../src/config/editor-shortcuts.js', import.meta.url).href)};
            import { configurationLockPath, createStorage } from ${JSON.stringify(new URL('../src/config/storage.js', import.meta.url).href)};
            import { FileLockBusyError, lock } from ${JSON.stringify(import.meta.resolve('@fbincon/statusline-platform/files'))};
            const io = createStorage();
            let busy = false;
            io.lock = (directory, callback) => {
                let release;
                try { release = lock(configurationLockPath(directory), true); }
                catch (error) { busy = error instanceof FileLockBusyError; throw error; }
                try { return callback(); } finally { release(); }
            };
            const [directory, revision, serialized] = process.argv.slice(1);
            try {
                const result = setEditorShortcuts(directory, JSON.parse(serialized), revision, io);
                console.log(JSON.stringify(result));
            } catch (error) {
                console.log(JSON.stringify({ busy, key: error.key, code: error.code }));
            }
        `;
        const install = f.npm.installArchive.bind(f.npm), validate = f.npm.validateStaged.bind(f.npm);
        let attempted = false;
        f.npm.installArchive = async (archive, prefix) => {
            if (prefix === f.prefix) {
                await new Promise<void>(resolve => setImmediate(resolve));
                attempted = true;
                const attempt = spawnSync(process.execPath,
                    ['--input-type=module', '-e', writer, f.configDir, original.revision!, JSON.stringify(changed)],
                    { encoding: 'utf8', timeout: 10_000 });
                assert.equal(attempt.status, 0, attempt.error?.message ?? attempt.stderr);
                assert.deepEqual(JSON.parse(attempt.stdout), { busy: true, key: 'shortcuts.write-failed', code: 'io_error' });
                assert.deepEqual(snapshot(), initial);
            }
            await install(archive, prefix);
            if (prefix === f.prefix && installFails) throw new PackageError('timeout');
        };
        f.npm.validateStaged = async (prefix, target) => {
            if (prefix === f.prefix) assert.deepEqual(readEditorShortcuts(f.configDir, io), original);
            return validate(prefix, target);
        };
        const failures: string[] = [];
        assert.equal(await manage(f.args(), { ...f.options, failure: reason => failures.push(reason) }), installFails ? 2 : 0, f.state().output);
        assert.deepEqual(failures, installFails ? ['timeout'] : []);
        assert(attempted);
        assert.equal(f.state().replacements, 1);
        assert.deepEqual(snapshot(), initial);
        assert.deepEqual(setEditorShortcuts(f.configDir, changed, original.revision, io).bindings, changed);
    });
}

for (const observed of ['original', 'incomplete', 'target'] as const) {
    test('recovery with newer shortcuts handles a recorded ' + observed + ' installation safely', async t => {
        const f = fixture(t), before = product(f.prefix, '3.9.1'), targetVersion = '3.9.0';
        const compatibility = { ...PACKAGE_COMPATIBILITY, editor_protocol: SCOPED_SHORTCUTS_PROTOCOL - 1 };
        const metadata = f.npm.metadata.bind(f.npm);
        f.npm.metadata = async (...args) => ({ ...await metadata(...args), compatibility });
        const installArchive = f.npm.installArchive.bind(f.npm);
        f.npm.installArchive = async (archive, prefix) => {
            await installArchive(archive, prefix);
            product(prefix, targetVersion, compatibility);
        };
        const operation = startOperation(f.configDir, f.prefix, targetVersion, f.layout.registry, before, 'rollback');
        operation.target = await f.npm.metadata(targetVersion, f.layout);
        operation.beforeCompatibility = PACKAGE_COMPATIBILITY;
        operation.snapshot = saveSnapshot(f.configDir, dirname(operationPath(operation)), packageConfigurationBytes(f.configDir));
        operation.stage = observed === 'original' ? 'reviewed' : 'uncertain';
        saveOperation(operation);
        f.write(EDITOR_SHORTCUTS_FILENAME, { schema_version: 2, bindings: { terminal: { save: 'F8' } } });
        const path = join(f.configDir, EDITOR_SHORTCUTS_FILENAME);
        const snapshot = () => ({ bytes: fs.readFileSync(path), mode: fs.statSync(path).mode });
        const initial = snapshot();
        if (observed !== 'original') {
            const replacement = product(f.prefix, targetVersion, compatibility);
            if (observed === 'incomplete') {
                removeTree(replacement.entry);
                assert.equal(fs.existsSync(replacement.entry), false);
            }
        }
        const operationBytes = fs.readFileSync(operationPath(operation));
        const recover = f.args('recover', ['--package', '--version', targetVersion]);
        assert.equal(await manage([...recover, '--dry-run', '--json'], f.options), observed === 'original' ? 2 : 0, f.state().output);
        const review = JSON.parse(f.state().output);
        assert.deepEqual(review.reasons, observed === 'original' ? ['shortcut_schema'] : []);
        assert.deepEqual(review.configuration_conflicts, [EDITOR_SHORTCUTS_FILENAME]);
        assert.equal(review.artifact_verified, observed !== 'original');
        assert.deepEqual(fs.readFileSync(operationPath(operation)), operationBytes);
        assert.deepEqual(snapshot(), initial);
        f.clear();
        assert.equal(await manage([...recover, '--yes'], f.options), observed === 'original' ? 2 : 0, f.state().output);
        assert.equal(productIdentity(f.layout.root, f.prefix)?.version, observed === 'original' ? before.version : targetVersion);
        assert.equal(f.state().replacements, observed === 'incomplete' ? 1 : 0);
        assert.equal(fs.existsSync(pendingPath(f.prefix)), observed === 'original');
        assert.deepEqual(snapshot(), initial);
        if (observed === 'original') assert.deepEqual(fs.readFileSync(operationPath(operation)), operationBytes);
        else assert.equal(readOperation(f.configDir, f.prefix, operation.id).stage, 'complete');
    });
}

test('downgrade compatibility detects a registry containing a following GitHub source', t => {
    const f = fixture(t), name = 'claude-statusline-sources.json';
    const older = structuredClone(PACKAGE_COMPATIBILITY);
    older.read.sources = [1, 3];
    const source = {
        id: 'forge', name: 'Forge', kind: 'github', scope: { project: f.configDir, session: null, agent: null },
        ttl_seconds: 300, settings: { host: 'github.com', repository: 'owner/repo', account: 'owner', branch: 'current', pr: 12 },
        enabled: false, revision: 'r1',
    };
    const registry = { version: 3, sources: [source], bindings: [], automatic: [] };
    f.write(name, registry);
    assert.deepEqual(configurationCompatibility(configurationBytes(f.configDir), older), []);
    const following = { ...source, settings: { ...source.settings, branch: null, pr: null } };
    f.write(name, { ...registry, sources: [following] });
    assert.deepEqual(configurationCompatibility(configurationBytes(f.configDir), PACKAGE_COMPATIBILITY), [name], 'Null is not valid in a v3 registry');

    f.write(name, { ...registry, version: 4, sources: [following] });
    const path = join(f.configDir, name), before = fs.readFileSync(path);
    assert.deepEqual(configurationCompatibility(configurationBytes(f.configDir), PACKAGE_COMPATIBILITY), []);
    assert.deepEqual(configurationCompatibility(configurationBytes(f.configDir), older), [name]);
    assert.deepEqual(fs.readFileSync(path), before);
});
test('a surviving executor blocks recovery after its transaction owner exits', async (t) => {
    const f = fixture(t);
    f.options.checkpoint = stage => {
        if (stage === 'package_verified')
            throw new PackageError('interrupted');
    };
    assert.equal(await manage(f.args(), f.options), 130);
    const operation = readOperation(f.configDir, f.prefix);
    operation.executors = [{ pid: process.pid, token: processToken(process.pid)! }];
    saveOperation(operation);
    f.options.checkpoint = undefined;
    f.clear();
    assert.equal(await manage(f.args('recover', ['--package', '--version', '3.9.0', '--yes']), f.options), 2);
    assert.equal(f.state().replacements, 1);
    operation.executors = [];
    saveOperation(operation);
    f.clear();
    assert.equal(await manage(f.args('recover', ['--package', '--version', '3.9.0', '--yes']), f.options), 0, f.state().output);
});
test('an unverifiable surviving executor blocks recovery without changing its transaction or configuration', async t => {
    const f=fixture(t);f.options.checkpoint=stage=>{if(stage==='package_verified')throw new PackageError('interrupted');};
    assert.equal(await manage(f.args(),f.options),130);f.options.checkpoint=undefined;
    const operation=readOperation(f.configDir,f.prefix),pid=999999997;
    operation.executors=[{pid,token:'unverifiable-creation-token'}];saveOperation(operation);
    const read=mutableFs.readFileSync;
    // Model a still-existing process whose creation identity cannot be read.
    // No signal is sent and no real foreign process is selected.
    t.mock.method(process,'kill',()=>true);
    t.mock.method(mutableFs,'readFileSync',(...args:Parameters<typeof mutableFs.readFileSync>)=>{
        if(String(args[0])===`/proc/${pid}/stat`)throw Object.assign(new Error('Identity denied'),{code:'EACCES'});
        return read(...args);
    });syncBuiltinESMExports();
    try {
        assert.equal(inspectPackage({configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null},f.prefix).pending?.running,null);
        observeOperation(operation)(null);assert.deepEqual(readOperation(f.configDir,f.prefix).executors,[{pid,token:'unverifiable-creation-token'}]);
        const before=fs.readFileSync(operationPath(operation)),configuration=configurationBytes(f.configDir);
        f.clear();assert.equal(await manage(f.args('recover',['--package','--version','3.9.0','--yes']),f.options),2,f.state().output);
        assert.match(f.state().output,/executor|running|busy/);assert.equal(f.state().replacements,1);
        assert.deepEqual(fs.readFileSync(operationPath(operation)),before);assert.deepEqual(configurationBytes(f.configDir),configuration);assert(fs.existsSync(pendingPath(f.prefix)));
    }finally{t.mock.restoreAll();syncBuiltinESMExports();}
});
test('the prefix lock serializes package changes across distinct configuration directories', async (t) => {
    const f = fixture(t);
    let other: number | undefined;
    const install = f.npm.installArchive.bind(f.npm);
    f.npm.installArchive = async (archive, prefix) => {
        if (prefix === f.prefix) {
            const args = f.args();
            args[args.indexOf('--config-dir') + 1] = join(f.temporary, 'other-config');
            other = await manage(args, { ...f.options, checkpoint: undefined });
        }
        await install(archive, prefix);
    };
    assert.equal(await manage(f.args(), f.options), 0, f.state().output);
    assert.equal(other, 2);
    assert.equal(f.state().replacements, 1);
});
test('an interrupted first install can repair its partial package without inventing a configuration backup', async (t) => {
    const f = fixture(t);
    removeTree(f.layout.root);assert(!fs.existsSync(f.layout.root));
    fs.mkdirSync(f.layout.root, { recursive: true });
    fs.writeFileSync(join(f.layout.root, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version: '3.9.0' }));
    const operation = startOperation(f.configDir, f.prefix, '3.9.0', f.layout.registry, null);
    operation.stage = 'installing';
    saveOperation(operation);
    assert.equal(await manage(f.args('recover', ['--package', '--version', '3.9.0', '--yes']), f.options), 0, f.state().output);
    assert.equal(productIdentity(f.layout.root)?.version, '3.9.0');
    assert.equal(f.state().replacements, 1);
    assert(!fs.existsSync(join(f.configDir, 'claude-statusline.json')));
    assert.match(f.state().output, /Configuration snapshot: —/);
});
test('default rollback selects the previous successful artifact while retaining current compatible display choices', async (t) => {
    const f = fixture(t);
    f.write('claude-statusline.json', defaultDisplay());
    assert.equal(await manage(f.args(), f.options), 0, f.state().output);
    f.write('claude-statusline.json', { ...defaultDisplay(), use_colors: false });
    f.npm.installArchive = async (_archive, prefix) => { product(prefix, '3.8.0'); };
    f.clear();
    assert.equal(await manage(f.args('rollback'), f.options), 0, f.state().output);
    assert.equal(productIdentity(f.layout.root)?.version, '3.8.0');
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, 'claude-statusline.json'), 'utf8')).use_colors, false);
    assert.equal(readInstallation(f.configDir, f.prefix)?.previous?.version, '3.9.0');
});
test('explicit configuration restoration remains available without npm', async (t) => {
    const f = fixture(t);
    f.write('claude-statusline.json', defaultDisplay());
    assert.equal(await manage(f.args(), f.options), 0, f.state().output);
    const id = readInstallation(f.configDir, f.prefix)!.transaction;
    f.write('claude-statusline.json', { ...defaultDisplay(), use_colors: false });
    f.npm.layout = async () => { throw new Error('npm unavailable'); };
    f.clear();
    assert.equal(await manage(f.args('recover', ['--restore-config', id]), f.options), 0, f.state().output);
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, 'claude-statusline.json'), 'utf8')).use_colors, true);
});
test('the original CLI and bootstrap imports leave native package modules unloaded before replacement', async () => {
    const { spawnSync } = await import('node:child_process');
    const program = `import {createRequire} from 'node:module';await import(${JSON.stringify(new URL('../src/main.js', import.meta.url).href)});await import(${JSON.stringify(new URL('../src/management/bootstrap.js', import.meta.url).href)});const keys=Object.keys(createRequire(import.meta.url).cache);if(keys.some(k=>k.endsWith('.node')))throw new Error('Native module loaded before independent runner');`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', program], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
});
test('independent execution preserves relative prefix/config paths and treats a blank config override as unset', async (t) => {
    const f = fixture(t), { managementPaths } = await import('../src/management/bootstrap.js');
    const prepared = managementPaths(['update', '--prefix', './global', '--config-dir=./claude'], { CLAUDE_CONFIG_DIR: './environment-config', KEEP: 'literal' }, f.temporary);
    assert.deepEqual(prepared.args, ['update', '--prefix', join(f.temporary, 'global'), '--config-dir=' + join(f.temporary, 'claude')]);
    assert.equal(prepared.environment.CLAUDE_CONFIG_DIR, join(f.temporary, 'environment-config'));
    assert.equal(prepared.environment.KEEP, 'literal');
    assert.equal(managementPaths(['update'], { CLAUDE_CONFIG_DIR: '   ' }, f.temporary).environment.CLAUDE_CONFIG_DIR, undefined);
});

// Editor reviews share UPDATE-01, but never enter its mutation/transaction branch.
import { inspectPackage } from '../src/management/inspection.js';
import { readRegular } from '../src/recovery/journal.js';
import { reviewPackage } from '../src/management/review.js';
import { startPackageReview, packageReviewJob, reviewFolder, writeReviewRecord, type ReviewRecord, REVIEW_DEADLINE_MS } from '../src/management/review-jobs.js';
import type { PackageReviewRequest } from '@fbincon/statusline-core/contracts/ui';
test('ordinary npm manifest permissions do not become recovery permissions or write configuration', t => {
    const f = fixture(t), context = { configDir: f.configDir, origin: f.options.origin, hostVersion: () => null };
    const path = join(f.layout.root, 'package.json'), bytes = fs.readFileSync(path);
    for (const mode of [0o600, 0o644, 0o664]) {
        fs.chmodSync(path, mode);
        const before = fs.statSync(path).mode;
        const status = inspectPackage(context, f.prefix);
        assert.equal(status.current, '3.8.0');
        assert.equal(status.compatible, true, JSON.stringify(status.reasons));
        assert.deepEqual(status.reasons, []);
        assert.deepEqual(fs.readFileSync(path), bytes);
        assert.equal(fs.statSync(path).mode, before);
        assert(!fs.existsSync(f.configDir));
        assert.equal(f.state().metadata, 0);
        if (process.platform !== 'win32' && mode !== 0o600) assert.throws(() => readRegular(path), /non-private/);
    }
});
test('local package inspection performs no npm calls and reports corrupt backups without repairing them', t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null};
    const state=inspectPackage(context,f.prefix);
    assert.equal(state.current,'3.8.0');assert.equal(state.prefix,f.prefix);assert.equal(f.state().metadata,0);assert(!fs.existsSync(f.configDir));
    const operation=startOperation(f.configDir,f.prefix,'3.9.0',f.layout.registry,productIdentity(f.layout.root,f.prefix)!);
    operation.snapshot=Object.fromEntries(Object.keys(configurationBytes(f.configDir)).map(key=>[key,'0'.repeat(64)]));saveOperation(operation);
    const raw=fs.readFileSync(operationPath(operation));
    const result=inspectPackage(context,f.prefix);
    assert.equal(result.pending?.backup,'invalid');assert.equal(result.history[0]?.backup,'invalid');
    assert.deepEqual(fs.readFileSync(operationPath(operation)),raw);
});
test('editor metadata and verified reviews distinguish artifact verification and preserve all installed bytes',async t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null},before=fs.readFileSync(join(f.layout.root,'candidate.json'));
    const status=inspectPackage(context,f.prefix);
    const request:PackageReviewRequest={action:'check',prefix:f.prefix,expected_revision:status.revision,target:null,channel:'latest',backup_id:null,expected_integrity:null};
    const metadata=await reviewPackage(request,context,f.options);assert.equal(metadata.artifact_verified,false);assert.equal(metadata.target,'3.9.0');
    const verified=await reviewPackage({...request,action:'update',target:metadata.target,channel:null,expected_integrity:metadata.integrity},context,f.options);
    assert.equal(verified.artifact_verified,true);assert.equal(f.state().replacements,0);
    assert.deepEqual(fs.readFileSync(join(f.layout.root,'candidate.json')),before);assert(!fs.existsSync(f.configDir));assert(!fs.existsSync(pendingPath(f.prefix)));
});
test('an editor integrity review stages the same recorded build without replacing it', async t => {
    const f = fixture(t);
    assert.equal(await manage(f.args(), f.options), 0, f.state().output);
    const context = { configDir: f.configDir, origin: f.options.origin, hostVersion: () => null };
    const selected = inspectPackage(context, f.prefix);
    assert.equal(selected.installation?.state, 'verified');
    const request: PackageReviewRequest = { action: 'check', prefix: f.prefix, expected_revision: selected.revision,
        target: selected.current, channel: null, backup_id: null, expected_integrity: null, installation_details: true };
    const download = f.npm.download;
    let downloads = 0;
    f.npm.download = async (...args) => { downloads++; return download(...args); };
    const metadata = await reviewPackage(request, context, f.options);
    assert.equal(metadata.unchanged, true);
    assert.equal(metadata.artifact_verified, false);
    assert.equal(downloads, 0);
    const checked = await reviewPackage({ ...request, action: 'update', expected_integrity: metadata.integrity }, context, f.options);
    assert.equal(downloads, 1);
    assert.equal(checked.artifact_verified, true);
    assert.equal(checked.unchanged, true);
    assert.equal(checked.target_build?.inventory_sha256, selected.installation?.inventory_sha256);
    assert.equal(f.state().replacements, 1);
    assert.equal(inspectPackage(context, f.prefix).revision, selected.revision);
    assert(!fs.existsSync(pendingPath(f.prefix)));
});
test('stale identity and changed integrity block editor reviews before downloading or replacing anything',async t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null};
    const request:PackageReviewRequest={action:'update',prefix:f.prefix,expected_revision:inspectPackage(context,f.prefix).revision,target:'3.9.0',channel:null,backup_id:null,expected_integrity:'sha512-'+Buffer.alloc(64).toString('base64')};
    f.npm.download=async()=>assert.fail('Unreviewed integrity must not be downloaded');
    await assert.rejects(reviewPackage(request,context,f.options),/integrity/);
    f.write('claude-statusline.json',defaultDisplay());
    await assert.rejects(reviewPackage(request,context,f.options),/conflict/);assert.equal(f.state().replacements,0);
});
test('package review worker ownership prevents another view from cancelling it',async t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null};
    const request:PackageReviewRequest={action:'check',prefix:f.prefix,expected_revision:inspectPackage(context,f.prefix).revision,target:null,channel:'latest',backup_id:null,expected_integrity:null};
    const owner='viewer-test-owner-123456789',job=startPackageReview(context,request,owner),folder=reviewFolder(job.id);
    assert.throws(()=>packageReviewJob(context,job.id,'viewer-other-owner-123456789',true),/identity/);
    assert(!fs.existsSync(join(folder,'cancel.json')));
    // Cancellation can return before process exit is confirmed. The caller must
    // reconcile it again; a stopped worker never removes its own loaded runner.
    const until=Date.now()+25000;let cancelled=packageReviewJob(context,job.id,owner,true);
    while(fs.existsSync(folder)&&Date.now()<until){await new Promise(resolve=>setTimeout(resolve,50));cancelled=packageReviewJob(context,job.id,owner,true);}
    assert.equal(cancelled.state,'cancelled');
    assert(!fs.existsSync(folder),'Confirmed cancelled worker cleanup: '+JSON.stringify(cancelled));assert(!fs.existsSync(f.configDir));
});
test('review startup grace excludes runner preparation while the overall deadline stays bounded',t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null},id='review-'+randomUUID(),owner='viewer-startup-grace-123456789';
    const request:PackageReviewRequest={action:'check',prefix:f.prefix,expected_revision:inspectPackage(context,f.prefix).revision,target:null,channel:'latest',backup_id:null,expected_integrity:null};
    const record:ReviewRecord={configDir:f.configDir,origin:f.options.origin,pid:null,token:null,launched_at:new Date().toISOString(),job:{version:1,id,owner,state:'running',started_at:new Date(Date.now()-60000).toISOString(),finished_at:null,request,review:null,error:null}};
    t.after(()=>removeTree(reviewFolder(id)));writeReviewRecord(record);
    assert.equal(packageReviewJob(context,id,owner).state,'running');
    record.launched_at=new Date(Date.now()-16000).toISOString();writeReviewRecord(record);assert.equal(packageReviewJob(context,id,owner).error,'interrupted');
    delete record.launched_at;writeReviewRecord(record);assert.equal(packageReviewJob(context,id,owner).error,'interrupted');
    record.pid=process.pid;record.token=null;writeReviewRecord(record);assert.equal(packageReviewJob(context,id,owner).state,'running','Unknown identity must retain the worker and its files until the overall deadline');
    record.launched_at=new Date().toISOString();record.job.started_at=new Date(Date.now()-REVIEW_DEADLINE_MS-1).toISOString();writeReviewRecord(record);assert.equal(packageReviewJob(context,id,owner).error,'interrupted');
});
function publishAfterReviewSnapshot(t:TestContext,path:string,publish:()=>void):()=>boolean{
    const open=mutableFs.openSync,close=mutableFs.closeSync;let descriptor:number|undefined,published=false;
    t.mock.method(mutableFs,'openSync',(...args:Parameters<typeof mutableFs.openSync>)=>{
        const fd=open(...args);if(String(args[0])===path&&!published)descriptor=fd;return fd;
    });
    t.mock.method(mutableFs,'closeSync',(fd:number)=>{
        const result=close(fd);
        // Publish after reading the old snapshot, without retaining a Windows
        // read handle that disallows replacement on supported older Node builds.
        if(fd===descriptor&&!published){published=true;publish();}
        return result;
    });syncBuiltinESMExports();
    return ()=>published;
}
test('review exit reconciles a final atomic publication instead of failing an older running snapshot',async t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null},id='review-'+randomUUID(),owner='viewer-review-exit-123456789';
    const request:PackageReviewRequest={action:'check',prefix:f.prefix,expected_revision:inspectPackage(context,f.prefix).revision,target:null,channel:'latest',backup_id:null,expected_integrity:null};
    const review=await reviewPackage(request,context,f.options),{spawnSync}=await import('node:child_process'),worker=spawnSync(process.execPath,['-e','']);
    assert.equal(worker.status,0);assert(worker.pid>0);
    const record:ReviewRecord={configDir:f.configDir,origin:f.options.origin,pid:worker.pid,token:'exited-worker',launched_at:new Date(Date.now()-16000).toISOString(),job:{version:1,id,owner,state:'running',started_at:new Date(Date.now()-20000).toISOString(),finished_at:null,request,review:null,error:null}};
    const folder=reviewFolder(id),path=join(folder,'job.json'),before=configurationBytes(f.configDir);
    t.after(()=>removeTree(folder));
    for(const state of ['complete','failed','cancelled','running'] as const){
        writeReviewRecord(record);
        const final=structuredClone(record);final.job.state=state;
        if(state==='running'){final.pid=process.pid;final.token=null;}
        else{final.job.finished_at=new Date().toISOString();final.job.review=state==='complete'?review:null;final.job.error=state==='failed'?'integrity':null;}
        const published=publishAfterReviewSnapshot(t,path,()=>writeReviewRecord(final));
        try{
            assert.deepEqual(packageReviewJob(context,id,owner),final.job,state);assert(published());
            assert(fs.existsSync(folder));assert.deepEqual(JSON.parse(fs.readFileSync(path,'utf8')),final);
            assert.deepEqual(configurationBytes(f.configDir),before);
        }finally{t.mock.restoreAll();syncBuiltinESMExports();}
    }
});
test('review reconciliation rechecks ownership and the current configuration revision',t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null},id='review-'+randomUUID(),owner='viewer-review-identity-123456789';
    const request:PackageReviewRequest={action:'check',prefix:f.prefix,expected_revision:inspectPackage(context,f.prefix).revision,target:null,channel:'latest',backup_id:null,expected_integrity:null};
    const record:ReviewRecord={configDir:f.configDir,origin:f.options.origin,pid:null,token:null,launched_at:new Date(Date.now()-16000).toISOString(),job:{version:1,id,owner,state:'running',started_at:new Date(Date.now()-20000).toISOString(),finished_at:null,request,review:null,error:null}};
    const folder=reviewFolder(id),path=join(folder,'job.json');t.after(()=>removeTree(folder));
    for(const change of ['owner','configuration','revision'] as const){
        writeReviewRecord(record);const final=structuredClone(record);final.job.state='complete';final.job.finished_at=new Date().toISOString();
        if(change==='owner')final.job.owner='viewer-other-owner-123456789';
        if(change==='configuration')final.configDir=join(f.temporary,'other-config');
        const published=publishAfterReviewSnapshot(t,path,()=>{writeReviewRecord(final);if(change==='revision')f.write('claude-statusline.json',defaultDisplay());});
        try{
            if(change==='revision'){const job=packageReviewJob(context,id,owner);assert.equal(job.state,'failed');assert.equal(job.error,'conflict');}
            else assert.throws(()=>packageReviewJob(context,id,owner),/identity/);
            assert(published());assert(fs.existsSync(folder));assert.deepEqual(JSON.parse(fs.readFileSync(path,'utf8')),final);
        }finally{t.mock.restoreAll();syncBuiltinESMExports();}
    }
});

import { executionFolder, writeExecution, readExecution, executeReviewed, detachExecution, type ExecutionRecord } from '../src/management/execution.js';
import { reviewHistory, cleanupHistory } from '../src/management/history.js';
import { finishOperation } from '../src/management/store.js';
import mutableFs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
async function reviewedExecution(f:ReturnType<typeof fixture>):Promise<ExecutionRecord>{
    const context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null},status=inspectPackage(context,f.prefix);
    const request:PackageReviewRequest={action:'update',prefix:f.prefix,expected_revision:status.revision,target:'3.9.0',channel:null,backup_id:null,expected_integrity:null};
    const review=await reviewPackage(request,context,{...f.options,host:()=>null});
    const id='execution-00000000-0000-0000-0000-000000000001',folder=executionFolder(f.configDir,id),stamp=new Date().toISOString();
    const record:ExecutionRecord={schema_version:1,owner:'viewer-test-owner-12345',configDir:f.configDir,origin:f.options.origin,request,review,pid:null,token:null,value:{version:1,id,transaction_id:null,action:'update',prefix:f.prefix,state:'running',stage:'queued',started_at:stamp,updated_at:stamp,finished_at:null,error:null,running:null,results:{package:null,integration:null,configuration:null},control:{executable:process.execPath,args:[join(folder,'runner/bin/claude-statusline.js')],config_dir:f.configDir}}};
    fs.mkdirSync(folder,{recursive:true,mode:0o700});writeExecution(record);return record;
}
test('reviewed editor execution rechecks identity, persists transaction progress and preserves user configuration',async t=>{
    const f=fixture(t);f.write('settings.json',{env:{KEEP:'yes'}});const before=configurationBytes(f.configDir),record=await reviewedExecution(f);
    assert.equal(await executeReviewed(record,{...f.options,host:()=>null}),0);
    const final=readExecution(f.configDir,record.value.id);assert.equal(final.value.stage,'complete');assert(final.value.transaction_id);assert.equal(final.value.results.package,true);assert.equal(final.value.results.integration,true);assert.deepEqual(configurationBytes(f.configDir),before);assert.equal(f.state().replacements,1);
});
test('a reviewed editor execution refuses changes during staging and cannot silently change the reviewed archive',async t=>{
    const f=fixture(t),record=await reviewedExecution(f),install=f.npm.installArchive;
    f.npm.installArchive=async(archive,prefix)=>{await install(archive,prefix);if(prefix!==f.prefix)f.write('settings.json',{changed:true});};
    assert.equal(await executeReviewed(record,{...f.options,host:()=>null}),2);assert.equal(f.state().replacements,0);assert.equal(record.value.error,'conflict');
});
test('editor detachment does not cancel a worker or overwrite its progress',async t=>{
    const f=fixture(t),record=await reviewedExecution(f);record.pid=process.pid;record.token=processToken(process.pid)!;record.value.stage='installing';writeExecution(record);
    assert.throws(()=>detachExecution(f.configDir,record.value.id,'invalid owner'));detachExecution(f.configDir,record.value.id,'reopened-view');
    detachExecution(f.configDir,record.value.id,record.owner);const status=readExecution(f.configDir,record.value.id);assert.equal(status.value.stage,'installing');assert.equal(status.value.state,'running');assert.equal(status.detached,true);
});
test('editor progress reads a complete private replacement instead of reporting a damaged journal',async t=>{
    const f=fixture(t),record=await reviewedExecution(f),path=join(executionFolder(f.configDir,record.value.id),'execution.json'),next=path+'.next';
    record.value.stage='installing';fs.writeFileSync(next,JSON.stringify(record),{mode:0o600});
    const open=mutableFs.openSync;let replaced=false;
    t.mock.method(mutableFs,'openSync',(...args:Parameters<typeof mutableFs.openSync>)=>{
        if(String(args[0])===path&&!replaced){replaced=true;fs.renameSync(next,path);}
        return open(...args);
    });
    syncBuiltinESMExports();
    try {assert.equal(readExecution(f.configDir,record.value.id).value.stage,'installing');assert(replaced);}
    finally {t.mock.restoreAll();syncBuiltinESMExports();}
});
test('protected cleanup retains current and previous inputs, rejects foreign material and deletes only the reviewed record',async t=>{
    const f=fixture(t),context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null};assert.equal(await manage(f.args(),f.options),0);
    const current=readInstallation(f.configDir,f.prefix)!;
    const old=startOperation(f.configDir,f.prefix,'3.7.1',f.layout.registry,null);old.after={...productIdentity(f.layout.root,f.prefix)!,version:'3.7.1'};finishOperation(old);
    const review=reviewHistory(context,f.prefix);assert.equal(review.uncertain,false);assert.equal(review.rows.find(row=>row.id===current.transaction)!.removable,false);assert.equal(review.rows.find(row=>row.id===old.id)!.removable,true);
    const worker=await reviewedExecution(f);worker.request.backup_id=old.id;worker.value.state='running';worker.pid=process.pid;worker.token=processToken(process.pid)!;writeExecution(worker);
    const reserved=reviewHistory(context,f.prefix);assert.equal(reserved.rows.find(row=>row.id===old.id)!.removable,false);assert.throws(()=>cleanupHistory(context,f.prefix,reserved.revision,[old.id]));
    assert.throws(()=>cleanupHistory(context,f.prefix,review.revision,[old.id]),/conflict/,'A worker created after review invalidates the earlier cleanup decision');
    removeTree(executionFolder(f.configDir,worker.value.id));
    assert(!fs.existsSync(executionFolder(f.configDir,worker.value.id)));
    const evidence=(checked:ReturnType<typeof reviewHistory>)=>JSON.stringify({review:checked,installation:readInstallation(f.configDir,f.prefix),old:readOperation(f.configDir,f.prefix,old.id),executions:fs.readdirSync(dirname(executionFolder(f.configDir,worker.value.id))),marker:fs.existsSync(pendingPath(f.prefix))?JSON.parse(fs.readFileSync(pendingPath(f.prefix),'utf8')):null});
    const extra=join(dirname(operationPath(old)),'foreign.txt');fs.writeFileSync(extra,'keep');
    const foreignReview = reviewHistory(context, f.prefix);
    assert.equal(foreignReview.uncertain, false, evidence(foreignReview));
    const protectedRow = foreignReview.rows.find(row => row.id === old.id)!;
    assert.equal(protectedRow.removable, false, evidence(foreignReview));
    assert.deepEqual(protectedRow.reasons, ['uncertain']);
    assert.throws(()=>cleanupHistory(context,f.prefix,foreignReview.revision,[old.id]),/journal/);assert(fs.existsSync(extra));assert(fs.existsSync(operationPath(old)));fs.unlinkSync(extra);
    const finalReview=reviewHistory(context,f.prefix);assert.equal(finalReview.uncertain,false,evidence(finalReview));assert.equal(finalReview.rows.find(row=>row.id===old.id)!.removable,true,evidence(finalReview));
    assert.throws(()=>cleanupHistory(context,f.prefix,finalReview.revision,[current.transaction]),/conflict/);cleanupHistory(context,f.prefix,finalReview.revision,[old.id]);assert(!fs.existsSync(operationPath(old)));assert(fs.existsSync(join(f.configDir,'statusline_runtime/package-management/transactions',current.transaction,'operation.json')));
});

test('history cleanup protects the retained controller executing the cleanup itself',async t=>{
    const f = fixture(t), record = await reviewedExecution(f);
    record.value.state = 'complete';
    record.value.stage = 'complete';
    record.value.finished_at = new Date().toISOString();
    record.value.results = { package: true, integration: true, configuration: null };
    record.pid = process.pid;
    record.token = 'obsolete-worker-identity';
    writeExecution(record);
    detachExecution(f.configDir, record.value.id, record.owner);
    const context={configDir:f.configDir,origin:f.options.origin,hostVersion:()=>null};
    assert.equal(reviewHistory(context,f.prefix).rows.find(row=>row.id===record.value.id)!.removable,true);
    const controller={...context,origin:record.value.control.args[0]!},protectedReview=reviewHistory(controller,f.prefix);
    assert(protectedReview.rows.find(row=>row.id===record.value.id)!.reasons.includes('attached'));
    assert.throws(()=>cleanupHistory(controller,f.prefix,protectedReview.revision,[record.value.id]));assert(fs.existsSync(executionFolder(f.configDir,record.value.id)));
});
