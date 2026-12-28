import { MAX_SOURCE_BYTES } from '@fbincon/statusline-core/extensions/model';
import { lstatSync } from 'node:fs';
import { fileIdentity, isLinkOrReparse } from './files.js';
import { readBoundedRegularFile } from './regular-file.js';

export function readSourceFile(path: string): Buffer | null {
    return readBoundedRegularFile(path, MAX_SOURCE_BYTES);
}

/** For an expendable index of immutable terminal jobs only. Unknown file
 * identities must take the ordinary bounded file reader on every scan. */
export function sourceFileStamp(path: string): string | null {
    try {
        const s = lstatSync(path, { bigint: true });
        if (!s.isFile() || !s.ino || s.nlink !== 1n || s.size > MAX_SOURCE_BYTES || isLinkOrReparse(path, s)) return null;
        const dev = s.dev || fileIdentity(path, s).dev;
        return dev ? [dev, s.ino, s.mode, s.size, s.birthtimeNs, s.ctimeNs, s.mtimeNs].join('/') : null;
    } catch { return null; }
}
