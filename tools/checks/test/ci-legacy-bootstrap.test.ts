import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import type { CoveragePlan, CoverageProducer } from '../ci-coverage.js';
import type { PhysicalFragment, PhysicalIdentity } from '../ci-fragment.js';
import { SECTION_INPUT_PATHS, SECTION_OPTIONAL_INPUT_PATHS, sectionInputsAt, validateSectionEvidence, verifySectionLogBytes, WINDOWS_STABILITY_SELECTION } from '../ci-section-evidence.js';
import { sectionFixtureEntries, sectionFixtureReport } from '../../release/test/fixtures/v2-sections.js';

const [marker, selector] = SECTION_OPTIONAL_INPUT_PATHS;
const legacyHosts = ['2.1.326', '2.1.332'];
const depths = ['short', 'full'] as const;

function fixture(host: string | null, depth: CoverageProducer['depth'], marked: boolean, windows = false) {
    const entries = sectionFixtureEntries();
    if (marked) entries.set(marker, Buffer.from('// Historical integration recovery producer\n'));
    const platform = windows ? 'win32' : 'darwin';
    const os = windows ? 'windows-2025' : 'macos-15', arch = windows ? 'x64' : 'arm64', node = '24.21.0';
    const target = host ? platform + '-' + host : os + '-' + arch;
    const producer: CoverageProducer = {
        id: 'fixture', job: 'fixture', job_key: host ? 'mods' : 'installed', artifact: 'fixture', receipt: 'fixture.json',
        os, arch, host_arch: arch, node, host, stage: 'history', depth, obligations: [target],
    };
    const commit = 'a'.repeat(40), tree = 'b'.repeat(40), policy_sha256 = 'c'.repeat(64);
    const plan: CoveragePlan = {
        schema_version: 2, kind: 'coverage-plan', basis: 'conservative', base: null, comparison_base: null,
        head: commit, tree, policy_sha256, runtime_inputs_sha256: 'd'.repeat(64), changed_paths: [], escalations: [],
        producers: [producer], obligations: [{
            id: target, kind: host ? 'host' : 'installed', target, selector: host ? null : 'development',
            os, arch, host_arch: arch, node, host, depth,
        }],
    };
    const identity: PhysicalIdentity = {
        producer_id: producer.id, commit, tree, policy_sha256, tarball_sha256: 'e'.repeat(64), workflow_sha: commit,
        os, platform, process_arch: arch, host_arch: arch, node, node_sha256: 'f'.repeat(64),
        npm: '11.19.0', npm_sha256: '0'.repeat(64), host, host_sha256: host ? '1'.repeat(64) : null,
        stage: producer.stage, depth, obligations: producer.obligations, run_id: 1, attempt: 1, job: producer.job, job_key: producer.job_key,
    };
    const report = sectionFixtureReport(producer, plan, entries, identity);
    const fragment: PhysicalFragment = { schema_version: 2, kind: 'acceptance-fragment', status: 'pass', identity, report };
    const histories = depth === 'full' ? [report.history.sequence, report.history.sequence.previous_release] : [report.history];
    const addRecovery = () => {
        for (const row of histories) row.legacy_bootstrap = recovery(identity.host_sha256, row.historical_sha256);
    };
    return { report, producer, entries, histories, addRecovery, validate: () => validateSectionEvidence(fragment, producer, plan, entries) };
}

function recovery(hostSha: string | null, archiveSha: string) {
    return {
        mode: 'verified-integration-recovery', legacy_exit: 2, host_sha256: hostSha, archive_sha256: archiveSha, trace_sha256: '2'.repeat(64),
        mods: [
            { name: 'statusline-native', marketplace_exit: 0, strict_exit: 1, ordinary_exit: 0, ts5097: 116,
                locations_sha256: '23bca5962d06731f3cd34e8af74e6faae63cf70f6b9d79d5fd5af3c608f7af01' },
            { name: 'statusline-runtime', marketplace_exit: 0, strict_exit: 1, ordinary_exit: 0, ts5097: 11,
                locations_sha256: '9f2149da96be212b5e45c579b27f1c3b5db06aba2e4909c0d410d63e6d6f7d6d' },
        ],
        preview_exit: 0, refresh_exit: 0, verified_bindings: ['statusline-native', 'statusline-runtime'],
    };
}

for (const host of legacyHosts) for (const depth of depths) {
    test('requires recovery for every ' + depth + ' history on ' + host + ' when the source carries the marker', () => {
        const f = fixture(host, depth, true);
        assert.throws(f.validate, /Missing verified historical integration recovery|Unexpected section inventory/u);
        f.addRecovery();
        assert.doesNotThrow(f.validate);
        if (depth === 'full') {
            delete f.histories[1].legacy_bootstrap;
            assert.throws(f.validate, /Missing verified historical integration recovery/u);
        }
    });
}

test('rejects an unverified or altered historical integration recovery', () => {
    type Recovery = ReturnType<typeof recovery>;
    const edits: ((value: Recovery) => void)[] = [
        value => { value.legacy_exit = 0; },
        value => { value.host_sha256 = '2'.repeat(64); },
        value => { value.archive_sha256 = 'e'.repeat(64); },
        value => { value.mods[0]!.strict_exit = 0; },
        value => { value.mods[0]!.marketplace_exit = 1; },
        value => { value.mods[1]!.ordinary_exit = 1; },
        value => { value.mods[1]!.ts5097 += 1; },
        value => { value.mods[0]!.locations_sha256 = 'a'.repeat(64); },
        value => { value.preview_exit = 1; },
        value => { value.refresh_exit = 2; },
        value => { value.verified_bindings.pop(); },
        value => { Object.assign(value.mods[1]!, { ignored_diagnostic: 'TS2307' }); },
    ];
    for (const edit of edits) {
        const f = fixture('2.1.332', 'short', true);
        f.addRecovery();
        edit(f.histories[0].legacy_bootstrap);
        assert.throws(f.validate, /Invalid historical integration recovery evidence/u);
    }
    const f = fixture('2.1.326', 'full', true);
    f.addRecovery();
    delete f.histories[0].legacy_bootstrap.trace_sha256;
    assert.throws(f.validate, /Missing historical trace digest/u);
    f.addRecovery();
    f.histories[1].legacy_bootstrap = f.histories[0].legacy_bootstrap;
    assert.throws(f.validate, /Invalid historical integration recovery evidence/u);
    f.addRecovery();
    f.producer.host = '2.1.332';
    assert.throws(f.validate, /Historical integration recovery uses a different host/u);
});

test('keeps old receipts readable and refuses recovery outside its source and host contract', () => {
    for (const depth of depths) {
        for (const f of [fixture('2.1.332', depth, false), fixture('2.1.310', depth, true), fixture(null, depth, true)]) {
            assert.doesNotThrow(f.validate);
            f.addRecovery();
            assert.throws(f.validate, /Unexpected historical integration recovery|Unexpected section inventory/u);
        }
    }
});

test('recovery must match both archived traces, including the original exit and the order of checks', t => {
    const root = mkdtempSync(join(tmpdir(), 'history-check-'));
    t.after(() => removeTree(root));
    const f = fixture('2.1.332', 'full', true);
    f.addRecovery();
    const verify = () => verifySectionLogBytes(root, { official: { mods: {} }, history: f.report.history });
    function write(index: number, corrupt?: 'exit' | 'order' | 'body') {
        const recorded = f.histories[index].legacy_bootstrap;
        const { trace_sha256: _hash, ...receipt } = recorded;
        const steps = [
            ['host', 0], ['statusline-native market', 0], ['statusline-native strict', 1], ['statusline-native runtime', 0],
            ['statusline-runtime market', 0], ['statusline-runtime strict', 1], ['statusline-runtime runtime', 0],
            ['pre-install inventory', 0], ['preview', 0], ['refresh', 0], ['inventory', 0],
            ['statusline-native binding', 0], ['statusline-runtime binding', 0],
        ];
        if (corrupt === 'order') steps.reverse();
        if (corrupt === 'body') receipt.refresh_exit = 1;
        const rows = [{ phase: 'start' }, { phase: 'exit' }, { phase: 'start' },
            { phase: 'exit', id: 2, command: 'entry.js install --config-dir', code: corrupt === 'exit' ? 0 : 2,
                signal: null, stderr: 'Official plugin operation refused\n'.repeat(2), stdout: '' },
            ...steps.map(([step, code]) => ({ phase: 'legacy-bootstrap', step, code })),
            { phase: 'legacy-bootstrap', receipt }];
        const text = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
        writeFileSync(join(root, index ? 'history-trace.jsonl.3.8.0.jsonl' : 'history-trace.jsonl'), text);
        recorded.trace_sha256 = createHash('sha256').update(text).digest('hex');
    }
    write(0);
    assert.throws(verify);
    write(1);
    assert.doesNotThrow(verify);
    for (const defect of ['exit', 'order', 'body'] as const) {
        write(1, defect);
        assert.throws(verify);
    }
    write(1);
    writeFileSync(join(root, 'history-trace.jsonl'), '{}\n');
    assert.throws(verify, /trace bytes changed/u);
});

test('Windows stability pins one exact scenario per source epoch on both fixed hosts', () => {
    for (const host of ['2.1.289', '2.1.294']) {
        const f = fixture(host, 'full', false, true);
        assert.doesNotThrow(f.validate);
        f.entries.set(selector, Buffer.from('// Current scenario selector\n'));
        assert.throws(f.validate);
        f.report.stability.selected_sha256 = WINDOWS_STABILITY_SELECTION;
        assert.doesNotThrow(f.validate);
        f.entries.delete(selector);
        assert.throws(f.validate);
    }
});

test('reads the optional recovery marker from the selected Git tree', t => {
    const cwd = process.cwd(), root = mkdtempSync(join(tmpdir(), 'section-inputs-'));
    t.after(() => { process.chdir(cwd); removeTree(root); });
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Section fixture',
        '-c', 'user.email=section@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    function write(path: string, contents: string) {
        const destination = join(root, path);
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, contents, 'utf8');
    }
    git('init', '--quiet');
    for (const path of SECTION_INPUT_PATHS) write(path, '// Required source fixture\n');
    git('add', '.');
    git('commit', '--quiet', '-m', 'Historical source');
    const old = git('rev-parse', 'HEAD');
    const recordedMarker = '// Immutable historical recovery source\n';
    write(marker, recordedMarker);
    process.chdir(root);
    assert.equal(sectionInputsAt(old).has(marker), false);
    git('add', '--', marker);
    git('commit', '--quiet', '-m', 'Source with recovery');
    const current = git('rev-parse', 'HEAD');
    write(marker, '// Working copy only\n');
    assert.equal(Buffer.from(sectionInputsAt(current).get(marker)!).toString('utf8'), recordedMarker);
});
