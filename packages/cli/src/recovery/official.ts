import { isAbsolute } from 'node:path';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { object } from '@fbincon/statusline-core/config/validation';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { UnconfirmedOperation } from '@fbincon/statusline-platform/plugin-host';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { type InstallContext, type Host, type ModSpec } from '../integration/model.js';
import { assertLayoutWritable, withLayout, type Layout } from '../config/layout.js';
import { owner, registered, cacheOwned, modSourceRoot } from '../integration/mod-ownership.js';
import { bindingMatches } from '../integration/mods.js';
import { base, persist, complete, checkpoint, assertClear, assertInactive, journalLayout, RecoveryRequired, type OfficialJournal } from './journal.js';
interface Observed {
    market: { name: string; path: string; source: 'directory' } | null;
    plugin: Record<string, unknown> | null;
    inputs: unknown;
    currentCache: boolean;
}

function inspect(context: InstallContext, spec: ModSpec, host: Host, args: readonly string[], from?: Layout): Observed {
    const { configDir, io } = context, [markets, plugins] = host.listing();
    function observe(): Observed {
        const marker = owner(configDir, spec, io, true);
        const [registeredMarket, row] = registered(configDir, spec, markets, plugins, marker);
        const cache = row ? cacheOwned(configDir, spec, row, marker!, io) : null;
        const currentCache = cache !== null && cache.mod_version === marker!.mod_version && cache.files === marker!.files;
        const plugin = row ? Object.fromEntries(['id', 'scope', 'version', 'installPath', 'enabled'].map(key => [key, key === 'installPath' && typeof row[key] === 'string' ? resolvedPath(row[key]) : row[key] ?? null])) : null;
        const configured = row && (from !== undefined || ['configure', 'install', 'update'].includes(args[0] ?? ''))
            ? host.run(['configure', spec.plugin, '--json'], undefined, true)
            : null;
        if (row && from !== undefined && (!object(configured) || !object(configured.inputs) || typeof row.enabled !== 'boolean'))
            throw new RecoveryRequired('Official plugin configuration or enablement could not be verified');
        const market = registeredMarket ? { name: spec.marketplace, path: resolvedPath(modSourceRoot(configDir, spec)), source: 'directory' as const } : null;
        return { market, plugin, inputs: object(configured) ? configured.inputs ?? null : null, currentCache };
    }
    if (from !== undefined) {
        const market = markets.find(row => row.name === spec.marketplace);
        if (market?.source === 'directory' && typeof market.path === 'string') {
            const path = resolvedPath(market.path);
            return withLayout(configDir, from, () => path === resolvedPath(modSourceRoot(configDir, spec)) ? observe() : null) ?? observe();
        }
    }
    return observe();
}
function mutation(args: readonly string[]): boolean {
    return ['install', 'uninstall', 'update', 'enable', 'disable'].includes(args[0] ?? '') || args[0] === 'configure' && args.includes('--values-stdin') || args[0] === 'marketplace' && ['add', 'remove', 'update'].includes(args[1] ?? '');
}
function addingMarketplace(args: readonly string[]): boolean {
    return args[0] === 'marketplace' && args[1] === 'add';
}

function formerMarketplace(journal: OfficialJournal): string | null {
    const before = journal.before;
    return object(before) && object(before.market) && typeof before.market.path === 'string'
        ? resolvedPath(before.market.path)
        : null;
}

function priorLayout(journal: OfficialJournal, spec: ModSpec): Layout | undefined {
    if (!addingMarketplace(journal.args)) return undefined;
    const prior = formerMarketplace(journal);
    if (prior === null || prior === resolvedPath(journal.args[2]!)) return undefined;
    const from = journalLayout(journal) === 'legacy' ? 'current' : 'legacy';
    const expected = withLayout(journal.configDir, from, () => resolvedPath(modSourceRoot(journal.configDir, spec)));
    if (prior !== expected)
        throw new RecoveryRequired('Untrusted prior official marketplace location');
    return from;
}

function validate(journal: OfficialJournal, spec: ModSpec): void {
    const args = journal.args, operation = args[0];
    if (journal.spec !== spec.name || !mutation(args) || operation !== 'marketplace' && args[1] !== spec.plugin)
        throw new RecoveryRequired('Untrusted official operation identity');
    if (journal.values && (operation !== 'configure' || !args.includes('--values-stdin')))
        throw new RecoveryRequired('Unexpected official operation values');
    let valid = false;
    if (operation === 'marketplace') {
        valid = args[1] === 'remove' ? args.length === 5 && args[3] === '--scope' && args[4] === 'user' : args.length === 3;
        if (valid) {
            const target = args[2]!;
            const matches = args[1] === 'add'
                ? isAbsolute(target) && resolvedPath(target) === resolvedPath(modSourceRoot(journal.configDir, spec))
                : target === spec.marketplace;
            if (!matches) throw new RecoveryRequired('Untrusted official marketplace location');
        }
    }
    else if (operation === 'configure')
        valid = args.length === 3 && args[2] === '--values-stdin' && journal.values !== null;
    else if (operation === 'uninstall')
        valid = args.length === 4 && args[2] === '--scope' && args[3] === 'user';
    else if (operation === 'install')
        valid = args.length >= 5 && args[2] === '--scope' && args[3] === 'user' && args[4] === '--json' && (args.length - 5) % 2 === 0 && args.slice(5).every((arg, index) => index % 2 ? /^[A-Za-z]+=/u.test(arg) : arg === '--config');
    else
        valid = args.length === 5 && args[2] === '--scope' && args[3] === 'user' && args[4] === '--json';
    if (!valid)
        throw new RecoveryRequired('Unsupported official operation checkpoint');
}
function expected(journal: OfficialJournal, state: Observed): boolean {
    const args = journal.args;
    if (args[0] === 'marketplace') {
        if (args[1] === 'remove') return state.market === null;
        if (!addingMarketplace(args)) return state.market !== null;
        if (state.market?.path !== resolvedPath(args[2]!)) return false;
        const before = journal.before;
        // For a relocated source, the registered plugin keeps its installed
        // cache, options, and enablement across the marketplace operation.
        return formerMarketplace(journal) === null || !object(before) ||
            equalSettings(state.plugin, before.plugin) && equalSettings(state.inputs, before.inputs) &&
            state.currentCache === before.currentCache;
    }
    if (args[0] === 'uninstall')
        return state.plugin === null;
    if (!state.plugin)
        return false;
    if (args[0] === 'enable' || args[0] === 'disable')
        return state.plugin.enabled === (args[0] === 'enable');
    if (args[0] === 'configure')
        return bindingMatches({ inputs: state.inputs }, journal.values ?? {});
    if (!state.currentCache)
        return false;
    const values = Object.fromEntries(args.flatMap((value, index) => args[index - 1] === '--config' && value.includes('=') ? [[value.slice(0, value.indexOf('=')), value.slice(value.indexOf('=') + 1)]] : []));
    return args[0] === 'update' || state.plugin.enabled === true && bindingMatches({ inputs: state.inputs }, values);
}
/** Only inventory/configuration reads are used during recovery. Mutating argv is never replayed. */
export function reconcile(context: InstallContext, spec: ModSpec, host: Host, journal: OfficialJournal, dryRun = false): 'confirmed' | 'not-applied' {
    if (resolvedPath(context.configDir) !== resolvedPath(journal.configDir))
        throw new RecoveryRequired('Untrusted official operation configuration directory');
    return withLayout(context.configDir, journalLayout(journal), () => {
        validate(journal, spec);
        assertInactive(journal, 'Official operation');
        const actual = inspect(context, spec, host, journal.args, priorLayout(journal, spec));
        const before = structuredClone(journal.before);
        if (object(before)) for (const [key, field] of [['market', 'path'], ['plugin', 'installPath']] as const) if (object(before[key]) && typeof before[key][field] === 'string') before[key][field] = resolvedPath(before[key][field]);
        const state = expected(journal, actual) ? 'confirmed' : equalSettings(actual, before) ? 'not-applied' : null;
        if (!state)
            throw new RecoveryRequired('Official operation is still ambiguous; inspect its inventory and binding before retrying');
        if (!dryRun)
            complete(journal);
        return state;
    });
}
export function trackedHost(context: InstallContext, spec: ModSpec, host: Host, { migrationFrom }: { migrationFrom?: Layout } = {}): Host {
    return {
        listing: () => host.listing(),
        run(args, values, json) {
            if (!mutation(args))
                return host.run(args, values, json);
            return context.io.lock(context.configDir, () => {
                assertClear(context.configDir);
                assertLayoutWritable(context.configDir, spec.name);
                assertLayoutWritable(context.configDir, FILE_RULES.binding.path);
                const journal: OfficialJournal = { ...base(context.configDir, args.slice(0, 2).join(' '), 'official'), kind: 'official', spec: spec.name as OfficialJournal['spec'], args: [...args], values: values ?? null, before: null, phase: 'prepared' };
                validate(journal, spec);
                if (migrationFrom !== undefined && (!addingMarketplace(args) || migrationFrom === journalLayout(journal) ||
                    !owner(context.configDir, spec, context.io)))
                    throw new RecoveryRequired('Invalid official marketplace relocation');
                journal.before = inspect(context, spec, host, args, migrationFrom);
                if (migrationFrom !== undefined && priorLayout(journal, spec) !== migrationFrom)
                    throw new RecoveryRequired('The reviewed marketplace registration changed before relocation');
                persist(journal);
                checkpoint('official-prepared', journal);
                try {
                    const result = host.run(args, values, json);
                    checkpoint('official-returned', journal);
                    const actual = inspect(context, spec, host, args, migrationFrom);
                    if (!expected(journal, actual))
                        throw new UnconfirmedOperation('Official plugin result was not confirmed by inventory and binding');
                    complete(journal);
                    return result;
                }
                catch (error) {
                    if (!(error instanceof UnconfirmedOperation)) {
                        try {
                            if (equalSettings(inspect(context, spec, host, args, migrationFrom), journal.before)) {
                                complete(journal);
                                throw error;
                            }
                        }
                        catch (checked) {
                            if (checked === error)
                                throw error;
                        }
                    }
                    journal.phase = 'uncertain';
                    persist(journal);
                    const next = migrationFrom === undefined
                        ? 'Run `claude-statusline recover` to reconcile the official operation'
                        : 'Use `claude-statusline migrate --resume --dry-run` to review how to reconcile the official operation';
                    throw new RecoveryRequired(String(error) + '. ' + next);
                }
            });
        },
    };
}
