/** Explicit cleanup of owned, unreferenced recovery material. */
import * as fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import type { PackageCleanupReview } from '@fbincon/statusline-core/contracts/ui';
import { PackageError, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import { object } from '@fbincon/statusline-core/config/validation';
import { normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { processAlive } from '@fbincon/statusline-platform/processes';
import { isLinkOrReparse, lock, sharedLockIfPresent } from '@fbincon/statusline-platform/files';
import { globalPackageRoot, productIdentity, verifyArchive } from '@fbincon/statusline-platform/npm';
import { inspectRegularFile } from '@fbincon/statusline-platform/regular-file';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { assertClear, refreshIntents } from '../recovery/journal.js';
import { safeTarget } from '../integration/paths.js';
import { createStorage } from '../config/storage.js';
import { layoutOf, layoutRecord } from '../config/layout.js';
import type { ExecutionRecord } from './execution.js';
import { readInstallation, type PackageOperation } from './store.js';
import {
    absoluteHistoryPath, pathIn, retainedPackageRecords,
    selectedHistoryReservations, type RetainedPackageRecord,
} from './history-records.js';
import { guardHistoryRemoval, historyMaterial, verifyHistoryMaterial, type HistoryMaterial } from './history-material.js';
import type { InspectionContext } from './inspection.js';

const ID = /^(?:pkg|execution)-[0-9a-f-]{36}$/u;
const REVISION = /^[a-f0-9]{64}$/u;
const SCAN_ENTRIES = 262144;

export interface PackageStorageEntry {
    id: string;
    kind: RetainedPackageRecord['kind'] | 'package-unknown';
    path: string;
    prefix: string | null;
    version: string | null;
    bytes: number | null;
    createdAt: string | null;
    removable: boolean;
    reasons: string[];
    references: string[];
    revision: string;
    needsRecovery: boolean;
    resumeCommand: string[] | null;
}

export interface PackageStorageReview {
    rows: PackageStorageEntry[];
    uncertain: boolean;
    backupReferences: ReadonlyMap<string, readonly string[]>;
    blockedRecovery: { id: string; path: string; prefix: string; reasons: string[] }[];
}

type BaseEntry = Omit<PackageStorageEntry, 'revision' | 'removable' | 'needsRecovery' | 'resumeCommand'>;
interface ReviewedEntry {
    row: PackageStorageEntry;
    record: RetainedPackageRecord | null;
    material?: HistoryMaterial;
}
interface HistoryScan extends Omit<PackageStorageReview, 'rows'> {
    entries: ReviewedEntry[];
    revision: string;
}

function timestamp(value: string | null): string | null {
    return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

function buildMatches(left: PackageIdentity | null, right: PackageIdentity | null): boolean {
    return !!left && !!right && left.prefix === right.prefix && left.version === right.version &&
        (!left.inventory_sha256 || !right.inventory_sha256 || left.inventory_sha256 === right.inventory_sha256);
}

function installedPackage(prefix: string): PackageIdentity | null {
    const root = globalPackageRoot(prefix);
    safeTarget(prefix, root);
    if (!fs.lstatSync(root, { throwIfNoEntry: false })) return null;
    // Use the same installed identity as package management after checking
    // its bounded inputs. A normal npm install may be readable by others.
    for (const [file, maximum] of [
        ['package.json', FILE_RULES['npm-manifest'].maxBytes], ['candidate.json', 8 * 1024 * 1024],
        ['bin/claude-statusline.js', 1024 * 1024], ['node_modules/@fbincon/statusline-cli/dist/src/entry.js', 1024 * 1024],
        ['node_modules/@fbincon/statusline-core/dist/src/release.js', 1024 * 1024],
    ] as const) {
        const path = join(root, file);
        safeTarget(prefix, path);
        if (!inspectRegularFile(path, maximum)) throw new PackageError('identity');
    }
    return productIdentity(root, prefix);
}

function executionAlive(record: ExecutionRecord): boolean | null {
    if (!record.pid || !record.token) return null;
    return processAlive(record.pid, record.token);
}

function packageAlive(operation: PackageOperation): boolean | null {
    const states = (operation.executors ?? []).map(({ pid, token }) => token ? processAlive(pid, token) : null);
    return states.includes(true) ? true : states.includes(null) ? null : false;
}

function terminalOperation(operation: PackageOperation): boolean {
    if (operation.stage !== 'complete') return false;
    if (operation.after) return !operation.results || operation.results.package && operation.results.integration;
    // The update service can close a rejected review before replacement. Its
    // durable journal still carries the previously verified build identity.
    return !!operation.before && operation.results?.error === 'conflict' &&
        !operation.results.package && !operation.results.integration;
}

function terminalExecution({ value }: ExecutionRecord): boolean {
    if (value.state !== 'complete' || value.stage !== 'complete' || !timestamp(value.finished_at)) return false;
    return value.action === 'restore-config' ? value.results.configuration === true :
        value.results.package === true && value.results.integration === true;
}

function reconciledFailure(execution: ExecutionRecord, operations: ReadonlyMap<string, PackageOperation>,
    installed: PackageIdentity | null, recorded: PackageIdentity | null): boolean {
    const { value, review } = execution;
    if (!timestamp(value.finished_at) || !installed?.inventory_sha256 || !buildMatches(installed, recorded) ||
        installed.inventory_sha256 !== recorded?.inventory_sha256) return false;
    if (value.transaction_id) {
        const operation = operations.get(value.transaction_id);
        return !!operation && operation.prefix === value.prefix && terminalOperation(operation) && packageAlive(operation) === false;
    }
    // A standalone restore does not create a package transaction. Past the
    // queue, its configuration outcome cannot be proven from this record.
    if (value.action === 'restore-config' && value.stage !== 'queued') return false;
    return (value.stage === 'queued' || value.stage === 'reviewing') && installed?.version === review.current &&
        (!review.installation?.inventory_sha256 || review.installation.inventory_sha256 === installed.inventory_sha256) &&
        value.results.package !== true && value.results.integration !== true && value.results.configuration !== true &&
        [...operations.values()].every(operation => operation.prefix !== value.prefix || terminalOperation(operation));
}

function configuredPath(configDir: string): string {
    // Refuse a linked selected root but support system aliases in ancestors
    // (such as macOS /var). Package records use the canonical Claude directory.
    const root = fs.lstatSync(configDir, { throwIfNoEntry: false });
    if (root && (!root.isDirectory() || isLinkOrReparse(configDir, root))) throw new PackageError('journal');
    return resolvedPath(configDir);
}

function selectedPrefix(prefix: string | null): string | null {
    if (prefix === null) return null;
    if (!absoluteHistoryPath(prefix)) throw new PackageError('arguments');
    return resolvedPath(prefix);
}

function scan(context: InspectionContext, requested: string | null, lockedCleanupIds?: ReadonlySet<string>): HistoryScan {
    const directory = configuredPath(context.configDir), prefix = selectedPrefix(requested);
    const { records, unknown } = retainedPackageRecords(directory);
    const operations = new Map(records.flatMap(record => record.kind === 'package-transaction' ? [[record.id, record.value]] as const : []));
    const executions = new Map(records.flatMap(record => record.kind === 'package-execution' ? [[record.id, record.value]] as const : []));
    const running = new Map([...executions].map(([id, record]) => [id, executionAlive(record)]));
    const alive = new Map([...operations].map(([id, record]) => [id, packageAlive(record)]));
    const attached = [context.origin, fileURLToPath(import.meta.url)].map(resolvedPath);
    const reservations = prefix ? selectedHistoryReservations(directory, prefix) : [];
    const blockedRecovery: HistoryScan['blockedRecovery'] = [];
    const backupReferences = new Map<string, string[]>(), previous = new Map<string, string[]>();
    const current = new Set<string>();
    const referenced = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, target: string, id: string) =>
        map.set(target, [...new Set([...(map.get(target) ?? []), id])]);
    let uncertain = unknown.length > 0, pending = false, invalidPrefix = false, unverifiedInstall = false;
    let blockedResume = false;
    try { assertClear(directory, true); } catch { pending = blockedResume = true; }
    try { pending = refreshIntents(directory).length > 0 || pending; } catch { uncertain = true; }
    let installed: PackageIdentity | null = null, recorded: PackageIdentity | null = null;
    let identifiedCurrent = false;
    if (prefix) {
        try { invalidPrefix = !fs.lstatSync(prefix, { throwIfNoEntry: false })?.isDirectory(); }
        catch { invalidPrefix = true; }
        try {
            installed = installedPackage(prefix);
            const installation = readInstallation(directory, prefix);
            recorded = installation?.current ?? null;
            if (installed && recorded && !buildMatches(installed, recorded)) unverifiedInstall = true;
            // A repeated install of the same build can have multiple completed
            // transactions. Only an exact inventory match across all three
            // records disambiguates the one that owns the current install.
            const digest = installed?.inventory_sha256;
            identifiedCurrent = !!digest && !!installation && recorded?.inventory_sha256 === digest &&
                operations.get(installation.transaction)?.after?.inventory_sha256 === digest;
        } catch { unverifiedInstall = true; }
        if (!lockedCleanupIds && reservations.some(marker => marker.kind === 'package' && marker.id !== null)) {
            try { sharedLockIfPresent(join(prefix, FILE_RULES['prefix-lock'].path))?.(); }
            catch { blockedResume = true; }
        }
    }

    function addBackups(progress: unknown, id: string): void {
        if (progress === undefined) return;
        const roots = (['legacy', 'current'] as const).map(layout => join(directory, roleRelative('backups', layout)));
        if (!object(progress) || !Array.isArray(progress.backups) || progress.backups.length > 4096 ||
            progress.backups.some(path => !absoluteHistoryPath(path) || !roots.some(root =>
                normalizedPath(root) !== normalizedPath(path) && pathIn(root, path)))) {
            uncertain = true;
            return;
        }
        for (const path of progress.backups) add(backupReferences, normalizedPath(resolvedPath(path)), id);
    }
    for (const { kind, id, path, value } of records) {
        if (kind === 'package-installation') {
            const selected = operations.get(value.transaction);
            if (!selected || selected.prefix !== value.current.prefix || !buildMatches(selected.after, value.current))
                uncertain = true;
            add(referenced, value.transaction, path);
            current.add(value.transaction);
            for (const [otherId, operation] of operations)
                if (buildMatches(operation.after, value.previous)) add(previous, otherId, path);
        } else if (kind === 'package-transaction') {
            addBackups(value.results?.integration_progress, id);
        } else {
            addBackups(value.value.integration_progress, id);
            const active = running.get(id) !== false || !value.detached || value.value.state === 'running';
            if (active || !terminalExecution(value)) {
                // A failed receipt still needs the linked journal to prove
                // its outcome. Retire the failed receipt before the journal.
                for (const target of [value.request.backup_id, value.value.transaction_id])
                    if (target) add(referenced, target, id);
            }
            if (active || !terminalExecution(value) && !reconciledFailure(value, operations, installed, recorded)) {
                if (absoluteHistoryPath(value.origin)) attached.push(value.origin);
            }
        }
    }
    for (const marker of reservations) {
        const owner = marker.id && (marker.kind === 'package' ? operations.get(marker.id) : executions.get(marker.id)?.value);
        if (owner && owner.prefix === prefix) {
            add(referenced, marker.id!, marker.path);
            if (marker.kind === 'editor' && running.get(marker.id!) !== false) blockedResume = true;
        }
        else {
            uncertain = true;
            blockedRecovery.push({ id: marker.id ?? unknownId(marker.path), path: marker.path, prefix: prefix!, reasons: ['uncertain'] });
        }
    }
    const prefixBlocked = !prefix || invalidPrefix || blockedResume || uncertain;
    const budget = { remaining: SCAN_ENTRIES };
    const scanRevision = revision([directory, prefix, layoutOf(directory), layoutRecord(directory), attached,
        installed, recorded, unknown, pending, invalidPrefix, unverifiedInstall, uncertain, reservations,
        [...operations], [...executions], [...alive], [...running], [...referenced], [...previous], [...backupReferences]]);

    function makeEntry(row: BaseEntry, record: RetainedPackageRecord | null, material: HistoryMaterial,
        needsRecovery = false, resumeCommand: string[] | null = null): ReviewedEntry {
        const entry = { ...row, reasons: [...new Set(row.reasons)], references: [...new Set(row.references)].sort() };
        return { row: { ...entry, revision: revision([scanRevision, entry, material.stamp]),
            removable: entry.reasons.length === 0, needsRecovery, resumeCommand }, record,
            material: lockedCleanupIds?.has(row.id) ? material : undefined };
    }

    const entries = records.map(record => {
        const { id, kind, path, prefix: owner } = record;
        const material = historyMaterial(directory, path, budget);
        const reasons: string[] = [], references: string[] = [...(referenced.get(id) ?? []), ...(previous.get(id) ?? [])];
        if (owner !== prefix) reasons.push('other-prefix');
        if ((invalidPrefix || unverifiedInstall) && owner === prefix) reasons.push('unreadable');
        if (uncertain) reasons.push('uncertain');
        if (pending) reasons.push('pending');
        if (!material.safe) reasons.push('unreadable');
        if (attached.some(origin => pathIn(path, origin))) reasons.push('attached');
        const marker = reservations.find(item => item.id === id);
        if (marker) reasons.push('reservation');
        let version: string | null, createdAt: string | null, resumeCommand: string[] | null = null;
        let needsRecovery = !!marker;
        if (kind === 'package-installation') {
            reasons.push('recorded');
            version = record.value.current.version;
            createdAt = timestamp(operations.get(record.value.transaction)?.created ?? null);
            references.push(record.value.transaction);
        } else {
            const operation = kind === 'package-transaction' ? record.value : null;
            try { verifyHistoryMaterial(directory, path, material, operation, false); }
            catch { reasons.push('unrecognized'); }
            if (kind === 'package-transaction') {
                version = record.value.version;
                createdAt = timestamp(record.value.created);
                if (!terminalOperation(record.value)) {
                    reasons.push('pending');
                    needsRecovery = true;
                }
                if (alive.get(id) !== false) reasons.push('running');
                if (current.has(id) || !identifiedCurrent && buildMatches(record.value.after, installed)) reasons.push('current');
                else if (referenced.has(id)) reasons.push('referenced');
                if (previous.has(id)) reasons.push('previous');
                if (marker?.kind === 'package' && !prefixBlocked && alive.get(id) === false && material.safe &&
                    !reasons.includes('unrecognized')) {
                    try {
                        if (record.value.archive && record.value.target) {
                            safeTarget(directory, join(path, record.value.archive));
                            verifyArchive(join(path, record.value.archive), record.value.target);
                        }
                        resumeCommand = ['recover', '--package', '--prefix', owner, '--config-dir', directory, '--dry-run'];
                    } catch { reasons.push('unreadable'); }
                }
            } else {
                const execution = record.value;
                version = execution.review.target;
                createdAt = timestamp(execution.value.started_at);
                if (running.get(id) !== false) reasons.push('running');
                if (!execution.detached) reasons.push('attached');
                if (execution.value.state === 'running') {
                    reasons.push('pending');
                    needsRecovery = true;
                } else if (execution.value.state === 'complete') {
                    if (!terminalExecution(execution)) reasons.push('unreadable');
                } else if (!reconciledFailure(execution, operations, installed, recorded)) {
                    reasons.push('unresolved');
                }
                for (const id of [execution.value.transaction_id, execution.request.backup_id])
                    if (id) references.push(id);
            }
        }
        if (!createdAt && kind !== 'package-installation') reasons.push('unreadable');
        return makeEntry({ id: kind === 'package-installation' ? unknownId(path) : id, kind, path, prefix: owner, version,
            bytes: material.bytes, createdAt, reasons, references }, record, material, needsRecovery, resumeCommand);
    });
    for (const path of unknown) {
        const material = historyMaterial(directory, path, budget);
        entries.push(makeEntry({ id: unknownId(path), kind: 'package-unknown', path, prefix: null, version: null,
            bytes: material.bytes, createdAt: null, reasons: ['uncertain'], references: [] }, null, material));
    }
    return { entries, revision: revision([scanRevision, entries.map(entry => entry.row.revision)]),
        uncertain, backupReferences, blockedRecovery };
}

function unknownId(path: string): string {
    return 'package-material-' + sha256(path);
}

export function reviewPackageStorage(context: InspectionContext, prefix: string | null): PackageStorageReview {
    const { entries, uncertain, backupReferences, blockedRecovery } = scan(context, prefix);
    return { rows: entries.map(entry => entry.row), uncertain, backupReferences, blockedRecovery };
}

function legacyView(review: HistoryScan, prefix: string, offset: number, all: boolean): PackageCleanupReview {
    const owner = resolvedPath(prefix);
    const rows = review.entries.flatMap(({ row, record }) => {
        if (!record || record.kind === 'package-installation' || row.prefix !== owner) return [];
        // The older panel has fewer reason codes. It must never offer deletion
        // when a detailed review found an unverified or foreign member.
        const reasons = row.reasons.map(reason => {
            if (['reservation', 'unresolved', 'referenced'].includes(reason)) return 'pending';
            return ['current', 'previous', 'pending', 'running', 'attached'].includes(reason) ? reason : 'uncertain';
        });
        if (record.kind === 'package-execution' && record.value.value.state !== 'complete') reasons.push('pending');
        return [{ id: row.id, version: row.version, removable: !reasons.length, reasons: [...new Set(reasons)] }];
    });
    rows.sort((left, right) => left.id.startsWith('pkg-') === right.id.startsWith('pkg-')
        ? left.id.localeCompare(right.id) : left.id.startsWith('pkg-') ? -1 : 1);
    return { version: 1, revision: review.revision, prefix, offset, total: rows.length, uncertain: review.uncertain,
        rows: all ? rows : rows.slice(offset, offset + 16) };
}

export function reviewHistory(context: InspectionContext, prefix: string, offset = 0, all = false): PackageCleanupReview {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new PackageError('arguments');
    return legacyView(scan(context, prefix), prefix, offset, all);
}

function underHistoryLocks<T>(context: InspectionContext, prefix: string, action: (directory: string) => T): T {
    const directory = configuredPath(context.configDir), lockPrefix = selectedPrefix(prefix)!;
    const path = join(lockPrefix, FILE_RULES['prefix-lock'].path);
    safeTarget(lockPrefix, path);
    if (!fs.lstatSync(lockPrefix, { throwIfNoEntry: false })?.isDirectory()) throw new PackageError('conflict');
    const release = lock(path, true);
    try { return createStorage().lock(directory, () => {
        assertClear(directory);
        return action(directory);
    }); }
    finally { release(); }
}

function removeReviewedMaterial(directory: string, entries: ReviewedEntry[]): void {
    // The selected trees were sampled by the scan under both writer locks.
    // Keep those samples for content validation and still check the live
    // tree again immediately before each removal.
    for (const { row, record, material } of entries) {
        if (!record || record.kind === 'package-installation' || !row.removable || row.bytes === null || !material?.safe)
            throw new PackageError('journal');
        verifyHistoryMaterial(directory, row.path, material, record.kind === 'package-transaction' ? record.value : null, true);
    }
    let removalAttempted = false;
    try {
        for (const { row, material } of entries) {
            const current = historyMaterial(directory, row.path, { remaining: SCAN_ENTRIES });
            if (current.stamp !== material?.stamp || !current.safe) throw new PackageError('conflict');
            const guard = guardHistoryRemoval(directory, row.path, current);
            removeTree(row.path, (path, stat, removing) => {
                guard(path, stat, removing);
                if (removing) removalAttempted = true;
            });
            if (fs.lstatSync(row.path, { throwIfNoEntry: false })) throw new PackageError('journal');
        }
    } catch (error) {
        // A guard exception after an unlink or rmdir was attempted cannot
        // confirm that the original storage is intact.
        if (removalAttempted) throw new PackageError('io_error');
        throw error;
    }
}

export function cleanupPackageStorage(context: InspectionContext, prefix: string, id: string, expected: string): { path: string; bytes: number } {
    if (!ID.test(id) || !REVISION.test(expected)) throw new PackageError('arguments');
    return underHistoryLocks(context, prefix, directory => {
        const entry = scan(context, prefix, new Set([id])).entries.find(({ row }) => row.id === id && row.prefix === resolvedPath(prefix));
        if (!entry || entry.row.revision !== expected || !entry.row.removable || entry.row.bytes === null)
            throw new PackageError('conflict');
        removeReviewedMaterial(directory, [entry]);
        return { path: entry.row.path, bytes: entry.row.bytes };
    });
}

export function cleanupHistory(context: InspectionContext, prefix: string, expected: unknown, ids: unknown): PackageCleanupReview {
    if (typeof expected !== 'string' || !REVISION.test(expected) || !Array.isArray(ids) || !ids.length || ids.length > 16 ||
        ids.some(id => typeof id !== 'string' || !ID.test(id)) || new Set(ids).size !== ids.length)
        throw new PackageError('arguments');
    return underHistoryLocks(context, prefix, directory => {
        const review = scan(context, prefix, new Set(ids)), view = legacyView(review, prefix, 0, true);
        if (view.revision !== expected || view.uncertain) throw new PackageError('conflict');
        for (const id of ids) {
            const selected = view.rows.find(row => row.id === id);
            if (!selected?.removable) throw new PackageError(selected?.reasons.includes('uncertain') ? 'journal' : 'conflict');
        }
        removeReviewedMaterial(directory, ids.map(id => review.entries.find(entry => entry.row.id === id)!));
        try { return reviewHistory(context, prefix); }
        catch { throw new PackageError('io_error'); }
    });
}
