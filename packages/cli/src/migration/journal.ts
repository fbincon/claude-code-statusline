import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { FILE_RULES, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { object } from '@fbincon/statusline-core/config/validation';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { atomicWrite, durableUnlink, FileChangedError } from '@fbincon/statusline-platform/files';
import { guardArtifactPath, inspectOwnedDirectory, readImmutablePrivateFile } from '@fbincon/statusline-platform/file-access';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import {
    directoryIdentity, initialLayout, migrationBackup, migrationId, readBaseline, validLayoutRecord,
    type Baseline, type LayoutRecord, type RuntimeMove,
} from '@fbincon/statusline-platform/layout';
import {
    assertReviewedFile, migrationFile, migrationParents, saveImmutable, type MigrationFile, type StagingFile,
} from '@fbincon/statusline-platform/migration';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { layoutRecord, migrationPending } from '../config/layout.js';
import { changes, key, MAX_ENTRIES, separateRuntime, stamp, target, validItem, type Entry, type External } from './inventory.js';
import type { MigrationPlan } from './plan.js';
import { assertPluginMigrationPlan } from './plugins.js';

/** The small, replaceable cursor is separate from the sealed manifest and
 * byte snapshots. One cursor update per file never rewrites the inventory. */
const phases = ['prepared', 'publishing', 'switching', 'plugins', 'undo-plugins', 'restoring'] as const;
export type Phase = typeof phases[number];
interface Cursor {
    schema_version: 1;
    id: string;
    manifest: string;
    phase: Phase;
    progress: number;
    staged: StagingFile | null;
}
export interface Transaction {
    cursor: Cursor;
    plan: MigrationPlan;
    writes: Entry[];
    baseline: Baseline;
}

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
    return object(value) && Object.keys(value).length === keys.length && keys.every(name => Object.hasOwn(value, name));
}
function digest(value: unknown): value is string {
    return typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
}
function identity(value: unknown): value is string {
    return typeof value === 'string' && /^\d+\/\d+\/-?\d+$/u.test(value);
}
function validFile(value: unknown): value is MigrationFile | null {
    return value === null || exact(value, ['identity', 'mode', 'sha256']) && identity(value.identity) &&
        (process.platform === 'win32' ? value.mode === null : typeof value.mode === 'number' &&
            Number.isInteger(value.mode) && value.mode >= 0 && value.mode <= 0o777) && digest(value.sha256);
}
function layout(value: unknown): value is Layout { return value === 'legacy' || value === 'current'; }

function externalRoots(directory: string, value: unknown): value is External | null {
    if (value === null) return true;
    if (!exact(value, ['source', 'target', 'sourceIdentity', 'targetIdentity', 'parentIdentity']) ||
        typeof value.source !== 'string' || !isAbsolute(value.source) || value.source !== resolve(value.source) ||
        value.sourceIdentity !== null && !identity(value.sourceIdentity)) return false;
    if (value.target === null) return value.parentIdentity === null && value.targetIdentity === null;
    if (typeof value.target !== 'string' || value.sourceIdentity === null || !identity(value.parentIdentity) ||
        !identity(value.targetIdentity)) return false;
    separateRuntime(directory, value.source, value.target);
    return directoryIdentity(dirname(value.target), true) === value.parentIdentity;
}

function validEntry(value: unknown): value is Entry {
    return exact(value, ['role', 'child', 'external', 'source', 'before']) && typeof value.role === 'string' &&
        Object.hasOwn(FILE_RULES, value.role) && validItem(value as unknown as Entry) && validFile(value.source) && validFile(value.before);
}
function validatePlan(directory: string, value: unknown): asserts value is MigrationPlan {
    if (!exact(value, ['directory', 'directoryIdentity', 'from', 'to', 'prefix', 'bindingRevision', 'settingsRevision',
        'previous', 'external', 'plugins', 'entries', 'reconciled']) ||
        value.directory !== directory || directoryIdentity(directory) !== value.directoryIdentity ||
        !layout(value.from) || !layout(value.to) || !digest(value.bindingRevision) || !digest(value.settingsRevision) ||
        !(value.prefix === null || typeof value.prefix === 'string' && isAbsolute(value.prefix) && value.prefix === resolve(value.prefix)) ||
        !(value.previous === null ? value.from === 'legacy' : validLayoutRecord(value.previous) && value.previous.active === value.from) ||
        !externalRoots(directory, value.external) || !Array.isArray(value.entries) || value.entries.length > MAX_ENTRIES ||
        !Array.isArray(value.reconciled) || value.reconciled.length > value.entries.length)
        throw new Error('Invalid or displaced migration manifest');
    if (value.from === value.to) {
        if (value.plugins !== null || !value.external?.target && !value.reconciled.length) throw new Error('Invalid runtime migration');
    } else assertPluginMigrationPlan(value.plugins, value.from, value.to);
    const seen = new Set<string>();
    for (const entry of value.entries) {
        if (!validEntry(entry) || seen.has(key(entry)) ||
            entry.external && !value.external || changes(entry) && (entry.external ? !value.external?.target : value.from === value.to))
            throw new Error('Invalid migration manifest entry');
        seen.add(key(entry));
    }
    if (value.reconciled.some(name => typeof name !== 'string' || !seen.has(name) ||
        name.startsWith('external/') || value.from !== value.to))
        throw new Error('Invalid inactive copy in migration review');
}

function validateCursor(value: unknown): asserts value is Cursor {
    if (!exact(value, ['schema_version', 'id', 'manifest', 'phase', 'progress', 'staged']) ||
        value.schema_version !== 1 || !migrationId(value.id) || !digest(value.manifest) ||
        !phases.some(phase => value.phase === phase) || typeof value.progress !== 'number' ||
        !Number.isInteger(value.progress) || value.progress < 0 ||
        value.staged !== null && (!exact(value.staged, ['name', 'identity']) ||
            value.staged.identity !== null && !identity(value.staged.identity) ||
            typeof value.staged.name !== 'string' || /[\\/\0]/u.test(value.staged.name)))
        throw new Error('Unrecognized migration checkpoint');
}

/** Before and after images live in the same private backup. Deduplication is
 * solely by content; absence, mode and original identity belong to the manifest. */
function imagePath(backup: string, file: MigrationFile): string { return join(backup, 'files', file.sha256); }
export function image(transaction: Transaction, file: MigrationFile | null, maximum: number): Buffer | undefined {
    if (!file) return undefined;
    const { plan, cursor } = transaction;
    const path = imagePath(migrationBackup(plan.directory, cursor.id), file);
    guardArtifactPath(plan.directory, path);
    const raw = readImmutablePrivateFile(path, maximum);
    if (sha256(raw) !== file.sha256) throw new Error('Migration snapshot checksum mismatch');
    return raw;
}

function inactiveBytes(plan: MigrationPlan): Buffer {
    const map: Record<string, string> = {};
    const reconciled = new Set(plan.reconciled);
    if (reconciled.size) {
        for (const [name, value] of readBaseline(plan.directory, plan.previous?.baseline ?? null))
            if (!name.startsWith('external/') && !reconciled.has(name)) map[name] = value;
    }
    for (const entry of plan.entries) {
        if (!entry.source || (entry.external ? !plan.external?.target : plan.to === plan.from && !reconciled.has(key(entry)))) continue;
        map[key(entry)] = stamp(entry.source)!;
    }
    return Buffer.from(JSON.stringify(map) + '\n');
}

export function prepareMigration(plan: MigrationPlan): Transaction {
    const { directory } = plan;
    validatePlan(directory, plan);
    const id = 'migrate-' + randomUUID(), backup = migrationBackup(directory, id);
    const manifest = Buffer.from(JSON.stringify(plan) + '\n'), inactive = inactiveBytes(plan);
    if (manifest.length > FILE_RULES.migration.maxBytes || inactive.length > FILE_RULES.migration.maxBytes)
        throw new Error('Migration manifest exceeds its size limit');
    if (inspectOwnedDirectory(backup)) throw new Error('Migration backup already exists');
    const stored = new Set<string>();
    for (const entry of plan.entries) {
        if (entry.external && !plan.external?.target || !entry.external && plan.from === plan.to) continue;
        for (const side of ['source', 'destination'] as const) {
            const file = side === 'source' ? entry.source : entry.before;
            const save = !file || stored.has(file.sha256) ? undefined : (raw: Buffer) => {
                saveImmutable(directory, imagePath(backup, file), raw);
                stored.add(file.sha256);
            };
            assertReviewedFile(target(plan, entry, side), file, save);
        }
    }
    saveImmutable(directory, join(backup, 'inactive.json'), inactive);
    saveImmutable(directory, join(backup, 'manifest.json'), manifest);
    const cursor: Cursor = { schema_version: 1, id, manifest: sha256(manifest), phase: 'prepared', progress: 0, staged: null };
    const path = join(directory, FILE_RULES.migration.path);
    migrationParents(directory, path, true);
    atomicWrite(path, JSON.stringify(cursor) + '\n', undefined, true, () => {
        if (migrationPending(directory)) throw new FileChangedError('Migration already in progress');
    });
    return { cursor, plan, writes: plan.entries.filter(changes), baseline: { id, sha256: sha256(inactive) } };
}

function readCursor(directory: string): Cursor {
    const path = join(directory, FILE_RULES.migration.path);
    guardArtifactPath(directory, path);
    const cursor = decodeRecord(decodeUtf8(readPrivateState(path, 4096)));
    validateCursor(cursor);
    return cursor;
}

export function loadMigration(directory: string): Transaction {
    const cursor = readCursor(directory);
    const backup = migrationBackup(directory, cursor.id);
    const manifest = readImmutablePrivateFile(join(backup, 'manifest.json'), FILE_RULES.migration.maxBytes);
    if (sha256(manifest) !== cursor.manifest) throw new Error('Migration manifest checksum mismatch');
    const plan = decodeRecord(decodeUtf8(manifest));
    validatePlan(directory, plan);
    const writes = plan.entries.filter(changes);
    if (cursor.progress > writes.length || cursor.phase === 'prepared' && cursor.progress !== 0 ||
        ['switching', 'plugins', 'undo-plugins'].includes(cursor.phase) && cursor.progress !== writes.length)
        throw new Error('Migration progress is inconsistent');
    const inactive = readImmutablePrivateFile(join(backup, 'inactive.json'), FILE_RULES.migration.maxBytes);
    if (!inactive.equals(inactiveBytes(plan))) throw new Error('Migration baseline does not match the manifest');
    return { cursor, plan, writes, baseline: { id: cursor.id, sha256: sha256(inactive) } };
}

/** A lost process can leave one partially written sibling on the target
 * volume. Recheck its exact name, file identity and byte prefix. */
export function checkedStagingFile(tx: Transaction): string | null {
    const { staged, progress, phase } = tx.cursor;
    if (!staged) return null;
    const entry = tx.writes[phase === 'restoring' ? progress - 1 : progress];
    const desired = phase === 'restoring' ? entry?.before : entry?.source;
    if (!entry || !desired || (phase !== 'publishing' && phase !== 'restoring'))
        throw new Error('Invalid migration staging progress');
    const dest = target(tx.plan, entry, 'destination');
    const prefix = '.' + basename(dest.path) + '.statusline-';
    if (!staged.name.startsWith(prefix) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp$/u.test(staged.name.slice(prefix.length)))
        throw new Error('Invalid migration staging name');
    const path = join(dirname(dest.path), staged.name);
    // The random name is sealed before exclusive creation. Until the
    // descriptor's identity is sealed, no bytes or mode changes are legal.
    const unrecorded = staged.identity === null;
    const actual = migrationFile({ ...dest, path, maximum: unrecorded ? 0 : dest.maximum }, bytes => {
        if (!image(tx, desired, dest.maximum)!.subarray(0, bytes.length).equals(bytes))
            throw new FileChangedError('Unrecognized migration staging contents');
    });
    if (!actual) return null;
    if (unrecorded ? actual.mode !== null && actual.mode !== 0o600 :
        actual.identity !== staged.identity || actual.mode !== desired.mode && actual.mode !== 0o600)
        throw new FileChangedError('Unrecognized migration staging file');
    return path;
}

export function discardStagingFile(tx: Transaction): void {
    const path = checkedStagingFile(tx);
    if (path) durableUnlink(path);
}

export function checkpoint(tx: Transaction, phase: Phase, progress = tx.cursor.progress, staged: StagingFile | null = null): void {
    const directory = tx.plan.directory, path = join(directory, FILE_RULES.migration.path);
    const next = { ...tx.cursor, phase, progress, staged };
    atomicWrite(path, JSON.stringify(next) + '\n', undefined, true, () => verifyCursor(tx));
    tx.cursor = next;
}

export function verifyCursor(tx: Transaction): void {
    if (revision(readCursor(tx.plan.directory)) !== revision(tx.cursor))
        throw new FileChangedError('Migration checkpoint changed');
}

export function completeMigration(tx: Transaction): void {
    verifyCursor(tx);
    durableUnlink(join(tx.plan.directory, FILE_RULES.migration.path));
}

export function original(tx: Transaction): LayoutRecord {
    return tx.plan.previous ?? initialLayout('legacy');
}

export function destination(tx: Transaction): LayoutRecord {
    const { plan, baseline } = tx, previous = original(tx);
    let runtime: RuntimeMove | null = previous.runtime;
    const external = plan.external;
    if (external?.target) {
        if (!external.targetIdentity || !external.sourceIdentity) throw new Error('Missing external directory identity');
        const prior = runtime ? [...runtime.prior, {
            source: runtime.source, sourceIdentity: runtime.sourceIdentity, baseline: runtime.baseline,
        }] : [];
        runtime = { source: external.source, target: external.target, sourceIdentity: external.sourceIdentity,
            targetIdentity: external.targetIdentity, baseline, prior };
    }
    return { ...previous, active: plan.to, legacy_locks: previous.legacy_locks || plan.to === 'legacy',
        baseline: plan.from === plan.to && !plan.reconciled.length ? previous.baseline : baseline, runtime };
}

export function select(tx: Transaction, forward: boolean): void {
    const directory = tx.plan.directory, path = join(directory, FILE_RULES.layout.path);
    const next = forward ? destination(tx) : original(tx);
    if (!validLayoutRecord(next)) throw new Error('Invalid proposed installation layout');
    if (revision(layoutRecord(directory)) === revision(next)) return;
    const before = forward ? original(tx) : destination(tx);
    const value = JSON.stringify(next) + '\n';
    if (Buffer.byteLength(value) > FILE_RULES.layout.maxBytes) throw new Error('Layout marker exceeds its size limit');
    atomicWrite(path, value, undefined, true, () => {
        verifyCursor(tx);
        if (revision(layoutRecord(directory)) !== revision(before)) throw new FileChangedError('Layout changed');
    });
    if (revision(layoutRecord(directory)) !== revision(next)) throw new FileChangedError('Cannot verify layout');
}
