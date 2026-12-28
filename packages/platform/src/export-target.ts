import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, sep } from 'node:path';
import { PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { isLinkOrReparse, retryWindows, sameFileIdentity, syncDirectory } from './files.js';

export interface ProtectedLocation {
    path: string;
    tree: boolean;
}

export class ProtectedExportTarget extends Error {
    constructor(readonly location: string) {
        super('Protected export target');
    }
}

interface ProjectedPath {
    existingPath: string;
    entry: fs.BigIntStats;
    missingNames: string[];
}

function fileError(code: string): Error {
    return Object.assign(new Error(code), { code });
}

function unavailable(error: unknown): boolean {
    const code = (error as NodeJS.ErrnoException).code;
    return ['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes(code ?? '');
}

function ancestors(path: string): string[] {
    const result: string[] = [];
    for (let parent = dirname(path); parent !== path; parent = dirname(path)) {
        result.push(parent);
        path = parent;
    }
    return result;
}

function inside(directory: string, path: string): boolean {
    return path.startsWith(directory.endsWith(sep) ? directory : directory + sep);
}

function statIfPresent(path: string, allowUnavailable = false): fs.BigIntStats | undefined {
    try {
        return fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR' && !(allowUnavailable && unavailable(error))) throw error;
        return undefined;
    }
}

function linkDestination(path: string): string {
    const link = fs.readlinkSync(path);
    if (isAbsolute(link)) return link;
    const parent = fs.realpathSync.native(dirname(path));
    // Leave any parent components for the filesystem to resolve through links.
    return parent + (parent.endsWith(sep) ? '' : sep) + link;
}

/** Project a missing path from its nearest accessible ancestor. Unavailable
 * protected roots still reserve their reachable spelling and known link target. */
function projectPath(path: string, allowUnavailable = false): ProjectedPath {
    const missingNames: string[] = [];
    let links = 0;
    for (;;) {
        const entry = statIfPresent(path, allowUnavailable);
        if (entry) {
            try {
                const existingPath = fs.realpathSync.native(path);
                return { existingPath, entry: fs.statSync(existingPath, { bigint: true }), missingNames };
            } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (entry.isSymbolicLink() && links < 40 && (code === 'ENOENT' || code === 'ENOTDIR' ||
                    allowUnavailable && unavailable(error))) {
                    links++;
                    try {
                        path = linkDestination(path);
                        continue;
                    } catch (linkError) {
                        if (!allowUnavailable || !unavailable(linkError)) throw linkError;
                    }
                }
                if (!allowUnavailable || !unavailable(error)) throw error;
            }
        }
        const parent = dirname(path);
        if (parent === path) throw fileError('ENOENT');
        missingNames.unshift(basename(path));
        path = parent;
    }
}

function reservedName(name: string): string {
    const native = process.platform === 'win32' ? name.replace(/[ .]+$/u, '') : name;
    return native.normalize('NFC').toLowerCase();
}

function sameLocation(left: ProjectedPath, right: ProjectedPath): boolean {
    const sameAnchor = left.existingPath === right.existingPath ||
        left.entry.dev !== 0n && right.entry.dev !== 0n && left.entry.ino !== 0n &&
        sameFileIdentity(left.entry, right.entry);
    // A missing name has no file identity. Reserve aliases of those names
    // within the same directory, even when case sensitivity varies by mount.
    return sameAnchor && left.missingNames.length === right.missingNames.length &&
        left.missingNames.every((name, index) => reservedName(name) === reservedName(right.missingNames[index]!));
}

function rejectLiteralDestination(path: string, locations: readonly ProtectedLocation[]): void {
    for (const { path: location, tree } of locations) {
        if (location === path || tree && inside(location, path)) throw new ProtectedExportTarget(location);
    }
}

function protect(path: string, target: string, locations: readonly ProtectedLocation[]): void {
    rejectLiteralDestination(target, locations);
    const destination = projectPath(target);
    const physical = join(destination.existingPath, ...destination.missingNames);
    const parents = new Set([...ancestors(path), ...ancestors(target), ...ancestors(physical)]);
    const projectedParents = [...parents].map(parent => projectPath(parent));
    for (const { path: location, tree } of locations) {
        const protectedPath = projectPath(location, true);
        if (sameLocation(destination, protectedPath) ||
            tree && projectedParents.some(parent => sameLocation(parent, protectedPath))) {
            throw new ProtectedExportTarget(location);
        }
    }
}

function inspect(path: string, locations: readonly ProtectedLocation[], overwrite: boolean) {
    // Windows stream names can address bytes inside an existing file.
    if (process.platform === 'win32' && path.slice(parse(path).root.length).includes(':')) throw fileError('EINVAL');
    rejectLiteralDestination(path, locations);
    const directory = projectPath(dirname(path));
    const target = join(directory.existingPath, ...directory.missingNames, basename(path));
    protect(path, target, locations);
    if (directory.missingNames.length || !directory.entry.isDirectory()) throw fileError('ENOENT');
    const entry = statIfPresent(target);
    if (entry) {
        if (!overwrite) throw fileError('EEXIST');
        if (isLinkOrReparse(target, entry)) throw fileError('ELOOP');
        if (!entry.isFile()) throw fileError(entry.isDirectory() ? 'EISDIR' : 'EINVAL');
        // A hard link can point to a snapshot anywhere in an owned tree.
        if (entry.nlink !== 1n) throw fileError('EMLINK');
    }
    return { directory, target, entry };
}

function unchanged(before: ReturnType<typeof inspect>, after: ReturnType<typeof inspect>): boolean {
    return before.target === after.target && sameFileIdentity(before.directory.entry, after.directory.entry) &&
        (before.entry && after.entry ? sameFileIdentity(before.entry, after.entry) &&
            before.entry.ctimeNs === after.entry.ctimeNs && before.entry.mtimeNs === after.entry.mtimeNs &&
            before.entry.mode === after.entry.mode && before.entry.size === after.entry.size :
            before.entry === after.entry);
}

export function checkExportTarget(path: string, locations: readonly ProtectedLocation[], overwrite: boolean): void {
    inspect(path, locations, overwrite);
}

/** Publish a portable file in its checked physical parent, without creating directories. */
export function writeExport(path: string, bytes: Buffer, locations: readonly ProtectedLocation[], overwrite: boolean): void {
    const before = inspect(path, locations, overwrite);
    const temporary = join(before.directory.existingPath, `.statusline-export-${randomUUID()}`);
    const fd = fs.openSync(temporary, 'wx', PRIVATE_FILE_MODE);
    try {
        try {
            fs.writeFileSync(fd, bytes);
            fs.fsyncSync(fd);
        } finally {
            fs.closeSync(fd);
        }
        retryWindows(() => {
            if (!unchanged(before, inspect(path, locations, overwrite))) throw fileError('EAGAIN');
            if (overwrite) fs.renameSync(temporary, before.target);
            else fs.linkSync(temporary, before.target);
        });
        syncDirectory(before.target);
    } finally {
        try { fs.unlinkSync(temporary); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
    }
}
