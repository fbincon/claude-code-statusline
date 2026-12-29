import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DEFAULT_RUNTIME_DIRECTORY, FILE_ROLES, fileRule, layoutRelative, PRODUCT_ROOT, roleRelative, type FileRole, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { guardArtifactPath, inspectOwnedDirectory } from '@fbincon/statusline-platform/file-access';
import { directoryIdentity, readBaseline, type LayoutRecord } from '@fbincon/statusline-platform/layout';
import { directoryEntries, matchFile, migrationFile, type MigrationFile, type MigrationTarget } from '@fbincon/statusline-platform/migration';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { within } from '@fbincon/statusline-platform/npm';
import { contentStamp, sameRuntimeRoot, withLayout } from '../config/layout.js';
import { MANAGED_MODS, type InstallContext } from '../integration/model.js';
import { managedModSourceFiles } from '../integration/mod-ownership.js';
import { allowedArtifact } from '../recovery/journal.js';
import { RUNTIME_ROLES, type RuntimeRole } from '../runtime/artifact.js';
import { runtimeMigrationEntry, runtimeMigrationName } from '../runtime/migration.js';
import { sourceMigrationDisposition } from '../sources/migration.js';

/** Keep the physical paths out of recovery records. Reconstruct them from
 * validated roles and suffixes after every read, including on rollback. */
export interface Item {
    role: FileRole;
    child: string;
    external: boolean;
}
export interface Entry extends Item {
    source: MigrationFile | null;
    before: MigrationFile | null;
}
export interface External {
    source: string;
    sourceIdentity: string | null;
    target: string | null;
    targetIdentity: string | null;
    parentIdentity: string | null;
}
export interface Roots {
    directory: string;
    from: Layout;
    to: Layout;
    external: External | null;
}
const fixed = FILE_ROLES.filter(role => {
    const rule = fileRule(role);
    return rule.root === 'config' && roleRelative(role, 'legacy') !== roleRelative(role, 'current') &&
        !rule.tree && rule.write !== 'lock';
});
const modRoles = ['native-mod', 'runtime-mod', 'agent-rows-mod'] as const;
export const MAX_ENTRIES = 24_000;

function runtime(role: FileRole): role is RuntimeRole {
    return (RUNTIME_ROLES as readonly string[]).includes(role);
}

function relativeName({ external, role, child }: Item): string {
    const base = external ? fileRule(role).path : roleRelative(role, 'legacy');
    return child ? base + '/' + child : base;
}

export function key(item: Item): string {
    return (item.external ? 'external/' : '') + relativeName(item);
}

export function validItem(item: Item): boolean {
    const { role, child, external } = item;
    if (typeof external !== 'boolean' || typeof child !== 'string' || child.length > 1024 ||
        /[\\:\0-\x1f]/u.test(child) || child && child.split('/').some(part => !part || part === '.' || part === '..')) return false;
    if (runtime(role)) return runtimeMigrationEntry(role, child, 'file', 'legacy') === 'data';
    if (external) return false;
    if (role === 'source-state') return child !== 'jobs' && child !== 'observations' && sourceMigrationDisposition(child) === 'copy';
    if (modRoles.some(name => name === role)) return !!child && allowedArtifact(relativeName(item));
    return fixed.includes(role) && !child;
}

export function target(roots: Roots, item: Item, side: 'source' | 'destination'): MigrationTarget {
    const layout = side === 'source' ? roots.from : roots.to;
    const root = !item.external ? roots.directory : side === 'source' ? roots.external?.source : roots.external?.target;
    if (!root || !validItem(item)) throw new Error('Invalid migration file role');
    const name = layoutRelative(item.external ? 'legacy' : layout, relativeName(item));
    return { root, path: join(root, name), maximum: fileRule(item.role).maxBytes };
}

export function separateRuntime(directory: string, source: string, target: string): void {
    if (![directory, source, target].every(value => isAbsolute(value) && value === resolve(value) && !/[\0\r\n]/u.test(value)) ||
        resolvedPath(source) !== source || resolvedPath(target) !== target ||
        [directory, source].some(root => within(target, root) || within(root, target)) ||
        within(source, directory) || within(directory, source) ||
        sameRuntimeRoot(source, target) || sameRuntimeRoot(directory, target) || sameRuntimeRoot(directory, source))
        throw new ConfigError('migration.runtime_target', { path: target }, 'configuration_conflict');
}

export function externalPlan(directory: string, source: string | undefined, destination?: string): External | null {
    if (!source) {
        if (destination) throw new ConfigError('migration.runtime_source', {}, 'configuration_conflict');
        return null;
    }
    if (within(directory, source) ||
        [PRODUCT_ROOT, DEFAULT_RUNTIME_DIRECTORY, fileRule('usage').path, fileRule('git-cache').path]
            .some(dir => within(source, join(directory, dir))))
        throw new ConfigError('migration.runtime_overlap', { path: source }, 'configuration_conflict');
    const existing = inspectOwnedDirectory(source);
    const sourceIdentity = existing ? directoryIdentity(source) : null;
    if (!destination) return { source, sourceIdentity, target: null, parentIdentity: null, targetIdentity: null };
    if (!existing) throw new ConfigError('migration.runtime_source', {}, 'configuration_conflict');
    separateRuntime(directory, source, destination);
    const parentIdentity = directoryIdentity(dirname(destination), true);
    if (directoryEntries(destination, destination, 1).length)
        throw new ConfigError('migration.runtime_target', { path: destination }, 'configuration_conflict');
    return { source, sourceIdentity, target: destination, parentIdentity,
        targetIdentity: inspectOwnedDirectory(destination) ? directoryIdentity(destination) : null };
}

/** Enumerate only the known levels of a role. Unrelated files are retained.
 * Locks, expired queues and derived views cannot become authoritative state. */
function tree(add: (item: Item) => void, directory: string, role: RuntimeRole | 'source-state', layout: Layout,
    external = false): void {
    const rule = fileRule(role);
    const start = join(directory, external ? rule.path : roleRelative(role, layout));
    guardArtifactPath(directory, start);
    if (!rule.tree) {
        add({ role, child: '', external });
        return;
    }
    let remaining = MAX_ENTRIES;
    function visit(path: string, prefix: string): void {
        for (const leaf of directoryEntries(directory, path, remaining)) {
            if (--remaining < 0) throw new Error('Migration inventory exceeds its limit');
            const name = prefix + leaf, child = join(path, leaf);
            const folder = lstatSync(child).isDirectory();
            if (role === 'source-state') {
                const action = sourceMigrationDisposition(name);
                if (action !== 'copy') continue;
                if (folder !== (name === 'jobs' || name === 'observations'))
                    throw new Error('Invalid source state path: ' + child);
                if (folder) visit(child, name + '/');
                else add({ role, child: name, external });
            } else {
                const action = runtimeMigrationEntry(role, name, folder ? 'directory' : 'file', layout);
                if (action === 'directory') visit(child, name + '/');
                else if (action === 'data') add({ role, child: runtimeMigrationName(role, name, 'legacy'), external });
                else if (action === 'unknown' &&
                    runtimeMigrationEntry(role, name, folder ? 'file' : 'directory', layout) !== 'unknown')
                    throw new Error('Invalid runtime state path: ' + child);
            }
        }
    }
    visit(start, '');
}

export function inventoryItems(context: InstallContext, roots: Roots): Item[] {
    const items = new Map<string, Item>();
    function add(item: Item): void {
        if (!validItem(item) || items.size >= MAX_ENTRIES) throw new Error('Unexpected or excessive migration data');
        items.set(key(item), item);
    }
    for (const role of fixed) {
        // Migrations prepared before takeover tracking did not snapshot
        // this role. Keep their inventory valid when neither copy exists.
        if (role === 'statusline-takeover' && !(['legacy', 'current'] as const).some(layout => {
            const path = join(roots.directory, roleRelative(role, layout));
            guardArtifactPath(roots.directory, path);
            return Boolean(lstatSync(path, { throwIfNoEntry: false }));
        })) continue;
        add({ role, child: '', external: false });
    }
    for (const layout of ['legacy', 'current'] as const) {
        for (const role of RUNTIME_ROLES) tree(add, roots.directory, role, layout);
        tree(add, roots.directory, 'source-state', layout);
        withLayout(roots.directory, layout, () => {
            for (const role of modRoles) {
                const spec = MANAGED_MODS.find(m => m.name === fileRule(role).path)!;
                for (const child of managedModSourceFiles(roots.directory, spec, context.io))
                    add({ role, child, external: false });
            }
        });
    }
    if (roots.external?.sourceIdentity) {
        for (const role of RUNTIME_ROLES) tree(add, roots.external.source, role, 'legacy', true);
    }
    return [...items.keys()].sort().map(name => items.get(name)!);
}

export function stamp(snapshot: MigrationFile | null): string | undefined {
    return snapshot ? contentStamp(snapshot.sha256, snapshot.mode) : undefined;
}

export class MigrationConflicts extends ConfigError {
    constructor(readonly paths: string[]) {
        super('migration.conflicts', { count: paths.length }, 'configuration_conflict');
    }
}

/** A later external move must check the whole retired set. An old writer
 * may have added a session which never existed on the current volume. */
export function verifyRetiredRuntime(roots: Roots, previous: LayoutRecord | null): void {
    const move = previous?.runtime;
    if (!roots.external?.target || !move) return;
    const conflicts: string[] = [];
    for (const retired of [...move.prior, move]) {
        const root = retired.source;
        separateRuntime(roots.directory, root, roots.external.target);
        if (directoryIdentity(root) !== retired.sourceIdentity)
            throw new ConfigError('migration.ownership', { path: root }, 'configuration_conflict');
        const remaining = new Map([...readBaseline(roots.directory, retired.baseline)]
            .filter(([name]) => name.startsWith('external/')));
        const check = (item: Item) => {
            const name = key(item), path = join(root, relativeName(item));
            const file = migrationFile({ root, path, maximum: fileRule(item.role).maxBytes });
            if (stamp(file) !== remaining.get(name)) conflicts.push(path);
            remaining.delete(name);
        };
        for (const role of RUNTIME_ROLES) tree(check, root, role, 'legacy', true);
        for (const name of remaining.keys()) conflicts.push(join(root, name.slice('external/'.length)));
    }
    if (conflicts.length) throw new MigrationConflicts(conflicts);
}

export function inventory(context: InstallContext, roots: Roots, record: LayoutRecord | null) {
    verifyRetiredRuntime(roots, record);
    const baseline = readBaseline(roots.directory, record?.baseline ?? null);
    const inactive = { ...roots, to: roots.from === 'legacy' ? 'current' as const : 'legacy' as const };
    const seen = new Set<string>(), conflicts: string[] = [], reconciled: string[] = [];
    const entries = inventoryItems(context, roots).map(item => {
        const source = migrationFile(target(roots, item, 'source'));
        if (item.external && !roots.external?.target) return { ...item, source, before: source };
        const path = target(inactive, item, 'destination'), before = migrationFile(path);
        if (item.external) {
            // A new volume is reviewed empty. The last transfer's digests
            // describe its retired source, not this new destination.
            if (before) conflicts.push(path.path);
            return { ...item, source, before };
        }
        const name = key(item);
        seen.add(name);
        if (stamp(before) !== baseline.get(name)) {
            if (!matchFile(source, before)) conflicts.push(path.path);
            // An old writer may have copied the selected file back verbatim.
            // Only an explicit review can establish that new inactive baseline.
            else if (roots.from === roots.to) reconciled.push(name);
        }
        return { ...item, source, before: roots.from === roots.to ? source : before };
    });
    for (const name of baseline.keys()) {
        if (!name.startsWith('external/') && !seen.has(name))
            conflicts.push(join(roots.directory, layoutRelative(inactive.to, name)));
    }
    if (conflicts.length) throw new MigrationConflicts(conflicts);
    return { entries, reconciled };
}

export function changes(entry: Entry): boolean { return !matchFile(entry.source, entry.before); }
