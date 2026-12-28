import { FILE_RULES, PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { isSchema } from '@fbincon/statusline-core/config/display';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { readJson } from '@fbincon/statusline-core/json-read';
import { readOwnedFileSnapshot } from '@fbincon/statusline-platform/file-access';
import { jsonBytes, decodeUtf8 } from '../config/storage.js';
import { layoutPath } from '../config/layout.js';
import { MANAGED_MODS, OWNER, type InstallContext, type ModSpec } from './model.js';
import { commit, safeTarget, type Change } from './transaction.js';

type Context = Pick<InstallContext, 'configDir' | 'io'>;

/** Only an explicit user choice survives release changes and removal of the binding. */
export function readPluginPreferences(context: Context) {
    const rule = FILE_RULES['plugin-preferences'];
    const path = layoutPath(context.configDir, rule.path);
    safeTarget(context.configDir, path);
    const snapshot = readOwnedFileSnapshot(path, rule.maxBytes);
    const disabled: Set<string> = new Set();
    const invalid = () => new ConfigError('install.review.invalid_plugin_preferences', { path }, 'plugin_preferences_invalid');
    if (snapshot) {
        if (snapshot.mode !== null && snapshot.mode !== PRIVATE_FILE_MODE) throw invalid();
        let value: unknown;
        try {
            value = readJson(decodeUtf8(snapshot.bytes), { duplicate() { throw invalid(); } });
        } catch { throw invalid(); }
        if (!object(value) || Object.keys(value).sort().join(',') !== 'disabled,owner,schema_version' ||
            !isSchema(value.schema_version, 1) || value.owner !== OWNER ||
            !Array.isArray(value.disabled) || value.disabled.length > MANAGED_MODS.length)
            throw invalid();
        for (const name of value.disabled) {
            if (typeof name !== 'string' || disabled.has(name) || !MANAGED_MODS.some(spec => spec.name === name))
                throw invalid();
            disabled.add(name);
        }
    }
    return { path, snapshot, disabled: disabled as ReadonlySet<string> };
}

/** True here describes a disabled choice. Missing or malformed host values prove nothing. */
export function settingsPluginChoice(settings: Record<string, unknown>, spec: ModSpec): boolean | undefined {
    const choice = object(settings.enabledPlugins) ? settings.enabledPlugins[spec.plugin] : undefined;
    return typeof choice === 'boolean' ? !choice : undefined;
}

export function mergePluginChoices(context: Context, observations: ReadonlyMap<string, boolean>,
    current = readPluginPreferences(context)): Change | null {
    const next = new Set(current.disabled);
    for (const [name, disabled] of observations) {
        if (!MANAGED_MODS.some(spec => spec.name === name)) throw new Error('Unknown managed plugin: ' + name);
        if (disabled) next.add(name);
        else next.delete(name);
    }
    if (next.size === current.disabled.size && [...next].every(name => current.disabled.has(name))) return null;
    const { path, snapshot } = current, name = FILE_RULES['plugin-preferences'].path;
    return {
        name, path, raw: snapshot?.bytes ?? null,
        desired: next.size ? jsonBytes({ owner: OWNER, schema_version: 1, disabled: [...next].sort() }) : null,
        reviewed: { identity: snapshot?.identity ?? null, mode: snapshot?.mode ?? null },
    };
}

/** A phase that may remove a host registration records its verified choice first. */
export function persistPluginChoices(context: Context, observations: ReadonlyMap<string, boolean>): boolean {
    if (!observations.size) return false;
    return context.io.lock(context.configDir, () => {
        const change = mergePluginChoices(context, observations);
        if (change) commit(context.configDir, 'host-plugin-preferences', [change], context.io);
        return change !== null;
    });
}
