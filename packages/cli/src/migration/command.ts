import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileRule, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { renderMessage, t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { expandUser } from '@fbincon/statusline-platform/commands';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import { migrationBackup } from '@fbincon/statusline-platform/layout';
import { ArgumentError, configDirectoryArgument, optionToken } from '../config/arguments.js';
import { migrationPending } from '../config/layout.js';
import { localizedError } from '../errors.js';
import { cliCommandHint } from '../integration/command-hint.js';
import type { InstallContext } from '../integration/model.js';
import { changes, key, MigrationConflicts, target, type Entry } from './inventory.js';
import { loadMigration } from './journal.js';
import { pluginMigrationSteps } from './plugins.js';
import { reviewMigration, type Request, type Review } from './review.js';
import { applyMigration } from './service.js';

interface Options extends Request {
    expected?: string;
    interactive: boolean;
}

function options(args: readonly string[]): Options {
    const seen = new Set<string>();
    const flags: Options = { operation: 'migrate', interactive: false };
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!, name = arg.split('=', 1)[0]!;
        if (seen.has(name)) throw new ArgumentError('duplicate ' + name);
        seen.add(name);
        const dir = configDirectoryArgument(args, i);
        if (dir) {
            i += dir.count - 1;
            continue;
        }
        if (['--resume', '--rollback', '--yes', '--apply', '--dry-run', '--json'].includes(arg)) continue;
        if (!['--to', '--expected-revision', '--runtime-dir'].includes(name)) throw new ArgumentError(arg);
        const value = arg === name ? args[++i] : arg.slice(name.length + 1);
        if (!value?.trim() || optionToken(value) || /[\0\r\n]/u.test(value)) throw new ArgumentError(name);
        if (name === '--to') {
            if (value !== 'current' && value !== 'legacy') throw new ArgumentError('--to current|legacy');
            flags.layout = value;
        } else if (name === '--runtime-dir') flags.runtime = resolve(expandUser(value));
        else {
            if (!/^[a-f0-9]{64}$/u.test(value)) throw new ArgumentError(name);
            flags.expected = value;
        }
    }
    if (seen.has('--resume') || seen.has('--rollback')) {
        if (seen.has('--to') || flags.runtime || seen.has('--resume') && seen.has('--rollback'))
            throw new ArgumentError('--resume | --rollback');
        flags.operation = seen.has('--resume') ? 'resume' : 'rollback';
    }
    flags.interactive = seen.has('--apply');
    if (flags.interactive && (seen.has('--json') || seen.has('--dry-run') || seen.has('--yes') ||
        !process.stdin.isTTY || !process.stdout.isTTY) || seen.has('--yes') !== !!flags.expected ||
        flags.expected && (seen.has('--dry-run') || !seen.has('--config-dir')))
        throw new ConfigError('migration.review_required', {}, 'invalid_request');
    return flags;
}

function describe(review: Review, entry: Entry) {
    const { plan } = review, reverse = review.request.operation === 'rollback';
    const source = target(plan, entry, 'source').path;
    const destination = entry.external && !plan.external?.target ? source : target(plan, entry, 'destination').path;
    const action = plan.reconciled.includes(key(entry)) ? 'reconcile' :
        !entry.source && !entry.before ? 'absent' : !changes(entry) ? 'retain' : reverse
        ? 'restore' : !entry.source ? 'remove' : entry.before ? 'replace' : 'copy';
    return { role: entry.role, owner: fileRule(entry.role).owner, source, target: destination, action,
        revision: entry.source?.sha256 ?? null, destination_revision: entry.before?.sha256 ?? null,
        mode: entry.source?.mode ?? null };
}

function report(review: Review) {
    const { plan, transaction } = review, reverse = review.request.operation === 'rollback';
    const plugins = plan.plugins ? pluginMigrationSteps(plan.plugins, reverse ? 'rollback' : 'forward') : [];
    const retained = ['settings', 'config-skill', 'editor-skill', 'plugin-registry', 'marketplace-registry',
        'native-cache', 'runtime-cache', 'agent-rows-cache', 'transactions', 'backups', 'package-state', 'editor-bridge'] as const;
    return {
        schema_version: 1, operation: review.request.operation, config_dir: plan.directory,
        from: reverse ? plan.to : plan.from, to: reverse ? plan.from : plan.to, prefix: plan.prefix,
        expected_revision: review.revision, changed: review.changed,
        entries: plan.entries.map(entry => describe(review, entry)), conflicts: [],
        retained: retained.map(role => ({ role, path: join(plan.directory, roleRelative(role, plan.from)) })),
        rebuild: ['git-cache', 'usage-display'], plugins, restart_required: plugins.some(row => row.restartRequired),
        runtime: plan.external && { source: plan.external.source, target: plan.external.target ?? plan.external.source },
        backup: transaction ? migrationBackup(plan.directory, transaction.cursor.id) : join(plan.directory, roleRelative('backups', 'current')),
        phase: transaction?.cursor.phase ?? 'review', progress: transaction?.cursor.progress ?? 0,
    };
}

function confirmationCommand(context: InstallContext, review: Review): string {
    const { request } = review;
    const args = ['migrate', '--config-dir', context.configDir];
    if (request.operation !== 'migrate') args.push('--' + request.operation);
    else {
        args.push('--to', review.plan.to);
        if (request.runtime) args.push('--runtime-dir', request.runtime);
    }
    return cliCommandHint(context.launch, ...args, '--expected-revision', review.revision, '--yes');
}

async function confirm(language: Language, stdout: (message: string) => void): Promise<boolean> {
    const reader = createInterface({ input: process.stdin, terminal: false });
    const closed = new AbortController();
    reader.once('close', () => closed.abort());
    try {
        stdout(t('migration.confirm', language) + ' ');
        return /^(y|yes)$/iu.test((await reader.question('', { signal: closed.signal })).trim());
    } catch { return false; }
    finally { reader.close(); }
}

export function migrationFailure(error: unknown, language: Language, stdout: (message: string) => void,
    stderr: (message: string) => void, json: boolean, context?: InstallContext): number {
    const detail = error instanceof ConfigError ? renderMessage(localizedError(error), language) :
        error instanceof PackageError ? t('package.reason_' + error.code, language) :
        error instanceof ArgumentError ? t(error.key, language, error.params) : errorDescription(error);
    const code = error instanceof ConfigError ? error.code : error instanceof ArgumentError ? 'invalid_request' : 'migration_blocked';
    const message = t('migration.blocked', language, { detail });
    let recovery: { phase: string; command: string } | undefined;
    try {
        if (context && migrationPending(context.configDir)) {
            const { cursor } = loadMigration(context.configDir);
            const action = ['undo-plugins', 'restoring'].includes(cursor.phase) ? '--rollback' : '--resume';
            recovery = { phase: cursor.phase, command: cliCommandHint(context.launch, 'migrate',
                '--config-dir', context.configDir, action, '--dry-run') };
        }
    } catch { /* Preserve an unreadable journal and the original refusal. */ }
    const conflicts = error instanceof MigrationConflicts ? error.paths : [detail];
    if (json) stdout(JSON.stringify({ schema_version: 1, error: { code, message }, conflicts, recovery }) + '\n');
    else {
        stderr(message + '\n');
        if (error instanceof MigrationConflicts)
            for (const path of error.paths) stderr(t('migration.conflict', language, { path }) + '\n');
        if (recovery) stderr(t('migration.failed', language, recovery) + '\n');
    }
    return 2;
}

export async function migrationCommand(context: InstallContext, args: readonly string[], language: Language,
    stdout: (message: string) => void, stderr: (message: string) => void): Promise<number> {
    const json = args.includes('--json');
    const line = (key: string, params: Record<string, unknown> = {}) => stdout(t('migration.' + key, language, params) + '\n');
    try {
        const flags = options(args);
        const review = reviewMigration(context, flags);
        const result = report(review);
        if (!json) {
            line('preview', { directory: result.config_dir, from: result.from, to: result.to });
            for (const entry of result.entries) {
                if (entry.action !== 'absent') line('item', entry);
            }
            if (review.plan.external?.target && flags.operation !== 'rollback') {
                line('runtime', { ...result.runtime });
                line('keep_source');
            }
            if (result.plugins.length) line('plugins', { actions: result.plugins.map(row => row.marketplace).join(', ') });
            if (result.changed) line('backup', { path: result.backup });
            else line('unchanged');
            if (result.restart_required) line('restart');
            line('revision', { revision: result.expected_revision });
        }
        if (!flags.expected && !flags.interactive) {
            if (json) stdout(JSON.stringify({ ...result, dry_run: true }) + '\n');
            else if (result.changed) line('next', { command: confirmationCommand(context, review) });
            return 0;
        }
        if (flags.interactive && result.changed && !await confirm(language, stdout)) {
            line('cancelled');
            return 0;
        }
        // A prompt may remain open while another editor saves. Re-read
        // before creating any locks, then verify again under those locks.
        const confirmed = flags.interactive && result.changed ? reviewMigration(context, flags) : review;
        const backup = applyMigration(context, confirmed, flags.expected ?? review.revision);
        if (json) stdout(JSON.stringify({ ...result, backup, phase: 'complete', dry_run: false }) + '\n');
        else {
            if (backup) line('backup', { path: backup });
            line('complete', { layout: result.to });
        }
        return 0;
    } catch (error) { return migrationFailure(error, language, stdout, stderr, json, context); }
}
