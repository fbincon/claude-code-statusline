import { FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { dirname, join } from 'node:path';
import { withLock } from '@fbincon/statusline-platform/files';
import { AGENT_ROWS, MANAGED_MODS, type InstallContext } from '../integration/model.js';
import { pending, readJournal, assertClear, refreshIntents, permitRefresh, RecoveryRequired } from './journal.js';
import { install, restoreDisabledAgentRows } from '../integration/install.js';
import { safeTarget } from '../integration/paths.js';
import { recoverFiles } from './files.js';
import { reconcile, trackedHost } from './official.js';
import { previousBinding } from '../integration/ownership.js';
import { integrationHandoffPrefix } from '../management/store.js';
import { layoutPath } from '../config/layout.js';
export function administration<T>(context: InstallContext, dryRun: boolean, action: (tracked: InstallContext) => T): T {
    assertClear(context.configDir, true);
    if (dryRun)
        return action(context);
    const lock = layoutPath(context.configDir, FILE_RULES['admin-lock'].path);
    safeTarget(context.configDir, lock);
    return withLock(lock, () => {
        assertClear(context.configDir, true);
        return permitRefresh(context.configDir, () => action({ ...context, host: spec => trackedHost(context, spec, context.host(spec)) }));
    });
}
export interface RecoveryResult {
    changed: boolean;
    transactions: {
        id: string;
        kind: string;
        outcome: string;
        packagePrefix?: string;
    }[];
}

function recoverPending(context: InstallContext, dryRun: boolean, officialOnly = false, reviewedPath?: string): RecoveryResult {
    const current = pending(context.configDir);
    if (!current.length) return { changed: false, transactions: [] };
    if (current.length > 1)
        throw new RecoveryRequired('Multiple pending transactions require inspection; no automatic ordering is assumed');
    if (reviewedPath !== undefined && current[0] !== reviewedPath)
        throw new RecoveryRequired('The pending transaction changed before recovery');
    const journal = readJournal(context.configDir, current[0]!);
    let outcome: string;
    if (journal.kind === 'files') {
        if (officialOnly)
            throw new RecoveryRequired('An independent file transaction requires recovery before resuming plugin registration');
        outcome = recoverFiles(journal, context.io, dryRun);
    }
    else {
        const spec = MANAGED_MODS.find(mod => mod.name === journal.spec);
        if (!spec) throw new RecoveryRequired('Unrecognized official plugin');
        outcome = reconcile(context, spec, context.host(spec), journal, dryRun);
    }
    return { changed: !dryRun, transactions: [{ id: journal.id, kind: journal.kind, outcome }] };
}

/** Migration holds the administration lock while reconciling an interrupted host operation. */
export function recoverOfficialStage(context: InstallContext, dryRun = false): RecoveryResult {
    if (dryRun) return recoverPending(context, true, true);
    const [path] = pending(context.configDir);
    if (!path)
        return { changed: false, transactions: [] };
    return context.io.lock(context.configDir, () => recoverPending(context, false, true, path));
}

function recoverUnderLocks(context: InstallContext, path: string): RecoveryResult {
    const dir = context.configDir, admin = layoutPath(dir, FILE_RULES['admin-lock'].path);
    const legacyAdmin = join(dir, roleRelative('admin-lock', 'legacy'));
    const legacyConfig = join(dir, roleRelative('config-lock', 'legacy'));
    const separateLegacy = admin !== legacyAdmin && dirname(path) === join(dir, roleRelative('transactions', 'legacy'));
    const run = () => context.io.lock(dir, () => recoverPending(context, false, false, path));
    function underAdministration(): RecoveryResult {
        safeTarget(dir, admin);
        return withLock(admin, () => {
            if (layoutPath(dir, FILE_RULES['admin-lock'].path) !== admin)
                throw new RecoveryRequired('The active layout changed before recovery');
            if (!separateLegacy) return run();
            safeTarget(dir, legacyConfig);
            return withLock(legacyConfig, run, true);
        });
    }
    if (!separateLegacy) return underAdministration();
    // An old binary can leave a journal beside a fresh current-layout
    // installation. Its previous lock paths still guard the legacy files.
    safeTarget(dir, legacyAdmin);
    return withLock(legacyAdmin, underAdministration, true);
}

export function recover(context: InstallContext, dryRun = false): RecoveryResult {
    const paths = pending(context.configDir);
    const intents = refreshIntents(context.configDir);
    if (!paths.length && !intents.length)
        return { changed: false, transactions: [] };
    function finishRefresh(result: RecoveryResult): RecoveryResult {
        const remaining = refreshIntents(context.configDir);
        if (!remaining.length)
            return result;
        const binding = previousBinding(context.configDir, context.io);
        if (!binding) throw new RecoveryRequired('Plugin refresh has no owned installation binding');
        const packagePrefix = integrationHandoffPrefix(context.configDir, binding);
        if (packagePrefix) {
            // The retained package runner reconciles these intents using the
            // target's capabilities. Do not reinstall its own bundled plugins.
            return { ...result, transactions: [...result.transactions, ...remaining.map(id => ({
                id, kind: 'plugin-refresh', outcome: 'recover --package', packagePrefix,
            }))] };
        }
        const bound = { ...context, launch: binding };
        if (remaining.includes(AGENT_ROWS.name) && (!dryRun || !pending(context.configDir).length)) {
            restoreDisabledAgentRows(bound, dryRun);
        }
        if (!dryRun && remaining.some(name => name !== AGENT_ROWS.name) &&
            install(bound, { finishDisabledRefresh: true }).failed)
            throw new RecoveryRequired('Plugin refresh is still incomplete; inspect doctor and the official inventory');
        if (!dryRun && refreshIntents(context.configDir).length)
            throw new RecoveryRequired('Plugin refresh is still incomplete; inspect doctor and the official inventory');
        return { changed: result.changed || !dryRun, transactions: [...result.transactions, ...remaining.map(id => ({ id, kind: 'plugin-refresh', outcome: 'restore-disabled' }))] };
    }
    if (!paths.length)
        return finishRefresh({ changed: false, transactions: [] });
    if (dryRun)
        return finishRefresh(recoverPending(context, true));
    if (paths.length > 1)
        throw new RecoveryRequired('Multiple pending transactions require inspection; no automatic ordering is assumed');
    return finishRefresh(recoverUnderLocks(context, paths[0]!));
}
