import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { diagnosticCatalog, diagnosticPlan, freezeTargets } from '../diagnostic-plan.js';
import { dispatchPlan, validateTransfer } from '../diagnostic-workflow.js';
import { SOURCE_DIAGNOSTICS } from '../diagnostic-source.js';
import { installedPatterns, verifyPatternResult, verifyRunner } from '../diagnostic-worker.js';
import { HOSTS, TARGETS } from '../runtime-inputs.js';

const dev = '24.21.0';
const host = 'host-install/windows-2025/2.1.332';
const history = 'history/windows-11-arm/22.x';
const smoke = 'install-smoke/macos-15/24.x';
const targeted = (targets: string) => ({ validation: 'targeted', targets });
const frozen = { '22.x': '22.24.0', '24.x': '24.24.0' };

test('the preview CLI lists only supported IDs, reports preparation separately and rejects wildcards', () => {
    const preview = (...args: string[]) => execFileSync(process.execPath,
        ['dist/typescript/tools/checks/diagnostic-plan.js', ...args],
        { encoding: 'utf8', stdio: 'pipe', timeout: 30_000 });
    assert.match(preview('--help'), /offline/u);
    const choices = preview('--list', '--kind', 'host-install').trim().split(/\r?\n/u);
    assert(choices.includes(host) && choices.every(id => id.startsWith('host-install/')));
    const selected = JSON.parse(preview('--targets', host + ',' + smoke));
    assert.equal(selected.preparation_jobs, 1);
    assert.equal(selected.verification_jobs, 2);
    assert.deepEqual(selected.resolve_on_dispatch, ['24.x']);
    assert.throws(() => preview('--targets', host + ',*'), /Unsupported diagnostic target #2/u);
});

test('offline preview has no implicit suite, no Cartesian expansion and no extra jobs per Windows ARM stage', () => {
    for (const targets of ['', ' \r\n']) {
        const empty = diagnosticPlan({ targets });
        assert.equal(empty.candidate, false);
        assert.equal(empty.preparation_jobs + empty.verification_jobs, 0);
        assert.deepEqual(empty.targets, []);
    }
    const selected = diagnosticPlan({ targets: host + ', ' + history + '\r\n' + smoke });
    assert.deepEqual(selected.targets.map(row => row.id), [host, history, smoke]);
    assert.equal(selected.promotable, false);
    assert.equal(selected.verification_jobs, 3);
    assert.equal(selected.macos_jobs, 1);
    assert.equal(selected.preparation_jobs, 1);
    assert.equal(selected.history, 'full');
    assert.equal(selected.baseline, false);
    assert.equal(selected.candidate, true);
    const matrix = freezeTargets(selected, dev, frozen);
    assert.deepEqual(matrix.map(row => [row.node, row.arch, row.host_arch, row.host, row.history]), [
        [dev, 'x64', 'x64', '2.1.332', 'none'],
        ['22.24.0', 'x64', 'arm64', '', 'full'],
        ['24.24.0', 'arm64', 'arm64', '', 'none'],
    ]);
    assert.equal(new Set(matrix.map(row => row.artifact)).size, matrix.length);
    const split = diagnosticPlan({ targets: ['installed', 'installed-language', 'history-short']
        .map(kind => kind + '/windows-11-arm/22.0.0').join(',') });
    assert.equal(split.verification_jobs, 3);
    assert.equal(split.history, 'short');
});

test('the catalog uses the current runtime images and only supported exact host pairs', () => {
    const catalog = diagnosticCatalog();
    assert.deepEqual(new Set([...catalog.values()].map(row => row.os)), new Set(TARGETS.map(row => row.os)));
    const ids = (kind: string) => [...catalog.values()].filter(target => target.kind === kind).map(row => row.id).sort();
    for (const kind of ['host-install', 'host-history', 'host-history-short', 'native-capacity']) {
        assert.deepEqual(ids(kind), HOSTS.map(row => [kind, row.os, row.claude].join('/')).sort());
    }
    assert.deepEqual(ids('agent-rows'), ['windows-2025', 'ubuntu-24.04', 'macos-15']
        .flatMap(os => ['2.1.326', '2.1.332'].map(v => 'agent-rows/' + os + '/' + v)).sort());
    for (const kind of SOURCE_DIAGNOSTICS) {
        assert(ids(kind).length > 0);
        assert(ids(kind).every(id => catalog.get(id)!.package === (kind === 'agent-rows')));
    }
    const artifacts = new Set<string>();
    for (const id of catalog.keys()) {
        const [row] = freezeTargets(diagnosticPlan({ targets: id }), dev, frozen);
        assert.equal(row!.id, id);
        assert.match(row!.artifact, /^diagnostic-[a-z0-9.-]+$/u);
        assert(!artifacts.has(row!.artifact));
        artifacts.add(row!.artifact);
    }
});

test('invalid selections and alias collisions fail closed', () => {
    for (const targets of [
        'full', 'tiered-probe', host + ',' + host, host + ',,' + history, 'all/*/dev',
        'host-install/windows-2025/2.1.287', 'host-install/windows-11-arm/2.1.332',
        'agent-rows/macos-15/2.1.310', 'runtime/macos-14/24.x', 'performance/windows-11-arm',
        'runtime/self-hosted/22.x', 'history/windows-2025/latest', 'runtime/ubuntu-24.04/22.x;echo unsafe',
        'windows-source/macos-15/dev', 'native-capacity/ubuntu-24.04/2.1.999',
        [host, history, smoke, 'process/ubuntu-24.04/dev'].join(','),
    ]) assert.throws(() => diagnosticPlan({ targets }), /Unsupported|Duplicate|at most/u, targets);
    const two = { targets: smoke + ',process/macos-26-intel/dev' };
    assert.throws(() => diagnosticPlan(two), /second macOS/u);
    assert.throws(() => diagnosticPlan({ ...two, reason: '  ' }), /second macOS/u);
    assert.equal(diagnosticPlan({ ...two, reason: 'Check Intel and ARM' }).macos_jobs, 2);
    assert.throws(() => diagnosticPlan({ targets: two.targets + ',performance/macos-15', reason: 'Three' }), /at most 2/u);
    const overlap = diagnosticPlan({ targets: 'process/ubuntu-24.04/dev,process/ubuntu-24.04/24.x' });
    assert.throws(() => freezeTargets(overlap, dev, { '24.x': dev }), /same job/u);
    assert.throws(() => freezeTargets(overlap, dev, { '24.x': '22.0.0' }), /Invalid frozen/u);
    assert.throws(() => freezeTargets(overlap, dev, {}), /Invalid frozen/u);
});

test('preparation resolves moving versions once and never builds or fetches the package for source-only checks', async () => {
    let reads = 0;
    const index = async () => {
        reads++;
        return { rows: ['v22.24.0', 'v24.24.0', 'v24.11.0'].map(version => ({ version })),
            resolved_at: '2026-12-29T12:00:00.000Z', index_sha256: 'a'.repeat(64) };
    };
    const source = await dispatchPlan(targeted('runtime/ubuntu-24.04/22.0.0,native-capacity/macos-15/2.1.332'), dev, index);
    assert.deepEqual([source.candidate, source.history, source.baseline, reads], [false, 'none', false, 0]);
    const selected = await dispatchPlan(targeted(history + ',' + smoke), dev, index);
    assert.equal(reads, 1);
    assert.equal(selected.index_sha256, 'a'.repeat(64));
    assert.deepEqual(selected.matrix.include.map(row => row.node), ['22.24.0', '24.24.0']);
    const performance = await dispatchPlan(targeted('performance/macos-15'), dev, index);
    assert(performance.baseline && performance.candidate && performance.matrix.include.length === 1);
    assert.equal(reads, 1);
    await assert.rejects(dispatchPlan(targeted(history + ',invalid'), dev, index));
    assert.equal(reads, 1);
});

test('special inputs cannot spread to a different diagnostic', async () => {
    const old = { language_input: 'v3.16.1' };
    const language = 'language/windows-11-arm/dev';
    assert((await dispatchPlan(targeted(language), dev)).candidate);
    await assert.rejects(dispatchPlan({ ...old, ...targeted(language) }, dev), /original harness/u);
    await assert.rejects(dispatchPlan({ ...old, ...targeted(language + ',' + host) }, dev));
    const recovery = { validation: 'plugin-recovery', targets: '' };
    assert.deepEqual((await dispatchPlan(recovery, dev)).matrix.include, []);
    assert((await dispatchPlan(recovery, dev)).candidate);
    await assert.rejects(dispatchPlan({ ...recovery, targets: host }, dev));
    await assert.rejects(dispatchPlan({ ...recovery, ...old }, dev));
    await assert.rejects(dispatchPlan({ ...recovery, validation: 'full' }, dev));
    const transfer = { validation: 'artifact-transfer-probe', targets: '' };
    validateTransfer(transfer);
    assert.throws(() => validateTransfer({ ...transfer, ...old }));
    assert.throws(() => validateTransfer({ ...transfer, targets: host }));
});

test('architecture is observed, including x64 emulation and the exact frozen runtime', () => {
    const row = freezeTargets(diagnosticPlan({ targets: history }), dev, frozen)[0]!;
    const arch = { process_arch: 'x64', host_arch: 'arm64', node_os_machine: 'x86_64',
        architecture_source: 'IsWow64Process2', native_machine: 0xaa64, emulated_machine: 0x8664 } as const;
    verifyRunner(row, arch, 'win32', row.node);
    for (const change of [{ host_arch: 'x64' }, { process_arch: 'arm64' as const }, { architecture_source: 'os.machine' }])
        assert.throws(() => verifyRunner(row, { ...arch, ...change }, 'win32', row.node));
    assert.throws(() => verifyRunner(row, arch, 'darwin', row.node));
    assert.throws(() => verifyRunner(row, arch, 'win32', dev));
});

test('pattern reports must keep non-promotable status and contain every requested assertion', () => {
    for (const kind of ['history', 'terminal'] as const) {
        const report = { status: 'fail', diagnostic_only: { promotable: false, pattern: installedPatterns[kind] },
            checks: { version_management: true, external_editor: true, setup: true, terminal_colors: true } };
        verifyPatternResult(report, kind);
        assert.throws(() => verifyPatternResult({ ...report, status: 'pass' }, kind));
        assert.throws(() => verifyPatternResult({ ...report, error: 'timeout' }, kind));
        assert.throws(() => verifyPatternResult({ ...report, checks: {} }, kind));
        assert.throws(() => verifyPatternResult({ ...report, diagnostic_only: { promotable: true } }, kind));
    }
});

test('the branch event is authoritative, and an unselected or altered row never reaches the worker', t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'diagnostic branch '));
    t.after(() => { removeTree(directory); assert(!fs.existsSync(directory)); });
    const event = join(directory, 'event.json');
    const output = join(directory, 'output');
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const repo = 'fixture/diagnostics';
    fs.writeFileSync(event, JSON.stringify({ repository: { full_name: repo }, inputs: targeted(host) }));
    const env = {
        ...process.env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_TYPE: 'branch', GITHUB_SHA: sha,
        GITHUB_REPOSITORY: repo, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(directory, 'summary'),
        GITHUB_EVENT_PATH: event, GITHUB_RUN_ATTEMPT: '1', RUNNER_TEMP: directory,
    };
    const run = (script: string, extra: NodeJS.ProcessEnv = {}) =>
        execFileSync(process.execPath, ['dist/typescript/tools/checks/diagnostic-' + script + '.js'],
            { env: { ...env, ...extra }, stdio: 'pipe', timeout: 30_000 });
    assert.throws(() => run('workflow', { GITHUB_REF_TYPE: 'tag' }));
    assert.throws(() => run('workflow', { GITHUB_EVENT_NAME: 'push' }));
    assert.throws(() => run('workflow', { GITHUB_SHA: '0'.repeat(40) }));
    assert(!fs.existsSync(output));
    run('workflow');
    const line = fs.readFileSync(output, 'utf8').split('\n').find(value => value.startsWith('matrix='));
    const { include } = JSON.parse(line!.slice(7));
    assert.equal(include.length, 1);
    assert.equal(include[0].id, host);
    for (const changed of [{ os: 'ubuntu-24.04' }, { id: smoke }, { package: false }, { node: '22.0.0' }]) {
        assert.throws(() => run('worker', {
            FROZEN_VERSIONS: '{}', DIAGNOSTIC_TARGET: JSON.stringify({ ...include[0], ...changed }),
        }), /Worker differs from dispatch/u);
    }
    assert(!fs.existsSync(join(directory, 'diagnostic')));
});
