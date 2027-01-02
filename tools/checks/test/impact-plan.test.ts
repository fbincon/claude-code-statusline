import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fsForMock, * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { npmEnvironment } from '../../build/files.js';
import { createImpactPlan, tasksFor, assertPlan, impactPolicy, localCheckList, scheduleMaintenance } from '../impact-plan.js';
import { DOCUMENT_CONTENT_PATHS } from '../impact-documentation.js';
import { emitted, productInputs, runtimeLock, canonical, hash, tree } from '../impact-content.js';
import { checkAssets, pngDimensions } from '../impact-assets.js';
import { validateScopedReceipt, maintenanceSourceKind } from '../impact-evidence.js';
import { assessImpactNeeds, selectImpact } from '../impact-workflow.js';
import { runLocalNativeTests, runLocalSupplement, runScoped, runScopedTestFiles, scopedTests } from '../impact-runner.js';
import { checkScopedSchedule, familyEnvelopeMs, scopedSourceFiles, scopedTaskBudget } from '../impact-budget.js';
import { partitionScopedTasks } from '../impact-schedule.js';
import { selectScopedFamily } from '../impact-selection.js';
import { productResponsibilities, runProductChecks, supplementPlan, validateProductChecks, type ProductCheckReceipt } from '../impact-product.js';

test('local check lists keep the complete plan and distinguish exact host requirements from available platforms', t => {
    const { git, write, commit } = repository(t);
    const base = git('rev-parse', 'HEAD');
    write('tools/checks/test/thing.test.ts', '// maintenance\n');
    const head = commit();
    const original = scheduleMaintenance(createImpactPlan(base, head));
    const cli = fileURLToPath(new URL('../impact-plan.js', import.meta.url));
    const output = JSON.parse(execFileSync(process.execPath, [cli,
        '--base', base, '--head', head, '--local', '--output', 'original.json'], { encoding: 'utf8' }));
    assert.deepEqual(output, localCheckList(original));
    assert.deepEqual(JSON.parse(fs.readFileSync('original.json', 'utf8')), original);
    fs.unlinkSync('original.json');
    assert.equal(output.automatic_project_jobs, 0);
    assert.equal(output.product_suite, null);
    assert.deepEqual(localCheckList(original, 'linux').tasks, [{ id: 'linux', checks: ['actions', 'checks'], supplemental: false }]);
    assert.deepEqual(localCheckList(original, 'darwin').other_systems, ['ubuntu-24.04', 'windows-2025']);
    assert.deepEqual(localCheckList(original, 'win32').tasks.map(task => task.id), ['windows']);

    const mixed = { ...original, route: 'product' as const, tasks: tasksFor(['actions', 'core', 'assets', 'native']) };
    const product = localCheckList(mixed, 'linux');
    assert.equal(product.product_suite, 'npm run check');
    assert.deepEqual(product.tasks[0], { id: 'linux', checks: ['assets'], supplemental: true });
    assert(product.tasks.some(task => task.requires_host === '2.1.332'));
    assert(product.tasks.every(task => task.supplemental && !task.checks.includes('core')));
    assert.equal(localCheckList({ ...original, route: 'product' }, 'linux').tasks.length, 0);
    for (const route of ['blocked', 'compare', 'maintenance'] as const) {
        const pending = localCheckList({ ...original, route, checks: ['packaging'] });
        assert.equal(pending.next, route === 'blocked' ? 'resolve-ownership' : 'compare-packages');
        assert.deepEqual(pending.tasks, []);
    }
    write('mods/statusline-native/lib/editor/main.ts', 'export const size = 12;\n');
    write('mods/statusline-native/lib/editor/footer.ts', 'export const size = 1;\n');
    write('mods/statusline-runtime/hooks/main.ts', 'export const enabled = true;\n');
    const direct = localCheckList(createImpactPlan(head, commit()), 'linux');
    assert.equal(direct.product_suite, 'npm run check');
    assert.deepEqual(direct.host_review, ['statusline-native', 'statusline-runtime']);
    assert.deepEqual(direct.tasks, []);
});

function repository(t: any) {
    const root = fs.mkdtempSync(join(tmpdir(), 'impact-test-')), previous = process.cwd();
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const write = (path: string, value: string) => { fs.mkdirSync(join(root, path, '..'), { recursive: true }); fs.writeFileSync(join(root, path), value); };
    git('init', '--initial-branch=main');
    write('tools/checks/impact-plan.ts', '// Trusted protocol fixture\n'); write('.node-version', '24.21.0\n');
    write('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries(['core', 'platform', 'cli', 'tui'].map(name => ['packages/' + name, { name, version: '0.0.0' }])) }));
    git('add', '.'); git('commit', '-m', 'baseline'); process.chdir(root);
    const commit = () => { git('add', '-A'); git('commit', '-m', 'change'); return git('rev-parse', 'HEAD'); };
    t.after(() => { process.chdir(previous); removeTree(root); assert(!fs.existsSync(root)); });
    return { root, git, write, commit };
}

test('impact planning discovers new workspaces and relocated test directories from the selected commit', t => {
    const { write, commit } = repository(t);
    write('tools/checks/impact-families.ts', '// Current source-based impact families\n');
    write('tools/checks/impact-schedule.ts', '// Current scheduling policy\n');
    const base = commit();
    const files = [
        'packages/renderer/integration/layout.test.ts',
        'packages/cli/integration/arguments.test.ts',
        'packages/renderer/integration/fixtures/layout.json',
    ];
    for (const path of files) write(path, path.endsWith('.json') ? '{}\n' : '// Current scoped test\n');
    const head = commit();
    const plan = scheduleMaintenance(createImpactPlan(base, head));
    assert.equal(plan.route, 'maintenance');
    assert.deepEqual(plan.unknown, []);
    assert.deepEqual(plan.changes.map(row => row.path), files.toSorted());
    assert.deepEqual(plan.checks, ['actions', 'cli', 'source']);
    assert.deepEqual(plan.tasks.map(task => task.checks), [
        ['actions', 'cli', 'source'], ['cli', 'source'], ['cli', 'source'],
    ]);
    assertPlan(plan);
});

test('impact planning uses declared workspace and referenced project files from both Git trees', t => {
    const { write, commit } = repository(t);
    write('tools/checks/impact-families.ts', '// Current source-based impact families\n');
    write('tools/checks/impact-schedule.ts', '// Current scheduling policy\n');
    write('package.json', JSON.stringify({ private: true, workspaces: ['packages/*'] }));
    write('tsconfig.json', '{"files": []}\n');
    const base = commit();
    write('package.json', JSON.stringify({ private: true, workspaces: { packages: ['packages/*', 'features/*', '!features/excluded'] } }));
    write('tsconfig.json', '{ "files": [], "references": [{ "path": "./features/renderer" }, { "path": "./packages/renderer/test" }] }\n');
    const manifest = 'features/renderer/package.json';
    const project = 'features/renderer/tsconfig.json';
    const nested = 'packages/renderer/test/tsconfig.json';
    const shared = 'compiler/profiles/layout.json';
    write(manifest, '{"name": "@fixture/renderer", "version": "1.0.0"}\n');
    write(project, '{ "extends": "../../compiler/profiles/layout.json", "files": ["integration/layout.test.ts"] }\n');
    write(shared, '{ "compilerOptions": { "strict": true } }\n');
    write(nested, '{"files": []}\n');
    write('features/renderer/integration/layout.test.ts', '// Test in a declared workspace\n');
    write('features/renderer/src/layout.ts', 'export const size = 2;\n');
    const head = commit();
    const added = createImpactPlan(base, head);
    assert.equal(added.route, 'compare');
    assert.deepEqual(added.checks, ['actions', 'build', 'packaging', 'source']);
    for (const path of [manifest, project, nested, shared, 'features/renderer/src/layout.ts']) {
        assert.equal(added.changes.find(row => row.path === path)?.category, 'build');
    }
    fs.unlinkSync(project);
    write('tsconfig.json', '{ "files": [], "references": [{ "path": "./packages/renderer/test" }] }\n');
    assert.equal(createImpactPlan(head, commit()).changes.find(row => row.path === project)?.category, 'build');

    write('features/excluded/package.json', '{ "name": "@fixture/excluded" }\n');
    write('features/renderer/tsconfig.unreferenced.json', '{"files": []}\n');
    const blocked = createImpactPlan(head, commit());
    assert.equal(blocked.route, 'blocked');
    assert.deepEqual(blocked.unknown, ['features/excluded/package.json', 'features/renderer/tsconfig.unreferenced.json']);
});

test('impact planning retains a mechanically verifiable scope when a family loses its last test', t => {
    const { write, commit } = repository(t);
    write('tools/checks/impact-families.ts', '// Current source-based impact families\n');
    write('tools/checks/impact-schedule.ts', '// Current scheduling policy\n');
    const before = 'packages/cli/test/one.test.ts';
    const after = 'packages/renderer/integration/layout.test.ts';
    write(before, '// Current scoped test\n');
    const base = commit();
    fs.unlinkSync(before);
    write(after, '// Current scoped test\n');
    const head = commit();
    const plan = scheduleMaintenance(createImpactPlan(base, head));
    assert.equal(plan.route, 'maintenance');
    assert.deepEqual(plan.checks, ['actions', 'cli', 'source']);
    assertPlan(plan);
    assert(plan.tasks.every(task => task.checks.some(check => check === 'cli') && task.checks.map(String).includes('source')));
});

test('compiled scope follows emitted paths and rejects shared omissions and stale family entries', () => {
    const first = 'packages/renderer/integration/layout.test.ts';
    const second = 'packages/renderer/integration/renderer.test.ts';
    const cli = 'packages/cli/spec/arguments.test.ts';
    const task = tasksFor(['source'])[0]!;
    const files = { head: [first, second, cli], base: [] };
    const rows = [
        { source: second, output: 'compiled/renderer/suite/renderer.test.js', groups: ['source', 'impact:source'] },
        { source: first, output: 'compiled/renderer/suite/layout.test.js', groups: ['source', 'impact:source'] },
        { source: cli, output: 'packages/cli/dist/spec/arguments.test.js', groups: ['source', 'impact:cli'] },
    ];
    const selected = selectScopedFamily(task, 'source', files, rows);
    assert.deepEqual(selected.files, rows.slice(0, 2).map(row => row.output).sort());
    assert.deepEqual(selected.evidence, { status: 'executed', file_count: 2, selection_sha256: hash(canonical([
        [first, rows[1]!.output], [second, rows[0]!.output],
    ])) });
    const sliced = selectScopedFamily({ ...task, file_range: { offset: 1, count: 1 } }, 'source', files, rows);
    assert.deepEqual(sliced.files, [rows[0]!.output]);
    assert.throws(() => selectScopedFamily(task, 'source', files, rows.slice(1)), /differs from the planned source/u);
    assert.throws(() => selectScopedFamily(task, 'source', { head: [first], base: [] }, rows), /differs from the planned source/u);

    const deletion = { head: [cli], base: [first, second] };
    const removed = selectScopedFamily(task, 'source', deletion, [rows[2]!]);
    assert.deepEqual(removed, { files: [], evidence: {
        status: 'removed', file_count: 0, selection_sha256: hash('[]'), removed_sources: [first, second],
    } });
    assert.throws(() => selectScopedFamily(task, 'source', deletion, rows), /differs from the planned source/u);
    assert.throws(() => selectScopedFamily(task, 'source', { head: [cli], base: [] }, [rows[2]!]), /Empty scoped test family/u);
});

test('one large versioned test family splits into disjoint feasible source ranges', () => {
    const head = Array.from({ length: 4500 }, (_, index) => 'packages/renderer/test/file-' + index + '.test.ts');
    const files = { head, base: [] };
    const original = tasksFor(['docs', 'source'])[0]!;
    const tasks = partitionScopedTasks([original], files);
    assert.equal(tasks.length, 3);
    assert.deepEqual(tasks.map(task => task.id), ['linux', 'linux-2', 'linux-3']);
    assert.deepEqual(tasks[0]?.checks, ['docs']);
    const shards = tasks.slice(1);
    assert(shards.every(task => JSON.stringify(task.checks) === '["source"]'));
    assert.equal(shards[0]?.file_range?.offset, 0);
    assert.equal(shards[1]?.file_range?.offset, shards[0]?.file_range?.count);
    assert.equal(shards.reduce((count, task) => count + (task.file_range?.count ?? 0), 0), head.length);
    for (const task of tasks) scopedTaskBudget(task, files);
});

test('a scheduled local package comparison starts both isolated builds and drains after either fails', { timeout: 30_000 }, async t => {
    const { git, write, commit } = repository(t);
    const base = git('rev-parse', 'HEAD');
    write('tools/build/fixture.ts', '// Trigger a package comparison.\n');
    const head = commit();
    write('fixture-npm.mjs', `
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const { commit } = JSON.parse(fs.readFileSync('.candidate-source.json', 'utf8'));
const fixture = process.env.COMPARISON_FIXTURE_DIRECTORY;
const cache = process.env.npm_config_cache;
assert.deepEqual(process.argv.slice(2), ['ci', '--cache', cache, '--ignore-scripts', '--no-audit', '--no-fund']);
assert.equal(basename(cache), 'cache');
assert.equal(fs.realpathSync(dirname(cache)), fs.realpathSync(dirname(process.cwd())));
assert(!fs.existsSync(cache));
const info = join(fixture, commit + '.json');
fs.writeFileSync(info + '.tmp', JSON.stringify({ checkout: process.cwd(), cache }));
fs.renameSync(info + '.tmp', info);
const release = join(fixture, commit === process.env.COMPARISON_FIXTURE_BASE ? process.env.COMPARISON_FIXTURE_HEAD + '.json' : 'release-head');
const deadline = Date.now() + 15_000;
while (!fs.existsSync(release) && Date.now() < deadline) await delay(10);
assert(fs.existsSync(release), 'Comparison build did not overlap its sibling');
assert(fs.existsSync('.candidate-source.json'), 'Source removed before the comparison build finished');
console.error('Fixture comparison build failed for ' + commit);
process.exitCode = 1;
`);
    const output = join(process.cwd(), 'comparison-plan.json');
    const directory = output + '.package';
    const release = join(process.cwd(), 'release-head');
    const cli = fileURLToPath(new URL('../impact-plan.js', import.meta.url));
    const env = npmEnvironment({ npm_execpath: join(process.cwd(), 'fixture-npm.mjs'),
        STATUSLINE_CI_GRANT: join(process.cwd(), 'assumed-workers'), STATUSLINE_TEST_WORKERS: '2',
        COMPARISON_FIXTURE_BASE: base, COMPARISON_FIXTURE_HEAD: head, COMPARISON_FIXTURE_DIRECTORY: process.cwd(),
    });
    const child = execFile(process.execPath, [cli, '--base', base, '--head', head, '--compare', '--local',
        '--output', output], { env, timeout: 25_000 });
    const done = new Promise<number | null>(resolve => child.once('close', resolve));
    let stderr = '';
    child.stderr?.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    async function waitFor(condition: () => boolean) {
        const deadline = Date.now() + 8000;
        while (!condition() && child.exitCode === null && Date.now() < deadline) await delay(10);
        assert(condition(), stderr);
    }
    try {
        await waitFor(() => [base, head].every(revision => fs.existsSync(revision + '.json')));
        const read = (revision: string) => JSON.parse(fs.readFileSync(revision + '.json', 'utf8')) as { checkout: string; cache: string };
        const baseBuild = read(base), headBuild = read(head);
        assert.notEqual(baseBuild.checkout, headBuild.checkout);
        assert.notEqual(baseBuild.cache, headBuild.cache);
        await waitFor(() => !fs.existsSync(baseBuild.checkout));
        assert.equal(child.exitCode, null);
        assert(fs.existsSync(headBuild.checkout));
        fs.writeFileSync(release, '');
        assert.equal(await done, 1);
        assert.match(stderr, /Comparison package build failed/u);
        assert(stderr.includes('Fixture comparison build failed for ' + base));
        assert(stderr.includes('Fixture comparison build failed for ' + head));
        assert(!fs.existsSync(headBuild.checkout));
        assert(!fs.existsSync(output));
        assert(!fs.existsSync(join(directory, 'comparison.json')));
    } finally {
        fs.writeFileSync(release, '');
        await done;
    }
});

test('source-backed documentation selects its consuming checks on additions, deletions and renames', t => {
    const { git, write, commit } = repository(t);
    write('tools/checks/impact-documentation.ts', '// Source-backed documentation suite registration\n'); commit();
    for (const path of DOCUMENT_CONTENT_PATHS) {
        const base = git('rev-parse', 'HEAD'); write(path, '# Current guide');
        const plan = createImpactPlan(base, commit());
        assert.equal(plan.route, 'maintenance'); assert.deepEqual(plan.checks, ['actions', 'checks', 'docs']);
        // The accepted first parent's verifier compares per-file reasons exactly.
        // The introduction PR already selects checks through its tool changes;
        // preserve its existing documentation reason for independent promotion.
        assert.deepEqual(plan.changes, [{ path, category: 'documentation', reason: 'Maintained documentation or community template' }]);
        assert.deepEqual(plan.tasks.map(task => [task.id, task.checks]), [
            ['linux', ['actions', 'checks', 'docs']], ['windows', ['checks']], ['macos', ['checks']],
        ]);
    }
    let base = git('rev-parse', 'HEAD');
    git('mv', 'docs/EXTENSIONS.md', 'docs/moved.md');
    assert.deepEqual(createImpactPlan(base, commit()).checks, ['actions', 'checks', 'docs']);
    base = git('rev-parse', 'HEAD'); git('rm', 'docs/EXTENSIONS.zh-CN.md');
    assert.deepEqual(createImpactPlan(base, commit()).checks, ['actions', 'checks', 'docs']);
    base = git('rev-parse', 'HEAD'); write('docs/development/history/unrelated.md', '# Historical record');
    assert.deepEqual(createImpactPlan(base, commit()).checks, ['actions', 'docs']);
    base = git('rev-parse', 'HEAD'); write('tools/checks/impact-documentation.ts', 'export const DOCUMENT_CONTENT_PATHS = [];');
    const head = commit(); assert.notEqual(impactPolicy(base), impactPolicy(head), 'Consumed page registration is a policy input');
});
test('a product and screenshot change must execute assets on the actual immutable bytes', t => {
    const png = fs.readFileSync('docs/images/draft-history-reuse/native-draft-history.png');
    const another = fs.readFileSync('docs/images/typescript/v3.16.0/native/fr/settings.png');
    const {git, write, commit} = repository(t), base = git('rev-parse','HEAD');
    write('packages/core/src/render.ts','export const sample = 1;\n');
    const folder = 'docs/images/example', image = folder + '/sample.png', manifest = 'docs/images/capture.json';
    const capture = (sha: string) => JSON.stringify({captures:[{file:'example/sample.png',png_sha256:sha}]});
    write(manifest,capture(hash(png))); fs.mkdirSync(folder); fs.writeFileSync(image,png);
    const source = (head: string) => ({source_commit:head,tree:git('rev-parse',head + '^{tree}'),event:'pull_request',
        pr:{base,head,base_ref:'main',number:190,draft:false},run_id:44,attempt:1});
    const good = source(commit()), impact = createImpactPlan(base,good.source_commit);
    assert.equal(impact.route,'product'); assert.deepEqual(productResponsibilities(impact.checks),{covered:['actions','docs'],additional:['assets']});
    const plan = supplementPlan(good); assert.deepEqual(plan.checks,['assets']);
    const inputs_sha256 = runProductChecks(good.source_commit,plan);
    const receipt: ProductCheckReceipt = {schema_version:1,kind:'supplemental-product-checks',status:'pass',commit:good.source_commit,tree:good.tree,
        plan,inputs_sha256,run_id:44,attempt:1,job:'Complete candidate evidence',job_id:13,started_at:new Date().toISOString(),completed_at:new Date().toISOString()};
    validateProductChecks({...good,product_checks:receipt});
    assert.throws(() => validateProductChecks(good),/Missing original supplemental/);
    assert.throws(() => validateProductChecks({...good,product_checks:{...receipt,plan:{...plan,checks:[]}}}),/omitted/);
    assert.throws(() => validateProductChecks({...good,product_checks:{...receipt,attempt:2}}));
    write(manifest,capture('f'.repeat(64))); const wrongHash = source(commit());
    assert.throws(() => runProductChecks(wrongHash.source_commit,supplementPlan(wrongHash)),/Capture digest/);
    write(manifest,capture(hash(png))); write(folder + '/new.png','broken PNG'); const corrupt = source(commit());
    assert.throws(() => runProductChecks(corrupt.source_commit,supplementPlan(corrupt)),/PNG/);
    validateProductChecks({...good,product_checks:receipt}); // The checkout now contains both a later change and an invalid image.
    fs.unlinkSync(folder + '/new.png'); fs.writeFileSync(image,another); const changedImage = source(commit());
    changedImage.pr.base = good.source_commit;
    const images = supplementPlan(changedImage);
    assert.deepEqual(images.paths,[image]);
    assert.throws(() => runProductChecks(changedImage.source_commit,images), /Capture digest/);
});
test('maintenance categories form a union; product source and bundled instructions keep full acceptance', t => {
    const { git, write, commit } = repository(t);
    for (const [path, content, route, check] of [
        ['docs/new.md', '# Documentation', 'maintenance', 'docs'],
        ['docs/images/example.png', 'pixel fixture', 'maintenance', 'assets'],
        ['mods/statusline-native/README.md', '# Mod guide', 'maintenance', 'docs'],
        ['packages/core/test/new.test.ts', 'test fixture', 'maintenance', 'core'],
        ['packages/cli/test/storage-inventory.test.ts', 'test fixture', 'maintenance', 'cli'],
        ['tools/checks/installation-coverage.ts', 'export {};', 'maintenance', 'checks'],
        ['tools/benchmarks/new.ts', 'tool fixture', 'maintenance', 'benchmarks'],
        ['.github/workflows/new.yml', 'name: fixture', 'maintenance', 'checks'],
        ['docs/releases/approvals/v9.0.0.json', '{}', 'maintenance', 'approval'],
        ['.github/pull_request_template.md', '## Purpose / 目的', 'maintenance', 'docs'],
        ['.github/ISSUE_TEMPLATE/feature_request.yml', 'name: Feature', 'maintenance', 'docs'],
        ['.github/ISSUE_TEMPLATE/feedback.yaml', 'name: Feedback', 'maintenance', 'docs'],
        ['packages/cli/resources/statusline-configure/SKILL.md', 'Run the command', 'product', 'actions'],
        ['packages/cli/src/recovery/inventory.ts', 'export const storageInventory = () => [];', 'product', 'actions'],
        ['packages/tui/src/state.ts', 'export const state = 1;', 'product', 'actions'],
    ]) {
        const base = git('rev-parse', 'HEAD'); write(path!, content!); const plan = createImpactPlan(base, commit());
        assert.equal(plan.route, route, path); assert(plan.checks.includes(check as any), path);
    }
    const base = git('rev-parse', 'HEAD'); write('docs/mixed.md', '# Mixed'); write('tools/checks/new.ts', 'export {};');
    const mixed = createImpactPlan(base, commit()); assert.equal(mixed.route, 'maintenance'); assert(mixed.checks.includes('docs') && mixed.checks.includes('checks'));
    const nestedBase = git('rev-parse', 'HEAD'); write('.github/ISSUE_TEMPLATE/nested/feature.yml', 'name: Nested'); const nested = createImpactPlan(nestedBase, commit());
    assert.equal(nested.route, 'maintenance'); assert(nested.checks.includes('checks') && !nested.checks.includes('docs'), 'nested Issue form must remain policy, not documentation');
});
test('unknown files and executable renames do not hide behind documentation extensions', t => {
    const { git, write, commit } = repository(t);
    let base = git('rev-parse', 'HEAD'); write('unregistered/input.bin', 'unknown'); const unknown = createImpactPlan(base, commit());
    assert.equal(unknown.route, 'blocked'); assert.deepEqual(unknown.unknown, ['unregistered/input.bin']);
    write('packages/cli/src/move.ts', 'export const execute = true;'); commit(); base = git('rev-parse', 'HEAD');
    write('docs/README.md', '# Fixture'); git('mv', 'packages/cli/src/move.ts', 'docs/moved.md'); assert.equal(createImpactPlan(base, commit()).route, 'product');
    assert.throws(() => createImpactPlan('0'.repeat(40), base));
});
test('language lifecycle inputs require all consuming checks and actual package comparison', t => {
    const { git, write, commit } = repository(t), base = git('rev-parse', 'HEAD');
    write('tools/generation/i18n/data/accepted/ja.json', '{}');
    const plan = createImpactPlan(base, commit()); assert.equal(plan.route, 'compare'); assert.deepEqual(plan.unknown, []);
    for (const check of ['generation', 'checks', 'release', 'core', 'tui', 'native', 'packaging']) assert(plan.checks.includes(check as any));
});
test('presentation-only package checks require the same comparison as the local preview', async t => {
    const { write, commit } = repository(t);
    const path = 'packages/core/resources/i18n/locales/en.json';
    write(path, '{"label":"first"}');
    const base = commit();
    write(path, '{"label":"second"}');
    const plan = scheduleMaintenance(createImpactPlan(base, commit()));
    assert.equal(plan.route, 'maintenance');
    assert.equal(localCheckList(plan).next, 'compare-packages');
    await assert.rejects(runScoped(plan, 'linux', 'not-issued.json'), /ci:plan --compare/u);
    assert(!fs.existsSync('not-issued.json'));
});

test('translation values and theme slots are scoped but keys, placeholders and executable operations are core', t => {
    const { git, write, commit } = repository(t), path = 'packages/core/resources/i18n/locales/en.json';
    write(path, '{"hello":"Hello {name}"}'); commit();
    let base = git('rev-parse', 'HEAD'); write(path, '{"hello":"Welcome {name}"}');
    assert.equal(createImpactPlan(base, commit()).route, 'maintenance');
    base = git('rev-parse', 'HEAD'); write(path, '{"hello":"Welcome {other}"}'); assert.equal(createImpactPlan(base, commit()).route, 'product');
    const theme = 'packages/core/src/editor/themes.ts'; write(theme, 'export const theme = {foreground:["#123456"], warning:"#334455"};'); commit();
    base = git('rev-parse', 'HEAD'); write(theme, 'export const theme = {foreground:["#abcdef"], warning:"#445566"};');
    assert.equal(createImpactPlan(base, commit()).route, 'maintenance');
    base = git('rev-parse', 'HEAD'); write(theme, 'export const theme = {foreground:[danger()], warning:"#445566"};');
    assert.equal(createImpactPlan(base, commit()).route, 'product');
});
test('comment and type changes require package comparison; runtime expressions do not normalize away', () => {
    assert.equal(emitted('export const answer: number = 42; // note'), emitted('/* new */ export const answer = 42;'));
    assert.notEqual(emitted('export const answer = 41;'), emitted('export const answer = 42;'));
    assert.notEqual(emitted('export const VERSION = "3.13.0";', false, true), emitted('export const VERSION = compute();', false, true));
});
test('human help literal values are scoped while command selection and expressions stay bound', t => {
    const { git, write, commit } = repository(t), path = 'packages/cli/src/help.ts';
    const source = 'export function helpText(command: string) { const lines = ["Usage: old"]; if (command === "config") lines.push("Old help"); return lines.join("\\n"); }';
    write(path, source); commit(); let base = git('rev-parse', 'HEAD');
    write(path, source.replace('Usage: old', 'Usage: new').replace('Old help', 'New help'));
    assert.equal(createImpactPlan(base, commit()).route, 'maintenance');
    base = git('rev-parse', 'HEAD'); write(path, source.replace('command === "config"', 'command === "install"'));
    assert.equal(createImpactPlan(base, commit()).route, 'product');
});
test('help normalization cannot hide control expressions, lookup keys or call arguments inside output construction', () => {
    const help = (source: string) => emitted(source, false, false, 'help.ts', true);
    const examples = [
        'const lines = [command === "before" ? "yes" : "no"];',
        'const lines = [t("before", language)];',
        'const lines = [commands["before"]];',
        'lines.push(format("before"));',
        'const COMMANDS = { config: "before" };',
        'const lines = ["\\u001bbefore"];',
    ];
    for (const source of examples) assert.notEqual(help(source), help(source.replace('before', 'after')), source);
    assert.equal(help('const lines = [enabled ? "Before" + t("fixed", language) : "Other"];'),
        help('const lines = [enabled ? "After" + t("fixed", language) : "Else"];'));
});
test('workspace descriptions need package comparison while entrypoints remain product behavior', t => {
    const { git, write, commit } = repository(t), path = 'packages/core/package.json';
    write(path, '{"name":"@fbincon/statusline-core","description":"Before","exports":"./src/index.js"}'); commit(); let base = git('rev-parse', 'HEAD');
    write(path, '{"name":"@fbincon/statusline-core","description":"After","exports":"./src/index.js"}'); assert.equal(createImpactPlan(base, commit()).route, 'compare');
    base = git('rev-parse', 'HEAD'); write(path, '{"name":"@fbincon/statusline-core","description":"After","exports":"./other.js"}'); assert.equal(createImpactPlan(base, commit()).route, 'product');
});
test('production import ownership wins over test paths and generated fixtures always check generation', t => {
    const { git, write, commit } = repository(t);
    write('packages/core/src/value.ts', 'export { value } from "../test/shared.js";'); write('packages/core/test/shared.ts', 'export const value = 1;'); commit();
    let base = git('rev-parse', 'HEAD'); write('packages/core/test/shared.ts', 'export const value = 2;');
    const dependency = createImpactPlan(base, commit()); assert.equal(dependency.route, 'compare'); assert(dependency.checks.includes('packaging') && dependency.checks.includes('core'));
    base = git('rev-parse', 'HEAD'); write('mods/statusline-native/tests/generated-fixture.ts', '// Generated by tools/generation/resources.ts; do not edit.\nexport const cases = [];');
    const generated = createImpactPlan(base, commit()); assert.equal(generated.route, 'maintenance'); assert(generated.checks.includes('native') && generated.checks.includes('generation'));
});
test('a non-reused batched main push checks the entire actual push range, including earlier core changes', async t => {
    const { git, write, commit, root } = repository(t);
    write('packages/core/src/value.ts', 'export const value = 1;'); const base = commit();
    write('packages/core/src/value.ts', 'export const value = 2;'); commit(); write('docs/last.md', '# Last commit'); const head = commit();
    const keys = ['CI_EVENT', 'CI_BASE', 'CI_REF_NAME', 'GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY'] as const;
    const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
        process.env.CI_EVENT = 'push'; process.env.CI_BASE = base; process.env.CI_REF_NAME = 'main'; delete process.env.GITHUB_OUTPUT; delete process.env.GITHUB_STEP_SUMMARY;
        const selection = await selectImpact(join(root, 'selection'));
        assert.equal(selection.plan.base, base); assert.equal(selection.plan.head, head); assert.equal(selection.plan.route, 'product');
        assert(selection.plan.changes.some(change => change.path === 'packages/core/src/value.ts' && change.category === 'product'));
    } finally { for (const key of keys) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
});
test('runtime closure includes dependencies mislabeled dev and ignores unrelated development packages', () => {
    const lock: any = { lockfileVersion: 3, packages: Object.fromEntries(['core', 'platform', 'cli', 'tui'].map(name => ['packages/' + name, { version: '0.0.0', dependencies: { runtime: '1.0.0' } }])) };
    lock.packages['node_modules/runtime'] = { version: '1.0.0', integrity: 'sha512-fixture', dev: true };
    lock.packages['node_modules/compiler'] = { version: '1.0.0', dev: true };
    const before = runtimeLock(Buffer.from(JSON.stringify(lock))); lock.packages['node_modules/compiler'].version = '2.0.0';
    assert.equal(runtimeLock(Buffer.from(JSON.stringify(lock))), before);
    lock.packages['node_modules/runtime'].integrity = 'sha512-changed'; assert.notEqual(runtimeLock(Buffer.from(JSON.stringify(lock))), before);
    delete lock.packages['node_modules/runtime']; assert.throws(() => runtimeLock(Buffer.from(JSON.stringify(lock))));
});
test('runtime peers stay in the closure and missing maintenance evidence never falls back to fresh main checks', () => {
    const lock: any = { lockfileVersion: 3, packages: Object.fromEntries(['core', 'platform', 'cli', 'tui'].map(name => ['packages/' + name, { version: '0.0.0', peerDependencies: { peer: '*' } }])) };
    lock.packages['node_modules/peer'] = { version: '1.0.0', integrity: 'sha512-one', dev: true };
    const first = runtimeLock(Buffer.from(JSON.stringify(lock))); lock.packages['node_modules/peer'].integrity = 'sha512-two';
    assert.notEqual(runtimeLock(Buffer.from(JSON.stringify(lock))), first);
    assert.equal(maintenanceSourceKind([{ name: 'ts06-acceptance' }]), 'complete');
    assert.equal(maintenanceSourceKind([{ name: 'ci-maintenance' }]), 'maintenance');
    assert.throws(() => maintenanceSourceKind([])); assert.throws(() => maintenanceSourceKind([{ name: 'ci-impact-plan' }, { name: 'ts06-acceptance' }]));
});
test('product identity excludes maintenance source but binds code, instruction resources and runtime dependencies', t => {
    const { git, write, commit } = repository(t); write('packages/core/src/example.ts', 'export const value = 1;'); commit();
    const base = git('rev-parse', 'HEAD'), before = productInputs(base);
    write('tools/checks/impact-plan.ts', '// Changed validator\n'); write('docs/new.md', '# Notes');
    assert.equal(productInputs(commit()), before);
    write('packages/core/src/example.ts', 'export const value = 2;'); assert.notEqual(productInputs(commit()), before);
});
test('planned targets retain platform and host responsibilities without scheduling unrelated product matrices', () => {
    assert.deepEqual(tasksFor(['docs']).map(task => task.id), ['linux']);
    assert.equal(tasksFor(['checks']).length, 3); assert.equal(tasksFor(['native']).length, 22);
    assert.equal(tasksFor(['runtime']).length, 18);
    assert.deepEqual(tasksFor(['agent-rows']).map(task => task.id), ['ubuntu-24.04', 'windows-2025', 'macos-15']
        .flatMap(os => [os + '-2.1.326', os + '-2.1.332']));
    assert.equal(tasksFor(['native'], false).length, 16);
    assert.equal(tasksFor(['agent-rows'], false).length, 0);
    assert(scopedTests('checks').some(path => path.endsWith('ci-trust.test.js')));
});
test('each scoped test file owns a fresh deadline and any failed file keeps the family failed', async t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'scoped-files-'));
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    const files = ['one.test.cjs', 'two.test.cjs'].map(name => join(root, name));
    const order = join(root, 'order'), env = { ...process.env };
    // This regression starts its own real Node test runs from inside node:test.
    delete env.NODE_TEST_CONTEXT;
    for (const [i, file] of files.entries()) fs.writeFileSync(file,
        `require('node:test')('file ${i}', () => {
            require('node:assert/strict').equal(process.env.TS05_PHASE_EVENTS, undefined);
            require('node:fs').appendFileSync(${JSON.stringify(order)}, '${i}');
        });`);
    const pass = join(root, 'pass');
    await runScopedTestFiles(files, pass, env);
    const receipt = JSON.parse(fs.readFileSync(pass + '.phases.json', 'utf8'));
    assert.equal(receipt.status, 'pass'); assert.equal(receipt.promotable, false);
    assert.deepEqual(receipt.phases, files.map(name => ({ name, budgetMs: 900_000 })));
    assert.equal(receipt.budget_ms, familyEnvelopeMs(files.length));
    assert.equal(fs.readFileSync(order, 'utf8'), '01');

    fs.appendFileSync(files[0]!, "\nrequire('node:test')('deliberate scoped failure',()=>{throw Error('scoped assertion')});");
    const fail = join(root, 'fail');
    await assert.rejects(runScopedTestFiles(files, fail, env), /one\.test\.cjs/);
    const rejected = JSON.parse(fs.readFileSync(fail + '.phases.json', 'utf8'));
    assert.equal(rejected.status, 'fail');
    assert(rejected.events.some((row: any) => row.name === files[0] && row.event === 'fail'));
    assert.equal(fs.readFileSync(order, 'utf8'), '0101', 'Later selected files still execute after an ordinary assertion failure');
});
test('scheduling budgets use the selected Git source inventory and reject an infeasible hosted task', () => {
    const files = Array.from({ length: 57 }, (_, i) => 'packages/cli/test/test-' + i + '.test.ts');
    const task = tasksFor(['cli', 'docs']).find(row => row.id === 'linux')!;
    assert.equal(scopedSourceFiles('cli', files).length, 57);
    assert.equal(scopedSourceFiles('migration', ['tools/migration/ts-04/test/installed.test.ts']).length, 0);
    assert.equal(scopedTaskBudget(task, files), 25 * 60_000 + 15 * 60_000 + 15 * 60_000 + familyEnvelopeMs(57));
    const oversized = Array.from({ length: 4500 }, (_, i) => 'packages/cli/test/large-' + i + '.test.ts');
    assert.throws(() => scopedTaskBudget(task, oversized), /partition the task/);
    assert.throws(() => partitionScopedTasks([task], oversized), /partition the task/);
});
test('oversized package-sensitive plans split complete checks while historical tasks keep their identities', t => {
    const { write, commit } = repository(t);
    for (const path of ['packages/cli', 'packages/core', 'packages/tui', 'tools/build', 'tools/checks', 'tools/generation', 'tools/release'])
        write(path + '/test/sample.test.ts', '// Existing scoped tests');
    const base = commit();
    write('docs/new.md', '# Language update');
    write('packages/cli/test/sample.test.ts', '// Regional regressions');
    write('tools/generation/i18n/data/fixture.json', '{}');
    const originalHead = commit();
    const original = createImpactPlan(base, originalHead);
    assert.equal(original.route, 'compare');
    assert.deepEqual(original.tasks, tasksFor(original.checks, false));
    assert.throws(() => scopedTaskBudget(original.tasks[0]!, [...tree(originalHead).keys()]), /partition the task/);
    const comparison = { route: 'maintenance' as const, comparison_sha256: 'a'.repeat(64) };
    assertPlan({ ...original, ...comparison });

    write('tools/checks/impact-schedule.ts', '// Partition scheduling policy');
    const head = commit();
    const plan = createImpactPlan(base, head);
    assert.equal(plan.route, 'compare');
    assert.deepEqual(plan.checks, original.checks);
    const [linux, ...otherTasks] = original.tasks;
    assert.deepEqual(plan.tasks, original.tasks);
    const resolved = scheduleMaintenance({ ...plan, ...comparison });
    assert.deepEqual(resolved.tasks, [
        { ...linux!, checks: linux!.checks.slice(0, -1) },
        { ...linux!, id: 'linux-2', checks: ['tui'] },
        ...otherTasks,
    ]);
    checkScopedSchedule(resolved, [...tree(head).keys()]);
    assertPlan(resolved);
    assert.throws(() => assertPlan({ ...resolved, tasks: original.tasks }));
    assert.throws(() => assertPlan({ ...resolved, tasks: resolved.tasks.filter(task => task.id !== 'linux-2') }));
});
test('an oversized check family is admitted only after package comparison selects maintenance', t => {
    const { write, commit } = repository(t);
    write('tools/checks/impact-schedule.ts', '// Scheduling policy');
    write('tools/generation/test/generation.test.ts', '// Generation family');
    for (let i = 0; i < 3600; i++) write('tools/build/test/case-' + i + '.test.ts', '// Build family');
    write('tools/build/pack.ts', 'export const payload = 1;');
    const base = commit();
    write('tools/build/pack.ts', 'export const payload = 2;');
    const plan = createImpactPlan(base, commit());
    assert.equal(plan.route, 'compare');
    assert.deepEqual(scheduleMaintenance(plan), plan);
    assert.throws(() => assertPlan(plan), /Unresolved impact plan/);

    const comparison_sha256 = 'a'.repeat(64);
    const product = scheduleMaintenance({ ...plan, route: 'product', comparison_sha256 });
    assert.deepEqual(product.tasks, plan.tasks);
    assertPlan(product);
    const maintenance = { ...plan, route: 'maintenance' as const, comparison_sha256 };
    assert.throws(() => scheduleMaintenance(maintenance), /Scoped task linux-2 needs 372 minutes/);
    assert.throws(() => assertPlan(maintenance), /partition the task/);
});
test('scoped receipt cannot substitute another commit, task, plan, result or execution', t => {
    const { git, write, commit } = repository(t), base = git('rev-parse', 'HEAD'); write('docs/test.md', '# Text');
    const plan = createImpactPlan(base, commit()); assertPlan(plan);
    const receipt: any = { schema_version: 1, kind: 'scoped-checks', status: 'pass', commit: plan.head, plan_sha256: hash(canonical(plan)), task: plan.tasks[0], checks: plan.tasks[0]!.checks,
        node: 'v24.21.0', platform: 'linux', started_at: '2026-01-01T00:00:00Z', completed_at: '2026-01-01T00:01:00Z', execution: { run_id: '12', attempt: '1', job: 'scoped' } };
    validateScopedReceipt(receipt, plan, 'linux', 12);
    for (const [key, value] of [['status', 'fail'], ['commit', base], ['plan_sha256', 'a'.repeat(64)], ['checks', []], ['platform', 'win32']])
        assert.throws(() => validateScopedReceipt({ ...receipt, [key as string]: value }, plan, 'linux', 12));
    assert.throws(() => validateScopedReceipt(receipt, plan, 'missing', 12));
    assert.throws(() => validateScopedReceipt(receipt, plan, 'linux', 13));
});

test('versioned scoped receipts require family evidence for the selected Git source', t => {
    const { write, commit } = repository(t);
    write('tools/checks/impact-families.ts', '// Current source-based impact families\n');
    write('tools/checks/impact-schedule.ts', '// Current scheduling policy\n');
    const source = 'packages/renderer/integration/layout.test.ts';
    write(source, '// Current scoped test\n');
    const base = commit();
    fs.unlinkSync(source);
    const plan = scheduleMaintenance(createImpactPlan(base, commit()));
    const task = plan.tasks[0]!;
    const receipt = {
        schema_version: 1 as const, kind: 'scoped-checks' as const, status: 'pass' as const,
        commit: plan.head, plan_sha256: hash(canonical(plan)), task, checks: task.checks,
        node: 'v24.21.0', platform: 'linux', started_at: '2026-01-01T00:00:00Z', completed_at: '2026-01-01T00:00:01Z',
        execution: { run_id: '12', attempt: '1', job: 'scoped' },
        test_inventory_sha256: 'e'.repeat(64), test_families: {
            source: { status: 'removed' as const, file_count: 0, selection_sha256: hash('[]'), removed_sources: [source] },
        },
    };
    validateScopedReceipt(receipt, plan, task.id, 12);
    assert.throws(() => validateScopedReceipt({ ...receipt, test_families: {} }, plan, task.id, 12), /Missing scoped test family evidence/u);
    const wrong = { ...receipt.test_families.source, removed_sources: ['packages/renderer/test/other.test.ts'] };
    assert.throws(() => validateScopedReceipt({ ...receipt, test_families: { source: wrong } }, plan, task.id, 12));
});
test('maintenance aggregate fails closed on skipped checks, failed scope, draft or unexpected product jobs', () => {
    const needs: any = { scope: { result: 'success', outputs: { route: 'maintenance', draft: 'false', impact_reused: 'false' } }, scoped: { result: 'success' }, maintenance: { result: 'success' } };
    for (const name of ['development', 'candidate', 'installed', 'runtime', 'mods', 'integration', 'promotion']) needs[name] = { result: 'skipped' };
    assessImpactNeeds(needs);
    for (const key of ['scope', 'scoped', 'maintenance']) for (const result of ['failure', 'cancelled', 'skipped']) assert.throws(() => assessImpactNeeds({ ...needs, [key]: { ...needs[key], result } }));
    assert.throws(() => assessImpactNeeds({ ...needs, candidate: { result: 'success' } }));
    needs.scope.outputs.impact_reused = 'true'; assert.throws(() => assessImpactNeeds(needs)); needs.scoped.result = 'skipped'; assessImpactNeeds(needs);
    needs.scope.outputs.draft = 'true'; assert.throws(() => assessImpactNeeds(needs));
});
test('actual PR 181 documentation/media changes choose scoped checks and current capture hashes verify', () => {
    const plan = createImpactPlan('b58227b3aee7ea19dbe52e51fa5cbb42ff113e79', 'b23fe56b0c657617367b94c2dd5bc22fb8f37092');
    assert.equal(plan.route, 'maintenance'); assert.deepEqual(plan.checks, ['actions', 'assets', 'docs']); assert.equal(plan.changes.length, 27);
    checkAssets(process.cwd(), plan.changes.map(item => item.path));
    const image = fs.readFileSync('docs/images/draft-history-reuse/native-draft-history.png'); assert(pngDimensions(image).width > 0);
    const corrupt = Buffer.from(image); corrupt[100] = corrupt[100]! ^ 1; assert.throws(() => pngDimensions(corrupt));
});

test('scoped docs and assets share one gallery scan and keep their own checks', { skip: process.platform !== 'linux' }, async t => {
    const { write, commit } = repository(t);
    write('tools/checks/actions.ts', 'export {};\n');
    write('.gitignore', '/reports/\n');
    const commands = '/statusline-configure-native\n/statusline-configure\n/statusline-config\nclaude-statusline configure\nclaude-statusline config\n';
    for (const [suffix, heading, editor, legacy, release] of [
        ['', 'Common configuration', 'native-configuration-editor', 'v130a2-external-tui-and-in-session-client', 'v130-preview-rollout'],
        ['.zh-CN', '常用配置', '原生配置编辑器', 'v130a2外部-tui-与会话内-client', 'v130-预览推进'],
    ]) {
        write(`README${suffix}.md`, `# Fixture\n\n## ${heading}\n${commands}<a id="${legacy}"></a>\n`);
        write(`docs/USER_GUIDE${suffix}.md`, `[Editor](#${editor})\n<a id="${editor}"></a>\n<a id="${legacy}"></a>\n2.1.287 2.1.258 claude-statusline-native.json\n`);
        write(`docs/RELEASING${suffix}.md`, `<a id="${release}"></a>\n`);
    }
    const base = commit();
    const manifest = 'docs/images/capture.json';
    write(manifest, '{}\n');
    const plan = createImpactPlan(base, commit());
    const directory = join(process.cwd(), 'docs', 'images');
    let scans = 0;
    const readdir = fsForMock.readdirSync;
    const observed = t.mock.method(fsForMock, 'readdirSync', (...args: Parameters<typeof readdir>) => {
        if (args[0] === directory) scans++;
        return readdir(...args);
    });
    syncBuiltinESMExports();
    try {
        const receipt = await runScoped(plan, 'linux', 'reports/passing.json');
        assert.equal(receipt.status, 'pass');
        assert.deepEqual(receipt.checks, ['actions', 'assets', 'docs']);
        assert.equal(scans, 1);

        write(manifest, '{"captures":[{"file":"missing.png"}]}\n');
        const badAsset = createImpactPlan(base, commit());
        await assert.rejects(runScoped(badAsset, 'linux', 'reports/bad-asset.json'), /Missing referenced capture/u);
        assert.deepEqual(JSON.parse(fs.readFileSync('reports/bad-asset.json', 'utf8')).checks, ['actions']);

        write(manifest, '{}\n');
        write('docs/nested/unpaired.md', '# Fixture\n');
        const badDocs = createImpactPlan(base, commit());
        await assert.rejects(runScoped(badDocs, 'linux', 'reports/bad-docs.json'), /missing bilingual counterpart/u);
        assert.deepEqual(JSON.parse(fs.readFileSync('reports/bad-docs.json', 'utf8')).checks, ['actions', 'assets']);
    } finally {
        observed.mock.restore();
        syncBuiltinESMExports();
    }
});

function localExecution(t: TestContext): void {
    const previous = process.env.GITHUB_ACTIONS;
    delete process.env.GITHUB_ACTIONS;
    t.after(() => {
        if (previous === undefined) delete process.env.GITHUB_ACTIONS;
        else process.env.GITHUB_ACTIONS = previous;
    });
}

test('local Native supplements retain one verified log per test file and reject omitted cases', async t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'impact native '));
    t.after(() => {
        removeTree(directory);
        assert(!fs.existsSync(directory));
    });
    const source = join(directory, 'statusline-native');
    const temporary = join(directory, 'batches');
    const script = join(directory, 'host.mjs');
    const report = join(directory, 'report.json');
    const files = ['tests/first.test.ts', 'tests/second.test.ts'];
    const expectedSource = Object.fromEntries(files.map(file => [file, hash('// ' + file)]));
    fs.mkdirSync(join(source, 'tests'), { recursive: true });
    for (const file of files) fs.writeFileSync(join(source, file), '// ' + file);
    fs.writeFileSync(script, `
        import assert from 'node:assert/strict';
        import { readdirSync } from 'node:fs';
        import { join } from 'node:path';
        assert.deepEqual(process.argv.slice(2, 4), ['plugin', 'test']);
        const tests = readdirSync(join(process.argv[4], 'tests'));
        assert.equal(tests.length, 1);
        if (tests[0] !== process.env.OMIT_TEST) {
            console.log('tests/' + tests[0] + ':');
            console.log('(pass) scoped test [1ms]');
            console.log('1 pass');
            console.log('0 fail');
            console.log('Ran 1 test across 1 file. [1ms]');
        }
    `);
    const options = { source, temporary, host: { executable: process.execPath, args: [script] } };
    const env = { ...process.env, OMIT_TEST: '' };
    fs.writeFileSync(join(source, 'stray.ts'), '// untracked helper');
    await assert.rejects(runLocalNativeTests({ ...options, env }, expectedSource, report), /inventory differs/u);
    removeTree(join(source, 'stray.ts'));
    assert(!fs.existsSync(join(source, 'stray.ts')));
    const receipt = await runLocalNativeTests({ ...options, env }, expectedSource, report);
    assert.deepEqual(receipt.test_files, files);
    assert.deepEqual(receipt.totals, { files: 2, tests: 2, pass: 2, fail: 0, skip: 0 });
    for (const batch of receipt.batches)
        assert.equal(hash(fs.readFileSync(join(report + '.native-logs', batch.log))), batch.log_sha256);
    assert(!fs.existsSync(temporary));
    await assert.rejects(runLocalNativeTests({
        ...options, env: { ...process.env, OMIT_TEST: 'second.test.ts' },
    }, expectedSource, join(directory, 'incomplete.json')), /Missing or duplicate official pass summary/u);
    assert(!fs.existsSync(temporary));
    assert(files.every(file => fs.existsSync(join(source, file))));
});

test('a mixed product change runs only its supplemental checks through ci:check', { skip: process.platform !== 'linux' }, t => {
    localExecution(t);
    const { root, git, write, commit } = repository(t);
    const base = git('rev-parse', 'HEAD');
    write('packages/core/src/property.ts', 'export const property = 1;\n');
    write('tools/checks/test/reference.test.ts', '// Scoped tool test\n');
    write('docs/images/record.json', '{}\n');
    const plan = createImpactPlan(base, commit());
    assert.equal(plan.route, 'product');
    write('plan.json', JSON.stringify(plan));
    const executable = fileURLToPath(new URL('../impact-runner.js', import.meta.url));
    execFileSync(process.execPath, [executable, '--supplemental', '--plan', 'plan.json', '--task', 'linux', '--report', 'report.json'], { cwd: root });

    const report = JSON.parse(fs.readFileSync('report.json', 'utf8'));
    assert.equal(report.kind, 'local-supplement');
    assert.equal(report.promotable, false);
    assert.equal(report.status, 'pass');
    assert.equal(report.commit, plan.head);
    assert.equal(report.plan_sha256, hash(canonical(plan)));
    assert.deepEqual(report.task, plan.tasks[0]);
    assert.deepEqual(report.selected, ['assets']);
    assert.deepEqual(report.omitted, ['actions', 'checks', 'docs']);
    assert.deepEqual(report.checks, ['assets']);
    assert.equal(report.diff_check, 'pass');
    assert.equal(report.platform, process.platform);
    assert.equal(report.process_arch, process.arch);
    assert.throws(() => validateScopedReceipt(report, plan, 'linux', 12), /scoped-checks/u);
});

test('product supplements still fail the committed documentation whitespace check', { skip: process.platform !== 'linux' }, async t => {
    localExecution(t);
    const { git, write, commit } = repository(t);
    const base = git('rev-parse', 'HEAD');
    write('packages/core/src/property.ts', 'export const property = 1;\n');
    write('docs/images/record.json', '{}\n');
    write('docs/whitespace.md', '# Trailing space \n');
    const plan = createImpactPlan(base, commit());
    await assert.rejects(runLocalSupplement(plan, 'linux', 'report.json'), /git diff --check/u);

    const report = JSON.parse(fs.readFileSync('report.json', 'utf8'));
    assert.equal(report.status, 'fail');
    assert.equal(report.diff_check, 'fail');
    assert.deepEqual(report.selected, ['assets']);
    assert.deepEqual(report.checks, []);
});

test('supplemental checks reject hosted runs, other routes, stale source and incomplete or empty tasks', async t => {
    localExecution(t);
    const { git, write, commit } = repository(t);
    const base = git('rev-parse', 'HEAD');
    write('docs/images/record.json', '{}\n');
    const maintenance = createImpactPlan(base, commit());
    await assert.rejects(runLocalSupplement(maintenance, 'linux', 'report.json'), /require a product impact plan/u);
    write('packages/core/src/property.ts', 'export const property = 1;\n');
    const mixed = createImpactPlan(base, commit());
    const incomplete = { ...mixed, tasks: mixed.tasks.map(task => ({ ...task, checks: task.checks.filter(check => check !== 'assets') })) };
    await assert.rejects(runLocalSupplement(incomplete, 'linux', 'report.json'));

    process.env.GITHUB_ACTIONS = 'true';
    try {
        await assert.rejects(runLocalSupplement(mixed, 'linux', 'report.json'), /outside GitHub Actions/u);
    } finally {
        delete process.env.GITHUB_ACTIONS;
    }

    write('packages/core/src/property.ts', 'export const property = 2;\n');
    await assert.rejects(runLocalSupplement(mixed, 'linux', 'report.json'), /unchanged tracked source/u);
    const empty = createImpactPlan(mixed.head, commit());
    await assert.rejects(runLocalSupplement(mixed, 'linux', 'report.json'));
    await assert.rejects(runLocalSupplement(empty, 'linux', 'report.json'), /No supplemental checks selected/u);
    assert(!fs.existsSync('report.json'));
});
