import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import mutableFs from 'node:fs';
import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { join, dirname, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { PACKAGE_NAME, VERSION } from '@fbincon/statusline-core/release';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { PACKAGE_COMPATIBILITY } from '@fbincon/statusline-core/management/compatibility';
import type { PackageIdentity, PackageReview } from '@fbincon/statusline-core/management/package';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { lock } from '@fbincon/statusline-platform/files';
import { globalPackageBin, globalPackageRoot, Npm, productIdentity, type NpmLayout, type RegistryPackage } from '@fbincon/statusline-platform/npm';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { processToken } from '@fbincon/statusline-platform/processes';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { BINDING_FILE } from '../src/integration/ownership.js';
import { OWNER } from '../src/integration/model.js';
import { install, installContext } from '../src/integration/install.js';
import { layoutOf, layoutPath } from '../src/config/layout.js';
import { firstEntry, handoffPersistent } from '../src/management/first-entry.js';
import { directInstallationReview } from '../src/management/direct-installation.js';
import { inspectPackage } from '../src/management/inspection.js';
import { reviewPackage } from '../src/management/review.js';
import { manage, type ManagementEnvironment } from '../src/management/service.js';
import { hasSharedBindingRegistration, knownSharedBindings, noteSharedBinding } from '../src/management/shared-bindings.js';
import { finishOperation, pendingPath, readInstallation, recordInstallation, saveOperation, startOperation } from '../src/management/store.js';

function write(path: string, value: string): void {
    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path, value, { mode: 0o600 });
}

function buildProduct(root: string, version: string, build: string): PackageIdentity {
    write(join(root, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version, bin: { 'claude-statusline': 'bin/claude-statusline.js' }, statuslineCompatibility: PACKAGE_COMPATIBILITY }));
    const entries = {
        'bin/claude-statusline.js': '#!/usr/bin/env node\nimport "../node_modules/@fbincon/statusline-cli/dist/src/entry.js";\n',
        'node_modules/@fbincon/statusline-cli/dist/src/entry.js': `process.stdout.write('claude-statusline ${version}\\n');`,
        'node_modules/@fbincon/statusline-core/dist/src/release.js': `export const VERSION = '${version}';`,
    };
    const files: Record<string, string> = {};
    for (const [name, data] of Object.entries(entries)) {
        write(join(root, name), data);
        files[name] = createHash('sha256').update(data).digest('hex');
    }
    write(join(root, 'candidate.json'), JSON.stringify({ name: PACKAGE_NAME, version, application_version: version, files, build }));
    return productIdentity(root)!;
}

function linkLauncher(prefix: string): void {
    const launcher = globalPackageBin(prefix), target = join(globalPackageRoot(prefix), 'bin/claude-statusline.js');
    fs.mkdirSync(dirname(launcher), { recursive: true });
    if (process.platform === 'win32') write(launcher, `"%dp0%\\${relative(dirname(launcher), target)}" %*\r\n`);
    else fs.symlinkSync(target, launcher);
}

function fixture(t: TestContext, targetVersion = VERSION, targetBuild = 'registry build') {
    const temporary = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'statusline installation identity 中文 ')));
    t.after(() => removeTree(temporary));
    const prefix = join(temporary, "explicit prefix ; ' $"), defaultPrefix = join(temporary, 'empty default prefix');
    const cache = join(temporary, 'npm cache'), origin = join(cache, '_npx', 'run', 'node_modules', PACKAGE_NAME);
    const configDir = join(temporary, 'Claude configuration A');
    const registry = 'https://registry.npmjs.org/';
    const identity = () => productIdentity(globalPackageRoot(prefix), prefix)!;
    buildProduct(origin, VERSION, 'durable build');
    buildProduct(globalPackageRoot(prefix), VERSION, 'durable build');
    fs.mkdirSync(defaultPrefix);
    const layout = (targetPrefix: string): NpmLayout => ({ prefix: targetPrefix, root: globalPackageRoot(targetPrefix),
        bin: globalPackageBin(targetPrefix), cache, registry, npmVersion: '11.19.0' });
    const archive = Buffer.from('package identity fixture');
    const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
    const metadata: RegistryPackage = { version: targetVersion, registry, integrity, nodeEngine: '>=22', compatibility: PACKAGE_COMPATIBILITY, legacy: false };
    const npm = new Npm({}, undefined, 'fixture-npm');
    npm.layout = async (explicit) => layout(explicit ?? defaultPrefix);
    npm.defaultPrefix = async () => defaultPrefix;
    npm.verify = async (verified, bin) => { assert.equal(verified.prefix, prefix); assert.equal(bin, globalPackageBin(prefix)); };
    npm.metadata = async () => metadata;
    npm.nodeCompatible = async () => true;
    npm.download = async (_target, directory) => {
        const path = join(directory, 'fixture.tgz');
        write(path, archive.toString('utf8'));
        return path;
    };
    let replacements = 0;
    npm.installArchive = async (_archive, where) => {
        if (where === prefix) replacements++;
        buildProduct(globalPackageRoot(where), targetVersion, targetBuild);
    };
    npm.validateStaged = async (where) => ({ ...productIdentity(globalPackageRoot(where), where)!, registry, integrity });
    const bind = (directory: string) => {
        const launch = { executable: process.execPath, args: [identity().entry] };
        write(layoutPath(directory, BINDING_FILE), JSON.stringify({ owner: OWNER, schema_version: 1, backend_version: VERSION, launch }));
        write(join(directory, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: commandFor(launch, 'render') }, env: { UNRELATED: 'keep' } }));
        return launch;
    };
    const hostVersion = () => [2, 1, 358], environment = {};
    const inspection = { configDir, origin, hostVersion, environment, npmDefault: defaultPrefix };
    const args = (extra: string[] = []) => ['update', '--version', targetVersion, '--prefix', prefix, '--config-dir', configDir, ...extra];
    const options = { npm, environment, tty: true, origin, host: hostVersion, integrate: async () => { } };
    async function run(argv: string[], more: Partial<ManagementEnvironment> = {}) {
        let stdout = '', stderr = '';
        const code = await manage(argv, { ...options, ...more, stdout: value => stdout += value, stderr: value => stderr += value });
        return { code, stdout, stderr };
    }
    function enroll(observed: PackageIdentity, distIntegrity: string | null = null, directory = configDir) {
        const op = startOperation(directory, prefix, VERSION, registry, null);
        op.after = { ...observed, registry, integrity: distIntegrity };
        recordInstallation(op);
        finishOperation(op);
    }
    return { temporary, prefix, defaultPrefix, configDir, origin, npm, inspection, identity, bind, enroll, integrity, args, options, run, replacements: () => replacements };
}

function snapshot(directory: string): { bytes: Buffer; mode: number }[] {
    return [layoutPath(directory, BINDING_FILE), join(directory, 'settings.json')].map(path => ({ bytes: fs.readFileSync(path), mode: fs.lstatSync(path).mode }));
}

test('[install-identity-prefix] CLI, first entry and editor status pick a usable non-default npm prefix', async t => {
    const f = fixture(t, VERSION, 'durable build');
    f.bind(f.configDir);
    f.enroll(f.identity(), f.integrity);
    const before = snapshot(f.configDir);
    const status = inspectPackage(f.inspection);
    assert.equal(status.prefix, f.prefix);
    assert.equal(status.current, VERSION);
    assert.equal(status.installation?.state, 'verified');
    assert.equal(status.installation?.locations.find(location => location.source === 'npm-default')?.state, 'empty');
    assert.equal(status.revision, inspectPackage(f.inspection, f.prefix).revision);
    const checked = await f.run(['update', '--config-dir', f.configDir, '--check', '--json']);
    assert.equal(checked.code, 0, checked.stderr);
    const review = JSON.parse(checked.stdout) as PackageReview;
    assert.equal(review.prefix, f.prefix);
    assert.equal(review.target_build?.state, 'verified');
    assert.equal(review.unchanged, true);
    let handed: PackageIdentity | null = null;
    const code = await firstEntry([], { language: 'en', configDir: f.configDir, origin: f.origin, npm: f.npm, tty: true,
        stdout() {}, stderr() {}, confirm: async () => true, handoff: async (installed) => { handed = installed; return 0; } });
    assert.equal(code, 0);
    assert.equal((handed as PackageIdentity | null)?.prefix, f.prefix);
    assert.deepEqual(snapshot(f.configDir), before);
    assert.deepEqual(fs.readdirSync(f.defaultPrefix), []);
    assert.equal(f.replacements(), 0);
});

test('explicit install from verified npm exec delegates literal arguments and rejects a different durable build', async t => {
    const f = fixture(t);
    f.bind(f.configDir);
    const argv = ['--language', 'en', 'install', '--config-dir', f.configDir, '--force'];
    let calls = 0;
    const options = { npm: f.npm, origin: f.origin, async run(identity: PackageIdentity, received: readonly string[]) {
        calls++;
        assert.equal(identity.entry, f.identity().entry);
        assert.deepEqual(received, argv);
        return 13;
    } };
    const original = snapshot(f.configDir);
    assert.equal(await handoffPersistent(argv, f.configDir, 'install', options), 13);
    const npmLayout = f.npm.layout;
    f.npm.layout = async prefix => ({ ...await npmLayout(prefix), cache: join(f.temporary, 'different cache') });
    await assert.rejects(handoffPersistent(argv, f.configDir, 'install', options), /package\.reason_npx_cache/u);
    f.npm.layout = npmLayout;
    buildProduct(globalPackageRoot(f.prefix), VERSION, 'another build');
    await assert.rejects(handoffPersistent(argv, f.configDir, 'install', options), /package\.first_entry_build/u);
    assert.equal(await handoffPersistent(argv, f.configDir, 'install', { ...options, origin: f.identity().root }), null);
    assert.deepEqual(snapshot(f.configDir), original);
    assert.equal(calls, 1);
});

test('forced integration of a different same-version prefix requires a fresh review even with an unavailable prior Node', t => {
    const f = fixture(t), target = join(f.temporary, 'replacement prefix');
    const prior = { ...f.bind(f.configDir), executable: join(f.temporary, 'retired Node') };
    write(join(f.configDir, BINDING_FILE), JSON.stringify({ owner: OWNER, schema_version: 1, backend_version: VERSION, launch: prior }));
    write(join(f.configDir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: commandFor(prior, 'render') } }));
    linkLauncher(f.prefix);
    const identity = buildProduct(globalPackageRoot(target), VERSION, 'other build');
    const launch = { executable: process.execPath, args: [identity.entry] };
    const options = { environment: {}, defaultPrefix: f.defaultPrefix };
    const unverified = directInstallationReview(join(f.temporary, 'unbound'), launch, options)!;
    assert.equal(unverified().evidence.state, 'unverified');
    assert.equal(unverified().requiresReview, true);
    linkLauncher(target);
    const inspection = directInstallationReview(f.configDir, launch, options)!;
    assert(inspection);
    assert.equal(inspection().differentBinding?.identity.prefix, f.prefix);
    assert.equal(inspection().evidence.state, 'conflict');
    const context = { ...installContext(f.configDir, launch, null, undefined, () => ({
        listing: () => [[], []], run: () => assert.fail('A null-host fixture must not perform an official operation'),
    })), installationIdentity: inspection };
    const preview = install(context, { dryRun: true, force: true });
    assert.equal(preview.review.packageReviewRequired, true);
    const registration = preview.review.files.find(file => file.owner === 'installation');
    assert(registration && registration.path.startsWith(join(target, FILE_RULES['prefix-bindings'].path)));
    assert(!fs.existsSync(registration.path));
    assert(!preview.review.backupPaths.includes(registration.path));
    const startingConfig = snapshot(f.configDir);
    assert.throws(() => install(context, { force: true }), { key: 'package.reason_install_build_review' });
    assert.deepEqual(snapshot(f.configDir), startingConfig);
    buildProduct(globalPackageRoot(target), VERSION, 'changed after review');
    assert.throws(() => install(context, { force: true, expectedRevision: preview.review.revision }), { code: 'configuration_conflict' });
    assert.deepEqual(snapshot(f.configDir), startingConfig);
    const revised = { ...context, installationIdentity: directInstallationReview(f.configDir, launch, options)! };
    const previewAgain = install(revised, { dryRun: true, force: true });
    const applied = install(revised, { force: true, expectedRevision: previewAgain.review.revision });
    assert.equal(applied.failed, false);
    assert(applied.changedPaths.includes(registration.path));
    assert.equal(JSON.parse(fs.readFileSync(registration.path, 'utf8')).config_dir, f.configDir);
    assert.equal(revised.installationIdentity().registration, undefined);
    assert.equal(revised.installationIdentity().requiresReview, false);
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, 'settings.json'), 'utf8')).statusLine.command, commandFor(launch, 'render'));
});

test('[install-prefix-guard] a busy or reserved package prefix leaves a fresh Claude root untouched', t => {
    const f = fixture(t), directory = join(f.temporary, 'fresh Claude root');
    const identity = f.identity(), launch = { executable: process.execPath, args: [identity.entry] };
    const context = installContext(directory, launch, null, undefined, () => ({
        listing: () => [[], []], run: () => assert.fail('An unavailable host should receive no commands'),
    }));
    const prefixLock = join(f.prefix, FILE_RULES['prefix-lock'].path), release = lock(prefixLock, true);
    try {
        assert.throws(() => install(context), { key: 'package.reason_busy' });
        assert.equal(fs.existsSync(directory), false);
        assert.equal(hasSharedBindingRegistration(f.prefix, directory), false);
    } finally { release(); }
    const pending = startOperation(f.configDir, f.prefix, VERSION, 'https://registry.npmjs.org/', identity, 'rollback');
    assert.throws(() => install(context), { key: 'package.reason_pending' });
    assert.equal(fs.existsSync(directory), false);
    assert.equal(hasSharedBindingRegistration(f.prefix, directory), false);
    finishOperation(pending);

    const attached = install(context);
    assert.equal(attached.failed, false);
    assert.equal(layoutOf(directory), 'current');
    assert.equal(hasSharedBindingRegistration(f.prefix, directory), true);
    assert.deepEqual(knownSharedBindings(f.prefix, f.configDir).bindings.map(binding => binding.config_dir), [directory]);
});

test('package integration can complete the held operation without reacquiring its prefix lock', t => {
    const f = fixture(t), launch = f.bind(f.configDir), identity = f.identity();
    const prefixLock = join(f.prefix, FILE_RULES['prefix-lock'].path), release = lock(prefixLock, true);
    try {
        const operation = startOperation(f.configDir, f.prefix, VERSION, 'https://registry.npmjs.org/', identity, 'update');
        operation.after = identity;
        operation.integrated = true;
        operation.stage = 'integrating';
        const token = processToken(process.pid);
        assert(token);
        const context = installContext(f.configDir, launch, null, undefined, () => ({
            listing: () => [[], []], run: () => assert.fail('An unavailable host should receive no commands'),
        }));
        operation.executors = [{ pid: process.pid, token: 'different-process-identity' }];
        saveOperation(operation);
        const previous = snapshot(f.configDir);
        assert.throws(() => install(context), { key: 'package.reason_busy' });
        assert.deepEqual(snapshot(f.configDir), previous);
        assert.equal(hasSharedBindingRegistration(f.prefix, f.configDir), false);

        operation.executors = [{ pid: process.pid, token }];
        saveOperation(operation);
        const other = join(f.temporary, 'different configuration');
        assert.throws(() => install({ ...context, configDir: other }), { key: 'package.reason_busy' });
        assert.equal(fs.existsSync(other), false);
        const attached = install(context);
        assert.equal(attached.failed, false);
        assert.equal(hasSharedBindingRegistration(f.prefix, f.configDir), true);
        assert.equal(fs.existsSync(pendingPath(f.prefix)), true);
        finishOperation(operation);
    } finally { release(); }
});

test('ordinary integration keeps a verified read-only system prefix usable', {
    skip: process.platform === 'win32' || process.getuid?.() === 0,
}, t => {
    const f = fixture(t), launch = { executable: process.execPath, args: [f.identity().entry] }, directory = join(f.temporary, 'read-only npm installation');
    const context = installContext(directory, launch, null, undefined, () => ({
        listing: () => [[], []], run: () => assert.fail('An unavailable host should receive no commands'),
    }));
    const mode = fs.statSync(f.prefix).mode & 0o777, lstat = mutableFs.lstatSync;
    fs.chmodSync(f.prefix, 0o555);
    try {
        assert.throws(() => install(context), { key: 'package.reason_permissions' });
        assert.equal(fs.existsSync(directory), false);
        t.mock.method(mutableFs, 'lstatSync', (...args: Parameters<typeof mutableFs.lstatSync>) => {
            const stat = lstat(...args);
            if (args[0] === f.prefix && stat && typeof stat.uid === 'number') stat.uid = process.getuid!() + 1;
            return stat;
        });
        syncBuiltinESMExports();
        const attached = install(context);
        assert.equal(attached.failed, false);
        assert(attached.messages.some(message => typeof message !== 'string' && message.key === 'install.review.index_unverified'));
        assert.equal(hasSharedBindingRegistration(f.prefix, directory), false);
        assert.equal(fs.existsSync(join(f.prefix, FILE_RULES['prefix-lock'].path)), false);
        assert.equal(layoutOf(directory), 'current');
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        fs.chmodSync(f.prefix, mode);
    }
});

test('an unavailable Node executable never verifies the recorded Claude launch', t => {
    const f = fixture(t);
    const launch = f.bind(f.configDir), node = join(f.temporary, 'unavailable Node');
    write(join(f.configDir, BINDING_FILE), JSON.stringify({ owner: OWNER, schema_version: 1, backend_version: VERSION,
        launch: { executable: node, args: launch.args } }));
    const status = inspectPackage(f.inspection);
    assert.equal(status.prefix, f.prefix);
    assert.equal(status.installation?.bound_node, node);
    assert.equal(status.installation?.locations.find(location => location.source === 'claude')?.state, 'unverified');
    assert(fs.existsSync(f.identity().entry));
});

test('first entry can reinstall a missing package at the same owned binding', async t => {
    const f = fixture(t, VERSION, 'durable build');
    f.bind(f.configDir);
    f.enroll(f.identity());
    const original = snapshot(f.configDir);
    removeTree(globalPackageRoot(f.prefix));
    assert.equal(fs.existsSync(globalPackageRoot(f.prefix)), false);
    const result = await firstEntry([], { language: 'en', configDir: f.configDir, origin: f.origin, npm: f.npm, tty: true,
        stdout() {}, stderr() {}, confirm: async () => true, handoff: async () => 0 });
    assert.equal(result, 0);
    assert.equal(f.replacements(), 1);
    assert.deepEqual(snapshot(f.configDir), original);
    assert.deepEqual(fs.readdirSync(f.defaultPrefix), []);
});

test('[install-identity-conflict] same-version record conflict and differing builds require explicit authority to replace', async t => {
    const f = fixture(t);
    f.bind(f.configDir);
    f.enroll(f.identity(), f.integrity);
    buildProduct(globalPackageRoot(f.prefix), VERSION, 'different installed build');
    const before = f.identity(), originalConfig = snapshot(f.configDir);
    const inventory = join(before.root, 'candidate.json');
    const original = { bytes: fs.readFileSync(inventory), mode: fs.lstatSync(inventory).mode };
    const status = inspectPackage(f.inspection, f.prefix);
    assert.equal(status.installation?.state, 'conflict');
    assert(status.reasons.includes('conflict'));
    const checked = await f.run(f.args(['--check', '--json']));
    assert.equal(checked.code, 0, checked.stderr);
    assert.equal((JSON.parse(checked.stdout) as PackageReview).installation?.state, 'conflict');
    let handed = false;
    const first = await firstEntry([], { language: 'en', configDir: f.configDir, origin: f.origin, npm: f.npm, tty: true,
        stdout() {}, stderr() {}, confirm: async () => true, handoff: async () => { handed = true; return 0; } });
    assert.equal(first, 2);
    assert.equal(handed, false);
    const dry = await f.run(f.args(['--dry-run', '--json']));
    assert.equal(dry.code, 0, dry.stderr);
    const plan = JSON.parse(dry.stdout) as PackageReview;
    assert.equal(plan.artifact_verified, true);
    assert.equal(plan.target_build?.state, 'conflict');
    assert.equal(plan.replace_build, true);
    assert.notEqual(plan.target_build?.inventory_sha256, before.inventory_sha256);
    const request = { action: 'update', prefix: f.prefix, expected_revision: status.revision, target: VERSION, channel: null, backup_id: null, expected_integrity: null } as const;
    const editor = await reviewPackage({ ...request, installation_details: true }, f.inspection, f.options);
    assert.equal(editor.replace_build, true);
    assert.equal(editor.unchanged, false);
    assert.equal(editor.target_build?.inventory_sha256, plan.target_build?.inventory_sha256);
    const older = await reviewPackage(request, f.inspection, f.options);
    assert.equal(older.compatible, false);
    assert(older.reasons.includes('replace_build'));
    assert(!Object.hasOwn(older, 'installation'));
    const reasons: string[] = [];
    const rejected = await f.run(f.args(['--yes']), { tty: false, failure: reason => reasons.push(reason) });
    assert.equal(rejected.code, 2);
    assert.deepEqual(reasons, ['replace_build']);
    assert.equal(f.replacements(), 0);
    assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
    assert.deepEqual({ bytes: fs.readFileSync(inventory), mode: fs.lstatSync(inventory).mode }, original);
    assert.deepEqual(snapshot(f.configDir), originalConfig);
    const approved = await f.run(f.args(['--yes', '--replace-build']), { tty: false });
    assert.equal(approved.code, 0, approved.stderr);
    assert.equal(f.replacements(), 1);
    assert.equal(f.identity().inventory_sha256, plan.target_build?.inventory_sha256);
    assert.equal(readInstallation(f.configDir, f.prefix)?.previous?.inventory_sha256, before.inventory_sha256);
});

test('[install-shared-prefix] reviews both known Claude roots and only writes the selected root', async t => {
    const [major, minor, patch] = VERSION.split('.').map(Number);
    const f = fixture(t, [major, minor, patch! + 1].join('.'));
    f.bind(f.configDir);
    const other = join(f.temporary, 'Claude configuration B');
    claimLayoutRoot(other, 'current');
    const launch = f.bind(other), original = snapshot(other);
    f.enroll(f.identity(), null, other);
    assert.equal(noteSharedBinding(f.configDir, launch), true);
    const failures: string[] = [];
    const stale = await f.run(f.args(), {
        confirm: async () => {
            assert.equal(noteSharedBinding(other, launch), true);
            return true;
        },
        failure: reason => failures.push(reason),
    });
    assert.equal(stale.code, 2);
    assert.deepEqual(failures, ['conflict']);
    assert.equal(f.replacements(), 0);
    assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
    const shared = knownSharedBindings(f.prefix, f.configDir);
    assert.equal(shared.verified, true);
    assert.deepEqual(shared.bindings.map(binding => binding.config_dir), [other]);
    const dry = await f.run(f.args(['--dry-run', '--json']));
    assert.equal(dry.code, 0, dry.stderr);
    assert.deepEqual((JSON.parse(dry.stdout) as PackageReview).installation?.shared_bindings, shared.bindings);
    assert.deepEqual(snapshot(other), original);
    const touched: string[] = [];
    const actual = await f.run(f.args(['--yes']), {
        async integrate(_root, identity, directory, _host, _hashes, _workspace, dryRun) {
            if (dryRun) return;
            touched.push(directory);
            const settings = join(directory, 'settings.json');
            const prior = JSON.parse(fs.readFileSync(settings, 'utf8'));
            write(settings, JSON.stringify({ ...prior, env: { ...prior.env, REFRESHED: identity.version } }));
        },
    });
    assert.equal(actual.code, 0, actual.stderr);
    assert.deepEqual(touched, [f.configDir]);
    assert.equal(f.replacements(), 1);
    assert.deepEqual(snapshot(other), original);
    assert(actual.stdout.includes(other));
    const otherStatus = inspectPackage({ ...f.inspection, configDir: other }, f.prefix);
    assert.equal(otherStatus.current, f.identity().version);
    assert.equal(otherStatus.installation?.state, 'unverified');
    assert.equal(otherStatus.compatible, true);
    assert.equal(readInstallation(other, f.prefix)?.current.version, VERSION);
    const legacy = structuredClone(PACKAGE_COMPATIBILITY);
    delete legacy.installation_layout;
    const newer = await f.npm.metadata('latest', await f.npm.layout(f.prefix));
    f.npm.metadata = async () => ({ ...newer, version: VERSION, compatibility: legacy });
    const downgrade = await f.run(['rollback', '--version', VERSION, '--prefix', f.prefix, '--config-dir', f.configDir, '--dry-run', '--json']);
    assert.equal(downgrade.code, 2);
    const refused = JSON.parse(downgrade.stdout) as PackageReview;
    assert(refused.reasons.includes('installation_layout'));
    assert.deepEqual(refused.installation?.shared_bindings.map(binding => binding.config_dir), [other]);
    assert.deepEqual(snapshot(other), original);
    assert.equal(f.replacements(), 1);

    const offline = join(f.temporary, 'offline directory');
    fs.renameSync(other, offline);
    const unavailable = knownSharedBindings(f.prefix, f.configDir);
    assert.equal(unavailable.verified, false);
    assert.deepEqual(unavailable.unavailable, [other]);
    const blocked = await f.run(['rollback', '--version', VERSION, '--prefix', f.prefix, '--config-dir', f.configDir, '--check', '--json']);
    assert.equal(blocked.code, 2);
    const blockedReview = JSON.parse(blocked.stdout) as PackageReview;
    assert(blockedReview.reasons.includes('installation_layout'));
    assert.deepEqual(blockedReview.installation?.shared_bindings_unavailable, [other]);

    fs.renameSync(offline, other);
    const ownedBinding = layoutPath(other, BINDING_FILE);
    removeTree(ownedBinding);
    assert.equal(fs.existsSync(ownedBinding), false);
    write(join(other, 'settings.json'), JSON.stringify({ env: { UNRELATED: 'keep' } }));
    const detached = knownSharedBindings(f.prefix, f.configDir);
    assert.equal(detached.verified, true);
    assert.deepEqual(detached.detached, [other]);
    const allowed = await f.run(['rollback', '--version', VERSION, '--prefix', f.prefix, '--config-dir', f.configDir, '--check', '--json']);
    assert.equal(allowed.code, 0, allowed.stderr);
    assert.deepEqual((JSON.parse(allowed.stdout) as PackageReview).installation?.shared_bindings_detached, [other]);
    assert.equal(f.replacements(), 1);
});
