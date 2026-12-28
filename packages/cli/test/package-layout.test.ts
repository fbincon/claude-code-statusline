import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import mutableFs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { CONFIG_FILENAME, defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { compatibility, PACKAGE_COMPATIBILITY } from '@fbincon/statusline-core/management/compatibility';
import type { PackageIdentity } from '@fbincon/statusline-core/management/package';
import { PACKAGE_NAME, VERSION } from '@fbincon/statusline-core/release';
import { atomicWrite, privateDirectory } from '@fbincon/statusline-platform/files';
import { claimLayoutRoot, initialLayout } from '@fbincon/statusline-platform/layout';
import { Npm, globalPackageBin, globalPackageRoot } from '@fbincon/statusline-platform/npm';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { processToken } from '@fbincon/statusline-platform/processes';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { managementOptions } from '../src/management/arguments.js';
import { packageConfigurationBytes, packageLayoutCompatible, readSnapshot, saveSnapshot } from '../src/management/configuration.js';
import { executionFolder, readExecution, writeExecution, type ExecutionRecord } from '../src/management/execution.js';
import { reviewHistory } from '../src/management/history.js';
import { assertPackageLayoutQuiescent } from '../src/management/quiescence.js';
import { restoreConfiguration } from '../src/management/restore.js';
import { manage } from '../src/management/service.js';
import { finishOperation, operationPath, packageHistoryEntries, pendingPath, prefixKey, readInstallation,
    readOperation, recordInstallation, saveOperation, startOperation } from '../src/management/store.js';

const registry = 'https://registry.npmjs.org/';

function fixture(t: TestContext) {
    const directory = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), '安装 package & ')));
    t.after(() => removeTree(directory));
    const prefix = join(directory, 'prefix'), configDir = join(directory, 'claude A'), root = globalPackageRoot(prefix);
    const entry = join(root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    privateDirectory(prefix);
    const identity = (digest: string): PackageIdentity => ({ version: VERSION, prefix, root, entry, integrity: null, registry,
        inventory_sha256: digest.repeat(64) });
    const begin = (before = identity('1')) => startOperation(configDir, prefix, VERSION, registry, before, 'update');
    const complete = (record: ReturnType<typeof begin>, after: PackageIdentity) => {
        record.after = after;
        recordInstallation(record);
        finishOperation(record);
    };
    const marker = join(configDir, FILE_RULES.layout.path);
    return { directory, prefix, configDir, entry, identity, begin, complete, marker };
}

function historicalExecution(configDir: string, prefix: string, entry: string): ExecutionRecord {
    const id = 'execution-05050505-0505-0505-0505-050505050505', now = new Date().toISOString();
    const folder = executionFolder(configDir, id), control = join(folder, 'runner', 'bin', 'claude-statusline.js');
    const request = { action: 'update' as const, prefix, expected_revision: 'revision', target: VERSION, channel: null,
        backup_id: null, expected_integrity: null };
    return { schema_version: 1, owner: 'viewer-test-layout-123456789', configDir, origin: entry, pid: null, token: null, request,
        review: { action: 'update', current: VERSION, target: VERSION, prefix, entry, config_dir: configDir, channel: null,
            registry, integrity: null, node_engine: null, host: null, artifact_verified: true, compatible: true,
            reasons: [], configuration_conflicts: [], backup_id: null, files: [] },
        value: { version: 1, id, transaction_id: null, action: 'update', prefix, state: 'complete', stage: 'complete',
            started_at: now, updated_at: now, finished_at: now, error: null, running: false,
            results: { package: true, integration: true, configuration: null },
            control: { config_dir: configDir, executable: process.execPath, args: [control] } } };
}

test('[package-layout-retained] package history uses both layouts and keeps historical runners and snapshots in place', t => {
    const f = fixture(t), legacy = f.begin(), previous = f.identity('2');
    const originalPath = operationPath(legacy), backup = Buffer.from(JSON.stringify(storageDisplay(defaultDisplay())) + '\n');
    legacy.snapshot = saveSnapshot(f.configDir, dirname(originalPath), { [CONFIG_FILENAME]: backup });
    f.complete(legacy, previous);
    const retained = historicalExecution(f.configDir, f.prefix, f.entry);
    writeExecution(retained);
    const originalJournal = fs.readFileSync(originalPath), oldEntry = retained.value.control.args[0]!;

    claimLayoutRoot(f.configDir, 'current');
    assert.equal(operationPath(readOperation(f.configDir, f.prefix, legacy.id)), originalPath);
    assert.deepEqual(readSnapshot(f.configDir, dirname(originalPath), legacy.snapshot)[CONFIG_FILENAME], backup);
    assert.equal(readInstallation(f.configDir, f.prefix)?.transaction, legacy.id);
    const retainedValue = readExecution(f.configDir, retained.value.id).value;
    assert.equal(retainedValue.control.args[0], oldEntry);
    assert.equal(retainedValue.state, 'complete');

    const current = f.begin(previous), currentPath = operationPath(current);
    assert.equal(dirname(dirname(dirname(currentPath))), join(f.configDir, roleRelative('package-state', 'current')));
    f.complete(current, f.identity('3'));
    assert.equal(readInstallation(f.configDir, f.prefix)?.transaction, current.id);
    assert.equal(readInstallation(f.configDir, f.prefix)?.previous?.inventory_sha256, previous.inventory_sha256);
    const listed = reviewHistory({ configDir: f.configDir, origin: f.entry, hostVersion: () => null }, f.prefix, 0, true);
    assert.equal(listed.uncertain, false);
    assert.deepEqual(new Set(listed.rows.map(row => row.id)), new Set([current.id, legacy.id, retained.value.id]));
    assert.deepEqual(fs.readFileSync(originalPath), originalJournal);

    atomicWrite(f.marker, JSON.stringify(initialLayout('legacy')) + '\n');
    assert.equal(readInstallation(f.configDir, f.prefix)?.transaction, current.id);
    const downgraded = f.begin(f.identity('3'));
    f.complete(downgraded, previous);
    assert.equal(readInstallation(f.configDir, f.prefix)?.transaction, downgraded.id);
    assert.equal(operationPath(readOperation(f.configDir, f.prefix, current.id)), currentPath);
    const installationPath = join(f.configDir, roleRelative('package-state', 'legacy'), 'installations', prefixKey(f.prefix) + '.json');
    const { supersedes: _notWrittenByOldPackages, ...oldRecordFormat } = readInstallation(f.configDir, f.prefix)!;
    atomicWrite(installationPath, JSON.stringify(oldRecordFormat) + '\n');
    assert.equal(readInstallation(f.configDir, f.prefix)?.transaction, downgraded.id);
    assert.deepEqual(fs.readFileSync(originalPath), originalJournal);
    assertPackageLayoutQuiescent(f.configDir, f.prefix);
});

test('[package-layout-pending] migration refuses unresolved or unverifiable retained package activity without rewriting it', t => {
    const f = fixture(t), operation = f.begin(), path = operationPath(operation);
    const pending = fs.readFileSync(pendingPath(f.prefix)), bytes = fs.readFileSync(path), mode = fs.statSync(path).mode;
    claimLayoutRoot(f.configDir, 'current');
    assert.throws(() => assertPackageLayoutQuiescent(f.configDir, f.prefix), { code: 'pending' });
    assert.deepEqual(fs.readFileSync(pendingPath(f.prefix)), pending);
    assert.deepEqual(fs.readFileSync(path), bytes);
    assert.equal(fs.statSync(path).mode, mode);
    const token = processToken(process.pid);
    assert(token);
    operation.executors = [{ pid: process.pid, token }];
    saveOperation(operation);
    assert.throws(() => assertPackageLayoutQuiescent(f.configDir, f.prefix), { code: 'busy' });

    // A successful PID probe without a readable birth time gives no proof of exit.
    const identityRead = mutableFs.readFileSync, pid = 999999997;
    operation.executors = [{ pid, token: 'unverifiable' }];
    saveOperation(operation);
    const original = fs.readFileSync(path);
    t.mock.method(process, 'kill', () => true);
    t.mock.method(mutableFs, 'readFileSync', (...args: Parameters<typeof mutableFs.readFileSync>) => {
        if (String(args[0]) === `/proc/${pid}/stat`) throw Object.assign(new Error('Identity denied'), { code: 'EACCES' });
        return identityRead(...args);
    });
    syncBuiltinESMExports();
    try {
        assert.throws(() => assertPackageLayoutQuiescent(f.configDir, f.prefix), { code: 'busy' });
        assert.deepEqual(fs.readFileSync(path), original);
        assert.equal(fs.statSync(path).mode, mode);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
    operation.executors = [];
    finishOperation(operation);
    assertPackageLayoutQuiescent(f.configDir, f.prefix);

    const duplicate = join(f.configDir, roleRelative('package-state', 'current'), 'transactions', operation.id);
    privateDirectory(duplicate);
    const completed = fs.readFileSync(path);
    atomicWrite(join(duplicate, 'operation.json'), completed);
    assert.throws(() => packageHistoryEntries(f.configDir, 'transactions'), { code: 'journal' });
    assert.throws(() => readOperation(f.configDir, f.prefix, operation.id), { code: 'journal' });
    assert.deepEqual(fs.readFileSync(path), completed);
    assert.deepEqual(fs.readFileSync(join(duplicate, 'operation.json')), completed);
});

test('[package-layout-downgrade] a same-version legacy target requires a reviewed return for all affected Claude roots', async t => {
    const f = fixture(t), other = join(f.directory, 'claude B');
    const { installation_layout: _oldCapability, ...olderBuild } = PACKAGE_COMPATIBILITY;
    const legacy = compatibility(olderBuild, VERSION);
    assert.equal(packageLayoutCompatible(legacy, f.configDir, [other]), true);
    assert.equal(fs.existsSync(f.configDir), false);
    claimLayoutRoot(other, 'current');
    assert.equal(packageLayoutCompatible(legacy, f.configDir, [other]), false);
    assert.equal(packageLayoutCompatible(PACKAGE_COMPATIBILITY, f.configDir, [other]), true);
    claimLayoutRoot(f.configDir, 'current');
    assert.equal(packageLayoutCompatible(legacy, f.configDir), false);
    const root = globalPackageRoot(f.prefix), release = 'node_modules/@fbincon/statusline-core/dist/src/release.js';
    const packageFiles = ['bin/claude-statusline.js', 'node_modules/@fbincon/statusline-cli/dist/src/entry.js', release];
    const files: Record<string, string> = {};
    for (const name of packageFiles) {
        const path = join(root, name);
        privateDirectory(dirname(path));
        fs.writeFileSync(path, VERSION);
        files[name] = sha256(VERSION);
    }
    fs.writeFileSync(join(root, 'candidate.json'), JSON.stringify({ name: PACKAGE_NAME, version: VERSION, application_version: VERSION, files }));
    const manifest = join(root, 'package.json');
    fs.writeFileSync(manifest, JSON.stringify({ name: PACKAGE_NAME, version: VERSION,
        statuslineCompatibility: PACKAGE_COMPATIBILITY, bin: { 'claude-statusline': 'bin/claude-statusline.js' } }));
    const npm = new Npm({}, undefined, 'test-npm');
    npm.layout = async () => ({ prefix: f.prefix, root, bin: globalPackageBin(f.prefix), cache: join(f.directory, 'npm-cache'),
        npmVersion: '11.19.0', registry });
    npm.verify = async () => {};
    npm.nodeCompatible = async () => true;
    npm.metadata = async () => ({ version: VERSION, registry, integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
        nodeEngine: '>=22', compatibility: legacy, legacy: false });
    npm.download = async () => { throw new Error('Layout refusal must precede download'); };
    const paths = [manifest, f.marker], original = paths.map(path => [fs.readFileSync(path), fs.statSync(path).mode]);
    let output = '';
    const status = await manage(['update', '--prefix', f.prefix, '--config-dir', f.configDir, '--dry-run', '--json'], {
        origin: root, npm, tty: false, environment: {}, stdout: value => { output += value; }, stderr: () => {},
    });
    assert.equal(status, 2, output);
    assert(JSON.parse(output).reasons.includes('installation_layout'), output);
    assert.deepEqual(paths.map(path => [fs.readFileSync(path), fs.statSync(path).mode]), original);
    assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
    assert.equal(fs.existsSync(join(f.configDir, roleRelative('package-state', 'current'))), false);

    atomicWrite(f.marker, JSON.stringify(initialLayout('legacy')) + '\n');
    assert.equal(packageLayoutCompatible(legacy, f.configDir), true);
    assert.equal(packageLayoutCompatible(legacy, f.configDir, [other]), false);
});

test('[package-layout-restore] a legacy snapshot restores the selected display file without reviving legacy paths', async t => {
    const f = fixture(t), operation = f.begin(), oldPath = join(f.configDir, CONFIG_FILENAME);
    const oldBytes = Buffer.from(JSON.stringify(storageDisplay({ ...defaultDisplay(), use_colors: false })) + '\n');
    operation.beforeCompatibility = PACKAGE_COMPATIBILITY;
    operation.snapshot = saveSnapshot(f.configDir, dirname(operationPath(operation)), { [CONFIG_FILENAME]: oldBytes });
    f.complete(operation, f.identity('2'));
    claimLayoutRoot(f.configDir, 'current');
    const path = join(f.configDir, roleRelative('display', 'current'));
    atomicWrite(path, JSON.stringify(storageDisplay(defaultDisplay())) + '\n');
    const bytes = fs.readFileSync(path), mode = fs.statSync(path).mode;
    const args = ['recover', '--restore-config', operation.id, '--prefix', f.prefix, '--config-dir', f.configDir];
    const output: string[] = [];
    const write = (value: string) => output.push(value);
    assert.equal(await restoreConfiguration(managementOptions([...args, '--dry-run', '--json']), f.configDir, f.prefix, 'en', write), 0);
    assert.deepEqual(JSON.parse(output.join('')).files.map((file: { path: string }) => file.path), [path]);
    assert.deepEqual(fs.readFileSync(path), bytes);
    assert.equal(fs.statSync(path).mode, mode);
    assert.equal(fs.existsSync(oldPath), false);
    assert.equal(await restoreConfiguration(managementOptions([...args, '--yes']), f.configDir, f.prefix, 'en', write), 0);
    assert.deepEqual(packageConfigurationBytes(f.configDir)[CONFIG_FILENAME], oldBytes);
    assert.equal(fs.existsSync(oldPath), false);
    assert.equal(fs.statSync(path).mode, mode);
});
