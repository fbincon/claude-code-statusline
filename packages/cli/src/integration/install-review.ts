import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { object, ConfigError } from '@fbincon/statusline-core/config/validation';
import { text, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { revision } from '@fbincon/statusline-platform/hash';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { layoutOf, layoutPath, layoutRecord, needsMigration } from '../config/layout.js';
import { UI_FILENAME } from '../config/preferences.js';
import { hash } from '../recovery/journal.js';
import { AGENT_ROW_ROUTE_FILE, type AgentRowInstallPlan } from './agent-row-route.js';
import { cliCommandHint } from './command-hint.js';
import type { InstallPreferencePlan } from './install-preferences.js';
import { AGENT_ROWS, EXTERNAL, HOST_PLUGINS, NATIVE, OWNER_FILE, RUNTIME, SKILL, type ChangeResult, type InstallContext, type InstallOptions,
    type InstallReview, type InstallReviewFile, type PluginReview } from './model.js';
import { agentRowPluginRequest, planPluginReview } from './plugin-review.js';
import { safeTarget, type Change } from './transaction.js';
import type { StatusLineTakeoverPlan } from './statusline-takeover.js';

const sortedUnique = (items: readonly string[]) => [...new Set(items)].sort();

/** Fingerprint identity, bytes, and permission mode without opening a linked or nonregular file. */
export function fileFingerprint(context: InstallContext, path: string) {
    safeTarget(context.configDir, path);
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!stat) return 'absent';
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('Not a configuration file or directory: ' + path);
    const mode = process.platform === 'win32' ? null : Number(stat.mode & 0o7777n);
    return revision([stat.dev.toString(), stat.ino.toString(), stat.birthtimeNs.toString(), mode,
        stat.isDirectory() ? 'directory' : hash(context.io.read(path))]);
}

function settingsFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
    return sortedUnique([...Object.keys(before), ...Object.keys(after)]).flatMap(field => {
        const old = before[field], desired = after[field];
        if (equalSettings(old, desired)) return [];
        if (field === 'hooks' || field === 'enabledPlugins') {
            const left = object(old) ? old : {};
            const right = object(desired) ? desired : {};
            const differences = sortedUnique([...Object.keys(left), ...Object.keys(right)])
                .filter(key => !equalSettings(left[key], right[key])).map(key => field + '.' + key);
            if (differences.length) return differences;
        }
        return [field];
    });
}

interface Input {
    changes: Change[];
    settings: Record<string, unknown>;
    updatedSettings: Record<string, unknown>;
    preferences: InstallPreferencePlan | null;
    routing: AgentRowInstallPlan | null;
    disabled: ReadonlySet<string>;
    statusLineTakeover: StatusLineTakeoverPlan;
}

export function buildInstallReview(context: InstallContext, options: InstallOptions, input: Input): InstallReview {
    const { configDir } = context, { preferences, routing, disabled } = input, uninstall = preferences === null;
    const packageIdentity = context.installationIdentity?.();
    const spec = [NATIVE, RUNTIME, AGENT_ROWS];
    const explicit = (name: string) => options.enablePlugins?.some(value => HOST_PLUGINS[value].name === name) ?? false;
    const rowRequest = routing && agentRowPluginRequest(context, routing);
    const plans = spec.map((item, i) => planPluginReview(context, item, input.settings, {
        requested: i === 0 ? preferences?.native ?? false
            : i === 1 ? preferences?.runtime ?? false : !!routing && (routing.wantMod || routing.reason === 'mod-disabled'),
        hostDisabled: disabled.has(item.name), explicitEnable: explicit(item.name), remove: uninstall,
        ...(item === AGENT_ROWS && rowRequest ? rowRequest : {}),
    }));
    const files: InstallReviewFile[] = [];
    const toFiles = (changes: Change[], owner: InstallReviewFile['owner']) => {
        for (const change of changes)
            if (!files.some(file => file.path === change.path))
                files.push({ path: change.path, change: change.desired === null ? 'remove' : change.raw === null ? 'create' : 'replace', owner });
    };
    toFiles(input.changes, 'configuration');
    for (const plan of plans) toFiles(plan.changes, 'plugin');
    const backupPaths = sortedUnique(files.map(file => file.path));
    for (const plan of plans) if (plan.evidence?.change) {
        const { path, change } = plan.evidence, existing = files.find(file => file.path === path);
        if (!existing) files.push({ path, change, owner: 'plugin' });
        else if (existing.change !== change) existing.change = 'replace';
    }
    const fields = settingsFields(input.settings, input.updatedSettings);
    for (const { plugin, actions } of plans.map(plan => plan.review)) {
        if (actions.some(action => ['install', 'uninstall', 'enable', 'disable'].includes(action)))
            fields.push('enabledPlugins.' + plugin);
    }
    const restartRequired = files.some(file => file.path === join(configDir, 'settings.json') ||
        file.owner === 'plugin' || file.path.startsWith(join(configDir, 'skills'))) ||
        plans.some(plan => plan.review.actions.some(action => action !== 'validate' && action !== 'verify'));
    const statusLineRestoration = input.statusLineTakeover.restore?.review;
    const preview = {
        configDir, layout: layoutOf(configDir), migrationAvailable: needsMigration(configDir),
        packageReviewRequired: packageIdentity?.requiresReview ?? false,
        files, backupRoot: layoutPath(configDir, FILE_RULES.backups.path),
        backupPaths,
        settingsFields: sortedUnique(fields), restartRequired,
        ...(statusLineRestoration ? { statusLineRestoration } : {}),
        preferences: preferences && {
            external: preferences.external, native: preferences.native, nativeTiming: preferences.nativeTiming,
            liveMetrics: preferences.liveMetrics, automaticRefresh: preferences.automaticRefresh,
            linkedLegacySwitch: preferences.linkedLegacySwitch,
        },
        plugins: plans.map(plan => plan.review),
    };
    const paths = [
        ...(['display', 'profiles', 'sources', 'external-editor', 'native-editor', 'collection', 'binding',
            'settings', 'agent-route', 'plugin-preferences', 'plugin-registry', 'marketplace-registry'] as const)
            .map(role => layoutPath(configDir, FILE_RULES[role].path)),
        layoutPath(configDir, UI_FILENAME),
        ...[SKILL, EXTERNAL].flatMap(name => [join(configDir, 'skills', name, 'SKILL.md'), join(configDir, 'skills', name, OWNER_FILE)]),
        ...plans.flatMap(plan => plan.inputs), ...preview.backupPaths,
    ];
    const observed = sortedUnique(paths).map(path => {
        try { return [path, fileFingerprint(context, path)]; }
        catch { return [path, 'unverified']; }
    });
    const prepared = [...input.changes, ...plans.flatMap(plan => plan.changes)].map(change => {
        const existing = hash(change.raw);
        // Review the intended route or takeover without binding the random
        // generation and archive UUID, which are chosen on publication.
        if (change.name === AGENT_ROW_ROUTE_FILE)
            return [change.path, existing, { mode: routing?.mode ?? null, preference: routing?.preference ?? null,
                reason: routing?.reason ?? null, desired: change.desired === null ? 'remove' : 'write' }];
        if (change.name === FILE_RULES['statusline-takeover'].path && input.statusLineTakeover.captureRevision)
            return [change.path, existing, input.statusLineTakeover.captureRevision];
        return [change.path, existing, hash(change.desired)];
    });
    const expected = revision({
        ...preview, plugins: preview.plugins.map(({ loadedAt: _loaded, usedAt: _used, ...plugin }) => plugin),
        action: uninstall ? 'uninstall' : 'install', launch: context.launch, host: context.version,
        node: process.versions.node, blocked: plans.map(plan => plan.blocked),
        requested: { force: options.force === true, enablePlugins: options.enablePlugins ?? [] },
        observed, prepared, evidence: plans.map(plan => plan.evidence?.signature ?? null),
        packageIdentity: packageIdentity?.revision ?? null,
    });
    // The layout and prefix are bound above. Their create-only records are
    // published under separate locks before the file transaction rechecks
    // this revision. Neither belongs to a configuration backup.
    if (!uninstall) {
        if (preview.layout === 'current' && !layoutRecord(configDir))
            files.push({ path: join(configDir, FILE_RULES.layout.path), change: 'create', owner: 'installation' });
        if (packageIdentity?.registration)
            files.push({ path: packageIdentity.registration, change: 'create', owner: 'installation' });
    }
    return { revision: expected, ...preview };
}

export function assertInstallReview(actual: InstallReview, previous: string | undefined): void {
    if (previous !== undefined && actual.revision !== previous)
        throw new ConfigError('install.review.conflict', {}, 'configuration_conflict');
}

const state = (enabled: boolean) => text(enabled ? 'values.on' : 'values.off');
const evidence = (time: number | null) => time === null ? text('diagnose.status.not_observed') : new Date(time).toISOString();

export function pluginReviewMessage(plan: PluginReview): LocalizedText {
    return text('install.review.plugin', {
        plugin: plan.plugin, requested: state(plan.requested), disabled: state(plan.hostDisabled),
        compatibility: text('package.ui.plugin_' + plan.compatibility),
        registration: text('package.ui.plugin_' + plan.registration),
        source: text('package.ui.plugin_' + plan.source), cache: text('package.ui.plugin_' + plan.cache),
        loaded: evidence(plan.loadedAt), used: evidence(plan.usedAt),
    });
}

export function installationReviewMessages(result: ChangeResult, launch: LaunchSpec, dryRun: boolean,
    includeFiles = true): LocalizedText[] {
    const review = result.review;
    const messages: LocalizedText[] = [];
    if (dryRun) {
        messages.push(text('install.review.revision', { revision: review.revision }));
        if (review.settingsFields.length)
            messages.push(text('install.review.settings', { fields: review.settingsFields.join(', ') }));
        if (review.statusLineRestoration) {
            const restored = review.statusLineRestoration;
            messages.push(text('install.takeover.preview', { path: restored.backup }));
            messages.push(text(restored.truncated ? 'install.takeover.preview_excerpt' : 'install.takeover.preview_value',
                { value: restored.value }));
        }
        if (includeFiles) for (const file of review.files)
            messages.push(text('install.review.file', { action: text('install.review.file_' + file.change), path: file.path }));
        if (review.backupPaths.length) messages.push(text('install.review.backup',
            { path: review.backupRoot, count: review.backupPaths.length }));
        if (review.preferences) {
            const { external, native, nativeTiming, liveMetrics, automaticRefresh, linkedLegacySwitch } = review.preferences;
            messages.push(text('install.review.preferences', {
                external: state(external), native: state(native), timing: state(nativeTiming),
                metrics: state(liveMetrics), refresh: state(automaticRefresh),
            }));
            if (automaticRefresh && !nativeTiming && !liveMetrics) messages.push(text('sources.runtime_required'));
            if (linkedLegacySwitch) messages.push(text('install.review.linked_switch'));
        }
        for (const plan of review.plugins) {
            messages.push(pluginReviewMessage(plan));
            for (const action of plan.actions) messages.push(text('install.review.plugin_action', {
                plugin: plan.plugin, action: text('install.review.action.' + action),
            }));
        }
        if (review.plugins.some(plan => plan.actions.length))
            messages.push(text('install.review.host_unverified'));
    } else if (result.failed) {
        messages.push(text('install.review.file_phase', { count: result.changedPaths.length }));
        for (const stage of result.pluginStages) {
            messages.push(text('install.review.plugin_phase', { plugin: stage.plugin, state: text('install.review.state.' + stage.state) }));
            for (const action of stage.completed) messages.push(text('install.review.plugin_completed', {
                plugin: stage.plugin, action: text('install.review.action.' + action),
            }));
        }
    }
    if (review.restartRequired && (dryRun || result.changed))
        messages.push(text('install.review.restart'));
    if (review.migrationAvailable)
        messages.push(text('migration.available', {
            command: cliCommandHint(launch, 'migrate', '--dry-run', '--config-dir', review.configDir),
        }));
    return messages;
}
