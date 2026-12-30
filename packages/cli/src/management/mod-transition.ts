/** Refresh owned Mod bytes with the newer ownership reader before an older installer runs. */
import { join } from 'node:path';
import { lstatSync } from 'node:fs';
import { bundledModProtocols, compatibility, compareVersions } from '@fbincon/statusline-core/management/compatibility';
import { PACKAGE_NAME, VERSION } from '@fbincon/statusline-core/release';
import { EDITOR_SHORTCUTS_FILENAME, PROTOCOL_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { object } from '@fbincon/statusline-core/config/validation';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { readPackageManifest } from '@fbincon/statusline-platform/npm';
import { readJson } from '@fbincon/statusline-core/json-read';
import { legacyName } from '@fbincon/statusline-core/config/file-rules';
import { revision } from '@fbincon/statusline-platform/hash';
import type { PackageIntegrationProgress, PackageIntegrationReview } from '@fbincon/statusline-core/contracts/ui';
import { agentRowCapabilities } from '@fbincon/statusline-core/integration/agent-row-capabilities';
import { commandFor, normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import { isLinkOrReparse } from '@fbincon/statusline-platform/files';
import { AGENT_ROWS, MANAGED_MODS, NATIVE, RUNTIME, OWNER_FILE, type Host, type InstallContext, type ModSpec } from '../integration/model.js';
import { owner, registered, cacheOwned, type Marker, type Snapshot } from '../integration/mod-ownership.js';
import { bundledFiles, digest, type Bundle } from '../integration/resources.js';
import { integrate, planModRemoval, planModSource } from '../integration/mods.js';
import { readPluginPreferences, settingsPluginChoice } from '../integration/plugin-preferences.js';
import { currentPluginAuthority, EVIDENCE_OPTION, evidenceSupported } from '../integration/plugin-evidence.js';
import { modFailureDetail } from '../integration/mod-diagnostic.js';
import { BINDING_FILE } from '../integration/ownership.js';
import { deactivateAgentRowRoute, readAgentRowRoute } from '../integration/agent-row-state.js';
import { reviewedLegacyLaunch } from '../integration/agent-row-ownership.js';
import { commit, type Change } from '../integration/transaction.js';
import { administration } from '../recovery/service.js';
import { hash, refreshIntents } from '../recovery/journal.js';
import { resolveNativeEditorEnabled, loadRuntime } from '../config/backend-preferences.js';
import { jsonBytes, readDisplaySnapshot, readSettings } from '../config/storage.js';
import { configuredAgentRows } from '../config/agent-rows.js';
import { readProfiles } from '../rendering/configuration.js';
import { automaticRequested } from '../sources/automatic-state.js';
import { atLeast } from '../config/service.js';
import { assertLayoutWritable, layoutPath, layoutRecord } from '../config/layout.js';
import { migrationInventory } from '../migration/plugin-inventory.js';
import { assertConfiguration, configurationBytes, packageConfigurationBytes, configurationHashes, packageLayoutCompatible, type ConfigHashes } from './configuration.js';
import { mayReplaceOrEnablePlugin } from './plugin-command.js';

interface Transition {
    spec: ModSpec;
    bundle?: Bundle;
    requested: boolean;
    disabled: boolean;
    files: Change[];
}
interface AgentRowRetirement {
    changes: Change[];
    transition?: Transition;
    inventory?: { marker: Marker; market: boolean; registration: unknown[] | null; disabled: boolean };
}
interface DisabledRuntimeReview {
    marker: Marker;
    registration: NonNullable<ReturnType<typeof registration>>;
    cache: Snapshot;
}

function ownedRows(context: InstallContext, recorded: boolean) {
    const root = layoutPath(context.configDir, AGENT_ROWS.name);
    // An older installation may share its configuration with an unrelated
    // directory of this name. Only a registration we recorded or an ownership
    // marker gives this transition a reason to inspect it.
    if (!recorded) {
        const parent = lstatSync(root, { throwIfNoEntry: false });
        if (!parent?.isDirectory() || isLinkOrReparse(root) || !lstatSync(join(root, OWNER_FILE), { throwIfNoEntry: false })) return null;
    }
    return owner(context.configDir, AGENT_ROWS, context.io, true);
}

/** Revoke the current Mod's authority before detaching its marketplace. An old
 * target can already serve its command throughout the rest of the transaction. */
function retireAgentRows(context: InstallContext, intents: string[]): AgentRowRetirement {
    const { configDir, io } = context;
    const route = readAgentRowRoute(configDir);
    const intent = intents.includes(AGENT_ROWS.name);
    const marker = ownedRows(context, !!route?.installationId || intent);
    if (!marker && !route && !intent) return { changes: [] };
    const [settings, raw] = readSettings(configDir, io);
    let disabled = intent || readPluginPreferences(context).disabled.has(AGENT_ROWS.name);
    let inventory: AgentRowRetirement['inventory'];
    if (marker) {
        const [markets, plugins] = migrationInventory(configDir, settings);
        const [market, row] = registered(configDir, AGENT_ROWS, markets, plugins, marker);
        if (row) cacheOwned(configDir, AGENT_ROWS, row, marker, io);
        disabled ||= rowDisabled(marker, settings, row);
        inventory = { marker, market, registration: registration(row), disabled };
    }
    const changes: Change[] = [];
    const retirement = deactivateAgentRowRoute(configDir, disabled);
    if (retirement) changes.push(retirement);
    const reviewed = reviewedLegacyLaunch(settings.subagentStatusLine, route);
    if ((marker || route?.installationId) && settings.disableAllHooks !== true && agentRowCapabilities(context.version).legacy &&
        (reviewed || settings.subagentStatusLine == null && configuredAgentRows(readDisplaySnapshot(configDir, io)[0], readProfiles(configDir, io)[0]))) {
        const callback = { type: 'command', command: commandFor(context.launch, 'render-subagents') };
        if (!equalSettings(settings.subagentStatusLine, callback))
            changes.push({ name: 'settings.json', path: join(configDir, 'settings.json'), raw, desired: jsonBytes({ ...settings, subagentStatusLine: callback }) });
    }
    return { changes, inventory, transition: marker || intent ? { spec: AGENT_ROWS, requested: false, disabled: true,
        files: marker ? planModRemoval(context, AGENT_ROWS, marker).filter(file => file.raw !== null) : [] } : undefined };
}

function rowDisabled(marker: Marker, settings: Record<string, unknown>, row: Record<string, unknown> | null): boolean {
    return !marker.suspended && (settingsPluginChoice(settings, AGENT_ROWS) === true ||
        settings.disableAllHooks !== true && row?.enabled === false);
}

function registration(row: Record<string, unknown> | null): unknown[] | null {
    return row ? [row.id ?? null, row.scope ?? null, row.version ?? null,
        typeof row.installPath === 'string' ? normalizedPath(resolvedPath(row.installPath)) : null] : null;
}

/** An official listing may initialize Claude state. Obtain it only once the
 * user has authorized application and before publishing the retirement route. */
function verifyAgentRowRetirement(context: InstallContext, inventory: AgentRowRetirement['inventory']): void {
    if (!inventory) return;
    const { configDir, io } = context;
    const [markets, plugins] = context.host(AGENT_ROWS).listing();
    const [market, row] = registered(configDir, AGENT_ROWS, markets, plugins, inventory.marker);
    if (row) cacheOwned(configDir, AGENT_ROWS, row, inventory.marker, io);
    const [settings] = readSettings(configDir, io);
    const disabled = refreshIntents(configDir).includes(AGENT_ROWS.name) ||
        readPluginPreferences(context).disabled.has(AGENT_ROWS.name) || rowDisabled(inventory.marker, settings, row);
    if (row && typeof row.enabled !== 'boolean' || inventory.market && !market ||
        inventory.registration && !equalSettings(inventory.registration, registration(row)) || disabled !== inventory.disabled)
        throw new PackageError('conflict');
}

function disabledRuntimeRegistration(context: InstallContext, settings: Record<string, unknown>, marker: Marker,
    [markets, plugins]: ReturnType<Host['listing']>): DisabledRuntimeReview | null {
    const [market, row] = registered(context.configDir, RUNTIME, markets, plugins, marker);
    const identity = registration(row);
    if (!market || !row || !identity || row.enabled !== false || marker.suspended || settingsPluginChoice(settings, RUNTIME) !== true)
        return null;
    return { marker, registration: identity, cache: cacheOwned(context.configDir, RUNTIME, row, marker, context.io) };
}

/** An old backend cannot honor a pending opt-out during an official reinstall.
 * A verified, already disabled registration can remain in place. */
function reviewDisabledRuntime(context: InstallContext, settings: Record<string, unknown>, marker: Marker | null,
    spec: ModSpec, bundle: Bundle): DisabledRuntimeReview {
    if (marker) try {
        const baseline = disabledRuntimeRegistration(context, settings, marker, migrationInventory(context.configDir, settings));
        const { marker: target } = planModSource(context, spec, marker, bundle);
        if (baseline && equalSettings(baseline.cache, { mod_version: target.mod_version, files: target.files }))
            return baseline;
    } catch { /* Unreadable registrations and caches cannot prove a safe handoff. */ }
    throw new PackageError('runtime_disabled_refresh');
}

function verifyDisabledRuntime(context: InstallContext, reviewed: DisabledRuntimeReview): void {
    try {
        const [settings] = readSettings(context.configDir, context.io);
        const marker = owner(context.configDir, RUNTIME, context.io, true);
        if (marker && equalSettings(disabledRuntimeRegistration(context, settings, marker, context.host(RUNTIME).listing()), reviewed))
            return;
    } catch { /* Report the changed or unverifiable host state before applying files. */ }
    throw new PackageError('conflict');
}

function plannedTransition(context: InstallContext, root: string, version: string, expected: ConfigHashes) {
    assertConfiguration(context.configDir, expected);
    const manifest = readPackageManifest(root);
    if (manifest.version !== version || manifest.name !== PACKAGE_NAME) throw new PackageError('identity');
    const target = compatibility(manifest.statuslineCompatibility, version);
    if (!packageLayoutCompatible(target, context.configDir)) throw new PackageError('installation_layout');
    const modes = loadRuntime(context.configDir, context.io);
    const [settings] = readSettings(context.configDir, context.io);
    const restricted = settings.disableAllHooks === true, automatic = automaticRequested(context.configDir);
    const saved = readPluginPreferences(context);
    const intents = refreshIntents(context.configDir);
    const protocols = bundledModProtocols(target);
    const retirement: AgentRowRetirement = target.agent_rows_protocol === undefined ? retireAgentRows(context, intents) : { changes: [] };
    const transitions: Transition[] = retirement.transition ? [retirement.transition] : [];
    let disabledRuntime: DisabledRuntimeReview | undefined;
    for (const original of MANAGED_MODS) {
        const protocol = protocols[original.name];
        if (protocol === undefined) continue;
        const agentRoute = original.name === AGENT_ROWS.name ? readAgentRowRoute(context.configDir) : null;
        const marker = original.name === AGENT_ROWS.name ? ownedRows(context, !!agentRoute?.installationId || intents.includes(original.name)) :
            owner(context.configDir, original, context.io, true);
        let requested = !!agentRoute?.installationId;
        if (original.name === NATIVE.name) requested = resolveNativeEditorEnabled(context.configDir, undefined, version, context.io);
        if (original.name === RUNTIME.name) requested = modes.native_timing || modes.live_metrics || automatic;
        const spec = { ...original, protocol };
        let supplied: Bundle | undefined;
        const targetBundle = () => supplied ??= bundledFiles(spec, { root: join(root, 'node_modules/@fbincon/statusline-cli/resources', spec.name), version });
        const optedOut = intents.includes(original.name) ||
            ((marker?.suspended ? undefined : settingsPluginChoice(settings, original)) ?? saved.disabled.has(original.name));
        if (original.name === RUNTIME.name && target.runtime_disabled_refresh !== 1 && requested &&
            atLeast(context.version, original.minimum) && optedOut)
            disabledRuntime = reviewDisabledRuntime(context, settings, marker, spec, targetBundle());
        // A legacy installer can preserve a disabled registration. Without
        // that registration, a saved choice in the new file has no old reader.
        if (target.installation_layout !== 2 && requested && saved.disabled.has(original.name) &&
            !restricted && atLeast(context.version, original.minimum) &&
            (!marker || marker.suspended || settingsPluginChoice(settings, original) !== true))
            throw new PackageError('configuration', 'Cannot preserve the disabled plugin in the target package: ' + original.plugin);
        const newerTarget = compareVersions(VERSION, version) < 0;
        if (!marker || newerTarget && marker.protocol_version <= protocol && compareVersions(marker.mod_version, version) <= 0 &&
            target.editor_protocol >= PROTOCOL_VERSION) continue;
        const bundle = targetBundle();
        if (version === VERSION && marker.mod_version === version && marker.protocol_version === protocol &&
            marker.files['plugins/' + spec.name + '/resource-manifest.json'] === digest(bundle.files.get('resource-manifest.json')!)) continue;
        const disabled = !requested || restricted || intents.includes(spec.name) || !atLeast(context.version, spec.minimum) ||
            !marker.suspended && (settingsPluginChoice(settings, spec) ?? saved.disabled.has(spec.name));
        const files = requested ? planModSource(context, spec, marker, bundle).changes :
            planModRemoval(context, spec, marker).filter(file => file.raw !== null);
        transitions.push({ spec, bundle, requested, disabled, files });
    }
    const files = [...retirement.changes, ...transitions.flatMap(transition => transition.files)];
    const pluginActions = transitions.map(({ spec, requested }) =>
        spec.plugin + (requested ? ': stage, refresh and verify' : ': unregister and remove resources'));
    const changes: PackageIntegrationReview = {
        files: [...new Set(files.map(file => file.path))],
        settings_fields: [...(retirement.changes.some(change => change.name === 'settings.json') ? ['subagentStatusLine'] : []),
            ...transitions.flatMap(({ spec }) => ['pluginConfigs.' + spec.plugin, 'enabledPlugins.' + spec.plugin])],
        backups: [...new Set(files.map(file => file.path))],
        plugins: pluginActions,
        collection: [`native_timing=${modes.native_timing}`, `live_metrics=${modes.live_metrics}`, `automatic_refresh=${automatic}`],
        restart_required: transitions.length > 0 || files.length > 0,
        host_verified: false,
    };
    const fingerprint = revision({ layout: layoutRecord(context.configDir), configuration: expected, retirement: retirement.inventory ?? null,
        disabledRuntime: disabledRuntime ?? null,
        choices: saved.snapshot && [saved.snapshot.identity, saved.snapshot.mode, hash(saved.snapshot.bytes)],
        host: context.version, transitions: transitions.map(({ spec, requested, disabled }) => [spec.name, spec.protocol, requested, disabled]),
        files: files.map(file => [file.path, hash(file.raw), hash(file.desired)]), changes });
    const plan: ReviewedModTransition = { changes, revision: fingerprint, ...(disabledRuntime ? { preserveRuntimeDisablement: true } : {}) };
    return { retirement, transitions, disabledRuntime, plan };
}

export interface ReviewedModTransition { changes: PackageIntegrationReview; revision: string; preserveRuntimeDisablement?: true }

export function prepareModDowngrade(context: InstallContext, root: string, version: string, expected: ConfigHashes, dryRun: boolean,
    onPlan?: (plan: ReviewedModTransition) => void, reviewedRevision?: string,
    onProgress?: (progress: PackageIntegrationProgress) => void): ConfigHashes {
    const { retirement, transitions, disabledRuntime, plan } = plannedTransition(context, root, version, expected);
    if (reviewedRevision !== undefined && plan.revision !== reviewedRevision) throw new PackageError('conflict');
    onPlan?.(plan);
    if (dryRun || !transitions.length && !retirement.changes.length && !disabledRuntime) return expected;
    const read = Object.hasOwn(expected, EDITOR_SHORTCUTS_FILENAME) ? packageConfigurationBytes : configurationBytes;
    const before = read(context.configDir);
    const progress: PackageIntegrationProgress = { files: [], backups: [], plugins: [] };
    administration(context, false, tracked => {
        context.io.lock(context.configDir, () => {
            assertLayoutWritable(context.configDir);
            assertConfiguration(context.configDir, expected);
            if (plannedTransition(context, root, version, expected).plan.revision !== plan.revision)
                throw new PackageError('conflict');
            verifyAgentRowRetirement(context, retirement.inventory);
            if (disabledRuntime) verifyDisabledRuntime(context, disabledRuntime);
            assertConfiguration(context.configDir, expected);
            if (retirement.changes.length) {
                const backup = commit(context.configDir, 'retire-agent-rows', retirement.changes, context.io);
                progress.files.push(...retirement.changes.map(file => file.path));
                if (backup) progress.backups.push(backup);
                onProgress?.(progress);
            }
        });
        for (const { spec, requested, bundle, files } of transitions) {
            let activationRefused = false;
            const target = disabledRuntime && spec.name === RUNTIME.name ? {
                ...tracked, host(plugin: ModSpec) {
                    const host = tracked.host(plugin);
                    return { listing: () => host.listing(), run(args: readonly string[], values?: Record<string, string>, json?: boolean) {
                        if (mayReplaceOrEnablePlugin(args)) {
                            activationRefused = true;
                            throw new PackageError('runtime_disabled_refresh');
                        }
                        return host.run(args, values, json);
                    } };
                },
            } : tracked;
            const result = integrate(target, spec, requested, !requested, bundle);
            progress.plugins.push({ plugin: spec.plugin, state: result.state, completed: result.completed });
            if (result.completed.includes('stage-resources') || result.completed.includes('remove-resources')) {
                for (const change of files) {
                    try {
                        if (hash(context.io.read(change.path)) === hash(change.desired)) progress.files.push(change.path);
                    } catch { /* Interrupted publication is reported by its original transaction. */ }
                }
            }
            onProgress?.(progress);
            if (activationRefused) throw new PackageError('runtime_disabled_refresh');
            if (!['installed','plugin-disabled','disabled','suspended'].includes(result.state))
                throw new PackageError('integration_failed', modFailureDetail(result.messages));
        }
    });
    for (const change of retirement.changes) before[legacyName(change.name)] = change.desired;
    const after = read(context.configDir);
    for (const name of Object.keys(before)) {
        const a = before[name]!, b = after[name]!;
        if (a === null ? b === null : b !== null && a.equals(b)) continue;
        // Official refresh may rewrite formatting and the owned backend version.
        // All other configuration values must still match the reviewed snapshot.
        if (!['settings.json', BINDING_FILE].includes(name) || a === null || b === null) throw new PackageError('conflict');
        const left = readJson(decodeUtf8(a)) as Record<string, any>, right = readJson(decodeUtf8(b)) as Record<string, any>;
        if (name === 'settings.json') {
            if (retirement.transition) {
                // The official uninstaller may delete its plugin configuration
                // and directory marketplace. Every other entry must survive.
                for (const [key, owned] of [['pluginConfigs', AGENT_ROWS.plugin], ['extraKnownMarketplaces', AGENT_ROWS.marketplace]] as const) {
                    if (left[key] && !Object.hasOwn(right[key] ?? {}, owned)) delete left[key][owned];
                    for (const record of [left, right]) if (record[key] && !Object.keys(record[key]).length) delete record[key];
                }
            }
            for (const { spec, requested, bundle } of transitions) if (requested && bundle) {
                const a = left.pluginConfigs?.[spec.plugin]?.options, b = right.pluginConfigs?.[spec.plugin]?.options;
                if (!object(a) || !object(b)) continue;
                if (b.backendVersion === version) a.backendVersion = version;
                if (spec.name !== NATIVE.name && spec.name !== RUNTIME.name) continue;
                if (evidenceSupported(spec, bundle)) {
                    const authority = currentPluginAuthority(context, spec, bundle);
                    if (authority?.verified && b[EVIDENCE_OPTION] === authority.id) a[EVIDENCE_OPTION] = authority.id;
                } else if (!Object.hasOwn(b, EVIDENCE_OPTION)) {
                    delete a[EVIDENCE_OPTION];
                }
            }
            for (const { spec, disabled } of transitions) if (disabled) {
                if (right.enabledPlugins?.[spec.plugin] === true) throw new PackageError('conflict');
                if (left.enabledPlugins) delete left.enabledPlugins[spec.plugin];
                if (right.enabledPlugins) delete right.enabledPlugins[spec.plugin];
            }
            for (const value of [left, right]) if (value.enabledPlugins && !Object.keys(value.enabledPlugins).length) delete value.enabledPlugins;
        }
        if (name === BINDING_FILE) for (const value of [left, right]) {
            value.refresh_disabled = value.refresh_disabled?.filter((name: string) => !transitions.some(t => t.spec.name === name));
            if (!value.refresh_disabled?.length) delete value.refresh_disabled;
        }
        if (!equalSettings(left, right)) throw new PackageError('conflict');
    }
    return configurationHashes(after);
}
