import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join, dirname, delimiter, relative, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import type { Writable } from 'node:stream';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { npmEntry, npmEnvironment, readTar } from '../build/files.js';
import { PROTOCOL_VERSION, type PackageCleanupReview, type PackageReviewJob, type StorageInventory } from '@fbincon/statusline-core/contracts/ui';
import { RETAINED_STATUS_PROTOCOL } from '@fbincon/statusline-core/editor/backend';
import { LEGACY_DISPLAY_SCHEMA } from '@fbincon/statusline-core/config/display';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { layoutOf } from '@fbincon/statusline-cli/config/layout';
import { reviewFolder } from '@fbincon/statusline-cli/management/review-jobs';
import { packageHistoryPath } from '@fbincon/statusline-cli/management/store';
import { compareVersions } from '@fbincon/statusline-core/management/compatibility';
import { HISTORICAL_RELEASES, type HistoricalRelease } from './historical-releases.js';
import { prepareHistorical } from './historical-inputs.js';
import type { installCandidate } from './install.js';
import { officialEnvironment } from './install.js';
import { VERSION_OPERATION_MS, VERSION_SEQUENCE_MS, OFFICIAL_VERSION_SEQUENCE_MS, VERSION_EDITOR_EXECUTION_MS, OFFICIAL_VERSION_EDITOR_EXECUTION_MS, type HistoryDepth } from './budgets.js';
import { shortHistoryObserver } from './short-history.js';
import { recoverLegacyBootstrap, requiresLegacyRecovery } from './version-management/legacy-bootstrap.js';
import { progressWaiter } from './version-management/progress-poll.js';
import { VersionPhaseBudget } from './phase-budget.js';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { phaseEvent, superviseInstalled } from './installed-supervisor.js';
export interface VersionHost {
    executable: string;
    args: readonly string[];
    version: string;
}
/** Early stdin closure is judged by the command's exit/output assertions. */
export function writeVersionInput(stream: Writable, input: string, failed: (error: Error) => void): void {
    stream.on('error', error => {
        const code = (error as NodeJS.ErrnoException).code;
        // Windows named pipes can report EOF for the same closed-reader case.
        if (code !== 'EPIPE' && !(process.platform === 'win32' && code === 'EOF')) failed(error);
    });
    stream.end(input);
}
type Input = Pick<ReturnType<typeof installCandidate>, 'temporary' | 'node' | 'root' | 'entry' | 'env'> & {
    artifact: string;
    npm: string;
    legacy: string;
    legacyManifest: any;
    historicalVersion: HistoricalRelease;
    depth: HistoryDepth;
    historicalSha256: string;
    trace: string;
    host?: VersionHost;
};
export async function installedVersionManagement(installed: ReturnType<typeof installCandidate>, host?: VersionHost, tracePath?: string): Promise<Record<string, unknown>> {
    return versionManagement(installed, 'full', host, tracePath);
}
export async function installedHistoryProfile(installed: ReturnType<typeof installCandidate>, depth: HistoryDepth, host?: VersionHost, tracePath?: string): Promise<Record<string, unknown>> {
    assert(depth === 'full' || depth === 'short', 'Unknown history depth');
    const result = await versionManagement(installed, depth, host, tracePath);
    return depth === 'full' ? { depth, sequence: result } : result;
}

/** The two histories exercise independent installations. Respect a local
 * one-worker request without changing hosted scheduling or any timeout. */
export async function settlePackageHistories<T>(
    versions: readonly HistoricalRelease[], run: (version: HistoricalRelease) => Promise<T>,
    platform = process.platform, env: NodeJS.ProcessEnv = process.env,
): Promise<PromiseSettledResult<T>[]> {
    if (platform !== 'win32' && (env.GITHUB_ACTIONS || env.STATUSLINE_TEST_WORKERS !== '1'))
        return Promise.allSettled(versions.map(run));

    const results: PromiseSettledResult<T>[] = [];
    for (const version of versions) {
        const [result] = await Promise.allSettled([run(version)]);
        results.push(result);
        if (result.status === 'rejected') break;
    }
    return results;
}

async function versionManagement(installed: ReturnType<typeof installCandidate>, depth: HistoryDepth, host?: VersionHost, tracePath?: string): Promise<Record<string, unknown>> {
    const target = JSON.parse(fs.readFileSync(join(installed.root, 'package.json'), 'utf8')).version;
    const controller = new AbortController(), stop = () => controller.abort();
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
    try {
        const versions: HistoricalRelease[] = depth === 'short' ? ['3.8.0'] : compareVersions(target, '3.8.0') > 0 ? ['3.7.0', '3.8.0'] : ['3.7.0'];
        let primaryFailure: { error: unknown } | undefined;
        const run = (version: HistoricalRelease) => historicalSequence(installed, version, depth, controller.signal, host,
            version === '3.7.0' || depth === 'short' || !tracePath ? tracePath : tracePath + '.3.8.0.jsonl').catch(error => { primaryFailure ??= { error }; controller.abort(); throw error; });
        const results = await settlePackageHistories(versions, run);
        if (primaryFailure) throw primaryFailure.error;
        const failed = results.find(result => result.status === 'rejected');
        if (failed?.status === 'rejected') throw failed.reason;
        const values = results.map(result => (result as PromiseFulfilledResult<Record<string, unknown>>).value);
        const first = values[0]!; if (values[1]) first.previous_release = values[1]; return first;
    } finally { process.off('SIGTERM', stop); process.off('SIGINT', stop); }
}
async function historicalSequence(installed: ReturnType<typeof installCandidate>, historicalVersion: HistoricalRelease, depth: HistoryDepth, signal: AbortSignal, host?: VersionHost, tracePath?: string): Promise<Record<string, unknown>> {
    // Keep the established Unicode/shell-character fixture depth: Node 22.0.0 on
    // Windows can lose package type resolution when recovery manifests grow deeper.
    const temporary = fs.realpathSync.native(fs.mkdtempSync(join(dirname(installed.temporary), 'ts05 version 中文 $` & ')));
    let completed = false;
    try {
        const result = await historicalSequenceIn(installed, historicalVersion, depth, temporary, signal, host, tracePath);
        completed = true; return result;
    } finally {
        // A detached executor may still be finishing after a failed assertion.
        // Keep its recovery data and the original error, rather than racing its
        // writes during teardown and replacing the failure with ENOTEMPTY.
        if (completed) removeTree(temporary);
        else console.error(JSON.stringify({ version_management_fixture_retained: temporary, historical_version: historicalVersion }));
    }
}
async function historicalSequenceIn(installed: ReturnType<typeof installCandidate>, historicalVersion: HistoricalRelease, depth: HistoryDepth, temporary: string, signal: AbortSignal, host?: VersionHost, tracePath?: string): Promise<Record<string, unknown>> {
    const legacy = join(temporary, 'historical-' + historicalVersion + '.tgz');
    await prepareHistorical(historicalVersion, legacy);
    const historicalSha256 = HISTORICAL_RELEASES[historicalVersion];
    assert.equal(createHash('sha256').update(fs.readFileSync(legacy)).digest('hex'), historicalSha256);
    const trace = tracePath ?? (process.env.TS04_INSTALLED_REPORT ? process.env.TS04_INSTALLED_REPORT + '.version-management.' + historicalVersion + '.jsonl' : join(temporary, 'version-management-trace.jsonl'));
    fs.mkdirSync(dirname(trace), { recursive: true });
    fs.writeFileSync(trace, '', { mode: 0o600 });
    const isolated = { ...installed, temporary, env: { ...installed.env, HOME: join(temporary, 'home'), USERPROFILE: join(temporary, 'home'), CLAUDE_CONFIG_DIR: join(temporary, 'host-config'), npm_config_cache: join(temporary, 'bootstrap-cache') } };
    fs.mkdirSync(isolated.env.HOME, { recursive: true, mode: 0o700 });
    const input: Input = { temporary, node: installed.node, root: installed.root, entry: installed.entry, env: host ? officialEnvironment(isolated) as typeof installed.env : isolated.env, artifact: installed.packed.tarball, npm: npmEntry(), legacy, legacyManifest: JSON.parse(readTar(legacy).get('package.json')!.toString('utf8')), historicalVersion, historicalSha256, trace, host, depth };
    const resultFile = join(temporary, 'history-result.json');
    const program = `import {writeFileSync} from 'node:fs';import {versionManagementChild} from ${JSON.stringify(import.meta.url)};writeFileSync(process.argv[2],JSON.stringify(await versionManagementChild(JSON.parse(process.argv[1]))),{flag:'wx'});`;
    const phases = [{ name: 'baseline', budgetMs: host ? OFFICIAL_VERSION_SEQUENCE_MS : VERSION_SEQUENCE_MS }];
    if (historicalVersion === '3.8.0' && depth === 'full') phases.push({ name: 'editor_execution', budgetMs: host ? OFFICIAL_VERSION_EDITOR_EXECUTION_MS : VERSION_EDITOR_EXECUTION_MS });
    await superviseInstalled(['--input-type=module', '-e', program, JSON.stringify(input), resultFile],
        phases, process.env, trace, { cwd: installed.directory, executable: installed.node, signal });
    const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    if (requiresLegacyRecovery(host)) {
        result.legacy_bootstrap.trace_sha256 = createHash('sha256').update(fs.readFileSync(trace)).digest('hex');
    }
    return result;
}
export async function versionManagementChild(input: Input): Promise<Record<string, unknown>> {
    const { historicalVersion, historicalSha256 } = input;
    phaseEvent('baseline', 'start');
    const budget = new VersionPhaseBudget(input.host ? OFFICIAL_VERSION_SEQUENCE_MS : VERSION_SEQUENCE_MS,
        input.host ? OFFICIAL_VERSION_EDITOR_EXECUTION_MS : VERSION_EDITOR_EXECUTION_MS, phase => {
            const failure = { phase: 'phase_timeout', acceptance_phase: phase, historical_version: historicalVersion };
            fs.appendFileSync(input.trace, JSON.stringify(failure) + '\n');
            process.stderr.write(JSON.stringify(failure) + '\n'); process.exit(124);
        });
    const manifest = JSON.parse(fs.readFileSync(join(input.root, 'package.json'), 'utf8')), targetVersion = manifest.version;
    const incompatibleVersion = (Number(targetVersion.split('.')[0]) + 1) + '.0.0';
    const targetBytes = fs.readFileSync(input.artifact), legacyBytes = fs.readFileSync(input.legacy);
    const sri = (bytes: Buffer) => 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    let registry = '', badIntegrity = false;
    let registryRequests=0;
    const server = createServer((request, response) => {
        registryRequests++;
        if (request.url === '/target.tgz' || request.url === '/legacy.tgz') {
            response.end(request.url === '/target.tgz' ? targetBytes : legacyBytes);
            return;
        }
        if (decodeURIComponent(request.url ?? '').replace(/\/$/u, '') !== '/@fbincon/claude-code-statusline') {
            response.statusCode = 404;
            response.end('{}');
            return;
        }
        const target = { ...manifest, dist: { tarball: registry + 'target.tgz', integrity: badIntegrity ? 'sha512-' + Buffer.alloc(64).toString('base64') : sri(targetBytes) } };
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ name: manifest.name, 'dist-tags': { latest: targetVersion }, versions: {
                [targetVersion]: target, [historicalVersion]: { ...input.legacyManifest, dist: { tarball: registry + 'legacy.tgz', integrity: sri(legacyBytes) } },
                [incompatibleVersion]: { ...target, version: incompatibleVersion, statuslineCompatibility: { ...manifest.statuslineCompatibility, node: { '26': '26.0.0' } } },
            } }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    registry = 'http://127.0.0.1:' + (server.address() as {
        port: number;
    }).port + '/';
    const prefix = join(input.temporary, 'update prefix 中文'), configDir = join(input.temporary, 'update-config'), hostBin = join(input.temporary, 'version-only-host'), root = join(prefix, process.platform === 'win32' ? 'node_modules' : 'lib/node_modules', manifest.name), entry = join(root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    fs.mkdirSync(hostBin);
    const hostRoot = join(hostBin, 'node_modules/@anthropic-ai/claude-code');
    fs.mkdirSync(hostRoot, { recursive: true });
    fs.writeFileSync(join(hostRoot, 'package.json'), JSON.stringify({ bin: { claude: 'cli.js' } }));
    const audit = join(input.temporary, 'short-host-argv.jsonl');
    const auditCalls = input.depth === 'short' ? `require('node:fs').appendFileSync(${JSON.stringify(audit)},JSON.stringify(process.argv.slice(2))+'\\n');if(!['--version','plugin'].includes(process.argv[2]))process.exit(2);\n` : '';
    const legacyAudit = join(input.temporary, 'legacy-host-validation.jsonl');
    const recordValidation = requiresLegacyRecovery(input.host)
        ? `if(process.argv[3]==='validate'||r.status!==0)require('node:fs').appendFileSync(${JSON.stringify(legacyAudit)},JSON.stringify({args:process.argv.slice(2),code:r.status})+'\\n');` : '';
    const hostSource = '#!/usr/bin/env node\n' + auditCalls + (input.host
        ? `const {spawnSync}=require('node:child_process');const r=spawnSync(${JSON.stringify(input.host.executable)},[...${JSON.stringify(input.host.args)},...process.argv.slice(2)],{stdio:'inherit',shell:false});${recordValidation}process.exit(r.status??2);\n`
        : "if(process.argv[2]!=='--version')process.exit(2);console.log('2.1.258 (version-only acceptance fixture)');\n");
    fs.writeFileSync(join(hostRoot, 'cli.js'), hostSource);
    if (process.platform === 'win32')
        fs.writeFileSync(join(hostBin, 'claude.cmd'), '@echo off\r\n');
    else {
        fs.writeFileSync(join(hostBin, 'claude'), hostSource);
        fs.chmodSync(join(hostBin, 'claude'), 0o700);
    }
    const userconfig = join(input.temporary, 'update-user-npmrc'), globalconfig = join(input.temporary, 'update-global-npmrc');
    fs.writeFileSync(userconfig, '');
    fs.writeFileSync(globalconfig, '');
    const env = npmEnvironment({ PATH: hostBin + delimiter + input.env.PATH, npm_execpath: input.npm, npm_config_registry: registry,
        npm_config_userconfig: userconfig, npm_config_globalconfig: globalconfig, npm_config_cache: join(input.temporary, 'update-cache'),
        npm_config_prefer_online: 'true', CLAUDE_CONFIG_DIR: configDir,
        ...(input.depth === 'short' ? { npm_config_ignore_scripts: 'true' } : {}) }, input.env);
    if (process.env.TS06_PROFILE_MANAGEMENT === '1') Object.assign(env, {
        NODE_OPTIONS: '--import=' + new URL('./trace-process.js', import.meta.url).href,
        STATUSLINE_ACCEPTANCE_TIMINGS: input.trace + '.phases.jsonl',
    });
    let sequence = 0;
    const timings: { command: string; elapsed_ms: number }[] = [];
    const trace = (value: Record<string, unknown>) => fs.appendFileSync(input.trace, JSON.stringify({ at: new Date().toISOString(), node: process.version, ...value }) + '\n');
    const transaction = () => {
        try {
            const marker = JSON.parse(fs.readFileSync(join(prefix, '.claude-statusline-operation.json'), 'utf8'));
            const operation = JSON.parse(fs.readFileSync(join(configDir, 'statusline_runtime/package-management/transactions', marker.id, 'operation.json'), 'utf8'));
            return { stage: operation.stage, version: operation.version, results: operation.results, executors: operation.executors?.length ?? 0 };
        } catch { return null; }
    };
    const invoke = (args: string[], success = true, inputData = '') => new Promise<{
        code: number | null;
        stdout: string;
        stderr: string;
        elapsed_ms: number;
    }>((resolve, reject) => {
        const operation=args[1]==='ui'&&inputData?JSON.parse(inputData).operation:null;
        const id = ++sequence, started = performance.now(), label = operation?'ui '+operation:args[0] === '--input-type=module' ? 'crash-after-package-verification' : basename(args[0]!) + ' ' + args.slice(1, 3).join(' ');
        trace({ phase: 'start', id, command: label, argv: args[0] === '--input-type=module' ? ['<controlled crash checkpoint>'] : args });
        const child = spawn(input.node, args, { cwd: input.temporary, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = '', stderr = '';
        const timer = setTimeout(() => {
            trace({ phase: 'timeout', id, command: label, elapsed_ms: performance.now() - started, transaction: transaction(), stdout: stdout.slice(-4000), stderr: stderr.slice(-4000) });
            child.kill('SIGKILL');
            reject(new Error('Installed version operation timed out: ' + label));
        }, VERSION_OPERATION_MS);
        child.stdout.setEncoding('utf8').on('data', text => stdout += text);
        child.stderr.setEncoding('utf8').on('data', text => stderr += text);
        const failed = (error: Error) => { clearTimeout(timer); trace({ phase: 'error', id, command: label, error: error.message }); child.kill('SIGKILL'); reject(error); };
        child.once('error', failed);
        // Short observations parse complete CLI/official JSON, including
        // non-ASCII paths. Keep legacy full timing at its original exit event.
        child.once(input.depth === 'short' ? 'close' : 'exit', (code, signal) => {
            clearTimeout(timer);
            const elapsed_ms = performance.now() - started;
            timings.push({ command: label, elapsed_ms });
            trace({ phase: 'exit', id, command: label, code, signal, elapsed_ms, ...(code !== 0 || label==='crash-after-package-verification' ? { transaction: transaction(), stdout: stdout.slice(-4000), stderr: stderr.slice(-4000) } : {}) });
            try {
                if (success)
                    assert.equal(code, 0, stderr + stdout);
                resolve({ code, stdout, stderr, elapsed_ms });
            }
            catch (error) {
                reject(error);
            }
        });
        writeVersionInput(child.stdin, inputData, failed);
    });
    const command = (launch: string, action: string, version: string, extra: string[] = []) => [launch, action, '--version', version, '--prefix', relative(input.temporary, prefix), '--config-dir', relative(input.temporary, configDir), '--yes', ...extra];
    const version = async () => { const result = await invoke([entry, '--version']); return result.stdout.trim(); };
    const state = () => JSON.parse(fs.readFileSync(join(configDir, 'statusline_runtime/installation.json'), 'utf8'));
    const historyRoot = join(configDir, 'statusline_runtime/package-management/installations');
    const historyRecord = () => JSON.parse(fs.readFileSync(join(historyRoot, fs.readdirSync(historyRoot)[0]!), 'utf8'));
    const observer = input.depth === 'short' ? shortHistoryObserver({ root, entry, node: input.node, npm: input.npm, config: configDir,
        shim: join(hostRoot, 'cli.js'), host: input.host, archive: input.artifact, legacy: input.legacy, audit, registry, invoke }) : null;
    const observations = [];
    let schemaRestore = null;
    let explicitDisable = null;
    const installIntegration = (success = true) => invoke([entry, 'install', '--config-dir', configDir, input.host ? '--native-editor' : '--no-native-editor',
        '--no-experimental-slash-tui', input.host && Number(input.host.version.split('.')[2]) >= 289 ? '--native-timing' : '--no-native-timing', '--no-live-metrics'], success);
    let schemaMigration: Record<string, unknown> | null = null;
    try {
        const bootstrap = await invoke([input.npm, 'install', '--global', '--prefix', prefix, '--offline', '--ignore-scripts', '--bin-links=true', input.legacy]);
        const legacyInstall = await installIntegration(!requiresLegacyRecovery(input.host));
        const bootstrapEvidence = requiresLegacyRecovery(input.host) ? {
            legacy_bootstrap: await recoverLegacyBootstrap({
                host: input.host, node: input.node, env, root, entry, prefix, configDir, temporary: input.temporary,
                legacy: input.legacy, version: historicalVersion, candidate: input.root, candidateArchive: input.artifact,
                legacyExit: legacyInstall.code, audit: legacyAudit, trace,
            }),
        } : {};
        await invoke([entry, 'config', '--config-dir', configDir, 'set', 'colors', 'on']);
        await invoke([entry, 'config', '--config-dir', configDir, 'profile', 'save', 'Before upgrade', '--bind', input.temporary]);
        const display = fs.readFileSync(join(configDir, 'claude-statusline.json')), profiles = fs.readFileSync(join(configDir, 'claude-statusline-profiles.json'));
        const settingsPath = join(configDir, 'settings.json'), settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        settings.env = { KEEP: 'unchanged' };
        fs.writeFileSync(settingsPath, JSON.stringify(settings), { mode: 0o600 });
        if (observer) observations.push(await observer.observe('historical', bootstrap));
        else {
            badIntegrity = true;
            const corrupt = await invoke(command(input.entry, 'update', targetVersion), false);
            assert.equal(corrupt.code, 2);
            assert.match(corrupt.stderr, /integrity/);
            assert.equal(await version(), 'claude-statusline ' + historicalVersion);
            badIntegrity = false;
            const incompatible = await invoke(command(input.entry, 'update', incompatibleVersion), false);
            assert.equal(incompatible.code, 2);
            assert.equal(await version(), 'claude-statusline ' + historicalVersion);
            const checked = await invoke([input.entry, 'update', '--check', '--json', '--prefix', prefix, '--config-dir', configDir]);
            assert.equal(JSON.parse(checked.stdout).target, targetVersion);
        }
        const changed = await invoke(command(input.entry, 'update', targetVersion));
        assert.equal(layoutOf(configDir), 'legacy', 'An ordinary package update must leave the existing layout active');
        assert(!fs.existsSync(join(configDir, roleRelative('display', 'current'))), 'A package update unexpectedly migrated the display');
        assert.equal(await version(), 'claude-statusline ' + targetVersion);
        assert.equal(state().backend_version, targetVersion);
        assert.equal(state().launch.args[0], entry);
        const upgraded = JSON.parse(fs.readFileSync(join(configDir, 'claude-statusline.json'), 'utf8'));
        const previous = JSON.parse(display.toString('utf8'));
        const schema = LEGACY_DISPLAY_SCHEMA;
        assert.deepEqual(upgraded, { ...previous, schema_version: schema });
        assert.deepEqual(fs.readFileSync(join(configDir, 'claude-statusline-profiles.json')), profiles);
        if (observer) {
            observations.push(await observer.observe('upgrade', changed));
            explicitDisable = await observer.disableAndReinstall(targetVersion);
            // Restore the original active official integration through the CLI so
            // rollback must really bind the historical package on this host.
            if (input.host) await installIntegration();
        }
        if (schema > previous.schema_version) {
            const upgrade = historyRecord();
            const rejected = await invoke(command(entry, 'rollback', historicalVersion), false);
            assert.equal(rejected.code, 2);
            assert.match(rejected.stdout + rejected.stderr, /schema|configuration|Configuration/u);
            const retained = await version(); assert.equal(retained, 'claude-statusline ' + targetVersion);
            const restored = await invoke([entry, 'recover', '--restore-config', upgrade.transaction, '--prefix', prefix, '--config-dir', configDir, '--yes']);
            assert.deepEqual(fs.readFileSync(join(configDir, 'claude-statusline.json')), display);
            assert.deepEqual(fs.readFileSync(join(configDir, 'claude-statusline-profiles.json')), profiles);
            schemaMigration = { from: previous.schema_version, to: schema, old_version_refused: true, backup_restored: true };
            if (observer) schemaRestore = observer.schemaRestore(rejected, retained.slice('claude-statusline '.length), restored, previous.schema_version, schema);
        }
        // This invocation starts in the directory that npm replaces. It must
        // leave that package before loading Koffi or Windows cannot replace it.
        const rolledBack = await invoke(command(entry, 'rollback', historicalVersion));
        assert.equal(await version(), 'claude-statusline ' + historicalVersion);
        assert.equal(state().backend_version, historicalVersion);
        assert.deepEqual(fs.readFileSync(join(configDir, 'claude-statusline-profiles.json')), profiles);
        if (observer) {
            observations.push(await observer.observe('rollback', rolledBack));
            assert.deepEqual(fs.readFileSync(join(configDir, 'claude-statusline.json')), display);
            assert(registryRequests > 0, 'No real controlled registry requests');
            const controls = await observer.finish();
            budget.finish(); phaseEvent('baseline', 'end');
            return { depth: 'short', ...bootstrapEvidence, historical_version: observations[0]!.package_version, historical_sha256: observations[0]!.archive_sha256,
                target_version: observations[1]!.package_version, host: input.host?.version ?? null, observations, schema_restore: schemaRestore, explicit_disable: explicitDisable, ...controls };
        }
        const history = historyRecord();
        const recoveryRoot = join(configDir, 'statusline_runtime/package-management/transactions', history.transaction, 'recovery-runner'), recoveryEntry = join(recoveryRoot, 'bin/claude-statusline.js');
        assert(fs.existsSync(recoveryEntry));
        const serviceURL = pathToFileURL(join(recoveryRoot, 'node_modules/@fbincon/statusline-cli/dist/src/management/service.js')).href;
        const crash = `import {manage} from ${JSON.stringify(serviceURL)};process.exitCode=await manage(${JSON.stringify(command(recoveryEntry, 'update', targetVersion).slice(1))},{origin:${JSON.stringify(recoveryRoot)},stdout:s=>process.stdout.write(s),stderr:s=>process.stderr.write(s),checkpoint:stage=>{if(stage==='package_verified')process.kill(process.pid,'SIGKILL');}});`;
        const stopped = await invoke(['--input-type=module', '-e', crash], false);
        assert.notEqual(stopped.code, 0, stopped.stderr + stopped.stdout);
        assert.equal(transaction()?.stage, 'package_verified', stopped.stderr + stopped.stdout);
        assert.equal(await version(), 'claude-statusline ' + targetVersion);
        const markerPath = join(prefix, '.claude-statusline-operation.json'), marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
        const stamp = fs.statSync(entry).mtimeMs;
        await invoke(command(entry, 'recover', targetVersion, ['--package']));
        assert(!fs.existsSync(markerPath));
        assert.equal(fs.statSync(entry).mtimeMs, stamp);
        assert.equal(state().backend_version, targetVersion);
        if (input.host)
            await invoke([entry, 'install', '--config-dir', configDir, '--no-native-editor', '--no-native-timing']);
        await invoke([entry, 'config', '--config-dir', configDir, 'set', 'colors', 'off']);
        await invoke([entry, 'recover', '--restore-config', marker.id, '--prefix', prefix, '--config-dir', configDir, '--yes']);
        assert.deepEqual(fs.readFileSync(join(configDir, 'claude-statusline.json')), display);
        assert.deepEqual(fs.readFileSync(join(configDir, 'claude-statusline-profiles.json')), profiles);
        assert.equal(JSON.parse(fs.readFileSync(join(configDir, 'claude-statusline-native.json'), 'utf8')).native_editor, false);
        assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).env.KEEP, 'unchanged');
        const render = await invoke([entry, 'render'], true, JSON.stringify({ model: { display_name: 'After version recovery' } }));
        assert(render.stdout.includes('After version recovery'));
        const reviewTimingStart=timings.length;
        const ui=async(operation:string,payload:unknown)=>JSON.parse((await invoke([entry,'ui','--config-dir',configDir],true,JSON.stringify({protocol_version:PROTOCOL_VERSION,operation,payload}))).stdout).result;
        const names=['settings.json','claude-statusline.json','claude-statusline-profiles.json','claude-statusline-sources.json','claude-statusline-runtime.json','claude-statusline-native.json','claude-statusline-features.json','statusline-ui.json','statusline_runtime/installation.json'];
        const configuration=()=>Object.fromEntries(names.map(name=>[name,fs.existsSync(join(configDir,name))?fs.readFileSync(join(configDir,name)).toString('base64'):null]));
        const savedConfiguration=configuration(),savedPackage=fs.readFileSync(join(root,'candidate.json')),entryStamp=fs.statSync(entry).mtimeMs;
        const requestsBefore=registryRequests;
        const local=await ui('package_status',{prefix,offset:0});
        assert.equal(local.current,targetVersion);assert.equal(local.compatible,true,JSON.stringify(local.reasons));assert.deepEqual(local.reasons,[]);assert.equal(registryRequests,requestsBefore);
        const manifestPath=join(root,'package.json'),manifestMode=fs.statSync(manifestPath).mode&0o777,manifestBytes=fs.readFileSync(manifestPath);
        try {
            for(const mode of process.platform==='win32'?[manifestMode]:[0o600,0o644,0o664]) {
                fs.chmodSync(manifestPath,mode);const actualMode=fs.statSync(manifestPath).mode;
                const ordinary=await ui('package_status',{prefix,offset:0});
                assert.equal(ordinary.compatible,true,JSON.stringify(ordinary.reasons));assert.deepEqual(ordinary.reasons,[]);
                assert.deepEqual(fs.readFileSync(manifestPath),manifestBytes);assert.equal(fs.statSync(manifestPath).mode,actualMode);assert.deepEqual(configuration(),savedConfiguration);
            }
        } finally { fs.chmodSync(manifestPath,manifestMode); }
        const owner='viewer-acceptance-'+Date.now();
        const request={action:'check',prefix,expected_revision:local.revision,target:targetVersion,channel:null,backup_id:null,expected_integrity:null};
        const waitForReview = async (job: PackageReviewJob, read: (id: string) => Promise<PackageReviewJob>) => {
            const deadline = performance.now() + VERSION_OPERATION_MS;
            const wait = progressWaiter(() => join(reviewFolder(job.id), 'job.json'), deadline);
            while (job.state === 'running' && performance.now() < deadline) {
                await wait();
                job = await read(job.id);
            }
            assert.equal(job.state, 'complete', JSON.stringify(job));
            assert(job.review, JSON.stringify(job));
            return { ...job, review: job.review };
        };
        const finished = (job: PackageReviewJob) => waitForReview(job, id => ui('package_review_status', { id, owner }));
        const metadata=await finished(await ui('package_review_start',{owner,request}));assert.equal(metadata.review.artifact_verified,false);
        await ui('package_review_cancel',{id:metadata.id,owner});
        const verified=await finished(await ui('package_review_start',{owner,request:{...request,action:'update',expected_integrity:metadata.review.integrity}}));
        assert.equal(verified.review.artifact_verified,true,JSON.stringify(verified.review));
        assert.equal(verified.review.integrity,metadata.review.integrity);
        await ui('package_review_cancel',{id:verified.id,owner});
        const rollbackRequest = { ...request, action: 'rollback', target: historicalVersion };
        const rollback = await finished(await ui('package_review_start', { owner, request: rollbackRequest }));
        assert.equal(rollback.review.artifact_verified, true);
        assert.equal(rollback.review.compatible, true);
        if (historicalVersion !== '3.8.0') await ui('package_review_cancel', { id: rollback.id, owner });
        const restoration=await finished(await ui('package_review_start',{owner,request:{...request,action:'restore-config',target:null,backup_id:marker.id}}));
        assert.equal(restoration.review.action,'restore-config');await ui('package_review_cancel',{id:restoration.id,owner});
        const cancelled=await ui('package_review_start',{owner,request});assert.equal((await ui('package_review_cancel',{id:cancelled.id,owner})).state,'cancelled');
        assert.deepEqual(configuration(),savedConfiguration);assert.deepEqual(fs.readFileSync(join(root,'candidate.json')),savedPackage);assert.equal(fs.statSync(entry).mtimeMs,entryStamp);assert(!transaction());
        const editorReview={local_reads_no_network:true,metadata_unverified:true,verified_dry_run:true,rollback_review:true,restore_review:true,cancellation:true,configuration_unchanged:true,package_unchanged:true,operation_timings:timings.splice(reviewTimingStart)};
        let editorExecution:Record<string,unknown>|null=null;
        if(historicalVersion==='3.8.0') {
            budget.beginEditor();
            phaseEvent('baseline', 'end'); phaseEvent('editor_execution', 'start');
            trace({phase:'acceptance_phase',acceptance_phase:'editor_execution'});
            const executionTimingStart=timings.length;
            const editorStart = performance.now();
            const checkpoint = (name: string) => trace({ phase: 'editor_checkpoint', name,
                elapsed_ms: Math.round(performance.now() - editorStart) });
            let controlEntry=entry;
            const control=async(operation:string,payload:unknown)=>{
                const response=JSON.parse((await invoke([controlEntry,'ui','--config-dir',configDir],true,JSON.stringify({protocol_version:PROTOCOL_VERSION,operation,payload}))).stdout);
                assert.equal(response.protocol_version,PROTOCOL_VERSION);assert(Object.hasOwn(response,'result'),JSON.stringify(response));return response.result;
            };
            const review=async(action:string,target:string|null,backup_id:string|null=null)=>{
                const status=await control('package_status',{prefix,offset:0});
                const job = await waitForReview(await control('package_review_start', { owner, request: { action, prefix,
                    expected_revision: status.revision, target, channel: null, backup_id, expected_integrity: null } }),
                id => control('package_review_status', { id, owner }));
                assert.equal(job.review.compatible,true,JSON.stringify(job.review));return job;
            };
            const execute=async(job:any)=>{
                let run=await control('package_execute_start',{id:job.id,owner});
                assert(!run.control.args[0].startsWith(root+ (process.platform==='win32'?'\\':'/')),'Executor is inside replaced package');
                controlEntry=run.control.args[0];
                // Detaching immediately must leave the worker and transaction alive.
                await control('package_execute_detach',{id:run.id,owner});
                const deadline = performance.now() + VERSION_OPERATION_MS;
                const wait = progressWaiter(() => join(packageHistoryPath(configDir, 'executions', run.id), 'execution.json'), deadline);
                let observed='';
                do {
                    await wait(run.state !== 'running');
                    run=await control('package_execute_status',{id:run.id});
                    const progress=JSON.stringify({id:run.id,state:run.state,stage:run.stage,running:run.running,results:run.results,error:run.error});
                    if(progress!==observed){trace({phase:'execution_progress',progress:JSON.parse(progress)});observed=progress;}
                }while((run.state==='running'||run.running!==false)&&performance.now()<deadline);
                assert.equal(run.state,'complete',JSON.stringify(run));assert.equal(run.running,false);assert.equal(run.stage,'complete');return run;
            };
            // The first editor action is exactly the rollback already reviewed
            // on this installation. Reopen it via the installed protocol and
            // refuse any change before handing its ID to the real executor.
            const beforeReopen = registryRequests;
            const [observed, reopened] = await Promise.all([
                control('package_status', { prefix, offset: 0 }),
                control('package_review_status', { id: rollback.id, owner }),
            ]);
            assert.equal(observed.revision, rollbackRequest.expected_revision);
            assert.deepEqual(reopened, rollback);
            assert.deepEqual(reopened.request, rollbackRequest);
            assert.equal(reopened.owner, owner);
            assert.equal(registryRequests, beforeReopen);
            const down = await execute(reopened);
            assert.equal(down.results.package, true);
            assert.equal(down.results.integration, true);
            // Release the completed review through the retained controller.
            const released = await control('package_review_cancel', { id: rollback.id, owner });
            assert.equal(released.state, 'cancelled');
            const previousRequest = (operation: string, payload: unknown) =>
                JSON.stringify({ protocol_version: RETAINED_STATUS_PROTOCOL, operation, payload });
            const previousStatus = previousRequest('package_execute_status', { id: down.id });
            const [installedVersion, oldProtocol, retained, reconnect] = await Promise.all([
                version(),
                invoke([entry, 'ui', '--config-dir', configDir], false, JSON.stringify({
                    protocol_version: PROTOCOL_VERSION, operation: 'package_status', payload: { prefix, offset: 0 },
                })),
                control('package_execute_status', { id: down.id }),
                invoke([controlEntry, 'ui', '--config-dir', configDir], true, previousStatus),
            ]);
            assert.equal(installedVersion, 'claude-statusline ' + historicalVersion);
            assert.notEqual(oldProtocol.code, 0);
            assert.equal(retained.state, 'complete');
            const reconnected = JSON.parse(reconnect.stdout);
            assert.equal(reconnected.protocol_version, RETAINED_STATUS_PROTOCOL);
            assert.deepEqual(reconnected.result, retained);
            async function refusePrevious(launch: string, request: string): Promise<void> {
                const refusal = await invoke([launch, 'ui', '--config-dir', configDir], false, request);
                assert.equal(refusal.code, 2);
                assert.equal(JSON.parse(refusal.stdout).error.code, 'unsupported_protocol');
            }
            const detachedPath = join(dirname(dirname(dirname(controlEntry))), 'detached.json');
            const detached = fs.readFileSync(detachedPath);
            await refusePrevious(controlEntry, previousRequest('package_execute_detach', { id: down.id, owner: 'legacy-viewer' }));
            assert.deepEqual(fs.readFileSync(detachedPath), detached);
            checkpoint('downgrade-and-reconnect');
            const up=await execute(await review('update',targetVersion));
            assert.equal(up.results.integration, true);
            const [updatedVersion] = await Promise.all([
                version(), refusePrevious(entry, previousStatus), refusePrevious(controlEntry, previousStatus),
            ]);
            assert.equal(updatedVersion, 'claude-statusline ' + targetVersion);
            await execute(await review('restore-config',null,up.transaction_id));
            checkpoint('upgrade-and-restore');
            await execute(await review('rollback',historicalVersion));
            // Reuse the existing real-npm crash boundary, then recover through the
            // same retained controller that survived a downgrade and an upgrade.
            const crashAgain = await invoke(['--input-type=module', '-e', crash], false);
            assert.notEqual(crashAgain.code, 0);
            assert.equal(transaction()?.stage, 'package_verified', crashAgain.stderr + crashAgain.stdout);
            checkpoint('interrupted-after-verification');
            const pendingId=JSON.parse(fs.readFileSync(markerPath,'utf8')).id;
            const afterCrash=fs.statSync(entry).mtimeMs;
            const recovered=await execute(await review('recover-package',targetVersion));
            assert.equal(recovered.transaction_id,pendingId);assert.equal(fs.statSync(entry).mtimeMs,afterCrash);assert(!fs.existsSync(markerPath));
            const restored=await execute(await review('restore-config',null,recovered.transaction_id));
            assert.equal(restored.results.configuration,true);assert.equal(restored.results.package,null);
            assert.deepEqual(fs.readFileSync(join(configDir,'claude-statusline.json')),display);
            assert.deepEqual(fs.readFileSync(join(configDir,'claude-statusline-profiles.json')),profiles);
            assert.equal(JSON.parse(fs.readFileSync(settingsPath,'utf8')).env.KEEP,'unchanged');
            assert.deepEqual(fs.readFileSync(join(root,'candidate.json')),savedPackage);
            checkpoint('recover-and-restore');
            const requests = registryRequests;
            const history = async (): Promise<PackageCleanupReview> =>
                control('package_cleanup_review', { prefix, offset: 0 });
            const item = async (id: string): Promise<StorageInventory> =>
                control('storage_inventory', { prefix, id, offset: 0 });
            // The first update and the recovered update installed identical
            // builds. Check the exact superseded transaction through both views.
            // Only independent reads overlap, with a barrier before each write.
            assert(up.transaction_id && up.transaction_id !== recovered.transaction_id);
            const [cleanup, selected] = await Promise.all([history(), item(up.transaction_id)]);
            assert.equal(cleanup.uncertain, false, JSON.stringify(cleanup));
            const protectedRows = ['current', 'previous', 'attached'].map(reason => {
                const row = cleanup.rows.find(item => item.reasons.includes(reason));
                assert(row && !row.removable, reason + ' must remain protected');
                return row;
            });
            const removable = cleanup.rows.find(row => row.id === up.transaction_id);
            assert(removable?.removable && removable.id.startsWith('pkg-'), JSON.stringify(cleanup));
            const archived = selected.rows[0];
            assert.equal(archived?.id, removable.id);
            assert(archived?.removable && archived.kind === 'package' && fs.existsSync(archived.path));
            await control('package_cleanup_apply', { prefix, revision: cleanup.revision, ids: [removable.id] });
            assert(!fs.existsSync(archived.path));
            // The detached downgrade runner can be retired through the new
            // storage view. The runner still serving this review must survive.
            const [retired, execution] = await Promise.all([item(removable.id), item(down.id)]);
            assert.equal(retired.absent_id, removable.id);
            const runner = execution.rows[0];
            assert.equal(runner?.id, down.id);
            assert(runner?.removable && runner.kind === 'execution' && runner.bytes && runner.bytes > 0);
            assert.equal(runner.path, dirname(detachedPath));
            assert.deepEqual(fs.readFileSync(detachedPath), detached);
            const removed = await control('storage_cleanup', { prefix, id: down.id, revision: runner.revision });
            assert.equal(removed.changed, true);
            assert(!fs.existsSync(runner.path));
            const [absent, cleaned] = await Promise.all([item(down.id), history()]);
            assert.equal(absent.absent_id, down.id);
            assert(!cleaned.rows.some(row => row.id === removable.id || row.id === down.id));
            for (const kept of protectedRows) assert(cleaned.rows.some(row => row.id === kept.id && !row.removable));
            assert.deepEqual(fs.readFileSync(join(root, 'candidate.json')), savedPackage);
            assert.equal(registryRequests, requests);
            checkpoint('protected-cleanup');
            editorExecution={verified_execution:true,retained_control:true,downgrade_roundtrip:true,old_protocol_rejected:true,detach_continues:true,progress_complete:true,package_recovery:true,separate_configuration_restore:true,protected_cleanup:true,configuration_preserved:true,real_npm:true,model_calls:0,operation_timings:timings.splice(executionTimingStart)};
        }
        const acceptance_phases = budget.finish();
        phaseEvent(acceptance_phases.at(-1)!.phase, 'end');
        return { ...bootstrapEvidence, acceptance_phases, editor_execution:editorExecution, editor_review:editorReview, cases: 7, historical_version: historicalVersion, historical_sha256: historicalSha256, target_version: targetVersion, schema_migration: schemaMigration, roundtrip: true, independent_runner: true, crash_recovery: true, configuration_restore: true, real_npm: true, registry: 'controlled-loopback', host: input.host?.version ?? 'version-only-2.1.258', host_mode: input.host ? 'official' : 'version-only', model_calls: 0, operation_timings: timings };
    }
    finally {
        budget.close();
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
}
