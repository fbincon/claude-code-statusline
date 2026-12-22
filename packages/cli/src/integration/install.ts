import { automaticRequested } from '../sources/automatic-state.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { PluginHost } from '@fbincon/statusline-platform/plugin-host';
import { revision } from '@fbincon/statusline-platform/hash';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { readJson } from '@fbincon/statusline-core/json-read';
import { CONFIG_FILENAME, SCHEMA_VERSION, isSchema, storageDisplay } from '@fbincon/statusline-core/config/display';
import { FEATURE_FILENAME, NATIVE_FILENAME, RUNTIME_FILENAME } from '@fbincon/statusline-core/config/backend-preferences';
import { fail, object } from '@fbincon/statusline-core/config/validation';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { atLeast } from '../config/service.js';
import { configuredAgentRows } from '../config/agent-rows.js';
import { createStorage, decodeUtf8, jsonBytes, readSettings, readDisplay, type Storage } from '../config/storage.js';
import { readPreferences } from '../config/preferences.js';
import { loadFeature, loadNative, loadRuntime } from '../config/backend-preferences.js';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { OWNER, OWNER_FILE, SKILL, EXTERNAL, NATIVE, RUNTIME, AGENT_ROWS, VERSION, type InstallContext, type InstallOptions, type ChangeResult, type Host, type ModResult, type ModSpec } from './model.js';
import { BINDING_FILE, previousBinding, bindingRecord, hasOwnedUninstallBackup, skillOwned } from './ownership.js';
import { bundledFiles, renderSkill } from './resources.js';
import { setLegacyRows, settingsPlan } from './plan.js';
import { commandPreflight, integrate, settleDisabledAgentRowPlugin } from './mods.js';
import { commit, safeTarget, type Change } from './transaction.js';
import { administration } from '../recovery/service.js';
import { readProfiles } from '../rendering/configuration.js';
import { agentRowCapabilities, deactivateAgentRowRoute, planAgentRowInstall, readAgentRowRoute, type AgentRowInstallPlan } from './agent-row-route.js';
import { ownedLegacyLaunch, reviewedLegacyLaunch } from './agent-row-ownership.js';
import { owner } from './mod-ownership.js';
import { pending, refreshIntents, RecoveryRequired } from '../recovery/journal.js';
export const FIRST_INSTALL_ICONS = 'featured' as const;
export function installContext(configDir: string, launch: LaunchSpec, version: readonly number[] | null, io: Storage = createStorage(), host: (spec: ModSpec) => Host = () => new PluginHost(configDir)): InstallContext {
    return { configDir, launch, version, io, host };
}
interface PreparedFiles {
    changes: Change[];
    routing: AgentRowInstallPlan | null;
    legacyOwner: LaunchSpec | null;
    previousLegacy: unknown;
    plannedLegacy: unknown;
}
interface FileResult extends PreparedFiles { result: ChangeResult }

class AgentRowResourcesUnavailable extends Error {}

function agentRowPlan(context: InstallContext, settings: Record<string, unknown>, rows: boolean, options: InstallOptions, modUnavailable?: 'disabled' | 'failed'): AgentRowInstallPlan {
    const available = atLeast(context.version, AGENT_ROWS.minimum);
    // Read an ownership marker only to distinguish our previous capability suspension from a user's opt-out.
    const disabled = object(settings.enabledPlugins) && settings.enabledPlugins[AGENT_ROWS.plugin] === false;
    let modSuspended = false;
    if (available && disabled && rows && options.subagentRenderer !== 'legacy') {
        try { modSuspended = owner(context.configDir, AGENT_ROWS, context.io, true)?.suspended === true; }
        catch { /* A foreign or unverifiable marker cannot authorize enabling a disabled plugin. */ }
    }
    const pendingDisabled = refreshIntents(context.configDir).includes(AGENT_ROWS.name);
    const request = { preference: options.subagentRenderer, force: options.force,
        modUnavailable: modUnavailable ?? (pendingDisabled ? 'disabled' as const : undefined), modSuspended };
    try {
        return planAgentRowInstall(context, settings, rows, { ...request, resourceRevision() {
            try { return revision(bundledFiles(AGENT_ROWS).inventory); }
            catch (error) { throw new AgentRowResourcesUnavailable(String(error)); }
        } });
    } catch (error) {
        if (!(error instanceof AgentRowResourcesUnavailable)) throw error;
        return planAgentRowInstall(context, settings, rows, { ...request, modUnavailable: 'failed' });
    }
}

function routeNotice(plan: AgentRowInstallPlan) {
    return text('agent_rows.install.route', { mode: plan.mode, reason: text('agent_rows.reason.' + plan.reason) });
}

function prepare(context: InstallContext, options: InstallOptions, uninstall: boolean, preserveRowOptOut: boolean,
    reviewedLegacyRevision?: string | null): PreparedFiles {
    const { configDir, launch, version, io } = context, previous = previousBinding(configDir, io);
    safeTarget(configDir, join(configDir, 'settings.json'));
    const [settings, settingsRaw] = readSettings(configDir, io), [display, displayRaw] = readDisplay(configDir, io, uninstall);
    const external = !uninstall && (options.external ?? loadFeature(configDir, VERSION, io)), active = external && atLeast(version, [2, 1, 258]);
    const changes: Change[] = [];
    function add(name: string, desired: Buffer | null, privateMode = false, knownRaw?: Buffer | null): void {
        const path = join(configDir, name);
        safeTarget(configDir, path);
        const raw = knownRaw === undefined ? io.read(path) : knownRaw;
        const equal = raw === null ? desired === null : desired !== null && raw.equals(desired);
        const modeChanged = privateMode && raw !== null && process.platform !== 'win32' && (fs.statSync(path).mode & 0o777) !== 0o600;
        if (!equal || modeChanged)
            changes.push({ name, path, raw, desired });
    }
    if (active) {
        const collision = join(configDir, 'commands', EXTERNAL + '.md');
        try {
            fs.lstatSync(collision);
            fail('errors.installer.foreign_statusline_configure_command_rename_it_before');
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
    }
    const [library, profilesRaw] = uninstall ? [null, null] as const : readProfiles(configDir, io);
    const routing = uninstall ? null : agentRowPlan(context, settings, configuredAgentRows(display, library), options);
    if (routing?.unsupported && !options.finishDisabledRefresh)
        fail('agent_rows.install.unavailable', { preference: routing.preference, reason: text('agent_rows.reason.' + routing.reason) });
    let legacyOwner = routing ? routing.legacyOwner : ownedLegacyLaunch(context, settings.subagentStatusLine, readAgentRowRoute(configDir));
    if (reviewedLegacyRevision !== undefined && reviewedLegacyRevision !== revision(settings.subagentStatusLine ?? null))
        legacyOwner = null;
    const updated = settingsPlan(settings, { directory: configDir, launch, previous, force: options.force ?? false, fast: atLeast(version, [2, 1, 258]), external: active, subagentLifecycle: atLeast(version, [2, 1, 205]), legacyRows: routing?.legacy ?? 'remove', legacyOwner }, uninstall);
    if (!equalSettings(settings, updated))
        add('settings.json', jsonBytes(updated), false, settingsRaw);
    const menuLanguage = uninstall ? 'en' : readPreferences(configDir, io).ui_language;
    let hasOwnedSkill = false;
    for (const name of [SKILL, EXTERNAL]) {
        const base = 'skills/' + name, skill = join(configDir, base, 'SKILL.md'), ownerPath = join(configDir, base, OWNER_FILE);
        safeTarget(configDir, skill);
        safeTarget(configDir, ownerPath);
        const raw = io.read(skill), marker = io.read(ownerPath), owned = skillOwned(marker);
        hasOwnedSkill ||= owned;
        if (uninstall || name === EXTERNAL && !active) {
            if (owned) {
                add(base + '/SKILL.md', null, false, raw);
                add(base + '/' + OWNER_FILE, null, false, marker);
            }
        }
        else {
            if ((raw !== null || marker !== null) && !owned && !options.force)
                fail('errors.installer.an_unrelated_skill_already_exists_rerun_with', { SLASH_COMMAND_NAME: name });
            add(base + '/SKILL.md', renderSkill(launch, name === EXTERNAL, menuLanguage), false, raw);
            add(base + '/' + OWNER_FILE, jsonBytes({ owner: OWNER, schema_version: 1 }), false, marker);
        }
    }
    if (!uninstall) {
        const featurePath = join(configDir, FEATURE_FILENAME), featureRaw = io.read(featurePath);
        if (options.external !== undefined)
            add(FEATURE_FILENAME, jsonBytes({ schema_version: 1, experimental_slash_tui: options.external }), true, featureRaw);
        else if (featureRaw !== null)
            add(FEATURE_FILENAME, featureRaw, true, featureRaw);
        if (options.native !== undefined)
            add(NATIVE_FILENAME, jsonBytes({ schema_version: 1, native_editor: options.native }), true);
        if (displayRaw !== null) {
            const saved = storageDisplay(display);
            const originalSchema = (readJson(decodeUtf8(displayRaw)) as Record<string, unknown>).schema_version;
            if (!isSchema(originalSchema, SCHEMA_VERSION) && !isSchema(originalSchema, saved.schema_version))
                add(CONFIG_FILENAME, jsonBytes(saved), false, displayRaw);
        } else if (options.initializeDisplay !== false && !previous && !hasOwnedSkill && profilesRaw === null &&
            settings.statusLine == null && settings.subagentStatusLine == null && !hasOwnedUninstallBackup(configDir)) {
            // Existing and previously uninstalled users may have relied on the implicit legacy display.
            add(CONFIG_FILENAME, jsonBytes(storageDisplay({
                ...display, formatting: { ...display.formatting, icons: FIRST_INSTALL_ICONS },
            })), false, displayRaw);
        }
        const runtimeRaw = io.read(join(configDir, RUNTIME_FILENAME));
        if (runtimeRaw !== null || options.liveMetrics !== undefined || options.nativeTiming !== undefined)
            add(RUNTIME_FILENAME, jsonBytes(loadRuntime(configDir, io, options.liveMetrics, options.nativeTiming)), true, runtimeRaw);
        const intents = bindingRecord(configDir, io)?.refresh_disabled;
        add(BINDING_FILE, jsonBytes({ owner: OWNER, schema_version: 1, backend_version: VERSION, launch, ...(intents ? { refresh_disabled: intents } : {}) }));
    }
    else if (previous)
        add(BINDING_FILE, null);
    const routeChange = uninstall ? deactivateAgentRowRoute(configDir, preserveRowOptOut) : routing?.change;
    if (routeChange) changes.push(routeChange);
    return { changes, routing, legacyOwner, previousLegacy: settings.subagentStatusLine, plannedLegacy: updated.subagentStatusLine };
}
function changeFiles(context: InstallContext, options: InstallOptions, uninstall: boolean, preserveRowOptOut = false,
    reviewedLegacyRevision?: string | null): FileResult {
    const action = uninstall ? 'uninstall' : 'install', { configDir, io } = context;
    function run(): FileResult {
        if (!options.dryRun) options.beforeCommit?.();
        const prepared = prepare(context, options, uninstall, preserveRowOptOut, reviewedLegacyRevision), { changes } = prepared;
        const backupDir = options.dryRun ? null : commit(configDir, action, changes, io);
        if (!options.dryRun)
            for (const name of [SKILL, EXTERNAL]) {
                try {
                    fs.rmdirSync(join(configDir, 'skills', name));
                }
                catch { /* Owned files only; preserve unknown files. */ }
            }
        return { ...prepared, result: { action, changed: !!changes.length, settingsPath: join(configDir, 'settings.json'), backupDir, changedPaths: changes.map(change => change.path), messages: [], failed: false } };
    }
    return options.dryRun ? run() : io.lock(configDir, run);
}

function integrateAgentRows(context: InstallContext, plan: AgentRowInstallPlan): ModResult | null {
    if (!context.version || plan.mode === 'preserve' || plan.reason === 'mod-disabled' || plan.reason === 'mod-failed') return null;
    const { configDir } = context;
    const marked = fs.existsSync(join(configDir, AGENT_ROWS.name, OWNER_FILE));
    if (!plan.wantMod && !marked && !refreshIntents(configDir).includes(AGENT_ROWS.name)) return null;
    // An older host may lack the plugin-management commands. Suspend our existing plugin on disk.
    const suspend = marked && (!atLeast(context.version, AGENT_ROWS.minimum) || plan.reason === 'restricted');
    return integrate(context, AGENT_ROWS, plan.wantMod || suspend);
}

function settleAgentRowRefresh(context: InstallContext, dryRun: boolean, beforeCommit?: () => void): boolean {
    const { configDir, io } = context;
    if (!refreshIntents(configDir).includes(AGENT_ROWS.name)) return false;
    settleDisabledAgentRowPlugin(context, dryRun, () => io.lock(configDir, () => {
        beforeCommit?.();
        const [settings, raw] = readSettings(configDir, io), updated = { ...settings };
        const [display] = readDisplay(configDir, io), [profiles] = readProfiles(configDir, io);
        const plan = agentRowPlan(context, settings, configuredAgentRows(display, profiles), {}, 'disabled');
        const route = plan.reason === 'mod-disabled' && !plan.unsupported ? plan.change : deactivateAgentRowRoute(configDir, true);
        const changes = route ? [route] : [];
        const legacy = plan.legacy === 'keep' && route && agentRowCapabilities(context.version).legacy &&
            reviewedLegacyLaunch(settings.subagentStatusLine, readAgentRowRoute(configDir)) ? 'write' : plan.legacy;
        if (legacy !== 'write' || settings.subagentStatusLine == null || plan.legacyOwner)
            setLegacyRows(updated, { launch: context.launch, legacyOwner: plan.legacyOwner, force: false }, legacy);
        if (!equalSettings(settings, updated))
            changes.push({ name: 'settings.json', path: join(configDir, 'settings.json'), raw, desired: jsonBytes(updated) });
        commit(configDir, 'subagent-renderer-restore-disabled', changes, io);
    }));
    return !dryRun;
}

/** Normal recovery restores the opt-out even if a saved forced renderer is currently unavailable. */
export function restoreDisabledAgentRows(context: InstallContext, dryRun: boolean): void {
    try {
        administration(context, dryRun, tracked => settleAgentRowRefresh(tracked, dryRun));
    } catch (error) {
        if (error instanceof RecoveryRequired) throw error;
        throw new RecoveryRequired(error instanceof Error ? error.message : String(error));
    }
}

/** A failed candidate can change only the route it prepared. Keep newer or third-party decisions. */
function recoverAgentRowRoute(context: InstallContext, options: InstallOptions, prepared: FileResult, mod: ModResult): AgentRowInstallPlan {
    const route = prepared.routing!;
    const { configDir, io } = context;
    if (!route.wantMod || mod.active || pending(configDir).length) return route;
    return io.lock(configDir, () => {
        const currentRoute = readAgentRowRoute(configDir);
        if (currentRoute?.installationId !== route.installationId || route.mode === 'standby' && currentRoute?.mode === 'mod') return route;
        const [settings, raw] = readSettings(configDir, io), updated = { ...settings };
        const changes: Change[] = [];
        let selected = route;
        if (route.preference === 'auto') {
            const [display] = readDisplay(configDir, io), [profiles] = readProfiles(configDir, io);
            selected = agentRowPlan(context, settings, configuredAgentRows(display, profiles), options, mod.state === 'plugin-disabled' ? 'disabled' : 'failed');
            if (selected.change) changes.push(selected.change);
            setLegacyRows(updated, { launch: context.launch, legacyOwner: selected.legacyOwner, force: false }, selected.legacy);
        } else {
            // An explicitly forced destination never silently changes into a fallback preference.
            const change = route.change;
            if (change) {
                const current = io.read(change.path);
                if (!current?.equals(change.desired ?? Buffer.alloc(0))) return route;
                changes.push({ ...change, raw: current, desired: change.raw });
            }
            if (equalSettings(settings.subagentStatusLine, prepared.plannedLegacy)) {
                if (prepared.previousLegacy === undefined) delete updated.subagentStatusLine;
                else updated.subagentStatusLine = prepared.previousLegacy;
            }
        }
        if (!equalSettings(settings, updated))
            changes.push({ name: 'settings.json', path: join(configDir, 'settings.json'), raw, desired: jsonBytes(updated) });
        const backup = commit(configDir, 'subagent-renderer-fallback', changes, io);
        if (backup) {
            prepared.result.backupDir ??= backup;
            prepared.result.changedPaths = [...new Set([...prepared.result.changedPaths, ...changes.map(change => change.path)])];
            prepared.result.changed = true;
        }
        return selected;
    });
}

function installImpl(context: InstallContext, options: InstallOptions): ChangeResult {
    const { configDir, version, io } = context;
    const requested = loadNative(configDir, options.native, VERSION, io), modes = loadRuntime(configDir, io, options.liveMetrics, options.nativeTiming), runtime = modes.native_timing || modes.live_metrics || automaticRequested(configDir);
    const external = options.external ?? loadFeature(configDir, VERSION, io), compatible = atLeast(version, NATIVE.minimum);
    if (requested && compatible)
        commandPreflight(configDir, NATIVE);
    const externalMessage = text(!external ? 'install.external_disabled' : atLeast(version, [2, 1, 258]) ? 'install.external_enabled' : 'install.external_suspended', { fallback: text('install.external_fallback') });
    const restored = !options.dryRun && settleAgentRowRefresh(context, false, options.beforeCommit);
    const prepared = changeFiles(context, restored ? { ...options, beforeCommit: undefined } : options, false), { result, routing } = prepared;
    const initialDisplay = prepared.changes.some(change => change.name === CONFIG_FILENAME && change.raw === null)
        ? [text(options.dryRun ? 'install.initial_icons_planned' : 'install.initial_icons_saved')] : [];
    if (restored) result.changed = true;
    if (options.dryRun)
        return { ...result, nativeState: requested ? compatible ? 'requested' : 'suspended' : 'disabled', messages: [...initialDisplay, externalMessage, routeNotice(routing!), 'Plugin operations are not executed by dry-run.'] };
    const native = integrate(context, NATIVE, requested), live = integrate(context, RUNTIME, runtime);
    const agent = integrateAgentRows(context, routing!);
    const selected = agent ? recoverAgentRowRoute(context, options, prepared, agent) : routing!;
    const agentFailed = selected.reason === 'mod-failed' || agent?.state === 'blocked' || Boolean(routing!.wantMod && selected.preference === 'mod' && !agent?.active);
    const routeMessage = agentFailed && selected.preference === 'mod'
        ? text('agent_rows.install.unavailable', { preference: selected.preference, reason: text('agent_rows.reason.mod-failed') }) : routeNotice(selected);
    return { ...result, changed: result.changed || native.changed || live.changed || Boolean(agent?.changed), nativeState: native.state,
        messages: [...initialDisplay, externalMessage, ...native.messages, ...live.messages, ...(agent?.messages ?? []), routeMessage],
        failed: native.state === 'blocked' || live.state === 'blocked' || agentFailed || options.native === true && !native.active && !(native.state === 'suspended' && !compatible) || (options.liveMetrics === true || options.nativeTiming === true) && !live.active && live.state !== 'suspended' };
}
function uninstallImpl(context: InstallContext, options: InstallOptions): ChangeResult {
    const { configDir, io } = context;
    function review() {
        const [settings] = readSettings(configDir, io);
        const plugins = settings.enabledPlugins;
        const disabled = object(plugins) && Object.hasOwn(plugins, AGENT_ROWS.plugin) && plugins[AGENT_ROWS.plugin] !== true;
        const marker = disabled ? owner(configDir, AGENT_ROWS, io, true) : null;
        const preserveOptOut = Boolean(marker && !marker.suspended) || refreshIntents(configDir).includes(AGENT_ROWS.name);
        return { preserveOptOut, ...changeFiles(context, { ...options, dryRun: true }, true, preserveOptOut) };
    }
    const { preserveOptOut, result: planned, legacyOwner, previousLegacy } = options.dryRun ? review() : io.lock(configDir, review);
    if (options.dryRun)
        return planned;
    const mods: ModResult[] = [];
    for (const spec of [AGENT_ROWS, RUNTIME, NATIVE]) {
        const mod = integrate(context, spec, false, true);
        mods.push(mod);
        if (mod.state === 'blocked')
            return { ...planned, changed: mods.some(item => item.changed), changedPaths: [], messages: mods.flatMap(item => item.messages), failed: true };
    }
    // The official uninstaller can rewrite settings. Recheck the callback under
    // the file lock without granting ownership to a value that was foreign at review.
    const reviewedLegacyRevision = legacyOwner ? revision(previousLegacy) : null;
    const { result } = changeFiles(context, options, true, preserveOptOut, reviewedLegacyRevision);
    return { ...result, changed: result.changed || mods.some(item => item.changed), nativeState: mods.at(-1)!.state, messages: mods.reverse().flatMap(item => item.messages) };
}
export function install(context: InstallContext, options: InstallOptions = {}): ChangeResult {
    // Validation precedes even the administration lock file on invalid input.
    if (options.subagentRenderer === undefined && refreshIntents(context.configDir).includes(AGENT_ROWS.name))
        options = { ...options, finishDisabledRefresh: true };
    if (!options.dryRun) installImpl(context, { ...options, dryRun: true });
    return administration(context, options.dryRun ?? false, tracked => installImpl(tracked, options));
}
export function uninstall(context: InstallContext, options: InstallOptions = {}): ChangeResult {
    if (!options.dryRun) uninstallImpl(context, { ...options, dryRun: true });
    return administration(context, options.dryRun ?? false, tracked => uninstallImpl(tracked, options));
}
