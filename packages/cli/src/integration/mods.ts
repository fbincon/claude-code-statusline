import { automaticRequested } from '../sources/automatic-state.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { object } from '@fbincon/statusline-core/config/validation';
import { atLeast } from '../config/service.js';
import { jsonBytes, readSettings } from '../config/storage.js';
import { layoutPath } from '../config/layout.js';
import { loadRuntime } from '../config/backend-preferences.js';
import { AGENT_ROWS, OWNER, OWNER_FILE, type InstallContext, type ModSpec, type ModResult, type PluginAction } from './model.js';
import { bundledFiles, digest, type Bundle } from './resources.js';
import { owner, ownedPath, registered, cacheOwned, prune, type Marker } from './mod-ownership.js';
import { commit, safeTarget, type Change } from './transaction.js';
import { BINDING_FILE, bindingRecord } from './ownership.js';
import { refreshIntents, RecoveryRequired } from '../recovery/journal.js';
import { modFailureDetail, MOD_BLOCKED_NOTICE } from './mod-diagnostic.js';
import { readAgentRowRoute } from './agent-row-route.js';
import { persistPluginChoices, readPluginPreferences, settingsPluginChoice } from './plugin-preferences.js';
import { authorizePluginEvidence, confirmPluginEvidence, currentPluginAuthority, EVIDENCE_OPTION, revokePluginEvidence } from './plugin-evidence.js';
function rememberDisabled(context: InstallContext, spec: ModSpec, enabled: boolean): void {
    context.io.lock(context.configDir, () => {
        const current = bindingRecord(context.configDir, context.io);
        if (!current) throw new Error('Plugin refresh requires an owned installation binding');
        const intents = new Set((current.refresh_disabled ?? []) as string[]);
        if (intents.has(spec.name) === enabled) return;
        if (enabled) intents.add(spec.name); else intents.delete(spec.name);
        if (intents.size) current.refresh_disabled = [...intents].sort(); else delete current.refresh_disabled;
        const path = layoutPath(context.configDir, BINDING_FILE);
        commit(context.configDir, 'plugin-refresh-intent', [{ name: BINDING_FILE, path, raw: context.io.read(path), desired: jsonBytes(current) }], context.io);
    });
}
export function commandPreflight(directory: string, spec: ModSpec): void {
    if (spec.name !== 'statusline-native')
        return;
    for (const path of [join(directory, 'commands/statusline-configure-native.md'), join(directory, 'skills/statusline-configure-native')]) {
        try {
            fs.lstatSync(path);
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                continue;
            throw error;
        }
        throw new Error('Foreign command or skill; rename it before native migration: ' + path);
    }
}
function recheck(context: InstallContext, spec: ModSpec, previous: Marker, allowMissing = false): void {
    if (!equalSettings(owner(context.configDir, spec, context.io, allowMissing), previous))
        throw new Error('Mod ownership changed; rerun install');
}
/** The source publication and its preview use the same bundle, ownership and byte comparison. */
export function planModSource(context: InstallContext, spec: ModSpec, previous: Marker | null, bundle = bundledFiles(spec)) {
    const { configDir, io } = context, root = layoutPath(configDir, spec.name);
    const artifacts = new Map([...bundle.files].map(([name, raw]) => [`plugins/${spec.name}/${name}`, raw as Buffer | null]));
    artifacts.set('.claude-plugin/marketplace.json', jsonBytes({ name: spec.marketplace, owner: { name: 'fbincon' }, metadata: { description: 'Matching Mod bundled with claude-code-statusline' }, plugins: [{ name: spec.name, source: `./plugins/${spec.name}`, version: bundle.inventory.mod_version }] }));
    const marker: Marker = { ...bundle.inventory, owner: OWNER, suspended: previous?.suspended ?? false, files: Object.fromEntries([...artifacts].map(([name, raw]) => [name, digest(raw!)])), cache_inventories: [] };
    for (const snapshot of previous ? [{ mod_version: previous.mod_version, files: previous.files }, ...previous.cache_inventories] : []) {
        if (equalSettings(snapshot, { mod_version: marker.mod_version, files: marker.files }) || marker.cache_inventories.some(value => equalSettings(value, snapshot)))
            continue;
        marker.cache_inventories.push(snapshot);
    }
    marker.cache_inventories = marker.cache_inventories.slice(0, 3);
    const obsolete = Object.keys(previous?.files ?? {}).filter(name => !artifacts.has(name));
    for (const name of obsolete)
        artifacts.set(name, null);
    artifacts.set(OWNER_FILE, jsonBytes(marker));
    const changes: Change[] = [...artifacts].flatMap(([name, desired]) => {
        const path = ownedPath(root, name), raw = io.read(path);
        return raw?.equals(desired ?? Buffer.alloc(0)) && desired !== null || raw === null && desired === null ? [] : [{ name: spec.name + '/' + name, path, raw, desired }];
    });
    return { root, marker, changes, obsolete };
}
export function stage(context: InstallContext, spec: ModSpec, previous: Marker | null, provided?: Bundle): [
    Marker,
    boolean
] {
    const { configDir, io } = context;
    return io.lock(configDir, () => {
        if (!equalSettings(owner(configDir, spec, io, true), previous))
            throw new Error('Mod ownership changed while staging');
        const { root, marker, changes, obsolete } = planModSource(context, spec, previous, provided);
        commit(configDir, 'mod-stage', changes, io);
        prune(root, obsolete.map(name => ownedPath(root, name)));
        return [marker, !!changes.length];
    });
}
export function planModSuspension(context: InstallContext, spec: ModSpec, marker: Marker, enabled: boolean,
    changeSettings = false): Change[] {
    const { configDir, io } = context;
    const [settings, raw] = readSettings(configDir, io), plugins = settings.enabledPlugins;
    if (changeSettings && (!object(plugins) || plugins[spec.plugin] !== true)) return [];
    const path = layoutPath(configDir, spec.name, OWNER_FILE), changes: Change[] = [];
    if (changeSettings) {
        (plugins as Record<string, unknown>)[spec.plugin] = false;
        changes.push({ name: 'settings.json', path: join(configDir, 'settings.json'), raw, desired: jsonBytes(settings) });
    }
    if (marker.suspended !== enabled)
        changes.push({ name: spec.name + '/' + OWNER_FILE, path, raw: io.read(path), desired: jsonBytes({ ...marker, suspended: enabled }) });
    return changes;
}
function suspended(context: InstallContext, spec: ModSpec, marker: Marker, enabled: boolean, changeSettings = false): boolean {
    const { configDir, io } = context;
    return io.lock(configDir, () => {
        recheck(context, spec, marker);
        const changes = planModSuspension(context, spec, marker, enabled, changeSettings);
        commit(configDir, 'mod-suspend', changes, io);
        return !!changes.length;
    });
}
export function planModRemoval(context: InstallContext, spec: ModSpec, marker: Marker): Change[] {
    const { configDir, io } = context, root = layoutPath(configDir, spec.name);
    return [...Object.keys(marker.files), OWNER_FILE].map(name => {
        const path = ownedPath(root, name);
        return { name: spec.name + '/' + name, path, raw: io.read(path), desired: null };
    });
}
function removeResources(context: InstallContext, spec: ModSpec, marker: Marker): void {
    const { configDir, io } = context, root = layoutPath(configDir, spec.name);
    io.lock(configDir, () => {
        recheck(context, spec, marker, true);
        const changes = planModRemoval(context, spec, marker);
        const paths = changes.map(change => change.path);
        commit(configDir, 'mod-remove', changes.filter(change => change.raw !== null), io);
        prune(root, [...paths, ...marker.cache_inventories.flatMap(snapshot => Object.keys(snapshot.files).map(name => ownedPath(root, name)))]);
    });
}
export function bindingValues(context: InstallContext, spec: ModSpec, bundle = bundledFiles(spec),
    evidenceId = currentPluginAuthority(context, spec, bundle)?.id ?? null): Record<string, string> {
    const modes = spec.name === 'statusline-runtime' ? loadRuntime(context.configDir, context.io) : null;
    const values: Record<string, string> = { backendExecutable: context.launch.executable, backendArgs: JSON.stringify(context.launch.args),
        configDir: context.configDir, backendVersion: bundle.inventory.backend_version };
    if (evidenceId !== null) values[EVIDENCE_OPTION] = evidenceId;
    if (modes) Object.assign(values, { nativeTiming: String(modes.native_timing), liveMetrics: String(modes.live_metrics), sourceRefresh: String(automaticRequested(context.configDir)) });
    if (spec.name === AGENT_ROWS.name) {
        const installationId = readAgentRowRoute(context.configDir)?.installationId;
        if (!installationId) throw new Error('Subagent row Mod has no current installation identity');
        values.installationId = installationId;
    }
    return values;
}
export function bindingMatches(options: unknown, values: Record<string, string>): boolean {
    return object(options) && object(options.inputs) && Object.entries(values).every(([key, value]) => options.inputs && (options.inputs as Record<string, unknown>)[key] === value);
}

/** A disabled row plugin is never installed or enabled just to finish its interrupted refresh. */
export function settleDisabledAgentRowPlugin(context: InstallContext, dryRun: boolean, preserveChoice: () => void): void {
    const {configDir, io} = context, spec = AGENT_ROWS;
    if (!refreshIntents(configDir).includes(spec.name)) return;
    const host = context.host(spec);
    function inspect() {
        const marker = owner(configDir, spec, io, true);
        const [markets, plugins] = host.listing();
        const [market, row] = registered(configDir, spec, markets, plugins, marker);
        const cached = row ? cacheOwned(configDir, spec, row, marker!, io) : null;
        const current = !!(market && marker && cached && equalSettings(cached, {mod_version: marker.mod_version, files: marker.files}));
        if (row && typeof row.enabled !== 'boolean') throw new RecoveryRequired('Cannot verify the row plugin enablement');
        return {row, current};
    }
    const before = inspect();
    if (dryRun) return;
    persistPluginChoices(context, new Map([[spec.name, true]]));
    preserveChoice();
    if (!before.current) {
        // The interrupted replacement left either no plugin or a verified older cache.
        const removed = integrate(context, spec, false, true);
        if (removed.state !== 'disabled') throw new RecoveryRequired(modFailureDetail(removed.messages) ?? 'Cannot remove incomplete row plugin refresh');
        return;
    }
    if (before.row!.enabled) host.run(['disable', spec.plugin, '--scope', 'user', '--json']);
    const after = inspect();
    if (!after.current || after.row!.enabled !== false) throw new RecoveryRequired('Cannot confirm the disabled row plugin');
    rememberDisabled(context, spec, false);
}

export function integrate(context: InstallContext, spec: ModSpec, requested: boolean, uninstall = false, provided?: Bundle,
    explicitEnable = false): ModResult {
    const { configDir, version, io } = context;
    let changed = false;
    const completed: PluginAction[] = [];
    const result = (state: ModResult['state'], message: string): ModResult => {
        if (spec.name === AGENT_ROWS.name)
            return { state, active: state === 'installed', changed, completed, messages: state === 'disabled' && !changed ? [] : [text('agent_rows.install.plugin', { plugin: spec.plugin, state })] };
        const key = state === 'installed' ? 'native_plugin_installed_enabled_on_disk_restart' : state === 'plugin-disabled' ? 'is_explicitly_disabled_owned_resources_and_backend' : state === 'suspended' ? 'native_editor_suspended_preference_retained' : message === 'disabled by preference' ? 'native_editor_is_disabled_enable_with_install' : 'owned_native_plugin_and_marketplace_removed_preference';
        return { state, active: state === 'installed', changed, completed, messages: [text((spec.name === 'statusline-runtime' ? 'runtime.' : '') + 'native.notice.' + key, { value0: state === 'plugin-disabled' ? spec.plugin : message })] };
    };
    try {
        const marker = owner(configDir, spec, io, true);
        const refreshing = refreshIntents(configDir).includes(spec.name);
        if (!requested && !marker) {
            if (refreshing) {
                persistPluginChoices(context, new Map([[spec.name, true]]));
                rememberDisabled(context, spec, false);
                changed = true;
            }
            changed = revokePluginEvidence(context, spec) || changed;
            return result('disabled', 'disabled by preference');
        }
        const [settings] = readSettings(configDir, io);
        const restricted = settings.disableAllHooks === true, compatible = atLeast(version, spec.minimum);
        let userDisabled = readPluginPreferences(context).disabled.has(spec.name) || refreshing;
        if (!explicitEnable && !refreshing && marker && !marker.suspended && settingsPluginChoice(settings, spec) === true)
            userDisabled = true;
        if (requested && !marker && (!compatible || restricted))
            return result('suspended', 'preference retained; host unavailable or restricted');
        if (requested && !compatible) {
            if (userDisabled) changed = persistPluginChoices(context, new Map([[spec.name, true]]));
            const current = provided ? stage(context, spec, marker, provided)[0] : marker!;
            if (provided) completed.push('stage-resources');
            const suspendedNow = suspended(context, spec, current, true, true);
            if (suspendedNow) completed.push('disable');
            changed ||= suspendedNow || !!provided;
            return result('suspended', 'preference retained; requires Claude Code ' + spec.minimum.join('.') + '+');
        }
        const host = context.host(spec);
        const [markets, plugins] = host.listing();
        const [registration, registeredRow] = registered(configDir, spec, markets, plugins, marker);
        const installedCache = registeredRow ? cacheOwned(configDir, spec, registeredRow, marker!, io) : null;
        let row = registeredRow;
        const settingsChoice = settingsPluginChoice(settings, spec);
        const officialChoice = typeof row?.enabled === 'boolean' && !marker?.suspended &&
            (settingsChoice === !row.enabled || settingsChoice === undefined && !restricted) ? !row.enabled : undefined;
        if (!refreshing && officialChoice !== undefined)
            userDisabled = officialChoice;
        if (explicitEnable) userDisabled = false;
        if (userDisabled || officialChoice !== undefined || explicitEnable)
            changed = persistPluginChoices(context, new Map([[spec.name, userDisabled]]));
        if (!requested || uninstall) {
            if (row) {
                host.run(['uninstall', spec.plugin, '--scope', 'user']);
                changed = true;
                if (host.listing()[1].some(value => value.id === spec.plugin))
                    throw new Error('Plugin removal could not be confirmed');
                completed.push('uninstall');
            }
            if (registration) {
                host.run(['marketplace', 'remove', spec.marketplace, '--scope', 'user']);
                changed = true;
                if (host.listing()[0].some(value => value.name === spec.marketplace))
                    throw new Error('Marketplace removal could not be confirmed');
                completed.push('remove-marketplace');
            }
            if (marker) {
                removeResources(context, spec, marker);
                changed = true;
                completed.push('remove-resources');
            }
            changed = revokePluginEvidence(context, spec) || changed;
            if (refreshIntents(configDir).includes(spec.name)) rememberDisabled(context, spec, false);
            return result('disabled', 'owned plugin and marketplace removed; preferences retained');
        }
        if (restricted && !provided) {
            if (row?.enabled === true) {
                changed = suspended(context, spec, marker!, true) || changed;
                host.run(['disable', spec.plugin, '--scope', 'user', '--json']);
                changed = true;
                if (host.listing()[1].some(value => value.id === spec.plugin && value.enabled))
                    throw new Error('Plugin suspension could not be confirmed');
                completed.push('disable');
            }
            return result('suspended', 'disableAllHooks is enabled; preference retained');
        }
        const restoreDisabled = restricted || userDisabled;
        // Host restrictions can coexist with an explicit opt-out. Only mark
        // the plugin as suspended when relaxing the restriction should enable it.
        const suspendForHost = restricted && !userDisabled;
        if (row && typeof row.enabled !== 'boolean')
            throw new Error('Mod enablement preference could not be inspected');
        commandPreflight(configDir, spec);
        const bundle = provided ?? bundledFiles(spec);
        const [current, staged] = stage(context, spec, marker, bundle);
        changed ||= staged;
        if (staged) completed.push('stage-resources');
        const refresh = installedCache !== null && !equalSettings(installedCache, { mod_version: current.mod_version, files: current.files });
        const evidenceId = authorizePluginEvidence(context, spec, bundle, !row || refresh);
        if (suspendForHost && !current.suspended) {
            changed = suspended(context, spec, current, true) || changed;
            current.suspended = true;
        }
        const root = layoutPath(configDir, spec.name);
        host.run(['validate', '--strict', root]);
        host.run(['validate', join(root, 'plugins', spec.name)]);
        completed.push('validate');
        if (!registration) {
            host.run(['marketplace', 'add', root]);
            changed = true;
            completed.push('register-marketplace');
        }
        else if (staged || refresh) {
            host.run(['marketplace', 'update', spec.marketplace]);
            completed.push('refresh-marketplace');
        }
        const values = bindingValues(context, spec, bundle, evidenceId);
        if (userDisabled && (refresh || !row))
            rememberDisabled(context, spec, true);
        if (row && refresh && (row.version === current.mod_version || provided)) {
            host.run(['uninstall', spec.plugin, '--scope', 'user']);
            completed.push('uninstall');
            changed = true;
            row = null;
        }
        if (row) {
            if (refresh) {
                host.run(['update', spec.plugin, '--scope', 'user', '--json']);
                changed = true;
                completed.push('update');
            }
            const before = host.run(['configure', spec.plugin, '--json'], undefined, true);
            if (!bindingMatches(before, values)) {
                host.run(['configure', spec.plugin, '--values-stdin'], values);
                changed = true;
                completed.push('configure');
            }
            if (!restoreDisabled && row.enabled === false && (marker!.suspended || explicitEnable)) {
                host.run(['enable', spec.plugin, '--scope', 'user', '--json']);
                changed = true;
                completed.push('enable');
            }
        }
        else {
            host.run(['install', spec.plugin, '--scope', 'user', '--json', ...Object.entries(values).flatMap(([key, value]) => ['--config', key + '=' + value])]);
            changed = true;
            completed.push('install');
        }
        let [currentMarkets, currentPlugins] = host.listing();
        let [, saved] = registered(configDir, spec, currentMarkets, currentPlugins, current);
        if (restoreDisabled && saved?.enabled === true) {
            host.run(['disable', spec.plugin, '--scope', 'user', '--json']);
            changed = true;
            completed.push('disable');
            [currentMarkets, currentPlugins] = host.listing();
            [, saved] = registered(configDir, spec, currentMarkets, currentPlugins, current);
        }
        if (!saved || saved.enabled !== !restoreDisabled)
            throw new Error('Mod enablement preference could not be confirmed');
        cacheOwned(configDir, spec, saved, current, io, true);
        if (!bindingMatches(host.run(['configure', spec.plugin, '--json'], undefined, true), values))
            throw new Error('Mod backend binding could not be confirmed');
        if (evidenceId !== null) confirmPluginEvidence(context, spec, evidenceId);
        else if (provided) changed = revokePluginEvidence(context, spec) || changed;
        completed.push('verify');
        suspended(context, spec, current, suspendForHost);
        if (refreshIntents(configDir).includes(spec.name)) rememberDisabled(context, spec, false);
        return result(restoreDisabled ? 'plugin-disabled' : 'installed', restoreDisabled ? 'explicitly disabled; resources and binding refreshed' : 'installed and enabled on disk; session loading remains unverified');
    }
    catch (error) {
        return { state: 'blocked', active: false, changed, completed, messages: [text(MOD_BLOCKED_NOTICE, { value0: String(error) })] };
    }
}
