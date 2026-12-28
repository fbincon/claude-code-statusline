import { constants, openSync, closeSync, fstatSync, lstatSync, type BigIntStats } from 'node:fs';
import { isLinkOrReparse, fileIdentity, sameFileIdentity, FileChangedError, type FileIdentity } from './files.js';
import { readLimitedInput } from './input.js';

export class RegularFileError extends Error {
    constructor(readonly reason: 'target' | 'size', message: string) { super(message); }
}

interface RegularFileEntry {
    stat: BigIntStats;
    identity: FileIdentity;
}

interface RegularFileSnapshot extends RegularFileEntry {
    bytes: Buffer;
}

type FileCheck = (stat: BigIntStats) => void;

/** Reject devices, FIFOs and links before reading, and bound growth during the read. */
export function readBoundedRegularFile(path: string, maximum: number): Buffer | null {
    return readBoundedRegularSnapshot(path, maximum)?.bytes ?? null;
}

function checkRegularFile(stat: BigIntStats, maximum: number): void {
    if (!stat.isFile())
        throw new RegularFileError('target', 'file_type');
    if (stat.size > maximum)
        throw new RegularFileError('size', 'file_size_or_type');
}

export function inspectRegularFile(path: string, maximum: number, check?: FileCheck): RegularFileEntry | null {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!stat)
        return null;
    checkRegularFile(stat, maximum);
    if (isLinkOrReparse(path, stat))
        throw new RegularFileError('target', 'file_type');
    check?.(stat);
    return { stat, identity: fileIdentity(path, stat) };
}

export function readBoundedRegularSnapshot(path: string, maximum: number, check?: FileCheck): RegularFileSnapshot | null {
    for (let attempt = 0; attempt < 3; attempt++) {
        try { return readRegularSnapshotOnce(path, maximum, check); }
        catch (error) {
            if (!(error instanceof FileChangedError) || attempt === 2) throw error;
        }
    }
    throw new FileChangedError();
}
/** Each retry starts over with no-follow, size and identity checks intact.
 * Immutable recovery records use a single attempt and recheck the path. */
export function readRegularSnapshotOnce(path: string, maximum: number, check?: FileCheck): RegularFileSnapshot | null {
    const entry = inspectRegularFile(path, maximum, check);
    if (!entry)
        return null;
    let fd: number;
    try { fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            throw new FileChangedError();
        throw error;
    }
    try {
        const stat = fstatSync(fd, { bigint: true });
        checkRegularFile(stat, maximum);
        check?.(stat);
        if (!sameFileIdentity(entry.identity, stat))
            throw new FileChangedError();
        const bytes = readLimitedInput(maximum, fd, Number(stat.size));
        if (bytes.length > maximum)
            throw new RegularFileError('size', 'output_limit');
        const after = fstatSync(fd, { bigint: true });
        check?.(after);
        if (after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs || after.size !== stat.size)
            throw new FileChangedError();
        return { bytes, stat: after, identity: entry.identity };
    } finally { closeSync(fd); }
}
