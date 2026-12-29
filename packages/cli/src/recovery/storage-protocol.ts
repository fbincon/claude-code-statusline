import { requestObject } from '@fbincon/statusline-core/config/draft';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { isStorageId, isStorageRevision } from '@fbincon/statusline-core/contracts/storage';
import { safeInteger } from '@fbincon/statusline-core/json';
import type { ConfigurationService } from '../config/service.js';
import { cleanupStorage, storageInventory } from './inventory.js';
import { restoreBackup, reviewBackup } from './restore.js';

function invalid(): never {
    throw new ConfigError('storage.error.selection', {}, 'invalid_request');
}

function prefix(value: unknown): string | null {
    if (value === null || typeof value === 'string' && value.trim() && value.length <= 8192 &&
        !/[\p{Cc}\p{Cs}]/u.test(value)) return value;
    return invalid();
}

export function dispatchStorage(service: ConfigurationService, operation: string, payload: unknown) {
    if (operation === 'storage_inventory') {
        const selected = object(payload) && Object.hasOwn(payload, 'id');
        requestObject(payload, selected ? ['prefix', 'offset', 'id'] : ['prefix', 'offset'], 'payload');
        let offset: number;
        try { offset = safeInteger(payload.offset, 0); } catch { return invalid(); }
        if (selected && (offset !== 0 || !isStorageId(payload.id))) return invalid();
        return storageInventory(service, prefix(payload.prefix), offset, selected ? String(payload.id) : undefined);
    }
    if (operation === 'backup_review') {
        requestObject(payload, ['id'], 'payload');
        if (!isStorageId(payload.id)) return invalid();
        return reviewBackup(service, payload.id);
    }
    const cleanup = operation === 'storage_cleanup';
    if (!cleanup && operation !== 'backup_restore') return invalid();
    requestObject(payload, cleanup ? ['prefix', 'id', 'revision'] : ['id', 'revision'], 'payload');
    if (!isStorageId(payload.id) || !isStorageRevision(payload.revision)) return invalid();
    return cleanup
        ? cleanupStorage(service, prefix(payload.prefix), payload.id, payload.revision)
        : restoreBackup(service, payload.id, payload.revision);
}
