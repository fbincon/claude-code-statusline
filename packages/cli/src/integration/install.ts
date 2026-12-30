import * as fs from 'node:fs';
import { join } from 'node:path';
import { PluginHost } from '@fbincon/statusline-platform/plugin-host';
import { inspectOwnedFile } from '@fbincon/statusline-platform/file-access';
import { revision } from '@fbincon/statusline-platform/hash';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { readJson } from '@fbincon/statusline-core/json-read';
import { CONFIG_FILENAME, SCHEMA_VERSION, isSchema, storageDisplay } from '@fbincon/statusline-core/config/display';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError, fail, object } from '@fbincon/statusline-core/config/validation';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { atLeast } from '../config/service.js';
import { configuredAgentRows } from '../config/agent-rows.js';
import { createStorage, decodeUtf8, jsonBytes, readSettings, readDisplaySnapshot, type Storage } from '../config/storage.js';
import { readPreferences } from '../config/preferences.js';
import { ensureLayout, layoutPath, withInstallationLayout } from '../config/layout.js';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import { OWNER, OWNER_FILE, SKILL, EXTERNAL, NATIVE, RUNTIME, AGENT_ROWS, HOST_PLUGINS, MANAGED_MODS, VERSION,
    type InstallContext, type InstallOptions, type InstallReview, type ChangeResult, type Host, type ModResult, type ModSpec } from './model.js';
import { BINDING_FILE, previousBinding, bindingRecord, hasOwnedUninstallBackup, skillOwned } from './ownership.js';
import { bundledFiles, renderSkill } from './resources.js';
import { setLegacyRows, settingsPlan } from './plan.js';
import { integrate, settleDisabledAgentRowPlugin } from './mods.js';
import { commit, safeTarget, type Change } from './transaction.js';
import { administration } from '../recovery/service.js';
import { readProfiles } from '../rendering/configuration.js';
import { agentRowCapabilities, deactivateAgentRowRoute, planAgentRowInstall, readAgentRowRoute, type AgentRowInstallPlan } from './agent-row-route.js';
import { ownedLegacyLaunch, reviewedLegacyLaunch } from './agent-row-ownership.js';
import { owner } from './mod-ownership.js';
import { pending, refreshIntents, RecoveryRequired } from '../recovery/journal.js';
import { planInstallationPreferences, type InstallPreferencePlan } from './install-preferences.js';
import { readPluginPreferences, mergePluginChoices, settingsPluginChoice } from './plugin-preferences.js';
import { assertInstallReview, buildInstallReview } from './install-review.js';
import { agentRowPluginRequest } from './plugin-review.js';
import { reviewPackageBinding, withPackageBinding } from '../management/prefix-integration.js';
import { planStatusLineDisconnection, planStatusLineTakeover, type StatusLineTakeoverPlan } from './statusline-takeover.js';
export const FIRST_INSTALL_ICONS = 'featured' as const;
export function installContext(configDir: string, launch: LaunchSpec, version: readonly number[] | null, io: Storage = createStorage(), host: (spec: ModSpec) => Host = () => new PluginHost(configDir)): InstallContext {
    return { configDir, launch, version, io, host };
}
interface PreparedFiles {
    changes: Change[];
    preferences: InstallPreferencePlan | null;
    routing: AgentRowInstallPlan | null;
    legacyOwner: LaunchSpec | null;
    previousLegacy: unknown;
    plannedLegacy: unknown;
    settings: Record<string, unknown>;
    updatedSettings: Record<string, unknown>;
    disabled: ReadonlySet<string>;
    pluginChoice: Change | null;
    statusLineTakeover: StatusLineTakeoverPlan;
}
interface FileResult extends PreparedFiles { result: ChangeResult }

class AgentRowResourcesUnavailable extends Error {}

function explicitlyEnable(options: InstallOptions, spec: ModSpec): boolean {
    return options.enablePlugins?.some(name => HOST_PLUGINS[name].name === spec.name) ?? false;
}

function agentRowPlan(context: InstallContext, settings: Record<string, unknown>, rows: boolean, options: InstallOptions,
    modUnavailable?: 'disabled' | 'failed', reviewedDisabled?: boolean): AgentRowInstallPlan {
    const available = atLeast(context.version, AGENT_ROWS.minimum);
    // Read an ownership marker only to distinguish our previous capability suspension from a user's opt-out.
    const disabled = object(settings.enabledPlugins) && settings.enabledPlugins[AGENT_ROWS.plugin] === false;
    let modSuspended = false;
    if (available && disabled && rows && options.subagentRenderer !== 'legacy') {
        try { modSuspended = owner(context.configDir, AGENT_ROWS, context.io, true)?.suspended === true; }
        catch { /* A foreign or unverifiable marker cannot authorize enabling a disabled plugin. */ }
    }
    const pendingDisabled = refreshIntents(context.configDir).includes(AGENT_ROWS.name);
    const saved = reviewedDisabled ?? readPluginPreferences(context).disabled.has(AGENT_ROWS.name);
    const enable = explicitlyEnable(options, AGENT_ROWS);
    const selected = enable ? { ...settings, enabledPlugins: {
        ...(object(settings.enabledPlugins) ? settings.enabledPlugins : {}), [AGENT_ROWS.plugin]: true,
    } } : settings;
    const preference = options.subagentRenderer ?? (enable ? readAgentRowRoute(context.configDir)?.preference ?? 'auto' : undefined);
    const request = { preference, force: options.force,
        modUnavailable: modUnavailable ?? (pendingDisabled || saved && !enable ? 'disabled' as const : undefined), modSuspended };
    try {
        return planAgentRowInstall(context, selected, rows, { ...request, resourceRevision() {
            try { return revision(bundledFiles(AGENT_ROWS).inventory); }
            catch (error) { throw new AgentRowResourcesUnavailable(String(error)); }
        } });
    } catch (error) {
        if (!(error instanceof AgentRowResourcesUnavailable)) throw error;
        return planAgentRowInstall(context, selected, rows, { ...request, modUnavailable: 'failed' });
    }
}

function routeNotice(plan: AgentRowInstallPlan) {
    return text('agent_rows.install.route', { mode: plan.mode, reason: text('agent_rows.reason.' + plan.reason) });
}

function prepare(context: InstallContext, options: InstallOptions, uninstall: boolean,
    reviewedLegacyRevision?: string | null, displayCandidate?: DisplayDraft): PreparedFiles {
    const preferences = uninstall ? null : planInstallationPreferences(context, options);
    const { configDir, launch, version, io } = context, previous = previousBinding(configDir, io);
    safeTarget(configDir, join(configDir, 'settings.json'));
    const [settings, settingsRaw] = readSettings(configDir, io), [storedDisplay, displayRaw] = readDisplaySnapshot(configDir, io, uninstall);
    const display = displayCandidate ?? storedDisplay;
    const saved = readPluginPreferences(context), disabled = new Set(saved.disabled), refreshing = refreshIntents(configDir);
    const observations = new Map<string, boolean>();
    for (const spec of MANAGED_MODS) {
        if (explicitlyEnable(options, spec)) {
            if (refreshing.includes(spec.name))
                throw new ConfigError('install.review.enable_plugin_pending', { plugin: spec.plugin }, 'configuration_conflict');
            observations.set(spec.name, false);
            continue;
        }
        if (refreshing.includes(spec.name)) {
            observations.set(spec.name, true);
            continue;
        }
        const choice = settingsPluginChoice(settings, spec);
        if (choice !== undefined) try {
            const marker = owner(configDir, spec, io, true);
            if (marker && !marker.suspended) observations.set(spec.name, choice);
        } catch { /* An unverified marker cannot change a recorded choice. */ }
    }
    for (const [name, optedOut] of observations) {
        if (optedOut) disabled.add(name);
        else disabled.delete(name);
    }
    const pluginChoice = mergePluginChoices(context, observations, saved);
    const active = preferences?.external === true && atLeast(version, [2, 1, 258]);
    const changes: Change[] = [];
    function add(name: string, desired: Buffer | null, knownRaw?: Buffer | null, reviewed?: Change['reviewed']): void {
        const path = layoutPath(configDir, name);
        safeTarget(configDir, path);
        const raw = knownRaw === undefined ? io.read(path) : knownRaw;
        const equal = raw === null ? desired === null : desired !== null && raw.equals(desired);
        if (!equal)
            changes.push({ name, path, raw, desired, ...(reviewed ? { reviewed } : {}) });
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
    const routing = uninstall ? null : agentRowPlan(context, settings, configuredAgentRows(display, library), options,
        undefined, disabled.has(AGENT_ROWS.name));
    const preserveHostChoice = routing?.reason === 'mod-disabled' && options.subagentRenderer === undefined;
    if (routing?.unsupported && !options.finishDisabledRefresh && !preserveHostChoice)
        fail('agent_rows.install.unavailable', { preference: routing.preference, reason: text('agent_rows.reason.' + routing.reason) });
    let legacyOwner = routing ? routing.legacyOwner : ownedLegacyLaunch(context, settings.subagentStatusLine, readAgentRowRoute(configDir));
    if (reviewedLegacyRevision !== undefined && reviewedLegacyRevision !== revision(settings.subagentStatusLine ?? null))
        legacyOwner = null;
    const updated = settingsPlan(settings, { directory: configDir, launch, previous, force: options.force ?? false, fast: atLeast(version, [2, 1, 258]), external: active, subagentLifecycle: atLeast(version, [2, 1, 205]), legacyRows: routing?.legacy ?? 'remove', legacyOwner }, uninstall);
    const statusLineTakeover = uninstall
        ? planStatusLineDisconnection(context, settings, settingsRaw, options.restoreStatusLine === true)
        : planStatusLineTakeover(context, settings, settingsRaw, updated, options.force === true, previous);
    let reviewedSettings: Change['reviewed'];
    if (statusLineTakeover.restore) {
        updated.statusLine = statusLineTakeover.restore.value;
        const observed = inspectOwnedFile(join(configDir, 'settings.json'), FILE_RULES.settings.maxBytes);
        if (!observed) throw new ConfigError('install.takeover.conflict', {}, 'configuration_conflict');
        reviewedSettings = observed;
    }
    if (!equalSettings(settings, updated))
        add('settings.json', jsonBytes(updated), settingsRaw, reviewedSettings);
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
                add(base + '/SKILL.md', null, raw);
                add(base + '/' + OWNER_FILE, null, marker);
            }
        }
        else {
            if ((raw !== null || marker !== null) && !owned && !options.force)
                fail('errors.installer.an_unrelated_skill_already_exists_rerun_with', { SLASH_COMMAND_NAME: name });
            add(base + '/SKILL.md', renderSkill(launch, name === EXTERNAL, menuLanguage), raw);
            add(base + '/' + OWNER_FILE, jsonBytes({ owner: OWNER, schema_version: 1 }), marker);
        }
    }
    if (preferences) {
        changes.push(...preferences.changes);
        if (displayRaw !== null) {
            const saved = storageDisplay(display);
            const originalSchema = (readJson(decodeUtf8(displayRaw)) as Record<string, unknown>).schema_version;
            if (!isSchema(originalSchema, SCHEMA_VERSION) && !isSchema(originalSchema, saved.schema_version))
                add(CONFIG_FILENAME, jsonBytes(saved), displayRaw);
        } else if (options.initializeDisplay !== false && !previous && !hasOwnedSkill && profilesRaw === null &&
            settings.statusLine == null && settings.subagentStatusLine == null && !hasOwnedUninstallBackup(configDir)) {
            // Existing and previously uninstalled users may have relied on the implicit legacy display.
            add(CONFIG_FILENAME, jsonBytes(storageDisplay({
                ...display, formatting: { ...display.formatting, icons: FIRST_INSTALL_ICONS },
            })), displayRaw);
        }
        const intents = bindingRecord(configDir, io)?.refresh_disabled;
        add(BINDING_FILE, jsonBytes({ owner: OWNER, schema_version: 1, backend_version: VERSION, launch, ...(intents ? { refresh_disabled: intents } : {}) }));
    }
    else if (previous)
        add(BINDING_FILE, null);
    const routeChange = uninstall || routing?.unsupported && preserveHostChoice
        ? deactivateAgentRowRoute(configDir, disabled.has(AGENT_ROWS.name) || preserveHostChoice) : routing?.change;
    if (routeChange) changes.push(routeChange);
    if (pluginChoice) changes.push(pluginChoice);
    if (statusLineTakeover.change) changes.push(statusLineTakeover.change);
    return { changes, preferences, routing, legacyOwner, previousLegacy: settings.subagentStatusLine,
        plannedLegacy: updated.subagentStatusLine, settings, updatedSettings: updated, disabled, pluginChoice,
        statusLineTakeover };
}

function reviewFiles(context: InstallContext, options: InstallOptions, uninstall: boolean, display?: DisplayDraft) {
    const prepared = prepare(context, options, uninstall, undefined, display);
    return { prepared, review: buildInstallReview(context, options, prepared) };
}
function changeFiles(context: InstallContext, options: InstallOptions, uninstall: boolean,
    review: InstallReview, verify: boolean, reviewedLegacyRevision?: string | null): FileResult {
    const action = uninstall ? 'uninstall' : 'install', { configDir, io } = context;
    function run(): FileResult {
        if (verify && !options.dryRun) options.beforeCommit?.();
        const prepared = prepare(context, options, uninstall, reviewedLegacyRevision), { changes } = prepared;
        if (verify) assertInstallReview(buildInstallReview(context, options, prepared), review.revision);
        if (options.restoreStatusLine && (!review.statusLineRestoration ||
            prepared.statusLineTakeover.restore?.review.revision !== review.statusLineRestoration.revision))
            throw new ConfigError('install.takeover.conflict', {}, 'configuration_conflict');
        const evidence = prepared.statusLineTakeover.evidence;
        const backupDir = commit(configDir, action, changes, io, true, evidence ? { statusline_takeover: evidence } : undefined);
        for (const name of [SKILL, EXTERNAL]) {
            try { fs.rmdirSync(join(configDir, 'skills', name)); }
            catch { /* Owned files only; preserve unknown files. */ }
        }
        return { ...prepared, result: { action, changed: !!changes.length, settingsPath: join(configDir, 'settings.json'), backupDir,
            changedPaths: changes.map(change => change.path), review, messages: [], failed: false, pluginStages: [] } };
    }
    return io.lock(configDir, run);
}

function integrateAgentRows(context: InstallContext, plan: AgentRowInstallPlan, options: InstallOptions): ModResult | null {
    const request = agentRowPluginRequest(context, plan);
    return request.skip ? null : integrate(context, AGENT_ROWS, request.active, false, undefined, explicitlyEnable(options, AGENT_ROWS));
}

function settleAgentRowRefresh(context: InstallContext, dryRun: boolean, beforeCommit?: () => void): boolean {
    const { configDir, io } = context;
    if (!refreshIntents(configDir).includes(AGENT_ROWS.name)) return false;
    settleDisabledAgentRowPlugin(context, dryRun, () => io.lock(configDir, () => {
        beforeCommit?.();
        const [settings, raw] = readSettings(configDir, io), updated = { ...settings };
        const [display] = readDisplaySnapshot(configDir, io), [profiles] = readProfiles(configDir, io);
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
            const [display] = readDisplaySnapshot(configDir, io), [profiles] = readProfiles(configDir, io);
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

function installImpl(context: InstallContext, options: InstallOptions, reviewed: InstallReview): ChangeResult {
    const { configDir, version, io } = context;
    let restored = false;
    if (refreshIntents(configDir).includes(AGENT_ROWS.name)) {
        io.lock(configDir, () => {
            options.beforeCommit?.();
            assertInstallReview(reviewFiles(context, options, false).review, reviewed.revision);
        });
        restored = settleAgentRowRefresh(context, false, () => {
            planInstallationPreferences(context, options);
        });
    }
    const next = restored ? reviewFiles(context, options, false).review : reviewed;
    const prepared = changeFiles(context, restored ? { ...options, beforeCommit: undefined } : options, false, next, true);
    const { result, routing } = prepared, { native: requested, external, runtime } = prepared.preferences!;
    const compatible = atLeast(version, NATIVE.minimum);
    const externalMessage = text(!external ? 'install.external_disabled' : atLeast(version, [2, 1, 258]) ? 'install.external_enabled' : 'install.external_suspended', { fallback: text('install.external_fallback') });
    const initialDisplay = prepared.changes.some(change => change.name === CONFIG_FILENAME && change.raw === null)
        ? [text('install.initial_icons_saved')] : [];
    const takeover = prepared.statusLineTakeover.evidence ? [text('install.takeover.captured')] : [];
    if (restored) result.changed = true;
    const native = integrate(context, NATIVE, requested, false, undefined, explicitlyEnable(options, NATIVE));
    const live = pending(configDir).length ? null : integrate(context, RUNTIME, runtime, false, undefined, explicitlyEnable(options, RUNTIME));
    const agent = pending(configDir).length ? null : integrateAgentRows(context, routing!, options);
    const selected = agent ? recoverAgentRowRoute(context, options, prepared, agent) : routing!;
    const agentFailed = selected.reason === 'mod-failed' || agent?.state === 'blocked' || Boolean(routing!.wantMod && selected.preference === 'mod' && !agent?.active);
    const routeMessage = agentFailed && selected.preference === 'mod'
        ? text('agent_rows.install.unavailable', { preference: selected.preference, reason: text('agent_rows.reason.mod-failed') }) : routeNotice(selected);
    return { ...result, review: reviewed, changed: result.changed || native.changed || Boolean(live?.changed) || Boolean(agent?.changed), nativeState: native.state,
        messages: [...initialDisplay, ...takeover, externalMessage, ...native.messages, ...(live?.messages ?? []), ...(agent?.messages ?? []), routeMessage],
        pluginStages: [pluginStage(NATIVE, native), pluginStage(RUNTIME, live), pluginStage(AGENT_ROWS, agent)],
        failed: native.state === 'blocked' || live?.state === 'blocked' || agentFailed ||
            options.native === true && !native.active && native.state !== 'plugin-disabled' && !(native.state === 'suspended' && !compatible) ||
            (options.liveMetrics === true || options.nativeTiming === true) && !!live && !live.active &&
                live.state !== 'suspended' && live.state !== 'plugin-disabled' };
}
function pluginStage(spec: ModSpec, result: ModResult | null): ChangeResult['pluginStages'][number] {
    return { plugin: spec.plugin, state: result?.state ?? 'skipped', changed: result?.changed ?? false,
        completed: result?.completed ?? [] };
}

function uninstallImpl(context: InstallContext, options: InstallOptions, reviewed: InstallReview): ChangeResult {
    const { configDir, io } = context;
    const { prepared, choicesBackup } = io.lock(configDir, () => {
        options.beforeCommit?.();
        const plan = reviewFiles(context, options, true);
        assertInstallReview(plan.review, reviewed.revision);
        const choice = plan.prepared.pluginChoice;
        const backup = choice ? commit(configDir, 'host-plugin-preferences', [choice], io) : null;
        return { prepared: plan.prepared, choicesBackup: backup };
    });
    const mods: ModResult[] = [];
    const order = [AGENT_ROWS, RUNTIME, NATIVE];
    const incomplete = (notice?: ReturnType<typeof text>): ChangeResult => ({
        action: 'uninstall', settingsPath: join(configDir, 'settings.json'), backupDir: choicesBackup,
        review: reviewed, changed: choicesBackup !== null || mods.some(item => item.changed),
        changedPaths: prepared.pluginChoice ? [prepared.pluginChoice.path] : [],
        messages: [...mods.flatMap(item => item.messages), ...(notice ? [notice] : [])], failed: true,
        pluginStages: order.map((item, index) => pluginStage(item, mods[index] ?? null)),
    });
    for (const spec of order) {
        const mod = integrate(context, spec, false, true);
        mods.push(mod);
        if (mod.state === 'blocked') return incomplete();
    }
    // The official uninstaller can rewrite settings. Recheck the callback under
    // the file lock without granting ownership to a value that was foreign at review.
    const reviewedLegacyRevision = prepared.legacyOwner ? revision(prepared.previousLegacy) : null;
    let result: ChangeResult;
    try { ({ result } = changeFiles(context, options, true, reviewed, false, reviewedLegacyRevision)); }
    catch (error) {
        if (options.restoreStatusLine && error instanceof ConfigError && error.code === 'configuration_conflict') {
            const known = error.key.startsWith('install.takeover.');
            return incomplete(known ? text(error.key, error.params) : text('install.takeover.conflict'));
        }
        throw error;
    }
    const pluginStages = order.map((item, index) => pluginStage(item, mods[index]!));
    const nativeState = mods.at(-1)!.state;
    const messages = mods.reverse().flatMap(item => item.messages);
    if (options.restoreStatusLine) messages.push(text('install.takeover.restored'));
    return { ...result, changed: result.changed || choicesBackup !== null || mods.some(item => item.changed),
        backupDir: result.backupDir ?? choicesBackup,
        changedPaths: [...new Set([...result.changedPaths, ...(prepared.pluginChoice ? [prepared.pluginChoice.path] : [])])],
        nativeState, messages, pluginStages };
}

function preview(context: InstallContext, review: InstallReview, prepared: PreparedFiles): ChangeResult {
    const { preferences, routing, changes } = prepared, { configDir, version } = context;
    const messages = [];
    if (preferences) {
        if (changes.some(change => change.name === CONFIG_FILENAME && change.raw === null))
            messages.push(text('install.initial_icons_planned'));
        messages.push(text(!preferences.external ? 'install.external_disabled' :
            atLeast(version, [2, 1, 258]) ? 'install.external_enabled' : 'install.external_suspended',
        { fallback: text('install.external_fallback') }), routeNotice(routing!));
    }
    return {
        action: preferences ? 'install' : 'uninstall', settingsPath: join(configDir, 'settings.json'), backupDir: null,
        review, changedPaths: review.files.map(file => file.path), changed: review.files.length > 0,
        nativeState: preferences?.native ? atLeast(version, NATIVE.minimum) ? 'requested' : 'suspended' : 'disabled',
        messages, failed: false, pluginStages: [],
    };
}

/** The wizard commits the proposed display separately. This preview shows the integration it would then request. */
export function reviewSetupIntegration(context: InstallContext, display: DisplayDraft): ChangeResult {
    return withInstallationLayout(context.configDir, () => administration(context, true, () => {
        const { review, prepared } = reviewFiles(context, { initializeDisplay: false }, false, display);
        return preview(context, review, prepared);
    }));
}

export function install(context: InstallContext, options: InstallOptions = {}): ChangeResult {
    const binding = options.dryRun ? null : reviewPackageBinding(context.launch);
    return withInstallationLayout(context.configDir, () => {
        if (options.subagentRenderer === undefined && refreshIntents(context.configDir).includes(AGENT_ROWS.name))
            options = { ...options, finishDisabledRefresh: true };
        const { review, prepared } = administration(context, true, () => reviewFiles(context, options, false));
        assertInstallReview(review, options.expectedRevision);
        if (options.dryRun) return preview(context, review, prepared);
        if (review.packageReviewRequired && !options.expectedRevision)
            throw new ConfigError('package.reason_install_build_review', {}, 'configuration_conflict');
        return withPackageBinding(binding, context.configDir, indexed => {
            // The package scope is protected before claiming the root or
            // acquiring any of its writer locks.
            ensureLayout(context.configDir);
            const result = administration(context, false, tracked => installImpl(tracked, options, review));
            const records = review.files.filter(file => file.owner === 'installation' &&
                (indexed || file.path === join(context.configDir, FILE_RULES.layout.path)));
            if (records.length) {
                result.changed = true;
                result.changedPaths.push(...records.map(file => file.path));
            }
            if (!indexed) result.messages.push(text('install.review.index_unverified'));
            return result;
        });
    });
}
export function uninstall(context: InstallContext, options: InstallOptions = {}): ChangeResult {
    if (options.restoreStatusLine && Boolean(options.dryRun) === Boolean(options.expectedRevision))
        throw new ConfigError('install.takeover.arguments', {}, 'invalid_request');
    const { review, prepared } = administration(context, true, () => reviewFiles(context, options, true));
    assertInstallReview(review, options.expectedRevision);
    if (options.dryRun) return preview(context, review, prepared);
    return administration(context, false, tracked => uninstallImpl(tracked, options, review));
}
