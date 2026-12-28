import { join } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { guardArtifactPath, OwnedFileError, readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { sha256 } from '@fbincon/statusline-platform/hash';

export function runtimeSessionPath(root: string, role: 'turns' | 'live' | 'agent-durations', session: string): string {
    return join(root, FILE_RULES[role].path, sha256(session) + '.json');
}

/** Check the selected root before opening a product-owned runtime artifact. */
export function readRuntimeArtifact(root: string, path: string, maxBytes: number,
    read: (path: string, maxBytes: number) => Buffer | null = readOwnedFile): Buffer | null {
    guardArtifactPath(root, path);
    const bytes = read(path, maxBytes);
    if (bytes !== null && bytes.length > maxBytes)
        throw new OwnedFileError('size', path);
    return bytes;
}
