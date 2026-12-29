import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { unboundDisplay } from '@fbincon/statusline-core/extensions/portable';
import * as fs from 'node:fs';
import { resolve } from 'node:path';
import type { Draft } from '@fbincon/statusline-core/contracts/ui';
import { readJson } from '@fbincon/statusline-core/json-read';
import { validateDraft } from '@fbincon/statusline-core/config/draft';
import { isSchema } from '@fbincon/statusline-core/config/display';
import { FORMAT, VERSION, MAX_BYTES, exportText } from '@fbincon/statusline-core/config/transfer';
import { fail, object, ConfigError } from '@fbincon/statusline-core/config/validation';
import { expandUser } from '@fbincon/statusline-platform/commands';
import { checkExportTarget, ProtectedExportTarget, writeExport } from '@fbincon/statusline-platform/export-target';
import { decodeUtf8, errorDetail } from './storage.js';
import { protectedLocations } from './file-locations.js';
export function importFile(path: string, current: Draft): Draft {
    const fd = fs.openSync(expandUser(path), 'r');
    let raw: Buffer;
    try {
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let size = 0, count: number;
        while (size < buffer.length && (count = fs.readSync(fd, buffer, size, buffer.length - size, null)) > 0)
            size += count;
        raw = buffer.subarray(0, size);
    }
    finally {
        fs.closeSync(fd);
    }
    if (raw.length > MAX_BYTES)
        fail('errors.transfer.import_is_larger_than_1_mib');
    let data: unknown;
    try {
        data = readJson(decodeUtf8(raw), {
            allowBom: true,
            duplicate(value0) { return fail('errors.transfer.duplicate_transfer_field', { value0 }); },
            constant(value0) { return fail('errors.transfer.non_finite_transfer_value', { value0 }); },
        });
    }
    catch (exc) {
        if (exc instanceof ConfigError)
            throw exc;
        return fail('errors.transfer.invalid_import_json', { exc: errorDetail(exc) });
    }
    if (object(data) && Object.hasOwn(data, 'schema_version'))
        return { ...validateDraft({ display: data, host: current.host }), display: unboundDisplay(validateDraft({ display: data, host: current.host }).display) };
    if (!object(data) || Object.keys(data).length !== 3 || !['format', 'version', 'draft'].every(key => Object.hasOwn(data, key)))
        fail('errors.transfer.import_requires_a_portable_envelope_or_a');
    if (data.format !== FORMAT || !isSchema(data.version, VERSION))
        fail('errors.transfer.unsupported_portable_configuration_format_version');
    const parsed = validateDraft(data.draft); return { ...parsed, display: unboundDisplay(parsed.display) };
}
export function exportFile(path: string, draft: Draft, directory: string, overwrite = false): string {
    const raw = Buffer.from(exportText(draft));
    return exportBytes(path, raw, directory, overwrite);
}

export function preflightExport(path: string, directory: string, overwrite: boolean): void {
    const target = exportPath(path);
    exportDestination(target, directory, 'configuration', locations => checkExportTarget(target, locations, overwrite));
}

function exportPath(path: string): string {
    if (!path.trim() || path.includes('\0'))
        throw new ConfigError('errors.protocol.path_must_be_nonempty_text_without_nul', {}, 'invalid_request');
    return resolve(expandUser(path));
}

export function exportBytes(path: string, raw: Buffer, directory: string, overwrite = false, kind: 'configuration' | 'shortcuts' = 'configuration'): string {
    path = exportPath(path);
    if (raw.length > MAX_BYTES)
        fail('errors.transfer.export_target_too_large', { path });
    exportDestination(path, directory, kind, locations => writeExport(path, raw, locations, overwrite));
    return path;
}

function exportDestination(path: string, directory: string, kind: 'configuration' | 'shortcuts',
    action: (locations: ReturnType<typeof protectedLocations>) => void): void {
    const locations = protectedLocations(directory);
    try {
        action(locations);
    } catch (error) {
        if (error instanceof ProtectedExportTarget) {
            const useShortcutMessage = kind === 'shortcuts' && ['backups', roleRelative('backups', 'current'),
                roleRelative('shortcuts', 'legacy'), roleRelative('shortcuts', 'current')].some(name =>
                error.location === resolve(directory, name));
            fail(useShortcutMessage ? 'shortcuts.cli-protected-path' : 'errors.transfer.export_protected_target', { path });
        }
        const code = (error as NodeJS.ErrnoException).code;
        if (!code) throw error;
        const reasons: Record<string, string> = {
            EEXIST: 'export_exists', ENOENT: 'export_missing_directory', ENOTDIR: 'export_missing_directory',
            EACCES: 'export_permission', EPERM: 'export_permission', EROFS: 'export_permission',
            ERR_PRIVATE_FILE_MODE: 'export_permission',
        };
        throw new ConfigError('errors.transfer.' + (reasons[code] ?? 'export_io'), { path, code }, 'io_error');
    }
}
