import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { bundledModProtocols, compatibility } from '@fbincon/statusline-core/management/compatibility';
import { PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { isSchema } from '@fbincon/statusline-core/config/display';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { object } from '@fbincon/statusline-core/config/validation';
import { readJson } from '@fbincon/statusline-core/json-read';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import { readPackageManifest } from '@fbincon/statusline-platform/npm';
import { atLeast } from '../config/service.js';
import { decodeUtf8, readDisplaySnapshot, readSettings } from '../config/storage.js';
import { configuredAgentRows } from '../config/agent-rows.js';
import { layoutPath } from '../config/layout.js';
import { readProfiles } from '../rendering/configuration.js';
import { refreshIntents } from '../recovery/journal.js';
import { AGENT_ROWS, NATIVE, RUNTIME, OWNER_FILE, type InstallContext, type ModSpec, type PluginReview } from './model.js';
import { latestAgentRowEvidence } from './agent-row-evidence.js';
import { inspectAgentRowRoute, readAgentRowRoute, type AgentRowInstallPlan } from './agent-row-route.js';
import { planInstallationPreferences } from './install-preferences.js';
import { cacheOwned, owner, registered, type Marker, type Snapshot } from './mod-ownership.js';
import { settingsPluginChoice, readPluginPreferences } from './plugin-preferences.js';
import { planModRemoval, planModSource, planModSuspension } from './mods.js';
import { bundledFiles, type Bundle } from './resources.js';
import { currentPluginEvidence, evidencePlan } from './plugin-evidence.js';
import { safeTarget, type Change } from './transaction.js';

function registry(directory: string, role: 'marketplace-registry' | 'plugin-registry') {
    const rule = FILE_RULES[role], path = join(directory, rule.path);
    safeTarget(directory, path);
    const raw = readBoundedRegularFile(path, rule.maxBytes);
    if (raw === null) return null;
    const value = readJson(decodeUtf8(raw), { duplicate() { throw new Error('Duplicate plugin registry field'); } });
    if (!object(value)) throw new Error('Invalid plugin registry');
    return value;
}

/** The registries describe on-disk installation, independently of host loading. */
function diskRegistration(context: InstallContext, spec: ModSpec, marker: Marker | null) {
    const markets = registry(context.configDir, 'marketplace-registry');
    const installed = registry(context.configDir, 'plugin-registry');
    if (installed && (!isSchema(installed.version, 2) || !object(installed.plugins)))
        throw new Error('Unsupported plugin registry');
    const market = markets?.[spec.marketplace], rows = object(installed?.plugins) ? installed.plugins[spec.plugin] : undefined;
    if (market !== undefined && (!object(market) || !object(market.source)))
        throw new Error('Invalid marketplace registration');
    // Registry v2 keys the rows by plugin ID. Only the host's listing
    // requires every row to carry that ID inline.
    if (rows !== undefined && (!Array.isArray(rows) || rows.some(row =>
        !object(row) || Object.hasOwn(row, 'id') && row.id !== spec.plugin)))
        throw new Error('Invalid plugin registration');
    const [registeredMarket, row] = registered(context.configDir, spec,
        object(market) && object(market.source) ? [{ name: spec.marketplace, source: market.source.source, path: market.source.path }] : [],
        Array.isArray(rows) ? rows.map(row => ({ ...row, id: spec.plugin })) : [], marker);
    // Some hosts or injected backends may not expose an on-disk registry.
    return { registeredMarket, row,
        marketKnown: markets !== null || !marker, pluginKnown: installed !== null || !marker };
}

export interface PluginPlan {
    review: PluginReview;
    changes: Change[];
    inputs: string[];
    /** Ownership or verification failure is reported before any preview can claim a match. */
    blocked: boolean;
    evidence?: ReturnType<typeof evidencePlan>;
}

/** The legacy row route may still have a Mod to suspend on an older host. */
export function agentRowPluginRequest(context: InstallContext, route: AgentRowInstallPlan) {
    if (!context.version || route.mode === 'preserve' || route.reason === 'mod-disabled' || route.reason === 'mod-failed')
        return { active: false, skip: true };
    const marked = existsSync(layoutPath(context.configDir, AGENT_ROWS.name, OWNER_FILE));
    const refreshing = refreshIntents(context.configDir).includes(AGENT_ROWS.name);
    const suspend = marked && (!atLeast(context.version, AGENT_ROWS.minimum) || route.reason === 'restricted');
    return { active: route.wantMod || suspend, skip: !route.wantMod && !marked && !refreshing };
}

export function planPluginReview(context: InstallContext, spec: ModSpec, settings: Record<string, unknown>,
    request: { requested: boolean; hostDisabled: boolean; skip?: boolean; remove?: boolean; explicitEnable?: boolean;
        bundle?: Bundle | null; active?: boolean }): PluginPlan {
    const directory = context.configDir;
    const restricted = settings.disableAllHooks === true, supported = atLeast(context.version, spec.minimum);
    const review: PluginReview = {
        plugin: spec.plugin, requested: request.requested, hostDisabled: request.hostDisabled,
        compatibility: restricted ? 'suspended' : context.version ? supported ? 'compatible' : 'suspended' : 'unknown',
        registration: 'unverified', source: 'unverified', cache: 'unverified', loadedAt: null, usedAt: null, actions: [],
    };
    const inputs = [layoutPath(directory, spec.name), layoutPath(directory, spec.name, OWNER_FILE)];
    let marker: Marker | null;
    try {
        marker = owner(directory, spec, context.io, true);
    } catch {
        return { review, changes: [], inputs, blocked: !request.skip };
    }
    if (marker)
        inputs.push(...Object.keys(marker.files).map(name => layoutPath(directory, spec.name, name)));
    let row: Record<string, unknown> | null = null, cache: Snapshot | null = null;
    let market: boolean | null = null, blocked = false;
    try {
        const disk = diskRegistration(context, spec, marker);
        row = disk.row;
        market = disk.marketKnown ? disk.registeredMarket : null;
        review.registration = row ? 'present' : disk.pluginKnown ? 'absent' : 'unverified';
        if (row) {
            cache = cacheOwned(directory, spec, row, marker!, context.io);
            review.cache = 'different';
            if (typeof row.installPath === 'string') {
                const prefix = 'plugins/' + spec.name + '/';
                inputs.push(...Object.keys(cache.files).filter(name => name.startsWith(prefix))
                    .map(name => join(row!.installPath as string, name.slice(prefix.length))));
            }
        } else if (disk.pluginKnown) review.cache = 'absent';
    } catch (error) {
        // The official host must confirm this inventory under the administration lock.
        if (error instanceof Error && error.message.startsWith('Installed Mod cache changed;')) review.cache = 'different';
        blocked = row !== null;
    }
    if (!marker) review.source = 'absent';
    let staged: ReturnType<typeof planModSource> | undefined;
    let bundle: Bundle | undefined;
    if (request.bundle !== null && (marker || request.requested && !restricted && supported && !request.skip)) {
        try {
            bundle = request.bundle ?? bundledFiles(spec);
            staged = planModSource(context, spec, marker, bundle);
            if (marker) review.source = staged.changes.length ? 'different' : 'current';
            if (cache && equalSettings(cache, { mod_version: staged.marker.mod_version, files: staged.marker.files }))
                review.cache = 'current';
        } catch {
            blocked ||= request.requested && !request.skip && !request.remove && supported && !restricted;
        }
    }
    if (marker && review.source === 'current' && review.cache === 'current') try {
        const version = context.version?.join('.') ?? '';
        if (spec.name === AGENT_ROWS.name) {
            const route = readAgentRowRoute(directory);
            const evidence = latestAgentRowEvidence(directory, route?.installationId ?? null, version);
            review.loadedAt = evidence.loadedAt;
            review.usedAt = evidence.verifiedAt;
        } else if (bundle) {
            const evidence = currentPluginEvidence(context, spec, bundle, version);
            review.loadedAt = evidence.loadedAt;
            review.usedAt = evidence.usedAt;
        }
    } catch { /* Invalid evidence never counts as loaded or used. */ }
    if (request.skip) return { review, changes: [], inputs, blocked: false };
    const reviewEvidence = (remove: boolean) => {
        try { return evidencePlan(context, spec, bundle, remove, review.cache === 'different' || review.registration === 'absent'); }
        catch { blocked = true; return null; }
    };
    const active = request.active ?? request.requested;
    if (request.remove || !active) {
        const changes = marker ? planModRemoval(context, spec, marker).filter(file => file.raw !== null) : [];
        if (marker && review.registration !== 'absent') review.actions.push('uninstall');
        if (marker && market !== false) review.actions.push('remove-marketplace');
        if (changes.length) review.actions.push('remove-resources');
        const evidence = reviewEvidence(true);
        return { review, changes, inputs, blocked, evidence };
    }
    if (restricted || !supported) {
        const disable = !!marker && settingsPluginChoice(settings, spec) === false;
        const changes = disable ? planModSuspension(context, spec, marker!, true, !supported) : [];
        if (disable) review.actions.push('disable');
        return { review, changes, inputs, blocked };
    }
    const changes = staged?.changes ?? [];
    if (changes.length) review.actions.push('stage-resources');
    review.actions.push('validate');
    if (market !== true) review.actions.push('register-marketplace');
    if (market !== false && (changes.length || review.cache === 'different')) review.actions.push('refresh-marketplace');
    if (row && review.cache === 'different') {
        if (row.version === staged?.marker.mod_version) review.actions.push('uninstall', 'install');
        else review.actions.push('update');
    }
    if (!row) review.actions.push('install');
    if (row || review.registration === 'unverified') review.actions.push('configure');
    if (review.hostDisabled) review.actions.push('disable');
    else if (marker?.suspended || request.explicitEnable) review.actions.push('enable');
    review.actions.push('verify');
    const evidence = reviewEvidence(false);
    return { review, changes, inputs, blocked, evidence };
}

/** Package status consumes the same evidence as install without invoking the host. */
export function inspectPluginReviews(context: InstallContext, target?: { root: string; version: string }): PluginReview[] {
    const { configDir, io } = context, [settings] = readSettings(configDir, io);
    const [display] = readDisplaySnapshot(configDir, io), [profiles] = readProfiles(configDir, io);
    const saved = readPluginPreferences(context).disabled, refreshing = refreshIntents(configDir);
    const collection = planInstallationPreferences(context, {});
    const rows = inspectAgentRowRoute(context, settings, configuredAgentRows(display, profiles), { evidence: false });
    const requested = [collection.native, collection.runtime, rows.wantMod || rows.reason === 'mod-disabled'];
    const targetBundle = (spec: ModSpec) => {
        if (!target) return undefined;
        try {
            const manifest = readPackageManifest(target.root);
            if (manifest.name !== PACKAGE_NAME || manifest.version !== target.version) return null;
            const protocol = bundledModProtocols(compatibility(manifest.statuslineCompatibility, target.version))[spec.name];
            return protocol === undefined ? null : bundledFiles({ ...spec, protocol }, {
                version: target.version, root: join(target.root, 'node_modules/@fbincon/statusline-cli/resources', spec.name),
            });
        } catch { return null; }
    };
    return [NATIVE, RUNTIME, AGENT_ROWS].map((spec, index) => {
        let hostDisabled = saved.has(spec.name) || refreshing.includes(spec.name);
        try {
            const marker = owner(configDir, spec, io, true), current = settingsPluginChoice(settings, spec);
            if (marker && !marker.suspended && current !== undefined && !refreshing.includes(spec.name))
                hostDisabled = current;
        } catch { /* Unverified ownership cannot supersede a saved choice. */ }
        return planPluginReview(context, spec, settings, { requested: requested[index]!, hostDisabled, bundle: targetBundle(spec) }).review;
    });
}
