/** One impact plan for local checks, Actions scheduling and accepted-base verification. */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { canonical, emitted, generatedLocalePath, git, hash, localePath, messageShape, productPath, runtimeLock, runtimeManifest, tree, type Blob } from './impact-content.ts';
import { withoutCiScripts } from './impact-lock.ts';
import { productionOwners } from './impact-ownership.ts';
import { AGENT_ROWS_MANIFEST, HOSTS, LEGACY_HOSTS, officialModsForHost } from './runtime-inputs.ts';
import { checkScopedSchedule, scopedTrees } from './impact-budget.ts';
import { partitionScopedTasks } from './impact-schedule.ts';
import { extraCheck, productResponsibilities } from './impact-product.ts';
import { DOCUMENT_CONTENT_PATHS } from './impact-documentation.ts';
import { impactTestFamily, IMPACT_FAMILY_POLICY } from './impact-families.ts';
import { buildInputsAt } from './impact-build-inputs.ts';

export const CHECKS = ['actions', 'docs', 'assets', 'archive', 'generation', 'approval', 'core', 'platform', 'cli', 'tui',
    'checks', 'release', 'build', 'acceptance', 'benchmarks', 'migration', 'source', 'packaging', 'native', 'runtime', 'agent-rows'] as const;
export type Check = typeof CHECKS[number];
export type Category = 'documentation' | 'presentation' | 'tests' | 'tools' | 'policy' | 'build' | 'product' | 'unknown';
export interface ImpactTask {
    id: string; os: string; checks: Check[]; host: string;
    file_range?: { offset: number; count: number };
}
export interface ImpactPlan {
    schema_version: 1; kind: 'impact-plan'; base: string; head: string; tree: string; policy_sha256: string;
    route: 'maintenance' | 'product' | 'compare' | 'blocked'; changes: { path: string; category: Category; reason: string }[];
    checks: Check[]; tasks: ImpactTask[]; unknown: string[]; comparison_sha256?: string;
}
const SYSTEMS = ['ubuntu-24.04', 'windows-2025', 'macos-15'];
const supplements = new Set<Check>(['assets', 'approval', 'packaging', 'native', 'runtime', 'agent-rows']);

export function supplementalChecks(task: ImpactTask) {
    return task.checks.filter(check => supplements.has(check));
}

export function taskPlatform(task: ImpactTask): NodeJS.Platform {
    if (task.os.startsWith('ubuntu-')) return 'linux';
    if (task.os.startsWith('windows-')) return 'win32';
    assert(task.os.startsWith('macos-'), 'Unknown task platform');
    return 'darwin';
}

export function needsPackageComparison(plan: ImpactPlan) {
    return plan.route === 'compare' ||
        (plan.route === 'maintenance' && plan.checks.includes('packaging') && !plan.comparison_sha256);
}

/** A local view of the original plan, never an altered plan or a passing receipt. */
export function localCheckList(plan: ImpactPlan, platform = process.platform) {
    const product = plan.route === 'product';
    const next = plan.route === 'blocked' ? 'resolve-ownership' : needsPackageComparison(plan) ? 'compare-packages' : 'check';
    // A direct Mod change can take the product route without selecting any scoped host task.
    const mods = plan.changes.filter(({ path }) => path.startsWith('mods/') && productPath(path))
        .map(({ path }) => path.split('/')[1]!);
    const tasks = next === 'check' ? plan.tasks.flatMap(task => {
        if (taskPlatform(task) !== platform) return [];
        const checks = product ? supplementalChecks(task) : task.checks;
        if (!checks.length) return [];
        return [{ id: task.id, checks, supplemental: product, ...(task.host && { requires_host: task.host }) }];
    }) : [];
    return {
        kind: 'local-check-list', scope: 'ordinary-pr', base: plan.base, head: plan.head, route: plan.route, platform,
        changes: plan.changes.length, unknown: plan.unknown, next,
        product_suite: product ? 'npm run check' : null,
        host_review: [...new Set(mods)],
        whitespace: next === 'check' ? 'git diff --check ' + plan.base + ' ' + plan.head : null,
        tasks, other_systems: [...new Set(plan.tasks.filter(task => taskPlatform(task) !== platform).map(task => task.os))],
        automatic_project_jobs: 0,
    };
}

const crossPlatform = new Set<Check>(['platform', 'cli', 'tui', 'checks', 'release', 'build', 'acceptance', 'benchmarks', 'migration', 'source', 'packaging']);
export function tasksFor(checks: readonly Check[], agentRows = true): ImpactTask[] {
    const tasks = SYSTEMS.map((os, index) => ({ id: ['linux', 'windows', 'macos'][index]!, os, host: '',
        checks: checks.filter(check => !['native', 'runtime', 'agent-rows'].includes(check) && (index === 0 || crossPlatform.has(check))) })).filter(task => task.checks.length);
    for (const host of agentRows ? HOSTS : LEGACY_HOSTS) {
        const mods = officialModsForHost(host.claude, agentRows);
        const selected = checks.filter(check => mods.includes('statusline-' + check));
        if (selected.length) tasks.push({ id: host.os + '-' + host.claude, os: host.os, host: host.claude, checks: selected });
    }
    return tasks;
}
export function impactPolicy(revision: string): string {
    const source = tree(revision);
    const testPolicy = source.has(IMPACT_FAMILY_POLICY) ? new Set([
        'tools/checks/test-sources.ts', 'tools/checks/test-inventory.ts', 'tools/checks/typescript-projects.ts',
    ]) : new Set<string>();
    const entries = [...source].filter(([path]) => testPolicy.has(path) ||
        /^tools\/checks\/(?:impact-|runtime-inputs)/u.test(path) && !path.includes('/test/'));
    assert(entries.length); return hash(canonical(entries.map(([path, blob]) => [path, blob.mode, blob.oid])));
}
function fixtureFamily(path: string, directories: ReadonlyMap<string, Check>): Check | undefined {
    for (let parent = posix.dirname(path); parent !== '.'; parent = posix.dirname(parent)) {
        const family = directories.get(parent);
        if (family) return family;
    }
}

interface SourcePolicy {
    families: ReadonlyMap<string, Check>;
    buildInputs: ReadonlySet<string>;
}

function classify(path: string, before: Blob | undefined, after: Blob | undefined, contentChecks: boolean, sourcePolicy: SourcePolicy | null): { category: Category; checks: Check[]; reason: string } {
    const sourceFamilies = sourcePolicy?.families;
    const result = (category: Category, checks: Check[], reason: string) => ({ category, checks, reason });
    const both = before && after, equal = (fn: (raw: Buffer) => unknown) => Boolean(both && canonical(fn(before.bytes())) === canonical(fn(after.bytes())));
    if ([before, after].some(blob => blob && !['100644', '100755'].includes(blob.mode))) return result('unknown', [], 'Non-regular file requires an explicit ownership rule');
    if (both && before.mode !== after.mode) return result(productPath(path) ? 'product' : 'build', ['packaging'], 'File mode changed');
    if (/^packages\/cli\/resources\/[^/]+\/SKILL\.md$/u.test(path)) return result('product', [], 'Bundled instructions affect execution');
    const extra = extraCheck(path);
    if (extra === 'approval') return result('policy', ['approval', 'release'], 'Source-bound release authorization');
    if (localePath(path) && equal(messageShape)) return result('presentation', ['core', 'tui', 'native', 'generation', 'packaging'], 'Translation values preserve keys and placeholders');
    if (generatedLocalePath(path)) return result('presentation', ['core', 'tui', 'native', 'generation', 'packaging'], 'Generated translation; canonical source and exact generated bytes must agree');
    if (path === 'packages/cli/src/help.ts' && equal(raw => emitted(raw.toString(), false, false, path, true))) return result('presentation', ['core', 'cli', 'generation', 'packaging'], 'Registered human-help literal values only');
    if (['packages/core/src/editor/themes.ts', 'mods/statusline-native/lib/editor/themes.ts'].includes(path) && equal(raw => emitted(raw.toString(), true))) return result('presentation', ['core', 'tui', 'native', 'generation', 'packaging'], 'Registered theme color value slots only');
    if (path === 'packages/core/src/release.ts' && equal(raw => emitted(raw.toString(), false, true))) return result('policy', ['core', 'release', 'generation', 'packaging'], 'Version identity only; release and installation checks remain required');
    if (/\/\.claude-plugin\/plugin\.json$/u.test(path) && equal(raw => { const value = JSON.parse(raw.toString()); delete value.version; return value; }))
        return result('policy', ['release', 'generation', 'packaging'], 'Generated Mod version identity');
    const testFamily = sourceFamilies && !productPath(path) ? impactTestFamily(path) as Check | undefined : undefined;
    if (testFamily) {
        return result('tests', [testFamily, ...(testFamily === 'generation' ? ['core' as const] : [])], 'Tracked source test with an impact family');
    }
    if (sourcePolicy?.buildInputs.has(path) && !productPath(path))
        return result('build', ['build', 'packaging'], 'Declared workspace or project input requires payload comparison');
    if (/^(?:packages\/[^/]+\/test\/|mods\/[^/]+\/tests\/|tools\/[^/]+\/test\/)/u.test(path)) {
        const family = path.startsWith('mods/') ? path.split('/')[1]!.replace(/^statusline-/u, '') : path.split('/')[1];
        const check = family as Check;
        if (!CHECKS.includes(check) || check === 'source') {
            const consumer = sourceFamilies && !path.startsWith('mods/') && fixtureFamily(path, sourceFamilies);
            if (consumer) return result('tests', [consumer], 'Fixture alongside a tracked source test');
            return result('unknown', [], 'Test family has no check registration');
        }
        return result('tests', [check, ...(check === 'generation' ? ['core' as const] : [])], 'Registered test family, including shared fixtures');
    }
    if (/^tests\//u.test(path)) return result('tests', ['core', 'platform', 'cli', 'tui', 'migration', 'archive'], 'Shared fixtures require all consuming source families');
    if (path.endsWith('.md') && /^(?:[^/]+\.md|docs\/|mods\/[^/]+\/README|packages\/[^/]+\/README|tools\/[^/]+\/README|archive\/)/u.test(path) || /^\.github\/(?:pull_request_template\.md|ISSUE_TEMPLATE\/[^/]+\.ya?ml)$/u.test(path))
        return result('documentation', contentChecks && DOCUMENT_CONTENT_PATHS.includes(path) ? ['docs', 'checks'] : ['docs'],
            'Maintained documentation or community template');
    if (extra === 'assets') return result('documentation', ['docs', 'assets'], 'Documentation asset or recorded evidence');
    if (/^archive\//u.test(path)) return result('tools', ['archive'], 'Frozen archive integrity, never regenerated');
    if (path === 'package-lock.json') return equal(runtimeLock) ? result('build', ['packaging', 'build'], 'Runtime dependency closure unchanged; compare built payload') : result('product', [], 'Runtime dependency closure changed');
    if (path === 'package.json') {
        return equal(withoutCiScripts) ? result('policy', ['checks'], 'CI command registration only') : result('build', ['packaging', 'build'], 'Build manifest change requires payload comparison');
    }
    if (/^packages\/[^/]+\/package\.json$/u.test(path) && equal(runtimeManifest)) return result('build', ['packaging', 'build'], 'Non-executable workspace metadata; verify package contract');
    if (productPath(path)) {
        if (path.endsWith('.ts') && equal(raw => emitted(raw.toString()))) return result('build', ['packaging', 'build'], 'Equivalent emitted operations; verify actual package output');
        return result('product', [], 'Product execution or runtime resource changed');
    }
    if (/^\.github\//u.test(path)) return result('policy', ['actions', 'checks', 'release'], 'Workflow, Action or repository automation');
    if (/^(?:tsconfig[^/]*\.json|\.node-version|\.gitattributes|\.gitignore|LICENSE|packages\/[^/]+\/tsconfig[^/]*\.json|mods\/[^/]+\/(?:package(?:-lock)?\.json|tsconfig\.json))$/u.test(path))
        return result('build', ['packaging', 'build'], 'Build/dependency/export settings require payload comparison');
    if (/^examples\//u.test(path)) return result('tools', ['core', 'docs'], 'Example configuration validation');
    if (path.startsWith('tools/generation/i18n/data/')) return result('build', ['build', 'generation', 'checks', 'release', 'core', 'tui', 'native', 'packaging'], 'Build-only language state; validate effective resources and compare runtime payload');
    if (path.startsWith('tools/unicode/')) return result('build', ['generation', 'core', 'packaging'], 'Unicode generator inputs require output comparison');
    if (sourceFamilies && path === 'tools/testing/installed-journeys.json')
        return result('tests', ['acceptance'], 'Installed terminal journey registry');
    if (sourceFamilies && (path === 'tools/testing/scheduler-capabilities.json' || path === 'tools/testing/fixtures/native-window.ts.txt'))
        return result('tests', ['checks'], 'Input to scheduler-managed product validation');
    const tool = path.match(/^tools\/(checks|release|build|generation|acceptance|benchmarks|migration|typescript|testing)\//u)?.[1];
    if (tool) {
        if (['build', 'generation', 'typescript'].includes(tool)) return result('build', ['build', 'generation', 'packaging'], 'Build or generation tool requires payload comparison');
        if (tool === 'checks' || tool === 'release') return result('policy', [tool], 'Check and evidence policy, independent of product behavior');
        return result('tools', tool === 'testing' ? ['core', 'platform', 'cli', 'tui', 'migration'] : [tool as Check], 'Development/acceptance tool and its consuming tests');
    }
    const consumer = sourceFamilies && fixtureFamily(path, sourceFamilies);
    if (consumer) return result('tests', [consumer], 'Fixture alongside a tracked source test');
    return result('unknown', [], 'No responsibility mapping; add a reviewed rule');
}
export function createImpactPlan(base: string, head: string): ImpactPlan {
    const old = tree(base), current = tree(head), changes: ImpactPlan['changes'] = [], checks = new Set<Check>(['actions']);
    const owners = new Map([...productionOwners(base), ...productionOwners(head)]);
    // Historical sources predating this suite retain their original obligations.
    const contentChecks = old.has('tools/checks/impact-documentation.ts') || current.has('tools/checks/impact-documentation.ts');
    const sourceFamilies = current.has(IMPACT_FAMILY_POLICY) ? new Map<string, Check>() : null;
    const sourcePolicy = sourceFamilies ? { families: sourceFamilies, buildInputs: new Set([...buildInputsAt(old), ...buildInputsAt(current)]) } : null;
    if (sourceFamilies) {
        for (const entries of [old, current]) for (const [path, blob] of entries) {
            const family = impactTestFamily(path) as Check | undefined;
            if (family && ['100644', '100755'].includes(blob.mode)) sourceFamilies.set(posix.dirname(path), family);
        }
    }
    for (const path of [...new Set([...old.keys(), ...current.keys()])].sort()) {
        const before = old.get(path), after = current.get(path);
        if (before?.oid === after?.oid && before?.mode === after?.mode) continue;
        let classified = classify(path, before, after, contentChecks, sourcePolicy);
        if (!productPath(path) && owners.has(path) && [before, after].every(blob => !blob || ['100644', '100755'].includes(blob.mode)))
            classified = { category: 'build', checks: [...new Set<Check>([...classified.checks, 'build', 'packaging'])], reason: 'Production dependency of ' + owners.get(path) + '; compare actual runtime output' };
        if (path.startsWith('tests/fixtures/') || [before, after].some(blob => blob && ['100644', '100755'].includes(blob.mode) && blob.bytes().subarray(0, 256).toString().includes('Generated by tools/generation/')))
            classified.checks.push('generation');
        changes.push({ path, category: classified.category, reason: classified.reason });
        classified.checks.forEach(check => checks.add(check));
    }
    assert(changes.length, 'Empty comparison cannot establish an impact plan');
    const unknown = changes.filter(change => change.category === 'unknown').map(change => change.path);
    const selected = [...checks].sort();
    const route = unknown.length ? 'blocked' : changes.some(change => change.category === 'product') ? 'product'
        : changes.some(change => change.category === 'build') ? 'compare' : 'maintenance';
    return { schema_version: 1, kind: 'impact-plan', base, head, tree: git('rev-parse', head + '^{tree}'), policy_sha256: impactPolicy(head),
        route, changes, checks: selected, tasks: tasksFor(selected, current.has(AGENT_ROWS_MANIFEST)), unknown };
}

export function scheduleMaintenance(plan: ImpactPlan): ImpactPlan {
    if (plan.route !== 'maintenance') return plan;
    const source = tree(plan.head);
    // Historical plans keep the task identities of the source that issued them.
    return source.has('tools/checks/impact-schedule.ts') ? { ...plan, tasks: partitionScopedTasks(plan.tasks, scopedTrees(plan, source)) } : plan;
}

export function assertPlan(value: ImpactPlan): void {
    assert.equal(value.schema_version, 1); assert.equal(value.kind, 'impact-plan');
    const source = createImpactPlan(value.base, value.head);
    const { comparison_sha256: _comparison, ...withoutComparison } = value;
    assert(['maintenance', 'product'].includes(value.route), 'Unresolved impact plan: ' + value.unknown.join(', '));
    if (source.route === 'compare') assert(value.comparison_sha256, 'Missing package comparison proof');
    if (value.comparison_sha256 !== undefined) {
        assert.match(value.comparison_sha256, /^[a-f0-9]{64}$/u, 'Invalid package comparison proof');
        assert(source.route === 'compare' || source.route === 'maintenance' && source.checks.includes('packaging'), 'Unexpected package comparison proof');
        source.route = value.route;
    }
    assert.deepEqual(withoutComparison, scheduleMaintenance(source));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: {
        base: { type: 'string' }, head: { type: 'string', default: 'HEAD' }, output: { type: 'string' },
        compare: { type: 'boolean' }, local: { type: 'boolean' },
    } });
    assert(values.base, 'Use ci:plan -- --base BASE [--head HEAD] [--output FILE] [--compare] [--local]');
    let plan = createImpactPlan(git('rev-parse', values.base + '^{commit}'), git('rev-parse', values.head + '^{commit}'));
    if (values.compare && needsPackageComparison(plan)) {
        assert(values.output, 'Package comparison requires --output FILE');
        const { resolveComparison } = await import('./impact-comparison.ts');
        await resolveComparison(plan, resolve(values.output) + '.package', { local: values.local });
    }
    plan = scheduleMaintenance(plan);
    if (plan.route === 'maintenance') checkScopedSchedule(plan, scopedTrees(plan));
    if (values.output) fs.writeFileSync(values.output, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
    const view = values.local ? localCheckList(plan)
        : plan.route === 'product' ? { ...plan, product_checks: productResponsibilities(plan.checks) } : plan;
    console.log(JSON.stringify(view, null, 2));
    if (plan.route === 'blocked') process.exitCode = 1;
}
