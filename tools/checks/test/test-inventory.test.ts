import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import ts from 'typescript';
import { collectTestInventory, readTestInventory, writeTestInventory } from '../test-inventory.ts';
import { checkNaming } from '../naming.ts';
import { productFileInfo, productPath } from '../typescript-projects.ts';
import { repoRoot } from '../../migration/ts-03/common.js';
import { parseInstalledJourneys } from '../../acceptance/editor-usability/installed-journeys.ts';

const SOURCE = 'packages/renderer/scenarios/layout.test.ts';
const OUTPUT = 'packages/renderer/emitted/scenarios/layout.test.js';
const IDENTIFIER = /^[a-z][a-z0-9-]*$/u;
const REQUIRED_CAPABILITIES = ['inventory-v1', 'worker-grants-v1', 'node-events-v1'];
const OPTIONAL_CAPABILITIES = ['native-cases-v1', 'journeys-v1', 'impact-files-v1'];
const KNOWN_RUNNERS = new Set(['full-product', 'official-full', 'docs-check', 'build-only', 'official-short', 'product-small',
    'installed-pty', 'isolated-build', 'candidate-build', 'focused-test', 'official-targeted', 'installed-targeted', 'ci-check']);

function put(root: string, path: string, contents: string) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
}

function writeConfig(root: string, path: string, config: object) {
    put(root, path, JSON.stringify(config));
}

function setReferences(root: string, ...paths: string[]) {
    writeConfig(root, 'tsconfig.json', { files: [], references: paths.map(path => ({ path })) });
}

function fixture(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'statusline compiler inventory '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeConfig(root, 'package.json', { type: 'module', workspaces: ['packages/*'] });
    writeConfig(root, 'packages/renderer/package.json', { name: 'renderer', type: 'module' });
    writeConfig(root, 'shared.json', { compilerOptions: { composite: true, sourceMap: true, module: 'NodeNext', target: 'ES2023', types: [] } });
    writeConfig(root, 'packages/renderer/tsconfig.json', {
        extends: '../../shared.json', compilerOptions: { rootDir: '.', outDir: 'emitted' }, include: ['scenarios/**/*.ts'],
    });
    setReferences(root, 'packages/renderer');
    put(root, SOURCE, 'throw new Error("inventory must not import tests");\n');
    return root;
}

function compile(root: string) {
    const errors: ts.Diagnostic[] = [];
    const host = ts.createSolutionBuilderHost(ts.sys, undefined, diagnostic => errors.push(diagnostic));
    const result = ts.createSolutionBuilder(host, [join(root, 'tsconfig.json')], {}).build();
    assert.equal(result, ts.ExitStatus.Success, errors.map(error => ts.flattenDiagnosticMessageText(error.messageText, '\n')).join('\n'));
}

test('workspaces with new test and output directories are discovered from compiler results without loading test files', t => {
    const root = fixture(t);
    const docs = 'packages/renderer/scenarios/documented-layout.test.ts';
    put(root, docs, 'export const sample = 1;');
    writeConfig(root, 'tools/testing/scheduler-capabilities.json', { groups: { renderer: [SOURCE] }, selectors: { docs: [{ under: 'packages/renderer', prefix: 'documented-' }] } });
    put(root, 'mods/statusline-native/tests/sample.test.ts', 'export {};');
    put(root, 'archive/python/cases/sample.test.ts', 'export {};');
    compile(root);

    const inventory = collectTestInventory(root);
    assert.deepEqual(inventory.unmapped, []);
    assert.deepEqual(inventory.orphan_outputs, []);
    assert.deepEqual(inventory.workspaces, ['packages/renderer']);
    assert.deepEqual(inventory.projects, [
        { config: 'tsconfig.json', inputs: [] }, { config: 'packages/renderer/tsconfig.json', inputs: [docs, SOURCE] },
    ]);
    assert(inventory.outputs.includes('packages/renderer/emitted'));
    assert.deepEqual(inventory.tests.map(row => [row.source, row.output]), [
        [docs, 'packages/renderer/emitted/scenarios/documented-layout.test.js'], [SOURCE, OUTPUT],
    ]);
    assert(inventory.tests[0]?.groups.includes('docs'));
    assert(inventory.tests[1]?.groups.includes('renderer'));
    assert(inventory.tests.every(row => row.groups.includes('source') && row.groups.includes('runtime') && row.groups.includes('impact:source')));
    assert.deepEqual(checkNaming(root), []);

    writeTestInventory(root);
    assert.deepEqual(readTestInventory(root), inventory);
});

test('an active workspace missing its project reference is reported even if obsolete Javascript exists', t => {
    const root = fixture(t);
    compile(root);
    put(root, 'reference.ts', 'export {};');
    writeConfig(root, 'unrelated.json', { extends: './shared.json', files: ['reference.ts'], compilerOptions: { outDir: 'compiled-reference' } });
    setReferences(root, 'unrelated.json');
    compile(root);
    assert.deepEqual(collectTestInventory(root).unmapped, [{ source: SOURCE, reason: 'not-in-build' }]);
    assert(checkNaming(root).includes(SOURCE + ': test source is not in an emitting TypeScript project'));
});

test('missing output and mismatched source map are reported independently of other files', t => {
    const root = fixture(t);
    const other = 'packages/renderer/scenarios/other.test.ts';
    put(root, other, 'export {};');
    compile(root);
    rmSync(join(root, OUTPUT));
    const map = 'packages/renderer/emitted/scenarios/other.test.js.map';
    const parsed = JSON.parse(readFileSync(join(root, map), 'utf8'));
    put(root, map, JSON.stringify({ ...parsed, sources: ['../../scenarios/layout.test.ts'] }));
    assert.deepEqual(collectTestInventory(root).unmapped, [
        { source: SOURCE, reason: 'missing-output', output: OUTPUT },
        { source: other, reason: 'source-map-mismatch', output: 'packages/renderer/emitted/scenarios/other.test.js' },
    ]);
});

test('deleted and renamed sources do not select stale compiled outputs', t => {
    const root = fixture(t);
    const former = 'packages/renderer/scenarios/former.test.ts';
    put(root, former, 'export {};');
    compile(root);
    const renamed = 'packages/renderer/scenarios/moved/layout.test.ts';
    mkdirSync(dirname(join(root, renamed)));
    renameSync(join(root, SOURCE), join(root, renamed));
    rmSync(join(root, former));
    compile(root);
    assert.deepEqual(collectTestInventory(root).tests.map(row => row.source), [renamed]);
    assert.deepEqual(collectTestInventory(root).unmapped, []);
    assert.deepEqual(collectTestInventory(root).orphan_outputs, ['packages/renderer/emitted/scenarios/former.test.js', OUTPUT]);
});

test('one hundred additional files join the existing compiler inventory without a separate registry', t => {
    const root = fixture(t);
    const extra = Array.from({ length: 100 }, (_, index) => `packages/renderer/scenarios/extra/batch-${index}.test.ts`);
    for (const path of extra) put(root, path, 'export {};');
    compile(root);
    const inventory = collectTestInventory(root);
    assert.deepEqual(inventory.tests.map(row => row.source), [...extra, SOURCE].sort());
    assert.deepEqual(inventory.unmapped, []);
    assert.deepEqual(inventory.orphan_outputs, []);
});

test('the product declaration binds supported checks, workers, samples and fixtures to this build', () => {
    const declaration = JSON.parse(readFileSync(join(repoRoot, 'tools/testing/scheduler-capabilities.json'), 'utf8'));
    assert.equal(declaration.schema, 1);
    const names = [...declaration.required, ...declaration.optional];
    assert.equal(new Set(names).size, names.length);
    assert(names.every(name => typeof name === 'string' && IDENTIFIER.test(name)));
    for (const capability of REQUIRED_CAPABILITIES) assert(declaration.required.includes(capability), capability);
    for (const capability of OPTIONAL_CAPABILITIES) assert(names.includes(capability), capability);
    for (const capability of declaration.required)
        assert([...REQUIRED_CAPABILITIES, ...OPTIONAL_CAPABILITIES].includes(capability), capability);
    for (const key of ['source', 'ci']) assert(['static', 'elastic'].includes(declaration.workers[key]));
    assert.equal(declaration.workers.progress, 1);
    assert.equal(typeof declaration.workers.retry_sharing_violations, 'boolean');

    const checks = new Map<string, { runner: string; default: boolean; after?: string[]; group?: string }>();
    for (const check of declaration.checks) {
        assert(IDENTIFIER.test(check.id) && !checks.has(check.id));
        assert(KNOWN_RUNNERS.has(check.runner) && typeof check.default === 'boolean');
        assert(!KNOWN_RUNNERS.has(check.id) || check.id === check.runner);
        assert(!check.platforms || check.platforms.length && check.platforms.every((platform: string) => IDENTIFIER.test(platform)));
        for (const capability of check.required ?? []) assert(names.includes(capability));
        checks.set(check.id, check);
    }
    assert.equal(checks.get('full-product')?.default, true);
    for (const [id, check] of checks)
        for (const dependency of check.after ?? []) assert(checks.has(dependency) && dependency !== id, id);

    const inventory = readTestInventory(repoRoot);
    assert.deepEqual(inventory.unmapped, []);
    const compiled = new Map(inventory.tests.map(row => [row.source, row]));
    const sources = new Set(inventory.projects.flatMap(project => project.inputs));
    assert(Array.isArray(declaration.sample) && declaration.sample.length > 0);
    assert.equal(new Set(declaration.sample).size, declaration.sample.length);
    for (const source of declaration.sample) {
        const row = compiled.get(source);
        assert(row, source);
        assert(row.groups.includes('source') && sources.has(source), source);
        assert(productFileInfo(repoRoot, row.output)?.isFile(), row.output);
    }
    for (const [group, members] of Object.entries(declaration.groups ?? {})) {
        assert(Array.isArray(members) && new Set(members).size === members.length, group);
        for (const source of members) assert(compiled.get(source)?.groups.includes(group), source);
    }
    for (const [id, check] of checks) {
        if (check.group) assert(inventory.tests.some(row => row.groups.includes(check.group!)), id);
    }

    const fixture = declaration.native_short;
    const hash = (path: string) => createHash('sha256').update(readFileSync(join(repoRoot, path))).digest('hex');
    assert(productPath(fixture.source) && productPath(fixture.target) && productPath(fixture.license));
    assert(fixture.target.endsWith('.test.ts') && Number.isSafeInteger(fixture.tests) && fixture.tests > 0);
    assert.equal(hash(fixture.source), fixture.sha256);
    assert.equal(hash(fixture.license), fixture.license_sha256);
    assert(productPath(declaration.journeys));
    parseInstalledJourneys(JSON.parse(readFileSync(join(repoRoot, declaration.journeys), 'utf8')));
});
