import { basename, join } from 'node:path';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import type { StorageRecovery } from '@fbincon/statusline-core/contracts/storage';
import { normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import { FileLockBusyError, sharedLockIfPresent } from '@fbincon/statusline-platform/files';
import { migrationBackup } from '@fbincon/statusline-platform/layout';
import { processAlive } from '@fbincon/statusline-platform/processes';
import { migrationPending, layoutRecord } from '../config/layout.js';
import type { ConfigurationService } from '../config/service.js';
import { previousBinding } from '../integration/ownership.js';
import { safeTarget } from '../integration/paths.js';
import { integrationHandoffPrefix } from '../management/store.js';
import { loadMigration } from '../migration/journal.js';
import { recoverFiles } from './files.js';
import { pending, readJournal, refreshIntents } from './journal.js';

const layouts = ['legacy', 'current'] as const;

export function storagePathKey(path: string): string {
    return normalizedPath(resolvedPath(path));
}

export interface RecoveryInventory {
    rows: StorageRecovery[];
    paths: { path: string; reason: string }[];
    backupReferences: Map<string, Set<string>>;
    migrationBaselines: Set<string>;
    uncertain: boolean;
}

function reference(review: RecoveryInventory, path: string, id: string): void {
    const key = storagePathKey(path);
    const references = review.backupReferences.get(key) ?? new Set();
    references.add(id);
    review.backupReferences.set(key, references);
}

function unknown(review: RecoveryInventory, kind: StorageRecovery['kind'], id: string): void {
    review.uncertain = true;
    review.rows.push({ kind, id, blocked: true, reasons: ['unreadable'], args: [] });
}

function journalInventory(service: ConfigurationService, review: RecoveryInventory): boolean {
    const { configDir } = service.context;
    const args = ['recover', '--config-dir', configDir, '--dry-run'];
    let paths: string[];
    try {
        paths = pending(configDir);
    } catch {
        unknown(review, 'unknown', 'transactions');
        for (const layout of layouts) {
            review.paths.push({ path: join(configDir, roleRelative('transactions', layout)), reason: 'unreadable' });
        }
        return true;
    }

    for (const path of paths) {
        review.paths.push({ path, reason: 'pending' });
        try {
            const journal = readJournal(configDir, path);
            const reasons: string[] = [];
            if (paths.length > 1) reasons.push('multiple_transactions');
            const alive = processAlive(journal.process.pid, journal.process.token);
            if (alive === true) reasons.push('running');
            if (alive === null) reasons.push('unknown_executor');
            if (journal.kind === 'files' && journal.backup !== null) {
                reference(review, join(configDir, journal.backup), journal.id);
            }
            // A file recovery can verify the current bytes and immutable
            // images locally. A plugin recovery's inventory is host-owned and
            // is inspected only by the explicitly selected recovery command.
            if (journal.kind === 'files' && !reasons.length) {
                try {
                    recoverFiles(journal, service.io, true);
                } catch {
                    reasons.push('recovery_conflict');
                    review.uncertain = true;
                }
            }
            const kind = journal.kind === 'files' ? 'file' : 'plugin';
            review.rows.push({ kind, id: journal.id, blocked: reasons.length > 0, reasons, args: reasons.length ? [] : args });
        } catch {
            unknown(review, 'unknown', basename(path));
        }
    }
    return paths.length > 0;
}

function migrationInventory(configDir: string, review: RecoveryInventory): void {
    const path = join(configDir, FILE_RULES.migration.path);
    try {
        const record = layoutRecord(configDir);
        const baselines = [record?.baseline, record?.runtime?.baseline, ...(record?.runtime?.prior.map(item => item.baseline) ?? [])];
        for (const baseline of baselines) {
            if (baseline) review.migrationBaselines.add(storagePathKey(migrationBackup(configDir, baseline.id)));
        }
        if (!migrationPending(configDir)) return;
        review.paths.push({ path, reason: 'pending' });
        const { cursor } = loadMigration(configDir);
        reference(review, migrationBackup(configDir, cursor.id), cursor.id);
        // A migration always reserves the legacy administration lock, even
        // during a layout switch. Observing it must never create a lock file.
        const admin = join(configDir, roleRelative('admin-lock', 'legacy'));
        safeTarget(configDir, admin);
        try { sharedLockIfPresent(admin)?.(); }
        catch (error) {
            if (!(error instanceof FileLockBusyError)) throw error;
            review.rows.push({ kind: 'migration', id: cursor.id, blocked: true, reasons: ['active_work'], args: [] });
            return;
        }
        const action = cursor.phase === 'undo-plugins' || cursor.phase === 'restoring' ? '--rollback' : '--resume';
        review.rows.push({ kind: 'migration', id: cursor.id, blocked: false, reasons: [],
            args: ['migrate', action, '--config-dir', configDir, '--dry-run'] });
    } catch {
        unknown(review, 'migration', 'migration');
    }
}

function pluginInventory(service: ConfigurationService, review: RecoveryInventory, journalPending: boolean,
    packageRecovery: ReadonlyMap<string, string[]>): void {
    const { configDir } = service.context;
    try {
        const names = refreshIntents(configDir);
        if (!names.length) return;
        const binding = previousBinding(configDir, service.io);
        const prefix = binding ? integrationHandoffPrefix(configDir, binding) : null;
        const reasons = !binding ? ['missing_binding'] : journalPending ? ['pending'] :
            prefix && !packageRecovery.has(storagePathKey(prefix)) ? ['package_recovery'] : [];
        const args = reasons.length ? [] : prefix ? packageRecovery.get(storagePathKey(prefix))! :
            ['recover', '--config-dir', configDir, '--dry-run'];
        for (const id of names) review.rows.push({ kind: 'plugin', id, blocked: reasons.length > 0, reasons, args });
    } catch {
        unknown(review, 'plugin', 'plugin-refresh');
    }
}

export function inspectRecovery(service: ConfigurationService, packageRecovery: ReadonlyMap<string, string[]>): RecoveryInventory {
    const review: RecoveryInventory = { rows: [], paths: [], backupReferences: new Map(), migrationBaselines: new Set(), uncertain: false };
    const journalPending = journalInventory(service, review);
    migrationInventory(service.context.configDir, review);
    const migrationInProgress = review.rows.some(row => row.kind === 'migration');
    if (migrationInProgress) {
        // Migration owns the writer lock. An independent recovery command
        // cannot write until the selected migration is reconciled.
        for (const row of review.rows) {
            if (row.kind !== 'file' && row.kind !== 'plugin') continue;
            row.blocked = true;
            row.reasons.push('pending');
            row.args = [];
        }
    }
    pluginInventory(service, review, journalPending || migrationInProgress, packageRecovery);
    return review;
}
