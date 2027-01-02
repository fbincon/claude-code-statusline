export const INSTALLED_TEST_SOURCE = 'tools/migration/ts-04/test/installed.test.ts';
const RUNTIME_MIGRATION_TESTS = new Set(['platform', 'transactions', 'json-boundaries', 'runtime-numbers']
    .map(name => `tools/migration/ts-03/test/${name}.test.ts`));
const RUNTIME_VERSION_TEST = 'tools/acceptance/test/version-command-input.test.ts';

/** Mod and archive tests have their own runners and source inventories. */
export function registeredTestSource(source: string): boolean {
    return source.endsWith('.test.ts') && !source.startsWith('archive/') && !source.startsWith('mods/');
}

export function testGroups(source: string, workspaces: readonly string[] = []): string[] {
    if (!registeredTestSource(source)) return [];
    if (source === INSTALLED_TEST_SOURCE) return ['installed'];
    const groups = ['source'];
    const productWorkspace = workspaces.some(path => path !== 'tools/testing' && source.startsWith(path + '/'));
    if (source.startsWith('packages/') || productWorkspace || RUNTIME_MIGRATION_TESTS.has(source) || source === RUNTIME_VERSION_TEST)
        groups.push('runtime');
    return groups;
}
