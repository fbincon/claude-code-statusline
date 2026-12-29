import { closeSync, fsyncSync, lstatSync, mkdirSync, opendirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { PRIVATE_DIRECTORY_MODE } from '@fbincon/statusline-core/config/file-rules';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { guardArtifactPath, inspectOwnedDirectory, inspectOwnedFile, readImmutablePrivateFile, readOwnedFileSnapshot } from './file-access.js';
import { atomicWrite, createPrivateFile, durableUnlink, FileChangedError, isLinkOrReparse, syncDirectory } from './files.js';
import { sha256 } from './hash.js';
import { processAlive } from './processes.js';
import { readBoundedRegularFile } from './regular-file.js';
import { decodeUtf8 } from './utf8.js';

export interface MigrationFile {
    identity: string;
    mode: number | null;
    sha256: string;
}
export interface MigrationTarget {
    root: string;
    path: string;
    maximum: number;
}
export interface StagingFile {
    name: string;
    identity: string | null;
}
export interface Publication {
    check: () => void;
    reserve: (stage: StagingFile) => void;
    created: (stage: StagingFile) => void;
    staged: () => void;
}

export function matchFile(left: MigrationFile | null, right: MigrationFile | null, identity = false): boolean {
    return left?.mode === right?.mode && left?.sha256 === right?.sha256 && (!identity || left?.identity === right?.identity);
}

/** Check all existing parents, not only the leaf. Create missing ones only
 * while applying an already reviewed transaction. */
export function migrationParents(root: string, path: string, create = false): void {
    guardArtifactPath(root, path);
    let parent = root;
    for (const part of relative(root, dirname(path)).split(sep)) {
        if (!part) continue;
        parent = join(parent, part);
        if (inspectOwnedDirectory(parent)) continue;
        if (!create) return;
        mkdirSync(parent, { mode: PRIVATE_DIRECTORY_MODE });
        syncDirectory(parent);
    }
}

export function migrationFile(target: MigrationTarget, collect?: (bytes: Buffer) => void): MigrationFile | null {
    const { root, path, maximum } = target;
    migrationParents(root, path);
    const file = readOwnedFileSnapshot(path, maximum);
    if (!file) return null;
    guardArtifactPath(root, path);
    collect?.(file.bytes);
    return { identity: file.identity, mode: file.mode, sha256: sha256(file.bytes) };
}

export function assertReviewedFile(target: MigrationTarget, expected: MigrationFile | null,
    collect?: (bytes: Buffer) => void): void {
    let contents: Buffer | undefined;
    const actual = migrationFile(target, collect && (bytes => { contents = bytes; }));
    if (!matchFile(actual, expected, true)) throw new FileChangedError('Migration input changed: ' + target.path);
    if (contents) collect?.(contents);
}

export function saveImmutable(root: string, path: string, bytes: Buffer): void {
    migrationParents(root, path, true);
    const fd = createPrivateFile(path);
    try { writeFileSync(fd, bytes); fsyncSync(fd); }
    finally { closeSync(fd); }
    syncDirectory(path);
    if (!bytes.equals(readImmutablePrivateFile(path, bytes.length)))
        throw new FileChangedError('Cannot verify migration snapshot');
}

/** The temporary file lives on the destination volume. Every sharing retry
 * rechecks the exact before-image after the temporary file has been synced. */
export function publishMigrationFile(target: MigrationTarget, before: MigrationFile | null, after: MigrationFile | null,
    bytes: Buffer | undefined, publication: Publication): void {
    const { root, path } = target;
    const recheck = () => {
        publication.check();
        assertReviewedFile(target, before);
    };
    recheck();
    if (after === null) {
        if (before) durableUnlink(path);
    } else {
        if (!bytes || bytes.length > target.maximum || sha256(bytes) !== after.sha256)
            throw new FileChangedError('Invalid migration snapshot');
        let temporary = '', identity = '';
        atomicWrite(path, bytes, stage => {
            if (stage === 'before-replace') publication.staged();
        }, true, () => {
            const written = migrationFile({ ...target, path: temporary });
            if (!matchFile(written, after) || written?.identity !== identity)
                throw new FileChangedError('Migration staging file changed');
            recheck();
        }, {
            mode: after.mode,
            reserve(file) {
                if (inspectOwnedFile(file, 0)) throw new FileChangedError('Migration staging path already occupied');
                // If interrupted inside mkdir, recovery still knows which
                // reviewed, empty destination parents it may prune.
                publication.reserve({ name: basename(file), identity: null });
                migrationParents(root, path, true);
            },
            created(file) {
                temporary = file;
                identity = inspectOwnedFile(file, 0)!.identity;
                publication.created({ name: basename(file), identity });
            },
        });
    }
    if (!matchFile(migrationFile(target), after))
        throw new FileChangedError('Cannot verify migrated file: ' + path);
}

export function directoryEntries(root: string, directory: string, limit: number): string[] {
    if (root !== directory) migrationParents(root, directory);
    if (!inspectOwnedDirectory(directory)) return [];
    const result: string[] = [], stream = opendirSync(directory);
    try {
        for (let item = stream.readSync(); item; item = stream.readSync()) {
            if (result.length >= limit) throw new Error('Too many migration entries in ' + directory);
            const path = join(directory, item.name);
            if (isLinkOrReparse(path) || !(item.isDirectory() || item.isFile()))
                throw new Error('Unsafe migration entry: ' + path);
            result.push(item.name);
        }
    } finally { stream.closeSync(); }
    return result.sort();
}

/** The host owns its session registry. Do not create it or touch its rows.
 * A stale PID is harmless only with evidence of exit or PID reuse. */
export function assertHostSessionsClosed(directory: string): void {
    if (!inspectOwnedDirectory(directory)) return;
    const entries = opendirSync(directory);
    try {
        let count = 0;
        for (let row = entries.readSync(); row; row = entries.readSync()) {
            if (++count > 8192) throw new Error('Cannot verify all Claude sessions');
            if (!/^[1-9]\d{0,9}\.json$/u.test(row.name)) continue;
            const pid = Number(row.name.slice(0, -5)), path = join(directory, row.name);
            // If the row is missing an identity, a live PID or an access
            // failure is still a barrier. Never infer exit from a parse error.
            try { process.kill(pid, 0); }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ESRCH') continue;
                throw new Error('Cannot verify Claude session ' + pid);
            }
            guardArtifactPath(directory, path);
            const raw = readBoundedRegularFile(path, 1024 * 1024);
            if (!raw && !lstatSync(path, { throwIfNoEntry: false })) continue;
            const data = raw && decodeRecord(decodeUtf8(raw));
            if (object(data) && data.pid === pid && typeof data.procStart === 'string' &&
                /^\d+$/u.test(data.procStart) && processAlive(pid, data.procStart) === false) continue;
            throw new ConfigError('migration.sessions', { pid }, 'configuration_conflict');
        }
    } finally { entries.closeSync(); }
}
