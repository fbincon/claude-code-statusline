import {
    accessSync, closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync,
    unlinkSync, writeSync, type BigIntStats,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createPrivateFile, FileChangedError, isLinkOrReparse, ownedByCurrentUser, sameFileIdentity } from './files.js';
import { inspectRegularFile, readBoundedRegularSnapshot, readRegularSnapshotOnce, RegularFileError } from './regular-file.js';

export class UnsafeArtifactPath extends Error {}

/** Check the selected root and its descendants without inspecting system ancestors. */
export function guardArtifactPath(directory: string, path: string): void {
    let item = resolve(directory);
    const rel = relative(item, path);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || path !== resolve(path))
        throw new UnsafeArtifactPath('Unsafe installation artifact');
    for (const part of ['', ...rel.split(sep)]) {
        item = join(item, part);
        if (isLinkOrReparse(item))
            throw new UnsafeArtifactPath('Installation artifact contains a symbolic link or reparse point: ' + item);
    }
}

/** A directory can be redirected back to the original tree while a caller
 * descends. Walk back out independently, then verify that the leaf sampled
 * by removeTree still names the same entry. Run this on every retry. */
export function recheckRemovalPath(directory: string, path: string, observed: BigIntStats,
    checkParent: (parent: string, stat: BigIntStats) => void): void {
    const root = resolve(directory);
    guardArtifactPath(root, path);
    for (let parent = dirname(path); ; parent = dirname(parent)) {
        const stat = lstatSync(parent, { bigint: true });
        if (!stat.isDirectory() || isLinkOrReparse(parent, stat)) throw new FileChangedError();
        checkParent(parent, stat);
        if (parent === root) break;
        if (parent === dirname(parent)) throw new UnsafeArtifactPath('Unexpected installation root');
    }
    const current = lstatSync(path, { bigint: true });
    if (isLinkOrReparse(path, current) || !sameFileIdentity(observed, current) ||
        observed.birthtimeNs !== current.birthtimeNs || observed.ctimeNs !== current.ctimeNs ||
        observed.mtimeNs !== current.mtimeNs || observed.size !== current.size || observed.nlink !== current.nlink ||
        observed.mode !== current.mode || observed.uid !== current.uid || observed.gid !== current.gid)
        throw new FileChangedError();
}

export class OwnedFileError extends Error {
    constructor(readonly reason: 'target' | 'owner' | 'permissions' | 'size', path: string) {
        super('Unsafe owned file or directory (' + reason + '): ' + path);
        this.name = 'OwnedFileError';
    }
}

export interface OwnedFileInfo {
    mode: number | null;
    identity: string;
}

export interface OwnedFileSnapshot extends OwnedFileInfo {
    bytes: Buffer;
}

export interface ImmutableFileSnapshot extends OwnedFileSnapshot {
    stat: BigIntStats;
}

function mode(stat: BigIntStats): number | null {
    return process.platform === 'win32' ? null : Number(stat.mode & 0o7777n);
}

/** Check the same policy on the path and the opened descriptor. */
function checkOwnedFile(path: string, stat: BigIntStats, access: 'owned' | 'private'): void {
    if (stat.nlink === 0n)
        throw new FileChangedError();
    if (stat.nlink !== 1n)
        throw new OwnedFileError('target', path);
    if (!ownedByCurrentUser(stat))
        throw new OwnedFileError('owner', path);
    const permissions = mode(stat);
    if (permissions !== null && ((permissions & 0o7000) || (access === 'private' && (permissions & 0o077))))
        throw new OwnedFileError('permissions', path);
}

function forOwnedFile<T>(path: string, maximum: number, action: () => T): T {
    if (!Number.isSafeInteger(maximum) || maximum < 0)
        throw new RangeError('Invalid owned file size limit');
    try { return action(); }
    catch (error) {
        if (error instanceof RegularFileError)
            throw new OwnedFileError(error.reason, path);
        throw error;
    }
}

function fileInfo(entry: NonNullable<ReturnType<typeof inspectRegularFile>>): OwnedFileInfo {
    const { identity: { dev, ino }, stat } = entry;
    return { mode: mode(stat), identity: [dev, ino, stat.birthtimeNs].join('/') };
}

/** Read metadata without opening the file for data or changing its mode. */
export function inspectOwnedFile(path: string, maximum: number): OwnedFileInfo | null {
    return forOwnedFile(path, maximum, () => {
        const entry = inspectRegularFile(path, maximum, stat => checkOwnedFile(path, stat, 'owned'));
        return entry && fileInfo(entry);
    });
}

/** Report ordinary permission deviations so they can be reviewed and repaired. */
export function readOwnedFileSnapshot(path: string, maximum: number): OwnedFileSnapshot | null {
    const entry = ownedSnapshot(path, maximum, 'owned');
    return entry && { ...fileInfo(entry), bytes: entry.bytes };
}

function ownedSnapshot(path: string, maximum: number, access: 'owned' | 'private') {
    return forOwnedFile(path, maximum, () => readBoundedRegularSnapshot(path, maximum, stat => checkOwnedFile(path, stat, access)));
}

export function readOwnedFile(path: string, maximum: number, access: 'owned' | 'private' = 'owned'): Buffer | null {
    return ownedSnapshot(path, maximum, access)?.bytes ?? null;
}

/** A journal or backup cannot advance to a different identity during a read.
 * Unlike replaceable progress, it is never sampled again on a race. */
export function readImmutablePrivateFile(path: string, maximum: number): Buffer {
    return immutableSnapshot(path, maximum).bytes;
}

/** Preserve the identity and mode of precisely the immutable bytes read. */
export function readImmutablePrivateFileSnapshot(path: string, maximum: number): ImmutableFileSnapshot {
    const snapshot = immutableSnapshot(path, maximum);
    return { ...fileInfo(snapshot), bytes: snapshot.bytes, stat: snapshot.stat };
}

function immutableSnapshot(path: string, maximum: number) {
    const check = (stat: BigIntStats) => checkOwnedFile(path, stat, 'private');
    return forOwnedFile(path, maximum, () => {
        const snapshot = readRegularSnapshotOnce(path, maximum, check);
        if (!snapshot) throw Object.assign(new Error('Missing private file: ' + path), { code: 'ENOENT' });
        const after = inspectRegularFile(path, maximum, check);
        if (!after || !sameFileIdentity(after.identity, snapshot.identity) ||
            after.stat.ctimeNs !== snapshot.stat.ctimeNs || after.stat.mtimeNs !== snapshot.stat.mtimeNs ||
            after.stat.mode !== snapshot.stat.mode || after.stat.size !== snapshot.stat.size)
            throw new FileChangedError();
        return snapshot;
    });
}

/** Restore a reviewed POSIX mode through the verified descriptor. */
export function restoreFileMode(path: string, permissions: number): void {
    if (process.platform === 'win32')
        return;
    if (!Number.isInteger(permissions) || permissions < 0 || permissions > 0o777)
        throw new RangeError('Invalid restored file mode');

    const before = inspectOwnedFile(path, Number.MAX_SAFE_INTEGER);
    if (!before)
        throw new FileChangedError();
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = fstatSync(fd, { bigint: true });
        if (!stat.isFile())
            throw new OwnedFileError('target', path);
        checkOwnedFile(path, stat, 'owned');
        const opened = fileInfo({ identity: stat, stat });
        const current = lstatSync(path, { bigint: true });
        if (opened.identity !== before.identity || opened.mode !== before.mode ||
            !sameFileIdentity(stat, current) || mode(current) !== opened.mode)
            throw new FileChangedError();
        checkOwnedFile(path, current, 'owned');
        fchmodSync(fd, permissions);
        fsyncSync(fd);
    } finally { closeSync(fd); }
}

/** This policy is for owned storage directories. Shared roots use their own access rules. */
export function inspectOwnedDirectory(path: string): { mode: number | null } | null {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!stat)
        return null;
    if (!stat.isDirectory() || isLinkOrReparse(path, stat))
        throw new OwnedFileError('target', path);
    if (!ownedByCurrentUser(stat))
        throw new OwnedFileError('owner', path);
    return { mode: mode(stat) };
}

/** Read-only preflight. Check the nearest existing parent when creating a new
 * private directory, without assuming ownership of a shared ancestor. */
export function checkDirectoryCreation(root: string, path: string): void {
    guardArtifactPath(root, path);
    let parent = path;
    if (!inspectOwnedDirectory(parent)) {
        parent = dirname(parent);
        while (parent !== root && !lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
        const info = lstatSync(parent);
        if (!info.isDirectory() || isLinkOrReparse(parent, info)) throw new OwnedFileError('target', parent);
    }
    accessSync(parent, constants.W_OK | constants.X_OK);
}

/** Opt-in write probe of an existing directory. Never create the directory itself. */
export function probeDirectory(path: string): void {
    if (!inspectOwnedDirectory(path))
        throw new OwnedFileError('target', path);
    const probe = join(path, '.statusline-probe-' + randomUUID());
    const fd = createPrivateFile(probe);
    try {
        try {
            if (writeSync(fd, Buffer.from('1')) !== 1)
                throw new Error('Incomplete directory write probe');
        }
        finally { closeSync(fd); }
    } finally { unlinkSync(probe); }
}
