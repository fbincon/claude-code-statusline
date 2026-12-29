import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { sharedLockIfPresent } from '@fbincon/statusline-platform/files';
import { inspectOwnedDirectory } from '@fbincon/statusline-platform/file-access';
import { runtimeOverrideLockRoot, type Layout } from '../config/layout.js';
import { CURRENT_USAGE_LEDGER, guardRuntimeArtifact, LEGACY_USAGE_LEDGER, RUNTIME_ROLES, USAGE_LEDGER_LOCK, type RuntimeRole } from './artifact.js';
import { assertReplayDrained, REPLAY_FILE, REPLAY_QUEUE_FILE } from './usage-replay.js';

export type RuntimeMigrationDisposition = 'directory' | 'data' | 'derived' | 'lock' | 'unknown';
const hash = /^[a-f0-9]{64}$/u;
const sessionData = /^[a-f0-9]{64}\.json$/u;
const sessionLock = /^[a-f0-9]{64}\.lock$/u;
const usagePage = /^[bm]-[a-f0-9]{64}\.json$/u;
const gitSample = /^(?:(?:branch|diff|display)-)?[a-f0-9]{64}\.json$/u;
const gitLock = /^(?:\.display-pruned|display-[a-f0-9]{2})\.lock$/u;

export function runtimeMigrationName(role: RuntimeRole, name: string, target: Layout): string {
    if (role !== 'usage' || (name !== LEGACY_USAGE_LEDGER && name !== CURRENT_USAGE_LEDGER)) return name;
    return target === 'current' ? CURRENT_USAGE_LEDGER : LEGACY_USAGE_LEDGER;
}

/** Relative paths inside a registered runtime role. Keeping a role private
 * doesn't grant the migrator permission to copy unrelated files inside it. */
export function runtimeMigrationEntry(role: RuntimeRole, name: string, kind: 'directory' | 'file',
    layout: Layout): RuntimeMigrationDisposition {
    if (!name) {
        if (role === 'legacy-usage' && kind === 'file') return 'data';
        if (FILE_RULES[role].tree && kind === 'directory') return 'directory';
        return 'unknown';
    }
    const [first, second, extra] = name.split('/', 3);
    if (kind === 'directory')
        return second === undefined && (role === 'usage' || role === 'active-subagents') && hash.test(first!) ? 'directory' : 'unknown';
    if (extra !== undefined) return 'unknown';
    switch (role) {
        case 'turns':
        case 'submissions':
        case 'live':
        case 'agent-durations':
            if (second !== undefined) return 'unknown';
            return sessionData.test(name) ? 'data' : sessionLock.test(name) ? 'lock' : 'unknown';
        case 'active-subagents':
            if (second === undefined || !hash.test(first!)) return 'unknown';
            return sessionData.test(second) ? 'data' : second === 'publish.lock' ? 'lock' : 'unknown';
        case 'session-effort':
            return name === 'observations.json' ? 'data' : name === 'observations.lock' ? 'lock' : 'unknown';
        case 'usage':
            if (second !== undefined) return hash.test(first!) && usagePage.test(second) ? 'data' : 'unknown';
            if (name === runtimeMigrationName(role, LEGACY_USAGE_LEDGER, layout)) return 'data';
            if (name === USAGE_LEDGER_LOCK || name === REPLAY_QUEUE_FILE + '.lock') return 'lock';
            if (name === REPLAY_FILE || name === REPLAY_QUEUE_FILE || /^render-[a-f0-9]{64}\.json$/u.test(name)) return 'derived';
            return 'unknown';
        case 'git-cache':
            return gitLock.test(name) ? 'lock' : gitSample.test(name) || name === '.display-pruned' ? 'derived' : 'unknown';
        case 'legacy-usage':
            return 'unknown';
    }
}

interface RuntimeTree {
    root: string;
    directory: string;
    role: RuntimeRole;
    layout: Layout;
}

function runtimeTrees(configDir: string, overrides: readonly string[]): RuntimeTree[] {
    const trees: RuntimeTree[] = [];
    const external = new Set(overrides.flatMap(root => [root, runtimeOverrideLockRoot(configDir, root)]));
    for (const role of RUNTIME_ROLES) {
        if (!FILE_RULES[role].tree) continue;
        for (const layout of ['legacy', 'current'] as const)
            trees.push({ root: configDir, directory: join(configDir, roleRelative(role, layout)), role, layout });
        for (const root of external)
            trees.push({ root, directory: join(root, FILE_RULES[role].path), role, layout: 'legacy' });
    }
    return trees;
}

function lockTrees(configDir: string, trees: readonly RuntimeTree[]): RuntimeTree[] {
    const locksRoot = join(configDir, roleRelative('runtime-locks', 'current'));
    const current = RUNTIME_ROLES.filter(role => FILE_RULES[role].tree).map(role => ({
        root: configDir, directory: join(locksRoot, role), role, layout: 'current' as const,
    }));
    return [...trees, ...current];
}

function existingLocks(configDir: string, trees: readonly RuntimeTree[]): string[] {
    const result = new Set<string>();
    function visit(tree: RuntimeTree, names: string[] = []): void {
        const path = join(tree.directory, ...names);
        guardRuntimeArtifact(tree.root, path, { sharedRoot: configDir, directory: true });
        if (!inspectOwnedDirectory(path)) return;
        for (const entry of readdirSync(path, { withFileTypes: true })) {
            const child = [...names, entry.name], name = child.join('/');
            if (runtimeMigrationEntry(tree.role, name, 'file', tree.layout) === 'lock') {
                const target = join(path, entry.name);
                guardRuntimeArtifact(tree.root, target, { sharedRoot: configDir });
                result.add(target);
            } else if (tree.role === 'active-subagents' && runtimeMigrationEntry(tree.role, name, 'directory', tree.layout) === 'directory')
                visit(tree, child);
        }
    }
    for (const tree of trees) visit(tree);
    return [...result].sort();
}

/** A read-only check for review. Recheck while the usage locks are held
 * before publishing a different layout. */
export function assertRuntimeReplaysDrained(configDir: string, overrides: readonly string[] = [], now = Date.now()): void {
    for (const { root, directory, role } of runtimeTrees(configDir, overrides))
        if (role === 'usage') assertReplayDrained(root, directory, configDir, now);
}

/** The caller already owns administration/configuration locks and has
 * identified old sessions. Retain every existing runtime lock identity,
 * including the earlier lock root of a relocated external directory. Take
 * these nonblocking because an active runtime writer may nest another lock. */
export function withRuntimeMigrationLocks<T>(configDir: string, action: () => T, overrides: readonly string[] = []): T {
    const trees = runtimeTrees(configDir, overrides), locations = lockTrees(configDir, trees);
    const paths = existingLocks(configDir, locations);
    const releases: Array<() => void> = [];
    let operationFailure: { error: unknown } | undefined;
    try {
        for (const path of paths) {
            try {
                const release = sharedLockIfPresent(path);
                if (!release) throw new Error('The previously observed lock disappeared');
                releases.push(release);
            }
            catch (cause) { throw new Error('Cannot reserve runtime storage during migration: ' + path, { cause }); }
        }
        const current = existingLocks(configDir, locations);
        if (current.length !== paths.length || current.some((path, i) => path !== paths[i]))
            throw new Error('Runtime locks changed during migration review');
        for (const { root, directory, role } of trees)
            if (role === 'usage') assertReplayDrained(root, directory, configDir);
        const result = action();
        if (result !== null && typeof result === 'object' && 'then' in result)
            throw new TypeError('Runtime migration lock callbacks must be synchronous');
        return result;
    }
    catch (error) {
        operationFailure = { error };
        throw error;
    }
    finally {
        const failures: unknown[] = [];
        while (releases.length) {
            try { releases.pop()!(); }
            catch (error) { failures.push(error); }
        }
        if (failures.length)
            throw new AggregateError(operationFailure ? [operationFailure.error, ...failures] : failures,
                'A reserved runtime lock changed during migration');
    }
}
