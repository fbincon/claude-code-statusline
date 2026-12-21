import { resolve } from 'node:path';
import { DiagnosticFileTooLarge, readDiagnosticFile, MAX_DIAGNOSTIC_BYTES } from '@fbincon/statusline-platform/diagnostic-files';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { readJson } from '@fbincon/statusline-core/json-read';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { DIAGNOSTIC_PATH_MAX_CODE_POINTS } from '@fbincon/statusline-core/contracts/ui';
export function parseDiagnosticInput(raw: string): Record<string, unknown> {
    if (Buffer.byteLength(raw) > MAX_DIAGNOSTIC_BYTES)
        throw new ConfigError('diagnose.error.size', {}, 'invalid_request');
    let input: unknown;
    try {
        input = readJson(raw.replace(/^\uFEFF/u, ''), { duplicate() { throw new Error('Duplicate key'); }, constant() { throw new Error('Nonfinite number'); } });
    }
    catch {
        throw new ConfigError('diagnose.error.json', {}, 'invalid_json');
    }
    if (!object(input))
        throw new ConfigError('diagnose.error.input', {}, 'invalid_request');
    return input;
}
export function diagnosticInputFile(path: unknown): {
    path: string;
    input: Record<string, unknown>;
} {
    const limit = DIAGNOSTIC_PATH_MAX_CODE_POINTS;
    if (typeof path !== 'string' || path.length > limit * 2 ||
        (path.length > limit && [...path].length > limit) || !path.trim() || /[\p{Cc}\p{Cs}]/u.test(path))
        throw new ConfigError('diagnose.error.path', {}, 'invalid_request');
    const absolute = resolve(path);
    let raw: string | null;
    try {
        const bytes = readDiagnosticFile(absolute, true);
        raw = bytes === null ? null : decodeUtf8(bytes);
    }
    catch (error) {
        throw new ConfigError(error instanceof DiagnosticFileTooLarge ? 'diagnose.error.size' : 'diagnose.error.read', {}, 'io_error');
    }
    if (raw === null) throw new ConfigError('diagnose.error.file', { value: absolute }, 'io_error');
    return { path: absolute, input: parseDiagnosticInput(raw) };
}
