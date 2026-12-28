import { mkdirSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FILE_RULES, PRIVATE_DIRECTORY_MODE, fileRule, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { guardArtifactPath } from '@fbincon/statusline-platform/file-access';
import { syncDirectory, withLock } from '@fbincon/statusline-platform/files';
import { revision } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot, directoryIdentity, migrationBackup } from '@fbincon/statusline-platform/layout';
import {
    assertReviewedFile, directoryEntries, matchFile, migrationFile, publishMigrationFile,
} from '@fbincon/statusline-platform/migration';
import { duringMigration, layoutRecord, usesLegacyLocks } from '../config/layout.js';
import type { InstallContext } from '../integration/model.js';
import { registerSharedBindingUnderPrefixLock } from '../management/shared-bindings.js';
import { pending } from '../recovery/journal.js';
import { recoverOfficialStage } from '../recovery/service.js';
import { withRuntimeMigrationLocks } from '../runtime/migration.js';
import { withSourceMigrationLocks } from '../sources/migration.js';
import { inventoryItems, key, target, verifyRetiredRuntime, type Entry } from './inventory.js';
import {
    checkpoint, completeMigration, discardStagingFile, image, prepareMigration, select, verifyCursor, type Transaction,
} from './journal.js';
import { assertConfigurationReadable, assertDrained, hostRevision, movedRoots, type MigrationPlan } from './plan.js';
import { rebindMigratedPlugins } from './plugins.js';
import { changed, pendingPlugin, reviewMigration, verifyProgress, verifySelection, type Review } from './review.js';

// As for the ordinary file journal, crash injection is an in-process test seam.
// Neither a configuration value nor an environment variable can install it.
let observe: ((phase: string) => void) | undefined;
export function observeMigration(next?: (phase: string) => void): () => void {
    const previous = observe;
    observe = next;
    return () => { observe = previous; };
}

/** Use the same lock names as each existing writer. A fresh installation
 * returning to legacy for the first time must reserve both namespaces. */
function withInstallationLocks<T>(plan: MigrationPlan, action: () => T): T {
    const { directory, prefix } = plan;
    const paths: [string, string][] = [];
    if (prefix) paths.push([prefix, join(prefix, FILE_RULES['prefix-lock'].path)]);
    const both = !usesLegacyLocks(directory) || plan.previous?.legacy_locks === false;
    for (const role of ['admin-lock', 'config-lock'] as const) {
        paths.push([directory, join(directory, roleRelative(role, 'legacy'))]);
        if (both) paths.push([directory, join(directory, roleRelative(role, 'current'))]);
    }
    function take(index: number): T {
        const pair = paths[index];
        if (!pair) return action();
        guardArtifactPath(pair[0], pair[1]);
        return withLock(pair[1], () => take(index + 1), true);
    }
    return take(0);
}

/** The official-operation adapter normally acquires its own configuration
 * lock. Here that very lock is already held for the whole transition. */
function lockedContext(context: InstallContext): InstallContext {
    return { ...context, io: { ...context.io, lock(directory, action) {
        if (directory !== context.configDir) throw new Error('Migration cannot lock another installation');
        return action();
    } } };
}

function startExternal(plan: MigrationPlan): MigrationPlan {
    const { external } = plan;
    if (!external?.target) return plan;
    if (directoryIdentity(dirname(external.target), true) !== external.parentIdentity) changed();
    // Reserve an absent root exclusively before publishing the first cursor.
    // Recovery never has to guess who owns an intervening directory.
    if (external.targetIdentity === null) {
        mkdirSync(external.target, { mode: PRIVATE_DIRECTORY_MODE });
        syncDirectory(external.target);
    }
    const targetIdentity = directoryIdentity(external.target);
    if (external.targetIdentity && targetIdentity !== external.targetIdentity ||
        directoryEntries(external.target, external.target, 1).length) changed();
    return { ...plan, external: { ...external, targetIdentity } };
}

/** Only market trees and explicitly empty external targets need pruning.
 * Never remove the root itself or an unlisted or nonempty directory. */
function trimEmptyParents(plan: MigrationPlan, entry: Entry, path: string): void {
    if (!entry.external && fileRule(entry.role).format !== 'bundle') return;
    const base = target(plan, entry, 'destination').root;
    const boundary = join(base, entry.external ? fileRule(entry.role).path : roleRelative(entry.role, plan.to));
    if (path === boundary) return;
    for (let dir = dirname(path); ; dir = dirname(dir)) {
        guardArtifactPath(base, dir);
        try { rmdirSync(dir); syncDirectory(dir); }
        catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === 'ENOTEMPTY' || code === 'EEXIST') return;
            if (code !== 'ENOENT') throw error;
        }
        if (dir === boundary) return;
    }
}

function publish(tx: Transaction, index: number, restore: boolean): void {
    const entry = tx.writes[index]!;
    const { plan } = tx;
    const source = target(plan, entry, 'source'), dest = target(plan, entry, 'destination');
    const desired = restore ? entry.before : entry.source;
    verifyCursor(tx);
    assertReviewedFile(source, entry.source);
    const before = migrationFile(dest);
    if (!matchFile(before, restore ? entry.source : entry.before, !restore)) changed();
    publishMigrationFile(dest, before, desired, image(tx, desired, dest.maximum), {
        check() {
            if (directoryIdentity(plan.directory) !== plan.directoryIdentity) changed();
            if (entry.external && (directoryIdentity(dest.root) !== plan.external!.targetIdentity ||
                directoryIdentity(source.root) !== plan.external!.sourceIdentity)) changed();
            verifyCursor(tx);
            assertReviewedFile(source, entry.source);
        },
        reserve: stage => checkpoint(tx, tx.cursor.phase, tx.cursor.progress, stage),
        created(stage) {
            observe?.('created:' + index);
            checkpoint(tx, tx.cursor.phase, tx.cursor.progress, stage);
        },
        staged: () => observe?.('staged:' + index),
    });
    if (!desired) trimEmptyParents(plan, entry, dest.path);
    checkpoint(tx, restore ? 'restoring' : 'publishing', restore ? index : index + 1);
    observe?.((restore ? 'restored:' : 'published:') + index);
}

function reconcilePublication(tx: Transaction): void {
    if (tx.cursor.phase !== 'publishing' && tx.cursor.phase !== 'restoring') return;
    const { published } = verifyProgress(tx, false);
    discardStagingFile(tx);
    if (tx.cursor.staged && tx.cursor.progress === published) {
        const restoring = tx.cursor.phase === 'restoring';
        const item = tx.writes[restoring ? published - 1 : published]!;
        if (!(restoring ? item.source : item.before)) trimEmptyParents(tx.plan, item, target(tx.plan, item, 'destination').path);
    }
    if (published !== tx.cursor.progress) {
        const entry = tx.writes[Math.min(published, tx.cursor.progress)]!;
        const deleted = tx.cursor.phase === 'restoring' ? !entry.before : !entry.source;
        if (deleted) trimEmptyParents(tx.plan, entry, target(tx.plan, entry, 'destination').path);
    }
    if (tx.cursor.staged || published !== tx.cursor.progress) checkpoint(tx, tx.cursor.phase, published);
}

function verifyWholeSet(context: InstallContext, tx: Transaction): void {
    const { plan } = tx;
    verifyProgress(tx, false);
    if (tx.cursor.phase !== 'restoring') verifyRetiredRuntime(plan, plan.previous);
    const expected = new Set(plan.entries.map(key));
    if (inventoryItems(context, plan).some(entry => !expected.has(key(entry)))) changed();
    assertDrained(plan.directory, plan.prefix, movedRoots(plan));
    if (pending(plan.directory).length) changed();
}

function finish(context: InstallContext, tx: Transaction): void {
    const { plan } = tx;
    if (tx.cursor.phase === 'prepared') {
        checkpoint(tx, 'publishing');
    }
    if (tx.cursor.phase === 'publishing') {
        verifyProgress(tx, false);
        for (let index = tx.cursor.progress; index < tx.writes.length; index++) publish(tx, index, false);
        checkpoint(tx, 'switching');
    }
    if (tx.cursor.phase === 'switching') {
        verifyWholeSet(context, tx);
        if (hostRevision(plan.directory) !== plan.settingsRevision) changed();
        assertConfigurationReadable(context, plan.to);
        select(tx, true);
        observe?.('switched');
        checkpoint(tx, 'plugins');
    }
    if (tx.cursor.phase !== 'plugins') changed();
    if (plan.plugins) rebindMigratedPlugins(context, plan.plugins);
    observe?.('plugins');
    verifyWholeSet(context, tx);
    verifySelection(tx);
    completeMigration(tx);
}

function rollback(context: InstallContext, tx: Transaction): void {
    const { plan } = tx;
    if (tx.cursor.phase === 'plugins') checkpoint(tx, 'undo-plugins');
    if (tx.cursor.phase === 'undo-plugins' && plan.plugins) rebindMigratedPlugins(context, plan.plugins, 'rollback');
    const { published } = verifyProgress(tx, false);
    if (['switching', 'undo-plugins'].includes(tx.cursor.phase)) select(tx, false);
    checkpoint(tx, 'restoring', published);
    for (let index = published - 1; index >= 0; index--) publish(tx, index, true);
    verifySelection(tx);
    verifyWholeSet(context, tx);
    completeMigration(tx);
}

/** A verified non-changing review never creates a directory or lock. */
export function applyMigration(context: InstallContext, review: Review, expected: string): string | null {
    if (expected !== review.revision) changed();
    if (!review.changed) return null;
    const { directory } = review.plan;
    return withInstallationLocks(review.plan, () => {
        const current = reviewMigration(context, review.request);
        if (current.revision !== expected) changed();
        const { plan } = current;
        if (plan.to === 'current' && plan.prefix && review.request.operation !== 'rollback')
            registerSharedBindingUnderPrefixLock(plan.prefix, directory);
        if (!current.transaction && !plan.previous) claimLayoutRoot(directory, 'legacy');
        else if (!current.transaction && revision(layoutRecord(directory)) !== revision(plan.previous)) changed();
        return withSourceMigrationLocks(directory, () => withRuntimeMigrationLocks(directory, () => {
            assertDrained(directory, plan.prefix, movedRoots(plan));
            if (review.request.operation !== 'rollback') verifyRetiredRuntime(plan, plan.previous);
            const tx = current.transaction ?? prepareMigration(startExternal(plan));
            observe?.(tx.cursor.phase);
            return duringMigration(directory, () => {
                const locked = lockedContext(context);
                verifySelection(tx);
                reconcilePublication(tx);
                if (pendingPlugin(tx)) recoverOfficialStage(locked);
                if (review.request.operation === 'rollback') rollback(locked, tx);
                else finish(locked, tx);
                return migrationBackup(directory, tx.cursor.id);
            });
        }, movedRoots(plan)));
    });
}
