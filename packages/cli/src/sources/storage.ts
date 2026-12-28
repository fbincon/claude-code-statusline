import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SourceRegistry } from '@fbincon/statusline-core/contracts/ui';
import { fileRule } from '@fbincon/statusline-core/config/file-rules';
import { MAX_SOURCE_BYTES, SOURCE_FILENAME, emptyRegistry, registry, sourceError } from '@fbincon/statusline-core/extensions/model';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { atomicWrite, isLinkOrReparse, ownedByCurrentUser, privateDirectory } from '@fbincon/statusline-platform/files';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { safeTarget } from '../integration/paths.js';

export function sourceRoot(configDir: string): string {
    return join(configDir, fileRule('source-state').path);
}

export function readSourceJson(bytes: Buffer): unknown {
    return readJson(decodeUtf8(bytes), { duplicate: () => sourceError('invalid'), constant: () => sourceError('type') });
}

export function readSourceRegistry(configDir: string): SourceRegistry {
    const bytes = readOwnedFile(join(configDir, SOURCE_FILENAME), fileRule('sources').maxBytes);
    return bytes === null ? emptyRegistry() : registry(readSourceJson(bytes));
}

export function readSourceState(path: string): unknown {
    const bytes = readOwnedFile(path, fileRule('source-state').maxBytes);
    return bytes === null ? null : JSON.parse(decodeUtf8(bytes));
}

export function writeSourceState(configDir: string, path: string, value: unknown, retrySharing = true): void {
    safeTarget(configDir, path);
    privateDirectory(sourceRoot(configDir));
    privateDirectory(dirname(path));
    safeTarget(configDir, path);
    const bytes = Buffer.from(pythonJson(value, { ensureAscii: false, indent: 2 }) + '\n');
    if (bytes.length > MAX_SOURCE_BYTES)
        sourceError('output_limit');
    atomicWrite(path, bytes, undefined, retrySharing);
}

export function pruneSourceState(root: string, now: () => number, matches = (name: string) => /^[A-Za-z0-9_-]+\.json$/u.test(name)): void {
    try {
        const names = readdirSync(root).filter(matches);
        if (names.length <= 512)
            return;
        const paths = names.flatMap(name => {
            const path = join(root, name);
            const stat = lstatSync(path, { throwIfNoEntry: false });
            return stat?.isFile() && stat.nlink === 1 && ownedByCurrentUser(stat) && !isLinkOrReparse(path, stat)
                ? [{ path, modifiedAt: stat.mtimeMs }] : [];
        }).sort((a, b) => b.modifiedAt - a.modifiedAt);
        const olderThan = now() - 60_000;
        for (const entry of paths.slice(512))
            if (entry.modifiedAt < olderThan)
                unlinkSync(entry.path);
    }
    catch { /* Best-effort cleanup. */ }
}
