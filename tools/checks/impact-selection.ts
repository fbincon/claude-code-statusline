/** Reconcile the scoped obligation from Git with the output observed during build. */
import assert from 'node:assert/strict';
import { canonical, hash } from './impact-content.ts';
import { scopedCheckSources, scopedFileRange, type ScopedTrees } from './impact-budget.ts';
import type { Check, ImpactTask } from './impact-plan.ts';

interface InventoryTest {
    source: string;
    output: string;
    groups: readonly string[];
}

export interface ScopedFamilyEvidence {
    status: 'executed' | 'removed';
    file_count: number;
    selection_sha256: string;
    removed_sources?: string[];
}

function comparePaths(a: string, b: string) {
    return a < b ? -1 : a > b ? 1 : 0;
}

export function selectScopedFamily(task: ImpactTask, check: Check, trees: ScopedTrees, tests: readonly InventoryTest[]) {
    const { selected, removed } = scopedCheckSources(check, trees);
    const family = tests.filter(test => test.groups.includes('impact:' + check));
    assert.deepEqual([...new Set(family.map(test => test.source))].sort(), selected,
        'Scoped compiled test inventory differs from the planned source: ' + check);
    assert(family.length === selected.length && family.every(test => test.groups.includes('source')) &&
        new Set(family.map(test => test.output)).size === family.length,
        'Invalid compiled outputs for scoped family: ' + check);
    const inRange = new Set(scopedFileRange(task, selected));
    const rows = family.filter(test => inRange.has(test.source))
        .sort((a, b) => comparePaths(a.source, b.source) || comparePaths(a.output, b.output));
    const evidence: ScopedFamilyEvidence = {
        status: rows.length ? 'executed' : 'removed',
        file_count: rows.length,
        selection_sha256: hash(canonical(rows.map(row => [row.source, row.output]))),
        ...(removed.length ? { removed_sources: removed } : {}),
    };
    return { files: rows.map(row => row.output).sort(), evidence };
}
