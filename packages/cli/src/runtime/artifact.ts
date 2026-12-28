import { dirname, join, relative, resolve, sep } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { guardArtifactPath, inspectOwnedDirectory, OwnedFileError, readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { sha256 } from '@fbincon/statusline-platform/hash';

export function runtimeSessionPath(root: string, role: 'turns' | 'live' | 'agent-durations', session: string): string {
    return join(root, FILE_RULES[role].path, sha256(session) + '.json');
}

/** Check ownership within product storage. The Claude configuration root may
 * be shared, including when a cache resolves its existing root alias. */
export function guardRuntimeArtifact(root: string, path: string,
    { sharedRoot, directory = false }: { sharedRoot?: string; directory?: boolean } = {}): void {
    guardArtifactPath(root, path);
    let parent = resolve(root);
    const shared = sharedRoot !== undefined && (relative(parent, sharedRoot) === '' || relative(parent, resolvedPath(sharedRoot)) === '');
    if (!shared && !inspectOwnedDirectory(parent)) return;
    const descendants = relative(parent, directory ? path : dirname(path));
    if (descendants === '') return;
    for (const name of descendants.split(sep)) {
        parent = join(parent, name);
        if (!inspectOwnedDirectory(parent)) return;
    }
}

/** Check the selected root before opening a product-owned runtime artifact. */
export function readRuntimeArtifact(root: string, path: string, maxBytes: number,
    read: (path: string, maxBytes: number) => Buffer | null = readOwnedFile, sharedRoot?: string): Buffer | null {
    guardRuntimeArtifact(root, path, { sharedRoot });
    const bytes = read(path, maxBytes);
    if (bytes !== null && bytes.length > maxBytes)
        throw new OwnedFileError('size', path);
    return bytes;
}
