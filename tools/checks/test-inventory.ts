import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { impactTestFamily } from './impact-families.ts';
import { INSTALLED_TEST_SOURCE, registeredTestSource, testGroups } from './test-sources.ts';
import { compilerLayout, emittedFiles, productFileInfo, productPath, productWorkspaces, relativeProductPath, TEST_INVENTORY_FILE } from './typescript-projects.ts';

export { registeredTestSource, testGroups } from './test-sources.ts';
export { TEST_INVENTORY_FILE } from './typescript-projects.ts';
const CAPABILITIES_FILE = 'tools/testing/scheduler-capabilities.json';
const EXECUTABLE_OUTPUT = /\.[cm]?js$/u;
const TEST_OUTPUT = /\.test\.[cm]?js$/u;
const GROUP_NAME = /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/u;

export interface CompiledTest {
    source: string;
    output: string;
    groups: string[];
    excluded_from_source?: 'installed-acceptance';
}

type UnmappedReason = 'not-in-build' | 'missing-output' | 'source-map-mismatch' | 'ambiguous-output' | 'output-collision';
export interface UnmappedTest {
    source: string;
    reason: UnmappedReason;
    output?: string;
    candidates?: string[];
}

export interface TestInventory {
    schema: 1;
    outputs: string[];
    build_files: string[];
    workspaces: string[];
    projects: { config: string; inputs: string[] }[];
    tests: CompiledTest[];
    unmapped: UnmappedTest[];
    orphan_outputs: string[];
}

function discoveredSources(root: string, outputs: readonly string[], buildFiles: readonly string[]): string[] {
    const ignored = new Set([...outputs, ...buildFiles, 'archive', 'mods', 'build']);
    const files: string[] = [];
    function visit(directory: string) {
        for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
            const path = directory ? `${directory}/${entry.name}` : entry.name;
            if (ignored.has(path) || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
            if (entry.isDirectory()) visit(path);
            else if ((entry.isFile() || entry.isSymbolicLink()) && registeredTestSource(path)) files.push(path);
        }
    }
    visit('');
    return files;
}

function declaredGroups(root: string, discovered: ReadonlySet<string>): Map<string, string[]> {
    const selected = new Map<string, string[]>();
    if (!productFileInfo(root, CAPABILITIES_FILE)?.isFile()) return selected;
    let document: { groups?: unknown; selectors?: unknown };
    try { document = JSON.parse(readFileSync(join(root, CAPABILITIES_FILE), 'utf8')); }
    catch { return selected; } // A broken declaration cannot redefine the built-in test groups.
    const { groups, selectors } = document ?? {};
    if (selectors && typeof selectors === 'object' && !Array.isArray(selectors)) {
        for (const [group, rules] of Object.entries(selectors)) {
            if (!GROUP_NAME.test(group) || group.includes(':') || ['source', 'runtime', 'installed', 'sample'].includes(group) || !Array.isArray(rules)) continue;
            for (const rule of rules) {
                if (!productPath(rule?.under) || typeof (rule.prefix ?? '') !== 'string') continue;
                for (const source of discovered) {
                    if (source !== INSTALLED_TEST_SOURCE && source.startsWith(rule.under + '/') && basename(source).startsWith(rule.prefix ?? ''))
                        selected.set(source, [...selected.get(source) ?? [], group]);
                }
            }
        }
    }
    if (typeof groups !== 'object' || groups === null || Array.isArray(groups)) return selected;
    for (const [group, sources] of Object.entries(groups)) {
        if (!GROUP_NAME.test(group) || group.includes(':') || ['source', 'runtime', 'installed', 'sample'].includes(group) || !Array.isArray(sources)) continue;
        for (const source of new Set(sources)) {
            if (!productPath(source) || !registeredTestSource(source) || source === INSTALLED_TEST_SOURCE) continue;
            const existing = selected.get(source) ?? [];
            existing.push(group);
            selected.set(source, existing);
        }
    }
    return selected;
}

interface EmittedTest { output: string; map?: string }

function orphanOutputs(root: string, directories: readonly string[], owned: ReadonlyMap<string, Set<string>>): string[] {
    const files: string[] = [];
    function visit(directory: string) {
        for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
            const path = `${directory}/${entry.name}`;
            if (entry.isDirectory()) visit(path);
            else if ((entry.isFile() || entry.isSymbolicLink()) && TEST_OUTPUT.test(path) && !owned.has(path)) files.push(path);
        }
    }
    for (const directory of directories) {
        if (productFileInfo(root, directory)?.isDirectory()) visit(directory);
    }
    return files.sort();
}

function sourceMapMatches(root: string, name: string, source: string, output: string): boolean {
    if (!productFileInfo(root, name)?.isFile()) return false;
    let map: { version?: unknown; file?: unknown; sourceRoot?: unknown; sources?: unknown };
    try { map = JSON.parse(readFileSync(join(root, name), 'utf8')); }
    catch (error) { if (error instanceof SyntaxError) return false; throw error; }
    const { file, sources, sourceRoot, version } = map ?? {};
    if (version !== 3 || file !== basename(output) || !Array.isArray(sources) || sources.length !== 1 ||
        typeof sources[0] !== 'string' || (sourceRoot !== undefined && typeof sourceRoot !== 'string')) return false;
    const mapped = resolve(root, dirname(name), sourceRoot ?? '', sources[0]);
    return relative(join(root, source), mapped) === '';
}

/** Join real TypeScript project inputs and emit paths to the built files. Do not load test modules. */
export function collectTestInventory(directory: string, paths?: readonly string[]): TestInventory {
    const { root, projects: compilerProjects, outputs, buildFiles } = compilerLayout(directory);
    const workspaces = productWorkspaces(root);
    const sourceFiles = new Set((paths ?? discoveredSources(root, outputs, buildFiles)).filter(registeredTestSource));
    const emitted = new Map<string, EmittedTest[]>();
    const owners = new Map<string, Set<string>>();
    const projects: TestInventory['projects'] = [];
    for (const { config, command } of compilerProjects) {
        const inputs: string[] = [];
        projects.push({ config, inputs });
        for (const filename of command.fileNames) {
            if (!filename.endsWith('.test.ts')) continue;
            const source = relativeProductPath(root, filename);
            if (!registeredTestSource(source)) continue;
            sourceFiles.add(source);
            inputs.push(source);
            const files = emittedFiles(command, filename);
            const outputPath = files.find(path => EXECUTABLE_OUTPUT.test(path));
            if (!outputPath) continue;
            const output = relativeProductPath(root, outputPath);
            const mapPath = files.find(path => path === outputPath + '.map');
            const map = mapPath ? relativeProductPath(root, mapPath) : undefined;
            emitted.set(source, [...emitted.get(source) ?? [], { output, map }]);
            const fileOwners = owners.get(output) ?? new Set<string>();
            fileOwners.add(source);
            owners.set(output, fileOwners);
        }
        inputs.sort();
    }

    const declared = declaredGroups(root, sourceFiles);
    const tests: CompiledTest[] = [], unmapped: UnmappedTest[] = [];
    for (const source of [...sourceFiles].sort()) {
        const candidates = emitted.get(source) ?? [];
        const [file] = candidates;
        if (!file) { unmapped.push({ source, reason: 'not-in-build' }); continue; }
        if (candidates.length !== 1) {
            unmapped.push({ source, reason: 'ambiguous-output', candidates: [...new Set(candidates.map(row => row.output))].sort() });
            continue;
        }
        const { output, map } = file;
        if (owners.get(output)!.size > 1) { unmapped.push({ source, output, reason: 'output-collision' }); continue; }
        if (!productFileInfo(root, output)?.isFile()) { unmapped.push({ source, output, reason: 'missing-output' }); continue; }
        if (map && !sourceMapMatches(root, map, source, output)) { unmapped.push({ source, output, reason: 'source-map-mismatch' }); continue; }
        const groups = testGroups(source, workspaces);
        const family = impactTestFamily(source);
        if (family) groups.push(`impact:${family}`);
        groups.push(...declared.get(source) ?? []);
        tests.push({ source, output, groups: [...new Set(groups)].sort(),
            ...(source === INSTALLED_TEST_SOURCE ? { excluded_from_source: 'installed-acceptance' } : {}) });
    }
    const build_files = buildFiles.filter(name => productFileInfo(root, name)?.isFile());
    return { schema: 1, outputs, build_files, workspaces, projects, tests, unmapped, orphan_outputs: orphanOutputs(root, outputs, owners) };
}

function uniquePaths(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(productPath) && new Set(value).size === value.length;
}

export function parseTestInventory(text: string): TestInventory {
    const result = JSON.parse(text);
    assert(result?.schema === 1 && uniquePaths(result.outputs) && Array.isArray(result.tests), 'Invalid TypeScript test inventory');
    const buildFiles = result.build_files ?? [], unmapped = result.unmapped ?? [], orphans = result.orphan_outputs ?? [];
    const workspaces = result.workspaces ?? [], projects = result.projects ?? [];
    assert(uniquePaths(buildFiles) && Array.isArray(unmapped) && uniquePaths(orphans), 'Invalid TypeScript inventory build files or diagnostics');
    assert(uniquePaths(workspaces) && Array.isArray(projects) && projects.every(row => row && productPath(row.config) && uniquePaths(row.inputs)),
        'Invalid TypeScript inventory project or workspace entries');
    const sources = new Set<string>(), outputs = new Set<string>();
    for (const row of result.tests) {
        assert(row && productPath(row.source) && registeredTestSource(row.source) && productPath(row.output) && EXECUTABLE_OUTPUT.test(row.output) &&
            Array.isArray(row.groups) && row.groups.length && row.groups.every((group: unknown) => typeof group === 'string' && GROUP_NAME.test(group)) &&
            new Set(row.groups).size === row.groups.length && !sources.has(row.source) && !outputs.has(row.output), 'Invalid or repeated compiled test inventory entry');
        assert(row.groups.includes('source') !== row.groups.includes('installed'), 'A compiled test must declare one primary group');
        sources.add(row.source);
        outputs.add(row.output);
    }
    for (const row of unmapped) {
        assert(row && productPath(row.source) && registeredTestSource(row.source) && !sources.has(row.source) && typeof row.reason === 'string' &&
            (row.output === undefined || productPath(row.output)) && (row.candidates === undefined || uniquePaths(row.candidates)), 'Invalid unmapped test inventory entry');
        sources.add(row.source);
    }
    return { ...result, build_files: buildFiles, workspaces, projects, unmapped, orphan_outputs: orphans };
}

export function readTestInventory(root: string): TestInventory {
    return parseTestInventory(readFileSync(join(root, TEST_INVENTORY_FILE), 'utf8'));
}

export function writeTestInventory(root: string): void {
    const inventory = collectTestInventory(root);
    const target = join(root, TEST_INVENTORY_FILE);
    productFileInfo(root, TEST_INVENTORY_FILE);
    mkdirSync(dirname(target), { recursive: true });
    const temporary = mkdtempSync(join(dirname(target), '.test-inventory-'));
    try {
        const file = join(temporary, 'test-inventory.json');
        writeFileSync(file, JSON.stringify(inventory) + '\n', { flag: 'wx' });
        renameSync(file, target);
    } finally {
        rmSync(temporary, { recursive: true, force: true });
    }
}
