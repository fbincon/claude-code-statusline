import { FILE_RULES, MOD_LOCATIONS } from '@fbincon/statusline-core/config/file-rules';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { readJson } from '@fbincon/statusline-core/json-read';
import { object } from '@fbincon/statusline-core/config/validation';
import { guardArtifactPath, readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { FileLockBusyError, sharedLockIfPresent } from '@fbincon/statusline-platform/files';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { rolePath } from './layout.js';

const managedMods = Object.values(MOD_LOCATIONS).map(mod => mod.name);
const runtimePlugin = MOD_LOCATIONS.runtime.name + '@' + MOD_LOCATIONS.runtime.marketplace;

/** A pending disable is durable before an official refresh can enable a Mod. */
export function readPluginRefreshIntents(directory: string, invalid = (message: string) => new Error(message)): string[] {
    const path = rolePath(directory, 'binding');
    guardArtifactPath(directory, path);
    const raw = readOwnedFile(path, FILE_RULES.binding.maxBytes);
    if (raw === null) return [];
    const binding = decodeRecord(decodeUtf8(raw));
    if (!object(binding)) throw invalid('Invalid installation binding');
    if (!Object.hasOwn(binding, 'refresh_disabled')) return [];
    const names = binding.refresh_disabled;
    if (binding.owner !== 'claude-code-statusline' || binding.schema_version !== 1 ||
        !Array.isArray(names) || names.some(name => !managedMods.some(mod => mod === name)) ||
        new Set(names).size !== names.length)
        throw invalid('Invalid plugin refresh intent');
    return names;
}

/** Read under the caller's configuration lock when authorizing a write. */
export function runtimeCallbacksBlocked(directory: string): boolean {
    try {
        if (readPluginRefreshIntents(directory).includes(MOD_LOCATIONS.runtime.name)) return true;
        const path = rolePath(directory, 'settings');
        guardArtifactPath(directory, path);
        const raw = readBoundedRegularFile(path, FILE_RULES.settings.maxBytes);
        if (raw === null) return false;
        const settings = readJson(decodeUtf8(raw));
        return !object(settings) || settings.disableAllHooks === true ||
            object(settings.enabledPlugins) && settings.enabledPlugins[runtimePlugin] === false;
    } catch {
        // Unreadable ownership or host state cannot authorize a callback write.
        return true;
    }
}

/** Hold the same configuration lock as refresh publication, without creating a lock on a callback. */
export function withRuntimeObservation<T>(directory: string, observe: () => T, disabled: () => T): T {
    const path = rolePath(directory, 'config-lock');
    guardArtifactPath(directory, path);
    let release: (() => void) | null;
    try { release = sharedLockIfPresent(path); }
    catch (error) {
        if (error instanceof FileLockBusyError && runtimeCallbacksBlocked(directory)) return disabled();
        // An unrelated active writer is a reason to retry this batch.
        throw error;
    }
    try {
        if (rolePath(directory, 'config-lock') !== path || runtimeCallbacksBlocked(directory)) return disabled();
        return observe();
    }
    finally { release?.(); }
}
