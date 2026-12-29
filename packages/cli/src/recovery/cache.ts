import { lstatSync, opendirSync, type BigIntStats } from 'node:fs';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { FILE_RULES, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import type { StorageEntry, StorageKind } from '@fbincon/statusline-core/contracts/storage';
import { durableUnlink, fileIdentity, isLinkOrReparse, lock, ownedByCurrentUser } from '@fbincon/statusline-platform/files';
import { inspectOwnedFile } from '@fbincon/statusline-platform/file-access';
import { directoryIdentity } from '@fbincon/statusline-platform/layout';
import { revision } from '@fbincon/statusline-platform/hash';
import { storageFootprint } from '@fbincon/statusline-platform/storage-footprint';
import { runtimeContext, type RuntimeContext } from '../runtime/context.js';
import {
    assertRuntimeWritable, guardRuntimeArtifact, LEGACY_USAGE_LEDGER, RUNTIME_ROLES, type RuntimeRole,
} from '../runtime/artifact.js';
import { assertGitCacheWritable } from '../runtime/git-display-snapshot.js';
import { runtimeMigrationEntry } from '../runtime/migration.js';
import { sourceMigrationDisposition } from '../sources/migration.js';
import { cacheLocks, cacheProof, rebuildableCache, type RebuildableCache } from './cache-evidence.js';
import { locationKey, runtimeLocations, verifyRuntimeLocation, type RuntimeLocation } from './cache-layouts.js';

const ENTRY_LIMIT = 24_000;
type ScopedLocation = RuntimeLocation & { key: string };
type Row = { entry: StorageEntry; cache?: RebuildableCache; location: ScopedLocation };

function conflict(): never {
    throw new ConfigError('storage.error.conflict', {}, 'configuration_conflict');
}

function runtimeRole(role: FileRole): role is RuntimeRole {
    return (RUNTIME_ROLES as readonly FileRole[]).includes(role);
}

function inside(path: string, parent: string): boolean {
    const name = relative(parent, path);
    return name !== '' && name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name);
}

function statTimestamp(stat: BigIntStats): string | null {
    const date = stat.birthtimeMs > 0n ? stat.birthtime : stat.mtime;
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function contents(location: RuntimeLocation, name: string, stat: BigIntStats): [StorageKind, string[]] {
    const { role } = location;
    if (FILE_RULES[role].write === 'lock') return ['runtime', ['lock_file']];
    if (role === 'source-state') {
        if (name === 'observations' && stat.isDirectory()) return ['cache', ['cached_observation']];
        if (sourceMigrationDisposition(name) !== null) return ['runtime', ['source_state']];
        return ['unknown', ['unrecognized']];
    }
    if (!runtimeRole(role)) return ['runtime', ['runtime_data']];
    const disposition = runtimeMigrationEntry(role, name, stat.isDirectory() ? 'directory' : 'file', location.layout);
    if (disposition === 'unknown') return ['unknown', ['unrecognized']];
    if (disposition === 'lock') return ['runtime', ['lock_file']];
    // In particular, the usage replay queue and its reservation are
    // coordination data even though neither goes into a layout snapshot.
    return ['runtime', ['runtime_data']];
}

function cacheId(configDir: string, location: ScopedLocation, name: string): string {
    // A directory may distinguish case even on Windows. Keep the spelling of
    // the observed leaf, including when a replacement can no longer be read.
    return 'cache-' + revision([configDir, name ? join(location.key, name) : location.key]);
}

function unreadable(configDir: string, location: ScopedLocation, path: string, name = ''): Row {
    const id = cacheId(configDir, location, name);
    return { location, entry: {
        id, revision: revision([id, 'unreadable']), kind: 'unknown', name: basename(path),
        owner: configDir, path, bytes: null, created_at: null, references: [], reasons: ['unreadable'],
        removable: false, restorable: false,
    } };
}

function rowFor(context: RuntimeContext, location: ScopedLocation, path: string, name: string,
    stat: BigIntStats, overlaps: boolean): Row {
    const { configDir } = context;
    if (isLinkOrReparse(path, stat) || !ownedByCurrentUser(stat) ||
        !(stat.isFile() && stat.nlink === 1n || stat.isDirectory()))
        return unreadable(configDir, location, path, name);
    const id = cacheId(configDir, location, name);
    const size = Number(stat.size);
    const bytes = stat.isDirectory() ? storageFootprint(location.root, path)?.bytes ?? null
        : Number.isSafeInteger(size) && size >= 0 ? size : null;
    const [kind, reasons] = contents(location, name, stat);
    const entry: StorageEntry = {
        id, revision: '', kind, name: basename(path), owner: configDir, path, bytes, reasons, references: [],
        created_at: statTimestamp(stat), removable: false, restorable: false,
    };
    if (location.protection) entry.reasons.push(location.protection);
    if (overlaps) entry.reasons.push('overlap');
    const cache = runtimeRole(location.role) && stat.isFile() ? rebuildableCache(location.role, name) : null;
    if (cache) {
        entry.kind = 'cache';
        entry.reasons = entry.reasons.filter(reason => reason !== 'runtime_data');
        if (!entry.reasons.length && entry.bytes !== null) {
            try {
                const proof = cacheProof(context, cache, location.root, path, location.path, stat);
                entry.references = proof.references;
                if (proof.reason) entry.reasons.push(proof.reason);
                const locks = cacheLocks(context, cache);
                try {
                    for (const target of locks) {
                        guardRuntimeArtifact(target.root, target.path, { sharedRoot: configDir });
                        inspectOwnedFile(target.path, Number.MAX_SAFE_INTEGER);
                    }
                } catch {
                    entry.reasons.push('cache_writer_unlocked');
                }
                entry.revision = revision([id, path, context.layout ?? 'legacy', context.runtimeRoot,
                    context.cacheRoot, directoryIdentity(location.path),
                    locks.map(lock => lock.path), proof.fingerprint, entry.reasons, entry.references]);
                entry.removable = entry.reasons.length === 0;
            } catch { entry.reasons.push('unreadable'); }
        }
    }
    if (entry.bytes === null && !entry.reasons.includes('unreadable')) entry.reasons.push('unreadable');
    if (!entry.revision) entry.revision = revision([id, entry.bytes, entry.created_at, entry.reasons]);
    return { entry, cache: cache ?? undefined, location };
}

function scanCaches(context: RuntimeContext): { items: Row[]; incomplete: boolean } {
    const items: Row[] = [], locations: ScopedLocation[] = [];
    const physical = new Map<string, string>();
    for (const location of runtimeLocations(context)) {
        try {
            verifyRuntimeLocation(location);
            guardRuntimeArtifact(location.root, location.path, { sharedRoot: context.configDir, directory: FILE_RULES[location.role].tree });
            const stat = lstatSync(location.path, { bigint: true, throwIfNoEntry: false });
            if (!stat) continue;
            let key = locationKey(location);
            if (stat.isDirectory() || stat.isFile() && stat.nlink === 1n) {
                const { dev, ino } = fileIdentity(location.path, stat, stat.isDirectory() ? 'directory' : 'file');
                const identity = [dev, ino, stat.birthtimeNs].join('/');
                const first = physical.get(identity);
                if (first === undefined) physical.set(identity, key);
                else key = first;
            }
            locations.push({ ...location, key });
        } catch {
            items.push(unreadable(context.configDir, { ...location, key: location.path }, location.path));
        }
    }
    const seen = new Set<string>();
    let remaining = ENTRY_LIMIT, limited = false;
    for (const location of locations) {
        const tree = FILE_RULES[location.role].tree;
        const overlaps = locations.some(other => other.role !== location.role && FILE_RULES[other.role].tree &&
            (other.key === location.key || inside(location.key, other.key)));
        const add = (path: string, name: string): void => {
            const key = name ? join(location.key, name) : location.key;
            if (seen.has(key)) return;
            seen.add(key);
            let row: Row;
            try {
                const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
                if (!stat) return; // A normal cache writer may already have retired it.
                row = rowFor(context, location, path, name, stat, overlaps);
            } catch { row = unreadable(context.configDir, location, path, name); }
            items.push(row);
        };
        if (!tree) {
            add(location.path, '');
            continue;
        }
        // Make an alias of an already scanned tree count once. A nested
        // separately registered location likewise owns its own footprint.
        if (seen.has(location.key)) continue;
        seen.add(location.key);
        try {
            const stream = opendirSync(location.path);
            try {
                for (let item = stream.readSync(); item; item = stream.readSync()) {
                    if (--remaining < 0) {
                        limited = true;
                        break;
                    }
                    const key = join(location.key, item.name);
                    if (locations.some(other => other !== location &&
                        (other.key === key && FILE_RULES[other.role].tree || inside(other.key, key)))) {
                        // The nested role gets its own rows. A foreign hybrid
                        // tree cannot establish all other ownership evidence.
                        if (!locations.some(other => other.key === key)) limited = true;
                        continue;
                    }
                    add(join(location.path, item.name), item.name);
                }
            } finally { stream.closeSync(); }
        } catch { items.push(unreadable(context.configDir, location, location.path)); }
        if (remaining < 0) break;
    }
    return { items, incomplete: limited || items.some(({ entry }) =>
        entry.bytes === null || entry.reasons.includes('unreadable')) };
}

export function reviewCaches(configDir: string, environment: NodeJS.ProcessEnv = process.env):
    { rows: StorageEntry[]; incomplete: boolean } {
    const scan = scanCaches(runtimeContext(configDir, environment));
    return { rows: scan.items.map(item => item.entry), incomplete: scan.incomplete };
}

function removeReviewedCache(context: RuntimeContext, item: Row, expected: string): void {
    const { entry, location } = item;
    const cache = item.cache ?? conflict();
    function recheck(): void {
        const stat = lstatSync(entry.path, { bigint: true, throwIfNoEntry: false });
        verifyRuntimeLocation(location);
        const actual = stat ? rowFor(context, location, entry.path, entry.name, stat, false).entry : null;
        if (!actual?.removable || actual.revision !== expected) conflict();
    }
    const locks = cacheLocks(context, cache);
    function withWriterLocks(index: number): void {
        const target = locks[index];
        if (target) {
            let release: () => void;
            try {
                guardRuntimeArtifact(target.root, target.path, { sharedRoot: context.configDir });
                release = lock(target.path, true);
            } catch { return conflict(); }
            try { withWriterLocks(index + 1); }
            finally { release(); }
            return;
        }
        if (cache.kind === 'git') assertGitCacheWritable(context);
        else assertRuntimeWritable(context, 'usage', LEGACY_USAGE_LEDGER);
        durableUnlink(entry.path, recheck);
        if (lstatSync(entry.path, { throwIfNoEntry: false }))
            throw new ConfigError('storage.error.remove', {}, 'io_error');
    }
    withWriterLocks(0);
}

/** The inventory coordinator holds the selected installation's configuration
 * lock. Reserve the same writer locks used by the exact cache before removing it. */
export function cleanupCache(configDir: string, id: string, expectedRevision: string,
    environment: NodeJS.ProcessEnv = process.env): boolean {
    const context = runtimeContext(configDir, environment), scan = scanCaches(context);
    const item = scan.items.find(row => row.entry.id === id);
    if (!item) {
        if (scan.incomplete) conflict();
        return false;
    }
    if (!item.entry.removable || item.entry.revision !== expectedRevision) conflict();
    removeReviewedCache(context, item, expectedRevision);
    return true;
}
