import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { FILE_RULES, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { isSchema } from '@fbincon/statusline-core/config/display';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { ownedCommand } from '@fbincon/statusline-platform/commands';
import { inspectOwnedFile, readImmutablePrivateFileSnapshot } from '@fbincon/statusline-platform/file-access';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { directoryIdentity } from '@fbincon/statusline-platform/layout';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { layoutOf, rolePath } from '../config/layout.js';
import { decodeUtf8, jsonBytes, validTakeoverId, type StatusLineTakeoverEvidence, type Storage } from '../config/storage.js';
import { backupEntries, inspectBackup, readBackup, takeoverBackupId } from '../recovery/backups.js';
import { safeTarget } from './paths.js';
import { bindingRecord, legacy, owns } from './ownership.js';
import { VERSION, type InstallContext } from './model.js';
import type { Change } from './transaction.js';

const ROLE = 'statusline-takeover';
const rule = FILE_RULES[ROLE];
const digest = /^[0-9a-f]{64}$/u;
const uninstallBackup = /^cli-uninstall-\d{8}-\d{6}(?:-\d+)?$/u;

interface ActiveTakeover {
    schema_version: 1;
    id: string;
    backup_layout: Layout;
    backup_settings: string;
    before: string;
    installed: string;
    expected: string;
    launch: string;
    backend_version: string;
    uninstall_history: string;
}

export interface StatusLineRestoreReview {
    backup: string;
    value: string;
    truncated: boolean;
    revision: string;
}

interface RestorePlan {
    value: unknown;
    review: StatusLineRestoreReview;
}

export interface StatusLineTakeoverPlan {
    change?: Change;
    evidence?: StatusLineTakeoverEvidence;
    captureRevision?: string;
    restore?: RestorePlan;
}

function refuse(reason: 'missing' | 'unverified' | 'conflict'): never {
    throw new ConfigError('install.takeover.' + reason, {}, 'configuration_conflict');
}

function settingsDocument(raw: Buffer) {
    const value = readJson(decodeUtf8(raw), {
        duplicate() { return refuse('unverified'); },
        constant() { return refuse('unverified'); },
    });
    if (!object(value)) return refuse('unverified');
    return value;
}

function activeRecord(raw: Buffer): ActiveTakeover {
    const value = settingsDocument(raw);
    if (Object.keys(value).sort().join(',') !==
        'backend_version,backup_layout,backup_settings,before,expected,id,installed,launch,schema_version,uninstall_history' ||
        !isSchema(value.schema_version, 1) || !validTakeoverId(value.id) ||
        (value.backup_layout !== 'legacy' && value.backup_layout !== 'current') ||
        typeof value.backend_version !== 'string' || !value.backend_version ||
        ![value.backup_settings, value.before, value.expected, value.installed, value.launch, value.uninstall_history]
            .every(value => typeof value === 'string' && digest.test(value)))
        return refuse('unverified');
    return value as unknown as ActiveTakeover;
}

/** The backup is immutable. The live record advances only with a verified
 * settings write and stays separate from the historical installation binding. */
function activeFile(directory: string) {
    const path = rolePath(directory, ROLE);
    safeTarget(directory, path);
    try {
        const { bytes, identity, mode } = readImmutablePrivateFileSnapshot(path, rule.maxBytes);
        return { path, identity: { identity, mode }, raw: bytes, record: activeRecord(bytes) };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return { path, identity: null, raw: null, record: null };
    }
}

function publication(file: ReturnType<typeof activeFile>, record: ActiveTakeover | null): Change | undefined {
    const desired = record ? jsonBytes(record) : null;
    if (file.raw === null ? desired === null : desired && file.raw.equals(desired)) return;
    return { name: rule.path, path: file.path, raw: file.raw, desired,
        reviewed: file.identity ?? { mode: null, identity: null } };
}

function fieldRevision(value: unknown): string {
    return revision(value ?? null);
}

/** Older installers also archive integration removal. A later removal ends
 * this takeover even if the same backend is installed again at the same path. */
function uninstallHistory(directory: string): string {
    const { entries, other, incomplete } = backupEntries(directory);
    if (incomplete || other.some(path => uninstallBackup.test(basename(path)))) return refuse('unverified');
    const removals = entries.filter(item => uninstallBackup.test(basename(item.path))).sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return revision(removals.flatMap(({ id, path }) => {
        try {
            const archivedMarker = join(path, rule.path + '.before');
            safeTarget(directory, archivedMarker);
            if (inspectOwnedFile(archivedMarker, rule.maxBytes)) {
                const backup = inspectBackup(directory, id);
                const marker = backup.artifacts.find(artifact => artifact.role === ROLE);
                // A current uninstall already retires its marker in the file
                // transaction. An archive from a rolled-back attempt cannot end it.
                if (backup.verification === 'verified' && marker?.state === 'before' &&
                    marker.afterKnown && marker.afterSha256 === null) return [];
            }
        } catch { /* Keep an unreadable removal in the continuity check. */ }
        return [[id, directoryIdentity(path)]];
    }));
}

function verifiedBinding(directory: string, io: Storage, record: ActiveTakeover, value: unknown): boolean {
    const binding = bindingRecord(directory, io);
    const launch = binding?.launch as LaunchSpec | undefined;
    return Boolean(launch && binding?.backend_version === record.backend_version &&
        revision(launch) === record.launch && object(value) && value.type === 'command' &&
        ownedCommand(value.command, 'render', launch) &&
        fieldRevision(value) === record.expected && uninstallHistory(directory) === record.uninstall_history);
}

export function planStatusLineTakeover(context: InstallContext, settings: Record<string, unknown>, raw: Buffer | null,
    updated: Record<string, unknown>, force: boolean, previous: LaunchSpec | null): StatusLineTakeoverPlan {
    const { configDir, io, launch } = context;
    const before = settings.statusLine, after = updated.statusLine;
    const command = object(before) ? before.command : null;
    const capture = force && before != null && !owns(command, 'render', launch, previous) &&
        !legacy(command, join(configDir, 'statusline.py'));
    let file: ReturnType<typeof activeFile>;
    try { file = activeFile(configDir); }
    catch {
        // Ordinary reinstalls leave unknown or inaccessible recovery evidence intact.
        return capture ? refuse('unverified') : {};
    }
    if (capture) {
        if (raw === null || fieldRevision(settingsDocument(raw).statusLine) !== fieldRevision(before)) return refuse('unverified');
        const evidence = { id: randomUUID(), before: fieldRevision(before), after: fieldRevision(after) };
        const record: ActiveTakeover = {
            schema_version: 1, id: evidence.id, backup_layout: layoutOf(configDir),
            backup_settings: sha256(raw), before: evidence.before, installed: evidence.after, expected: evidence.after,
            launch: revision(launch), backend_version: VERSION, uninstall_history: uninstallHistory(configDir),
        };
        return { change: publication(file, record), evidence, captureRevision: revision({ ...record, id: null }) };
    }
    if (!file.record) return {};
    try {
        if (verifiedBinding(configDir, io, file.record, before)) {
            const record = { ...file.record, expected: fieldRevision(after), launch: revision(launch), backend_version: VERSION };
            return { change: publication(file, record) };
        }
    } catch { return {}; }
    // A verified reinstall observing a disconnected lineage cannot adopt its
    // old backup. The original archive remains available for manual review.
    return { change: publication(file, null) };
}

/** Product writers may update their own shared statusLine preferences. They
 * cannot make a third-party change part of an older takeover. */
export function continueStatusLineTakeover(directory: string, io: Storage, before: unknown, after: unknown): Change | undefined {
    if (!object(before) || !object(after) || before.command !== after.command) return;
    try {
        const expected = fieldRevision(after);
        if (fieldRevision(before) === expected) return;
        const file = activeFile(directory), record = file.record;
        if (!record) return;
        if (!verifiedBinding(directory, io, record, before)) return publication(file, null);
        return publication(file, { ...record, expected });
    } catch { return; }
}

export function planStatusLineDisconnection(context: InstallContext, settings: Record<string, unknown>,
    raw: Buffer | null, restore: boolean): StatusLineTakeoverPlan {
    const { configDir, io } = context;
    let file: ReturnType<typeof activeFile>;
    try { file = activeFile(configDir); }
    catch { return restore ? refuse('unverified') : {}; }
    const record = file.record;
    if (!record) return restore ? refuse('missing') : {};
    const change = publication(file, null);
    if (!restore) return { change };
    let connected: boolean;
    try { connected = verifiedBinding(configDir, io, record, settings.statusLine); }
    catch { return refuse('unverified'); }
    if (!connected || raw === null) return refuse('conflict');
    if (fieldRevision(settingsDocument(raw).statusLine) !== record.expected) return refuse('conflict');

    try {
        const backup = readBackup(configDir, takeoverBackupId(record.backup_layout, record.id));
        const evidence = backup.statusLineTakeover;
        const original = backup.artifacts.find(artifact => artifact.role === 'settings');
        if (backup.action !== 'install' || backup.verification !== 'verified' ||
            evidence?.id !== record.id || evidence.before !== record.before || evidence.after !== record.installed ||
            original?.state !== 'before' || !original.raw || sha256(original.raw) !== record.backup_settings)
            return refuse('unverified');
        const value = settingsDocument(original.raw).statusLine;
        if (value == null || fieldRevision(value) !== record.before) return refuse('unverified');
        const serialized = pythonJson(value, { ensureAscii: true });
        return { change, restore: { value, review: {
            backup: backup.directory, value: serialized.slice(0, 2048), truncated: serialized.length > 2048,
            revision: revision([record, file.identity, backup.revision, record.expected]),
        } } };
    } catch { return refuse('unverified'); }
}
