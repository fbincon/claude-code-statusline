import { randomUUID } from 'node:crypto';
import type { DisplayDraft, ProfileCollection, SourceDefinition, SourceRegistry } from '@fbincon/statusline-core/contracts/ui';
import { compatibleSourceType } from '@fbincon/statusline-core/editor/source-compatibility';
import { emptyRegistry, registry } from '@fbincon/statusline-core/extensions/model';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { revision } from '@fbincon/statusline-platform/hash';
import type { ConfigurationService } from '../config/service.js';
import { SourceService } from '../sources/service.js';
import { readSourceJson } from '../sources/storage.js';

export function restoreRegistry(raw: Buffer | null): SourceRegistry {
    return raw === null ? emptyRegistry() : registry(readSourceJson(raw));
}

interface RegistryRestore {
    proposed: SourceRegistry;
    renew: ReadonlySet<string>;
}

function sourceContent({ enabled: _enabled, revision: _revision, ...definition }: SourceDefinition): string {
    return revision(definition);
}

/** Restore definitions and mappings while keeping any existing authorization bound to its current revision. */
export function planRegistryRestore(current: SourceRegistry, saved: SourceRegistry): RegistryRestore {
    const sourcesById = new Map(current.sources.map(source => [source.id, source]));
    const retain = new Set<string>(), renew = new Set<string>();
    const sources = saved.sources.map(source => {
        const existing = sourcesById.get(source.id);
        if (existing && sourceContent(existing) === sourceContent(source)) {
            retain.add(source.id);
            return existing;
        }
        renew.add(source.id);
        return { ...source, enabled: false };
    });
    const version = current.version > saved.version ? current.version : saved.version;
    const proposed = registry({
        version,
        sources,
        bindings: saved.bindings,
        automatic: current.automatic.filter(policy => retain.has(policy.source_id)),
    });
    return { proposed, renew };
}

/** Assign revisions only when applying the confirmed plan. An old job or observation can never claim a new definition. */
export function applyRegistryRestore(plan: RegistryRestore): SourceRegistry {
    return registry({
        ...plan.proposed,
        sources: plan.proposed.sources.map(source => plan.renew.has(source.id) ? { ...source, revision: randomUUID() } : source),
    });
}

/** Readback compares the reviewed definitions, bindings and authorization without comparing newly assigned revisions. */
export function registryRestoreFingerprint(raw: Buffer | null): string | null {
    if (raw === null) return null;
    const value = restoreRegistry(raw);
    return revision({
        ...value,
        sources: value.sources.map(({ revision: _revision, ...source }) => source),
        automatic: value.automatic.map(({ review_revision: _review, ...policy }) => policy),
    });
}

export function unavailableSourceBindings(display: DisplayDraft, profiles: ProfileCollection, sources: SourceRegistry): boolean {
    const byId = new Map(sources.sources.map(source => [source.id, source]));
    const bindings = new Map(sources.bindings.map(binding => [binding.id, byId.get(binding.source_id)]));
    return [display, ...profiles.profiles.map(profile => profile.display)].some(draft =>
        [...draft.instances, ...draft.subagents.instances].some(node => {
            if (!node.source?.binding) return false;
            const source = bindings.get(node.source.binding);
            return !source || !compatibleSourceType(node, source);
        }));
}

/** An affected saved display may be replaced in the same restore. Other saved displays, drafts and recovery references remain protected. */
export function checkRegistryRestoreBindings(service: ConfigurationService, current: SourceRegistry,
    proposed: SourceRegistry, replacedDocuments: ReadonlySet<string>): string | null {
    const byId = new Map(proposed.bindings.map(binding => [binding.id, binding.source_id]));
    const changed = new Set(current.bindings.filter(binding => byId.get(binding.id) !== binding.source_id).map(binding => binding.id));
    if (!changed.size) return null;
    const review = new SourceService(service).bindings().review(0, true);
    if (review.uncertain || review.rows.some(row => changed.has(row.id) && row.references.some(ref => !replacedDocuments.has(ref))))
        throw new ConfigError('storage.restore.binding_conflict', {}, 'configuration_conflict');
    return review.revision;
}
