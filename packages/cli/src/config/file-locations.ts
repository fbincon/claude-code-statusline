import { fileURLToPath } from 'node:url';
import { exportProtection, watchedFiles, type StorageRoots } from '@fbincon/statusline-platform/file-locations';
import { watchNestedDirectoryEntries } from '@fbincon/statusline-platform/directory-watch';
import { boundPackage, globalPrefixForRoot, productRoot } from '@fbincon/statusline-platform/npm';
import { previousBinding } from '../integration/ownership.js';
import { runtimeDirectories } from '../runtime/context.js';
import { createStorage } from './storage.js';
import { layoutRecord, usesLegacyLocks } from './layout.js';

export function storageRoots(configDir: string, environment: NodeJS.ProcessEnv = process.env): StorageRoots {
    const { configDir: config, runtimeRoot: runtime, cacheRoot: cache, layout, runtimeOverride } = runtimeDirectories(configDir, environment);
    return { config, runtime, cache, layout, runtimeOverride, legacyLocks: layout === 'current' && usesLegacyLocks(config) };
}

/** Observe both layouts and the selection record. An old writer's change is
 * also a hint for the editor to reread the selected configuration. */
export function watchConfiguration(configDir: string, group: 'settings' | 'sources', hint: () => void): () => void {
    const files = watchedFiles(configDir, group, 'legacy');
    for (const [directory, names] of watchedFiles(configDir, group, 'current'))
        files.set(directory, [...new Set([...(files.get(directory) ?? []), ...names])]);
    return watchNestedDirectoryEntries(configDir, files, hint);
}

/** Locate this exporter without invoking npm or accepting a prefix from PATH. */
export function protectedLocations(configDir: string): readonly { path: string; tree: boolean }[] {
    const roots = storageRoots(configDir);
    const retainedRuntime = layoutRecord(roots.config)?.runtime;
    if (retainedRuntime) roots.retainedRuntime = [...retainedRuntime.prior.map(item => item.source),
        retainedRuntime.source, retainedRuntime.target];
    const installed = productRoot(fileURLToPath(import.meta.url));
    if (installed) {
        roots.package = installed;
        roots.prefix = globalPrefixForRoot(installed) ?? undefined;
    }
    // A temporary npx copy can export for a different, persistent installation.
    // A missing or invalid binding cannot establish another owned package.
    let retained: ReturnType<typeof boundPackage> = null;
    try {
        const launch = previousBinding(roots.config, createStorage());
        if (launch?.args.length === 1) retained = boundPackage(launch.args[0]!);
    } catch { /* Keep all known paths protected, including the binding itself. */ }
    return exportProtection(roots, retained);
}
