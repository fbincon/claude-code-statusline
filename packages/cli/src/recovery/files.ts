import * as fs from 'node:fs';
import { join, dirname } from 'node:path';
import { CONFIGURATION_LIMIT, PRIVATE_FILE_MODE, legacyName, transactionFile } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { inspectOwnedFile, restoreFileMode } from '@fbincon/statusline-platform/file-access';
import { fileIdentity } from '@fbincon/statusline-platform/files';
import type { BackupOptions, Storage } from '../config/storage.js';
import { assertLayoutWritable, layoutName } from '../config/layout.js';
import type { Change } from '../integration/transaction.js';
import { safeTarget } from '../integration/paths.js';
import { assertClear, allowedArtifact, hash, base, persist, complete, checkpoint, relativePath, readRegular, assertInactive, RecoveryRequired, type FileJournal } from './journal.js';
function mode(path: string): number | null {
    if (process.platform === 'win32') return null;
    const stat = fs.lstatSync(path, { throwIfNoEntry: false });
    return stat ? stat.mode & 0o777 : null;
}
function targetStamp(directory: string, path: string): string | null {
    safeTarget(directory, path);
    const stat = fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile()) throw new RecoveryRequired('Unexpected recovery target: ' + path);
    const { dev, ino } = fileIdentity(path, stat);
    return [dev, ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size, stat.mode].join('/');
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
function verify(journal: FileJournal, io: Storage, published?: readonly (string | null)[]): (Buffer | null)[] {
    assertInactive(journal, 'Transaction');
    return journal.entries.map((entry, index) => {
        const path = join(journal.configDir, entry.path);
        safeTarget(journal.configDir, path);
        const actual = hash(io.read(path)), expected = published || journal.phase === 'committed' ? [entry.after] : [entry.before, entry.after];
        if (!expected.includes(actual) || published && targetStamp(journal.configDir, path) !== published[index])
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
function rollBack(journal: FileJournal, io: Storage, originals: readonly (Buffer | null)[],
    published?: readonly (string | null)[]): void {
    journal.phase = 'rolling-back';
    persist(journal);
    checkpoint('rolling-back', journal);
    const created: string[] = [];
    for (let i = originals.length - 1; i >= 0; i--) {
        const entry = journal.entries[i]!, path = join(journal.configDir, entry.path), bytes = originals[i]!;
        function check() {
            safeTarget(journal.configDir, path);
            const actual = hash(io.read(path)), expected = published ? [entry.after] : [entry.before, entry.after];
            if (!expected.includes(actual) || published && targetStamp(journal.configDir, path) !== published[i])
                throw new RecoveryRequired('Recovery target changed during restoration: ' + path);
            return actual;
        }
        const actual = check();
        // The next unacknowledged item could have been interrupted at rename.
        // If its bytes are already original, a mode difference alone is not
        // evidence the transaction published it.
        if (!published && i >= journal.progress && actual === entry.before) continue;
        let restored: string | null | undefined;
        if (actual !== entry.before) {
            const remember = () => { restored = targetStamp(journal.configDir, path); };
            if (bytes === null) {
                if (io.remove(path, check) !== false) created.push(path);
            } else {
                io.write(path, bytes, check, remember);
                if (restored === undefined) remember();
            }
        }
        if (bytes !== null && entry.mode !== null && mode(path) !== entry.mode) {
            if (restored === undefined) check();
            else if (targetStamp(journal.configDir, path) !== restored)
                throw new RecoveryRequired('Recovery target changed during restoration: ' + path);
            restoreFileMode(path, entry.mode);
        }
        checkpoint('restored:' + i, journal);
    }
    for (const target of created) {
        for (let path = dirname(target); path !== journal.configDir; path = dirname(path)) {
            try {
                safeTarget(journal.configDir, path);
                fs.rmdirSync(path);
            }
            catch {
                break;
            }
        }
    }
}

/** A crash can leave one publication ahead of the last durable checkpoint.
 * Older v1 journals have the same progress field and need no migration. */
export function recoverFiles(journal: FileJournal, io: Storage, dryRun = false): 'rollback' | 'committed' {
    const applicable = journal.phase === 'applying' || journal.phase === 'rolling-back'
        ? { ...journal, entries: journal.entries.slice(0, journal.progress + 1) } : journal;
    const originals = verify(applicable, io);
    if (journal.phase === 'committed') {
        if (!dryRun) complete(journal);
        return 'committed';
    }
    if (journal.phase === 'prepared') {
        // A user may have independently made the proposal before publication.
        if (journal.progress !== 0) throw new RecoveryRequired('Unexpected progress before publication');
        if (!dryRun) complete(journal);
        return 'rollback';
    }
    if (!dryRun) {
        rollBack(applicable, io, originals);
        complete(applicable);
    }
    return 'rollback';
}

interface WriteAttempt {
    index: number;
    before: string | null;
    refused: boolean;
}

function remainderUncertain(journal: FileJournal, io: Storage, attempt: WriteAttempt | null,
    published: readonly (string | null)[]): boolean {
    if (!attempt || attempt.refused || attempt.index < published.length) return false;
    const entry = journal.entries[attempt.index]!, path = join(journal.configDir, entry.path);
    try {
        return targetStamp(journal.configDir, path) !== attempt.before || hash(io.read(path)) !== entry.before;
    } catch { return true; }
}

function rollBackPublished(journal: FileJournal, io: Storage, published: readonly (string | null)[],
    uncertain: boolean): void {
    const scoped = { ...journal, progress: published.length, entries: journal.entries.slice(0, published.length + (uncertain ? 1 : 0)) };
    if (published.length) {
        const confirmed = { ...scoped, entries: scoped.entries.slice(0, published.length) };
        const originals = verify(confirmed, io, published);
        rollBack(scoped, io, originals, published);
    }
    if (uncertain) throw new RecoveryRequired('Configuration publication needs recovery verification');
    complete(scoped);
}
/** Called under the common installation lock. Immutable before-images precede the durable journal. */
export function commit(directory: string, action: string, changes: Change[], io: Storage, backupAbsent = true, backupOptions?: BackupOptions): string | null {
    assertClear(directory);
    if (!changes.length)
        return null;
    const targets = new Set<string>();
    const planned = changes.map(change => {
        const physical = relativePath(directory, change.path);
        if (!allowedArtifact(physical))
            throw new Error('Unsupported transactional artifact: ' + change.path);
        const name = legacyName(physical);
        if (physical !== layoutName(directory, name))
            throw new RecoveryRequired('The active layout changed before transaction publication: ' + change.path);
        if (targets.has(name))
            throw new Error('Duplicate transactional artifact: ' + change.path);
        targets.add(name);
        assertLayoutWritable(directory, name);
        const maximum = transactionFile(physical)?.maxBytes ?? CONFIGURATION_LIMIT;
        if ((change.desired?.length ?? 0) > maximum)
            throw new Error('Configuration exceeds its size limit: ' + change.path);
        if (change.reviewed) checkReview(change, io);
        else if (hash(io.read(change.path)) !== hash(change.raw))
            throw new RecoveryRequired('Configuration changed before transaction publication');
        const originalMode = change.raw === null ? null : change.reviewed ? change.reviewed.mode : mode(change.path);
        return { ...change, name, originalMode };
    });
    const backup = backupAbsent || planned.some(change => change.raw !== null) ? io.backup(directory, action, planned, backupOptions) : null;
    const journal: FileJournal = {
        ...base(directory, action, 'files'), kind: 'files', backup: backup === null ? null : relativePath(directory, backup),
        phase: 'prepared', progress: 0, entries: planned.map(change => ({
            path: relativePath(directory, change.path),
            snapshot: change.raw === null ? null : relativePath(directory, join(backup!, change.name + '.before')),
            before: hash(change.raw), after: hash(change.desired),
            mode: change.originalMode,
        })),
    };
    verify(journal, io);
    persist(journal);
    checkpoint('prepared', journal);
    const published: (string | null)[] = [];
    let attempt: WriteAttempt | null = null;
    try {
        for (let i = 0; i < planned.length; i++) {
            const change = planned[i]!;
            checkpoint('before-write:' + i, journal);
            const path = relativePath(directory, change.path);
            if (path !== layoutName(directory, change.name))
                throw new RecoveryRequired('The active layout changed during transaction publication: ' + change.path);
            assertLayoutWritable(directory, change.name);
            if (i === 0) {
                journal.phase = 'applying';
                persist(journal);
            }
            safeTarget(directory, change.path);
            if (change.reviewed) checkReview(change, io);
            else if (hash(io.read(change.path)) !== journal.entries[i]!.before)
                throw new RecoveryRequired('Configuration changed during transaction');
            const current = { index: i, before: targetStamp(directory, change.path), refused: false };
            attempt = current;
            const beforePublish = change.reviewed ? () => {
                // The platform has not published this item yet. A conflict must
                // preserve a concurrent edit, including an independent chmod.
                current.refused = true;
                safeTarget(directory, change.path);
                assertLayoutWritable(directory, change.name);
                checkReview(change, io);
                current.refused = false;
            } : undefined;
            const recordPublication = () => {
                if (i === published.length) published.push(targetStamp(directory, change.path));
            };
            if (change.desired === null) {
                if (io.remove(change.path, beforePublish, recordPublication) === false && change.raw !== null) {
                    current.refused = true;
                    throw new RecoveryRequired('Configuration changed during transaction');
                }
            } else io.write(change.path, change.desired, beforePublish, recordPublication);
            recordPublication();
            attempt = null;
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
            rollBackPublished(journal, io, published, remainderUncertain(journal, io, attempt, published));
        }
        catch (rollback) {
            throw new RecoveryRequired(`${String(error)}; rollback incomplete: ${String(rollback)}`);
        }
        throw error;
    }
    return backup;
}
