import * as fs from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { atomicWrite, createPrivateFile, durableUnlink, FileChangedError, readWithExistingLock, withLock, privateDirectory, syncDirectory } from '@fbincon/statusline-platform/files';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { CONFIGURATION_LIMIT, FILE_RULES, PRIVATE_DIRECTORY_MODE, PRODUCT_ROOT, transactionFile } from '@fbincon/statusline-core/config/file-rules';
import { safeTarget } from '../integration/paths.js';
export { decodeUtf8 };
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { ConfigError, fail, object } from '@fbincon/statusline-core/config/validation';
import { defaultDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import { assertLayoutWritable, rolePath, withLayout } from './layout.js';
export interface Artifact {
    name: string;
    path: string;
    raw: Buffer | null;
}
interface ArchivedArtifact extends Artifact {
    originalMode?: number | null;
    desired?: Buffer | null;
}
export interface StatusLineTakeoverEvidence {
    id: string;
    before: string;
    after: string;
}
export interface BackupOptions {
    statusline_takeover?: StatusLineTakeoverEvidence;
}
const takeoverIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
export function validTakeoverId(id: unknown): id is string {
    return typeof id === 'string' && takeoverIdPattern.test(id);
}
export interface Storage {
    read(path: string): Buffer | null;
    write(path: string, raw: Buffer, beforeReplace?: () => void, published?: () => void): void;
    remove(path: string, beforeRemove?: () => void, removed?: () => void): boolean | void;
    lock<T>(directory: string, action: () => T): T;
    backup(directory: string, action: string, artifacts: ArchivedArtifact[], options?: BackupOptions): string;
}
export function jsonBytes(value: unknown): Buffer { return Buffer.from(pythonJson(value, { ensureAscii: false, indent: 2 }) + '\n'); }
export const errorDetail = errorDescription;
export { privateDirectory } from '@fbincon/statusline-platform/files';
export const configurationLockPath = (directory: string): string => rolePath(directory, 'config-lock');

/** Avoid creating storage on a read. Retry if a fresh installation chose a
 * different lock while the optimistic read was running. */
export function readWithConfigurationLock<T>(directory: string, action: (locked: boolean) => T): T {
    for (let attempt = 0; attempt < 2; attempt++) {
        const path = configurationLockPath(directory);
        safeTarget(directory, path);
        const result = readWithExistingLock(path, action);
        if (configurationLockPath(directory) === path) return result;
    }
    throw new FileChangedError();
}

export function timestamp(now: Date): string {
    const pad = (n: number, size = 2) => String(n).padStart(size, '0');
    const zone = -now.getTimezoneOffset();
    return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}${now.getMilliseconds() ? '.' + pad(now.getMilliseconds(), 3) + '000' : ''}${zone < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(zone) / 60))}:${pad(Math.abs(zone) % 60)}`;
}
export function createStorage(now: () => Date = () => new Date()): Storage {
    return {
        read(path) {
            const parts = path.split(sep), root = parts.lastIndexOf(PRODUCT_ROOT), name = parts.at(-1)!;
            const current = root >= 0 ? transactionFile(parts.slice(root).join('/')) : undefined;
            const rule = current ?? transactionFile(name) ?? transactionFile(parts.slice(-2).join('/'));
            if (current) safeTarget(dirname(parts.slice(0, root + 1).join(sep)), path);
            return rule?.owner === 'product'
                ? readOwnedFile(path, rule.maxBytes)
                : readBoundedRegularFile(path, rule?.maxBytes ?? CONFIGURATION_LIMIT);
        },
        write(path, raw, beforeReplace, published) {
            atomicWrite(path, raw, published ? stage => { if (stage === 'replaced') published(); } : undefined, true, beforeReplace);
        },
        remove: durableUnlink,
        lock(directory, action) {
            const layout = assertLayoutWritable(directory);
            const path = configurationLockPath(directory);
            safeTarget(directory, path);
            privateDirectory(dirname(path));
            return withLock(path, () => {
                if (assertLayoutWritable(directory) !== layout || configurationLockPath(directory) !== path)
                    throw new ConfigError('errors.service.status_line_configuration_changed_while_the_editor', {}, 'configuration_conflict');
                return withLayout(directory, layout, action);
            });
        },
        backup(directory, action, artifacts, options) {
            const takeover = options?.statusline_takeover;
            if (takeover && (action !== 'install' || !validTakeoverId(takeover.id)))
                return fail('storage.backup_invalid');
            try {
                const root = rolePath(directory, 'backups');
                safeTarget(directory, root);
                privateDirectory(root);
                const created = timestamp(now());
                const stamp = takeover?.id ?? created.slice(0, 19).replaceAll('-', '').replaceAll(':', '').replace('T', '-');
                const base = join(root, `cli-${action}-${stamp}`);
                let path = base, suffix = 1;
                for (;;) {
                    try {
                        safeTarget(directory, path);
                        fs.mkdirSync(path, { mode: PRIVATE_DIRECTORY_MODE });
                        break;
                    }
                    catch (e) {
                        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || takeover)
                            throw e;
                        path = `${base}-${suffix++}`;
                    }
                }
                function snapshot(target: string, bytes: Buffer): void {
                    safeTarget(directory, target);
                    const fd = createPrivateFile(target);
                    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
                    for (let parent = dirname(target); parent.startsWith(directory) && parent !== dirname(directory); parent = dirname(parent)) syncDirectory(join(parent, 'snapshot'));
                }
                const recorded = artifacts.map(artifact => {
                    const state = artifact.raw === null ? 'absent' : 'before';
                    const target = join(path, `${artifact.name}.${state}`);
                    safeTarget(directory, target);
                    privateDirectory(dirname(target));
                    snapshot(target, artifact.raw ?? Buffer.alloc(0));
                    return { path: artifact.path, state };
                });
                const evidence = artifacts.map(({ raw, originalMode, desired }) => ({
                    sha256: raw === null ? null : sha256(raw),
                    mode: originalMode ?? null,
                    ...(desired === undefined ? {} : { after_sha256: desired === null ? null : sha256(desired) }),
                }));
                // Keep the original artifact entries for older uninstall readers.
                const metadata: Record<string, unknown> = {
                    action, created_at: created, artifacts: recorded, schema_version: 1, evidence,
                    ...(takeover ? { statusline_takeover: takeover } : {}),
                };
                const settings = artifacts.find(artifact => artifact.name === 'settings.json');
                if (settings)
                    metadata.settings_path = settings.path;
                snapshot(join(path, 'metadata.json'), jsonBytes(metadata));
                return path;
            }
            catch (exc) {
                return fail('errors.storage.cannot_back_up_statusline_configuration', { exc: errorDetail(exc) });
            }
        },
    };
}
export function readDisplaySnapshot(directory: string, io: Storage, tolerateInvalid = false): [
    DisplayDraft,
    Buffer | null
] {
    const path = rolePath(directory, 'display');
    let raw: Buffer | null;
    try {
        raw = io.read(path);
    }
    catch (exc) {
        return fail('errors.display.cannot_read', { path, exc: errorDetail(exc) });
    }
    if (raw === null)
        return [defaultDisplay(), null];
    try {
        let data: unknown;
        try {
            data = readJson(decodeUtf8(raw), { duplicate(key) { throw new SyntaxError(`duplicate JSON field: ${key}`); } });
        }
        catch (exc) {
            return fail('errors.display.invalid_json_in', { path, exc: errorDetail(exc) });
        }
        return [validateDisplay(data), raw];
    }
    catch (exc) {
        if (tolerateInvalid && exc instanceof ConfigError)
            return [defaultDisplay(), raw];
        throw exc;
    }
}
export function readSettings(directory: string, io: Storage): [
    Record<string, unknown>,
    Buffer | null
] {
    const settings_path = join(directory, FILE_RULES.settings.path);
    let raw: Buffer | null;
    try {
        raw = io.read(settings_path);
    }
    catch (exc) {
        return fail('errors.storage.cannot_read', { settings_path, exc: errorDetail(exc) });
    }
    if (raw === null)
        return [{}, null];
    let data: unknown;
    try {
        data = readJson(decodeUtf8(raw));
    }
    catch (exc) {
        return fail('errors.storage.invalid_json_in', { settings_path, exc: errorDetail(exc) });
    }
    if (!object(data))
        fail('errors.storage.must_contain_a_json_object', { settings_path });
    return [data, raw];
}
export function artifact(path: string, raw: Buffer | null, name = basename(path)): Artifact { return { name, path, raw }; }
