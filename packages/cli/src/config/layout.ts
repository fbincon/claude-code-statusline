import { AsyncLocalStorage } from 'node:async_hooks';
import { lstatSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import {
    CONFIGURATION_LIMIT, FILE_ROLES, FILE_RULES, PRODUCT_ROOT, fileRule, layoutRelative, legacyName,
    roleRelative, type FileRole, type Layout,
} from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import { guardArtifactPath } from '@fbincon/statusline-platform/file-access';
import { sharedLockIfPresent } from '@fbincon/statusline-platform/files';
import { claimLayoutRoot, directoryIdentity, inactiveStamp, readBaseline } from '@fbincon/statusline-platform/layout';
import { layoutOf, layoutRecord, selectedLayout, withLayout } from '@fbincon/statusline-platform/layout-selection';
export { layoutOf, layoutRecord, withLayout };
export { contentStamp } from '@fbincon/statusline-platform/layout';
export type { Layout };

const migrating = new AsyncLocalStorage<string>();

function ownership(path: string): never {
    throw new ConfigError('migration.ownership', { path }, 'configuration_conflict');
}

/** Only the transaction coordinator, while holding the administration lock,
 * may run official operations while normal writers are excluded. */
export function duringMigration<T>(directory: string, action: () => T): T {
    return migrating.run(directory, action);
}

export function usesLegacyLocks(directory: string): boolean {
    const record = layoutRecord(directory);
    return record?.legacy_locks ?? (selectedLayout(directory) !== 'current');
}

export function layoutName(directory: string, name: string): string {
    if ((name === FILE_RULES['admin-lock'].path || name === FILE_RULES['config-lock'].path) && usesLegacyLocks(directory))
        return name;
    return layoutRelative(layoutOf(directory), name);
}

export function layoutPath(directory: string, name: string, ...parts: string[]): string {
    return join(directory, layoutName(directory, [name, ...parts].join('/')));
}

export function rolePath(directory: string, role: FileRole, ...parts: string[]): string {
    return layoutPath(directory, roleRelative(role, 'legacy'), ...parts);
}

const legacyEvidence = FILE_ROLES.filter(role => {
    const rule = fileRule(role);
    return roleRelative(role, 'legacy') !== roleRelative(role, 'current') && rule.write !== 'lock' &&
        role !== 'package-state' && role !== 'transactions' && role !== 'editor-bridge';
}).map(role => roleRelative(role, 'legacy'));

function exists(path: string): boolean {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

function hasLegacyData(directory: string): boolean {
    return legacyEvidence.some(name => exists(join(directory, name))) ||
        (['config-skill', 'editor-skill'] as const).some(role =>
            exists(join(directory, FILE_RULES[role].path, '.claude-statusline-owner.json')));
}

export function needsMigration(directory: string): boolean {
    return layoutOf(directory) === 'legacy' && (layoutRecord(directory) !== null || hasLegacyData(directory));
}

/** Only installation can choose the new layout implicitly, and only when
 * the configuration root has no evidence of an existing installation. */
export function withInstallationLayout<T>(directory: string, action: () => T): T {
    if (selectedLayout(directory) || layoutRecord(directory)) return action();
    if (hasLegacyData(directory)) return withLayout(directory, 'legacy', action);
    if (exists(join(directory, PRODUCT_ROOT))) ownership(join(directory, PRODUCT_ROOT));
    return withLayout(directory, 'current', action);
}

/** The new root has been reserved exclusively. A legacy writer that passed
 * its preflight before that reservation must have released its locks and
 * left neither a transaction nor data before we can select the new paths. */
function recheckFreshRoot(directory: string): void {
    function reserve(role: 'config-lock' | 'admin-lock', check: () => void): void {
        const path = join(directory, roleRelative(role, 'legacy'));
        guardArtifactPath(directory, path);
        const release = sharedLockIfPresent(path);
        try { check(); }
        finally { release?.(); }
    }
    reserve('admin-lock', () => reserve('config-lock', () => {
        const transactions = join(directory, roleRelative('transactions', 'legacy'));
        guardArtifactPath(directory, transactions);
        if (hasLegacyData(directory) || exists(transactions) && readdirSync(transactions).some(name => name.endsWith('.json')))
            throw new ConfigError('migration.changed', {}, 'configuration_conflict');
    }));
}

export function ensureLayout(directory: string): void {
    const planned = layoutOf(directory), record = layoutRecord(directory);
    if (record) {
        if (planned !== record.active) throw new ConfigError('migration.changed', {}, 'configuration_conflict');
        return;
    }
    if (planned === 'legacy') return;
    if (hasLegacyData(directory)) throw new ConfigError('migration.changed', {}, 'configuration_conflict');
    try { claimLayoutRoot(directory, 'current', () => recheckFreshRoot(directory)); }
    catch (error) {
        if (error instanceof ConfigError) throw error;
        if (!exists(join(directory, PRODUCT_ROOT))) throw new ConfigError('migration.changed', {}, 'configuration_conflict');
        ownership(join(directory, PRODUCT_ROOT));
    }
}

export function migrationPending(directory: string): boolean {
    if (!layoutRecord(directory)) return false;
    const path = join(directory, FILE_RULES.migration.path);
    if (!exists(path)) return false;
    guardArtifactPath(directory, path);
    return true;
}

function assertNoMigration(directory: string): void {
    if (migrating.getStore() !== directory && migrationPending(directory)) {
        const quoted = "'" + directory.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''") + "'";
        throw new ConfigError('migration.pending', {
            command: 'claude-statusline migrate --resume --dry-run --config-dir ' + quoted,
        }, 'configuration_conflict');
    }
}

const treeRoots = new Set(FILE_ROLES.filter(role => fileRule(role).tree)
    .flatMap(role => [roleRelative(role, 'legacy'), roleRelative(role, 'current'), fileRule(role).path]));
const usageTrees = new Set([roleRelative('usage', 'legacy'), roleRelative('usage', 'current')]);
function checkInactive(root: string, name: string, expected: string | undefined): void {
    const path = join(root, name);
    try {
        // The usage writer reserves a session bucket before touching the
        // individual immutable pages. Each page is checked separately.
        const bucket = usageTrees.has(posix.dirname(name)) && /^[0-9a-f]{64}$/u.test(posix.basename(name));
        if (inactiveStamp(root, name, CONFIGURATION_LIMIT, treeRoots.has(name) || bucket) === expected) return;
    } catch { /* Foreign, oversized or unreadable inactive files also block publication. */ }
    throw new ConfigError('migration.conflict', { path }, 'configuration_conflict');
}

/** A saved draft can predate a layout switch. Check again under its writer
 * lock. The inactive copy is compared with its cutover value, never with
 * the current draft (which may legitimately have moved on). */
export function assertLayoutWritable(directory: string, name?: string): Layout {
    assertNoMigration(directory);
    const record = layoutRecord(directory);
    const layout = selectedLayout(directory) ?? record?.active ?? 'legacy';
    if (migrating.getStore() === directory) return layout;
    // An unmarked product root cannot attract a new legacy write while a
    // fresh claim is pending. Existing legacy installations still work
    // alongside an unrelated directory with that name.
    if (!record && layout === 'legacy' && name && exists(join(directory, PRODUCT_ROOT)) && !hasLegacyData(directory))
        ownership(join(directory, PRODUCT_ROOT));
    if (record ? layout !== record.active : layout === 'current' && name)
        throw new ConfigError('migration.changed', {}, 'configuration_conflict');
    if (!name || !record) return layout;
    const logical = legacyName(name);
    const other = layoutRelative(layout === 'legacy' ? 'current' : 'legacy', logical);
    if (other !== layoutRelative(layout, logical))
        checkInactive(directory, other, readBaseline(directory, record.baseline).get(logical));
    return layout;
}

/** An explicit external runtime retains its internal file names on both
 * volumes. Its previous lock namespace remains shared after the move. */
export function sameRuntimeRoot(left: string, right: string): boolean {
    return normalizedPath(resolvedPath(left)) === normalizedPath(resolvedPath(right));
}

export function runtimeOverrideLockRoot(directory: string, override: string): string {
    const move = layoutRecord(directory)?.runtime;
    if (!move || ![...move.prior.map(root => root.source), move.source, move.target].some(path => sameRuntimeRoot(override, path))) return override;
    const anchor = move.prior[0] ?? move;
    if (directoryIdentity(anchor.source) !== anchor.sourceIdentity || directoryIdentity(move.target) !== move.targetIdentity)
        return ownership(override);
    return anchor.source;
}

export function assertRuntimeOverrideWritable(directory: string, override: string, name: string): void {
    assertNoMigration(directory);
    const move = layoutRecord(directory)?.runtime;
    if (!move || migrating.getStore() === directory) return;
    const retired = [...move.prior, move];
    if (retired.some(root => sameRuntimeRoot(override, root.source)))
        throw new ConfigError('migration.runtime', { source: override, target: move.target }, 'configuration_conflict');
    if (sameRuntimeRoot(override, move.target)) {
        runtimeOverrideLockRoot(directory, override);
        for (const previous of retired) {
            if (directoryIdentity(previous.source) !== previous.sourceIdentity) ownership(previous.source);
            checkInactive(previous.source, name, readBaseline(directory, previous.baseline).get('external/' + name));
        }
    }
}
