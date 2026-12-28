import { fileURLToPath } from 'node:url';
import { exportProtection, type StorageRoots } from '@fbincon/statusline-platform/file-locations';
import { boundPackage, globalPrefixForRoot, productRoot } from '@fbincon/statusline-platform/npm';
import { previousBinding } from '../integration/ownership.js';
import { runtimeDirectories } from '../runtime/context.js';
import { createStorage } from './storage.js';

export function storageRoots(configDir: string, environment: NodeJS.ProcessEnv = process.env): StorageRoots {
    const { configDir: config, runtimeRoot: runtime, cacheRoot: cache } = runtimeDirectories(configDir, environment);
    return { config, runtime, cache };
}

/** Locate this exporter without invoking npm or accepting a prefix from PATH. */
export function protectedLocations(configDir: string): readonly { path: string; tree: boolean }[] {
    const roots = storageRoots(configDir);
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
