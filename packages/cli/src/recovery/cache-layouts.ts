import { join } from 'node:path';
import { FILE_RULES, roleRelative, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { directoryIdentity } from '@fbincon/statusline-platform/layout';
import { layoutRecord, matchRuntimeMoveRoot, type RuntimeMoveRoot } from '../config/layout.js';
import { RUNTIME_ROLES, runtimePath, type RuntimeRole } from '../runtime/artifact.js';
import type { RuntimeContext } from '../runtime/context.js';
import { gitCachePath, gitCacheRoot } from '../runtime/git-display-snapshot.js';

const configRoles = ['source-state', 'runtime-locks', 'admin-lock', 'config-lock',
    'editor-bridge', 'agent-evidence', 'plugin-evidence'] as const;
export type InventoryRole = RuntimeRole | typeof configRoles[number];
export interface RuntimeLocation {
    root: string;
    path: string;
    role: InventoryRole;
    layout: Layout;
    protection?: 'inactive_layout' | 'retired_runtime';
    /** A recorded external root must still be the same directory. */
    identity?: string;
}

function addLocation(locations: Map<string, RuntimeLocation>, location: RuntimeLocation): void {
    const key = location.path;
    if (!locations.has(key)) locations.set(key, location);
}

/** Collect named roles only. Session inputs, transcripts, and unrelated
 * contents of an explicit runtime root are outside these locations. */
export function runtimeLocations(context: RuntimeContext): RuntimeLocation[] {
    const { configDir, cacheRoot, runtimeRoot, runtimeOverride } = context;
    const layout = context.layout ?? 'legacy', move = layoutRecord(configDir)?.runtime;
    const locations = new Map<string, RuntimeLocation>();
    const retained = move ? [...move.prior, move] : [];
    const matched = new Map<string, RuntimeMoveRoot | null>();
    for (const role of RUNTIME_ROLES) {
        const root = role === 'git-cache' ? gitCacheRoot(context) :
            FILE_RULES[role].root === 'cache' ? cacheRoot : runtimeRoot;
        const path = role === 'git-cache' ? gitCachePath(context) : runtimePath(context, role);
        if (!matched.has(root)) matched.set(root, move ? matchRuntimeMoveRoot(move, root) : null);
        const selected = matched.get(root);
        addLocation(locations, {
            root, path, role, layout: runtimeOverride ? 'legacy' : layout,
            protection: selected?.retired ? 'retired_runtime' : undefined,
            identity: selected?.identity,
        });
    }
    for (const candidate of [layout, layout === 'legacy' ? 'current' : 'legacy'] as const) {
        const protection = candidate === layout ? undefined : 'inactive_layout';
        for (const role of configRoles)
            addLocation(locations, { root: configDir, path: join(configDir, roleRelative(role, candidate)),
                role, layout: candidate, protection });
        // Preserve the other layout and default paths that an override bypassed.
        for (const role of RUNTIME_ROLES)
            addLocation(locations, { root: configDir, path: join(configDir, roleRelative(role, candidate)),
                role, layout: candidate, protection: 'inactive_layout' });
    }
    if (move) {
        const volumes = [
            ...retained.map(item => ({ path: item.source, identity: item.sourceIdentity, protection: 'retired_runtime' as const })),
            { path: move.target, identity: move.targetIdentity, protection: 'inactive_layout' as const },
        ];
        for (const { path: root, identity, protection } of volumes)
            for (const role of RUNTIME_ROLES)
                addLocation(locations, { root, path: join(root, FILE_RULES[role].path), role, layout: 'legacy',
                    protection, identity });
    }
    // The current layout's compatibility usage file sits inside the usage
    // tree. Inventory explicit files first and count their physical paths once.
    return Array.from(locations.values()).sort((left, right) =>
        Number(FILE_RULES[left.role].tree) - Number(FILE_RULES[right.role].tree) ||
        Number(left.protection !== undefined) - Number(right.protection !== undefined));
}

export function verifyRuntimeLocation(location: RuntimeLocation): void {
    if (location.identity !== undefined && directoryIdentity(location.root) !== location.identity)
        throw new Error('Recorded runtime directory identity changed');
}

/** Compare validated physical paths. Different role trees may overlap when
 * an override points into an existing store, so they cannot authorize deletion. */
export function locationKey(location: RuntimeLocation): string {
    // Real paths share physical spelling without merging separate names on
    // filesystems with directories that differ in case sensitivity.
    return resolvedPath(location.path);
}
