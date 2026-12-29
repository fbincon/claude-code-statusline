import { FILE_RULES, layoutRelative } from '@fbincon/statusline-core/config/file-rules';
import * as fs from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { atomicWrite, privateDirectory, durableUnlink } from '@fbincon/statusline-platform/files';
import { PackageError, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import { safeTarget } from '../integration/paths.js';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { exactVersion } from '@fbincon/statusline-core/management/package';
import { compatibility } from '@fbincon/statusline-core/management/compatibility';
import type { PackageCompatibility } from '@fbincon/statusline-core/management/compatibility';
import type { PackageIntegrationProgress } from '@fbincon/statusline-core/contracts/ui';
import { globalPackageRoot } from '@fbincon/statusline-platform/npm';
import { normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import type { RegistryPackage } from '@fbincon/statusline-platform/npm';
import type { ConfigHashes } from './configuration.js';
import { processToken, processAlive } from '@fbincon/statusline-platform/processes';
import { layoutOf, layoutRecord } from '../config/layout.js';
export const MANAGEMENT_ROOT = FILE_RULES['package-state'].path;
const CURRENT_MANAGEMENT_ROOT = layoutRelative('current', MANAGEMENT_ROOT);
const OPERATION_ID = /^pkg-[0-9a-f-]{36}$/u;
const EXECUTION_ID = /^execution-[0-9a-f-]{36}$/u;
const INSTALLATION_FILE = /^[a-f0-9]{64}\.json$/u;
const RECORD_LIMIT = 1024 * 1024;
const HISTORY_LIMIT = 4096;
type PackageHistoryKind = 'installations' | 'transactions' | 'executions';

function allowedName(kind: PackageHistoryKind, name: string): boolean {
    return (kind === 'installations' ? INSTALLATION_FILE : kind === 'transactions' ? OPERATION_ID : EXECUTION_ID).test(name);
}

/** The active location goes first. Retained records may be in either layout. */
export function packageStoreRoots(directory: string): readonly [string, ...string[]] {
    const legacy = join(directory, MANAGEMENT_ROOT), current = join(directory, CURRENT_MANAGEMENT_ROOT);
    if (layoutOf(directory) === 'current') return [current, legacy];
    return layoutRecord(directory) ? [legacy, current] : [legacy];
}

function historyEntry(directory: string, kind: PackageHistoryKind, path: string): boolean {
    safeTarget(directory, path);
    const stat = fs.lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return false;
    if (!(kind === 'installations' ? stat.isFile() : stat.isDirectory()))
        throw new PackageError('journal');
    return true;
}

/** The two permitted spellings, for a lexical check without opening the filesystem. */
export function packageHistoryPaths(directory: string, kind: 'transactions' | 'executions', name: string): string[] {
    if (!allowedName(kind, name)) throw new PackageError('arguments');
    return [MANAGEMENT_ROOT, CURRENT_MANAGEMENT_ROOT].map(root => join(directory, root, kind, name));
}

export function packageHistoryPath(directory: string, kind: 'transactions' | 'executions', name: string): string {
    if (!allowedName(kind, name)) throw new PackageError('arguments');
    const paths = packageStoreRoots(directory).map(root => join(root, kind, name));
    const existing = paths.filter(path => historyEntry(directory, kind, path));
    if (existing.length > 1) throw new PackageError('journal');
    return existing[0] ?? paths[0]!;
}

export function packageHistoryEntries(directory: string, kind: PackageHistoryKind): { name: string; path: string }[] {
    const found: { name: string; path: string }[] = [], seen = new Set<string>();
    for (const root of packageStoreRoots(directory)) {
        const folder = join(root, kind);
        safeTarget(directory, folder);
        let entries: fs.Dir;
        try { entries = fs.opendirSync(folder); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
            throw error;
        }
        try {
            for (let entry = entries.readSync(); entry; entry = entries.readSync()) {
                const { name } = entry, path = join(folder, name);
                if (found.length >= HISTORY_LIMIT || !allowedName(kind, name) ||
                    kind !== 'installations' && seen.has(name) || !historyEntry(directory, kind, path))
                    throw new PackageError('journal');
                seen.add(name);
                found.push({ name, path });
            }
        }
        finally { entries.closeSync(); }
    }
    return found.sort((a, b) => a.name.localeCompare(b.name));
}

export interface PackageOperation {
    schema_version: 1;
    id: string;
    configDir: string;
    prefix: string;
    action: 'install' | 'update' | 'rollback';
    version: string;
    registry: string;
    before: PackageIdentity | null;
    after: PackageIdentity | null;
    stage: 'reviewed' | 'installing' | 'package_verified' | 'integrating' | 'complete' | 'uncertain';
    created: string;
    target?: RegistryPackage;
    archive?: string;
    snapshot?: ConfigHashes;
    beforeCompatibility?: PackageCompatibility;
    integrated?: boolean;
    channel?: 'latest' | 'beta' | null;
    previousChannel?: 'latest' | 'beta' | null;
    results?: {
        package: boolean;
        integration: boolean;
        error?: string;
        integration_progress?: PackageIntegrationProgress;
    };
    executors?: {
        pid: number;
        token: string;
    }[];
}
export const prefixKey = (prefix: string) => createHash('sha256').update(prefix).digest('hex');
export const pendingPath = (prefix: string) => join(prefix, FILE_RULES['package-reservation'].path);
export const editorReservationPath = (prefix: string) => join(prefix, FILE_RULES['editor-reservation'].path);
/** During package replacement the target CLI entry may be absent. The stable
 * installation binding still identifies its npm prefix and owned operation. */
export function integrationHandoffPrefix(directory: string, binding: LaunchSpec): string | null {
    const entry = binding.args.length === 1 ? binding.args[0] : undefined;
    if (!entry || !isAbsolute(entry)) return null;
    const canonical = resolvedPath(entry), expected = normalizedPath(canonical);
    for (let prefix = dirname(canonical); ; prefix = dirname(prefix)) {
        const target = join(globalPackageRoot(prefix), 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
        if (normalizedPath(target) === expected) {
            if (!fs.existsSync(pendingPath(prefix))) return null;
            const operation = readPendingOperation(directory, prefix, true);
            return operation.integrated === true && operation.before?.entry !== undefined &&
                normalizedPath(resolvedPath(operation.before.entry)) === expected ? operation.prefix : null;
        }
        if (prefix === dirname(prefix)) return null;
    }
}
export function operationPath(operation: PackageOperation): string {
    return join(packageHistoryPath(operation.configDir, 'transactions', operation.id), 'operation.json');
}
export function saveOperation(operation: PackageOperation): void {
    const path = operationPath(operation);
    safeTarget(operation.configDir, path);
    atomicWrite(path, JSON.stringify(operation, null, 2) + '\n');
}
export function startOperation(configDir: string, prefix: string, version: string, registry: string, before: PackageIdentity | null,
    action: PackageOperation['action'] = 'install', target?: RegistryPackage): PackageOperation {
    const marker = pendingPath(prefix);
    safeTarget(prefix, marker);
    if (fs.lstatSync(marker, { throwIfNoEntry: false }))
        throw new PackageError('pending');
    if (target && (target.version !== version || target.registry !== registry)) throw new PackageError('identity');
    const operation: PackageOperation = { schema_version: 1, id: 'pkg-' + randomUUID(), configDir, prefix, version,
        registry, before, after: null, action, stage: 'reviewed', created: new Date().toISOString(), ...(target ? { target } : {}) };
    saveOperation(operation);
    atomicWrite(marker, JSON.stringify({ owner: 'claude-code-statusline', schema_version: 1, id: operation.id, configDir, prefix }) + '\n');
    return operation;
}
export function recordInstallation(operation: PackageOperation): void {
    if (!operation.after)
        throw new PackageError('identity');
    const [active, retained] = packageStoreRoots(operation.configDir);
    const name = prefixKey(operation.prefix) + '.json';
    const path = join(active, 'installations', name);
    const prior = retained ? readInstallationFile(operation.configDir, operation.prefix, join(retained, 'installations', name)) : null;
    safeTarget(operation.configDir, path);
    const record: InstallationRecord = { schema_version: 1, current: operation.after, previous: operation.before,
        transaction: operation.id, channel: operation.channel ?? (operation.after.version.includes('-') ? null : 'latest'),
        previousChannel: operation.previousChannel ?? null, ...(prior ? { supersedes: prior.transaction } : {}) };
    atomicWrite(path, JSON.stringify(record, null, 2) + '\n');
}
export function finishOperation(operation: PackageOperation): void {
    operation.stage = 'complete';
    saveOperation(operation);
    durableUnlink(pendingPath(operation.prefix));
}
export function observeOperation(operation: PackageOperation): (pid: number | null) => void {
    return pid => {
        operation.executors = (operation.executors ?? []).filter(p => processAlive(p.pid, p.token) !== false);
        if (pid !== null) {
            const token = processToken(pid);
            if (!token)
                throw new PackageError('busy');
            operation.executors.push({ pid, token });
        }
        saveOperation(operation);
    };
}
export function createPrefix(prefix: string): void {
    if (!fs.existsSync(prefix))
        privateDirectory(prefix);
}
export interface InstallationRecord {
    schema_version: 1;
    current: PackageIdentity;
    previous: PackageIdentity | null;
    transaction: string;
    channel: 'latest' | 'beta' | null;
    previousChannel?: 'latest' | 'beta' | null;
    /** Ordered by successful publication across layouts, never by timestamps. */
    supersedes?: string;
}
function readInstallationFile(configDir: string, prefix: string, path: string): InstallationRecord | null {
    if (!historyEntry(configDir, 'installations', path)) return null;
    const value = JSON.parse(readPrivateState(path, RECORD_LIMIT).toString('utf8'));
    if (value.schema_version !== 1 || !exactVersion(value.current?.version) || value.current.prefix !== prefix ||
        value.previous && !exactVersion(value.previous.version) || ![null, 'latest', 'beta'].includes(value.channel) ||
        typeof value.transaction !== 'string' || !OPERATION_ID.test(value.transaction) ||
        value.supersedes !== undefined && (typeof value.supersedes !== 'string' || !OPERATION_ID.test(value.supersedes) || value.supersedes === value.transaction))
        throw new PackageError('journal');
    return value;
}
/** Inventory needs both retained records, including the predecessor that
 * does not win the active installation lookup. */
export function readRetainedInstallation(configDir: string, prefix: string, path: string): InstallationRecord {
    const name = prefixKey(prefix) + '.json';
    if (!packageStoreRoots(configDir).some(root => join(root, 'installations', name) === path))
        throw new PackageError('journal');
    const record = readInstallationFile(configDir, prefix, path);
    if (!record) throw new PackageError('journal');
    return record;
}
export function readInstallation(configDir: string, prefix: string): InstallationRecord | null {
    const name = prefixKey(prefix) + '.json';
    const [selected, retained] = packageStoreRoots(configDir).map(root =>
        readInstallationFile(configDir, prefix, join(root, 'installations', name)));
    if (!selected || !retained) return selected ?? retained ?? null;
    const selectedIsNewer = selected.supersedes === retained.transaction;
    const retainedIsNewer = retained.supersedes === selected.transaction;
    if (selectedIsNewer !== retainedIsNewer) return selectedIsNewer ? selected : retained;
    // After an explicit return to legacy paths, old package managers can
    // publish there without a supersession field. The installation check
    // still compares the selected record against the actual package inventory.
    if (!selectedIsNewer && !retainedIsNewer && layoutOf(configDir) === 'legacy' && selected.supersedes === undefined)
        return selected;
    throw new PackageError('conflict');
}
export function readOperation(configDir: string, prefix: string, id?: string): PackageOperation {
    return id ? readOperationFile(configDir, prefix, id) : readPendingOperation(configDir, prefix);
}

function readPendingOperation(configDir: string, prefix: string, allowCanonicalConfig = false): PackageOperation {
    const marker = pendingPath(prefix);
    safeTarget(prefix, marker);
    if (!fs.existsSync(marker))
        throw new PackageError('no_pending');
    const value = JSON.parse(readPrivateState(marker, FILE_RULES['package-reservation'].maxBytes).toString('utf8'));
    if (value.owner !== 'claude-code-statusline' || value.schema_version !== 1 || value.prefix !== prefix)
        throw new PackageError('journal');
    if (value.configDir === configDir)
        return readOperationFile(configDir, prefix, value.id);
    if (!allowCanonicalConfig || typeof value.configDir !== 'string')
        throw new PackageError('journal');
    // Package changes record the real directory. Ordinary recovery may have
    // selected it through an aliased ancestor, such as macOS /var.
    const canonical = fs.realpathSync.native(configDir);
    if (value.configDir !== canonical)
        throw new PackageError('journal');
    return readOperationFile(canonical, prefix, value.id, configDir);
}

function readOperationFile(configDir: string, prefix: string, id: unknown, requestedConfigDir = configDir): PackageOperation {
    if (typeof id !== 'string' || !OPERATION_ID.test(id))
        throw new PackageError('journal');
    const path = join(packageHistoryPath(configDir, 'transactions', id), 'operation.json');
    if (requestedConfigDir !== configDir)
        safeTarget(requestedConfigDir, join(requestedConfigDir, relative(configDir, path)));
    safeTarget(configDir, path);
    let value: PackageOperation;
    try {
        value = JSON.parse(readPrivateState(path, RECORD_LIMIT).toString('utf8'));
    }
    catch {
        throw new PackageError('journal');
    }
    if (value.schema_version !== 1 || value.id !== id || value.configDir !== configDir || value.prefix !== prefix || !exactVersion(value.version) || !['install', 'update', 'rollback'].includes(value.action) || !['reviewed', 'installing', 'package_verified', 'integrating', 'complete', 'uncertain'].includes(value.stage))
        throw new PackageError('journal');
    for (const identity of [value.before, value.after])
        if (identity && (!exactVersion(identity.version) || identity.prefix !== prefix || identity.root !== globalPackageRoot(prefix)))
            throw new PackageError('journal');
    if (value.target) {
        if (value.target.version !== value.version || value.target.registry !== value.registry || !/^sha512-[A-Za-z0-9+/]{86}==$/u.test(value.target.integrity) || typeof value.target.nodeEngine !== 'string' || typeof value.target.legacy !== 'boolean')
            throw new PackageError('journal');
        compatibility(value.target.compatibility, value.target.version);
    }
    if (value.archive !== undefined && value.archive !== 'target.tgz')
        throw new PackageError('journal');
    if (value.executors && (!Array.isArray(value.executors) || value.executors.length > 16 || value.executors.some(p => !Number.isSafeInteger(p.pid) || p.pid < 1 || typeof p.token !== 'string' || p.token.length > 256)))
        throw new PackageError('journal');
    if (value.target && value.target.legacy !== (value.version === '3.7.0'))
        throw new PackageError('journal');
    try {
        const url = new URL(value.registry);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
            throw new Error();
    }
    catch {
        throw new PackageError('journal');
    }
    if (value.beforeCompatibility)
        compatibility(value.beforeCompatibility, value.before!.version);
    return value;
}
