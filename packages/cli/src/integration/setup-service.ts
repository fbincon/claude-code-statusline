import * as fs from 'node:fs';
import { dirname } from 'node:path';
import type { ConfigurationTargetSummary, Draft } from '@fbincon/statusline-core/contracts/ui';
import type { SetupConnection, SetupFacts } from '@fbincon/statusline-core/editor/setup';
import { text, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { configurationTargetFacts } from '@fbincon/statusline-core/editor/target-summary';
import { supportedNode, NODE_RUNTIME_RANGE } from '@fbincon/statusline-core/node-runtime';
import { CONFIG_FILENAME, storageDisplay } from '@fbincon/statusline-core/config/display';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { readDisplaySnapshot, readSettings, jsonBytes } from '../config/storage.js';
import { ensureLayout, layoutOf, layoutPath, needsMigration, withInstallationLayout, type Layout } from '../config/layout.js';
import { resolveExternalEditorEnabled, resolveNativeEditorEnabled, loadRuntime } from '../config/backend-preferences.js';
import { ConfigurationService, atLeast, draft, type EffectiveConfig, type MutationResult } from '../config/service.js';
import { readProfiles, resolveProfile } from '../rendering/configuration.js';
import { localizedError } from '../errors.js';
import { assertClear, hash } from '../recovery/journal.js';
import { SKILL, EXTERNAL, OWNER_FILE, NATIVE, RUNTIME, AGENT_ROWS, type InstallContext, type ChangeResult } from './model.js';
import { safeTarget } from './paths.js';
import { FIRST_INSTALL_ICONS, install } from './install.js';
import { doctor } from './doctor.js';
import { owner } from './mod-ownership.js';
import { fileFingerprint } from './install-review.js';
import { cliCommandHint } from './command-hint.js';
import { configurationTargetSummary, summaryProject } from '../config/target-summary.js';

export interface SetupInspection extends SetupFacts {
    revision: string | null;
    fingerprints: Record<string, string>;
    layout: Layout;
    preview: ChangeResult | null;
    installationRevision: string | null;
    targetSummary: ConfigurationTargetSummary | null;
}
const message = (error: unknown): string | LocalizedText => error instanceof ConfigError ? localizedError(error) : error instanceof Error ? error.message : String(error);
export function configurationService(context: InstallContext): ConfigurationService {
    return new ConfigurationService({ configDir: context.configDir, launch: context.launch, hostVersion: () => context.version }, context.io);
}
export function setupConnection(effective: EffectiveConfig): SetupConnection {
    const state = effective.installation.statusLine?.state;
    return state === 'owned' || state === 'absent' || state === 'foreign' ? state : 'unknown';
}
/** No locks, mkdir, write probes, plugin commands or recovery writes before review. */
export function inspectSetup(context: InstallContext, project = process.cwd()): SetupInspection {
    return withInstallationLayout(context.configDir, () => inspectSetupPlan(context, project));
}
function inspectSetupPlan(context: InstallContext, project: string): SetupInspection {
    const directory = context.configDir;
    const pathAt = (file: string, ...parts: string[]) => layoutPath(directory, file, ...parts);
    const facts: SetupInspection = { checks: [], resources: [], notes: [], draft: null, hasDisplay: false, connection: 'unknown', canSave: true,
        canIntegrate: true, revision: null, fingerprints: {}, layout: layoutOf(directory), preview: null, installationRevision: null, targetSummary: null };
    const ownedArtifacts: string[] = [];
    const check = (action: () => void, display = false) => {
        try { action(); }
        catch (error) { facts.checks.push({ level: 'ERROR', message: message(error) }); facts.canIntegrate = false; if (display) facts.canSave = false; }
    };
    facts.checks.push({ level: supportedNode(process.versions.node) ? 'OK' : 'ERROR', message: text('setup.node', { version: process.versions.node, supported: NODE_RUNTIME_RANGE }) });
    if (!supportedNode(process.versions.node)) facts.canSave = facts.canIntegrate = false;
    check(() => {
        fs.accessSync(context.launch.executable, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
        facts.checks.push({ level: 'OK', message: text('doctor.doctor.executable', { executable: context.launch.executable }) });
    }, true);
    const compatible = atLeast(context.version, [2, 1, 205]);
    facts.checks.push({ level: compatible ? 'OK' : 'WARN', message: text('setup.host', { version: context.version?.join('.') ?? text('setup.value.unknown') }) });
    if (!compatible) facts.canIntegrate = false;
    check(() => {
        const installation = context.installationIdentity?.();
        facts.installationRevision = installation?.revision ?? null;
        if (installation?.requiresReview)
            throw new ConfigError('package.reason_install_build_review', {}, 'configuration_conflict');
    });
    check(() => {
        safeTarget(directory, pathAt(CONFIG_FILENAME));
        let parent = context.configDir;
        while (!fs.existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
        if (!fs.statSync(parent).isDirectory()) throw new Error('Not a configuration directory: ' + parent);
        fs.accessSync(parent, fs.constants.W_OK | fs.constants.X_OK);
        assertClear(context.configDir);
        facts.checks.push({ level: 'OK', message: text('setup.directory', { path: context.configDir }) });
    }, true);
    check(() => {
        const [display, raw] = readDisplaySnapshot(context.configDir, context.io);
        const [settings] = readSettings(context.configDir, context.io);
        const [profiles] = readProfiles(context.configDir, context.io), service = configurationService(context);
        const effective = service.snapshot(display, settings);
        facts.draft = draft(effective); facts.revision = effective.revision; facts.hasDisplay = raw !== null;
        facts.connection = setupConnection(effective);
        const path = summaryProject(project);
        const active = path === null ? null : resolveProfile(display, profiles, { kind: 'project', path }).configuration;
        facts.targetSummary = configurationTargetSummary(directory, effective, active);
        facts.notes.push(text('setup.target', { path: context.configDir, profiles: profiles.profiles.length, bindings: profiles.bindings.length }));
        facts.notes.push(...configurationTargetFacts(facts.targetSummary, 'setup'));
        facts.checks.push({ level: 'OK', message: text(facts.hasDisplay ? 'setup.display_valid' : 'setup.display_defaults') });
    }, true);
    check(() => {
        const { configDir, io } = context;
        const modes = loadRuntime(configDir, io);
        const enabledText = (enabled: boolean) => text(enabled ? 'values.on' : 'values.off');
        facts.notes.push(text('setup.preferences', {
            native: enabledText(resolveNativeEditorEnabled(configDir, undefined, undefined, io)),
            external: enabledText(resolveExternalEditorEnabled(configDir, undefined, io)),
            timing: enabledText(modes.native_timing),
            live: enabledText(modes.live_metrics),
        }));
    });
    check(() => {
        for (const spec of [NATIVE, RUNTIME, AGENT_ROWS]) {
            const marker = owner(context.configDir, spec, context.io, true);
            if (marker) ownedArtifacts.push(...Object.keys(marker.files).map(name => pathAt(spec.name, name)));
        }
        const planned = install(context, { dryRun: true });
        facts.preview = planned;
        facts.resources = planned.changedPaths;
        facts.notes.push(text('setup.plugins', { native: text('setup.value.' + (planned.nativeState ?? 'unknown')) }));
        facts.checks.push({ level: 'OK', message: text('setup.ownership') });
    });
    const displayPaths = new Set([CONFIG_FILENAME, 'settings.json', FILE_RULES.profiles.path].map(path => pathAt(path)));
    const paths = new Set([
        ...(['external-editor', 'native-editor', 'collection', 'binding', 'agent-route', 'plugin-preferences',
            'sources', 'plugin-registry', 'marketplace-registry'] as const).map(role => FILE_RULES[role].path),
        ...[SKILL, EXTERNAL].flatMap(name => ['skills/' + name + '/SKILL.md', 'skills/' + name + '/' + OWNER_FILE]),
        ...[NATIVE, RUNTIME, AGENT_ROWS].flatMap(spec => [spec.name, spec.name + '/' + OWNER_FILE])].map(path => pathAt(path)));
    for (const path of ownedArtifacts) paths.add(path);
    for (const file of facts.preview?.review.files ?? [])
        if (file.owner !== 'installation') paths.add(file.path);
    // Foreign integration paths can block integration without blocking a safe display save.
    for (const path of displayPaths) check(() => { facts.fingerprints[path] = fileFingerprint(context, path); }, true);
    for (const path of paths) if (!displayPaths.has(path)) check(() => { facts.fingerprints[path] = fileFingerprint(context, path); });
    facts.canSave &&= facts.draft !== null;
    facts.canIntegrate &&= facts.canSave;
    const displayPath = pathAt(CONFIG_FILENAME);
    const firstDisplayPaths = [displayPath, pathAt(FILE_RULES.profiles.path), pathAt(FILE_RULES.binding.path)];
    if (facts.canSave && !facts.hasDisplay && facts.resources.includes(displayPath) &&
        firstDisplayPaths.every(path => facts.fingerprints[path] === 'absent')) {
        facts.initialIcons = FIRST_INSTALL_ICONS;
        facts.checks.push({ level: 'OK', message: text('install.initial_icons_planned') });
    }
    if (needsMigration(directory))
        facts.notes.push(text('migration.available', { command: cliCommandHint(context.launch, 'migrate', '--dry-run', '--config-dir', directory) }));
    return facts;
}
export function assertSetupUnchanged(context: InstallContext, inspection: SetupInspection, displaySaved = false,
    verifyInstallation = false): void {
    assertClear(context.configDir);
    if (layoutOf(context.configDir) !== inspection.layout) throw new ConfigError('setup.conflict', {}, 'configuration_conflict');
    if (verifyInstallation) {
        const installation = context.installationIdentity?.();
        if (installation?.requiresReview || (installation?.revision ?? null) !== inspection.installationRevision)
            throw new ConfigError('setup.conflict', {}, 'configuration_conflict');
    }
    for (const [path, before] of Object.entries(inspection.fingerprints)) {
        if (displaySaved && path === layoutPath(context.configDir, CONFIG_FILENAME)) continue;
        if (fileFingerprint(context, path) !== before) throw new ConfigError('setup.conflict', {}, 'configuration_conflict');
    }
    const project = inspection.targetSummary?.project;
    if (project && inspection.draft) {
        const [profiles] = readProfiles(context.configDir, context.io);
        const resolved = resolveProfile(inspection.draft.display, profiles, { kind: 'project', path: project.path }).configuration;
        if (resolved.profile_id !== project.profile_id || resolved.profile_name !== project.profile_name ||
            resolved.project_root !== project.project_root || resolved.reason !== project.reason)
            throw new ConfigError('setup.conflict', {}, 'configuration_conflict');
    }
}
export interface SetupApplied {
    stage: 'review' | 'display' | 'integration' | 'verified';
    saved: MutationResult | null;
    installed: ChangeResult | null;
    error: string | LocalizedText | null;
    errorCode?: string;
    checks: ReturnType<typeof doctor>;
}
/** Display and integration have separate durable commits; partial success is never called rollback. */
export function applySetup(context: InstallContext, inspection: SetupInspection, candidate: Draft, integrate: boolean,
    report: (stage: 'display' | 'integration', changed: boolean) => void = () => {}): SetupApplied {
    const result: SetupApplied = { stage: 'review', saved: null, installed: null, error: null, checks: [] };
    try {
        return withInstallationLayout(context.configDir, () => {
            if (!inspection.canSave || integrate && !inspection.canIntegrate || !inspection.revision)
                throw new ConfigError('setup.blocked', {}, 'setup_blocked');
            assertSetupUnchanged(context, inspection, false, integrate);
            ensureLayout(context.configDir);
            result.saved = configurationService(context).saveDisplay(candidate.display, inspection.revision,
                () => assertSetupUnchanged(context, inspection, false, integrate));
            result.stage = 'display'; report('display', result.saved.changed);
            if (!integrate) return result;
            result.installed = install(context, { initializeDisplay: false, beforeCommit: () => {
                assertSetupUnchanged(context, inspection, true, true);
                if (hash(context.io.read(layoutPath(context.configDir, CONFIG_FILENAME))) !== hash(jsonBytes(storageDisplay(result.saved!.effective.display))))
                    throw new ConfigError('setup.conflict', {}, 'configuration_conflict');
            } });
            result.stage = 'integration'; report('integration', result.installed.changed);
            if (result.installed.failed) throw new ConfigError('setup.integration_failed', {}, 'setup_integration_failed');
            result.checks = doctor(context);
            if (result.checks.some(row => row.level === 'ERROR')) throw new ConfigError('setup.verification_failed', {}, 'setup_verification_failed');
            result.stage = 'verified';
            return result;
        });
    } catch (error) {
        result.error = message(error);
        if (error instanceof ConfigError) result.errorCode = error.code;
    }
    return result;
}
