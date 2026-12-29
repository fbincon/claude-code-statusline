import { isStorageId, isStorageRevision, STORAGE_KINDS, STORAGE_PAGE_SIZE } from '../contracts/ui.js';

type Row = Record<string, unknown>;
function matches(value: unknown, keys: string[]): value is Row {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

const natural = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const label = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 8192 && !/[\p{Cc}\p{Cs}]/u.test(value);
// POSIX directory entries can contain newlines and escapes. Keep them identifiable
// in a review without rejecting an entire page because of one protected file.
const filename = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 8192 && !value.includes('\0');
const strings = (value: unknown, limit = 128): value is string[] =>
    Array.isArray(value) && value.length <= limit && value.every(label);
const member = (value: unknown, values: readonly string[]) => typeof value === 'string' && values.includes(value);

function entry(value: unknown): boolean {
    return matches(value, ['id', 'revision', 'kind', 'name', 'owner', 'path', 'bytes', 'created_at',
        'references', 'reasons', 'removable', 'restorable']) &&
        isStorageId(value.id) && isStorageRevision(value.revision) && member(value.kind, STORAGE_KINDS) &&
        filename(value.name) && filename(value.owner) && filename(value.path) &&
        (value.bytes === null || natural(value.bytes)) &&
        (value.created_at === null || label(value.created_at) && Number.isFinite(Date.parse(value.created_at))) &&
        strings(value.references) && strings(value.reasons) &&
        typeof value.removable === 'boolean' && typeof value.restorable === 'boolean' &&
        (!value.restorable || value.kind === 'backup') &&
        (!value.removable || value.bytes !== null && value.reasons.length === 0 &&
            member(value.kind, ['backup', 'cache', 'package', 'execution']));
}

function recovery(value: unknown): boolean {
    return matches(value, ['kind', 'id', 'blocked', 'reasons', 'args']) &&
        member(value.kind, ['file', 'plugin', 'package', 'migration', 'unknown']) &&
        filename(value.id) && typeof value.blocked === 'boolean' && strings(value.reasons) &&
        strings(value.args, 16) && (value.args.length === 0 ? value.blocked :
            member(value.args[0], ['recover', 'migrate']) && value.args.includes('--dry-run'));
}

function restoreFile(value: unknown): boolean {
    return matches(value, ['role', 'path', 'state', 'action', 'current', 'proposed', 'fields']) &&
        label(value.role) && label(value.path) && member(value.state, ['before', 'absent']) &&
        member(value.action, ['replace', 'remove', 'merge', 'unchanged', 'preserve']) &&
        (value.current === null || isStorageRevision(value.current)) &&
        (value.proposed === null || isStorageRevision(value.proposed)) && strings(value.fields, 16) &&
        (value.action !== 'remove' || value.state === 'absent' && value.proposed === null && value.role !== 'settings') &&
        (value.action !== 'merge' || value.role === 'settings' && value.fields.length > 0);
}

/** A malformed reply must never populate a confirmation page. */
export function isStorageResult(operation: string, value: Row): boolean {
    if (value.version !== 1) return false;
    if (operation === 'storage_inventory') {
        const absent = Object.hasOwn(value, 'absent_id');
        return matches(value, ['version', 'config_dir', 'prefix', 'revision', 'offset', 'total', 'total_bytes',
            'reclaimable_bytes', 'incomplete', 'recovery', 'rows', ...(absent ? ['absent_id'] : [])]) &&
            (!absent || isStorageId(value.absent_id) && value.total === 0 && value.offset === 0) &&
            label(value.config_dir) &&
            (value.prefix === null || label(value.prefix)) && isStorageRevision(value.revision) &&
            natural(value.offset) && natural(value.total) && natural(value.total_bytes) &&
            natural(value.reclaimable_bytes) && value.reclaimable_bytes <= value.total_bytes &&
            typeof value.incomplete === 'boolean' &&
            Array.isArray(value.recovery) && value.recovery.length <= STORAGE_PAGE_SIZE && value.recovery.every(recovery) &&
            Array.isArray(value.rows) && value.rows.length <= STORAGE_PAGE_SIZE &&
            value.rows.length <= Math.max(0, value.total - value.offset) && value.rows.every(entry) &&
            new Set(value.rows.map(row => row.id)).size === value.rows.length;
    }
    if (!isStorageId(value.id)) return false;
    if (operation === 'backup_review') {
        return matches(value, ['version', 'id', 'config_dir', 'revision', 'legacy', 'files', 'warnings', 'preserved_count']) &&
            label(value.config_dir) && isStorageRevision(value.revision) && typeof value.legacy === 'boolean' &&
            natural(value.preserved_count) && strings(value.warnings) &&
            Array.isArray(value.files) && value.files.length <= 16 && value.files.every(restoreFile) &&
            new Set(value.files.map(file => file.role)).size === value.files.length;
    }
    return matches(value, ['version', 'action', 'id', 'changed', 'backup_dir']) &&
        typeof value.changed === 'boolean' && (operation === 'storage_cleanup'
            ? value.action === 'cleanup' && value.backup_dir === null
            : operation === 'backup_restore' && value.action === 'restore' &&
                (value.changed ? label(value.backup_dir) : value.backup_dir === null));
}
