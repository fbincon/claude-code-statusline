import { opendirSync } from 'node:fs';
import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { basename, join } from 'node:path';
import { ownedCommand, splitCommand, normalizedPath } from '@fbincon/statusline-platform/commands';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { readJson } from '@fbincon/statusline-core/json-read';
import { isSchema } from '@fbincon/statusline-core/config/display';
import { object } from '@fbincon/statusline-core/config/validation';
import { decodeUtf8, type Storage } from '../config/storage.js';
import { rolePath } from '../config/layout.js';
import { readRegular } from '../recovery/journal.js';
import { safeTarget } from './transaction.js';
import { MANAGED_MODS, OWNER } from './model.js';
export const BINDING_FILE = FILE_RULES.binding.path;
export function skillOwned(raw: Buffer | null): boolean {
    try {
        const value = readJson(decodeUtf8(raw!));
        return object(value) && Object.keys(value).length === 2 && value.owner === OWNER && isSchema(value.schema_version, 1);
    }
    catch {
        return false;
    }
}
function parseBinding(raw: Buffer): Record<string, unknown> {
    const value = readJson(decodeUtf8(raw), { duplicate(key) { throw new Error('Duplicate binding field: ' + key); } });
    if (!object(value) || Object.keys(value).filter(key => key !== 'refresh_disabled').sort().join(',') !== 'backend_version,launch,owner,schema_version' || value.owner !== OWNER || !isSchema(value.schema_version, 1) || typeof value.backend_version !== 'string' || !object(value.launch) || Object.keys(value.launch).sort().join(',') !== 'args,executable' || typeof value.launch.executable !== 'string' || !Array.isArray(value.launch.args) || !value.launch.args.every(x => typeof x === 'string' && !x.includes('\0')) || Object.hasOwn(value, 'refresh_disabled') && (!Array.isArray(value.refresh_disabled) || value.refresh_disabled.some(name => !MANAGED_MODS.some(spec => spec.name === name))))
        throw new Error('Untrusted installation binding');
    return value;
}
export function bindingRecord(directory: string, io: Storage): Record<string, unknown> | null {
    const path = rolePath(directory, 'binding');
    safeTarget(directory, path);
    const raw = io.read(path);
    return raw === null ? null : parseBinding(raw);
}
export function previousBinding(directory: string, io: Storage): LaunchSpec | null { return bindingRecord(directory, io)?.launch as LaunchSpec ?? null; }

/** A normal uninstall archives the installed binding even if display settings were implicit. */
export function hasOwnedUninstallBackup(directory: string): boolean {
    return (['legacy', 'current'] as const).some(layout => backupHasBinding(directory,
        join(directory, roleRelative('backups', layout)), normalizedPath(join(directory, roleRelative('binding', layout)))));
}

function backupHasBinding(directory: string, root: string, binding: string): boolean {
    try {
        safeTarget(directory, root);
        const entries = opendirSync(root);
        try {
            for (let entry = entries.readSync(); entry; entry = entries.readSync()) {
                if (!entry.isDirectory() || !/^cli-uninstall-\d{8}-\d{6}(?:-\d+)?$/u.test(entry.name))
                    continue;
                const backup = join(root, entry.name);
                const snapshot = join(backup, BINDING_FILE + '.before'), metadata = join(backup, 'metadata.json');
                try {
                    safeTarget(directory, snapshot);
                    parseBinding(readRegular(snapshot, 64 * 1024));
                    safeTarget(directory, metadata);
                    const record = readJson(decodeUtf8(readRegular(metadata, 256 * 1024)), {
                        duplicate(key) { throw new Error('Duplicate backup field: ' + key); },
                    });
                    if (object(record) && record.action === 'uninstall' && Array.isArray(record.artifacts) &&
                        record.artifacts.some(entry => object(entry) && entry.state === 'before' &&
                            typeof entry.path === 'string' && normalizedPath(entry.path) === binding))
                        return true;
                } catch { /* Only verified snapshots count as prior installation evidence. */ }
            }
        } finally { entries.closeSync(); }
    } catch { /* Missing or unreadable optional history does not change installation checks. */ }
    return false;
}

export function owns(command: unknown, operation: string, launch: LaunchSpec, previous?: LaunchSpec | null): boolean {
    if (ownedCommand(command, operation, launch) || previous && ownedCommand(command, operation, previous))
        return true;
    const argv = splitCommand(command);
    return !!argv && argv.length === 2 && argv[1] === operation && /^(?:claude-statusline|claude-statusline\.exe)$/iu.test(basename(argv[0]!.replaceAll('\\', '/')));
}
export function legacy(command: unknown, script: string): boolean {
    const argv = splitCommand(command);
    return !!argv && argv.length === 2 && /^python(?:[0-9.]+)?(?:\.exe)?$/iu.test(basename(argv[0]!.replaceAll('\\', '/'))) && normalizedPath(argv[1]!) === normalizedPath(script);
}
