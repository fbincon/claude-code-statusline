/** Scheduling policy for new scoped executions. Historical receipts never run this check. */
import assert from 'node:assert/strict';
import { tree, type Blob } from './impact-content.ts';
import { impactTestFamily, IMPACT_FAMILY_POLICY } from './impact-families.ts';
import type { Check, ImpactPlan, ImpactTask } from './impact-plan.ts';

const MINUTE = 60_000;
export const SCOPED_COMMAND_MS = 15 * MINUTE;
export const SCOPED_HOSTED_JOB_MS = 360 * MINUTE;
const SETUP_UPLOAD_MS = 25 * MINUTE;
const FILE_ADMISSION_MS = 5_000;
export function familyAdmissionMs(files: number): number {
    assert(Number.isSafeInteger(files) && files > 0, 'Empty scoped test family');
    // The previously accepted family window plus dispatch allowance for the
    // actual inventory. Only admission stops at its end; the final file keeps 15m.
    return SCOPED_COMMAND_MS + files * FILE_ADMISSION_MS;
}
export function familyEnvelopeMs(files: number): number {
    return familyAdmissionMs(files) + SCOPED_COMMAND_MS + 80_000; // startup, two handoffs, exit
}
export function scopedSourceFiles(check: Check, paths: readonly string[]): string[] {
    const pkg = ['core', 'platform', 'cli', 'tui'].includes(check);
    const prefix = pkg ? 'packages/' + check + '/test/' : check === 'migration' ? 'tools/migration/' : 'tools/' + check + '/test/';
    return paths.filter(path => path.startsWith(prefix) && path.endsWith('.test.ts') && path !== 'tools/migration/ts-04/test/installed.test.ts')
        .map(path => (pkg ? path.replace('/test/', '/dist/test/') : 'dist/typescript/' + path).slice(0, -3) + '.js').sort();
}

export interface ScopedTrees {
    head: readonly string[];
    base: readonly string[];
}
export type ScopedSources = readonly string[] | ScopedTrees;

export function scopedTrees(plan: ImpactPlan, head = tree(plan.head)): ScopedSources {
    if (!head.has(IMPACT_FAMILY_POLICY)) return [...head.keys()];
    const regularPaths = (entries: ReadonlyMap<string, Blob>) =>
        [...entries].filter(([, blob]) => blob.mode === '100644' || blob.mode === '100755').map(([path]) => path);
    return { head: regularPaths(head), base: regularPaths(tree(plan.base)) };
}

export function scopedCheckSources(check: Check, files: ScopedTrees): { selected: string[]; removed: string[] } {
    const family = (path: string) => impactTestFamily(path) === check;
    const selected = files.head.filter(family).sort();
    const removed = selected.length ? [] : files.base.filter(family).sort();
    assert(selected.length || removed.length, 'Empty scoped test family: ' + check);
    return { selected, removed };
}

export function scopedFileRange(task: ImpactTask, selected: readonly string[]): readonly string[] {
    const range = task.file_range;
    if (!range) return selected;
    assert(task.checks.length === 1 && Number.isSafeInteger(range.offset) && range.offset >= 0 &&
        Number.isSafeInteger(range.count) && range.count > 0 && range.offset + range.count <= selected.length,
    'Invalid scoped test file range: ' + task.id);
    return selected.slice(range.offset, range.offset + range.count);
}

export function estimatedScopedTaskMs(task: ImpactTask, files: ScopedSources): number {
    let total = SETUP_UPLOAD_MS;
    if (task.checks.some(check => !['actions', 'docs', 'assets'].includes(check))) total += SCOPED_COMMAND_MS; // build, once
    for (const check of task.checks) {
        if (['actions', 'docs', 'assets', 'archive', 'approval'].includes(check)) total += SCOPED_COMMAND_MS;
        else if (check === 'packaging') total += 60 * MINUTE; // optional four 10m build commands and installation smoke
        else if (check === 'native' || check === 'runtime' || check === 'agent-rows') total += 40 * MINUTE; // validation, tests, exact types and tsc
        else {
            if (check === 'generation') total += SCOPED_COMMAND_MS; // resources --check
            const count = 'head' in files ? scopedFileRange(task, scopedCheckSources(check, files).selected).length
                : scopedSourceFiles(check, files).length;
            if (count || !('head' in files)) total += familyEnvelopeMs(count);
        }
    }
    return total;
}
/** Determine the size of a single-check shard from the same hosted budget used to admit it. */
export function scopedShardSize(task: ImpactTask, files: ScopedTrees): number {
    const single = estimatedScopedTaskMs({ ...task, file_range: { offset: 0, count: 1 } }, files);
    const size = 1 + Math.floor((SCOPED_HOSTED_JOB_MS - single) / FILE_ADMISSION_MS);
    assert(size > 0, 'Single file cannot fit the hosted task budget: ' + task.id);
    return size;
}

export function scopedTaskBudget(task: ImpactTask, files: ScopedSources): number {
    const total = estimatedScopedTaskMs(task, files);
    assert(total <= SCOPED_HOSTED_JOB_MS, 'Scoped task ' + task.id + ' needs ' + Math.ceil(total / MINUTE) +
        ' minutes including setup and upload; partition the task before scheduling');
    return total;
}
export function checkScopedSchedule(plan: ImpactPlan, files: ScopedSources): void {
    if (plan.route === 'maintenance') for (const task of plan.tasks) scopedTaskBudget(task, files);
}
