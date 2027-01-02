/** Execute registered scoped checks or the local supplement to a product check. */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import type { OfficialTestOptions, OfficialTestReceipt } from '../acceptance/official-tests.js';
import { assertPlan, needsPackageComparison, supplementalChecks, taskPlatform, type ImpactPlan, type ImpactTask, type Check } from './impact-plan.ts';
import { canonical, git, hash, tree } from './impact-content.ts';
import { AGENT_ROW_HOSTS } from './runtime-inputs.ts';
import { familyAdmissionMs, familyEnvelopeMs, scopedSourceFiles, scopedTaskBudget, scopedTrees, SCOPED_COMMAND_MS } from './impact-budget.ts';
import { checkAssets, checkImageGalleries } from './impact-assets.ts';
import { repositoryTestPath } from './test-workers.ts';
import { isSourceImpactCheck } from './impact-families.ts';
import { selectScopedFamily, type ScopedFamilyEvidence } from './impact-selection.ts';
import { parseTestInventory, TEST_INVENTORY_FILE } from './test-inventory.ts';

const MOD_TEST_TIMEOUT_MS = 600_000;

interface CheckReceipt {
    schema_version: 1;
    status: 'pass' | 'fail';
    commit: string;
    plan_sha256: string;
    task: ImpactTask;
    checks: Check[];
    node: string;
    platform: string;
    started_at: string;
    completed_at: string;
    package_sha256?: string;
    error?: string;
}
export interface ScopedReceipt extends CheckReceipt {
    kind: 'scoped-checks';
    execution: { run_id: string | null; attempt: string | null; job: string | null };
    test_inventory_sha256?: string;
    test_families?: Partial<Record<Check, ScopedFamilyEvidence>>;
}
export interface LocalSupplementReceipt extends CheckReceipt {
    kind: 'local-supplement';
    promotable: false;
    selected: Check[];
    omitted: Check[];
    process_arch: string;
    diff_check: 'not-selected' | 'pass' | 'fail';
    native_test_batches?: OfficialTestReceipt;
}

export function scopedTests(check: Check, root = '.'): string[] {
    const directory = ['core', 'platform', 'cli', 'tui'].includes(check) ? `packages/${check}/dist/test` :
        check === 'migration' ? 'dist/typescript/tools/migration' : `dist/typescript/tools/${check}/test`;
    if (!fs.existsSync(join(root, directory))) throw new Error('Missing test family: ' + check);
    const found = fs.readdirSync(join(root, directory), { recursive: true }).map(String).filter(name => name.endsWith('.test.js'))
        .map(name => join(directory, name)).filter(name => !name.endsWith(join('ts-04', 'test', 'installed.test.js'))).sort();
    assert(found.length, 'Empty selected test family: ' + check); return found;
}
/** Load the built harness only when executing a task; the exported accepted-base
 * verifier reads v1 receipts and never needs the workspace test supervisor. */
export async function runScopedTestFiles(files: string[], reportPath: string, env = process.env, audit = false): Promise<void> {
    const supervisor = pathToFileURL(resolve('dist/typescript/tools/acceptance/installed-supervisor.js')).href;
    const { superviseInstalled } = await import(supervisor) as typeof import('../acceptance/installed-supervisor.js');
    const worker = resolve('dist/typescript/tools/acceptance/scoped-test-files.js');
    const phases = files.map(name => ({ name, budgetMs: SCOPED_COMMAND_MS }));
    const admission = familyAdmissionMs(files.length);
    const selection = resolve(reportPath + '.selection.json');
    fs.mkdirSync(dirname(selection), { recursive: true });
    fs.writeFileSync(selection, JSON.stringify(files) + '\n', { flag: 'wx', mode: 0o600 });
    const childEnv = audit ? { ...env, STATUSLINE_SCOPED_CASES: resolve(reportPath + '.cases') } : env;
    await superviseInstalled([worker, String(SCOPED_COMMAND_MS), String(admission), '--selection', selection], phases, childEnv, reportPath,
        { maxBudgetMs: familyEnvelopeMs(files.length), scopedTrace: true });
}

/** Limit peak memory by starting a fresh Native host per file. Keep the
 * original time limit across all batches and retain logs beside the report. */
export async function runLocalNativeTests(
    options: Pick<OfficialTestOptions, 'source' | 'temporary' | 'host' | 'env'>,
    expectedSource: Readonly<Record<string, string>>,
    reportPath: string,
): Promise<OfficialTestReceipt> {
    const harness = pathToFileURL(resolve('dist/typescript/tools/acceptance/official-tests.js')).href;
    const { officialTestInventory, runOfficialTestBatches, verifyOfficialTestBatches } =
        await import(harness) as typeof import('../acceptance/official-tests.js');
    const inventory = officialTestInventory(options.source);
    assert.deepEqual(inventory.source_files, expectedSource, 'Native test inventory differs from the planned source');
    const deadline = performance.now() + MOD_TEST_TIMEOUT_MS;
    const result = runOfficialTestBatches({ ...options, cwd: process.cwd(), logs: reportPath + '.native-logs' },
        (executable, args, command) => {
            const remainingMs = Math.floor(deadline - performance.now());
            assert(remainingMs > 0, 'Local Native test budget exhausted');
            return spawnSync(executable, args, { ...command, timeout: Math.min(remainingMs, command.timeout) });
        });
    verifyOfficialTestBatches(result, expectedSource);
    assert(performance.now() <= deadline, 'Local Native test budget exhausted');
    return result;
}

function verifiedTask(plan: ImpactPlan, taskId: string): ImpactTask {
    assertPlan(plan);
    assert(!needsPackageComparison(plan), 'Resolve packaging with ci:plan --compare before running scoped checks');
    assert.equal(git('rev-parse', 'HEAD'), plan.head);
    assert.equal(git('diff', '--name-only', 'HEAD', '--'), '', 'Scoped checks require unchanged tracked source');
    const task = plan.tasks.find(item => item.id === taskId);
    assert(task, 'Unknown task');
    return task;
}

function startReceipt(plan: ImpactPlan, task: ImpactTask): CheckReceipt {
    return {
        schema_version: 1,
        status: 'fail',
        commit: plan.head,
        plan_sha256: hash(canonical(plan)),
        task,
        checks: [],
        node: process.version,
        platform: process.platform,
        started_at: new Date().toISOString(),
        completed_at: '',
    };
}

export async function runScoped(
    plan: ImpactPlan,
    taskId: string,
    reportPath: string,
    artifact?: string,
    comparisonDirectory?: string,
): Promise<ScopedReceipt> {
    const task = verifiedTask(plan, taskId);
    const receipt: ScopedReceipt = {
        ...startReceipt(plan, task),
        kind: 'scoped-checks',
        execution: {
            run_id: process.env.GITHUB_RUN_ID ?? null,
            attempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
            job: process.env.GITHUB_JOB ?? null,
        },
    };
    return executeChecks(plan, receipt, reportPath, artifact, comparisonDirectory);
}

export async function runLocalSupplement(
    plan: ImpactPlan,
    taskId: string,
    reportPath: string,
    artifact?: string,
    comparisonDirectory?: string,
): Promise<LocalSupplementReceipt> {
    assert.equal(process.env.GITHUB_ACTIONS, undefined, 'Supplemental checks run locally outside GitHub Actions');
    assert.equal(plan.route, 'product', 'Supplemental checks require a product impact plan');
    const task = verifiedTask(plan, taskId);
    const selected = supplementalChecks(task);
    const omitted = task.checks.filter(check => !selected.includes(check));
    assert(selected.length, 'No supplemental checks selected for task ' + taskId);
    const receipt: LocalSupplementReceipt = {
        ...startReceipt(plan, task),
        kind: 'local-supplement',
        promotable: false,
        selected,
        omitted,
        process_arch: process.arch,
        diff_check: 'not-selected',
    };
    return executeChecks(plan, receipt, reportPath, artifact, comparisonDirectory);
}

async function executeChecks<Receipt extends ScopedReceipt | LocalSupplementReceipt>(
    plan: ImpactPlan,
    receipt: Receipt,
    reportPath: string,
    artifact?: string,
    comparisonDirectory?: string,
): Promise<Receipt> {
    const { task } = receipt;
    const checks = receipt.kind === 'local-supplement' ? receipt.selected : task.checks;
    const sources = receipt.kind === 'scoped-checks' ? scopedTrees(plan) : undefined;
    const environment = { ...process.env };
    const grant = environment.GITHUB_ACTIONS === undefined ? environment.STATUSLINE_CI_GRANT : undefined;
    delete environment.STATUSLINE_CI_GRANT;
    if (sources) console.log(JSON.stringify({ scoped_task: task.id, hosted_budget_ms: scopedTaskBudget(task, sources) }));
    assert.equal(process.platform, taskPlatform(task), 'Task must execute on its declared platform');
    const run = (args: string[], env = environment) => {
        const result = spawnSync(process.execPath, args, { env, stdio: 'inherit', timeout: SCOPED_COMMAND_MS, killSignal: 'SIGKILL' });
        assert.equal(result.error, undefined); assert.equal(result.status, 0, 'Scoped check failed: ' + args.join(' '));
    };
    let compiled: ReturnType<typeof parseTestInventory> | undefined;
    const runFamily = async (check: Check) => {
        assert(sources && receipt.kind === 'scoped-checks', 'Source test families require the full scoped task');
        const report = reportPath + '.' + check;
        if ('head' in sources) {
            assert(compiled && receipt.test_families, 'Missing built test inventory');
            const selected = selectScopedFamily(task, check, sources, compiled.tests);
            if (selected.files.length) {
                if (environment.GITHUB_ACTIONS === undefined) {
                    const path = pathToFileURL(resolve('dist/typescript/tools/checks/impact-local-files.js')).href;
                    const { runLocalScopedTestFiles } = await import(path) as typeof import('./impact-local-files.js');
                    const sourcesByOutput = new Map(compiled.tests.map(({ source, output }) => [output, source]));
                    await runLocalScopedTestFiles(selected.files, report, grant, environment, { phase: check, sourcesByOutput });
                } else await runScopedTestFiles(selected.files, report, environment, true);
            }
            receipt.test_families[check] = selected.evidence;
            return;
        }
        const files = scopedTests(check);
        const inventory = files.map(repositoryTestPath).sort();
        assert.deepEqual(inventory, scopedSourceFiles(check, sources),
            'Scoped compiled test inventory differs from the planned source: ' + check);
        if (grant) {
            const path = pathToFileURL(resolve('dist/typescript/tools/checks/impact-local-files.js')).href;
            const { runLocalScopedTestFiles } = await import(path) as typeof import('./impact-local-files.js');
            return runLocalScopedTestFiles(inventory, report, grant, environment);
        }
        return runScopedTestFiles(files, report, environment);
    };
    const root = process.cwd();
    let galleryErrors: string[] | undefined;
    const checkGalleries = () => galleryErrors ??= checkImageGalleries(root);
    try {
        if (receipt.kind === 'local-supplement' && task.checks.includes('docs')) {
            receipt.diff_check = 'fail';
            git('diff', '--check', plan.base, plan.head, '--');
            receipt.diff_check = 'pass';
        }
        const sourceOnly = receipt.kind === 'local-supplement' ? ['assets', 'approval'] : ['actions', 'docs', 'assets'];
        if (checks.some(check => !sourceOnly.includes(check))) {
            const { npmEntry } = await import('../build/files.ts'); run([npmEntry(), 'run', 'build']);
            // Check names before filtering by .test.js, even for the checks family itself.
            if (sources) {
                const { checkNaming } = await import('./naming.ts');
                const namingErrors = checkNaming(root, 'head' in sources ? sources.head : sources);
                assert.deepEqual(namingErrors, [], namingErrors.join('\n'));
            }
            if (receipt.kind === 'scoped-checks' && sources && 'head' in sources && checks.some(isSourceImpactCheck)) {
                const bytes = fs.readFileSync(TEST_INVENTORY_FILE);
                compiled = parseTestInventory(bytes.toString('utf8'));
                receipt.test_inventory_sha256 = hash(bytes);
                receipt.test_families = {};
                assert.deepEqual(compiled.orphan_outputs, [], 'Unmapped compiled test files: ' + compiled.orphan_outputs.join(', '));
            }
        }
        for (const check of checks) {
            if (check === 'actions') run(['tools/checks/actions.ts']);
            else if (check === 'docs') {
                const { checkDocs } = await import('./docs.ts');
                const changed = plan.changes.filter(item => item.category === 'documentation').map(item => item.path);
                const result = checkDocs(root, changed, checkGalleries);
                assert.deepEqual(result.errors, [], result.errors.join('\n'));
                git('diff', '--check', plan.base, plan.head, '--');
            } else if (check === 'assets') checkAssets(root, plan.changes.map(item => item.path), checkGalleries);
            else if (check === 'generation') { run(['dist/typescript/tools/generation/resources.js', '--check']); await runFamily(check); }
            else if (check === 'archive') run(['dist/typescript/tools/checks/archive.js']);
            else if (check === 'approval') {
                const { sourceStableApproval, assessApprovalRegistry } = await import('../release/approval.ts');
                const registry = assessApprovalRegistry(JSON.parse(fs.readFileSync('docs/releases/approvals/registry.json', 'utf8')));
                const entries = new Map(['docs/releases/approvals/registry.json', ...registry.approvals.map(item => item.path)].map(path => [path, fs.readFileSync(path)]));
                for (const registration of registry.approvals) sourceStableApproval(entries, registration.version);
            } else if (check === 'packaging') {
                const { removeTree } = await import('@fbincon/statusline-platform/remove-tree');
                const temporary = fs.mkdtempSync(join(tmpdir(), 'impact-install-'));
                try {
                    let packed: string;
                    if (plan.comparison_sha256) {
                        const { stageComparedPackage } = await import('./impact-comparison.ts');
                        const compared = await stageComparedPackage(plan, temporary, comparisonDirectory, artifact);
                        packed = compared.file;
                        receipt.package_sha256 = compared.sha256;
                    } else {
                        const { buildComparisonPackage } = await import('../build/impact-package.ts');
                        packed = artifact ?? buildComparisonPackage(plan.head, join(temporary, 'package'));
                        receipt.package_sha256 = hash(fs.readFileSync(packed));
                    }
                    const smokePath = join(temporary, 'smoke.json');
                    run(['dist/typescript/tools/acceptance/integration-smoke.js', '--artifact', resolve(packed), '--source', plan.head,
                        '--integration', plan.head, '--target', task.os, '--report', smokePath]);
                    const smoke = JSON.parse(fs.readFileSync(smokePath, 'utf8'));
                    assert.equal(smoke.status, 'pass');
                    assert.equal(smoke.source_commit, plan.head);
                    assert.equal(smoke.tarball_sha256, receipt.package_sha256, 'Install smoke tested different package bytes');
                } finally {
                    removeTree(temporary);
                    assert(!fs.existsSync(temporary), 'Scoped package fixture remained after cleanup');
                }
            } else if (check === 'native' || check === 'runtime' || check === 'agent-rows') {
                assert(task.host); const { claudeLaunch } = await import('@fbincon/statusline-platform/commands');
                const { checkModValidation, isolatedHostEnvironment, prepareModTypes, recordModHost } = await import(pathToFileURL(resolve('dist/typescript/tools/acceptance/mod-types.js')).href);
                const { removeTree } = await import('@fbincon/statusline-platform/remove-tree');
                const host = claudeLaunch('claude'), temporary = fs.mkdtempSync(join(tmpdir(), 'impact-host-'));
                try {
                    const env = isolatedHostEnvironment(environment, temporary), plugin = 'mods/statusline-' + check;
                    const version = spawnSync(host.executable, [...host.args, '--version'], { env, encoding: 'utf8', timeout: 10000 });
                    assert.equal(version.status, 0);
                    assert.equal(version.stdout.match(/\d+\.\d+\.\d+/u)?.[0], task.host, 'Scoped Mod host identity differs');
                    recordModHost(plugin, task.host);
                    const checkedJson: boolean = check !== 'agent-rows' && AGENT_ROW_HOSTS.some((version): boolean => version === task.host);
                    const validation = spawnSync(host.executable, [...host.args, 'plugin', 'validate', checkedJson ? '--json' : '--strict', plugin],
                        { env, encoding: 'utf8', timeout: 600000, maxBuffer: 8 * 1024 * 1024 });
                    assert.ifError(validation.error); assert.equal(validation.status, 0, validation.stderr + validation.stdout);
                    if (checkedJson) checkModValidation(validation.stdout, plugin, task.host);
                    if (receipt.kind === 'local-supplement' && check === 'native') {
                        const prefix = plugin + '/';
                        const expectedSource = Object.fromEntries([...tree(plan.head)]
                            .filter(([path]) => path.startsWith(prefix))
                            .map(([path, blob]) => [path.slice(prefix.length), hash(blob.bytes())]));
                        receipt.native_test_batches = await runLocalNativeTests({
                            source: plugin, temporary: join(temporary, 'native-tests'), host, env,
                        }, expectedSource, reportPath);
                    } else {
                        const result = spawnSync(host.executable, [...host.args, 'plugin', 'test', plugin],
                            { env, stdio: 'inherit', timeout: MOD_TEST_TIMEOUT_MS });
                        assert.ifError(result.error);
                        assert.equal(result.status, 0, 'Scoped Mod tests failed');
                    }
                    if (task.host !== '2.1.296') {
                        assert.equal(await prepareModTypes(plugin), task.host);
                        run(['node_modules/typescript/bin/tsc', '--noEmit', '--project', plugin + '/tsconfig.json']);
                    }
                } finally {
                    removeTree(temporary);
                    assert(!fs.existsSync(temporary), 'Scoped host fixture remained after cleanup');
                }
            } else await runFamily(check);
            receipt.checks.push(check);
        }
        receipt.status = 'pass';
    } catch (error) { receipt.error = error instanceof Error ? error.message : String(error); throw error; }
    finally {
        receipt.completed_at = new Date().toISOString(); fs.mkdirSync(dirname(reportPath), { recursive: true });
        fs.writeFileSync(reportPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    }
    return receipt;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: {
        plan: { type: 'string' }, task: { type: 'string' }, report: { type: 'string' }, artifact: { type: 'string' }, supplemental: { type: 'boolean' },
    } });
    assert(values.plan && values.task && values.report, 'Use ci:check -- --plan FILE --task ID --report FILE [--artifact TGZ] [--supplemental]');
    const planPath = resolve(values.plan);
    const check = values.supplemental ? runLocalSupplement : runScoped;
    await check(JSON.parse(fs.readFileSync(planPath, 'utf8')), values.task, resolve(values.report), values.artifact, planPath + '.package');
}
