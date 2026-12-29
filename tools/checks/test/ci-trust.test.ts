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
import { diagnosticCatalog, PERFORMANCE_BASE } from '../diagnostic-plan.js';
import type { PromotionSelection } from '../ci-promotion.js';

test('a targeted job reserves the original source and upload step limits', () => {
    const { jobs } = parse(fs.readFileSync('.github/workflows/ci-diagnostics.yml', 'utf8'));
    assert(sourcePhases(true).every(phase => phase.budgetMs === PLATFORM_SOURCE_MS));
    const steps = jobs.verify.steps;
    assert(steps.some((step: any) => step.run?.includes('tools/checks/diagnostic-worker.js')));
    const upload = steps.find((step: any) => step.uses === './.github/actions/transfer-artifact' && step.with.operation === 'upload');
    assert.equal(upload['timeout-minutes'] * 60_000, ACTIONS_UPLOAD_MS);
});

test('language comparisons select an explicit environment and one source-bound package', () => {
    const workflow = parse(fs.readFileSync('.github/workflows/ci-diagnostics.yml', 'utf8'));
    assert.equal(workflow.on.workflow_dispatch.inputs.language_input, undefined);
    const steps = workflow.jobs.prepare.steps;
    assert(!steps.some((step: any) => step.run?.includes('gh release download v3.16.1')));
    assert(steps.some((step: any) => step.run?.includes('candidate.js --channel public --commit "$GITHUB_SHA"')));
    const choices = [...diagnosticCatalog().values()].filter(row => row.kind === 'language');
    assert.deepEqual(choices.map(row => [row.os, row.selector, row.host_arch]).sort(), [
        ['ubuntu-24.04', 'dev', 'x64'], ['macos-15-intel', 'dev', 'x64'],
        ['windows-11-arm', 'dev', 'arm64'], ['windows-11-arm', '22.0.0', 'arm64'],
    ].sort());
    assert(choices.every(row => row.package && row.history === 'none'));
});

test('only selected performance runners compare the reviewed package with the pinned baseline', () => {
    const { jobs } = parse(fs.readFileSync('.github/workflows/ci-diagnostics.yml', 'utf8'));
    const steps = jobs.prepare.steps;
    const baseline = steps.filter((step: any) => step.if === "steps.plan.outputs.baseline == 'true'");
    assert.match(PERFORMANCE_BASE, /^[a-f0-9]{40}$/u);
    assert.equal(baseline[0].with.ref, PERFORMANCE_BASE, 'The performance checkout must use its literal reviewed commit');
    assert.equal(baseline[0].with['persist-credentials'], false);
    assert.equal(baseline[1].with['node-version-file'], baseline[0].with.path + '/.node-version');
    assert.equal(baseline[2].env.BASELINE_COMMIT, '${{ steps.plan.outputs.baseline_commit }}');
    assert(baseline[2].run.includes('git rev-parse HEAD') && baseline[2].run.includes('npm run release:build'));
    assert.equal(baseline[2]['working-directory'], baseline[0].with.path);
    assert(baseline[3].run.includes('sha256sum -c SHA256SUMS'));
    assert.equal(baseline.at(-1).id, 'baseline');
    const download = jobs.verify.steps.find((step: any) => step.if === "matrix.kind == 'performance'");
    assert.equal(download.with['artifact-ids'], '${{ needs.prepare.outputs.baseline_id }}');
    assert.equal(download.with['expected-digest'], '${{ needs.prepare.outputs.baseline_digest }}');
    const cases = [...diagnosticCatalog().values()].filter(row => row.kind === 'performance');
    assert.deepEqual(cases.map(row => [row.os, row.arch]), [
        ['ubuntu-24.04', 'x64'], ['windows-2025', 'x64'], ['macos-15', 'arm64'],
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
