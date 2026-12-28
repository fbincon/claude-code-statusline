import { lstatSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { FILE_RULES, PRODUCT_ROOT, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { PACKAGE_COMPATIBILITY, compatibility } from '@fbincon/statusline-core/management/compatibility';
import { nonBlankPath } from '@fbincon/statusline-core/integration/binding';
import { normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import { revision } from '@fbincon/statusline-platform/hash';
import { directoryIdentity, type LayoutRecord } from '@fbincon/statusline-platform/layout';
import { assertHostSessionsClosed, migrationFile } from '@fbincon/statusline-platform/migration';
import { boundPackage, productIdentity, readPackageManifest } from '@fbincon/statusline-platform/npm';
import { assertBridgeQuiescent } from '@fbincon/statusline-platform/terminal/bridge';
import { layoutRecord, needsMigration, sameRuntimeRoot, withLayout } from '../config/layout.js';
import { parseShortcutDocument } from '../config/shortcut-document.js';
import type { InstallContext } from '../integration/model.js';
import { previousBinding } from '../integration/ownership.js';
import { readPluginPreferences } from '../integration/plugin-preferences.js';
import { packageConfigurationBytes, reviewConfiguration } from '../management/configuration.js';
import { assertPackageLayoutQuiescent } from '../management/quiescence.js';
import { assertClear } from '../recovery/journal.js';
import { runtimeDirectories } from '../runtime/context.js';
import { assertRuntimeReplaysDrained } from '../runtime/migration.js';
import { assertSourcesQuiescent } from '../sources/migration.js';
import { externalPlan, inventory, type Entry, type Roots } from './inventory.js';
import { planPluginMigration, type PluginMigrationPlan } from './plugins.js';

export interface MigrationPlan extends Roots {
    directoryIdentity: string;
    previous: LayoutRecord | null;
    prefix: string | null;
    bindingRevision: string;
    settingsRevision: string;
    plugins: PluginMigrationPlan | null;
    entries: Entry[];
    reconciled: string[];
}

export function assertDrained(directory: string, prefix: string | null, overrides: string[]): void {
    const { sessionsDir } = runtimeDirectories(directory);
    for (const root of new Set([join(directory, 'sessions'), sessionsDir])) assertHostSessionsClosed(root);
    assertBridgeQuiescent(directory);
    assertSourcesQuiescent(directory);
    assertRuntimeReplaysDrained(directory, overrides);
    assertPackageLayoutQuiescent(directory, prefix ?? undefined);
}

/** Do not make an old, still-bound CLI switch to files it cannot read. An
 * independently installed candidate must first be connected to this root. */
export function installation(context: InstallContext, layout: Layout) {
    const binding = withLayout(context.configDir, layout, () => previousBinding(context.configDir, context.io));
    let prefix: string | null = null;
    let inventory: string | null = null;
    if (binding) {
        const same = (a: string, b: string) => normalizedPath(resolvedPath(a)) === normalizedPath(resolvedPath(b));
        if (!same(binding.executable, context.launch.executable) || binding.args.length !== context.launch.args.length ||
            binding.args.some((arg, index) => arg !== context.launch.args[index] && !(binding.args.length === 1 &&
                isAbsolute(arg) && isAbsolute(context.launch.args[index]!) && same(arg, context.launch.args[index]!))))
            throw new ConfigError('migration.binding_mismatch', {}, 'configuration_conflict');
        const located = boundPackage(binding.args.length === 1 ? binding.args[0]! : binding.executable);
        if (located) {
            prefix = located.prefix;
            const identity = productIdentity(located.package, prefix ?? '');
            if (!identity?.inventory_sha256 || compatibility(readPackageManifest(located.package).statuslineCompatibility,
                identity.version).installation_layout !== 2)
                throw new ConfigError('migration.binding_incompatible', {}, 'configuration_conflict');
            inventory = identity.inventory_sha256;
        }
    }
    return { prefix, bindingRevision: revision({ launch: context.launch, binding, inventory }) };
}

export function hostRevision(directory: string): string {
    return revision(([FILE_RULES.settings, FILE_RULES['plugin-registry'], FILE_RULES['marketplace-registry']]).map(rule =>
        migrationFile({ root: directory, path: join(directory, rule.path), maximum: rule.maxBytes })));
}

/** Check format compatibility without saving, normalizing or refreshing any
 * source. Package rollback separately checks the actual target reader. */
export function assertConfigurationReadable(context: InstallContext, layout: Layout): void {
    withLayout(context.configDir, layout, () => {
        const bytes = packageConfigurationBytes(context.configDir);
        const { conflicts } = reviewConfiguration(bytes, PACKAGE_COMPATIBILITY);
        const shortcuts = bytes[FILE_RULES.shortcuts.path];
        if (shortcuts) {
            const document = parseShortcutDocument(shortcuts);
            if (!document || document === 'future') conflicts.push(FILE_RULES.shortcuts.path);
        }
        if (conflicts.length) throw new ConfigError('migration.configuration_unsupported',
            { files: conflicts.join(', ') }, 'configuration_conflict');
        readPluginPreferences(context);
    });
}

export function movedRoots(roots: Roots): string[] {
    return roots.external?.target ? [roots.external.source, roots.external.target] : [];
}

export function planMigration(context: InstallContext, to: Layout, destination?: string): MigrationPlan {
    const directory = context.configDir, root = join(directory, PRODUCT_ROOT);
    const previous = layoutRecord(directory), from = previous?.active ?? 'legacy';
    if (!previous && lstatSync(root, { throwIfNoEntry: false }))
        throw new ConfigError('migration.ownership', { path: root }, 'configuration_conflict');
    if (!previous && !needsMigration(directory) && !destination)
        throw new ConfigError('migration.incomplete', { path: directory }, 'configuration_conflict');
    assertClear(directory);
    const override = nonBlankPath(process.env.CLAUDE_STATUSLINE_RUNTIME_DIR);
    const external = externalPlan(directory, override && resolve(override), destination);
    if (external?.target && previous?.runtime) {
        const active = previous.runtime;
        if (!sameRuntimeRoot(active.target, external.source) || active.targetIdentity !== external.sourceIdentity)
            throw new ConfigError('migration.runtime_select', { path: active.target }, 'configuration_conflict');
        if ([...active.prior, active].some(item => sameRuntimeRoot(item.source, external.target!)))
            throw new ConfigError('migration.runtime_target', { path: external.target }, 'configuration_conflict');
    }
    const roots = { directory, from, to, external };
    const { prefix, bindingRevision } = installation(context, from);
    assertDrained(directory, prefix, movedRoots(roots));
    assertConfigurationReadable(context, from);
    const { entries, reconciled } = inventory(context, roots, previous);
    const plugins = from === to ? null : planPluginMigration(context, from, to, true);
    return { ...roots, directoryIdentity: directoryIdentity(directory), previous, entries, reconciled, plugins, prefix,
        bindingRevision, settingsRevision: hostRevision(directory) };
}
