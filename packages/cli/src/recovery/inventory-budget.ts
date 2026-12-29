import { STORAGE_PAGE_SIZE } from '@fbincon/statusline-core/contracts/storage';
import { storageFootprint, type StorageFootprint, type StorageFootprintBudget } from '@fbincon/statusline-platform/storage-footprint';
import type { BackupEntry } from './backups.js';

const MiB = 1024 * 1024;

interface AuditLimit {
    bytes: number;
    entries: number;
    backups: number;
}

export interface BackupInventoryLimits {
    metadataEntries: number;
    background: AuditLimit;
    page: AuditLimit;
}

export const DEFAULT_BACKUP_INVENTORY_LIMITS: BackupInventoryLimits = {
    metadataEntries: 32768,
    background: { bytes: 16 * MiB, entries: 4096, backups: 128 },
    page: { bytes: 32 * MiB, entries: 8192, backups: STORAGE_PAGE_SIZE },
};

export interface BackupInventoryQuery {
    offset: number;
    id?: string;
    limits: BackupInventoryLimits;
}

export interface BackupEstimate {
    entry: BackupEntry;
    footprint: StorageFootprint | null;
}

function pick(candidates: readonly BackupEstimate[], limit: AuditLimit, skip: ReadonlySet<string> = new Set()): Set<string> {
    const chosen = new Set<string>();
    let { bytes, entries, backups } = limit;
    for (const { entry, footprint } of candidates) {
        if (!backups || !entries) break;
        if (skip.has(entry.id) || !footprint || footprint.bytes === null ||
            footprint.bytes > bytes || footprint.entries > entries) continue;
        chosen.add(entry.id);
        bytes -= footprint.bytes;
        entries -= footprint.entries;
        backups--;
    }
    return chosen;
}

export function backupAuditPlan(configDir: string, entries: readonly BackupEntry[], query: BackupInventoryQuery,
    budget: StorageFootprintBudget) {
    const { limits, offset, id } = query;
    const estimates = entries.map(entry => ({ entry, footprint: storageFootprint(configDir, entry.path, budget) }));
    // Report a stable lower bound based on the same small entries on every
    // page. The visible page gets a separate content review budget.
    const ranked = [...estimates].sort((left, right) =>
        (left.footprint?.bytes ?? Infinity) - (right.footprint?.bytes ?? Infinity) ||
        (left.entry.id < right.entry.id ? -1 : left.entry.id > right.entry.id ? 1 : 0));
    const background = pick(ranked, limits.background);
    const visible = id === undefined ? estimates.slice(offset, offset + STORAGE_PAGE_SIZE) :
        estimates.filter(candidate => candidate.entry.id === id);
    const page = id === undefined ? pick(visible, limits.page, background) :
        new Set(visible.filter(item => !background.has(item.entry.id)).map(item => item.entry.id));
    return { estimates, background, page };
}
