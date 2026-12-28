import * as fs from 'node:fs';
import { join, dirname } from 'node:path';
import { CONFIGURATION_LIMIT, PRIVATE_FILE_MODE, transactionFile } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { inspectOwnedFile, restoreFileMode } from '@fbincon/statusline-platform/file-access';
import type { Storage } from '../config/storage.js';
import type { Change } from '../integration/transaction.js';
import { safeTarget } from '../integration/paths.js';
import { assertClear, allowedArtifact, hash, base, persist, complete, checkpoint, relativePath, readRegular, active, RecoveryRequired, type FileJournal } from './journal.js';
function mode(path: string): number | null {
    if (process.platform === 'win32' || !fs.existsSync(path))
        return null;
    return fs.statSync(path).mode & 0o777;
}
function checkReview(change: Change, io: Storage): void {
    if (!change.reviewed) return;
    const limit = transactionFile(change.name)?.maxBytes ?? CONFIGURATION_LIMIT;
    const bytes = io.read(change.path);
    const current = inspectOwnedFile(change.path, limit);
    if ((current?.mode ?? null) !== change.reviewed.mode || (current?.identity ?? null) !== change.reviewed.identity ||
        hash(bytes) !== hash(change.raw))
        throw new ConfigError('install.preferences.changed', {}, 'configuration_conflict');
}
function verify(journal: FileJournal, io: Storage): (Buffer | null)[] {
    if (active(journal))
        throw new RecoveryRequired('Transaction owner is still running');
    return journal.entries.map(entry => {
        const path = join(journal.configDir, entry.path);
        safeTarget(journal.configDir, path);
        const actual = hash(io.read(path)), expected = journal.phase === 'committed' ? [entry.after] : [entry.before, entry.after];
        if (!expected.includes(actual))
            throw new RecoveryRequired('Recovery conflict; a file changed after the transaction: ' + path);
        const actualMode = mode(path);
        const committedRepair = journal.phase === 'committed' && journal.action.startsWith('repair-') &&
            transactionFile(entry.path)?.lifecycle === 'preference';
        if (actualMode !== null && actualMode !== PRIVATE_FILE_MODE && (committedRepair || actualMode !== entry.mode))
            throw new RecoveryRequired('Recovery conflict; file permissions changed after the transaction: ' + path);
        if (entry.snapshot === null)
            return null;
        const target = join(journal.configDir, entry.snapshot);
        safeTarget(journal.configDir, target);
        const bytes = readRegular(target);
        if (hash(bytes) !== entry.before)
            throw new RecoveryRequired('Backup hash mismatch; original files are left untouched: ' + target);
        return bytes;
    });
}
/** All targets and snapshots are checked before the first restoration write. */
export function recoverFiles(journal: FileJournal, io: Storage, dryRun = false): 'rollback' | 'committed' {
    const originals = verify(journal, io);
    if (journal.phase === 'committed') {
        if (!dryRun)
            complete(journal);
        return 'committed';
    }
    if (journal.phase === 'prepared') {
        // Publication starts only after the applying checkpoint is durable.
        // A user may have independently made the very change we proposed.
        if (journal.progress !== 0) throw new RecoveryRequired('Unexpected progress before publication');
        if (!dryRun) complete(journal);
        return 'rollback';
    }
    if (dryRun)
        return 'rollback';
    journal.phase = 'rolling-back';
    persist(journal);
    checkpoint('rolling-back', journal);
    for (let i = journal.entries.length - 1; i >= 0; i--) {
        const entry = journal.entries[i]!, path = join(journal.configDir, entry.path), bytes = originals[i]!;
        const actual = hash(io.read(path));
        if (![entry.before, entry.after].includes(actual))
            throw new RecoveryRequired('Recovery target changed during restoration: ' + path);
        if (actual !== entry.before) {
            if (bytes === null)
                io.remove(path);
            else
                io.write(path, bytes);
        }
        if (bytes !== null && entry.mode !== null && mode(path) !== entry.mode)
            restoreFileMode(path, entry.mode);
        checkpoint('restored:' + i, journal);
    }
    for (const entry of journal.entries.filter(entry => entry.before === null)) {
        for (let path = dirname(join(journal.configDir, entry.path)); path !== journal.configDir; path = dirname(path)) {
            try {
                safeTarget(journal.configDir, path);
                fs.rmdirSync(path);
            }
            catch {
                break;
            }
        }
    }
    complete(journal);
    return 'rollback';
}
/** Called under the common installation lock. Immutable before-images precede the durable journal. */
export function commit(directory: string, action: string, changes: Change[], io: Storage, backupAbsent = true): string | null {
    assertClear(directory);
    if (!changes.length)
        return null;
    for (const change of changes) {
        safeTarget(directory, change.path);
        const name = relativePath(directory, change.path);
        if (!allowedArtifact(name))
            throw new Error('Unsupported transactional artifact: ' + change.path);
        const maximum = transactionFile(name)?.maxBytes ?? CONFIGURATION_LIMIT;
        if ((change.desired?.length ?? 0) > maximum)
            throw new Error('Configuration exceeds its size limit: ' + change.path);
        if (change.reviewed) checkReview(change, io);
        else if (hash(io.read(change.path)) !== hash(change.raw))
            throw new RecoveryRequired('Configuration changed before transaction publication');
    }
    const backup = backupAbsent || changes.some(change => change.raw !== null) ? io.backup(directory, action, changes) : null;
    const journal: FileJournal = {
        ...base(directory, action, 'files'), kind: 'files', backup: backup === null ? null : relativePath(directory, backup),
        phase: 'prepared', progress: 0, entries: changes.map(change => ({
            path: relativePath(directory, change.path),
            snapshot: change.raw === null ? null : relativePath(directory, join(backup!, change.name + '.before')),
            before: hash(change.raw), after: hash(change.desired),
            mode: change.reviewed ? change.reviewed.mode : mode(change.path),
        })),
    };
    verify(journal, io);
    persist(journal);
    checkpoint('prepared', journal);
    let startedWriting = false;
    try {
        for (let i = 0; i < changes.length; i++) {
            const change = changes[i]!;
            checkpoint('before-write:' + i, journal);
            if (i === 0) {
                journal.phase = 'applying';
                persist(journal);
            }
            safeTarget(directory, change.path);
            if (change.reviewed) checkReview(change, io);
            else if (hash(io.read(change.path)) !== journal.entries[i]!.before)
                throw new RecoveryRequired('Configuration changed during transaction');
            const beforeReplace = change.reviewed ? () => {
                // The platform has not published this item yet. A conflict must
                // preserve a concurrent edit, including an independent chmod.
                startedWriting = i > 0;
                safeTarget(directory, change.path);
                checkReview(change, io);
                startedWriting = true;
            } : undefined;
            startedWriting = true;
            change.desired === null ? io.remove(change.path) : io.write(change.path, change.desired, beforeReplace);
            journal.progress = i + 1;
            persist(journal);
            checkpoint('applied:' + i, journal);
        }
        journal.phase = 'committed';
        persist(journal);
        checkpoint('committed', journal);
        complete(journal);
    }
    catch (error) {
        if (journal.phase === 'committed')
            throw new RecoveryRequired('Configuration publication needs recovery verification');
        try {
            // Nothing was published if the first review failed. In particular,
            // never roll back a concurrent chmod to the mode in the preview.
            if (startedWriting) recoverFiles(journal, io);
            else complete(journal);
        }
        catch (rollback) {
            throw new RecoveryRequired(`${String(error)}; rollback incomplete: ${String(rollback)}`);
        }
        throw error;
    }
    return backup;
}
