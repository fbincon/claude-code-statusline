/** One branch-only diagnostic. Its report cannot satisfy a release or complete-coverage gate. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { architecture } from '@fbincon/statusline-platform/architecture';
import { claudeLaunch } from '@fbincon/statusline-platform/commands';
import { sanitizeLog } from '../acceptance/diagnostics.js';
import { historicalFilename, verifyHistorical } from '../acceptance/historical-inputs.js';
import { HISTORICAL_RELEASES } from '../acceptance/historical-releases.js';
import { runInstalled } from '../acceptance/installed.js';
import { HISTORY_CASE } from '../acceptance/installed-plan.js';
import { executableDigest, isolatedHostEnvironment, recordModHost } from '../acceptance/mod-types.js';
import { nativeCapacity } from '../acceptance/native-capacity.js';
import { executePhysicalSections, installedHarnessEnvironment } from '../acceptance/physical-sections.js';
import { packageInput } from './diagnostic-input.js';
import { diagnosticPlan, freezeTargets, PERFORMANCE_BASE, type FrozenTarget } from './diagnostic-plan.js';
import { runSourceDiagnostic } from './diagnostic-source.js';
import { branchInputs } from './diagnostic-workflow.js';

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const save = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

export function verifyRunner(target: FrozenTarget, observed: ReturnType<typeof architecture>,
    platform: NodeJS.Platform, node: string) {
    const expected = target.os.startsWith('windows-') ? 'win32' : target.os.startsWith('macos-') ? 'darwin' : 'linux';
    assert.equal(platform, expected, 'Wrong diagnostic platform');
    assert.equal(node, target.node, 'Wrong diagnostic Node');
    assert.equal(observed.process_arch, target.arch, 'Wrong diagnostic process architecture');
    assert.equal(observed.host_arch, target.host_arch, 'Wrong diagnostic host architecture');
    if (expected === 'win32') assert.equal(observed.architecture_source, 'IsWow64Process2');
}

function runtimeEnvironment(target: FrozenTarget, directory: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        TS05_TARGET: target.os + '-' + target.arch,
        TS03_EXPECT_PROCESS_ARCH: target.arch,
        TS03_EXPECT_HOST_ARCH: target.host_arch,
        TS06_RESOLVED_NODE: target.node,
    };
    if (target.host) env.TS05_PHYSICAL_EXPECT_HOST = target.host;
    if (target.kind === 'history' && target.os.startsWith('windows-')) env.TS06_PROFILE_MANAGEMENT = '1';
    if (target.history !== 'none') {
        for (const version of ['3.7.0', '3.8.0'] as const) {
            if (version === '3.7.0' && target.history === 'short') continue;
            const archive = join(directory, 'historical', historicalFilename(version));
            verifyHistorical(readFileSync(archive), HISTORICAL_RELEASES[version]);
            env['TS06_LEGACY_' + version.replaceAll('.', '') + '_ARTIFACT'] = archive;
        }
    }
    return env;
}

async function capacity(target: FrozenTarget, directory: string, output: string) {
    const host = claudeLaunch();
    assert.equal(host.args.length, 0);
    const banner = execFileSync(host.executable, ['--version'], {
        env: isolatedHostEnvironment(process.env, join(directory, 'capacity-identity')),
        encoding: 'utf8', timeout: 10_000,
    });
    const version = banner.match(/^(\d+\.\d+\.\d+)(?:\s|$)/u)?.[1];
    assert.equal(version, target.host, 'Wrong Claude Code binary');
    const host_sha256 = await executableDigest(host.executable);
    recordModHost('mods/statusline-native', target.host);
    const result = nativeCapacity({ ...host, version }, join(directory, 'capacity'), join(output, 'logs'));
    assert.equal(await executableDigest(host.executable), host_sha256);
    save(join(output, 'capacity.json'), { ...result, version, host_sha256 });
}

export const installedPatterns = {
    history: '^' + HISTORY_CASE + '$',
    terminal: '^installed (?:terminal policy |setup checks, |external editor )',
};

export function verifyPatternResult(result: any, kind: keyof typeof installedPatterns) {
    // A filtered test deliberately keeps the original whole-suite status at fail.
    assert.equal(result.status, 'fail');
    assert.equal(result.error, undefined);
    assert.deepEqual(result.diagnostic_only, { promotable: false, pattern: installedPatterns[kind] });
    const expected = kind === 'history' ? ['version_management'] : ['terminal_colors', 'setup', 'external_editor'];
    for (const field of expected) assert.equal(result.checks[field], true, 'Missing case: ' + field);
}

async function execute(target: FrozenTarget, directory: string, output: string, input?: ReturnType<typeof packageInput>) {
    const kind = target.kind;
    const env = runtimeEnvironment(target, directory);
    if (kind === 'native-capacity') return capacity(target, directory, output);
    if (kind === 'runtime' || kind === 'process' || kind === 'filesystem' || kind === 'windows-source' ||
        kind === 'macos-process' || kind === 'platform' || kind === 'pty' || kind === 'windows-supervisor') {
        return runSourceDiagnostic(kind, output, env);
    }
    assert(input, 'This target requires the original package');
    const { artifact, commit, sha256 } = input;
    const report = join(output, 'receipt.json');
    const args = ['--artifact', artifact, '--commit', commit];
    const run = (script: string, argv: string[]) =>
        execFileSync(process.execPath, ['dist/typescript/tools/' + script + '.js', ...argv], { env, stdio: 'inherit' });
    switch (kind) {
        case 'install-smoke':
            run('acceptance/integration-smoke', [
                '--artifact', artifact, '--source', commit, '--integration', commit,
                '--target', target.os, '--report', report, '--release-smoke',
            ]);
            break;
        case 'agent-rows':
        case 'host-install':
            if (kind === 'agent-rows') await runSourceDiagnostic(kind, output, env);
            run('acceptance/mods', [...args, '--release-smoke', '--report', report]);
            break;
        case 'language':
            run('acceptance/language-comparison', [...args, '--sha256', sha256, '--output', join(output, 'comparison')]);
            return;
        case 'performance':
            run('benchmarks/render-refresh', [
                '--baseline', join(directory, 'baseline'), '--baseline-commit', PERFORMANCE_BASE,
                '--candidate', join(directory, 'candidate'), '--candidate-commit', commit,
                '--arch', target.arch, '--report', report,
            ]);
            return;
        case 'terminal':
        case 'history':
            await runInstalled(artifact, commit, report, installedPatterns[kind], installedHarnessEnvironment(env));
            verifyPatternResult(json(report), kind);
            return;
        case 'installed':
        case 'installed-language':
        case 'history-short':
            await runInstalled(artifact, commit, report, undefined, installedHarnessEnvironment(env), {
                stage: kind === 'installed' ? 'installed' : kind === 'installed-language' ? 'language' : 'history',
                depth: kind === 'history-short' ? 'short' : 'full',
            });
            return;
        case 'host-history':
        case 'host-history-short': {
            // The official supervisor supplies an isolated home and reserves the history and stability windows.
            const sections = await executePhysicalSections({
                target: process.platform + '-' + target.host, job_key: 'mods', os: target.os, host: target.host,
                stage: 'complete', depth: kind === 'host-history' ? 'full' : 'short',
            }, artifact, commit, output, 'claude', env);
            save(report, sections);
            return;
        }
        default:
            throw new Error('Unsupported diagnostic: ' + (kind satisfies never));
    }
    const observed = json(report);
    assert.equal(observed.status, 'pass');
    assert.equal(observed.tarball_sha256, sha256);
}

function downloaded(name: string) {
    const id = Number(process.env[name + '_ID']);
    const digest = process.env[name + '_DIGEST'] ?? '';
    assert(Number.isSafeInteger(id) && id > 0, 'Missing artifact ID for ' + name);
    assert.match(digest, /^[0-9a-f]{64}$/u);
    return { id, digest };
}

export async function runDiagnostic(directory: string, target: FrozenTarget) {
    const env = process.env;
    const inputs = branchInputs(env);
    assert.equal(inputs.validation, 'targeted');
    const plan = diagnosticPlan(inputs);
    const development = readFileSync('.node-version', 'utf8').trim();
    const frozen = freezeTargets(plan, development, JSON.parse(env.FROZEN_VERSIONS!));
    assert.deepEqual(target, frozen.find(item => item.id === target.id), 'Worker differs from dispatch');
    if (target.selector.endsWith('.x')) assert.match(env.INDEX_SHA256!, /^[a-f0-9]{64}$/u);
    const output = join(directory, 'diagnostic');
    mkdirSync(output, { recursive: true });
    const attempt = Number(env.GITHUB_RUN_ATTEMPT);
    const producer = Number(env.PRODUCER_ATTEMPT);
    assert(Number.isSafeInteger(producer) && producer > 0 && producer <= attempt);
    const observed = architecture();
    const started = performance.now();
    const report = {
        schema_version: 1, kind: 'targeted-diagnostic', promotable: false,
        target, commit: env.GITHUB_SHA, run_id: env.GITHUB_RUN_ID, workflow_sha: env.GITHUB_WORKFLOW_SHA,
        attempt, producer_attempt: producer,
        runtime: { ...observed, platform: process.platform, node: process.versions.node,
            node_sha256: await executableDigest(process.execPath), index_sha256: env.INDEX_SHA256 || null },
        artifacts: {
            candidate: target.package ? downloaded('CANDIDATE') : null,
            historical: target.history !== 'none' ? downloaded('HISTORICAL') : null,
            baseline: target.kind === 'performance' ? downloaded('BASELINE') : null,
        },
        status: 'fail', package_commit: null as string | null, tarball_sha256: null as string | null,
        error: undefined as string | undefined,
    };
    try {
        verifyRunner(target, observed, process.platform, process.versions.node);
        const input = target.package ? packageInput(join(directory, 'candidate'), env.GITHUB_SHA!) : undefined;
        if (input) {
            assert.equal(input.sha256, env.PACKAGE_SHA256, 'Package differs from preparation');
            report.package_commit = input.commit;
            report.tarball_sha256 = input.sha256;
        }
        await execute(target, directory, output, input);
        report.status = 'pass';
    } catch (error) {
        report.error = sanitizeLog(String(error)).slice(0, 2048);
        throw error;
    } finally {
        save(join(output, 'diagnostic.json'), { ...report, elapsed_ms: performance.now() - started });
        if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY,
            '### ' + target.id + ' · ' + report.status + '\n\n' +
            'Diagnostic only · Node ' + process.versions.node + ' · ' + observed.process_arch + ' on ' + observed.host_arch +
            ' · attempt ' + attempt + ' · inputs from attempt ' + producer + '\n');
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
    await runDiagnostic(process.env.RUNNER_TEMP!, JSON.parse(process.env.DIAGNOSTIC_TARGET!));
