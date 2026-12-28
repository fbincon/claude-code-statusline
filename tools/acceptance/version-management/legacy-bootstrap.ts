/** The immutable 3.7/3.8 installers use directory-submission checks on local Mods.
 * Reproduce the refusal first, then exercise the installed candidate's management
 * adapter on the original package. Never change the host's arguments or status. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { NATIVE, RUNTIME } from '@fbincon/statusline-cli/integration/model';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { productIdentity } from '@fbincon/statusline-platform/npm';
import { VERSION_OPERATION_MS } from '../budgets.js';
import { HISTORICAL_RELEASES, type HistoricalRelease } from '../historical-releases.js';
import { verifyShortInstalledArchive } from '../short-history.js';
import type { VersionHost } from '../version-management.js';
import { verifyLegacyValidation } from './legacy-validation.js';

const run = promisify(execFile);
const names = ['statusline-native', 'statusline-runtime'] as const;
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const real = realpathSync.native;
async function hash(path: string) {
    const result = createHash('sha256');
    for await (const chunk of createReadStream(path)) result.update(chunk);
    return result.digest('hex');
}

interface Input {
    node: string; host: VersionHost; env: NodeJS.ProcessEnv; configDir: string; temporary: string;
    legacy: string; version: HistoricalRelease; root: string; prefix: string; entry: string;
    candidate: string; candidateArchive: string; audit: string; legacyExit: number | null;
    trace: (row: Record<string, unknown>) => void;
}

export function requiresLegacyRecovery(host?: VersionHost): host is VersionHost & { version: '2.1.326' | '2.1.332' } {
    return host?.version === '2.1.326' || host?.version === '2.1.332';
}

/** Require both real marketplace checks and both historical refusals, in order. */
export function verifyLegacyCalls(directory: string, calls: unknown[]) {
    assert.deepEqual(calls, names.flatMap(name => [
        { args: ['plugin', 'validate', '--strict', join(directory, name)], code: 0 },
        { args: ['plugin', 'validate', '--strict', join(directory, name, 'plugins', name)], code: 1 },
    ]));
}

/** The historical installer reports changed files but has no per-plugin
 * stages. The actual host inventory and bindings are checked separately. */
export function verifyLegacyIntegrationReceipt(value: ReturnType<typeof read>, reviewed?: string[]): string[] {
    assert.equal(value.valid, true);
    const paths = (files: unknown): files is string[] =>
        Array.isArray(files) && files.every(path => typeof path === 'string' && path.length > 0);
    if (!reviewed) {
        assert.deepEqual(Object.keys(value).sort(), ['plan', 'valid']);
        assert.match(value.plan.revision, /^[0-9a-f]{64}$/u);
        const changes = value.plan.changes;
        assert.equal(changes.host_verified, false);
        assert(paths(changes.files) && paths(changes.backups));
        assert.deepEqual(changes.plugins, []);
        return changes.files;
    }
    assert.deepEqual(Object.keys(value).sort(), ['progress', 'valid']);
    assert.deepEqual(value.progress.files, reviewed);
    assert(paths(value.progress.backups));
    assert.deepEqual(value.progress.plugins, []);
    return reviewed;
}

export async function recoverLegacyBootstrap(input: Input) {
    const { host, node, env, configDir, version, root, prefix, entry, temporary } = input;
    assert(requiresLegacyRecovery(host));
    assert.equal(input.legacyExit, 2);
    assert.deepEqual(host.args, []);
    const calls = readFileSync(input.audit, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    verifyLegacyCalls(configDir, calls);
    const hostHash = await hash(host.executable);
    const archive = verifyShortInstalledArchive(root, input.legacy);
    assert.equal(archive, HISTORICAL_RELEASES[version]);
    verifyShortInstalledArchive(input.candidate, input.candidateArchive);
    const identity = productIdentity(root, prefix);
    assert(identity); assert.equal(identity.version, version); assert.equal(real(identity.entry), real(entry));
    const state = () => read(join(configDir, 'statusline_runtime/installation.json'));
    assert.equal(state().backend_version, version);
    assert.equal(read(join(configDir, 'claude-statusline-native.json')).native_editor, true);
    assert.equal(read(join(configDir, 'claude-statusline-runtime.json')).native_timing, true);

    const call = async (step: string, executable: string, args: string[], expected = 0) => {
        const start = performance.now();
        const child = run(executable, args, { cwd: configDir, env, windowsHide: true, timeout: VERSION_OPERATION_MS,
            encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
        child.child.stdin?.destroy();
        let result;
        try { result = { code: 0, ...await child }; }
        catch (error) {
            const failed = error as { code?: number; killed?: boolean; signal?: string; stdout: string; stderr: string };
            if (failed.killed || failed.signal || typeof failed.code !== 'number') throw error;
            result = { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
        }
        input.trace({ phase: 'legacy-bootstrap', step, code: result.code, elapsed_ms: performance.now() - start });
        assert.equal(result.code, expected, step + ' failed: ' + result.stderr.slice(-1024));
        return result;
    };
    assert.equal((await call('host', host.executable, ['--version'])).stdout.trim().split(' ')[0], host.version);
    const mods = [];
    for (const name of names) {
        const market = join(configDir, name), plugin = join(market, 'plugins', name);
        const validate = async (label: string, path: string, strict: boolean, expected: number) => {
            const result = await call(name + ' ' + label, host.executable,
                ['plugin', 'validate', ...(strict ? ['--strict'] : []), path, '--json'], expected);
            assert.equal(result.stderr.trim(), '', 'Unexpected diagnostic outside the historical JSON report');
            return result;
        };
        mods.push(verifyLegacyValidation(name, configDir, await validate('market', market, true, 0),
            await validate('strict', plugin, true, 1), await validate('runtime', plugin, false, 0)));
    }

    // Bootstrap a fresh integration using the candidate's target installer.
    // There is no existing plugin or package transaction to downgrade here.
    const before = read(join(configDir, 'settings.json'));
    for (const key of ['enabledPlugins', 'extraKnownMarketplaces', 'pluginConfigs'])
        assert(!Object.hasOwn(before, key), 'Expected an isolated first installation');
    const inventory = async (label: string) => {
        const rows: { id: string; enabled: boolean; version: string; installPath: string }[] =
            JSON.parse((await call(label, host.executable, ['plugin', 'list', '--json'])).stdout);
        assert(Array.isArray(rows));
        return rows.sort((a, b) => a.id.localeCompare(b.id));
    };
    const builtins = await inventory('pre-install inventory');
    assert(builtins.every(row => row.id.endsWith('@builtin')), 'The historical fixture already has installed plugins');
    const management = join(input.candidate, 'node_modules/@fbincon/statusline-cli/dist/src/management');
    const { packageConfigurationBytes, configurationHashes } = await import(pathToFileURL(join(management, 'configuration.js')).href);
    const snapshot = () => configurationHashes(packageConfigurationBytes(configDir));
    const hashes = snapshot();
    const marker = join(configDir, FILE_RULES.layout.path);
    const apply = async (label: string, reviewed?: string[]) => {
        assert(!existsSync(marker), 'A historical installation must retain its original unmarked layout');
        const request = join(temporary, label + '-request.json'), reply = join(temporary, label + '-receipt.json');
        writeFileSync(request, JSON.stringify({ root, version, entry, configDir, host: host.version.split('.').map(Number),
            hashes, dryRun: !reviewed, layout: 'legacy', layoutDigest: null }), { flag: 'wx', mode: 0o600 });
        assert(!existsSync(reply));
        const outcome = await call(label, node, [join(management, 'integration-runner.js'), request, reply]);
        assert(!existsSync(marker));
        return { code: outcome.code, files: verifyLegacyIntegrationReceipt(read(reply), reviewed) };
    };
    const preview = await apply('preview');
    assert.deepEqual(snapshot(), hashes);
    const refreshed = await apply('refresh', preview.files);
    const { enabledPlugins, extraKnownMarketplaces, pluginConfigs, ...retained } = read(join(configDir, 'settings.json'));
    assert.deepEqual(retained, before);
    const plugins = [NATIVE.plugin, RUNTIME.plugin].sort();
    assert.deepEqual(Object.keys(enabledPlugins).sort(), plugins);
    assert.deepEqual(Object.keys(pluginConfigs).sort(), plugins);
    assert.deepEqual(Object.keys(extraKnownMarketplaces).sort(), [NATIVE.marketplace, RUNTIME.marketplace].sort());
    assert.equal(verifyShortInstalledArchive(root, input.legacy), archive);
    assert.equal(state().backend_version, version);
    const list = await inventory('inventory');
    assert.deepEqual(list.filter(row => !plugins.includes(row.id)), builtins);
    const verified = [];
    for (const spec of [NATIVE, RUNTIME]) {
        const matches = list.filter(row => row.id === spec.plugin);
        assert.equal(matches.length, 1);
        const mod = matches[0]!;
        assert.equal(mod.enabled, true); assert.equal(mod.version, version);
        assert.equal(read(join(mod.installPath, '.claude-plugin/plugin.json')).version, version);
        const { inputs } = JSON.parse((await call(spec.name + ' binding', host.executable,
            ['plugin', 'configure', spec.plugin, '--json'])).stdout);
        assert.equal(inputs.backendVersion, version);
        assert.equal(real(inputs.configDir), real(configDir));
        assert.equal(real(inputs.backendExecutable), real(node));
        assert.deepEqual(JSON.parse(inputs.backendArgs).map((path: string) => real(path)), [real(entry)]);
        verified.push(spec.name);
    }
    assert.equal(await hash(host.executable), hostHash);
    const receipt = { mode: 'verified-integration-recovery', legacy_exit: input.legacyExit, host_sha256: hostHash,
        archive_sha256: archive, mods, preview_exit: preview.code, refresh_exit: refreshed.code, verified_bindings: verified };
    input.trace({ phase: 'legacy-bootstrap', receipt });
    return receipt;
}
