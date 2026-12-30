import { lstatSync, opendirSync, realpathSync, type BigIntStats } from 'node:fs';
import { dirname, isAbsolute, join, parse, posix, relative, resolve, sep } from 'node:path';
import {
    FILE_ROLES, FILE_RULES, layoutRelative, legacyName, roleRelative, transactionFile,
    type FileRole, type Layout,
} from '@fbincon/statusline-core/config/file-rules';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { isStorageId } from '@fbincon/statusline-core/contracts/storage';
import { readImmutablePrivateFileSnapshot, recheckRemovalPath } from '@fbincon/statusline-platform/file-access';
import { fileIdentity, isLinkOrReparse, ownedByCurrentUser } from '@fbincon/statusline-platform/files';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { directoryIdentity } from '@fbincon/statusline-platform/layout';
import type { TreeRemovalGuard } from '@fbincon/statusline-platform/remove-tree';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { layoutRecord } from '../config/layout.js';
import { validTakeoverId, type StatusLineTakeoverEvidence } from '../config/storage.js';
import { safeTarget } from '../integration/paths.js';
import { allowedArtifact } from './journal.js';

const LAYOUTS = ['legacy', 'current'] as const;
const MAX_ENTRIES = 4096;
const MAX_TREE_ENTRIES = 4 * MAX_ENTRIES;
const MAX_METADATA_BYTES = FILE_RULES.transactions.maxBytes;
const MAX_BACKUP_BYTES = 8 * FILE_RULES.backups.maxBytes;
const ORDINARY_NAME = /^cli-([a-z0-9][a-z0-9_.-]*)-\d{8}-\d{6}(?:-[1-9]\d*)?$/u;
const HASH = /^[a-f0-9]{64}$/u;
const CREATED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})$/u;
const TAKEOVER_PREFIX = 'cli-install-';

export interface BackupEntry {
    id: string;
    layout: Layout;
    path: string;
}

export interface BackupIndex {
    entries: BackupEntry[];
    other: string[];
    incomplete: boolean;
}

interface ArtifactInfo {
    /** The historical logical name. Current-layout paths map to the same key. */
    name: string;
    role: FileRole | null;
    originalPath: string;
    state: 'before' | 'absent';
    sha256: string | null;
    mode: number | null;
    /** The transaction's intended publication, even if it was interrupted. */
    afterSha256: string | null;
    afterKnown: boolean;
}

export interface BackupArtifact extends ArtifactInfo {
    raw: Buffer | null;
}

interface BackupInfo {
    id: string;
    layout: Layout;
    directory: string;
    action: string;
    createdAt: string | null;
    verification: 'legacy' | 'verified';
    revision: string;
    bytes: number;
    protectedReasons: string[];
    statusLineTakeover: StatusLineTakeoverEvidence | null;
}

export interface BackupInspection extends BackupInfo {
    artifacts: ArtifactInfo[];
    removalGuard: TreeRemovalGuard;
}

export interface BackupRecord extends BackupInfo {
    artifacts: BackupArtifact[];
}

export class InvalidBackup extends ConfigError {
    constructor() { super('storage.backup_invalid', {}, 'invalid_backup'); this.name = 'InvalidBackup'; }
}

function invalidBackup(): never { throw new InvalidBackup(); }

function tag(name: string): { action: string; takeoverId: string | null } | null {
    if (!isStorageId('current:' + name)) return null;
    const ordinary = ORDINARY_NAME.exec(name);
    if (ordinary) return { action: ordinary[1]!, takeoverId: null };
    const id = name.slice(TAKEOVER_PREFIX.length);
    return name.startsWith(TAKEOVER_PREFIX) && validTakeoverId(id) ? { action: 'install', takeoverId: id } : null;
}

export function takeoverBackupId(layout: Layout, id: string): string {
    if (!validTakeoverId(id)) return invalidBackup();
    return layout + ':' + TAKEOVER_PREFIX + id;
}

function rootPath(configDir: string, layout: Layout): string {
    return join(configDir, roleRelative('backups', layout));
}

function backupSelection(id: string): { layout: Layout; name: string; entry: NonNullable<ReturnType<typeof tag>> } | null {
    if (!isStorageId(id)) return null;
    const separator = id.indexOf(':'), layout = id.slice(0, separator), name = id.slice(separator + 1);
    const entry = tag(name);
    if ((layout !== 'legacy' && layout !== 'current') || !entry) return null;
    return { layout, name, entry };
}

/** Resolve only names in this product's ordinary backup namespace. */
export function backupPathForId(configDir: string, id: string): string | null {
    const selected = backupSelection(id);
    return selected ? join(rootPath(resolve(configDir), selected.layout), selected.name) : null;
}

interface DirectoryStamp { identity: string; version: string }

/** Backup directories may predate private directory defaults. Directories
 * writable by another account cannot establish ownership of their entries. */
function directoryState(path: string, stat: BigIntStats): DirectoryStamp {
    if (!stat.isDirectory() || isLinkOrReparse(path, stat) || !ownedByCurrentUser(stat) ||
        (process.platform !== 'win32' && (stat.mode & 0o022n) !== 0n))
        return invalidBackup();
    const { dev, ino } = fileIdentity(path, stat, 'directory');
    const identity = [dev, ino, stat.birthtimeNs, stat.mode].join('/');
    return { identity, version: [identity, stat.ctimeNs, stat.mtimeNs].join('/') };
}

function directoryStamp(configDir: string, path: string): DirectoryStamp | null {
    safeTarget(configDir, path);
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return stat ? directoryState(path, stat) : null;
}

function namesIn(path: string, limit: number): string[] {
    const names: string[] = [], stream = opendirSync(path);
    try {
        for (let item = stream.readSync(); item; item = stream.readSync()) {
            if (names.length === limit) return invalidBackup();
            names.push(item.name);
        }
    } finally { stream.closeSync(); }
    return names.sort();
}

/** Enumerating a backup directory never follows, repairs or removes an entry. */
export function backupEntries(directory: string): BackupIndex {
    const configDir = resolve(directory);
    const result: BackupIndex = { entries: [], other: [], incomplete: false };
    for (const layout of LAYOUTS) {
        const root = rootPath(configDir, layout);
        try {
            const before = directoryStamp(configDir, root);
            if (before === null) continue;
            if (layout === 'current' && !layoutRecord(configDir)) invalidBackup();
            const names = namesIn(root, MAX_ENTRIES);
            if (directoryStamp(configDir, root)?.version !== before.version) invalidBackup();
            for (const name of names) {
                const path = join(root, name);
                if (tag(name)) result.entries.push({ id: layout + ':' + name, layout, path });
                else result.other.push(path);
            }
        } catch {
            result.incomplete = true;
            result.other.push(root);
        }
    }
    return result;
}

function keys(value: Record<string, unknown>, required: string[], optional: string[] = []): boolean {
    return required.every(key => Object.hasOwn(value, key)) &&
        Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function isHash(value: unknown): value is string {
    return typeof value === 'string' && HASH.test(value);
}

function timestamp(value: unknown, legacy: boolean): string | null {
    if (value === undefined && legacy) return null;
    if (typeof value !== 'string' || !CREATED_AT.test(value)) return invalidBackup();
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) return invalidBackup();
    return new Date(ms).toISOString();
}

function roleForName(name: string): FileRole | null {
    return FILE_ROLES.find(role => {
        const rule = FILE_RULES[role];
        return rule.root === 'config' && (rule.path === name || rule.tree && name.startsWith(rule.path + '/'));
    }) ?? null;
}

/** Use metadata only to identify a known logical target. Resolving a
 * differently spelled root is necessary for saved system aliases. No
 * original file is ever opened using the metadata path. */
function originalName(selected: ConfigurationRoot, path: string, layout: Layout): string {
    const { configDir, realRoot } = selected;
    // A historical absolute path is not permission to probe a remote volume.
    if (process.platform === 'win32') {
        const volume = parse(path).root.toLowerCase();
        if (volume !== parse(configDir).root.toLowerCase() && volume !== parse(realRoot).root.toLowerCase())
            return invalidBackup();
    }
    for (let root = dirname(path); ; root = dirname(root)) {
        const physical = relative(root, path).split(sep).join('/');
        const name = legacyName(physical);
        if (allowedArtifact(physical) && physical === layoutRelative(layout, name) &&
            (root === configDir || sameRoot(selected.identity, root))) {
            safeTarget(configDir, join(configDir, physical));
            return name;
        }
        if (root === dirname(root)) return invalidBackup();
    }
}

interface ConfigurationRoot { configDir: string; realRoot: string; identity: string }

function sameRoot(identity: string, candidate: string): boolean {
    // Real aliases can share a directory identity. A Windows directory can
    // also contain two different children whose names differ only in case.
    try {
        const stat = lstatSync(candidate, { bigint: true });
        const path = isLinkOrReparse(candidate, stat) ? realpathSync.native(candidate) : candidate;
        return directoryIdentity(path, true) === identity;
    }
    catch { return false; }
}

function readArtifactInfo(root: ConfigurationRoot, layout: Layout, entry: unknown, evidence: unknown, legacy: boolean): ArtifactInfo {
    if (!object(entry) || !keys(entry, ['path', 'state']) ||
        typeof entry.path !== 'string' || /[\p{Cc}\p{Cs}]/u.test(entry.path) ||
        !isAbsolute(entry.path) || resolve(entry.path) !== entry.path ||
        (entry.state !== 'before' && entry.state !== 'absent'))
        return invalidBackup();
    const name = originalName(root, entry.path, layout), role = roleForName(name);
    if (role === null) return invalidBackup();
    const result: ArtifactInfo = {
        name, role, originalPath: entry.path, state: entry.state,
        mode: null, sha256: null, afterSha256: null, afterKnown: false,
    };
    if (legacy) return result;
    if (!object(evidence) || !keys(evidence, ['sha256', 'mode'], ['after_sha256']) ||
        (entry.state === 'absent' ? evidence.sha256 !== null || evidence.mode !== null : !isHash(evidence.sha256)) ||
        (evidence.mode !== null && !(typeof evidence.mode === 'number' && Number.isInteger(evidence.mode) &&
            evidence.mode >= 0 && evidence.mode <= 0o777)))
        return invalidBackup();
    const afterKnown = Object.hasOwn(evidence, 'after_sha256'), afterSha256 = evidence.after_sha256;
    if (afterKnown && afterSha256 !== null && !isHash(afterSha256)) return invalidBackup();
    return { ...result, sha256: evidence.sha256 as string | null, mode: evidence.mode as number | null,
        afterSha256: typeof afterSha256 === 'string' ? afterSha256 : null, afterKnown };
}

function takeoverEvidence(value: unknown, id: string | null, files: ArtifactInfo[]): StatusLineTakeoverEvidence | null {
    if (id === null && value === undefined) return null;
    if (id === null || !object(value) || !keys(value, ['id', 'before', 'after']) || value.id !== id ||
        !isHash(value.before) || !isHash(value.after) ||
        !files.some(entry => entry.role === 'settings' && entry.state === 'before' && entry.afterSha256 !== null) ||
        !files.some(entry => entry.role === 'statusline-takeover' && entry.afterSha256 !== null))
        return invalidBackup();
    return { id: value.id, before: value.before, after: value.after };
}

/** Known paths alone do not authorize deletion. The whole backup tree has
 * exactly its declared files and intervening directories. */
function inspectTree(configDir: string, backupDir: string, files: string[]): Map<string, DirectoryStamp> {
    const children = new Map<string, Set<string>>();
    for (const file of files) {
        let path = file;
        while (path !== '.') {
            const parent = posix.dirname(path);
            let names = children.get(parent);
            if (!names) {
                if (children.size + files.length >= MAX_TREE_ENTRIES) return invalidBackup();
                names = new Set();
                children.set(parent, names);
            }
            names.add(posix.basename(path));
            path = parent;
        }
    }
    const stamps = new Map<string, DirectoryStamp>();
    for (const [parent, expected] of children) {
        const directory = join(backupDir, parent), stamp = directoryStamp(configDir, directory);
        if (stamp === null) return invalidBackup();
        const names = namesIn(directory, expected.size);
        if (names.length !== expected.size || names.some(name => !expected.has(name))) return invalidBackup();
        stamps.set(directory, stamp);
    }
    return stamps;
}

function fileStamp(identity: string, stat: BigIntStats): string {
    return [identity, stat.ctimeNs, stat.mtimeNs, stat.size, stat.mode, stat.nlink, stat.uid].join('/');
}

function memberCheck(directories: ReadonlyMap<string, DirectoryStamp>,
    files: ReadonlyMap<string, string>): TreeRemovalGuard {
    return (path, stat, removing) => {
        const directory = directories.get(path);
        if (directory) {
            const current = directoryState(path, stat);
            // Removing known children changes their parent's timestamps.
            if (current.identity !== directory.identity || !removing && current.version !== directory.version)
                return invalidBackup();
        } else {
            const observed = files.get(path);
            if (!observed || !stat.isFile() || isLinkOrReparse(path, stat)) return invalidBackup();
            const { dev, ino } = fileIdentity(path, stat);
            const identity = [dev, ino, stat.birthtimeNs].join('/');
            if (fileStamp(identity, stat) !== observed) return invalidBackup();
        }
    };
}

function mayHavePreviousStatusLine(raw: Buffer | null): boolean {
    if (raw === null) return false;
    try {
        const settings = decodeRecord(decodeUtf8(raw));
        return !object(settings) || (Object.hasOwn(settings, 'statusLine') && settings.statusLine !== null);
    } catch {
        // A previous host preference might still be recoverable by hand.
        return true;
    }
}

function readRecord<T>(directory: string, id: string, artifact: (info: ArtifactInfo, raw: Buffer | null) => T,
    maximumBytes = MAX_BACKUP_BYTES):
    BackupInfo & { artifacts: T[]; removalGuard: TreeRemovalGuard } {
    try {
        const selection = backupSelection(id);
        if (!selection || !Number.isSafeInteger(maximumBytes) || maximumBytes < 0) return invalidBackup();
        const budget = Math.min(MAX_BACKUP_BYTES, maximumBytes);
        const configDir = resolve(directory);
        const { layout, name, entry } = selection;
        const root = rootPath(configDir, layout), backupDir = join(root, name);
        const rootBefore = directoryStamp(configDir, root), backupBefore = directoryStamp(configDir, backupDir);
        if (rootBefore === null || backupBefore === null || (layout === 'current' && !layoutRecord(configDir))) return invalidBackup();

        const metadataPath = join(backupDir, 'metadata.json');
        safeTarget(configDir, metadataPath);
        const metadata = readImmutablePrivateFileSnapshot(metadataPath, Math.min(MAX_METADATA_BYTES, budget));
        const value = decodeRecord(decodeUtf8(metadata.bytes));
        if (!object(value)) return invalidBackup();
        const legacy = !Object.hasOwn(value, 'schema_version');
        const required = ['action', 'artifacts', ...(legacy ? [] : ['created_at', 'schema_version', 'evidence'])];
        const optional = ['settings_path', ...(legacy ? ['created_at'] : ['statusline_takeover'])];
        if (!keys(value, required, optional) || value.action !== entry.action ||
            !Array.isArray(value.artifacts) || !value.artifacts.length || value.artifacts.length > MAX_ENTRIES ||
            (!legacy && (value.schema_version !== 1 || !Array.isArray(value.evidence) || value.evidence.length !== value.artifacts.length)))
            return invalidBackup();

        const selected = { configDir, realRoot: realpathSync.native(configDir), identity: directoryIdentity(configDir, true) };
        const createdAt = timestamp(value.created_at, legacy);
        const evidence = legacy ? [] : value.evidence as unknown[];
        const files = value.artifacts.map((item, index) => readArtifactInfo(selected, layout, item, evidence[index], legacy));
        if (new Set(files.map(item => item.name)).size !== files.length ||
            (Object.hasOwn(value, 'settings_path') && !files.some(file => file.role === 'settings' && file.originalPath === value.settings_path)))
            return invalidBackup();
        const statusLineTakeover = takeoverEvidence(value.statusline_takeover, entry.takeoverId, files);
        const snapshots = files.map(file => file.name + '.' + file.state);
        const stamps = inspectTree(configDir, backupDir, ['metadata.json', ...snapshots]);
        if (stamps.get(backupDir)?.version !== backupBefore.version) return invalidBackup();

        const fileStamps = new Map([[metadataPath, fileStamp(metadata.identity, metadata.stat)]]);
        const inputs: unknown[] = [[fileStamps.get(metadataPath), sha256(metadata.bytes)]];
        const protectedReasons: string[] = [];
        if (entry.action === 'uninstall' && files.some(file => file.state === 'before'))
            protectedReasons.push('uninstall_evidence');
        if (statusLineTakeover) protectedReasons.push('takeover_evidence');
        let bytes = metadata.bytes.length;
        const artifacts = files.map((file, index) => {
            const path = join(backupDir, snapshots[index]!);
            safeTarget(configDir, path);
            const bound = transactionFile(file.name)?.maxBytes ?? FILE_RULES.backups.maxBytes;
            const snapshot = readImmutablePrivateFileSnapshot(path, file.state === 'absent' ? 0 : Math.min(bound, budget - bytes));
            bytes += snapshot.bytes.length;
            const raw = file.state === 'before' ? snapshot.bytes : null;
            const digest = raw === null ? null : sha256(raw);
            if (!legacy && digest !== file.sha256) return invalidBackup();
            if (legacy && entry.action === 'install' && file.role === 'settings' && mayHavePreviousStatusLine(raw))
                protectedReasons.push('takeover_evidence');
            const stamp = fileStamp(snapshot.identity, snapshot.stat);
            fileStamps.set(path, stamp);
            inputs.push([snapshots[index], stamp, digest]);
            return artifact({ ...file, sha256: digest }, raw);
        });
        const checkMember = memberCheck(stamps, fileStamps);
        for (const path of [...stamps.keys(), ...fileStamps.keys()]) {
            safeTarget(configDir, path);
            checkMember(path, lstatSync(path, { bigint: true }), false);
        }
        if (directoryStamp(configDir, root)?.version !== rootBefore.version ||
            directoryIdentity(configDir, true) !== selected.identity)
            return invalidBackup();
        const checkParent = (path: string, stat: BigIntStats): void => {
            const expected = path === root ? rootBefore : stamps.get(path);
            if (expected && expected.identity !== directoryState(path, stat).identity) return invalidBackup();
            if (path === configDir && directoryIdentity(path, true) !== selected.identity) return invalidBackup();
        };
        const removalGuard: TreeRemovalGuard = (path, stat, removing) => {
            recheckRemovalPath(configDir, path, stat, checkParent);
            checkMember(path, stat, removing);
        };
        return { id, layout, directory: backupDir, action: entry.action, createdAt, artifacts, bytes, protectedReasons,
            statusLineTakeover, removalGuard,
            revision: revision([selected.realRoot, selected.identity, id, [...stamps.values()].map(stamp => stamp.version), inputs]),
            verification: legacy ? 'legacy' : 'verified' };
    } catch {
        return invalidBackup();
    }
}

export function readBackup(configDir: string, id: string): BackupRecord {
    const { removalGuard: _guard, ...record } = readRecord(configDir, id, (info, raw) => ({ ...info, raw }));
    return record;
}

/** Verify the same files and revision without retaining contents. When
 * supplied, the inventory budget limits both metadata and snapshot bytes. */
export function inspectBackup(configDir: string, id: string, maximumBytes?: number): BackupInspection {
    return readRecord(configDir, id, info => info, maximumBytes);
}
