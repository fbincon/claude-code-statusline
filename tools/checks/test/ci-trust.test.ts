import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { parse } from 'yaml';
import { exportBaseVerifiers, verifyWithAcceptedBase } from '../ci-trust.js';
import { digest } from '../ci-evidence.js';
import { ACTIONS_UPLOAD_MS, PLATFORM_SOURCE_MS } from '../../acceptance/budgets.js';
import { sourcePhases } from '../../acceptance/physical-budgets.js';
import type { PromotionSelection } from '../ci-promotion.js';

test('hosted installation jobs reserve the actual source and upload step limits', () => {
    const { jobs } = parse(fs.readFileSync('.github/workflows/ci-diagnostics.yml', 'utf8'));
    assert(sourcePhases(true).every(phase => phase.budgetMs === PLATFORM_SOURCE_MS));
    assert(jobs.installed.steps.some((step: { run?: string }) => step.run?.includes('tools/acceptance/physical.js --plan')));
    for (const job of [jobs.installed, jobs.runtime]) {
        const upload = job.steps.find((step: any) => step.uses === './.github/actions/transfer-artifact' && step.with.operation === 'upload');
        assert.equal(upload['timeout-minutes'] * 60_000, ACTIONS_UPLOAD_MS);
    }
});

test('same-package language comparisons run only on a diagnostic branch dispatch', () => {
    const workflow = parse(fs.readFileSync('.github/workflows/ci-diagnostics.yml', 'utf8'));
    const id = 'language-comparison', jobs = workflow.jobs, comparison = jobs[id];
    assert(workflow.on.workflow_dispatch.inputs.validation.options.includes(id));
    assert.equal(comparison.if, "github.event_name == 'workflow_dispatch' && github.ref_type == 'branch' && inputs.validation == 'language-comparison'");
    assert.equal(workflow.on.workflow_dispatch.inputs.language_input.default, 'dispatch-source');
    assert.deepEqual(workflow.on.workflow_dispatch.inputs.language_input.options, ['dispatch-source', 'v3.16.1']);
    assert.equal(jobs['language-input'].if, comparison.if);
    assert.equal(comparison.needs, 'language-input');
    assert.equal(jobs.acceptance.if, "inputs.validation == 'full'");
    assert(!jobs.acceptance.needs.includes(id) && !jobs.acceptance.needs.includes('language-input'));
    assert.deepEqual(comparison.strategy.matrix.include.map((row: { os: string; node: string; host_arch: string }) =>
        [row.os, row.node, row.host_arch]), [
        ['ubuntu-24.04', '24.21.0', 'x64'], ['macos-15-intel', '24.21.0', 'x64'],
        ['windows-11-arm', '24.21.0', 'arm64'], ['windows-11-arm', '22.0.0', 'arm64'],
    ]);
    const uploads = comparison.steps.filter((step: { uses?: string }) => step.uses?.startsWith('actions/upload-artifact@'));
    assert.equal(uploads.length, 1);
    assert.match(uploads[0].with.name, /^diagnostic-language-comparison-/u);
});

test('render performance compares two verified artifacts on each native runner', () => {
    const workflow = parse(fs.readFileSync('.github/workflows/ci-diagnostics.yml', 'utf8'));
    const id = 'render-performance', jobs = workflow.jobs, comparison = jobs[id], baseline = jobs['render-baseline'];
    assert(workflow.on.workflow_dispatch.inputs.validation.options.includes(id));
    const condition = "github.event_name == 'workflow_dispatch' && github.ref_type == 'branch' && inputs.validation == 'render-performance'";
    assert.equal(comparison.if, condition);
    assert.equal(baseline.if, condition);
    assert.match(baseline.env.BASELINE_COMMIT, /^[a-f0-9]{40}$/u);
    assert(jobs.candidate.if.includes('"render-performance"'));
    assert.deepEqual(comparison.needs, ['candidate', 'render-baseline']);
    assert(!jobs.acceptance.needs.includes(id) && !jobs.acceptance.needs.includes('render-baseline'));
    assert.deepEqual(comparison.strategy.matrix.include, [
        { os: 'ubuntu-24.04', arch: 'x64' }, { os: 'windows-2025', arch: 'x64' }, { os: 'macos-15', arch: 'arm64' },
    ]);
    const downloads = comparison.steps.filter((step: { uses?: string; with?: { operation: string } }) =>
        step.uses === './.github/actions/transfer-artifact' && step.with?.operation === 'download');
    assert.deepEqual(downloads.map((step: { with: Record<string, string> }) => [
        step.with['artifact-ids'], step.with['expected-digest'], step.with['run-id'],
    ]), [
        ['${{ needs.candidate.outputs.candidate_id }}', '${{ needs.candidate.outputs.candidate_digest }}', '${{ github.run_id }}'],
        ['${{ needs.render-baseline.outputs.artifact_id }}', '${{ needs.render-baseline.outputs.artifact_digest }}', '${{ github.run_id }}'],
    ]);
});

test('cross-check loads immutable base code even if HEAD replaces every verifier with a no-op', async t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'trusted-base-')), previous = process.cwd();
    t.after(() => { process.chdir(previous); fs.rmSync(root, { recursive: true, force: true }); });
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const write = (path: string, content: string) => { fs.mkdirSync(join(root, path, '..'), { recursive: true }); fs.writeFileSync(join(root, path), content); };
    // This deliberately small old contract is distinguishable from HEAD. Actual
    // CI executes the protected parent's production validators, not this fixture.
    const modules: Record<string, string> = {
        'ci-sources.ts': `import fs from 'node:fs';
export const runsFor = async () => [];
export const latestRun = (_runs, _commit, _branch, event) => ({id: event === 'pull_request' ? 12 : 1});
export const completeSource = async () => JSON.parse(fs.readFileSync('source.json', 'utf8'));
`,
        'ci-evidence.ts': `import fs from 'node:fs'; import assert from 'node:assert/strict'; import { createHash } from 'node:crypto';
import { verifyBytes } from '../generation/i18n/analysis.ts';
export const digest = value => createHash('sha256').update(value).digest('hex');
export const verifyRecordedFiles = (_record, directory) => verifyBytes(fs.readFileSync(directory + '/original.tgz', 'utf8'));
`,
        'ci-integration.ts': `import assert from 'node:assert/strict';
export const verifyMerge = async relation => assert.equal(relation.pr, 23, 'OLD verifier rejects wrong PR');
`,
    };
    for (const [name, content] of Object.entries(modules)) write('tools/checks/' + name, content);
    write('tools/generation/i18n/analysis.ts', "import assert from 'node:assert/strict'; export const verifyBytes = value => assert.equal(value, 'accepted bytes', 'OLD verifier rejects changed bytes');\n");
    git('init', '--initial-branch=main'); git('add', '.'); git('commit', '-m', 'trusted contract'); const base = git('rev-parse', 'HEAD');
    git('switch', '-c', 'change');
    for (const name of Object.keys(modules)) write('tools/checks/' + name, 'export const verifyRecordedFiles = () => {};\n');
    write('tools/generation/i18n/analysis.ts', 'export const verifyBytes = () => {};\n');
    git('add', '.'); git('commit', '-m', 'untrusted no-op checker'); const head = git('rev-parse', 'HEAD');
    git('switch', 'main'); git('merge', '--no-ff', 'change', '-m', 'merge'); const commit = git('rev-parse', 'HEAD');
    const record = { branch: 'change', pr: { head, base, number: 23 }, tree: git('rev-parse', head + '^{tree}') };
    const envelope = { id: 99, name: 'ts06-acceptance', digest: 'sha256:' + 'a'.repeat(64), expires_at: '2099-01-01' };
    write('source.json', JSON.stringify({ record, envelope, artifact_ids: [99] })); write('evidence/original.tgz', 'accepted bytes');
    const selection = { schema_version: 1, route: 'main', reason: 'test', commit, source_commit: head, source_run: 12, base_run: 1,
        integration: { commit, base, head, pr: 23, tree: record.tree }, source_record: record, source_envelope: envelope, artifact_ids: [99] } as PromotionSelection;
    process.chdir(root);
    const exported = join(root, 'exported'); exportBaseVerifiers(base, exported);
    assert.equal(fs.readFileSync(join(exported, 'tools/checks/ci-evidence.ts'), 'utf8'), modules['ci-evidence.ts']);
    assert(fs.readFileSync(join(exported, 'tools/generation/i18n/analysis.ts'), 'utf8').includes('OLD verifier rejects changed bytes'));
    const report = await verifyWithAcceptedBase(selection, join(root, 'evidence'));
    assert.equal(report.verifier_commit, base); assert.equal(report.source_record_sha256, digest(JSON.stringify(record)));
    write('evidence/original.tgz', 'tampered bytes');
    await assert.rejects(verifyWithAcceptedBase(selection, join(root, 'evidence')), /OLD verifier rejects changed bytes/u);
    write('evidence/original.tgz', 'accepted bytes'); selection.integration!.pr = 24;
    await assert.rejects(verifyWithAcceptedBase(selection, join(root, 'evidence')), /OLD verifier rejects wrong PR/u);
    selection.integration!.pr = 23; selection.source_commit = base;
    await assert.rejects(verifyWithAcceptedBase(selection, join(root, 'evidence')));
});
