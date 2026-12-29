import type { ConfigTarget, DisplayDraft, ProfileCollection, ResolvedConfiguration } from '@fbincon/statusline-core/contracts/ui';
import { emptyProfiles, MAX_PROFILES_BYTES, validateProfileBindings, validateProfiles, profileError } from '@fbincon/statusline-core/config/profiles';
import { object } from '@fbincon/statusline-core/config/validation';
import { readJson } from '@fbincon/statusline-core/json-read';
import { projectPaths, type ProjectPaths } from '@fbincon/statusline-platform/project-paths';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import type { Storage } from '../config/storage.js';
import { renderFilePath } from '@fbincon/statusline-platform/layout-selection';

export function readProfiles(directory: string, io: Pick<Storage, 'read'>): [ProfileCollection, Buffer | null] {
    const raw = io.read(renderFilePath(directory, 'profiles'));
    if (raw === null) return [emptyProfiles(), null];
    if (raw.length > MAX_PROFILES_BYTES) return profileError('size');
    try {
        return [parseProfiles(decodeUtf8(raw)), raw];
    } catch { return profileError('invalid'); }
}
function parseProfiles(text: string): ProfileCollection {
    return validateProfiles(readJson(text, { duplicate() { return profileError('invalid'); } }));
}

function projectBinding(bindings: ProfileCollection['bindings'], path: string, paths: ProjectPaths):
    { binding: ProfileCollection['bindings'][number] } | { reason: 'unbound' | 'path_unavailable' | 'ambiguous_binding' } {
    if (!bindings.length) return { reason: 'unbound' };
    const current = paths.canonical(path);
    if (!current) return { reason: 'path_unavailable' };
    const candidates = bindings.flatMap(binding => {
        const root = paths.canonical(binding.root);
        return root && paths.contains(root, current) ? [{ ...binding, depth: paths.depth(root) }] : [];
    }).sort((a, b) => b.depth - a.depth || a.root.localeCompare(b.root));
    const match = candidates[0];
    if (!match) return { reason: 'unbound' };
    if (candidates[1]?.depth === match.depth && candidates[1].profile_id !== match.profile_id)
        return { reason: 'ambiguous_binding' };
    return { binding: match };
}

export function resolveProfile(display: DisplayDraft, collection: ProfileCollection, target: ConfigTarget, paths: ProjectPaths = projectPaths):
    { display: DisplayDraft; configuration: ResolvedConfiguration } {
    const configuration: ResolvedConfiguration = { target, profile_id: null, profile_name: null, project_root: null, reason: 'user_default', shared_projects: [] };
    let id: string | null = null;
    if (target.kind === 'profile') id = target.id;
    if (target.kind === 'project') {
        const selected = projectBinding(collection.bindings, target.path, paths);
        if ('reason' in selected) return { display, configuration: { ...configuration, reason: selected.reason } };
        id = selected.binding.profile_id;
        configuration.project_root = selected.binding.root;
    }
    if (!id) return { display, configuration };
    const profile = collection.profiles.find(p => p.id === id);
    if (!profile) return { display, configuration: { ...configuration, reason: 'missing_profile' } };
    return { display: profile.display, configuration: { ...configuration, profile_id: id, profile_name: profile.name, reason: 'profile',
        shared_projects: collection.bindings.filter(b => b.profile_id === id).map(b => b.root) } };
}

/** One worker owns this state. Never reuse the outcome of a filesystem path
 * comparison. Even unchanged bindings can select a different project. */
export interface RenderConfigurationCache {
    display?: { bytes: Buffer; value: DisplayDraft };
    profiles?: { bytes: Buffer; bindings: ProfileCollection['bindings'] | null; collection?: ProfileCollection };
}
// Large configurations remain valid but need not stay resident between frames.
export const CACHEABLE_CONFIGURATION_BYTES = 1024 * 1024;

/** Only strict validation may select a Profile. The inexpensive probe can return the default. */
export function resolveRenderDisplay(directory: string, io: Pick<Storage, 'read'>, display: DisplayDraft, path: string | null,
    cache?: RenderConfigurationCache): DisplayDraft {
    if (!path) return display;
    try {
        const raw = io.read(renderFilePath(directory, 'profiles'));
        if (!raw || raw.length > MAX_PROFILES_BYTES) return display;
        let file = cache?.profiles;
        let text: string | undefined;
        if (!file || !file.bytes.equals(raw)) {
            text = decodeUtf8(raw);
            let bindings: ProfileCollection['bindings'] | null = null;
            try {
                const probe: unknown = JSON.parse(text);
                if (object(probe)) bindings = validateProfileBindings(probe.bindings);
            } catch { /* Use the full compatibility reader when the probe cannot decide. */ }
            file = { bytes: raw, bindings };
            if (cache) cache.profiles = raw.length <= CACHEABLE_CONFIGURATION_BYTES ? file : undefined;
        }
        if (!file.collection && file.bindings && 'reason' in projectBinding(file.bindings, path, projectPaths)) return display;
        file.collection ??= parseProfiles(text ?? decodeUtf8(raw));
        return resolveProfile(display, file.collection, { kind: 'project', path }).display;
    } catch {
        return display;
    }
}
export function resolvedDisplay(directory: string, io: Pick<Storage, 'read'>, display: DisplayDraft, target: ConfigTarget) {
    try {
        const [collection] = readProfiles(directory, io);
        return resolveProfile(display, collection, target);
    } catch {
        return { display, configuration: { target, profile_id: null, profile_name: null, project_root: null, reason: 'invalid_collection', shared_projects: [] } satisfies ResolvedConfiguration };
    }
}
