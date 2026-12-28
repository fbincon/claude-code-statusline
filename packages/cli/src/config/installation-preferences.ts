import { classifyInstallationPreference, type InstallationPreferenceDocument,
    type InstallationPreferenceKind, type InstallationPreferenceValues } from '@fbincon/statusline-core/config/backend-preferences';
import { fileRule } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import { inspectOwnedFile, readOwnedFile, readOwnedFileSnapshot } from '@fbincon/statusline-platform/file-access';
import { FileChangedError } from '@fbincon/statusline-platform/files';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { safeTarget } from '../integration/paths.js';
import type { Storage } from './storage.js';
import { rolePath } from './layout.js';

export { INSTALLATION_PREFERENCE_KINDS, type InstallationPreferenceKind } from '@fbincon/statusline-core/config/backend-preferences';

type PreferenceReader = Pick<Storage, 'read'>;
export type InstallationPreference<K extends InstallationPreferenceKind = InstallationPreferenceKind> =
    { kind: K; path: string; filename: string } & (
        { state: 'missing'; raw: null; identity: null; mode: null } |
        (InstallationPreferenceDocument<InstallationPreferenceValues[K]> & { raw: Buffer; identity: string; mode: number | null })
    );

function readError(kind: InstallationPreferenceKind, path: string, error: unknown): ConfigError {
    return new ConfigError(kind === 'external-editor' ? 'errors.features.cannot_read' : 'errors.storage.cannot_read_2',
        { path, exc: errorDescription(error) });
}
function decode<K extends InstallationPreferenceKind>(kind: K, path: string, raw: Buffer): InstallationPreferenceDocument<InstallationPreferenceValues[K]> {
    let source: string;
    try { source = decodeUtf8(raw); }
    catch (error) {
        const detail = errorDescription(error);
        const invalidText = {
            'external-editor': new ConfigError('errors.features.invalid_json_in', { label: path, exc: detail }),
            'native-editor': new ConfigError('errors.native.invalid', { FILENAME: path, exc: detail }),
            collection: new ConfigError('errors.runtime.invalid', { FILENAME: path, error: detail }),
        };
        return { state: 'damaged', error: invalidText[kind] };
    }
    return classifyInstallationPreference(kind, source, path);
}

/** Read the effective choice without updating its persistence or permissions. */
export function readInstallationPreferenceValue<K extends InstallationPreferenceKind>(directory: string, kind: K, io?: PreferenceReader): InstallationPreferenceValues[K] | null {
    const { maxBytes } = fileRule(kind), path = rolePath(directory, kind);
    let raw: Buffer | null;
    try {
        safeTarget(directory, path);
        raw = io ? io.read(path) : readOwnedFile(path, maxBytes);
        if (raw && raw.length > maxBytes) throw new Error('Preference file exceeds its size limit');
    } catch (error) { throw readError(kind, path, error); }
    if (raw === null) return null;
    const document = decode(kind, path, raw);
    if (document.state === 'future' || document.state === 'damaged') throw document.error;
    return document.value;
}

/** A write review binds the bytes to the observed target and POSIX mode. */
export function preferenceSnapshot(directory: string, kind: InstallationPreferenceKind | 'ui-language' | 'shortcuts', io?: PreferenceReader) {
    return preferenceSnapshotAt(directory, rolePath(directory, kind), fileRule(kind).maxBytes, io);
}

function preferenceSnapshotAt(directory: string, path: string, maxBytes: number, io?: PreferenceReader) {
    safeTarget(directory, path);
    if (!io) {
        const snapshot = readOwnedFileSnapshot(path, maxBytes);
        safeTarget(directory, path);
        return snapshot;
    }
    const before = inspectOwnedFile(path, maxBytes);
    const bytes = io.read(path);
    safeTarget(directory, path);
    const after = inspectOwnedFile(path, maxBytes);
    if (before?.identity !== after?.identity || before?.mode !== after?.mode || (before === null) !== (bytes === null))
        throw new FileChangedError();
    if (bytes === null || !before) return null;
    if (bytes.length > maxBytes) throw new Error('Preference file exceeds its size limit');
    return { ...before, bytes };
}

export function inspectInstallationPreference<K extends InstallationPreferenceKind>(directory: string, kind: K, io?: PreferenceReader): InstallationPreference<K> {
    const { path: filename, maxBytes } = fileRule(kind), path = rolePath(directory, kind);
    const target = { kind, filename, path };
    try {
        const snapshot = preferenceSnapshotAt(directory, path, maxBytes, io);
        if (!snapshot) return { ...target, state: 'missing', raw: null, identity: null, mode: null };
        const { bytes: raw, mode, identity } = snapshot;
        return { ...target, raw, mode, identity, ...decode(kind, path, raw) };
    } catch (error) { throw readError(kind, path, error); }
}
