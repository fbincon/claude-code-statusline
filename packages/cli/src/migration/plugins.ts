import { isAbsolute, join } from 'node:path';
import { layoutRelative } from '@fbincon/statusline-core/config/file-rules';
import { binding } from '@fbincon/statusline-core/integration/binding';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { object } from '@fbincon/statusline-core/config/validation';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { revision } from '@fbincon/statusline-platform/hash';
import { type Layout, withLayout } from '../config/layout.js';
import { MANAGED_MODS, type Host, type InstallContext, type ModSpec } from '../integration/model.js';
import { completeModCache, managedModSource, modSourceRoot, registered, type Marker } from '../integration/mod-ownership.js';
import { previousBinding } from '../integration/ownership.js';
import { trackedHost } from '../recovery/official.js';
import { RecoveryRequired } from '../recovery/journal.js';
import {
    assertInstallationEvidence, migrationInventory, migrationSettings, normalizePluginInputs,
    protectedSettingsRevision, savedPluginInputs, unrelatedSettingsRevision,
} from './plugin-inventory.js';

interface InstalledPlugin {
    version: string;
    enabled: boolean;
    bindingRevision: string;
    cacheRevision: string;
    locationRevision: string;
}

interface PluginReview {
    name: string;
    sourceRevision: string | null;
    suspended: boolean | null;
    registered: boolean;
    registeredLayout: Layout | null;
    installed: InstalledPlugin | null;
}

export interface PluginMigrationPlan {
    schema_version: 1;
    from: Layout;
    to: Layout;
    settingsRevision: string;
    protectedSettingsRevision: string;
    plugins: PluginReview[];
}

type Inventory = ReturnType<Host['listing']>;
type Direction = 'forward' | 'rollback';

function root(context: InstallContext, spec: ModSpec, layout: Layout): string {
    return withLayout(context.configDir, layout, () => modSourceRoot(context.configDir, spec));
}

function source(context: InstallContext, spec: ModSpec, layout: Layout): Marker | null {
    const { configDir, io } = context;
    return withLayout(configDir, layout, () => managedModSource(configDir, spec, io)?.marker ?? null);
}

function marketLayout(context: InstallContext, spec: ModSpec, inventory: Inventory): Layout | null {
    const [markets, plugins] = inventory;
    const matches = markets.filter(row => row.name === spec.marketplace);
    if (plugins.some(row => typeof row.id === 'string' && row.id.endsWith('@' + spec.marketplace) && row.id !== spec.plugin))
        throw new RecoveryRequired('Marketplace contains an unrelated installed plugin: ' + spec.marketplace);
    if (!matches.length) {
        if (plugins.some(row => row.id === spec.plugin))
            throw new RecoveryRequired('Installed plugin has no verified marketplace: ' + spec.plugin);
        return null;
    }
    const market = matches[0]!;
    if (matches.length !== 1 || market.source !== 'directory' || typeof market.path !== 'string' || !isAbsolute(market.path))
        throw new RecoveryRequired('Foreign or ambiguous marketplace: ' + spec.marketplace);
    const path = resolvedPath(market.path);
    for (const layout of ['legacy', 'current'] as const)
        if (path === resolvedPath(root(context, spec, layout))) {
            if (markets.some(row => row.name !== spec.marketplace && row.source === 'directory' &&
                typeof row.path === 'string' && resolvedPath(row.path) === path))
                throw new RecoveryRequired('Mod source has another marketplace registration: ' + spec.marketplace);
            return layout;
        }
    throw new RecoveryRequired('Foreign marketplace source: ' + spec.marketplace);
}

function pluginState(context: InstallContext, spec: ModSpec, layout: Layout, marker: Marker,
    [markets, plugins]: Inventory, inputsFor: () => Record<string, string>): InstalledPlugin | null {
    const { configDir, io } = context;
    const [isRegistered, row] = withLayout(configDir, layout, () => registered(configDir, spec, markets, plugins, marker));
    if (!isRegistered)
        throw new RecoveryRequired('Marketplace registration changed: ' + spec.marketplace);
    if (!row)
        return null;
    if (typeof row.enabled !== 'boolean' || typeof row.installPath !== 'string' || typeof row.version !== 'string' || !semver(row.version))
        throw new RecoveryRequired('Installed plugin state cannot be verified: ' + spec.plugin);
    const snapshot = completeModCache(configDir, spec, row, marker, io), inputs = inputsFor();
    if (!isAbsolute(inputs.configDir ?? '') || resolvedPath(inputs.configDir!) !== resolvedPath(configDir))
        throw new RecoveryRequired('Plugin is bound to another configuration directory: ' + spec.plugin);
    assertInstallationEvidence(configDir, spec, row.installPath,
        snapshot.files[`plugins/${spec.name}/.claude-plugin/plugin.json`]!, inputs);
    return {
        version: row.version,
        enabled: row.enabled,
        bindingRevision: revision(inputs),
        cacheRevision: revision(snapshot),
        locationRevision: revision(resolvedPath(row.installPath)),
    };
}

function verifiedSettingsInputs(context: InstallContext, spec: ModSpec, layout: Layout, settings: Record<string, unknown>) {
    const { configDir, io } = context, inputs = savedPluginInputs(settings, spec);
    const launch = withLayout(configDir, layout, () => previousBinding(configDir, io));
    if (!launch || !equalSettings(binding(inputs), launch))
        throw new RecoveryRequired('Plugin launch differs from the verified installation binding: ' + spec.plugin);
    return inputs;
}

/** Review the installed state without launching Claude or writing either layout. */
export function planPluginMigration(context: InstallContext, from: Layout, to: Layout, verifiedRetainedTarget = false): PluginMigrationPlan {
    const { configDir } = context;
    if (from === to)
        throw new RecoveryRequired('Mod migration requires two distinct layouts');
    const settings = migrationSettings(configDir), inventory = migrationInventory(configDir, settings);
    const plugins = MANAGED_MODS.map(spec => {
        const marker = source(context, spec, from), target = source(context, spec, to);
        const layout = marketLayout(context, spec, inventory);
        if (target && !equalSettings(target, marker) && !verifiedRetainedTarget)
            throw new RecoveryRequired('Mod destination differs from the source: ' + spec.plugin);
        if (layout !== null && (layout !== from || !marker))
            throw new RecoveryRequired('Marketplace source cannot be verified in the selected layout: ' + spec.marketplace);
        const installed = layout && marker ? pluginState(context, spec, layout, marker, inventory,
            () => verifiedSettingsInputs(context, spec, layout, settings)) : null;
        return {
            name: spec.name,
            sourceRevision: marker ? revision(marker) : null,
            suspended: marker?.suspended ?? null,
            registered: layout !== null,
            registeredLayout: layout,
            installed,
        };
    });
    return {
        schema_version: 1, from, to, settingsRevision: unrelatedSettingsRevision(settings),
        protectedSettingsRevision: protectedSettingsRevision(context, settings), plugins,
    };
}

function hasKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
    return object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function digest(value: unknown): value is string {
    return typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
}

export function assertPluginMigrationPlan(value: unknown, from: Layout, to: Layout): asserts value is PluginMigrationPlan {
    if (!hasKeys(value, ['schema_version', 'from', 'to', 'settingsRevision', 'protectedSettingsRevision', 'plugins']) || value.schema_version !== 1 ||
        (from !== 'legacy' && from !== 'current') || (to !== 'legacy' && to !== 'current') ||
        value.from !== from || value.to !== to || from === to || !digest(value.settingsRevision) || !digest(value.protectedSettingsRevision) ||
        !Array.isArray(value.plugins) || value.plugins.length !== MANAGED_MODS.length)
        throw new RecoveryRequired('Invalid plugin migration plan');
    for (const [index, entry] of value.plugins.entries()) {
        if (!hasKeys(entry, ['name', 'sourceRevision', 'suspended', 'registered', 'registeredLayout', 'installed']) ||
            entry.name !== MANAGED_MODS[index]!.name ||
            typeof entry.registered !== 'boolean' || (entry.registered ? entry.registeredLayout !== from && entry.registeredLayout !== to : entry.registeredLayout !== null) ||
            (entry.sourceRevision === null
                ? entry.suspended !== null || entry.registered
                : !digest(entry.sourceRevision) || typeof entry.suspended !== 'boolean'))
            throw new RecoveryRequired('Invalid Mod migration review');
        if (entry.installed !== null && (!entry.registered ||
            !hasKeys(entry.installed, ['version', 'enabled', 'bindingRevision', 'cacheRevision', 'locationRevision']) ||
            typeof entry.installed.version !== 'string' || !semver(entry.installed.version) || typeof entry.installed.enabled !== 'boolean' ||
            !digest(entry.installed.bindingRevision) || !digest(entry.installed.cacheRevision) || !digest(entry.installed.locationRevision)))
            throw new RecoveryRequired('Invalid installed cache or plugin binding review');
    }
}

function semver(value: string): boolean {
    return /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?$/u.test(value) && value.length <= 128;
}

export function pluginMigrationSteps(plan: PluginMigrationPlan, direction: Direction = 'forward') {
    const [from, to] = direction === 'forward' ? [plan.from, plan.to] : [plan.to, plan.from];
    return MANAGED_MODS.flatMap((spec, index) => {
        const entry = plan.plugins[index]!;
        return entry.registered ? [{
            plugin: spec.plugin,
            marketplace: spec.marketplace,
            source: layoutRelative(from, spec.name),
            destination: layoutRelative(to, spec.name),
            enabled: entry.installed?.enabled ?? null,
            suspended: entry.suspended,
            restartRequired: entry.installed !== null,
            completed: entry.registeredLayout === to,
        }] : [];
    });
}

function reviewedSource(context: InstallContext, spec: ModSpec, layout: Layout, entry: PluginReview): Marker {
    const marker = source(context, spec, layout);
    if (!marker || revision(marker) !== entry.sourceRevision)
        throw new RecoveryRequired('Mod source differs from its migration review: ' + root(context, spec, layout));
    return marker;
}

function reviewRegisteredState(context: InstallContext, spec: ModSpec, entry: PluginReview, inventory: Inventory,
    settings: Record<string, unknown>) {
    const layout = marketLayout(context, spec, inventory);
    if (entry.registered !== (layout !== null))
        throw new RecoveryRequired('Marketplace registration changed since migration review: ' + spec.marketplace);
    if (layout === null)
        return null;
    const marker = reviewedSource(context, spec, layout, entry);
    const installed = pluginState(context, spec, layout, marker, inventory,
        () => verifiedSettingsInputs(context, spec, layout, settings));
    if (!equalSettings(entry.installed, installed))
        throw new RecoveryRequired('Installed plugin differs from its migration review: ' + spec.plugin);
    return { layout, marker, installed };
}

/** Re-review unrelated settings and actual registration progress offline.
 * Only the source currently registered with Claude needs to be complete.
 * The caller binds this temporary review to the recovery confirmation under
 * the installation locks. The immutable migration plan stays unchanged. */
export function reviewPluginRecovery(context: InstallContext, plan: PluginMigrationPlan): PluginMigrationPlan {
    assertPluginMigrationPlan(plan, plan.from, plan.to);
    const { configDir } = context, settings = migrationSettings(configDir);
    if (protectedSettingsRevision(context, settings) !== plan.protectedSettingsRevision)
        throw new RecoveryRequired('Managed or security-sensitive Claude settings changed since migration review');
    const inventory = migrationInventory(configDir, settings);
    const plugins = MANAGED_MODS.map((spec, index) => {
        const entry = plan.plugins[index]!, observed = reviewRegisteredState(context, spec, entry, inventory, settings);
        return { ...entry, registeredLayout: observed?.layout ?? null };
    });
    return { ...plan, settingsRevision: unrelatedSettingsRevision(settings), plugins };
}

/** Detect partial completion from registered paths. Every write is one
 * journaled official relocation. A move keeps the existing installed cache,
 * binding and enabled state, including when the user disabled the plugin. */
export function rebindMigratedPlugins(context: InstallContext, plan: PluginMigrationPlan, direction: Direction = 'forward'): void {
    const { configDir } = context;
    assertPluginMigrationPlan(plan, plan.from, plan.to);
    const destination = direction === 'forward' ? plan.to : plan.from;
    const original = direction === 'forward' ? plan.from : plan.to;
    function inspect(spec: ModSpec, entry: PluginReview, host: Host): Layout | null {
        const settings = migrationSettings(configDir);
        if (unrelatedSettingsRevision(settings) !== plan.settingsRevision)
            throw new RecoveryRequired('Claude settings changed since the migration review');
        const inventory = host.listing();
        const layout = marketLayout(context, spec, inventory);
        const onDisk = reviewRegisteredState(context, spec, entry, migrationInventory(configDir, settings), settings);
        if (layout !== (onDisk?.layout ?? null))
            throw new RecoveryRequired('Marketplace registration changed since migration review: ' + spec.marketplace);
        if (layout !== null && onDisk) {
            const officialState = pluginState(context, spec, layout, onDisk.marker, inventory, () => {
                const configured = host.run(['configure', spec.plugin, '--json'], undefined, true);
                return normalizePluginInputs(spec, object(configured) ? configured.inputs : undefined);
            });
            if (!equalSettings(onDisk.installed, officialState))
                throw new RecoveryRequired('Installed plugin differs from its migration review: ' + spec.plugin);
        }
        return layout;
    }
    // Verify all three registrations before moving the first source. When a
    // product has no registered market, the preview supplies the same disk
    // check without requiring a compatible host.
    const operations = MANAGED_MODS.flatMap((spec, index) => {
        const entry = plan.plugins[index]!;
        if (!entry.registered) {
            const settings = migrationSettings(configDir);
            if (unrelatedSettingsRevision(settings) !== plan.settingsRevision || marketLayout(context, spec, migrationInventory(configDir, settings)) !== null)
                throw new RecoveryRequired('Claude plugin state changed since migration review: ' + spec.plugin);
            return [];
        }
        const host = context.host(spec);
        if (inspect(spec, entry, host) === destination)
            return [];
        reviewedSource(context, spec, destination, entry);
        const target = root(context, spec, destination);
        // Moving verified, previously registered bytes does not subject a
        // supported historical bundle to today's submission requirements.
        host.run(['validate', target]);
        host.run(['validate', join(target, 'plugins', spec.name)]);
        return [{ spec, entry, host, target }];
    });
    for (const { spec, entry, host, target } of operations) {
        if (inspect(spec, entry, host) === destination)
            continue;
        reviewedSource(context, spec, destination, entry);
        withLayout(configDir, destination, () => trackedHost(context, spec, host, { migrationFrom: original })
            .run(['marketplace', 'add', target]));
        if (inspect(spec, entry, host) !== destination)
            throw new RecoveryRequired('Marketplace relocation could not be confirmed: ' + spec.marketplace);
    }
}
