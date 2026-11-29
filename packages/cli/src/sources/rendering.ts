import { resolve } from 'node:path';
import type { SourceContext, SourceDefinition, SourceView } from '@fbincon/statusline-core/contracts/ui';
import { compatibleSourceType, sourceContextFields } from '@fbincon/statusline-core/editor/source-compatibility';
import { incompatibleSourceView, matchesScope, observationContext, sourceView } from '@fbincon/statusline-core/extensions/model';
import type { RenderEnvironment } from '@fbincon/statusline-core/rendering/context';
import { liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
import { ConfigurationService } from '../config/service.js';
import { createStorage } from '../config/storage.js';
import { checkoutBranch, sourceCheckout } from './context.js';
import { SourceService } from './service.js';

/** A batch reads each applicable observation once. Nothing is shared across batches. */
export function renderSources(configDir: string, payload: Record<string, unknown>): NonNullable<RenderEnvironment['source']> {
    const service = new SourceService(new ConfigurationService({
        configDir, launch: { executable: process.execPath, args: [] }, hostVersion: () => null,
    }, createStorage()));
    const session = typeof payload.session_id === 'string' ? payload.session_id : null;
    const sessionDir = liveDirectory(payload);
    const directories = new Map<string, string | null>();
    const checkouts = new Map<string, ReturnType<typeof sourceCheckout>>();
    const branches = new Map<string, string | null>();
    const views = new Map<string, SourceView>();
    let indexes: { bindings: Map<string, string>; sources: Map<string, SourceDefinition> } | null | undefined;

    return (node, input, agent) => {
        const context: SourceContext = { project: null, session, agent: agent ?? null, branch: null, head: null };
        const reference = node.source?.binding;
        if (!reference) return sourceView(undefined, context, null, null, Date.now());
        const broken = (): SourceView => ({ source_id: null, name: node.source?.hint ?? '', state: 'error',
            reason: 'invalid', observed_at: null, freshness: 'unknown', value: null, unit: null });
        if (indexes === undefined) {
            try {
                const registry = service.read();
                indexes = { bindings: new Map(registry.bindings.map(binding => [binding.id, binding.source_id])),
                    sources: new Map(registry.sources.map(source => [source.id, source])) };
            } catch { indexes = null; }
        }
        if (!indexes) return broken();
        const id = indexes.bindings.get(reference);
        const source = id === undefined ? undefined : indexes.sources.get(id);
        if (source && !compatibleSourceType(node, source)) return incompatibleSourceView(source);
        if (!source?.enabled || source.scope.session !== null && source.scope.session !== context.session ||
            source.scope.agent !== null && source.scope.agent !== context.agent)
            return sourceView(source, context, null, null, Date.now());

        const fields = sourceContextFields(source);
        if (fields.project) {
            const cwd = liveDirectory(input) ?? sessionDir;
            if (cwd) {
                let path = directories.get(cwd);
                if (path === undefined) {
                    path = projectPaths.canonical(resolve(cwd));
                    directories.set(cwd, path);
                }
                if (path) {
                    let checkout = checkouts.get(path);
                    if (!checkout) {
                        checkout = sourceCheckout(path);
                        checkouts.set(path, checkout);
                    }
                    context.project = checkout.project;
                    if (fields.head) context.head = checkout.head;
                    if (fields.branch && matchesScope(source.scope, context)) {
                        let branch = branches.get(path);
                        if (branch === undefined) {
                            branch = checkoutBranch(checkout);
                            branches.set(path, branch);
                        }
                        context.branch = branch;
                    }
                }
            }
        }
        if (!matchesScope(source.scope, context)) return sourceView(source, context, null, null, Date.now());
        const key = source.id + ':' + JSON.stringify(observationContext(source, context));
        let view = views.get(key);
        if (!view) {
            try { view = service.viewSource(source, context); } catch { view = broken(); }
            views.set(key, view);
        }
        return view;
    };
}
