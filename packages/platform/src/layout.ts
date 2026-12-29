import { lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
    FILE_RULES, PRODUCT_ROOT, PRIVATE_DIRECTORY_MODE, roleRelative, type Layout,
} from '@fbincon/statusline-core/config/file-rules';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { object } from '@fbincon/statusline-core/config/validation';
import { atomicWrite, fileIdentity, isLinkOrReparse, privateDirectory, syncDirectory } from './files.js';
import { guardArtifactPath, inspectOwnedDirectory, readImmutablePrivateFile, readOwnedFile, readOwnedFileSnapshot } from './file-access.js';
import { revision, sha256 } from './hash.js';
import { decodeUtf8 } from './utf8.js';

export interface Baseline {
    id: string;
    sha256: string;
}
export interface RetiredRoot {
    source: string;
    sourceIdentity: string;
    baseline: Baseline;
}
export interface RuntimeMove extends RetiredRoot {
    target: string;
    targetIdentity: string;
    prior: RetiredRoot[];
}
export interface LayoutRecord {
    schema_version: 1;
    owner: 'claude-code-statusline';
    active: Layout;
    legacy_locks: boolean;
    baseline: Baseline | null;
    runtime: RuntimeMove | null;
}

export function initialLayout(active: Layout): LayoutRecord {
    return { schema_version: 1, owner: 'claude-code-statusline', active, legacy_locks: active === 'legacy',
        baseline: null, runtime: null };
}

export function migrationId(value: unknown): value is string {
    return typeof value === 'string' && /^migrate-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);
}

function validBaseline(value: unknown): value is Baseline {
    return object(value) && Object.keys(value).length === 2 && migrationId(value.id) &&
        typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/u.test(value.sha256);
}

function absolute(value: unknown): value is string {
    return typeof value === 'string' && !/[\0\r\n]/u.test(value) && isAbsolute(value) && value === resolve(value);
}

function validMove(value: unknown): value is RuntimeMove {
    return object(value) && Object.keys(value).length === 6 && absolute(value.source) && absolute(value.target) &&
        value.source !== value.target && typeof value.sourceIdentity === 'string' && typeof value.targetIdentity === 'string' &&
        validBaseline(value.baseline) && Array.isArray(value.prior) && value.prior.every(item =>
            object(item) && Object.keys(item).length === 3 && absolute(item.source) && item.source !== value.target &&
            typeof item.sourceIdentity === 'string' && validBaseline(item.baseline));
}

export function validLayoutRecord(value: unknown): value is LayoutRecord {
    return object(value) && Object.keys(value).length === 6 && value.schema_version === 1 &&
        value.owner === 'claude-code-statusline' && (value.active === 'legacy' || value.active === 'current') &&
        typeof value.legacy_locks === 'boolean' && (value.active !== 'legacy' || value.legacy_locks) &&
        (value.baseline === null || validBaseline(value.baseline)) && (value.runtime === null || validMove(value.runtime));
}

export function directoryIdentity(path: string, sharedParent = false): string {
    if (!sharedParent && !inspectOwnedDirectory(path)) throw new Error('Missing storage directory: ' + path);
    const stat = lstatSync(path, { bigint: true });
    // /tmp and /dev/shm are common shared parents. The selected leaf, in
    // contrast, must be an owned directory and is checked independently.
    if (!stat.isDirectory() || isLinkOrReparse(path, stat)) throw new Error('Invalid storage directory: ' + path);
    // Saved identities must agree across Node versions even when a Windows
    // path stat returns a zero or wider volume serial than a native handle.
    const identity = fileIdentity(path, stat, 'directory');
    return [identity.dev, identity.ino, stat.birthtimeNs].join('/');
}

// A marker is read across many independently callable services. Cache the
// parsed record only while the identity, owner, permissions and times match.
function version(path: string): string | undefined {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return stat && [stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size,
        stat.mode, stat.nlink, stat.uid].join('/');
}
let last: { path: string; root: string; version: string; record: LayoutRecord } | undefined;

export function readLayoutRecord(directory: string): LayoutRecord | null {
    const root = join(directory, PRODUCT_ROOT), path = join(directory, FILE_RULES.layout.path);
    const item = lstatSync(root, { throwIfNoEntry: false });
    if (!item || !item.isDirectory() || isLinkOrReparse(root, item)) return null;
    const parent = version(root);
    if (!parent) return null;
    const before = version(path);
    if (before && last?.path === path && last.root === parent && last.version === before) return last.record;
    if (!before) return null;
    guardArtifactPath(directory, path);
    inspectOwnedDirectory(root);
    const bytes = readOwnedFile(path, FILE_RULES.layout.maxBytes, 'private');
    if (!bytes) throw new Error('Missing installation layout marker');
    const record = decodeRecord(decodeUtf8(bytes));
    if (!validLayoutRecord(record)) throw new Error('Invalid installation layout marker');
    if (before === version(path) && parent === version(root)) last = { path, root: parent, version: before, record };
    return record;
}

export function contentStamp(hash: string, mode: number | null): string { return revision([hash, mode]); }

// Avoid hashing the same retired ledger on every frame. Each operation still
// verifies the entire path and the original file identity and change times.
const stamps = new Map<string, { version: string; stamp: string }>();
export function inactiveStamp(root: string, name: string, maximum: number, allowDirectory = false): string | undefined {
    const path = join(root, name);
    guardArtifactPath(root, path);
    const before = version(path);
    if (!before) return undefined;
    const cached = stamps.get(path);
    if (cached?.version === before) return cached.stamp;
    if (allowDirectory && lstatSync(path).isDirectory()) return undefined;
    const file = readOwnedFileSnapshot(path, maximum);
    if (!file) return undefined;
    const stamp = contentStamp(sha256(file.bytes), file.mode);
    if (before === version(path)) {
        if (stamps.size > 128) stamps.clear();
        stamps.set(path, { version: before, stamp });
    }
    return stamp;
}

/** Only a freshly and exclusively created directory can receive its first
 * marker. Existing empty directories are not evidence of ownership. */
export function claimLayoutRoot(directory: string, active: Layout, recheck?: () => void): LayoutRecord {
    const root = join(directory, PRODUCT_ROOT), path = join(directory, FILE_RULES.layout.path);
    guardArtifactPath(directory, path);
    if (!lstatSync(directory, { throwIfNoEntry: false })) privateDirectory(directory);
    mkdirSync(root, { mode: PRIVATE_DIRECTORY_MODE });
    const record = initialLayout(active);
    try {
        const identity = directoryIdentity(root);
        atomicWrite(path, JSON.stringify(record) + '\n', undefined, true, () => {
            recheck?.();
            guardArtifactPath(directory, path);
            if (identity !== directoryIdentity(root) || version(path)) throw new Error('Installation root changed');
        });
        syncDirectory(root);
        return record;
    } catch (error) {
        try { rmdirSync(root); } catch { /* Preserve any published marker or concurrent files. */ }
        throw error;
    }
}

export function migrationBackup(directory: string, id: string): string {
    if (!migrationId(id)) throw new Error('Invalid migration identifier');
    const path = join(directory, roleRelative('backups', 'current'), id);
    guardArtifactPath(directory, path);
    return path;
}

/** The baseline records the inactive side at cutover. No paths read from
 * this file are ever used to select a write target. */
let cached: { path: string; version: string; hash: string; records: ReadonlyMap<string, string> } | undefined;
export function readBaseline(directory: string, baseline: Baseline | null): ReadonlyMap<string, string> {
    if (!baseline) return new Map();
    const path = join(migrationBackup(directory, baseline.id), 'inactive.json');
    const before = version(path);
    if (before && cached?.path === path && cached.version === before && cached.hash === baseline.sha256)
        return cached.records;
    const bytes = readImmutablePrivateFile(path, FILE_RULES.migration.maxBytes);
    if (sha256(bytes) !== baseline.sha256) throw new Error('Migration baseline checksum mismatch');
    const data = decodeRecord(decodeUtf8(bytes));
    if (!object(data) || !Object.values(data).every(value => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value)))
        throw new Error('Invalid migration baseline');
    const records = new Map(Object.entries(data) as [string, string][]);
    if (before && before === version(path)) cached = { path, version: before, hash: baseline.sha256, records };
    return records;
}
