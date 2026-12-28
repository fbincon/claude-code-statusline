/** Bounded snapshots of atomically replaced, caller-owned private state. */
import { OwnedFileError, readOwnedFile } from './file-access.js';

export class PrivateStateError extends Error {
    constructor(readonly reason: 'target' | 'owner' | 'permissions' | 'size', message: string) { super(message); }
}

/** Retry only identity/content races; unsafe files, missing data and invalid JSON
 * remain errors. Immutable recovery journals and snapshots use their own reader. */
export function readPrivateState(path: string, maximum = 1024 * 1024): Buffer {
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 32 * 1024 * 1024) throw new RangeError('Invalid private state limit');
    try {
        const bytes = readOwnedFile(path, maximum, 'private');
        if (bytes === null)
            throw Object.assign(new Error('Private state is missing: ' + path), { code: 'ENOENT' });
        return bytes;
    } catch (error) {
        if (error instanceof OwnedFileError)
            throw new PrivateStateError(error.reason, 'Unsafe, non-private or oversized private state');
        throw error;
    }
}
