/** Bounded snapshots of atomically replaced, caller-owned private state. */
import { constants, openSync, closeSync, fstatSync, lstatSync } from 'node:fs';
import { FileChangedError, fileIdentity, sameFileIdentity, isLinkOrReparse } from './files.js';
import { readLimitedInput } from './input.js';
import type { BigIntStats } from 'node:fs';

export class PrivateStateError extends Error {
    constructor(readonly reason: 'target' | 'owner' | 'permissions' | 'size', message: string) { super(message); }
}

function privateFileProblem(stat: BigIntStats): PrivateStateError['reason'] | null {
    if (!stat.isFile()) return 'target';
    if (process.platform === 'win32') return null;
    if (stat.uid !== BigInt(process.geteuid!())) return 'owner';
    return (stat.mode & 0o077n) === 0n ? null : 'permissions';
}
function snapshot(path: string, maximum: number): Buffer {
    const before = lstatSync(path, { bigint: true });
    const problem = privateFileProblem(before) ?? (isLinkOrReparse(path) ? 'target' : before.size > BigInt(maximum) ? 'size' : null);
    if (problem) throw new PrivateStateError(problem, 'Unsafe, non-private or oversized private state');
    const identity = fileIdentity(path, before);
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
        const opened = fstatSync(fd, { bigint: true });
        const openedProblem = privateFileProblem(opened) ?? (opened.size > BigInt(maximum) ? 'size' : null);
        if (openedProblem) throw new PrivateStateError(openedProblem, 'Unsafe private state');
        if (!sameFileIdentity(identity, opened)) throw new FileChangedError();
        const bytes = readLimitedInput(maximum, fd, Number(opened.size));
        if (bytes.length > maximum) throw new PrivateStateError('size', 'Private state grew past its limit');
        const after = fstatSync(fd, { bigint: true });
        const afterProblem = privateFileProblem(after);
        if (afterProblem) throw new PrivateStateError(afterProblem, 'Private state permissions changed');
        if (after.mtimeNs !== opened.mtimeNs || after.size !== opened.size) throw new FileChangedError();
        return bytes;
    } finally { closeSync(fd); }
}
/** Retry only identity/content races; unsafe files, missing data and invalid JSON
 * remain errors. Immutable recovery journals and snapshots use their own reader. */
export function readPrivateState(path: string, maximum = 1024 * 1024): Buffer {
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 32 * 1024 * 1024) throw new RangeError('Invalid private state limit');
    for (let attempt = 0; attempt < 3; attempt++) {
        try { return snapshot(path, maximum); }
        catch (error) { if (!(error instanceof FileChangedError) || attempt === 2) throw error; }
    }
    throw new FileChangedError();
}
