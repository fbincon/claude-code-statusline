/** Classify tracked Node tests by source path before build outputs exist. */
import { INSTALLED_TEST_SOURCE, registeredTestSource } from './test-sources.ts';

export const IMPACT_FAMILY_POLICY = 'tools/checks/impact-families.ts';
const PACKAGE_FAMILIES = new Set(['core', 'platform', 'cli', 'tui']);
const TOOL_FAMILIES = new Set(['checks', 'release', 'build', 'acceptance', 'benchmarks', 'migration', 'generation']);

export function isSourceImpactCheck(check: string): boolean {
    return check === 'source' || PACKAGE_FAMILIES.has(check) || TOOL_FAMILIES.has(check);
}

function workspaceImpactFamily(path: string): string {
    const [top, workspace] = path.split('/');
    const known = top === 'packages' ? PACKAGE_FAMILIES : top === 'tools' ? TOOL_FAMILIES : null;
    return workspace && known?.has(workspace) ? workspace : 'source';
}

export function impactTestFamily(path: string): string | undefined {
    if (!registeredTestSource(path) || path === INSTALLED_TEST_SOURCE) return undefined;
    return workspaceImpactFamily(path);
}
