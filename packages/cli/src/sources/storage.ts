import { readdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SourceRegistry } from '@fbincon/statusline-core/contracts/ui';
import { MAX_SOURCE_BYTES, SOURCE_FILENAME, emptyRegistry, registry, sourceError } from '@fbincon/statusline-core/extensions/model';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { atomicWrite, privateDirectory } from '@fbincon/statusline-platform/files';
import { readSourceFile } from '@fbincon/statusline-platform/source-files';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { safeTarget } from '../integration/paths.js';

export function sourceRoot(configDir: string): string {
    return join(configDir, 'statusline_runtime', 'sources');
}

export function readSourceJson(bytes: Buffer): unknown {
    return readJson(decodeUtf8(bytes), { duplicate: () => sourceError('invalid'), constant: () => sourceError('type') });
}

export function readSourceRegistry(configDir: string): SourceRegistry {
    const bytes = readSourceFile(join(configDir, SOURCE_FILENAME));
    return bytes === null ? emptyRegistry() : registry(readSourceJson(bytes));
}

export function readSourceState(path: string): unknown {
    const bytes = readSourceFile(path);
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

export function pruneSourceState(root: string, now: () => number): void {
    try {
        const names = readdirSync(root).filter(name => /^[A-Za-z0-9_-]+\.json$/u.test(name));
        if (names.length <= 512)
            return;
        const paths = names.map(name => {
            const path = join(root, name);
            return { path, modifiedAt: statSync(path).mtimeMs };
        }).sort((a, b) => b.modifiedAt - a.modifiedAt);
        const olderThan = now() - 60_000;
        for (const entry of paths.slice(512))
            if (entry.modifiedAt < olderThan)
                unlinkSync(entry.path);
    }
    catch { /* Best-effort cleanup. */ }
}
