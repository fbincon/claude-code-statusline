import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { DEFAULT_RUNTIME_DIRECTORY, FILE_RULES, layoutRelative, roleRelative, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { guardArtifactPath, inspectOwnedDirectory, OwnedFileError, readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { assertLayoutWritable, assertRuntimeOverrideWritable, runtimeOverrideLockRoot, usesLegacyLocks } from '../config/layout.js';
import type { RuntimeDirectories } from './context.js';

export const RUNTIME_ROLES = [
    'turns', 'submissions', 'active-subagents', 'session-effort', 'live', 'agent-durations',
    'usage', 'legacy-usage', 'git-cache',
] as const satisfies readonly FileRole[];
export type RuntimeRole = typeof RUNTIME_ROLES[number];
export const LEGACY_USAGE_LEDGER = 'state.json';
export const CURRENT_USAGE_LEDGER = posix.basename(layoutRelative('current', FILE_RULES.usage.path + '/' + LEGACY_USAGE_LEDGER));
export const USAGE_LEDGER_LOCK = LEGACY_USAGE_LEDGER + '.lock';

function selectedRoot(context: RuntimeDirectories, role: RuntimeRole): string {
    return FILE_RULES[role].root === 'runtime' ? context.runtimeRoot : context.cacheRoot;
}

function usesDefaultRoot(context: RuntimeDirectories, role: RuntimeRole): boolean {
    const defaultRoot = FILE_RULES[role].root === 'runtime' && context.layout !== 'current'
        ? join(context.configDir, DEFAULT_RUNTIME_DIRECTORY) : context.configDir;
    return !context.runtimeOverride && selectedRoot(context, role) === defaultRoot;
}

export function runtimePath(context: RuntimeDirectories, role: RuntimeRole, ...names: string[]): string {
    const root = selectedRoot(context, role);
    const directory = context.layout === 'current' && usesDefaultRoot(context, role)
        ? roleRelative(role, 'current') : FILE_RULES[role].path;
    return join(root, directory, ...names);
}

export function runtimeSessionPath(context: RuntimeDirectories, role: 'turns' | 'live' | 'agent-durations', session: string): string {
    return runtimePath(context, role, sha256(session) + '.json');
}

export function runtimeLockPath(context: RuntimeDirectories, role: RuntimeRole, ...names: string[]): string {
    if (context.layout === 'current' && usesDefaultRoot(context, role)) {
        // Locks shared with an earlier installation remain in their original
        // namespace. A separate file would not coordinate an old writer.
        if (usesLegacyLocks(context.configDir)) return join(context.configDir, roleRelative(role, 'legacy'), ...names);
        return join(context.configDir, roleRelative('runtime-locks', 'current'), role, ...names);
    }
    return join(runtimeLockRoot(context, role), FILE_RULES[role].path, ...names);
}

/** A reviewed cross-volume relocation shares the old lock root. */
export function runtimeLockRoot(context: RuntimeDirectories, role: RuntimeRole): string {
    const root = selectedRoot(context, role);
    return usesDefaultRoot(context, role) ? root : runtimeOverrideLockRoot(context.configDir, root);
}

export function guardRuntimeLock(context: RuntimeDirectories, role: RuntimeRole, path: string): void {
    guardRuntimeArtifact(runtimeLockRoot(context, role), path, { sharedRoot: context.configDir });
}

export function runtimeSessionLock(context: RuntimeDirectories, role: 'turns' | 'live' | 'agent-durations' | 'submissions',
    fileName: string): string {
    return runtimeLockPath(context, role, fileName.slice(0, -5) + '.lock');
}

export function usageLedgerName(context: RuntimeDirectories): string {
    return context.layout === 'current' && usesDefaultRoot(context, 'usage') ? CURRENT_USAGE_LEDGER : LEGACY_USAGE_LEDGER;
}

/** Recheck while holding the affected writer lock. An already running worker
 * must start with a fresh context after the active layout changes. */
export function assertRuntimeWritable(context: RuntimeDirectories, role: RuntimeRole, ...names: string[]): void {
    const { configDir } = context;
    if (!usesDefaultRoot(context, role)) {
        assertRuntimeOverrideWritable(configDir, selectedRoot(context, role), [FILE_RULES[role].path, ...names].join('/'));
        return;
    }
    const layout = assertLayoutWritable(configDir, [roleRelative(role, 'legacy'), ...names].join('/'));
    if ((context.layout ?? 'legacy') !== layout)
        throw new ConfigError('migration.changed', {}, 'configuration_conflict');
}

/** Check ownership within product storage. The Claude configuration root may
 * be shared, including when a cache resolves its existing root alias. */
export function guardRuntimeArtifact(root: string, path: string,
    { sharedRoot, directory = false }: { sharedRoot?: string; directory?: boolean } = {}): void {
    guardArtifactPath(root, path);
    let parent = resolve(root);
    const shared = sharedRoot !== undefined && (relative(parent, sharedRoot) === '' || relative(parent, resolvedPath(sharedRoot)) === '');
    if (!shared && !inspectOwnedDirectory(parent)) return;
    const descendants = relative(parent, directory ? path : dirname(path));
    if (descendants === '') return;
    for (const name of descendants.split(sep)) {
        parent = join(parent, name);
        if (!inspectOwnedDirectory(parent)) return;
    }
}

/** Check the selected root before opening a product-owned runtime artifact. */
export function readRuntimeArtifact(root: string, path: string, maxBytes: number,
    read: (path: string, maxBytes: number) => Buffer | null = readOwnedFile, sharedRoot?: string): Buffer | null {
    guardRuntimeArtifact(root, path, { sharedRoot });
    const bytes = read(path, maxBytes);
    if (bytes !== null && bytes.length > maxBytes)
        throw new OwnedFileError('size', path);
    return bytes;
}
