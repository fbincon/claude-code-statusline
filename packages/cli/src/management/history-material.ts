import * as fs from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { exactVersion, PackageError } from '@fbincon/statusline-core/management/package';
import { object } from '@fbincon/statusline-core/config/validation';
import { isLinkOrReparse, ownedByCurrentUser } from '@fbincon/statusline-platform/files';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { verifyArchive } from '@fbincon/statusline-platform/npm';
import type { TreeRemovalGuard } from '@fbincon/statusline-platform/remove-tree';
import { safeTarget } from '../integration/paths.js';
import { readRegular } from '../recovery/journal.js';
import { CONFIG_FILES, readSnapshot } from './configuration.js';
import type { PackageOperation } from './store.js';

const ITEM_ENTRY_LIMIT = 32768;
const RUNNER_FILE_LIMIT = 32 * 1024 * 1024;
const RUNNER_SIZE_LIMIT = 256 * 1024 * 1024;
const INVENTORY_LIMIT = 8 * 1024 * 1024;
const HASH = /^[0-9a-f]{64}$/u;

interface Member {
    directory: boolean;
    size: number;
    stamp: string;
    identity: string;
}

export interface HistoryMaterial {
    bytes: number | null;
    stamp: string;
    safe: boolean;
    members: ReadonlyMap<string, Member>;
    ancestors: ReadonlyMap<string, string>;
}

export function historyChildren(path: string, limit: number): string[] {
    const names: string[] = [];
    const dir = fs.opendirSync(path);
    try {
        for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
            if (names.length >= limit) throw new PackageError('journal');
            names.push(entry.name);
        }
    } finally { dir.closeSync(); }
    return names.sort();
}

function identity(stat: fs.BigIntStats): string {
    return [stat.dev, stat.ino, stat.birthtimeNs, stat.mode, stat.uid, stat.gid].join('/');
}

function modification(stat: fs.BigIntStats): string {
    return [stat.ctimeNs, stat.mtimeNs, stat.size, stat.nlink].join('/');
}

function directoryIdentity(path: string): string {
    const stat = fs.lstatSync(path, { bigint: true });
    if (!stat.isDirectory() || isLinkOrReparse(path, stat)) throw new PackageError('conflict');
    return identity(stat);
}

function* historyParents(directory: string, target: string): Iterable<string> {
    let parent = resolve(directory);
    const path = relative(parent, target);
    if (!path || path === '..' || path.startsWith('..' + sep) || isAbsolute(path) || target !== resolve(target))
        throw new PackageError('conflict');
    for (const part of path.split(sep)) {
        yield parent;
        parent = join(parent, part);
    }
}

export function guardHistoryRemoval(directory: string, path: string, material: HistoryMaterial): TreeRemovalGuard {
    const parents = new Map(material.ancestors);
    for (const [name, member] of material.members)
        if (member.directory) parents.set(join(path, name), member.identity);
    return (target, stat, removing) => {
        try {
            // Leaf identities can survive a rename of the containing tree.
            // Check reparse points and directory identities on one walk
            // from the Claude root, using the same stat for both checks.
            for (const parent of historyParents(directory, target)) {
                const reviewed = parents.get(parent);
                if (!reviewed || directoryIdentity(parent) !== reviewed) throw new PackageError('conflict');
            }
        } catch { throw new PackageError('conflict'); }
        const name = relative(path, target).split(sep).join('/');
        const reviewed = material.members.get(name);
        if (!reviewed || isLinkOrReparse(target, stat) || reviewed.directory !== stat.isDirectory() ||
            reviewed.identity !== identity(stat) ||
            (!stat.isDirectory() || !removing) && reviewed.stamp !== modification(stat))
            throw new PackageError('conflict');
    };
}

/** Apparent file size and path identity are useful even for protected data.
 * Never follow a link, traverse a different volume, or charge its target. */
export function historyMaterial(directory: string, path: string, budget: { remaining: number }): HistoryMaterial {
    const members = new Map<string, Member>();
    const ancestors = new Map<string, string>();
    let bytes = 0, safe = true, complete = true, device: bigint | undefined;
    const pending = [''];
    try {
        for (const parent of historyParents(directory, path)) ancestors.set(parent, directoryIdentity(parent));
        while (pending.length) {
            if (members.size >= ITEM_ENTRY_LIMIT || budget.remaining-- <= 0) throw new PackageError('journal');
            const name = pending.pop()!, current = join(path, name);
            const stat = fs.lstatSync(current, { bigint: true });
            device ??= stat.dev;
            if (isLinkOrReparse(current, stat) || stat.dev !== device || !stat.isFile() && !stat.isDirectory())
                throw new PackageError('journal');
            if (!ownedByCurrentUser(stat) || process.platform !== 'win32' && (stat.mode & 0o7077n) ||
                stat.isFile() && stat.nlink !== 1n) safe = false;
            if (/[\p{Cc}\p{Cs}]/u.test(name)) safe = false;
            const size = stat.isFile() ? Number(stat.size) : 0;
            if (!Number.isSafeInteger(bytes + size)) throw new PackageError('journal');
            bytes += size;
            members.set(name, { directory: stat.isDirectory(), size, stamp: modification(stat), identity: identity(stat) });
            if (stat.isDirectory()) for (const child of historyChildren(current, ITEM_ENTRY_LIMIT - members.size - pending.length)) {
                pending.push(name ? name + '/' + child : child);
            }
        }
    } catch {
        safe = false;
        complete = false;
    }
    return { bytes: complete ? bytes : null, stamp: revision([[...ancestors].reverse(), [...members]]), safe, members, ancestors };
}

function stateFile(directory: string, path: string, maximum: number): Buffer {
    safeTarget(directory, path);
    return readRegular(path, maximum);
}

function runnerFiles(directory: string, path: string): Record<string, string> {
    const raw = stateFile(directory, join(path, 'candidate.json'), INVENTORY_LIMIT);
    const data: unknown = JSON.parse(raw.toString('utf8'));
    if (!object(data) || data.schema_version !== 1 || data.name !== PACKAGE_NAME || !exactVersion(data.version) ||
        data.application_version !== data.version || !object(data.files) || Object.hasOwn(data.files, 'candidate.json'))
        throw new PackageError('journal');
    const files = Object.entries(data.files);
    if (files.length > ITEM_ENTRY_LIMIT || !Object.hasOwn(data.files, 'package.json') ||
        !Object.hasOwn(data.files, 'bin/claude-statusline.js') || files.some(([name, digest]) =>
            /[\\:\p{Cc}\p{Cs}]/u.test(name) || name.split('/').some(part => !part || part === '.' || part === '..') ||
            typeof digest !== 'string' || !HASH.test(digest))) throw new PackageError('journal');
    return data.files as Record<string, string>;
}

/** Account only for files declared by a record or copied package. Empty
 * directories are recognized only when they are dedicated storage roles. */
export function verifyHistoryMaterial(directory: string, path: string, material: HistoryMaterial,
    operation: PackageOperation | null, verifyBytes: boolean): void {
    if (!material.safe || !material.members.get('')?.directory) throw new PackageError('journal');
    const files = new Set<string>(operation ? ['operation.json'] : ['execution.json']);
    const directories = new Set(['']);
    function addFile(name: string): void {
        files.add(name);
        const parts = name.split('/');
        while (parts.length > 1) {
            parts.pop();
            directories.add(parts.join('/'));
        }
    }
    if (operation) {
        if (operation.archive) {
            if (!operation.target) throw new PackageError('journal');
            files.add('target.tgz');
            if (verifyBytes) {
                const archive = join(path, 'target.tgz');
                safeTarget(directory, archive);
                verifyArchive(archive, operation.target);
            }
        }
        if (operation.snapshot) {
            const snapshot = operation.snapshot;
            directories.add('snapshot');
            if (Object.keys(snapshot).length !== CONFIG_FILES.length || CONFIG_FILES.some(name =>
                snapshot[name] !== null && (typeof snapshot[name] !== 'string' || !HASH.test(snapshot[name]))))
                throw new PackageError('journal');
            for (const name of CONFIG_FILES)
                if (snapshot[name] !== null) addFile('snapshot/' + name);
            if (verifyBytes) readSnapshot(directory, path, snapshot);
        }
    } else {
        if (material.members.has('detached.json')) files.add('detached.json');
        if (material.members.has('.claim')) directories.add('.claim');
    }
    const runner = operation ? 'recovery-runner' : 'runner';
    if (material.members.has(runner)) {
        const inventory = runnerFiles(directory, join(path, runner));
        addFile(runner + '/candidate.json');
        let size = 0;
        for (const [name, digest] of Object.entries(inventory)) {
            const member = runner + '/' + name;
            const entry = material.members.get(member);
            // npm can omit optional native files for other platforms before
            // the copy. An extra file must still be present in the manifest.
            if (!entry) continue;
            if (entry.directory || (size += entry.size) > RUNNER_SIZE_LIMIT) throw new PackageError('journal');
            addFile(member);
            if (verifyBytes && digest !== sha256(stateFile(directory, join(path, member), RUNNER_FILE_LIMIT)))
                throw new PackageError('journal');
        }
    }
    for (const name of files)
        if (material.members.get(name)?.directory !== false) throw new PackageError('journal');
    for (const [name, member] of material.members)
        if (!(member.directory ? directories : files).has(name)) throw new PackageError('journal');
}
