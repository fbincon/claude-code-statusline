import { lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { roleRelative, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import {
    isStorageId, isStorageRevision, STORAGE_PAGE_SIZE, type StorageActionResult, type StorageEntry,
    type StorageInventory, type StorageRecovery,
} from '@fbincon/statusline-core/contracts/storage';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { FileChangedError, FileLockBusyError, withLock } from '@fbincon/statusline-platform/files';
import { revision } from '@fbincon/statusline-platform/hash';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { storageFootprint, type StorageFootprintBudget } from '@fbincon/statusline-platform/storage-footprint';
import { layoutOf } from '../config/layout.js';
import type { ConfigurationService } from '../config/service.js';
import { configurationLockPath } from '../config/storage.js';
import { safeTarget } from '../integration/paths.js';
import { cleanupPackageStorage, reviewPackageStorage } from '../management/history.js';
import type { InspectionContext } from '../management/inspection.js';
import { packageHistoryPaths } from '../management/store.js';
import { backupEntries, backupPathForId, inspectBackup, type BackupEntry, type BackupInspection } from './backups.js';
import { cleanupCache, reviewCaches } from './cache.js';
import {
    backupAuditPlan, DEFAULT_BACKUP_INVENTORY_LIMITS, type BackupEstimate,
    type BackupInventoryLimits, type BackupInventoryQuery,
} from './inventory-budget.js';
import { inspectRecovery, storagePathKey, type RecoveryInventory } from './inventory-recovery.js';
import { supportsBackupRestore } from './restore.js';

type Target = { type: 'backup'; backup: BackupEntry } |
    { type: 'cache'; revision: string } |
    { type: 'package'; revision: string };
interface Item {
    row: StorageEntry;
    target?: Target;
    /** Capacity and the global revision use the same evidence on every page. */
    summary?: StorageEntry;
}

function selectionError(): never {
    throw new ConfigError('storage.error.selection', {}, 'invalid_request');
}

function conflict(): never {
    throw new ConfigError('storage.error.conflict', {}, 'configuration_conflict');
}

function protectedItem(): never {
    throw new ConfigError('storage.error.protected', {}, 'configuration_conflict');
}

function selectedPrefix(prefix: string | null): string | null {
    if (prefix === null) return null;
    if (typeof prefix !== 'string' || !prefix.trim() || prefix.length > 8192 || /[\p{Cc}\p{Cs}]/u.test(prefix))
        selectionError();
    return resolvedPath(prefix);
}

function packageContext(service: ConfigurationService): InspectionContext {
    const { configDir, launch, hostVersion } = service.context;
    return { configDir, origin: launch.args[0] ?? launch.executable, hostVersion };
}

type PackageInventory = ReturnType<typeof reviewPackageStorage>;
interface Review {
    packages: PackageInventory;
    recovery: RecoveryInventory;
    localReasons: string[];
    packagePending: boolean;
}

function recoveryReview(service: ConfigurationService, prefix: string | null): Review {
    const packages = reviewPackageStorage(packageContext(service), prefix);
    const commands = new Map<string, string[]>();
    for (const row of packages.rows) {
        if (row.prefix && row.resumeCommand) commands.set(storagePathKey(row.prefix), row.resumeCommand);
    }
    const recovery = inspectRecovery(service, commands);
    const localReasons = recovery.uncertain ? ['unreadable'] : recovery.rows.length ? ['pending'] : [];
    return { packages, recovery, localReasons,
        packagePending: packages.rows.some(row => row.needsRecovery) || packages.blockedRecovery.length > 0 };
}

function protectedPath(configDir: string, path: string, kind: StorageEntry['kind'], reasons: string[],
    references: string[] = [], budget?: StorageFootprintBudget): Item {
    const size = storageFootprint(configDir, path, budget);
    return { row: {
        id: kind + '-' + revision(path), kind, name: basename(path), owner: configDir, path,
        bytes: size?.bytes ?? null, created_at: size?.createdAt ?? null, references, reasons,
        revision: revision([path, size, reasons, references]), removable: false, restorable: false,
    } };
}

function backupProtection(review: Review, path: string, recorded: readonly string[] = []) {
    const pathKey = storagePathKey(path);
    const references = [...new Set([...(review.recovery.backupReferences.get(pathKey) ?? []),
        ...(review.packages.backupReferences.get(pathKey) ?? [])])].sort();
    // A package integration can be between publishing a backup under the
    // configuration lock and recording its reference in package history.
    const reasons = [...new Set([
        ...recorded, ...review.localReasons,
        ...(references.length ? ['referenced'] : []),
        ...(review.packagePending ? ['pending'] : []),
        ...(review.packages.uncertain ? ['unreadable'] : []),
    ])];
    return { references, reasons };
}

function estimatedBackup(service: ConfigurationService, review: Review, estimate: BackupEstimate,
    reason: 'review_required' | 'unreadable'): Item {
    const { configDir } = service.context, { entry, footprint } = estimate;
    const { references, reasons } = backupProtection(review, entry.path);
    const protection = [...new Set([...reasons, reason, ...(footprint?.bytes === null ? ['unreadable'] : [])])];
    return { row: {
        id: entry.id, kind: 'backup', name: basename(entry.path), owner: configDir, path: entry.path,
        bytes: footprint?.bytes ?? null, created_at: footprint?.createdAt ?? null,
        references: references.slice(0, STORAGE_PAGE_SIZE), reasons: protection,
        revision: revision([configDir, entry, footprint, references, protection]),
        removable: false, restorable: false,
    } };
}

function backupItem(service: ConfigurationService, review: Review, entry: BackupEntry, inspected?: BackupInspection,
    estimate?: BackupEstimate, maxBytes?: number): Item {
    const { configDir } = service.context;
    try {
        const backup = inspected ?? inspectBackup(configDir, entry.id, maxBytes);
        if (backup.directory !== entry.path || backup.layout !== entry.layout) return conflict();
        const { references, reasons } = backupProtection(review, entry.path, backup.protectedReasons);
        return {
            row: {
                id: entry.id, kind: 'backup', name: basename(entry.path), owner: configDir, path: entry.path,
                bytes: backup.bytes, created_at: backup.createdAt,
                references: references.slice(0, STORAGE_PAGE_SIZE), reasons,
                revision: revision([configDir, layoutOf(configDir), backup.revision, references, reasons]),
                removable: reasons.length === 0, restorable: supportsBackupRestore(backup),
            },
            target: { type: 'backup', backup: entry },
        };
    } catch {
        if (estimate) return estimatedBackup(service, review, estimate, 'unreadable');
        const { row } = protectedPath(configDir, entry.path, 'backup', ['unreadable']);
        return { row: { ...row, id: entry.id } };
    }
}

function backupItems(service: ConfigurationService, review: Review, entries: readonly BackupEntry[], query: BackupInventoryQuery,
    budget: StorageFootprintBudget): Item[] {
    const plan = backupAuditPlan(service.context.configDir, entries, query, budget);
    return plan.estimates.map(estimate => {
        const { entry, footprint } = estimate;
        const baseline = plan.background.has(entry.id)
            ? backupItem(service, review, entry, undefined, estimate, footprint?.bytes ?? undefined)
            : estimatedBackup(service, review, estimate, 'review_required');
        if (!plan.page.has(entry.id)) return baseline;
        const reviewed = backupItem(service, review, entry, undefined, estimate,
            query.id === undefined ? footprint?.bytes ?? undefined : undefined);
        return { ...reviewed, summary: baseline.row };
    });
}

function otherBackup(service: ConfigurationService, review: Review, path: string, budget: StorageFootprintBudget): Item {
    const { configDir } = service.context;
    const key = storagePathKey(path);
    const refs = [...(review.recovery.backupReferences.get(key) ?? [])].sort();
    const baseline = review.recovery.migrationBaselines.has(key);
    const reasons = baseline ? ['migration_baseline'] : refs.length ? ['referenced'] : ['unrecognized'];
    return protectedPath(configDir, path, baseline || refs.length ? 'backup' : 'unknown', reasons,
        refs.slice(0, STORAGE_PAGE_SIZE), budget);
}

function packageItems(review: Review, configDir: string, prefix: string | null): Item[] {
    return review.packages.rows.map(record => {
        const kind = record.kind === 'package-execution' ? 'execution' : record.kind === 'package-unknown' ? 'unknown' : 'package';
        const reasons = [...new Set([...record.reasons, ...review.localReasons])];
        return {
            row: {
                id: record.id, kind, name: basename(record.path), owner: record.prefix ?? configDir, path: record.path,
                bytes: record.bytes, created_at: record.createdAt, references: record.references.slice(0, STORAGE_PAGE_SIZE), reasons,
                revision: revision([configDir, prefix, record.revision, reasons]),
                removable: record.removable && reasons.length === 0, restorable: false,
            },
            target: { type: 'package', revision: record.revision },
        };
    });
}

function cacheItems(rows: StorageEntry[], review: Review, configDir: string): Item[] {
    return rows.map(row => {
        const reasons = row.removable ? [...new Set([...row.reasons, ...review.localReasons])] : row.reasons;
        return {
            row: { ...row, reasons, removable: row.removable && reasons.length === 0,
                revision: revision([configDir, row.revision, reasons]) },
            target: { type: 'cache', revision: row.revision },
        };
    });
}

function packageRecovery(review: Review): StorageRecovery[] {
    // A verified package handoff may itself own a pending plugin refresh.
    // Independently journaled operations and migration still take priority.
    const localReasons = review.recovery.uncertain ? ['unreadable'] :
        review.recovery.paths.length || review.recovery.rows.some(row => row.kind === 'migration') ? ['pending'] : [];
    const rows: StorageRecovery[] = review.packages.rows.flatMap(row => {
        if (!row.needsRecovery) return [];
        const reasons = [...new Set([
            ...(row.resumeCommand ? [] : row.reasons),
            ...localReasons,
        ])];
        return [{ kind: 'package', id: row.id, blocked: reasons.length > 0 || !row.resumeCommand,
            reasons, args: reasons.length ? [] : row.resumeCommand ?? [] }];
    });
    for (const row of review.packages.blockedRecovery) {
        if (!rows.some(item => item.id === row.id))
            rows.push({ kind: 'package', id: row.id, blocked: true, reasons: row.reasons, args: [] });
    }
    return rows;
}

function protectedOverlap(item: Item): void {
    for (const row of item.summary ? [item.row, item.summary] : [item.row]) {
        if (!row.reasons.includes('overlap')) {
            row.reasons = [...row.reasons, 'overlap'];
            row.revision = revision([row.revision, row.reasons]);
        }
        row.removable = false;
    }
}

const capacityBasis = (item: Item): StorageEntry => item.summary ?? item.row;

/** Entries should be disjoint. An explicit runtime root can overlap a
 * reserved location, so count a covered path once and keep both observations
 * out of cleanup until their roles can be distinguished. */
function summarize(items: Item[]): { totalBytes: number; reclaimableBytes: number; incomplete: boolean } {
    // Resolve aliases using the filesystem's spelling. In Windows
    // directories configured to distinguish case, folded names can refer to
    // different files. Reference protection can stay more conservative.
    const paths = items.map(item => ({ key: resolvedPath(item.row.path), item }))
        .sort((left, right) => left.key.length - right.key.length);
    const byPath = new Map<string, Item>();
    const byId = new Map<string, Item>();
    let incomplete = false;
    let total = 0n;
    for (const { key, item } of paths) {
        const bySameId = byId.get(item.row.id);
        if (bySameId) {
            protectedOverlap(bySameId);
            protectedOverlap(item);
            incomplete = true;
        }
        byId.set(item.row.id, item);
        let path = key, covered = false;
        for (;;) {
            const existing = byPath.get(path);
            if (existing) {
                protectedOverlap(existing);
                protectedOverlap(item);
                incomplete = true;
                if (capacityBasis(existing).bytes !== null) covered = true;
            }
            const parent = dirname(path);
            if (parent === path) break;
            path = parent;
        }
        const bytes = capacityBasis(item).bytes;
        if (bytes === null) incomplete = true;
        else if (!covered) total += BigInt(bytes);
        if (!byPath.has(key) || capacityBasis(byPath.get(key)!).bytes === null) byPath.set(key, item);
    }
    const reclaimable = items.reduce((bytes, item) => {
        const row = capacityBasis(item);
        return bytes + (row.removable ? BigInt(row.bytes ?? 0) : 0n);
    }, 0n);
    const max = BigInt(Number.MAX_SAFE_INTEGER);
    if (total > max || reclaimable > max) incomplete = true;
    return { totalBytes: Number(total > max ? max : total),
        reclaimableBytes: Number(reclaimable > max ? max : reclaimable), incomplete };
}

function inspectStorage(service: ConfigurationService, prefix: string | null, query: BackupInventoryQuery) {
    const { configDir } = service.context;
    const review = recoveryReview(service, prefix);
    const backups = backupEntries(configDir);
    const caches = reviewCaches(configDir);
    const metadataBudget = { entries: query.limits.metadataEntries };
    const items = [
        ...backupItems(service, review, backups.entries, query, metadataBudget),
        ...backups.other.map(path => otherBackup(service, review, path, metadataBudget)),
        ...packageItems(review, configDir, prefix),
        ...cacheItems(caches.rows, review, configDir),
        ...review.recovery.paths.map(({ path, reason }) => protectedPath(configDir, path, 'runtime', [reason])),
    ];
    const totals = summarize(items);
    const recovery = [...review.recovery.rows, ...packageRecovery(review)];
    const incomplete = totals.incomplete || review.packages.uncertain || review.recovery.uncertain ||
        backups.incomplete || caches.incomplete || recovery.length > STORAGE_PAGE_SIZE ||
        items.some(item => capacityBasis(item).reasons.some(reason => reason === 'unreadable' || reason === 'review_required'));
    const summary = { total_bytes: totals.totalBytes, reclaimable_bytes: totals.reclaimableBytes,
        recovery: recovery.slice(0, STORAGE_PAGE_SIZE), incomplete };
    return { items, summary };
}

function selectedPathAbsent(configDir: string, id: string): boolean {
    try {
        const backup = backupPathForId(configDir, id);
        const kind = id.startsWith('pkg-') ? 'transactions' : id.startsWith('execution-') ? 'executions' : null;
        const paths = backup ? [backup] : kind ? packageHistoryPaths(configDir, kind, id) : [];
        // An absent inventory row alone could mean an unrecognized file or
        // an overwritten record. Check the exact known path independently of
        // the capacity scan. Opaque IDs without a path cannot prove absence.
        return paths.length > 0 && paths.every(path => {
            safeTarget(configDir, path);
            return lstatSync(path, { throwIfNoEntry: false }) === undefined;
        });
    } catch {
        return false;
    }
}

/** Read-only inventory. A precise ID lookup keeps global capacity and
 * pending recovery visible without requiring the item's former page. */
export function storageInventory(service: ConfigurationService, prefixOption: string | null, offset = 0,
    id?: string, limits: BackupInventoryLimits = DEFAULT_BACKUP_INVENTORY_LIMITS): StorageInventory {
    if (!Number.isSafeInteger(offset) || offset < 0 || id !== undefined && !isStorageId(id)) selectionError();
    const prefix = selectedPrefix(prefixOption), configDir = service.context.configDir;
    const { items, summary } = inspectStorage(service, prefix, { offset, id, limits });
    const item = id === undefined ? undefined : items.find(item => item.row.id === id);
    const listed = id === undefined ? items : item ? [item] : [];
    const start = id === undefined ? offset : 0;
    return { version: 1, config_dir: configDir, prefix,
        revision: revision([configDir, prefix, summary, items.map(item => [item.row.id, capacityBasis(item).revision])]),
        offset: start, total: listed.length, ...summary, rows: listed.slice(start, start + STORAGE_PAGE_SIZE).map(item => item.row),
        ...(id !== undefined && !item && selectedPathAbsent(configDir, id) ? { absent_id: id } : {}) };
}

function withBackupLock<T>(service: ConfigurationService, layout: Layout, action: () => T): T {
    const { configDir } = service.context;
    const selected = configurationLockPath(configDir);
    const legacy = join(configDir, roleRelative('config-lock', 'legacy'));
    // A fresh current-layout installation may use a different lock from a
    // legacy CLI that still uses the old backup tree.
    if (layout === 'legacy' && legacy !== selected) {
        safeTarget(configDir, legacy);
        return withLock(legacy, () => {
            if (configurationLockPath(configDir) !== selected) conflict();
            return service.io.lock(configDir, action);
        }, true);
    }
    return service.io.lock(configDir, action);
}

function checkedTarget(item: Item | undefined, expected: string): Target {
    if (!item || item.row.revision !== expected) return conflict();
    if (!item.row.removable || !item.target) return protectedItem();
    return item.target;
}

/** The reviewed ID selects an owned record. No request operand can choose a
 * filesystem path. Delegate package and cache deletion to their writers. */
export function cleanupStorage(service: ConfigurationService, prefixOption: string | null,
    id: string, expectedRevision: string): StorageActionResult {
    if (!isStorageId(id) || !isStorageRevision(expectedRevision)) selectionError();
    const prefix = selectedPrefix(prefixOption), { configDir } = service.context;
    const limits = { ...DEFAULT_BACKUP_INVENTORY_LIMITS, background: { backups: 0, bytes: 0, entries: 0 } };
    const { items } = inspectStorage(service, prefix, { offset: 0, id, limits });
    const target = checkedTarget(items.find(item => item.row.id === id), expectedRevision);
    try {
        if (target.type === 'package') {
            if (prefix === null) return protectedItem();
            cleanupPackageStorage(packageContext(service), prefix, id, target.revision);
        } else if (target.type === 'cache') {
            service.io.lock(configDir, () => {
                const review = inspectRecovery(service, new Map());
                if (review.uncertain || review.rows.length) conflict();
                if (!cleanupCache(configDir, id, target.revision)) conflict();
            });
        } else {
            withBackupLock(service, target.backup.layout, () => {
                const review = recoveryReview(service, prefix);
                let backup: BackupInspection;
                try { backup = inspectBackup(configDir, id); }
                catch { return conflict(); }
                checkedTarget(backupItem(service, review, target.backup, backup), expectedRevision);
                const path = target.backup.path;
                safeTarget(configDir, path);
                try { removeTree(path, backup.removalGuard); }
                catch { throw new ConfigError('storage.error.remove', {}, 'io_error'); }
                if (lstatSync(path, { throwIfNoEntry: false }))
                    throw new ConfigError('storage.error.remove', {}, 'io_error');
            });
        }
    } catch (error) {
        if (error instanceof ConfigError) throw error;
        if (error instanceof FileChangedError || error instanceof FileLockBusyError ||
            error instanceof PackageError && ['busy', 'conflict', 'journal', 'pending'].includes(error.code)) return conflict();
        throw new ConfigError('storage.error.remove', {}, 'io_error');
    }
    return { version: 1, action: 'cleanup', id, changed: true, backup_dir: null };
}
