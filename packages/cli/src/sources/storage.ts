import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { SourceRegistry } from '@fbincon/statusline-core/contracts/ui';
import { fileRule } from '@fbincon/statusline-core/config/file-rules';
import { MAX_SOURCE_BYTES, SOURCE_FILENAME, emptyRegistry, registry, sourceError } from '@fbincon/statusline-core/extensions/model';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { atomicWrite, isLinkOrReparse, ownedByCurrentUser, privateDirectory } from '@fbincon/statusline-platform/files';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { safeTarget } from '../integration/paths.js';
import { assertLayoutWritable, layoutPath, rolePath } from '../config/layout.js';

export const TERMINAL_JOBS_INDEX = 'terminal-jobs.json';

export function sourceRoot(configDir: string): string {
    return rolePath(configDir, 'source-state');
}

/** Long-lived workers may have selected this path before a layout switch. */
export function assertSourceStateWritable(configDir: string, path: string): void {
    const child = relative(sourceRoot(configDir), path);
    if (!child || isAbsolute(child) || child === '..' || child.startsWith('..' + sep))
        sourceError('conflict');
    // The index binds file fingerprints to its physical store. Each layout rebuilds it.
    const name = child === TERMINAL_JOBS_INDEX ? undefined : fileRule('source-state').path + '/' + child.split(sep).join('/');
    assertLayoutWritable(configDir, name);
}

export function readSourceJson(bytes: Buffer): unknown {
    return readJson(decodeUtf8(bytes), { duplicate: () => sourceError('invalid'), constant: () => sourceError('type') });
}

export function readSourceRegistry(configDir: string): SourceRegistry {
    const path = layoutPath(configDir, SOURCE_FILENAME);
    safeTarget(configDir, path);
    const bytes = readOwnedFile(path, fileRule('sources').maxBytes);
    return bytes === null ? emptyRegistry() : registry(readSourceJson(bytes));
}

export function readSourceState(path: string): unknown {
    const bytes = readOwnedFile(path, fileRule('source-state').maxBytes);
    return bytes === null ? null : JSON.parse(decodeUtf8(bytes));
}

export function writeSourceState(configDir: string, path: string, value: unknown, retrySharing = true): void {
    assertSourceStateWritable(configDir, path);
    safeTarget(configDir, path);
    privateDirectory(sourceRoot(configDir));
    privateDirectory(dirname(path));
    safeTarget(configDir, path);
    const bytes = Buffer.from(pythonJson(value, { ensureAscii: false, indent: 2 }) + '\n');
    if (bytes.length > MAX_SOURCE_BYTES)
        sourceError('output_limit');
    atomicWrite(path, bytes, undefined, retrySharing);
}

export function pruneSourceState(configDir: string, root: string, now: () => number,
    matches = (name: string) => /^[A-Za-z0-9_-]+\.json$/u.test(name)): void {
    try {
        safeTarget(configDir, root);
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
        for (const entry of paths.slice(512)) {
            if (entry.modifiedAt < olderThan) {
                assertSourceStateWritable(configDir, entry.path);
                unlinkSync(entry.path);
            }
        }
    }
    catch { /* Best-effort cleanup. */ }
}
