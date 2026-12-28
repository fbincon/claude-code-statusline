import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportProtection, type StorageRoots } from '@fbincon/statusline-platform/file-locations';
import { globalPackageRoot, productRoot } from '@fbincon/statusline-platform/npm';
import { runtimeDirectories } from '../runtime/context.js';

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
        for (let dir = dirname(installed); ; dir = dirname(dir)) {
            if (globalPackageRoot(dir) === installed) { roots.prefix = dir; break; }
            if (dir === dirname(dir)) break;
        }
    }
    return exportProtection(roots);
}
