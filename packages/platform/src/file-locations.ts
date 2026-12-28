import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DEFAULT_RUNTIME_DIRECTORY, FILE_ROLES, fileRule } from '@fbincon/statusline-core/config/file-rules';
import { resolvedPath } from './commands.js';

export interface StorageRoots {
    config: string;
    runtime: string;
    cache: string;
    prefix?: string;
    package?: string;
}

/** Map only product storage. In particular, the Claude sessions override and
 * transcript paths are read inputs and must never become owned directories. */
export function storageLocations(roots: StorageRoots) {
    return FILE_ROLES.flatMap(role => {
        const rule = fileRule(role), root = roots[rule.root];
        return root === undefined ? [] : [{ role, rule, path: resolve(root, rule.path) }];
    });
}

function within(root: string, path: string): boolean {
    const name = relative(root, path);
    return !isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep);
}

/** Keep the reserved backup namespace and installed state protected even
 * while the runtime override redirects new samples to a different volume. */
export function exportProtection(roots: StorageRoots) {
    const locations = new Map<string, boolean>();
    const directory = (path: string) => locations.set(resolve(path), true);
    directory(join(roots.config, DEFAULT_RUNTIME_DIRECTORY));
    directory(dirname(join(roots.config, fileRule('backups').path)));
    if (!within(roots.runtime, roots.config) && !within(resolvedPath(roots.runtime), resolvedPath(roots.config)))
        directory(roots.runtime);
    if (roots.package) directory(roots.package);
    for (const { path, rule } of storageLocations(roots)) {
        locations.set(path, rule.tree);
        if (rule.root === 'cache') locations.set(resolve(roots.config, rule.path), rule.tree);
    }
    // Include descendants too. An owned subtree can be accessed via an alias
    // of one of its children even when its lexical parent is not in the path.
    return Array.from(locations, ([path, tree]) => ({ path, tree }));
}

export function watchedFiles(configDir: string, group: 'settings' | 'sources'): Map<string, string[]> {
    const directories = new Map<string, string[]>();
    for (const role of FILE_ROLES) {
        const rule = fileRule(role);
        if (rule.watch !== group) continue;
        const path = resolve(configDir, rule.path), directory = dirname(path);
        const entries = directories.get(directory) ?? [];
        entries.push(relative(directory, path));
        directories.set(directory, entries);
    }
    return directories;
}
