/** Resolve only records in the two known package storage locations. */
import * as fs from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { exactVersion, PackageError, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import { object } from '@fbincon/statusline-core/config/validation';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { normalizedPath } from '@fbincon/statusline-platform/commands';
import { globalPackageRoot } from '@fbincon/statusline-platform/npm';
import { safeTarget } from '../integration/paths.js';
import { readExecution, type ExecutionRecord } from './execution.js';
import { historyChildren } from './history-material.js';
import {
    editorReservationPath, packageStoreRoots, pendingPath, readOperation, readRetainedInstallation,
    type InstallationRecord, type PackageOperation,
} from './store.js';

export const HISTORY_PACKAGE_ID = /^pkg-[0-9a-f-]{36}$/u;
export const HISTORY_EXECUTION_ID = /^execution-[0-9a-f-]{36}$/u;
const INSTALLATION_FILE = /^[a-f0-9]{64}\.json$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const LIMIT = 4096;

export type RetainedPackageRecord =
    | { kind: 'package-transaction'; id: string; path: string; prefix: string; value: PackageOperation }
    | { kind: 'package-execution'; id: string; path: string; prefix: string; value: ExecutionRecord }
    | { kind: 'package-installation'; id: string; path: string; prefix: string; value: InstallationRecord };

export function absoluteHistoryPath(value: unknown): value is string {
    return typeof value === 'string' && value.length <= 8192 && isAbsolute(value) &&
        value === resolve(value) && !/[\p{Cc}\p{Cs}]/u.test(value);
}

export function pathIn(root: string, file: string): boolean {
    const path = relative(normalizedPath(root), normalizedPath(file));
    return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}

function readRecord(directory: string, path: string, limit = 1024 * 1024): Record<string, unknown> {
    safeTarget(directory, path);
    const value = decodeRecord(decodeUtf8(readPrivateState(path, limit)));
    if (!object(value)) throw new PackageError('journal');
    return value;
}

function matchesPrefix(identity: PackageIdentity, prefix: string): boolean {
    return exactVersion(identity.version) && identity.prefix === prefix &&
        identity.root === globalPackageRoot(prefix) && absoluteHistoryPath(identity.entry) &&
        pathIn(identity.root, identity.entry) &&
        (identity.inventory_sha256 === undefined || DIGEST.test(identity.inventory_sha256));
}

const groups = ['installations', 'transactions', 'executions'] as const;
type Group = typeof groups[number];

function loadRecord(directory: string, group: Group, id: string, path: string): RetainedPackageRecord {
    if (group === 'executions') {
        if (!HISTORY_EXECUTION_ID.test(id)) throw new PackageError('journal');
        const value = readExecution(directory, id);
        const { prefix, transaction_id: operation } = value.value, { request } = value;
        if (!absoluteHistoryPath(prefix) || request.action !== value.value.action ||
            !(operation === null || HISTORY_PACKAGE_ID.test(operation)) ||
            !(request.backup_id === null || typeof request.backup_id === 'string' && HISTORY_PACKAGE_ID.test(request.backup_id)) ||
            !(value.review?.target === null || exactVersion(value.review?.target))) throw new PackageError('journal');
        return { kind: 'package-execution', id, path, prefix, value };
    }
    if (group === 'transactions') {
        if (!HISTORY_PACKAGE_ID.test(id)) throw new PackageError('journal');
        const record = readRecord(directory, join(path, 'operation.json'));
        if (!absoluteHistoryPath(record.prefix)) throw new PackageError('journal');
        const value = readOperation(directory, record.prefix, id);
        if ([value.before, value.after].some(identity => identity !== null && !matchesPrefix(identity, value.prefix)) ||
            value.results !== undefined && (!object(value.results) ||
                typeof value.results.package !== 'boolean' || typeof value.results.integration !== 'boolean'))
            throw new PackageError('journal');
        return { kind: 'package-transaction', id, path, prefix: value.prefix, value };
    }
    if (!INSTALLATION_FILE.test(id)) throw new PackageError('journal');
    const record = readRecord(directory, path);
    const prefix = object(record.current) ? record.current.prefix : null;
    if (!absoluteHistoryPath(prefix)) throw new PackageError('journal');
    const value = readRetainedInstallation(directory, prefix, path);
    if (!matchesPrefix(value.current, prefix) || value.previous && !matchesPrefix(value.previous, prefix))
        throw new PackageError('journal');
    return { kind: 'package-installation', id, path, prefix, value };
}

function directories(directory: string, path: string): string[] {
    safeTarget(directory, path);
    return fs.lstatSync(path, { throwIfNoEntry: false }) ? historyChildren(path, LIMIT) : [];
}

/** Bad siblings stay visible. An unreadable record may hide a reference and
 * must block cleanup even if the selected record was readable. */
export function retainedPackageRecords(directory: string): { records: RetainedPackageRecord[]; unknown: string[] } {
    const records: RetainedPackageRecord[] = [], unknown: string[] = [];
    const trusted = new Set(packageStoreRoots(directory));
    const roots = (['legacy', 'current'] as const).map(layout => join(directory, roleRelative('package-state', layout)));
    for (const root of roots) {
        try {
            safeTarget(directory, root);
            if (!trusted.has(root)) {
                if (fs.lstatSync(root, { throwIfNoEntry: false })) unknown.push(root);
                continue;
            }
            for (const name of directories(directory, root)) {
                const group = groups.find(value => value === name), folder = join(root, name);
                if (!group) { unknown.push(folder); continue; }
                try {
                    for (const id of directories(directory, folder)) {
                        const path = join(folder, id);
                        try { records.push(loadRecord(directory, group, id, path)); }
                        catch { unknown.push(path); }
                    }
                } catch { unknown.push(folder); }
            }
        } catch { unknown.push(root); }
    }
    return { records, unknown };
}

export interface HistoryReservation {
    kind: 'package' | 'editor';
    path: string;
    id: string | null;
}

/** A reservation in another Claude directory sharing this prefix still
 * protects the selected package. It cannot authorize local recovery. */
export function selectedHistoryReservations(directory: string, prefix: string): HistoryReservation[] {
    const result: HistoryReservation[] = [];
    for (const kind of ['package', 'editor'] as const) {
        const path = kind === 'package' ? pendingPath(prefix) : editorReservationPath(prefix);
        try {
            safeTarget(prefix, path);
            if (!fs.lstatSync(path, { throwIfNoEntry: false })) continue;
            const role = kind === 'package' ? 'package-reservation' : 'editor-reservation';
            const raw = readRecord(prefix, path, FILE_RULES[role].maxBytes);
            if (raw.owner !== 'claude-code-statusline' || raw.schema_version !== 1 || raw.configDir !== directory ||
                typeof raw.id !== 'string' ||
                !(kind === 'package' ? raw.prefix === prefix && HISTORY_PACKAGE_ID.test(raw.id) : HISTORY_EXECUTION_ID.test(raw.id)))
                throw new PackageError('journal');
            result.push({ kind, path, id: raw.id });
        } catch { result.push({ kind, path, id: null }); }
    }
    return result;
}
