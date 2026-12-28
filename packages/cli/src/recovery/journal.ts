import { FILE_RULES, layoutRelative, legacyName, roleRelative, transactionFile } from '@fbincon/statusline-core/config/file-rules';
import * as fs from 'node:fs';
import { join, basename, dirname, relative, isAbsolute, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { atomicWrite, durableUnlink, privateDirectory, syncDirectory, FileChangedError } from '@fbincon/statusline-platform/files';
import { OwnedFileError, readImmutablePrivateFile, readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { processToken, processAlive } from '@fbincon/statusline-platform/processes';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { safeTarget } from '../integration/paths.js';
import { MANAGED_MODS } from '../integration/model.js';
import { assertLayoutWritable, layoutOf, layoutPath, layoutRecord, type Layout } from '../config/layout.js';
export const ROOT = FILE_RULES.transactions.path;
export const hash = (raw: Buffer | null): string | null => raw === null ? null : createHash('sha256').update(raw).digest('hex');
const layouts = ['legacy', 'current'] as const;
const physicalLayout = Symbol('physical recovery layout');

export class RecoveryRequired extends ConfigError {
    constructor(message = 'An unfinished transaction requires `claude-statusline recover` before another configuration write') { super('recovery.required', { detail: message }, 'configuration_conflict'); this.message = message; this.name = 'RecoveryRequired'; }
}
export interface Base {
    readonly [physicalLayout]: Layout;
    schema_version: 1;
    id: string;
    configDir: string;
    action: string;
    created: string;
    process: {
        pid: number;
        token: string;
    };
    kind: 'files' | 'official';
}
export interface FileEntry {
    path: string;
    snapshot: string | null;
    before: string | null;
    after: string | null;
    mode: number | null;
}
export interface FileJournal extends Base {
    kind: 'files';
    backup: string | null;
    phase: 'prepared' | 'applying' | 'rolling-back' | 'committed';
    progress: number;
    entries: FileEntry[];
}
export interface OfficialJournal extends Base {
    kind: 'official';
    spec: 'statusline-native' | 'statusline-runtime' | 'statusline-agent-rows';
    args: string[];
    values: Record<string, string> | null;
    before: unknown;
    phase: 'prepared' | 'uncertain';
}
export type Journal = FileJournal | OfficialJournal;
export type Checkpoint = (stage: string, journal: Journal) => void;
let observer: Checkpoint = () => { };
/** Dependency injection for crash tests; production never reads fault-injection environment variables. */
export function observeTransactions(next: Checkpoint): () => void { const previous = observer; observer = next; return () => { observer = previous; }; }
export function checkpoint(stage: string, journal: Journal): void { observer(stage, journal); }
export function base(directory: string, action: string, kind: Base['kind']): Base {
    const token = processToken(process.pid);
    if (!token)
        throw new Error('Cannot establish transaction process identity');
    return { [physicalLayout]: layoutOf(directory), schema_version: 1, id: 'txn-' + randomUUID(), configDir: directory, action, kind, created: new Date().toISOString(), process: { pid: process.pid, token } };
}

/** Location is derived from the observed journal path and stays out of the v1 payload. */
export function journalLayout(journal: Base): Layout { return journal[physicalLayout]; }
function journalRoot(directory: string, layout: Layout): string { return join(directory, roleRelative('transactions', layout)); }
export function journalPath(journal: Base): string { return join(journalRoot(journal.configDir, journalLayout(journal)), journal.id + '.json'); }

function assertOwnedJournalRoot(directory: string, layout: Layout): void {
    if (layout === 'current' && !layoutRecord(directory))
        throw new RecoveryRequired('Unowned recovery journal location: ' + journalRoot(directory, layout));
}

export function persist(journal: Journal): void {
    assertOwnedJournalRoot(journal.configDir, journalLayout(journal));
    const path = journalPath(journal);
    safeTarget(journal.configDir, path);
    privateDirectory(dirname(path));
    atomicWrite(path, JSON.stringify(journal, null, 2) + '\n');
    // atomicWrite syncs the transaction directory itself. Sync each newly
    // reachable ancestor up to the selected Claude configuration root as well.
    for (let parent = dirname(path), root = resolve(journal.configDir); parent !== root; parent = dirname(parent))
        syncDirectory(parent);
}
export function complete(journal: Journal): void {
    assertOwnedJournalRoot(journal.configDir, journalLayout(journal));
    const path = journalPath(journal);
    safeTarget(journal.configDir, path);
    durableUnlink(path);
    checkpoint('cleared', journal);
}

/** Pending operations from either layout remain barriers after a cutover. */
export function pending(directory: string): string[] {
    return layouts.flatMap(layout => {
        if (layout === 'current' && !layoutRecord(directory)) return [];
        const root = journalRoot(directory, layout);
        safeTarget(directory, root);
        try {
            const entries = fs.readdirSync(root);
            if (entries.length > 4096)
                throw new RecoveryRequired('Too many transaction artifacts; inspect recovery directory');
            return entries.filter(name => name.endsWith('.json')).sort().map(name => join(root, name));
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                return [];
            throw error;
        }
    });
}
const refreshing = new Set<string>();
export function refreshIntents(directory: string): string[] {
    const path = layoutPath(directory, FILE_RULES.binding.path);
    safeTarget(directory, path);
    const raw = readArtifact(path, () => readOwnedFile(path, FILE_RULES.binding.maxBytes));
    if (raw === null)
        return [];
    const binding = decodeRecord(decodeUtf8(raw));
    if (!record(binding))
        throw new RecoveryRequired('Invalid installation binding');
    if (!Object.hasOwn(binding, 'refresh_disabled'))
        return [];
    if (binding.owner !== 'claude-code-statusline' || binding.schema_version !== 1 ||
        !Array.isArray(binding.refresh_disabled) || binding.refresh_disabled.some((name: unknown) => !MANAGED_MODS.some(spec => spec.name === name)) ||
        new Set(binding.refresh_disabled).size !== binding.refresh_disabled.length)
        throw new RecoveryRequired('Invalid plugin refresh intent');
    return binding.refresh_disabled;
}
export function permitRefresh<T>(directory: string, action: () => T): T {
    const already = refreshing.has(directory);
    refreshing.add(directory);
    try {
        return action();
    }
    finally {
        if (!already)
            refreshing.delete(directory);
    }
}
export function assertClear(directory: string, allowRefresh = false): void {
    assertLayoutWritable(directory);
    if (pending(directory).length || !allowRefresh && !refreshing.has(directory) && refreshIntents(directory).length)
        throw new RecoveryRequired();
}

export function assertInactive(journal: Base, label: string): void {
    const { pid, token } = journal.process;
    // Commit and its synchronous rollback can check a journal created by this
    // process while holding the same lock. No second local writer can enter it.
    if (pid === process.pid) return;
    const alive = processAlive(pid, token);
    if (alive === null)
        throw new RecoveryRequired(label + ' owner exit could not be confirmed');
    if (alive)
        throw new RecoveryRequired(label + ' owner is still running');
}
function readArtifact<T>(path: string, read: () => T): T {
    try { return read(); }
    catch (error) {
        if (error instanceof OwnedFileError)
            throw new RecoveryRequired('Unsafe, non-private or oversized recovery artifact: ' + path);
        if (error instanceof FileChangedError)
            throw new RecoveryRequired('Recovery artifact changed while reading: ' + path);
        throw error;
    }
}
export function readRegular(path: string, maximum = FILE_RULES.backups.maxBytes): Buffer {
    return readArtifact(path, () => readImmutablePrivateFile(path, maximum));
}
function record(value: unknown): value is Record<string, any> { return !!value && typeof value === 'object' && !Array.isArray(value); }

function validBackup(layout: Layout, path: unknown): boolean {
    if (path === null) return true;
    const root = roleRelative('backups', layout) + '/';
    return typeof path === 'string' && path.startsWith(root) && /^cli-[A-Za-z0-9_.-]+$/u.test(path.slice(root.length));
}

function validateFileEntries(directory: string, layout: Layout, value: Record<string, any>): void {
    if (!['prepared', 'applying', 'rolling-back', 'committed'].includes(value.phase) ||
        !Array.isArray(value.entries) || !value.entries.length || value.entries.length > 4096 ||
        !Number.isInteger(value.progress) || value.progress < 0 || value.progress > value.entries.length ||
        !validBackup(layout, value.backup))
        throw new RecoveryRequired('Invalid file recovery checkpoint');

    const seen = new Set<string>();
    for (const entry of value.entries) {
        if (!record(entry) || typeof entry.path !== 'string' || seen.has(entry.path) ||
            !allowedArtifact(entry.path) || layoutRelative(layout, legacyName(entry.path)) !== entry.path)
            throw new RecoveryRequired('Invalid file recovery entry');
        const { before, after, mode, snapshot } = entry;
        const validHashes = [before, after].every(item => item === null || typeof item === 'string' && /^[a-f0-9]{64}$/u.test(item));
        const validMode = mode === null || Number.isInteger(mode) && mode >= 0 && mode <= 0o777;
        const validSnapshot = snapshot === null ? before === null :
            typeof snapshot === 'string' && value.backup !== null && snapshot.startsWith(value.backup + '/') && snapshot.endsWith('.before');
        if (!validHashes || !validMode || !validSnapshot)
            throw new RecoveryRequired('Invalid file recovery entry');
        if (Object.keys(entry).sort().join(',') !== 'after,before,mode,path,snapshot' ||
            snapshot !== null && (snapshot.includes('\\') || snapshot.split('/').some((part: string) => !part || part === '.' || part === '..')))
            throw new RecoveryRequired('Unsafe backup snapshot path');
        safeTarget(directory, join(directory, entry.path));
        if (snapshot !== null)
            safeTarget(directory, join(directory, snapshot));
        seen.add(entry.path);
    }
}

export function readJournal(directory: string, path: string): Journal {
    safeTarget(directory, path);
    const layout = layouts.find(candidate => journalRoot(directory, candidate) === dirname(path));
    if (layout === undefined)
        throw new RecoveryRequired('Unexpected recovery journal location: ' + path);
    assertOwnedJournalRoot(directory, layout);
    // Duplicate keys are forbidden even when their values happen to agree.
    const value = decodeRecord(decodeUtf8(readRegular(path, FILE_RULES.transactions.maxBytes)));
    if (!record(value) || value.schema_version !== 1 ||
        typeof value.id !== 'string' || !/^txn-[0-9a-f-]{36}$/u.test(value.id) || basename(path) !== value.id + '.json' ||
        typeof value.configDir !== 'string' || !isAbsolute(value.configDir) || resolvedPath(value.configDir) !== resolvedPath(directory) ||
        typeof value.action !== 'string' || typeof value.created !== 'string' || !['files', 'official'].includes(value.kind) ||
        !record(value.process) || !Number.isSafeInteger(value.process.pid) || value.process.pid <= 0 ||
        typeof value.process.token !== 'string' || !value.process.token)
        throw new RecoveryRequired('Untrusted recovery journal: ' + path);
    const fields = value.kind === 'files' ? ['backup', 'phase', 'progress', 'entries'] : ['spec', 'args', 'values', 'before', 'phase'];
    const expected = ['schema_version', 'id', 'configDir', 'action', 'created', 'process', 'kind', ...fields].sort().join(',');
    if (Object.keys(value).sort().join(',') !== expected || Object.keys(value.process).sort().join(',') !== 'pid,token')
        throw new RecoveryRequired('Unknown recovery fields');
    if (value.kind === 'files') validateFileEntries(directory, layout, value);
    else if (!MANAGED_MODS.some(spec => spec.name === value.spec) || !['prepared', 'uncertain'].includes(value.phase) ||
        !Array.isArray(value.args) || value.args.some((x: unknown) => typeof x !== 'string' || /[\0\r\n]/u.test(x)) ||
        !(value.values === null || record(value.values) && Object.values(value.values).every(x => typeof x === 'string')))
        throw new RecoveryRequired('Invalid official operation checkpoint');
    return { ...value, configDir: directory, [physicalLayout]: layout } as Journal;
}
export function allowedArtifact(path: string): boolean {
    if (path.includes('\\') || isAbsolute(path) || path.split('/').some(x => !x || x === '.' || x === '..'))
        return false;
    if (transactionFile(path)) return true;
    const logical = legacyName(path);
    if ([FILE_RULES['config-skill'], FILE_RULES['editor-skill']].some(rule =>
        logical === rule.path + '/SKILL.md' || logical === rule.path + '/.claude-statusline-owner.json')) return true;
    const spec = MANAGED_MODS.find(mod => logical.startsWith(mod.name + '/'));
    if (!spec) return false;
    const file = logical.slice(spec.name.length + 1), plugin = 'plugins/' + spec.name + '/';
    return file === '.claude-statusline-owner.json' || file === '.claude-plugin/marketplace.json' ||
        file.startsWith(plugin) && /^(?:resource-manifest\.json|\.claude-plugin\/plugin\.json|hooks\/hooks\.json|(?:hooks|lib|ui)\/.+\.ts)$/u.test(file.slice(plugin.length));
}
export function relativePath(directory: string, path: string): string { safeTarget(directory, path); return relative(directory, path).replaceAll('\\', '/'); }
