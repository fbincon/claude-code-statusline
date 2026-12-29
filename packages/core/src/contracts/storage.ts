/** A storage review describes owned data. IDs are opaque, never caller-supplied paths. */
export const STORAGE_KINDS = ['backup', 'cache', 'package', 'execution', 'runtime', 'unknown'] as const;
export type StorageKind = typeof STORAGE_KINDS[number];
export const STORAGE_PAGE_SIZE = 16;

export function isStorageId(value: unknown): value is string {
    return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/u.test(value);
}
export function isStorageRevision(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
}

export interface StorageEntry {
    id: string;
    /** Binds this item and its protection evidence, independent of unrelated cache writes. */
    revision: string;
    kind: StorageKind;
    /** A human-readable basename, role or transaction ID. */
    name: string;
    /** Owning configuration directory or package prefix. */
    owner: string;
    path: string;
    bytes: number | null;
    /** ISO timestamp. Prefer a recorded creation time over a filesystem timestamp. */
    created_at: string | null;
    references: string[];
    /** Stable protection codes. An empty list alone never authorizes removal. */
    reasons: string[];
    removable: boolean;
    restorable: boolean;
}
export interface StorageRecovery {
    kind: 'file' | 'plugin' | 'package' | 'migration' | 'unknown';
    id: string;
    blocked: boolean;
    reasons: string[];
    /** Command arguments for display only, without the executable. */
    args: string[];
}
export interface StorageInventory {
    version: 1;
    config_dir: string;
    prefix: string | null;
    revision: string;
    offset: number;
    total: number;
    /** Known logical bytes only. `incomplete` signals unreadable or omitted data. */
    total_bytes: number;
    reclaimable_bytes: number;
    incomplete: boolean;
    /** A precise lookup verified absence at the original location despite an incomplete overview. */
    absent_id?: string;
    recovery: StorageRecovery[];
    rows: StorageEntry[];
}
export interface BackupRestoreFile {
    role: string;
    path: string;
    state: 'before' | 'absent';
    action: 'replace' | 'remove' | 'merge' | 'unchanged' | 'preserve';
    current: string | null;
    proposed: string | null;
    /** Only reviewed fields are merged into shared settings. */
    fields: string[];
}
export interface BackupRestoreReview {
    version: 1;
    id: string;
    revision: string;
    config_dir: string;
    legacy: boolean;
    /** Internal integration artifacts outside the user-restorable file roles. */
    preserved_count: number;
    files: BackupRestoreFile[];
    warnings: string[];
}
export interface StorageActionResult {
    version: 1;
    action: 'restore' | 'cleanup';
    id: string;
    changed: boolean;
    backup_dir: string | null;
}
