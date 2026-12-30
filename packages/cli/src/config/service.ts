import { join } from 'node:path';
import type { ConfigurationTargetSummary, DisplayDraft, Draft, HostDraft, ProfileCollection } from '@fbincon/statusline-core/contracts/ui';
import { CONFIG_FILENAME, defaultDisplay, storageDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import { DEFAULT_HOST, validateDraft } from '@fbincon/statusline-core/config/draft';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { revision } from '@fbincon/statusline-platform/hash';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { hostFromSettings, installationIdentity, settingsWithHost } from './host.js';
import { artifact, createStorage, errorDetail, jsonBytes, readDisplaySnapshot, readSettings, readWithConfigurationLock, type Storage } from './storage.js';
import { commit } from '../recovery/files.js';
import { assertClear } from '../recovery/journal.js';
import { readProfiles, resolveProfile } from '../rendering/configuration.js';
import { configuredAgentRows, reconcileAgentRowSettings } from './agent-rows.js';
import { agentRowCapabilities, inspectAgentRowRoute } from '../integration/agent-row-route.js';
import { latestAgentRowEvidence } from '../integration/agent-row-evidence.js';
import { continueStatusLineTakeover } from '../integration/statusline-takeover.js';
import { layoutOf, rolePath, withLayout } from './layout.js';
import { configurationTargetSummary, readTargetSnapshot } from './target-summary.js';
export interface ConfigurationContext {
    configDir: string;
    launch: LaunchSpec;
    hostVersion: () => readonly number[] | null;
}
export interface EffectiveConfig {
    scope: 'user';
    config_path: string;
    installed: boolean;
    display: DisplayDraft;
    host: HostDraft;
    subagent_statusline: {
        enabled: boolean;
        installed: boolean;
        state: string;
    };
    revision: string;
    installation: Record<string, Record<string, unknown>>;
    target_summary?: ConfigurationTargetSummary;
    review_revision?: string;
}
export interface MutationResult {
    changed: boolean;
    effective: EffectiveConfig;
    backup_dir: string | null;
}
export const UNCHANGED = Symbol('unchanged'), DELETE = Symbol('delete');
interface MutationReview { project: string | null; expected?: string }
export type Mutation = (display: DisplayDraft, settings: Record<string, unknown>, host: HostDraft, installed: boolean) => readonly [
    DisplayDraft | typeof UNCHANGED | typeof DELETE,
    Record<string, unknown> | typeof UNCHANGED
];
export function atLeast(version: readonly number[] | null, required: readonly number[]): boolean {
    if (!version)
        return false;
    for (let i = 0; i < required.length; i++) {
        if ((version[i] ?? 0) !== required[i])
            return (version[i] ?? 0) > required[i]!;
    }
    return true;
}
export function publicConfig(effective: EffectiveConfig): Omit<EffectiveConfig, 'revision' | 'installation' | 'target_summary'> {
    const { revision: _revision, installation: _installation, target_summary: _target, ...result } = effective;
    return result;
}
export function draft(effective: EffectiveConfig): Draft { return { display: effective.display, host: effective.host }; }
export class ConfigurationService {
    constructor(public readonly context: ConfigurationContext, public readonly io: Storage = createStorage()) { }
    agentRowRoute(settings: Record<string, unknown>, requested: boolean, version = this.context.hostVersion()) {
        return inspectAgentRowRoute({ ...this.context, io: this.io, version }, settings, requested, {evidence: false});
    }
    snapshot(display: DisplayDraft, settings: Record<string, unknown>, requestedRows?: boolean): EffectiveConfig {
        const { configDir, launch } = this.context;
        const { host, installed } = hostFromSettings(settings, launch);
        const version = this.context.hostVersion(), capabilities = agentRowCapabilities(version);
        const rows = requestedRows ?? (display.subagents.enabled || configuredAgentRows(display, readProfiles(configDir, this.io)[0]));
        const route = this.agentRowRoute(settings, rows, version);
        const installation = installationIdentity(settings, launch, route.legacyOwner);
        const legacy = String(installation.subagentStatusLine!.state);
        let state = capabilities.legacy ? legacy : capabilities.mod ? 'absent' : 'unsupported';
        if (route.installationId || route.preference !== 'auto') {
            // Revisions bind edits to the reviewed route. Session timestamps must never stale a draft.
            installation.agentRows = { preference: route.preference, generation: route.installationId && revision(route.installationId), mode: route.mode };
        }
        if (route.modBound) {
            // Session evidence is observational. Damaged evidence belongs in doctor and must not block a display save.
            try {
                const observed = latestAgentRowEvidence(configDir, route.installationId, version?.join('.') ?? '');
                state = observed.verifiedAt !== null ? 'mod-verified' : observed.loadedAt !== null ? 'mod-loaded' : 'mod-pending';
            } catch { state = 'mod-unverified'; }
        } else if (route.mode === 'standby') state = 'standby';
        else if (route.mode === 'preserve' && legacy === 'foreign') state = 'foreign';
        else if (route.mode === 'builtin' && ['restricted', 'mod-disabled', 'mod-failed', 'unavailable'].includes(route.reason)) state = route.reason;
        const rowInstalled = route.modBound || state === 'owned' ||
            (state === 'standby' && capabilities.legacy && legacy === 'owned');
        const configPath = rolePath(configDir, 'display');
        return {
            scope: 'user', config_path: configPath, installed, display, host,
            subagent_statusline: { enabled: display.subagents.enabled, installed: rowInstalled, state },
            revision: revision({ revision_version: 1, display, host, installation,
                ...(configPath === join(configDir, CONFIG_FILENAME) ? {} : { config_path: configPath }) }), installation,
        };
    }
    read(): EffectiveConfig {
        return this.io.lock(this.context.configDir, () => {
            const [display] = readDisplaySnapshot(this.context.configDir, this.io);
            const [settings] = readSettings(this.context.configDir, this.io);
            return this.snapshot(display, settings);
        });
    }
    private summarizeUser(display: DisplayDraft, settings: Record<string, unknown>, collection: ProfileCollection, project: string | null) {
        const effective = this.snapshot(display, settings, configuredAgentRows(display, collection));
        const active = project === null ? null : resolveProfile(display, collection, { kind: 'project', path: project }).configuration;
        return { ...effective, target_summary: configurationTargetSummary(this.context.configDir, effective, active) };
    }
    private reviewedUser(display: DisplayDraft, settings: Record<string, unknown>, collection: ProfileCollection, project: string | null) {
        const effective = this.summarizeUser(display, settings, collection, project);
        return { ...effective, review_revision: revision({ review_version: 1, configuration: effective.revision,
            target: effective.target_summary, collection }) };
    }
    /** The review binds the user-default snapshot and project resolution without creating a lock file. */
    readReviewedUser(project: string | null) {
        const { configDir } = this.context;
        return readTargetSnapshot(configDir, () => withLayout(configDir, layoutOf(configDir), () => {
            const [display] = readDisplaySnapshot(configDir, this.io), [settings] = readSettings(configDir, this.io);
            const [collection] = readProfiles(configDir, this.io);
            return this.reviewedUser(display, settings, collection, project);
        }));
    }
    /** Take a coherent portable snapshot without creating a configuration lock. */
    readDraftForExport(): Draft {
        const { configDir, launch } = this.context;
        return readWithConfigurationLock(configDir, () => {
            const [display] = readDisplaySnapshot(configDir, this.io);
            const [settings] = readSettings(configDir, this.io);
            return { display, host: hostFromSettings(settings, launch).host };
        });
    }
    /** Setup can save a display before integration; this never applies host preferences. */
    saveDisplay(value: unknown, expectedRevision: string, beforeCommit: () => void = () => {}): MutationResult {
        const parsed = validateDisplay(value), { configDir } = this.context;
        return this.io.lock(configDir, () => {
            assertClear(configDir);
            const [display, raw] = readDisplaySnapshot(configDir, this.io), [settings] = readSettings(configDir, this.io);
            if (this.snapshot(display, settings).revision !== expectedRevision)
                throw new ConfigError('errors.service.status_line_configuration_changed_while_the_editor', {}, 'configuration_conflict');
            beforeCommit();
            const desired = jsonBytes(storageDisplay(parsed)), path = rolePath(configDir, 'display');
            const backup = raw?.equals(desired) ? null : commit(configDir, 'setup-display', [{ ...artifact(path, raw, CONFIG_FILENAME), desired }], this.io);
            return { changed: backup !== null, effective: this.snapshot(parsed, settings), backup_dir: backup };
        });
    }
    mutate(action: string, mutation: Mutation, tolerateInvalidDisplay = false, review?: MutationReview): MutationResult {
        const { configDir, launch } = this.context;
        return this.io.lock(configDir, () => {
            assertClear(configDir);
            const [display, displayRaw] = readDisplaySnapshot(configDir, this.io, tolerateInvalidDisplay);
            const [settings, settingsRaw] = readSettings(configDir, this.io);
            const { host, installed } = hostFromSettings(settings, launch);
            let collection: ProfileCollection | undefined;
            if (review?.expected !== undefined) {
                [collection] = readProfiles(configDir, this.io);
                if (this.reviewedUser(display, settings, collection, review.project).review_revision !== review.expected)
                    throw new ConfigError('configuration_target.conflict', {}, 'configuration_conflict');
            }
            const [newDisplay, proposedSettings] = mutation(display, settings, host, installed);
            const profiles = collection ?? readProfiles(configDir, this.io)[0];
            const observed = (display: DisplayDraft, settings: Record<string, unknown>) => review
                ? this.reviewedUser(display, settings, profiles, review.project)
                : this.snapshot(display, settings);
            const newSettings = newDisplay === UNCHANGED ? proposedSettings : reconcileAgentRowSettings(this,
                proposedSettings === UNCHANGED ? settings : proposedSettings,
                newDisplay === DELETE ? defaultDisplay() : newDisplay, profiles);
            const displayBytes = newDisplay === DELETE ? null : newDisplay === UNCHANGED ? displayRaw : jsonBytes(storageDisplay(validateDisplay(newDisplay)));
            const displayChanged = newDisplay !== UNCHANGED && (displayBytes === null ? displayRaw !== null : !displayRaw?.equals(displayBytes));
            // Settings use semantic comparison, retaining unrelated values and their original bytes on a no-op.
            const settingsChanged = newSettings !== UNCHANGED && !equalSettings(newSettings, settings);
            if (!displayChanged && !settingsChanged)
                return { changed: false, effective: observed(display, settings), backup_dir: null };
            const displayPath = rolePath(configDir, 'display'), settingsPath = join(configDir, 'settings.json');
            const artifacts = [...(displayChanged ? [artifact(displayPath, displayRaw, CONFIG_FILENAME)] : []), ...(settingsChanged ? [artifact(settingsPath, settingsRaw)] : [])];
            let backup: string | null;
            try {
                const changes = artifacts.map(item => ({ ...item, desired: item.path === settingsPath ? Buffer.from(pythonJson(newSettings, { ensureAscii: false, indent: 2, allowNan: true }) + '\n') : displayBytes }));
                if (settingsChanged) {
                    const takeover = continueStatusLineTakeover(configDir, this.io, settings.statusLine, newSettings.statusLine);
                    if (takeover) changes.push(takeover);
                }
                backup = commit(configDir, action, changes, this.io);
            }
            catch (exc) {
                if (exc instanceof ConfigError && exc.code === 'configuration_conflict') throw exc;
                throw new ConfigError('errors.service.configuration_update_failed', { exc: errorDetail(exc), suffix: '' }, 'io_error');
            }
            return {
                changed: true,
                effective: observed(newDisplay === DELETE ? defaultDisplay() : newDisplay === UNCHANGED ? display : newDisplay, newSettings === UNCHANGED ? settings : newSettings),
                backup_dir: backup,
            };
        });
    }
    apply(value: unknown, expectedRevision?: string, beforeCommit?: () => void, activeProject?: string | null): MutationResult {
        const parsed = validateDraft(value, true);
        return this.mutate('config-apply', (display, settings) => {
            beforeCommit?.();
            if (activeProject === undefined && expectedRevision !== undefined &&
                this.snapshot(display, settings).revision !== expectedRevision)
                throw new ConfigError('errors.service.status_line_configuration_changed_while_the_editor', {}, 'configuration_conflict');
            return [parsed.display, settingsWithHost(settings, this.context.launch, parsed.host)];
        }, false, activeProject === undefined ? undefined : { project: activeProject, expected: expectedRevision });
    }
    reset(): MutationResult {
        return this.mutate('config-reset', (_display, settings, _host, installed) => [DELETE, installed ? settingsWithHost(settings, this.context.launch, DEFAULT_HOST) : UNCHANGED], true);
    }
}
