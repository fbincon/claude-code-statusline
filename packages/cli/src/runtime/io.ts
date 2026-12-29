import * as fs from 'node:fs';
import { join } from 'node:path';
import { readJson } from '@fbincon/statusline-core/json-read';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { trim } from '@fbincon/statusline-core/runtime/transcript';
import { int, object } from '@fbincon/statusline-core/runtime/values';
import { CONFIGURATION_LIMIT } from '@fbincon/statusline-core/config/file-rules';
import { atomicWrite, durableUnlink, isLinkOrReparse, withLock, privateDirectory } from '@fbincon/statusline-platform/files';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { readCompleteLines } from '@fbincon/statusline-platform/line-cursor';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { decodeUtf8, decodeJsonBytes } from '@fbincon/statusline-platform/utf8';
import { readDataJson } from './json-data.js';
export interface FileInfo {
    size: bigint;
    mtimeNs: bigint;
    ctimeNs?: bigint;
    regular?: boolean;
    dev: bigint;
    ino: bigint;
}
export interface Entry {
    name: string;
    path: string;
    file: boolean;
    directory: boolean;
    link: boolean;
}
export interface RuntimeIO {
    /** Supplying a bound selects the reader for owned artifacts. Host inputs use their own reader. */
    read(path: string, ownedMaximum?: number): Buffer | null;
    readPrivateSnapshot?(path: string, maximum?: number): Buffer | null;
    readRegistry?(path: string): Buffer | null;
    write(path: string, raw: Buffer): void;
    remove(path: string, beforeRemove?: () => void): void;
    privateDirectory(path: string): void;
    lock<T>(path: string, callback: () => T, nonBlocking?: boolean): T;
    stat(path: string, follow?: boolean): FileInfo;
    entries(path: string): Entry[];
    isLink(path: string): boolean;
    resolve(path: string): string;
    lines(path: string, start: bigint, visit: (line: Buffer) => void, end?: bigint): bigint;
}
export function runtimeIO(): RuntimeIO {
    return {
        read(path, ownedMaximum) {
            if (ownedMaximum !== undefined)
                return readOwnedFile(path, ownedMaximum);
            try {
                return fs.readFileSync(path);
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                    return null;
                throw error;
            }
        },
        write(path, raw) { atomicWrite(path, raw); }, remove: durableUnlink, privateDirectory, lock: withLock,
        stat(path, follow = true) {
            const stat = follow ? fs.statSync(path, { bigint: true }) : fs.lstatSync(path, { bigint: true });
            return { size: stat.size, mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs, dev: stat.dev, ino: stat.ino, regular: stat.isFile() };
        },
        entries(path) { return fs.readdirSync(path, { withFileTypes: true }).map(entry => ({ name: entry.name, path: join(path, entry.name), file: entry.isFile(), directory: entry.isDirectory(), link: entry.isSymbolicLink() })); },
        isLink: isLinkOrReparse, resolve: resolvedPath, lines: readCompleteLines,
    };
}
/** Renderer maintenance can retry on the next frame without stalling stdout. */
export function renderRuntimeIO(): RuntimeIO {
    return {
        ...runtimeIO(),
        readPrivateSnapshot: readRuntimeSnapshot,
        readRegistry: path => readBoundedRegularFile(path, 32 * 1024 * 1024),
        lock: (path, action) => withLock(path, action, true),
        write(path, raw) { atomicWrite(path, raw, undefined, false); },
    };
}

export function readRuntimeSnapshot(path: string, maximum = CONFIGURATION_LIMIT): Buffer | null {
    try { return readPrivateState(path, maximum); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

export function readStored(io: Pick<RuntimeIO, 'read'>, path: string, bytes = false): unknown {
    const raw = io.read(path);
    return raw === null ? null : readJson(bytes ? decodeJsonBytes(raw) : decodeUtf8(raw));
}
/** Registry idle evidence only applies to a complete, unchanged main transcript. */
export function transcriptAtCursor(io: Pick<RuntimeIO, 'stat'>, cursor: unknown): boolean {
    if (!object(cursor) || typeof cursor.path !== 'string' || cursor.partial_end != null) return false;
    try {
        const stat = io.stat(cursor.path);
        return stat.size === int(cursor.size) && stat.mtimeNs === int(cursor.mtime_ns) &&
            equalSettings(cursor.identity, [stat.dev, stat.ino]);
    } catch { return false; }
}
export function transcriptChunk(io: RuntimeIO, path: string, start: bigint): {
    lines: unknown[];
    cursor: bigint;
} {
    const lines: unknown[] = [];
    const result = visitTranscript(io, path, start, row => { lines.push(row); });
    return result ? { lines, cursor: result.cursor } : { lines: [], cursor: start };
}
/** Visit parsed complete records without retaining the transcript. A caller must
 * stage its reductions until success; I/O failure discards the entire chunk. */
export function visitTranscript(io: RuntimeIO, path: string, start: bigint, visit: (row: unknown, end: bigint) => void,
    limit?: bigint): { cursor: bigint; count: number } | null {
    let first = true;
    let count = 0, consumerFailed = false, end = start;
    try {
        const cursor = io.lines(path, start, raw => {
            end += BigInt(raw.length);
            let text = raw.toString('utf8');
            if (first && text.startsWith('\uFEFF'))
                text = text.slice(1);
            first = false;
            text = trim(text);
            if (!text)
                return;
            let row: unknown;
            try { row = readDataJson(text); }
            catch { return; /* A malformed complete line is consumed permanently. */ }
            count++;
            try { visit(row, end); }
            catch (error) { consumerFailed = true; throw error; }
        }, limit);
        return { count, cursor };
    }
    catch (error) {
        if (consumerFailed) throw error;
        return null;
    }
}
