import { dirname, join, resolve } from 'node:path';
import { nonBlankPath } from '@fbincon/statusline-core/integration/binding';
import { layoutRelative, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { inspectOwnedDirectory } from '@fbincon/statusline-platform/file-access';
import { revision } from '@fbincon/statusline-platform/hash';
import { directoryIdentity } from '@fbincon/statusline-platform/layout';
import { assertReviewedFile, directoryEntries, matchFile, migrationFile } from '@fbincon/statusline-platform/migration';
import { layoutRecord } from '../config/layout.js';
import type { InstallContext } from '../integration/model.js';
import { assertInactive, journalLayout, pending, readJournal } from '../recovery/journal.js';
import { changes, key, target, verifyRetiredRuntime } from './inventory.js';
import { checkedStagingFile, destination, image, loadMigration, original, type Transaction } from './journal.js';
import { assertDrained, hostRevision, installation, movedRoots, planMigration, type MigrationPlan } from './plan.js';
import { reviewPluginRecovery } from './plugins.js';

export interface Request {
    operation: 'migrate' | 'resume' | 'rollback';
    layout?: Layout;
    runtime?: string;
}
export interface Review {
    request: Request;
    plan: MigrationPlan;
    transaction?: Transaction;
    revision: string;
    changed: boolean;
}
export function changed(): never { throw new ConfigError('migration.changed', {}, 'configuration_conflict'); }

/** A nested official journal must be for this exact relocation. Reading a
 * preview never calls the host, including when its previous result is unknown. */
export function pendingPlugin(tx: Transaction) {
    const { plan, cursor } = tx, { directory } = plan;
    const paths = pending(directory);
    if (!paths.length) return null;
    if (paths.length !== 1 || !['plugins', 'undo-plugins'].includes(cursor.phase))
        throw new Error('Unrelated unfinished transaction during migration');
    const journal = readJournal(directory, paths[0]!);
    if (journal.kind !== 'official' || !plan.plugins?.plugins.some(row => row.registered && row.name === journal.spec) ||
        journal.args.length !== 3 || journal.args[0] !== 'marketplace' || journal.args[1] !== 'add' ||
        journal.args[2] !== join(directory, layoutRelative(journalLayout(journal), journal.spec)))
        throw new Error('Unexpected pending operation during plugin migration');
    assertInactive(journal, 'Plugin migration');
    return journal;
}

export function verifyExternal(tx: Transaction, temporary: string | null): void {
    const { plan } = tx, ext = plan.external;
    if (!ext?.target) return;
    const root = ext.target;
    if (directoryIdentity(ext.source) !== ext.sourceIdentity || directoryIdentity(root) !== ext.targetIdentity) changed();
    // The destination was reviewed empty. A new runtime writer must not be
    // silently merged into the transferred ledger, even under a new ID.
    const paths = new Set<string>(), folders = new Set<string>();
    if (temporary) paths.add(temporary);
    for (const entry of tx.writes) {
        if (!entry.external) continue;
        const path = target(plan, entry, 'destination').path;
        paths.add(path);
        for (let parent = dirname(path); parent !== root; parent = dirname(parent)) folders.add(parent);
    }
    function visit(directory: string): void {
        for (const leaf of directoryEntries(root, directory, paths.size + folders.size + 1)) {
            const path = join(directory, leaf);
            if (folders.has(path) && inspectOwnedDirectory(path)) visit(path);
            else if (!paths.has(path)) changed();
        }
    }
    visit(root);
}

/** A process may stop between a rename and its checkpoint. Accept the
 * published value only at the one position where that can have happened.
 * Reject unrelated edits before starting any restoration or new write. */
export function verifyProgress(tx: Transaction, checkSnapshots = true) {
    const { plan, cursor } = tx;
    const observed = [];
    let index = 0, published = cursor.progress;
    const staging = checkedStagingFile(tx);
    verifyExternal(tx, staging);
    const identical = new Set(plan.reconciled);
    for (const entry of plan.entries) {
        if (identical.has(key(entry))) {
            assertReviewedFile(target(plan, entry, 'source'), entry.source);
            const opposite = { ...plan, to: plan.to === 'legacy' ? 'current' as const : 'legacy' as const };
            if (!matchFile(migrationFile(target(opposite, entry, 'destination')), entry.source)) changed();
        }
        if (entry.external && !plan.external?.target || !entry.external && plan.from === plan.to) continue;
        const source = target(plan, entry, 'source'), dest = target(plan, entry, 'destination');
        assertReviewedFile(source, entry.source);
        if (checkSnapshots) {
            image(tx, entry.source, source.maximum);
            if (!matchFile(entry.source, entry.before)) image(tx, entry.before, dest.maximum);
        }
        const actual = migrationFile(dest);
        observed.push(actual);
        if (!changes(entry)) {
            if (!matchFile(actual, entry.before, true)) changed();
            continue;
        }
        const after = matchFile(actual, entry.source);
        const before = matchFile(actual, entry.before, cursor.phase !== 'restoring');
        if (index === cursor.progress && cursor.phase === 'publishing' && after) {
            if (entry.source && (staging || cursor.staged?.identity !== actual?.identity)) changed();
            published++;
        } else if (index === cursor.progress - 1 && cursor.phase === 'restoring' && before) {
            if (entry.before && (staging || cursor.staged?.identity !== actual?.identity)) changed();
            published--;
        }
        else if (!(index < cursor.progress ? after : before))
            throw new ConfigError('migration.conflict', { path: dest.path }, 'configuration_conflict');
        index++;
    }
    return { published, observed };
}

export function verifySelection(tx: Transaction): void {
    const { cursor, plan } = tx;
    const value = revision(layoutRecord(plan.directory));
    const isOld = revision(original(tx)) === value;
    switch (cursor.phase) {
        case 'switching':
        case 'undo-plugins':
            if (!isOld && revision(destination(tx)) !== value) changed();
            break;
        case 'plugins':
            if (revision(destination(tx)) !== value) changed();
            break;
        default:
            if (!isOld) changed();
    }
}

export function reviewMigration(context: InstallContext, request: Request): Review {
    if (request.operation === 'migrate') {
        const plan = planMigration(context, request.layout ?? 'current', request.runtime);
        return { request, plan, revision: revision(plan),
            changed: plan.from !== plan.to || !!plan.external?.target || plan.reconciled.length > 0 };
    }
    const transaction = loadMigration(context.configDir);
    const { plan, cursor } = transaction;
    if (request.operation !== 'rollback' && ['restoring', 'undo-plugins'].includes(cursor.phase))
        throw new Error('Rollback has already started. Continue with --rollback');
    verifySelection(transaction);
    const { bindingRevision, prefix } = installation(context, plan.from);
    if (bindingRevision !== plan.bindingRevision || prefix !== plan.prefix) changed();
    if (plan.external?.target) {
        const configured = nonBlankPath(process.env.CLAUDE_STATUSLINE_RUNTIME_DIR);
        if (!configured || ![plan.external.source, plan.external.target].includes(resolve(configured)))
            throw new ConfigError('migration.runtime_select', { path: plan.external.source }, 'configuration_conflict');
        if (request.operation === 'resume') verifyRetiredRuntime(plan, plan.previous);
    }
    assertDrained(context.configDir, prefix, movedRoots(plan));
    const progress = verifyProgress(transaction), plugin = pendingPlugin(transaction);
    // A user may have changed unrelated Claude preferences during recovery.
    // Bind the new review to those values only after verifying the protected
    // settings, each installed plugin, and the registration already achieved.
    const settingsRevision = hostRevision(plan.directory);
    const plugins = plan.plugins && reviewPluginRecovery(context, plan.plugins);
    const current = { ...plan, settingsRevision, plugins };
    const reviewed = revision({
        operation: request.operation, cursor, progress, plugin,
        layout: layoutRecord(plan.directory), host: settingsRevision, plugins,
    });
    return { request, plan: current, transaction: { ...transaction, plan: current }, revision: reviewed, changed: true };
}
