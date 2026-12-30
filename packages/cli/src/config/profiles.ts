import { unboundDisplay } from '@fbincon/statusline-core/extensions/portable';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ConfigTarget, DisplayDraft, ProfileCollection, ProfileProjectReview, ProfilesResult } from '@fbincon/statusline-core/contracts/ui';
import { CONFIG_FILENAME, isSchema, storageDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import { validateDraft } from '@fbincon/statusline-core/config/draft';
import { configTarget, findProfile, profileName, profileError, PROFILES_FILENAME, MAX_PROFILES_BYTES, validateProfiles, importProfile, PROFILE_FORMAT, PROFILE_VERSION } from '@fbincon/statusline-core/config/profiles';
import { object, ConfigError, clone } from '@fbincon/statusline-core/config/validation';
import { readJson } from '@fbincon/statusline-core/json-read';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { revision } from '@fbincon/statusline-platform/hash';
import { projectPaths, explicitProjectPath } from '@fbincon/statusline-platform/project-paths';
import { readDiagnosticFile } from '@fbincon/statusline-platform/diagnostic-files';
import type { ConfigurationService } from './service.js';
import { readProfiles, resolveProfile } from '../rendering/configuration.js';
import { artifact, decodeUtf8, jsonBytes, readDisplaySnapshot, readSettings } from './storage.js';
import { settingsWithHost } from './host.js';
import { continueStatusLineTakeover } from '../integration/statusline-takeover.js';
import type { Change } from '../integration/transaction.js';
import { commit } from '../recovery/files.js';
import { assertClear } from '../recovery/journal.js';
import { exportBytes } from './transfer.js';
import { assertLegacyRowsWritable, configuredAgentRows, reconcileAgentRowSettings } from './agent-rows.js';
import { layoutOf, rolePath, withLayout } from './layout.js';
import { configurationTargetSummary, readTargetSnapshot } from './target-summary.js';

function projectReview(raw: unknown, action: 'bind' | 'unbind', collection: ProfileCollection): ProfileProjectReview {
    if (typeof raw !== 'string' || !raw.trim() || /[\p{Cc}\p{Cs}]/u.test(raw)) return profileError('path');
    const path = explicitProjectPath(raw), canonical = projectPaths.canonical(path);
    if (action === 'bind' && !canonical) return profileError('path');
    const root = canonical ?? path;
    const matches = collection.bindings.filter(binding => binding.root === (action === 'unbind' ? path : root) ||
        canonical !== null && projectPaths.canonical(binding.root) === canonical);
    const bindings = action === 'bind' ? matches.slice(0, 1) : matches;
    return { root, bindings, revision: revision({ root, bindings }) };
}

function editingTarget(value: unknown): ConfigTarget {
    const target = configTarget(value);
    return target.kind === 'project' ? { ...target, path: explicitProjectPath(target.path) } : target;
}

export class ProfileService {
    constructor(readonly service: ConfigurationService, readonly nextId: () => string = () => randomUUID().replaceAll('-', '')) {}
    private load() {
        const { configDir } = this.service.context, io = this.service.io;
        return withLayout(configDir, layoutOf(configDir), () => {
            const [display, displayRaw] = readDisplaySnapshot(configDir, io), [settings, settingsRaw] = readSettings(configDir, io);
            const [collection, collectionRaw] = readProfiles(configDir, io);
            const base = this.service.snapshot(display, settings, configuredAgentRows(display, collection));
            return { display, displayRaw, settings, settingsRaw, collection, collectionRaw, base,
                revision: revision({ profiles_version: 1, collection, configuration: base.revision }) };
        });
    }
    read(): ProfilesResult {
        const loaded = this.load();
        return { ...loaded.collection, revision: loaded.revision };
    }
    reviewProject(path: unknown, action: 'bind' | 'unbind'): ProfilesResult {
        const library = this.read();
        return { ...library, project_review: projectReview(path, action, library) };
    }
    private selection(loaded: ReturnType<ProfileService['load']>, target: ConfigTarget, activeProject?: string | null) {
        const selected = resolveProfile(loaded.display, loaded.collection, target);
        if (target.kind === 'profile' && !selected.configuration.profile_id) profileError('missing', target.id);
        const effective = this.service.snapshot(selected.display, loaded.settings, configuredAgentRows(loaded.display, loaded.collection));
        const active = activeProject === undefined || activeProject === null ? null
            : target.kind === 'project' && target.path === activeProject ? selected.configuration
            : resolveProfile(loaded.display, loaded.collection, { kind: 'project', path: activeProject }).configuration;
        // The directory behind a binding can move without changing the profile
        // file. Bind a separately observed project's resolution to the save.
        return { ...effective, configuration: selected.configuration,
            revision: revision({ revision: loaded.revision, target, configuration: selected.configuration,
                ...(active && active !== selected.configuration && { active }) }),
            ...(activeProject !== undefined && { target_summary: configurationTargetSummary(this.service.context.configDir, effective, active, selected.configuration) }) };
    }
    readTarget(value?: unknown, activeProject?: string | null) {
        const target = editingTarget(value);
        const { configDir } = this.service.context;
        const read = () => withLayout(configDir, layoutOf(configDir), () => this.selection(this.load(), target, activeProject));
        return activeProject === undefined ? read() : readTargetSnapshot(configDir, read);
    }
    private publish(action: string, loaded: ReturnType<ProfileService['load']>, display: DisplayDraft, collection: ProfileCollection, requestedSettings = loaded.settings, materializeDefault = false): string | null {
        const { configDir } = this.service.context, io = this.service.io;
        collection = validateProfiles(collection);
        const profiles = collection.profiles.map(profile => ({ ...profile, display: storageDisplay(profile.display) }));
        const library = jsonBytes({ ...collection, profiles });
        if (library.length > MAX_PROFILES_BYTES) profileError('size');
        let libraryChanged = !equalSettings(collection, loaded.collection);
        // Normalized drafts cannot distinguish a hand-written v18 file with only legacy styles.
        // An explicit profile save can repair its schema without rewriting formatting-only differences.
        if (!libraryChanged && (action === 'profile-save' || action === 'profile-display' && !materializeDefault) &&
            loaded.collectionRaw && !loaded.collectionRaw.equals(library)) {
            const original = readJson(decodeUtf8(loaded.collectionRaw)) as ProfileCollection;
            libraryChanged = profiles.some((profile, index) =>
                !isSchema(original.profiles[index]!.display.schema_version, profile.display.schema_version));
        }
        const bound = new Set([...loaded.collection.bindings, ...collection.bindings].map(b=>b.profile_id));
        const defaultChanged = !equalSettings(display, loaded.display);
        const affectsDisplay = materializeDefault || defaultChanged ||
            !equalSettings(collection.bindings, loaded.collection.bindings) ||
            [...bound].some(id=>!equalSettings(collection.profiles.find(p=>p.id===id)?.display ?? null, loaded.collection.profiles.find(p=>p.id===id)?.display ?? null));
        const settings = affectsDisplay ? reconcileAgentRowSettings(this.service, requestedSettings, display, collection) : requestedSettings;
        const displayBytes = defaultChanged || materializeDefault ? jsonBytes(storageDisplay(display)) : null;
        const changes: Change[] = [
            ...(displayBytes && !loaded.displayRaw?.equals(displayBytes) ? [{ ...artifact(rolePath(configDir, 'display'), loaded.displayRaw, CONFIG_FILENAME), desired: displayBytes }] : []),
            ...(libraryChanged ? [{ ...artifact(rolePath(configDir, 'profiles'), loaded.collectionRaw, PROFILES_FILENAME), desired: library }] : []),
            ...(!equalSettings(settings, loaded.settings) ? [{ ...artifact(join(configDir, 'settings.json'), loaded.settingsRaw), desired: jsonBytes(settings) }] : []),
        ];
        const takeover = continueStatusLineTakeover(configDir, io, loaded.settings.statusLine, settings.statusLine);
        if (takeover) changes.push(takeover);
        return commit(configDir, action, changes, io);
    }
    applyTarget(value: unknown, expected: string, targetValue: unknown, activeProject?: string | null) {
        const target = editingTarget(targetValue), candidate = validateDraft(value, true);
        return this.service.io.lock(this.service.context.configDir, () => {
            assertClear(this.service.context.configDir);
            const loaded = this.load(), current = this.selection(loaded, target, activeProject);
            if (current.revision !== expected) profileError('conflict');
            let display = loaded.display;
            const collection = clone(loaded.collection);
            if (current.configuration.profile_id) {
                findProfile(collection, current.configuration.profile_id).display = candidate.display;
            } else display = candidate.display;
            const settings = settingsWithHost(loaded.settings, this.service.context.launch, candidate.host);
            if (loaded.base.installation.subagentStatusLine!.state === 'foreign')
                assertLegacyRowsWritable(settings, this.service.agentRowRoute(settings, configuredAgentRows(display, collection)));
            const backup = this.publish('profile-display', loaded, display, collection, settings, current.configuration.profile_id === null);
            return { changed: backup !== null, effective: this.selection(this.load(), target, activeProject), backup_dir: backup };
        });
    }
    mutate(payload: unknown): ProfilesResult {
        if (!object(payload) || typeof payload.action !== 'string' || typeof payload.expected_revision !== 'string' ||
            !Object.keys(payload).every(k => ['action','expected_revision','name','id','display','overwrite','path','profile_id','bind_path','project_review_revision'].includes(k)) ||
            payload.project_review_revision !== undefined && (typeof payload.project_review_revision !== 'string' ||
                !/^[a-f0-9]{64}$/u.test(payload.project_review_revision))) return profileError('invalid');
        return this.service.io.lock(this.service.context.configDir, () => {
            assertClear(this.service.context.configDir);
            const loaded = this.load();
            if (loaded.revision !== payload.expected_revision) profileError('conflict');
            const collection = clone(loaded.collection);
            let display = loaded.display;
            const selected = () => findProfile(collection, typeof payload.id === 'string' ? payload.id : '');
            const checkProject = (path: unknown, action: 'bind' | 'unbind') => {
                const project = projectReview(path, action, collection);
                if (payload.project_review_revision !== undefined && payload.project_review_revision !== project.revision)
                    return profileError('conflict');
                return project;
            };
            const bind = (raw: unknown, id: string, replace: boolean) => {
                const { root, bindings: [existing] } = checkProject(raw, 'bind');
                if (existing && existing.profile_id !== id && !replace) profileError('bound', root);
                if (existing) existing.profile_id = id;
                else collection.bindings.push({ root, profile_id: id });
            };
            switch (payload.action) {
                case 'save': {
                    const name = profileName(payload.name), candidate = validateDisplay(payload.display);
                    const existing = collection.profiles.find(p => p.name === name);
                    if (existing && payload.overwrite !== true) profileError('duplicate', name);
                    const profile = existing ?? { id: this.nextId(), name, display: candidate };
                    profile.display = candidate;
                    if (!existing) collection.profiles.push(profile);
                    if (payload.bind_path !== undefined) bind(payload.bind_path, profile.id, payload.overwrite === true);
                    break;
                }
                case 'rename': {
                    const profile = selected(), name = profileName(payload.name);
                    if (collection.profiles.some(p => p.id !== profile.id && p.name === name)) profileError('duplicate', name);
                    profile.name = name; break;
                }
                case 'delete': {
                    const profile = selected();
                    if (collection.bindings.some(b => b.profile_id === profile.id)) profileError('referenced', profile.name);
                    collection.profiles = collection.profiles.filter(p => p.id !== profile.id); break;
                }
                case 'activate': display = clone(selected().display); break;
                case 'bind': bind(payload.path, selected().id, payload.overwrite === true); break;
                case 'unbind': {
                    const removed = new Set(checkProject(payload.path, 'unbind').bindings);
                    collection.bindings = collection.bindings.filter(binding => !removed.has(binding));
                    break;
                }
                default: return profileError('invalid');
            }
            const backup = this.publish('profile-' + payload.action, loaded, display, collection, loaded.settings, payload.action === 'activate');
            return { ...this.read(), changed: backup !== null, backup_dir: backup };
        });
    }
    import(path: string) {
        const raw = readDiagnosticFile(explicitProjectPath(path), true);
        if (raw === null) return profileError('file', path);
        if (raw.length > 1_048_576) return profileError('size');
        try {
            return importProfile(readJson(decodeUtf8(raw), { allowBom: true, duplicate() { return profileError('invalid'); } }));
        } catch (error) {
            if (error instanceof ConfigError) throw error;
            return profileError('format');
        }
    }
    export(path: string, name: string, display: unknown, overwrite = false) {
        const portable = storageDisplay(unboundDisplay(validateDisplay(display)));
        return { path: exportBytes(path, jsonBytes({ format: PROFILE_FORMAT, version: PROFILE_VERSION, name: profileName(name), display: portable }), this.service.context.configDir, overwrite) };
    }
}
