import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { accessSync, constants } from 'node:fs';
import { DEFAULT_RUNTIME_DIRECTORY, FILE_ROLES, fileRule } from '@fbincon/statusline-core/config/file-rules';
import { resolvedPath } from './commands.js';
import { guardArtifactPath, inspectOwnedDirectory, probeDirectory } from './file-access.js';
import { packageLaunchers } from './npm.js';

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

/** Package review, confirmed replacement and doctor share the selected roots.
 * Temporary probes are restricted to existing directories. */
export function storageDirectories(roots: StorageRoots) {
    const directories = new Map<string, { root: string; probe: boolean }>();
    if (roots.runtime !== roots.config) directories.set(roots.runtime, { root: roots.runtime, probe: true });
    if (roots.cache !== roots.config) directories.set(roots.cache, { root: roots.cache, probe: true });
    directories.set(join(roots.config, DEFAULT_RUNTIME_DIRECTORY), { root: roots.config, probe: true });
    for (const { rule, path } of storageLocations(roots)) {
        if (!rule.tree || rule.format === 'bundle') continue;
        const root = roots[rule.root];
        if (root) directories.set(path, { root, probe: rule.root === 'cache' });
    }
    return directories;
}

export function inspectStorageDirectory(root: string, path: string) {
    if (path !== root) guardArtifactPath(root, path);
    return inspectOwnedDirectory(path);
}

function firstUnusableDirectory(roots: StorageRoots, check: (path: string) => void): string | null {
    for (const [path, { root, probe }] of storageDirectories(roots)) {
        try {
            if (inspectStorageDirectory(root, path) && probe) check(path);
        } catch { return path; }
    }
    return null;
}

/** Review uses metadata only. */
export function unusableStorageDirectory(roots: StorageRoots): string | null {
    return firstUnusableDirectory(roots, path => accessSync(path, constants.W_OK | constants.X_OK));
}

/** After confirmation, check actual file creation before replacing the
 * installed package. Access flags alone do not guarantee a successful write. */
export function probeStorageDirectories(roots: StorageRoots): string | null {
    return firstUnusableDirectory(roots, probeDirectory);
}

function within(root: string, path: string): boolean {
    const name = relative(root, path);
    return !isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep);
}

/** Keep the reserved backup namespace and installed state protected even
 * while the runtime override redirects new samples to a different volume. */
export function exportProtection(roots: StorageRoots, retained?: { prefix: string | null; package: string } | null) {
    const locations = new Map<string, boolean>();
    const directory = (path: string) => locations.set(resolve(path), true);
    directory(join(roots.config, DEFAULT_RUNTIME_DIRECTORY));
    directory(dirname(join(roots.config, fileRule('backups').path)));
    if (!within(roots.runtime, roots.config) && !within(resolvedPath(roots.runtime), resolvedPath(roots.config)))
        directory(roots.runtime);
    for (const root of [roots.package, retained?.package]) {
        if (!root) continue;
        directory(root);
        for (const path of packageLaunchers(root)) locations.set(path, false);
    }
    for (const { path, rule } of storageLocations(roots)) {
        locations.set(path, rule.tree);
        if (rule.root === 'cache') locations.set(resolve(roots.config, rule.path), rule.tree);
    }
    if (retained?.prefix && retained.prefix !== roots.prefix) {
        for (const role of FILE_ROLES) {
            const rule = fileRule(role);
            if (rule.root === 'prefix') locations.set(join(retained.prefix, rule.path), rule.tree);
        }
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
