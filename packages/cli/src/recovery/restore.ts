import { classifyInstallationPreference } from '@fbincon/statusline-core/config/backend-preferences';
import { defaultDisplay, SCHEMA_VERSION, validateDisplay } from '@fbincon/statusline-core/config/display';
import { fileRule, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import { emptyProfiles, PROFILE_VERSION, validateProfiles } from '@fbincon/statusline-core/config/profiles';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import type { BackupRestoreFile, BackupRestoreReview, StorageActionResult } from '@fbincon/statusline-core/contracts/storage';
import { SOURCE_REGISTRY_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { integer } from '@fbincon/statusline-core/json';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { readOwnedFileSnapshot } from '@fbincon/statusline-platform/file-access';
import { revision } from '@fbincon/statusline-platform/hash';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { reconcileAgentRowSettings } from '../config/agent-rows.js';
import { decodeEditorShortcuts } from '../config/editor-shortcuts.js';
import { hostFromSettings, settingsWithHost } from '../config/host.js';
import { assertLayoutWritable, rolePath } from '../config/layout.js';
import { decodePreferences } from '../config/preferences.js';
import { ConfigurationService } from '../config/service.js';
import { artifact, jsonBytes, readWithConfigurationLock, type Storage } from '../config/storage.js';
import { previousBinding } from '../integration/ownership.js';
import { safeTarget } from '../integration/paths.js';
import { continueStatusLineTakeover } from '../integration/statusline-takeover.js';
import type { Change } from '../integration/transaction.js';
import { type BackupArtifact, readBackup } from './backups.js';
import { commit } from './files.js';
import { assertClear, hash, RecoveryRequired } from './journal.js';
import {
    applyRegistryRestore, checkRegistryRestoreBindings, planRegistryRestore, registryRestoreFingerprint,
    restoreRegistry, unavailableSourceBindings,
} from './restore-sources.js';

const roles = ['display', 'profiles', 'sources', 'external-editor', 'native-editor', 'collection', 'ui-language', 'shortcuts', 'settings'] as const;
type RestoreRole = typeof roles[number];
type ProductRole = Exclude<RestoreRole, 'settings'>;
const publicRoles = new Set<string>(roles);
const hostOptions = [
    ['padding', 'padding'], ['refresh_interval', 'refreshInterval'], ['hide_vim_mode_indicator', 'hideVimModeIndicator'],
] as const;

type RoleEvidence = Pick<BackupArtifact, 'role' | 'name'>;

export function restorableBackupRole(entry: RoleEvidence): RestoreRole | null {
    if (entry.role === null || !publicRoles.has(entry.role) || fileRule(entry.role).path !== entry.name)
        return null;
    return entry.role as RestoreRole;
}

/** The inventory can advertise supported artifacts without making a claim about current configuration. */
type RestoreEvidence = { artifacts: readonly (RoleEvidence & Pick<BackupArtifact, 'state'> & Partial<Pick<BackupArtifact, 'raw'>>)[] };

export function supportsBackupRestore(record: RestoreEvidence): boolean {
    return record.artifacts.some(entry => {
        const role = restorableBackupRole(entry);
        if (!role) return false;
        if (role !== 'settings') return true;
        if (entry.state === 'absent') return false;
        if (entry.raw === undefined) return true;
        try {
            const settings = entry.raw && settingsValue(entry.raw);
            return !!settings && object(settings.statusLine) && settings.statusLine.type === 'command' &&
                typeof settings.statusLine.command === 'string' && settings.statusLine.command !== '';
        } catch { return false; }
    });
}

interface Target {
    role: FileRole;
    path: string;
    raw: Buffer | null;
    mode: number | null;
    identity: string | null;
}

interface RestorePlan {
    review: BackupRestoreReview;
    changes: Change[];
    registry: ReturnType<typeof planRegistryRestore> | null;
}

function error(reason: string, code: string, params: Record<string, unknown> = {}): ConfigError {
    return new ConfigError('storage.restore.' + reason, params, code);
}

function parse(raw: Buffer): unknown {
    return readJson(decodeUtf8(raw), { duplicate() { throw new Error('Duplicate configuration field'); } });
}

function settingsValue(raw: Buffer | null): Record<string, unknown> {
    if (raw === null) return {};
    // Refuse to rewrite ambiguous shared settings. Preserve all other fields when applying a reviewed merge.
    const value = parse(raw);
    if (!object(value)) throw new Error('Expected Claude settings object');
    return value;
}

function newer(value: unknown, upper: number): boolean {
    try { return integer(value) > BigInt(upper); }
    catch { return false; }
}

function protectFuture(role: ProductRole, path: string, raw: Buffer | null): void {
    if (raw === null) return;
    let future = false;
    try {
        if (role === 'ui-language') future = decodePreferences(path, raw).warning?.key === 'preferences.future_schema';
        else if (role === 'shortcuts') future = decodeEditorShortcuts(raw).warning?.key === 'shortcuts.future';
        else if (role === 'external-editor' || role === 'native-editor' || role === 'collection')
            future = classifyInstallationPreference(role, decodeUtf8(raw), path).state === 'future';
        else {
            const value = readJson(decodeUtf8(raw));
            if (object(value)) {
                if (role === 'display') future = newer(value.schema_version, SCHEMA_VERSION);
                else if (role === 'sources') future = newer(value.version, SOURCE_REGISTRY_VERSION);
                else future = newer(value.version, PROFILE_VERSION) || Array.isArray(value.profiles) && value.profiles.some(profile =>
                    object(profile) && object(profile.display) && newer(profile.display.schema_version, SCHEMA_VERSION));
            }
        }
    } catch { /* A confirmed before-image may replace damaged product configuration. */ }
    if (future) throw error('future_configuration', 'unsupported_schema', { path });
}

function validateProduct(role: ProductRole, path: string, raw: Buffer | null): void {
    if (raw === null) return;
    if (role === 'display') validateDisplay(parse(raw));
    else if (role === 'profiles') validateProfiles(parse(raw));
    else if (role === 'sources') restoreRegistry(raw);
    else if (role === 'shortcuts') {
        const warning = decodeEditorShortcuts(raw).warning?.key;
        if (warning && warning !== 'shortcuts.ignored-bindings') throw new Error('Unsupported shortcut bindings');
    } else if (role === 'ui-language') {
        if (decodePreferences(path, raw).warning !== null) throw new Error('Unsupported language preference');
    } else {
        const document = classifyInstallationPreference(role, decodeUtf8(raw), path);
        if ('error' in document) throw document.error;
    }
}

function sameBytes(left: Buffer | null, right: Buffer | null): boolean {
    return left === right || left !== null && right !== null && left.equals(right);
}

function statusLineOptions(saved: Record<string, unknown>, current: Record<string, unknown>,
    service: ConfigurationService): { settings: Record<string, unknown>; fields: string[] } | null {
    const launch = service.context.launch;
    const before = hostFromSettings(saved, launch), now = hostFromSettings(current, launch);
    if (!before.installed || !now.installed || !object(current.statusLine)) return null;
    const updated = settingsWithHost(current, launch, before.host).statusLine;
    if (!object(updated)) return null;
    const line = { ...current.statusLine }, fields: string[] = [];
    for (const [draft, field] of hostOptions) {
        if (before.host[draft] === now.host[draft]) continue;
        if (Object.hasOwn(updated, field)) line[field] = updated[field];
        else delete line[field];
        fields.push('statusLine.' + field);
    }
    return { settings: fields.length ? { ...current, statusLine: line } : current, fields };
}

function buildPlan(service: ConfigurationService, id: string): RestorePlan {
    const { configDir } = service.context, io = service.io;
    try { assertClear(configDir); }
    catch (cause) {
        if (!(cause instanceof RecoveryRequired)) throw cause;
        throw error('pending', 'configuration_conflict');
    }
    const layout = assertLayoutWritable(configDir), record = readBackup(configDir, id);
    const targets = new Map<FileRole, Target>();
    function target(role: FileRole): Target {
        const prior = targets.get(role);
        if (prior) return prior;
        const path = rolePath(configDir, role);
        try {
            safeTarget(configDir, path);
            const snapshot = readOwnedFileSnapshot(path, fileRule(role).maxBytes);
            const current = { role, path, raw: snapshot?.bytes ?? null, mode: snapshot?.mode ?? null, identity: snapshot?.identity ?? null };
            targets.set(role, current);
            return current;
        } catch { throw error('target_unreadable', 'io_error', { path }); }
    }

    const files: BackupRestoreFile[] = [], changes: Change[] = [], warnings = new Set<string>();
    const internalReview: unknown[] = [];
    const selected = new Map<RestoreRole, BackupArtifact>();
    let preservedCount = 0;
    if (record.verification === 'legacy') warnings.add('legacy_backup');
    for (const entry of record.artifacts) {
        const role = restorableBackupRole(entry);
        if (role === null) {
            preservedCount++;
            warnings.add('integration_preserved');
        } else {
            if (selected.has(role)) throw error('unverified', 'invalid_configuration', { id });
            selected.set(role, entry);
        }
    }
    const desired = new Map<ProductRole, Buffer | null>();
    const sourceEntry = selected.get('sources');
    for (const [role, entry] of selected) {
        if (role === 'settings') continue;
        const current = target(role);
        assertLayoutWritable(configDir, fileRule(role).path);
        protectFuture(role, current.path, current.raw);
        try {
            validateProduct(role, entry.originalPath, entry.raw);
            if (entry.state === 'absent') validateProduct(role, current.path, current.raw);
        } catch { throw error('invalid_snapshot', 'invalid_configuration', { path: entry.originalPath }); }
        desired.set(role, entry.raw);
        if (role === 'shortcuts' && decodeEditorShortcuts(entry.raw).warning?.key === 'shortcuts.ignored-bindings')
            warnings.add('shortcut_compatibility');
        if ((role === 'shortcuts' || role === 'ui-language') && !sameBytes(current.raw, entry.raw))
            warnings.add('editor_reopen');
        if ((role === 'external-editor' || role === 'native-editor' || role === 'collection') && !sameBytes(current.raw, entry.raw))
            warnings.add('integration_refresh');
    }
    const projected = (role: ProductRole) => desired.has(role) ? desired.get(role) ?? null : target(role).raw;

    let registry: RestorePlan['registry'] = null, bindingReview: string | null = null;
    const restoresDisplay = desired.has('display') || desired.has('profiles');
    if (sourceEntry) {
        try {
            const current = target('sources').raw, currentRegistry = restoreRegistry(current);
            const proposal = planRegistryRestore(currentRegistry, restoreRegistry(sourceEntry.raw));
            const replacedDocuments = new Set((['display', 'profiles'] as const).filter(role => desired.has(role)).map(role => fileRule(role).path));
            bindingReview = checkRegistryRestoreBindings(service, currentRegistry, proposal.proposed, replacedDocuments);
            if (sourceEntry.raw === null) desired.set('sources', null);
            else if (proposal.renew.size || revision(proposal.proposed) !== revision(currentRegistry) || current === null) {
                registry = proposal;
                desired.set('sources', jsonBytes(proposal.proposed));
            } else desired.set('sources', current);
            warnings.add('source_permissions_review');
        } catch (cause) {
            if (cause instanceof ConfigError && cause.key === 'storage.restore.binding_conflict') throw cause;
            throw error('invalid_snapshot', 'invalid_configuration', { path: sourceEntry.originalPath });
        }
    }
    const settingsEntry = selected.get('settings');
    for (const [role, bytes] of desired) {
        const current = target(role), entry = selected.get(role)!;
        const changed = !sameBytes(current.raw, bytes);
        const fingerprint = role === 'sources' ? registryRestoreFingerprint : hash;
        files.push({ role, path: current.path, state: entry.state, action: changed ? bytes === null ? 'remove' : 'replace' : 'unchanged',
            current: fingerprint(current.raw), proposed: fingerprint(bytes), fields: [] });
        if (changed) changes.push({
            ...artifact(current.path, current.raw, fileRule(role).path), desired: bytes,
            reviewed: { mode: current.mode, identity: current.identity },
        });
    }
    const projectedDisplays = restoresDisplay || sourceEntry ? (() => {
        const displayBytes = projected('display'), profilesBytes = projected('profiles');
        const display = displayBytes === null ? defaultDisplay() : validateDisplay(parse(displayBytes));
        const profiles = profilesBytes === null ? emptyProfiles() : validateProfiles(parse(profilesBytes));
        const ids = new Set(profiles.profiles.map(profile => profile.id));
        if (profiles.bindings.some(binding => !ids.has(binding.profile_id))) warnings.add('profile_bindings_unavailable');
        const sourceBytes = projected('sources');
        try {
            if (unavailableSourceBindings(display, profiles, restoreRegistry(sourceBytes))) warnings.add('source_bindings_unavailable');
        } catch { warnings.add('source_bindings_unavailable'); }
        return { display, profiles };
    })() : null;
    if (settingsEntry || restoresDisplay) {
        const binding = target('binding');
        const snapshotStorage: Storage = { ...io, read: path => path === binding.path ? binding.raw : io.read(path) };
        let bound: ReturnType<typeof previousBinding>;
        try { bound = previousBinding(configDir, snapshotStorage); }
        catch { throw error('binding_conflict', 'configuration_conflict'); }
        const active = bound ? new ConfigurationService({ ...service.context, launch: bound }, snapshotStorage) : service;
        const current = target('settings');
        let currentSettings: Record<string, unknown>;
        try { currentSettings = settingsValue(current.raw); }
        catch { throw error('target_unreadable', 'invalid_configuration', { path: current.path }); }
        let updated = currentSettings;
        const fields: string[] = [];
        if (settingsEntry) {
            if (settingsEntry.raw !== null) {
                try {
                    const selected = statusLineOptions(settingsValue(settingsEntry.raw), currentSettings, active);
                    if (selected) { updated = selected.settings; fields.push(...selected.fields); }
                    else warnings.add('host_settings_preserved');
                } catch { warnings.add('host_settings_preserved'); }
            } else warnings.add('host_settings_preserved');
        }
        if (restoresDisplay && projectedDisplays) {
            target('agent-route');
            const routed = reconcileAgentRowSettings(active, updated, projectedDisplays.display, projectedDisplays.profiles);
            if (!equalSettings(routed.subagentStatusLine, updated.subagentStatusLine)) fields.push('subagentStatusLine');
            updated = routed;
        }
        if (settingsEntry || fields.length || restoresDisplay && current.raw !== null) {
            const changed = !equalSettings(currentSettings, updated);
            const bytes = changed ? Buffer.from(pythonJson(updated, { ensureAscii: false, indent: 2, allowNan: true }) + '\n') : current.raw;
            files.push({ role: 'settings', path: current.path, state: settingsEntry?.state ?? 'before',
                action: changed ? 'merge' : warnings.has('host_settings_preserved') ? 'preserve' : 'unchanged',
                current: hash(current.raw), proposed: hash(bytes), fields });
            if (changed) {
                changes.push({
                    ...artifact(current.path, current.raw, fileRule('settings').path), desired: bytes,
                    reviewed: { mode: current.mode, identity: current.identity },
                });
                const takeover = continueStatusLineTakeover(configDir, snapshotStorage, currentSettings.statusLine, updated.statusLine);
                if (takeover) {
                    assertLayoutWritable(configDir, takeover.name);
                    changes.push(takeover);
                    internalReview.push([takeover.path, hash(takeover.raw), hash(takeover.desired), takeover.reviewed]);
                    if (takeover.desired === null) warnings.add('takeover_evidence_retired');
                }
            }
        }
    }
    const fingerprints = Array.from(targets.values(), current =>
        [current.role, current.path, hash(current.raw), current.mode, current.identity]);
    const notice = [...warnings];
    const token = revision([configDir, layout, record.revision, service.context.launch, fingerprints, bindingReview, files, internalReview, notice]);
    return { review: { version: 1, id: record.id, revision: token, config_dir: configDir,
        legacy: record.verification === 'legacy', files, warnings: notice, preserved_count: preservedCount }, changes, registry };
}

function attempted<T>(id: string, action: () => T): T {
    try { return action(); }
    catch (cause) {
        if (cause instanceof RecoveryRequired) throw error('pending', 'configuration_conflict');
        if (cause instanceof ConfigError) throw cause;
        throw error('unverified', 'io_error', { id });
    }
}

export function reviewBackup(service: ConfigurationService, id: string): BackupRestoreReview {
    return attempted(id, () => readWithConfigurationLock(service.context.configDir, () => buildPlan(service, id).review));
}

export function restoreBackup(service: ConfigurationService, id: string, expectedRevision: string): StorageActionResult {
    if (typeof expectedRevision !== 'string' || !/^[0-9a-f]{64}$/u.test(expectedRevision))
        throw error('invalid_review', 'invalid_request');
    const { configDir } = service.context;
    const restored = (backup_dir: string | null): StorageActionResult =>
        ({ version: 1, action: 'restore', id, changed: backup_dir !== null, backup_dir });
    const confirmedPlan = (): RestorePlan => {
        try {
            const plan = buildPlan(service, id);
            if (plan.review.revision === expectedRevision) return plan;
        } catch (cause) {
            if (cause instanceof ConfigError && cause.code === 'configuration_conflict') throw cause;
        }
        throw error('changed', 'configuration_conflict');
    };
    return attempted(id, () => {
        // A stale or empty review cannot create an installation lock or a second backup.
        const initial = readWithConfigurationLock(configDir, confirmedPlan);
        if (!initial.changes.length) return restored(null);
        return service.io.lock(configDir, () => {
            const plan = confirmedPlan(), sources = plan.registry;
            if (sources?.renew.size) {
                const change = plan.changes.find(change => change.name === fileRule('sources').path);
                if (!change) throw error('changed', 'configuration_conflict');
                change.desired = jsonBytes(applyRegistryRestore(sources));
            }
            try {
                return restored(commit(configDir, 'backup-restore', plan.changes, service.io));
            } catch (cause) {
                // Publication may have happened. Keep the editor's readback
                // available until recovery confirms what was saved.
                if (cause instanceof RecoveryRequired) throw error('pending', 'io_error');
                throw cause;
            }
        });
    });
}
