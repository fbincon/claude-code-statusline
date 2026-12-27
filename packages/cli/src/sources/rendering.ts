import { resolve } from 'node:path';
import type { SourceContext, SourceDefinition, SourceView } from '@fbincon/statusline-core/contracts/ui';
import { compatibleSourceType, sourceContextFields } from '@fbincon/statusline-core/editor/source-compatibility';
import { incompatibleSourceView, matchesScope, observationContext, sourceView } from '@fbincon/statusline-core/extensions/model';
import type { RenderEnvironment } from '@fbincon/statusline-core/rendering/context';
import { liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { CommandTimeout, monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
import { checkoutBranch, sourceCheckout } from './context.js';
import { SourceObservations } from './observations.js';

type CheckoutError = 'timeout' | 'read_error';
const checkoutError = (error: unknown): CheckoutError => error instanceof CommandTimeout ? 'timeout' : 'read_error';

function unavailable(source: SourceDefinition, reason: CheckoutError): SourceView {
    return { source_id: source.id, name: source.name, state: 'error', reason, observed_at: null,
        freshness: 'unknown', value: null, unit: null };
}

/** A batch reads each applicable observation once. Nothing is shared across batches. */
export function renderSources(configDir: string, payload: Record<string, unknown>,
    checkoutBudgetMs?: number): NonNullable<RenderEnvironment['source']> {
    const observations = new SourceObservations(configDir);
    const session = typeof payload.session_id === 'string' ? payload.session_id : null;
    const sessionDir = liveDirectory(payload);
    const directories = new Map<string, string | null>();
    const checkouts = new Map<string, ReturnType<typeof sourceCheckout> | CheckoutError>();
    const branches = new Map<string, { branch: string | null } | CheckoutError>();
    const views = new Map<string, SourceView>();
    const available = new Map<string, boolean>();
    let indexes: { bindings: Map<string, string>; sources: Map<string, SourceDefinition> } | null | undefined;
    let checkoutDeadline: number | undefined;
    const remainingBudget = () => {
        if (checkoutBudgetMs === undefined) return undefined;
        const now = monotonicMilliseconds();
        checkoutDeadline ??= now + checkoutBudgetMs;
        return checkoutDeadline - now;
    };

    return (node, input, agent) => {
        const context: SourceContext = { project: null, session, agent: agent ?? null, branch: null, head: null };
        const reference = node.source?.binding;
        if (!reference) return sourceView(undefined, context, null, null, Date.now());
        const broken = (): SourceView => ({ source_id: null, name: node.source?.hint ?? '', state: 'error',
            reason: 'invalid', observed_at: null, freshness: 'unknown', value: null, unit: null });
        if (indexes === undefined) {
            try {
                const registry = observations.readRegistry();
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
        if (checkoutBudgetMs !== undefined && source.kind === 'command' && source.scope.project === null &&
            fields.project && !fields.head && !fields.branch) {
            if (!available.has(source.id)) available.set(source.id, observations.mayHaveObservation(source.id));
            if (!available.get(source.id)) return sourceView(source, context, null, null, Date.now());
        }
        if (fields.project) {
            const cwd = liveDirectory(input) ?? sessionDir;
            if (!cwd && checkoutBudgetMs !== undefined)
                return unavailable(source, 'read_error');
            if (cwd) {
                let path = directories.get(cwd);
                if (path === undefined) {
                    path = projectPaths.canonical(resolve(cwd));
                    directories.set(cwd, path);
                }
                if (!path && checkoutBudgetMs !== undefined)
                    return unavailable(source, 'read_error');
                if (path) {
                    let checkout = checkouts.get(path);
                    if (!checkout) {
                        try { checkout = sourceCheckout(path, remainingBudget()); }
                        catch (error) { checkout = checkoutError(error); }
                        checkouts.set(path, checkout);
                    }
                    if (typeof checkout === 'string')
                        return unavailable(source, checkout);
                    context.project = checkout.project;
                    if (fields.head) context.head = checkout.head;
                    if (fields.branch && matchesScope(source.scope, context)) {
                        let branch = branches.get(path);
                        if (branch === undefined) {
                            try { branch = { branch: checkoutBranch(checkout, checkoutBudgetMs !== undefined) }; }
                            catch (error) { branch = checkoutError(error); }
                            branches.set(path, branch);
                        }
                        if (typeof branch === 'string')
                            return unavailable(source, branch);
                        context.branch = branch.branch;
                    }
                }
            }
        }
        if (!matchesScope(source.scope, context)) return sourceView(source, context, null, null, Date.now());
        const key = source.id + ':' + JSON.stringify(observationContext(source, context));
        let view = views.get(key);
        if (!view) {
            try { view = observations.viewSource(source, context, { nonBlocking: true }); } catch { view = broken(); }
            views.set(key, view);
        }
        return view;
    };
}
