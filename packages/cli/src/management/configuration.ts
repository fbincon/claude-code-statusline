import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { CONFIG_FORMATS, PAUSE_PROGRESS_PROTOCOL, SCOPED_SHORTCUTS_PROTOCOL, type PackageCompatibility } from '@fbincon/statusline-core/management/compatibility';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { readJson } from '@fbincon/statusline-core/json-read';
import { integer } from '@fbincon/statusline-core/json';
import { ICON_DISPLAY_SCHEMA, LEGACY_DISPLAY_SCHEMA, SCOPE_LABEL_STYLE_SCHEMA, usesNewIconMode, validateDisplay } from '@fbincon/statusline-core/config/display';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import { validateProfiles } from '@fbincon/statusline-core/config/profiles';
import { object } from '@fbincon/statusline-core/config/validation';
import { registry } from '@fbincon/statusline-core/extensions/model';
import { INSTALLATION_PREFERENCE_KINDS, parseNative, parseFeature, parseRuntime, type InstallationPreferenceKind } from '@fbincon/statusline-core/config/backend-preferences';
import { CONFIGURATION_LIMIT, FILE_RULES, layoutRelative } from '@fbincon/statusline-core/config/file-rules';
import { resolveLanguage } from '@fbincon/statusline-core/i18n/registry';
import { EDITOR_SHORTCUTS_FILENAME } from '@fbincon/statusline-core/contracts/ui';
import { readBoundedRegularFile, RegularFileError } from '@fbincon/statusline-platform/regular-file';
import { inspectOwnedFile, type OwnedFileInfo } from '@fbincon/statusline-platform/file-access';
import { safeTarget } from '../integration/paths.js';
import { AGENT_ROW_ROUTE_FILE } from '../integration/agent-row-paths.js';
import { routeSnapshot } from '../integration/agent-row-state.js';
import { hash, readRegular } from '../recovery/journal.js';
import { atomicWrite } from '@fbincon/statusline-platform/files';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { EDITOR_SHORTCUTS_MAX_BYTES, parseShortcutDocument } from '../config/shortcut-document.js';
import { layoutOf, layoutRecord } from '../config/layout.js';
export const CONFIG_FILES = [...Object.keys(CONFIG_FORMATS), FILE_RULES.settings.path, FILE_RULES.binding.path];
// The old snapshot reader requires the original exact key set. The current
// installation route guards package changes but is never restored from a backup.
const REVIEW_FILES = [...CONFIG_FILES, AGENT_ROW_ROUTE_FILE];
const PACKAGE_REVIEW_FILES = [...REVIEW_FILES, EDITOR_SHORTCUTS_FILENAME];
export type ConfigBytes = Record<string, Buffer | null>;
export type ConfigHashes = Record<string, string | null>;

export interface PackagePreferenceTarget {
    kind: InstallationPreferenceKind;
    filename: string;
    info: OwnedFileInfo | null;
}

/** Live review evidence stays outside historical snapshots and worker input. */
export function packagePreferenceTargets(directory: string): PackagePreferenceTarget[] {
    const layout = layoutOf(directory), marker = layoutRecord(directory);
    const targets = INSTALLATION_PREFERENCE_KINDS.map(kind => {
        const { path: name, maxBytes } = FILE_RULES[kind], filename = layoutRelative(layout, name);
        const path = join(directory, filename);
        safeTarget(directory, path);
        return { kind, filename, info: inspectOwnedFile(path, maxBytes) };
    });
    if (layoutOf(directory) !== layout || !isDeepStrictEqual(layoutRecord(directory), marker)) throw new PackageError('conflict');
    return targets;
}

function readConfigurationBytes(directory: string, files: readonly string[]): ConfigBytes {
    const result: ConfigBytes = {};
    const layout = layoutOf(directory), marker = layoutRecord(directory);
    let size = 0;
    for (const name of files) {
        const path = join(directory, layoutRelative(layout, name));
        safeTarget(directory, path);
        if (name === AGENT_ROW_ROUTE_FILE) {
            result[name] = routeSnapshot(directory).raw;
            continue;
        }
        try {
            // Package review and older snapshots retain their existing bounds.
            // This also covers shortcut data too large for the editor reader.
            result[name] = readBoundedRegularFile(path, CONFIGURATION_LIMIT);
        } catch (error) {
            if (error instanceof RegularFileError && name !== EDITOR_SHORTCUTS_FILENAME)
                throw new PackageError('configuration');
            throw error;
        }
        size += result[name]?.length ?? 0;
        if (size > 2 * CONFIGURATION_LIMIT) throw new PackageError('configuration');
    }
    if (layoutOf(directory) !== layout || !isDeepStrictEqual(layoutRecord(directory), marker)) throw new PackageError('conflict');
    return result;
}
export function configurationBytes(directory: string): ConfigBytes {
    return readConfigurationBytes(directory, REVIEW_FILES);
}
/** Shortcut preferences affect package replacement. Configuration restoration
 * has its own fixed scope and keeps both shortcut preferences and old snapshots. */
export function packageConfigurationBytes(directory: string): ConfigBytes {
    return readConfigurationBytes(directory, PACKAGE_REVIEW_FILES);
}
/** The same version can be distributed in builds with different layout support. */
export function packageLayoutCompatible(target: PackageCompatibility, directory: string, sharedDirectories: readonly string[] = []): boolean {
    return target.installation_layout === 2 || [directory, ...sharedDirectories].every(root => layoutOf(root) === 'legacy');
}
function reviewedFiles(config: ConfigBytes | ConfigHashes): readonly string[] {
    return Object.hasOwn(config, EDITOR_SHORTCUTS_FILENAME) ? PACKAGE_REVIEW_FILES : REVIEW_FILES;
}
export const configurationHashes = (bytes: ConfigBytes): ConfigHashes => Object.fromEntries(reviewedFiles(bytes).map(name => [name, hash(bytes[name] ?? null)]));
export function assertConfiguration(directory: string, expected: ConfigHashes): void {
    const read = Object.hasOwn(expected, EDITOR_SHORTCUTS_FILENAME) ? packageConfigurationBytes : configurationBytes;
    const actual = configurationHashes(read(directory));
    if (reviewedFiles(expected).some(name => actual[name] !== expected[name]))
        throw new PackageError('conflict');
}
/** Integration can change its own settings and routes but never shortcut preferences. */
export function assertReviewedShortcuts(directory: string, expected: ConfigHashes): void {
    const bytes = readConfigurationBytes(directory, [EDITOR_SHORTCUTS_FILENAME]);
    if (hash(bytes[EDITOR_SHORTCUTS_FILENAME] ?? null) !== expected[EDITOR_SHORTCUTS_FILENAME])
        throw new PackageError('conflict');
}
export function configurationCompatibility(bytes: ConfigBytes, target: PackageCompatibility): string[] {
    return reviewConfiguration(bytes, target).conflicts;
}
export function reviewConfiguration(bytes: ConfigBytes, target: PackageCompatibility): {
    conflicts: string[];
    iconSchema: boolean;
    scopeLabelSchema: boolean;
    shortcutSchema: boolean;
} {
    const reasons: string[] = [];
    let iconSchema = false, scopeLabelSchema = false;
    const incompatibleDisplay = (version: number, display: DisplayDraft) => {
        const [minimum, maximum] = target.read.display;
        if (maximum === LEGACY_DISPLAY_SCHEMA && (version === ICON_DISPLAY_SCHEMA || usesNewIconMode(display))) iconSchema = true;
        if (version === SCOPE_LABEL_STYLE_SCHEMA && maximum < SCOPE_LABEL_STYLE_SCHEMA) scopeLabelSchema = true;
        return version < minimum || version > maximum;
    };
    for (const [name, format] of Object.entries(CONFIG_FORMATS)) {
        const raw = bytes[name];
        if (raw === null || raw === undefined)
            continue;
        try {
            const value = readJson(decodeUtf8(raw), { duplicate() { throw new Error('duplicate'); } }) as any;
            if (!value || typeof value !== 'object' || Array.isArray(value))
                throw new Error();
            const version = Number(integer(format === 'profiles' || format === 'sources' ? value.version : value.schema_version));
            const [minimum, maximum] = target.read[format];
            if (format === 'display') {
                if (incompatibleDisplay(version, validateDisplay(value))) throw new Error();
            } else if (version < minimum || version > maximum) throw new Error();
            if (format === 'profiles') {
                const collection = validateProfiles(value);
                let incompatible = false;
                for (const [index, profile] of collection.profiles.entries()) {
                    const schema = Number(integer(value.profiles[index].display.schema_version));
                    if (incompatibleDisplay(schema, profile.display)) incompatible = true;
                }
                if (incompatible) throw new Error();
            }
            if (format === 'sources')
                registry(value);
            if (format === 'native_preferences')
                parseNative(decodeUtf8(raw));
            if (format === 'external_preferences')
                parseFeature(decodeUtf8(raw));
            if (format === 'runtime_preferences')
                parseRuntime(decodeUtf8(raw));
            if (format === 'ui_preferences' && !resolveLanguage(value.ui_language))
                throw new Error();
        }
        catch {
            reasons.push(name);
        }
    }
    const shortcutSchema = shortcutCompatibilityConflict(bytes[EDITOR_SHORTCUTS_FILENAME], target.editor_protocol);
    if (shortcutSchema) reasons.push(EDITOR_SHORTCUTS_FILENAME);
    return { conflicts: reasons, iconSchema, scopeLabelSchema, shortcutSchema };
}
function shortcutCompatibilityConflict(raw: Buffer | null | undefined, editorProtocol: number): boolean {
    if (!raw || raw.length > EDITOR_SHORTCUTS_MAX_BYTES || editorProtocol >= SCOPED_SHORTCUTS_PROTOCOL) return false;
    const document = parseShortcutDocument(raw);
    // The check covers known formats. Future formats are kept intact, and an
    // older shortcut writer already refuses to overwrite a future schema.
    if (!document || document === 'future') return false;
    // A v33 reader rejects the entire map when the stored pause action is
    // present, even if our compatibility reader projects that binding out.
    return document.schema_version === 2 || editorProtocol < PAUSE_PROGRESS_PROTOCOL &&
        object(document.bindings) && Object.hasOwn(document.bindings, 'pause-progress');
}
export function saveSnapshot(directory: string, transaction: string, bytes: ConfigBytes): ConfigHashes {
    const hashes = Object.fromEntries(CONFIG_FILES.map(name => [name, hash(bytes[name] ?? null)]));
    for (const name of CONFIG_FILES) {
        const raw = bytes[name];
        if (raw === null || raw === undefined)
            continue;
        const path = join(transaction, 'snapshot', name);
        safeTarget(directory, path);
        atomicWrite(path, raw);
    }
    return hashes;
}
export function readSnapshot(directory: string, transaction: string, hashes: ConfigHashes): ConfigBytes {
    if (!hashes || Object.keys(hashes).sort().join('\0') !== [...CONFIG_FILES].sort().join('\0'))
        throw new PackageError('backup');
    const bytes: ConfigBytes = {};
    for (const name of CONFIG_FILES) {
        if (hashes[name] === null) {
            bytes[name] = null;
            continue;
        }
        const path = join(transaction, 'snapshot', name);
        safeTarget(directory, path);
        try {
            bytes[name] = readRegular(path);
        }
        catch {
            throw new PackageError('backup');
        }
        if (hash(bytes[name]!) !== hashes[name])
            throw new PackageError('backup');
    }
    return bytes;
}
