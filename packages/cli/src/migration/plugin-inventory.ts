import { join } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { isSchema } from '@fbincon/statusline-core/config/display';
import { binding } from '@fbincon/statusline-core/integration/binding';
import { decode } from '@fbincon/statusline-core/json';
import { object } from '@fbincon/statusline-core/config/validation';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { AGENT_ROWS, MANAGED_MODS, NATIVE, RUNTIME, type InstallContext, type ModSpec } from '../integration/model.js';
import { legacy, owns } from '../integration/ownership.js';
import { safeTarget } from '../integration/paths.js';
import { EVIDENCE_OPTION } from '../integration/plugin-evidence.js';
import { RecoveryRequired } from '../recovery/journal.js';

type RegistryRole = 'settings' | 'marketplace-registry' | 'plugin-registry';
type HostInventory = [Record<string, unknown>[], Record<string, unknown>[]];

function readRecord(directory: string, role: RegistryRole): Record<string, unknown> | null {
    const rule = FILE_RULES[role], path = join(directory, rule.path);
    safeTarget(directory, path);
    const raw = readBoundedRegularFile(path, rule.maxBytes);
    if (raw === null)
        return null;
    const value = decode(decodeUtf8(raw));
    if (!object(value))
        throw new RecoveryRequired('Unrecognized Claude plugin registration data: ' + path);
    return value;
}

function entries(value: unknown, field: string): Record<string, unknown> {
    if (value === undefined)
        return {};
    if (!object(value))
        throw new RecoveryRequired('Unrecognized Claude plugin setting: ' + field);
    return value;
}

export function migrationSettings(directory: string): Record<string, unknown> {
    return readRecord(directory, 'settings') ?? {};
}

/** Marketplace registration can add a declaration or replace its directory.
 * Retain every other attribute in the settings review. */
function withoutMarketplacePaths(settings: Record<string, unknown>): Record<string, unknown> {
    const result = { ...settings };
    const retained = { ...entries(settings.extraKnownMarketplaces, 'extraKnownMarketplaces') };
    for (const spec of MANAGED_MODS) {
        const entry = retained[spec.marketplace];
        if (!object(entry) || !object(entry.source) || entry.source.source !== 'directory')
            continue;
        const { source: _location, ...attributes } = entry;
        const { source: _type, path: _path, ...sourceAttributes } = entry.source;
        if (Object.keys(sourceAttributes).length)
            attributes.source = sourceAttributes;
        if (Object.keys(attributes).length)
            retained[spec.marketplace] = attributes;
        else
            delete retained[spec.marketplace];
    }
    if (Object.keys(retained).length)
        result.extraKnownMarketplaces = retained;
    else
        delete result.extraKnownMarketplaces;
    return result;
}

export function unrelatedSettingsRevision(settings: Record<string, unknown>): string {
    return revision(withoutMarketplacePaths(settings));
}

const PROTECTED_SETTINGS = [
    'statusLine', 'subagentStatusLine', 'disableAllHooks', 'allowManagedHooksOnly',
    'allowManagedPluginsOnly', 'strictKnownMarketplaces', 'blockedMarketplaces',
] as const;
const BINDING_ENVIRONMENT = new Set([
    'CLAUDE_CONFIG_DIR', 'CLAUDE_STATUSLINE_RUNTIME_DIR', 'CLAUDE_STATUSLINE_SESSIONS_DIR',
    'CLAUDE_STATUSLINE_NATIVE_EXECUTABLE', 'CLAUDE_STATUSLINE_RUNTIME_EXECUTABLE',
    'NODE_OPTIONS', 'NODE_PATH', 'PATH',
]);

function selectedSettings(settings: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
    return Object.fromEntries(keys.filter(key => Object.hasOwn(settings, key)).map(key => [key, settings[key]]));
}

function protectedHooks(context: Pick<InstallContext, 'configDir' | 'launch'>, settings: Record<string, unknown>) {
    const script = join(context.configDir, 'turn_state.py');
    return Object.fromEntries(Object.entries(entries(settings.hooks, 'hooks')).flatMap(([event, groups]) => {
        if (!Array.isArray(groups))
            return [];
        const relevant = groups.flatMap(group => {
            if (!object(group) || !Array.isArray(group.hooks))
                return [];
            const hooks = group.hooks.filter(action => object(action) &&
                (owns(action.command, 'hook', context.launch) || owns(action.command, 'slash-hook', context.launch) ||
                    legacy(action.command, script)));
            return hooks.length ? [{ ...group, hooks }] : [];
        });
        return relevant.length ? [[event, relevant]] : [];
    }));
}

/** Recovery may re-review changes elsewhere in settings, but it must never
 * adopt a new launcher, owned hook, plugin option or host restriction. */
export function protectedSettingsRevision(context: Pick<InstallContext, 'configDir' | 'launch'>, settings: Record<string, unknown>): string {
    const masked = withoutMarketplacePaths(settings);
    const fields = selectedSettings(settings, PROTECTED_SETTINGS);
    const environment = Object.fromEntries(Object.entries(entries(settings.env, 'env')).filter(([key]) =>
        BINDING_ENVIRONMENT.has(process.platform === 'win32' ? key.toUpperCase() : key)));
    const plugins = Object.fromEntries((['extraKnownMarketplaces', 'enabledPlugins', 'pluginConfigs'] as const).map(field => {
        const values = entries(masked[field], field);
        const keys = MANAGED_MODS.map(spec => field === 'extraKnownMarketplaces' ? spec.marketplace : spec.plugin);
        return [field, selectedSettings(values, keys)];
    }));
    return revision({ fields, environment, hooks: protectedHooks(context, settings), plugins });
}

function marketplaceRow(name: string, value: unknown): Record<string, unknown> {
    const source = object(value) && object(value.source) ? value.source : {};
    return { name, source: source.source, path: source.path };
}

/**
 * Preview uses Claude's on-disk inventory. Calling the host, even for list or
 * configure, can initialize its configuration directory. Rebinding separately
 * verifies the host's effective inventory, including scope and enablement.
 */
export function migrationInventory(directory: string, settings: Record<string, unknown>): HostInventory {
    const registry = readRecord(directory, 'marketplace-registry') ?? {};
    const markets = Object.entries(registry).map(([name, value]) => marketplaceRow(name, value));
    const declared = entries(settings.extraKnownMarketplaces, 'extraKnownMarketplaces');
    for (const spec of MANAGED_MODS) {
        const recorded = markets.find(row => row.name === spec.marketplace), entry = registry[spec.marketplace];
        if (object(entry) && Object.hasOwn(entry, 'installLocation') &&
            (typeof entry.installLocation !== 'string' || typeof recorded?.path !== 'string' ||
                resolvedPath(entry.installLocation) !== resolvedPath(recorded.path)))
            throw new RecoveryRequired('Claude marketplace cache points to another directory: ' + spec.marketplace);
        if (!Object.hasOwn(declared, spec.marketplace))
            continue;
        const expected = marketplaceRow(spec.marketplace, declared[spec.marketplace]);
        if (recorded?.source !== 'directory' || expected.source !== 'directory' || typeof recorded.path !== 'string' ||
            typeof expected.path !== 'string' || resolvedPath(recorded.path) !== resolvedPath(expected.path))
            throw new RecoveryRequired('Claude marketplace settings and registry differ: ' + spec.marketplace);
    }
    const installed = readRecord(directory, 'plugin-registry'), plugins: Record<string, unknown>[] = [];
    if (installed) {
        if (!object(installed.plugins))
            throw new RecoveryRequired('Unrecognized Claude installed plugin registry version');
        const managed = Object.entries(installed.plugins)
            .filter(([id]) => MANAGED_MODS.some(spec => id.endsWith('@' + spec.marketplace)));
        if (managed.length && !isSchema(installed.version, 2))
            throw new RecoveryRequired('Unrecognized Claude installed plugin registry version');
        for (const [id, rows] of managed) {
            if (!Array.isArray(rows) || !rows.length || rows.some(row => !object(row)))
                throw new RecoveryRequired('Unrecognized installed plugin record: ' + id);
            plugins.push(...rows.map(row => ({ ...row, id, enabled: hostEnablement(settings, id) })));
        }
    }
    return [markets, plugins];
}

export function hostEnablement(settings: Record<string, unknown>, id: string): boolean {
    const enabled = entries(settings.enabledPlugins, 'enabledPlugins')[id];
    if (enabled !== undefined && typeof enabled !== 'boolean')
        throw new RecoveryRequired('Unrecognized Claude plugin enablement: ' + id);
    return enabled === true;
}

export function savedPluginInputs(settings: Record<string, unknown>, spec: ModSpec): Record<string, string> {
    const config = entries(settings.pluginConfigs, 'pluginConfigs')[spec.plugin];
    if (!object(config) || Object.keys(config).length !== 1)
        throw new RecoveryRequired('Claude plugin binding could not be verified: ' + spec.plugin);
    return normalizePluginInputs(spec, config.options);
}

const EVIDENCE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

function usesEvidence(spec: ModSpec): boolean { return spec.name === NATIVE.name || spec.name === RUNTIME.name; }

/** Require an installation identity only when the verified installed build
 * declares it. A staged source may be newer than the verified host cache. */
export function assertInstallationEvidence(directory: string, spec: ModSpec, installPath: string,
    manifestDigest: string, inputs: Record<string, string>): void {
    if (!usesEvidence(spec))
        return;
    const path = join(resolvedPath(installPath), '.claude-plugin', 'plugin.json');
    safeTarget(resolvedPath(directory), path);
    const raw = readBoundedRegularFile(path, FILE_RULES['native-cache'].maxBytes);
    if (!raw || sha256(raw) !== manifestDigest)
        throw new RecoveryRequired('Installed plugin manifest changed during migration review: ' + spec.plugin);
    const manifest = decode(decodeUtf8(raw));
    if (!object(manifest) || manifest.name !== spec.name)
        throw new RecoveryRequired('Unrecognized installed plugin manifest: ' + spec.plugin);
    if (object(manifest.userConfig) && Object.hasOwn(manifest.userConfig, EVIDENCE_OPTION) && !Object.hasOwn(inputs, EVIDENCE_OPTION))
        throw new RecoveryRequired('Missing Claude plugin installation identity: ' + spec.plugin);
}

/** Preserve the prior launch and runtime values using the host's
 * string-valued configure contract. */
export function normalizePluginInputs(spec: ModSpec, value: unknown): Record<string, string> {
    const required = ['backendExecutable', 'backendArgs', 'configDir', 'backendVersion'];
    if (spec.name === AGENT_ROWS.name)
        required.push('installationId');
    const runtime = spec.name === RUNTIME.name ? ['nativeTiming', 'liveMetrics', 'sourceRefresh'] : [];
    const evidence = usesEvidence(spec) ? [EVIDENCE_OPTION] : [];
    const supported = [...required, ...runtime, ...evidence];
    if (!object(value) || !required.every(key => Object.hasOwn(value, key)) ||
        Object.keys(value).some(key => !supported.includes(key)))
        throw new RecoveryRequired('Unrecognized Claude plugin binding: ' + spec.plugin);
    const inputs: Record<string, string> = {};
    for (const key of supported) {
        if (!Object.hasOwn(value, key))
            continue;
        const input = value[key];
        if (key === EVIDENCE_OPTION) {
            if (typeof input !== 'string' || !EVIDENCE_ID.test(input))
                throw new RecoveryRequired('Unrecognized Claude plugin installation identity: ' + spec.plugin);
            inputs[key] = input;
        } else if (runtime.includes(key) && (typeof input === 'boolean' || input === 'true' || input === 'false')) {
            inputs[key] = String(input);
        } else if (key === 'backendArgs') {
            inputs[key] = JSON.stringify(binding({ backendExecutable: value.backendExecutable, backendArgs: input }).args);
        } else if (!runtime.includes(key) && typeof input === 'string' && input.trim() && !/[\0\r\n]/u.test(input)) {
            inputs[key] = input;
        } else {
            throw new RecoveryRequired('Unrecognized Claude plugin input: ' + spec.plugin + ' ' + key);
        }
    }
    if (Buffer.byteLength(JSON.stringify(inputs)) > FILE_RULES.binding.maxBytes)
        throw new RecoveryRequired('Claude plugin binding exceeds its size limit: ' + spec.plugin);
    return inputs;
}
