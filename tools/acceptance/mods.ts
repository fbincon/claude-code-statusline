import * as fs from 'node:fs';
import { basename, join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { claudeLaunch } from '@fbincon/statusline-platform/commands';
import { architecture } from '@fbincon/statusline-platform/architecture';
import { checkModValidation, executableDigest, prepareModTypes, recordModHost, isolatedHostEnvironment } from './mod-types.js';
import { verifyCandidate } from '../build/verify.js';
import { repoRoot } from '../migration/ts-03/common.js';
import { Writable } from 'node:stream';
import { HOSTED_JOB_MS, OFFICIAL_INSTALL_MS, OFFICIAL_TRANSITION_MS, officialTransitionPhases, requireHostedBudget } from './budgets.js';
import { nativeCapacity } from './native-capacity.js';
import { phaseEvent, superviseInstalled } from './installed-supervisor.js';
import { retainLog, sanitizeLog } from './diagnostics.js';
import assert from 'node:assert/strict';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { runOfficialTestBatches, type OfficialTestExecute } from './official-tests.js';
import { admitOfficialCommand } from './physical-budgets.js';
import { createAcceptanceEnvelope } from '../checks/receipt.js';
import { AGENT_ROW_HOSTS, HOSTS, LEGACY_HOSTS, officialModsForHost } from '../checks/runtime-inputs.js';
const { values } = parseArgs({ options: { artifact: { type: 'string' }, commit: { type: 'string' }, report: { type: 'string' }, claude: { type: 'string', default: 'claude' }, 'physical-window-ms': { type: 'string' }, 'release-smoke': { type: 'boolean' } } });
if (!values.artifact || !values.commit || !values.report) throw new Error('Require --artifact TGZ --commit FULL_SHA --report FILE [--claude EXECUTABLE]');
const windowMs = values['physical-window-ms'] === undefined ? null : Number(values['physical-window-ms']);
const releaseSmoke = values['release-smoke'] === true;
assert(!releaseSmoke || windowMs === null, 'Release smoke and physical history are separate profiles');
if (windowMs !== null) {
    assert(Number.isSafeInteger(windowMs) && windowMs > 0 && windowMs < HOSTED_JOB_MS); phaseEvent('official', 'start');
}
const startedHost = performance.now();
const artifact = resolve(values.artifact), reportPath = resolve(values.report), candidate = verifyCandidate(artifact, values.commit);
const temporary = fs.mkdtempSync(join(tmpdir(), 'ts05-mod-validation-')), host = claudeLaunch(values.claude);
const environment = isolatedHostEnvironment(process.env, temporary);
function admit(timeout: number) { if (windowMs !== null) admitOfficialCommand(startedHost, windowMs, timeout); }
const batch: OfficialTestExecute = (file, args, options) => { admit(options.timeout); return spawnSync(file, args, options); };
const report: Record<string, any> = { status: 'fail', commit: values.commit, tarball_sha256: candidate.sha256, model_calls: 0, mods: {}, phases: [], node: process.version,
    execution: { run_id: process.env.GITHUB_RUN_ID ?? null, attempt: process.env.GITHUB_RUN_ATTEMPT ?? null, job: process.env.GITHUB_JOB ?? null, runner: process.env.RUNNER_OS ?? process.platform } };
if (releaseSmoke) Object.assign(report, { schema_version: 1, kind: 'release-host-smoke', host_arch: architecture().host_arch, arch: process.arch, workflow_sha: process.env.GITHUB_WORKFLOW_SHA });
function run(executable: string, args: string[], env = environment, timeout = 180000) {
    admit(timeout);
    const started = performance.now();
    const result = spawnSync(executable, args, { cwd: repoRoot, env, encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 });
    const log = retainLog(join(dirname(reportPath), 'logs'), `command-${report.phases.length + 1}.log`, (result.stdout ?? '') + (result.stderr ?? ''));
    report.phases.push({ argv: args.map(arg => sanitizeLog(arg)), elapsed_ms: performance.now() - started, timeout_ms: timeout, status: result.status, signal: result.signal, error: result.error?.name ?? null, log });
    if (result.status !== 0 || result.error) {
        const output = result.stdout + result.stderr;
        const lines = output.split(/\r?\n/u);
        const failures = lines.flatMap((line, index) => /\(fail\)|error:|expect\(|timed out/iu.test(line) ? lines.slice(Math.max(0,index-8),index+12) : []);
        throw new Error('Mod acceptance failed: ' + JSON.stringify({ args, status: result.status, signal: result.signal, error: result.error?.message, failures: failures.join('\n').slice(0,16000), output: output.slice(-4000) }));
    }
    return result.stdout;
}
try {
    const version = run(host.executable, [...host.args, '--version']).match(/\d+\.\d+\.\d+/u)?.[0];
    const agentRows = candidate.entries.includes('node_modules/@fbincon/statusline-cli/resources/statusline-agent-rows/resource-manifest.json');
    if (!version || !(agentRows ? HOSTS : LEGACY_HOSTS).some(row => row.claude === version)) throw new Error('Unsupported unpinned host');
    if (windowMs !== null || releaseSmoke) {
        assert.equal(version, process.env.TS05_PHYSICAL_EXPECT_HOST, 'Actual host differs from the frozen producer');
        assert.equal(host.args.length, 0, 'Physical host acceptance requires the installed native binary');
    }
    report.host = version; report.platform = process.platform; report.target = process.platform + '-' + version;
    report.node_sha256 = await executableDigest(process.execPath);
    report.host_sha256 = await executableDigest(host.executable);
    const applicable = officialModsForHost(version, agentRows);
    if (!applicable.includes('statusline-runtime'))
        report.mods['statusline-runtime'] = { status: 'unsupported', reason: 'Runtime Mod requires host 2.1.289+' };
    for (const name of applicable) {
        const directory = join(repoRoot, 'mods', name);
        recordModHost(directory, version);
        const runtimeValidation = name !== 'statusline-agent-rows' && AGENT_ROW_HOSTS.some(host => host === version);
        const validation = run(host.executable, [...host.args, 'plugin', 'validate', runtimeValidation ? '--json' : '--strict', directory]);
        const warnings = runtimeValidation ? checkModValidation(validation, directory, version) : null;
        const official_test_batches = runOfficialTestBatches({ source: directory, temporary: join(temporary, name + '-tests'), logs: join(dirname(reportPath), 'logs'),
            host, cwd: repoRoot, env: environment, onCommand: phase => report.phases.push(phase) }, batch);
        let types: Record<string, string>;
        if (version === '2.1.296') types = { status: 'unavailable', reason: 'This exact host does not emit /plugin-types declarations; no typecheck pass is claimed' };
        else {
            admit(60_000);
            assert.equal(await prepareModTypes(directory, values.claude), version, 'Declaration host differs from validated binary');
            run(process.execPath, [join(repoRoot, 'node_modules/typescript/bin/tsc'), '--noEmit', '--project', join(directory, 'tsconfig.json')]);
            types = { status: 'pass', host: version };
        }
        report.mods[name] = { validation: 'pass', ...(warnings ? { host_validator_warnings: warnings } : {}), official_tests: 'pass', official_test_batches, types, ...(name === 'statusline-native' && !releaseSmoke ? { capacity: nativeCapacity({ ...host, version }, join(temporary, 'capacity'), join(dirname(reportPath), 'logs'), batch) } : {}) };
    }
    const installedReport = join(temporary, 'installed.json');
    try {
        run(process.execPath, [fileURLToPath(new URL('../migration/ts-04/official-installed.js', import.meta.url)), installedReport], {
            ...process.env, TS05_CANDIDATE_ARTIFACT: artifact, TS05_CANDIDATE_COMMIT: values.commit!, TS05_CLAUDE: values.claude,
        }, OFFICIAL_INSTALL_MS);
    } catch (error) {
        // Keep a failed driver's bounded evidence before the temporary install
        // is removed, without masking the original process or admission error.
        try {
            const failed = JSON.parse(fs.readFileSync(installedReport, 'utf8'));
            if (failed.status === 'fail' && failed.tarball_sha256 === candidate.sha256) report.installed = failed;
        } catch { /* Failed before the worker could publish a report. */ }
        throw error;
    }
    report.installed = JSON.parse(fs.readFileSync(installedReport, 'utf8'));
    if (report.installed.tarball_sha256 !== candidate.sha256 || report.installed.status !== 'pass') throw new Error('Installed Mod evidence differs from candidate');
    if (windowMs === null && !releaseSmoke) await legacyHistories(version);
    if (releaseSmoke) assert.equal(await executableDigest(host.executable), report.host_sha256, 'Official binary changed during smoke');
    if (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
        report.envelope = createAcceptanceEnvelope({
            schema_version: 1, kind: 'acceptance-envelope', status: 'pass', producer: { kind: 'official Mods' },
            source: { commit: candidate.source.commit, files_sha256: candidate.source.source_manifest_sha256 },
            artifact: { sha256: candidate.sha256, filename: basename(artifact), version: candidate.source.application_version },
            runtime: { node: process.version, node_sha256: report.node_sha256, platform: process.platform, arch: process.arch, host: version },
            checks: [...applicable.map(name => ({ name, status: 'pass' as const })), { name: 'installed integration', status: 'pass' }],
            limitations: [version === '2.1.296' ? 'This host did not emit exact-build declarations.' : 'Automated official host validation with zero model calls.'],
        });
    }
    report.status = 'pass';
} catch (error) { report.error = sanitizeLog(String(error)); process.exitCode = 1; }
finally {
    fs.mkdirSync(dirname(reportPath), { recursive: true }); fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    removeTree(temporary); assert(!fs.existsSync(temporary), 'Mod validation workspace was not removed');
    if (windowMs !== null) phaseEvent('official', report.status === 'pass' ? 'end' : 'fail');
}
console.log(JSON.stringify({ status: report.status, host: report.host, mods: report.mods, error: report.error }));

async function legacyHistories(version: string) {
    const transitionReport=join(temporary,'package-management.json');
    const transitionArgs = [fileURLToPath(new URL('./version-management-official.js', import.meta.url)), artifact, values.commit!,
        JSON.stringify({ ...host, version }), transitionReport, join(dirname(reportPath), 'package-management-trace.jsonl')];
    if (process.env.GITHUB_ACTIONS) requireHostedBudget(OFFICIAL_TRANSITION_MS, performance.now() - startedHost);
    const transitionStarted = performance.now();
    let transitionError: unknown, bytes = 0;
    const chunks: Buffer[] = [];
    const capture = new Writable({ write(chunk: Buffer, _encoding, done) {
        // The worker's original output remains visible; retain a bounded command log in the official receipt.
        if (bytes < 1024 * 1024) chunks.push(Buffer.from(chunk.subarray(0, 1024 * 1024 - bytes)));
        bytes += chunk.length; process.stdout.write(chunk, done);
    } });
    try {
        await superviseInstalled(transitionArgs, officialTransitionPhases(process.platform === 'win32'), process.env,
            join(dirname(reportPath), 'official-transition'), { cwd: repoRoot, output: { stdout: capture, stderr: capture } });
    } catch (error) { transitionError = error; throw error; }
    finally {
        const output = Buffer.concat(chunks).toString('utf8') + (bytes > 1024 * 1024 ? '\n<output truncated>\n' : '');
        const log = retainLog(join(dirname(reportPath), 'logs'), `command-${report.phases.length + 1}.log`, output);
        report.phases.push({ argv: transitionArgs.map(arg => sanitizeLog(arg)), elapsed_ms: performance.now() - transitionStarted,
            timeout_ms: OFFICIAL_TRANSITION_MS, status: transitionError ? null : 0, signal: null,
            error: transitionError instanceof Error ? sanitizeLog(transitionError.message) : null, log });
    }
    report.package_management=JSON.parse(fs.readFileSync(transitionReport,'utf8'));
}
