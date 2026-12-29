import { resolve } from 'node:path';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import {
    isStorageId, isStorageRevision, type BackupRestoreReview, type StorageActionResult,
    type StorageEntry, type StorageInventory,
} from '@fbincon/statusline-core/contracts/storage';
import { restoreAction, storageAge, storageBytes, storageKind, storageReason, storageRole, storageText } from '@fbincon/statusline-core/editor/storage-format';
import { renderMessage, t, text, type Language } from '@fbincon/statusline-core/i18n/messages';
import { expandUser } from '@fbincon/statusline-platform/commands';
import { ArgumentError, configDirectoryArgument, optionToken } from '../config/arguments.js';
import type { ConfigurationService } from '../config/service.js';
import { localizedError } from '../errors.js';
import { cliCommandHint } from '../integration/command-hint.js';
import { cleanupStorage, storageInventory } from './inventory.js';
import { restoreBackup, reviewBackup } from './restore.js';

type Request =
    | { action: 'inventory'; offset: number; id?: string; prefix: string | null }
    | { action: 'restore' | 'cleanup'; id: string; prefix: string | null; expected?: string };

function usage(): never {
    throw new ConfigError('storage.usage', {}, 'invalid_request');
}

/** Reject duplicated options and ambiguous intent before reading a backup or acquiring a write lock. */
function parse(args: readonly string[]): Request {
    const seen = new Set<string>(), positional: string[] = [];
    let offset = 0, select: string | undefined, expected: string | undefined, prefix: string | null = null;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        if (!arg.startsWith('-')) {
            positional.push(arg);
            continue;
        }
        const flag = arg.split('=', 1)[0]!;
        if (seen.has(flag)) return usage();
        seen.add(flag);
        const dir = configDirectoryArgument(args, i);
        if (dir) {
            i += dir.count - 1;
            continue;
        }
        if (['--json', '--apply', '--dry-run'].includes(arg)) continue;
        if (!['--prefix', '--expected-revision', '--offset', '--id'].includes(flag)) return usage();
        const value = flag === arg ? args[++i] : arg.slice(flag.length + 1);
        if (!value?.trim() || optionToken(value) || /[\p{Cc}\p{Cs}]/u.test(value)) return usage();
        switch (flag) {
            case '--prefix':
                if (value.length > 8192) return usage();
                prefix = resolve(expandUser(value));
                break;
            case '--id':
                if (!isStorageId(value)) return usage();
                select = value;
                break;
            case '--offset':
                if (!/^[0-9]+$/u.test(value) || !Number.isSafeInteger(Number(value))) return usage();
                offset = Number(value);
                break;
            case '--expected-revision':
                if (!isStorageRevision(value)) return usage();
                expected = value;
        }
    }
    const apply = seen.has('--apply'), preview = seen.has('--dry-run');
    if (positional.length === 0) {
        if (apply || expected || preview || select && seen.has('--offset')) return usage();
        return { action: 'inventory', offset, id: select, prefix };
    }
    const [action, id] = positional;
    if (positional.length !== 2 || !isStorageId(id) || action !== 'restore' && action !== 'cleanup' ||
        select || seen.has('--offset') || action === 'restore' && prefix !== null ||
        apply === preview || apply !== Boolean(expected)) return usage();
    return { action, id, prefix, expected };
}

function describe(service: ConfigurationService, language: Language) {
    const { configDir, launch } = service.context;
    const message = (key: string, params: Record<string, unknown> = {}) => t('storage.' + key, language, params);
    const reasons = (codes: string[]) => codes.map(code => storageReason(code, language)).join(' · ');
    const hint = (args: string[], prefix: string | null) => cliCommandHint(launch, 'storage', ...args,
        '--config-dir', configDir, ...prefix ? ['--prefix', prefix] : []);
    const confirm = (action: 'cleanup' | 'restore', id: string, prefix: string | null, revision: string) =>
        message('cli.confirm', { command: hint([action, id, '--apply', '--expected-revision', revision], prefix) });

    function entry(row: StorageEntry): string[] {
        const flags = [row.restorable ? message('cli.restorable') : '', row.removable ? message('cli.removable') : ''].filter(Boolean);
        const lines = [
            [row.id, storageKind(row.kind, language), storageBytes(row.bytes, language),
                storageAge(row.created_at, language), ...flags].join(' · '),
            '  ' + message('cli.location', { path: row.path, owner: row.owner }),
        ];
        if (row.references.length) lines.push('  ' + message('cli.references', { items: row.references.join(', ') }));
        if (row.reasons.length) lines.push('  ' + message('cli.protected', { reasons: reasons(row.reasons) }));
        return lines;
    }

    function inventory(report: StorageInventory): string[] {
        const lines = [
            message('cli.root', { path: configDir }),
            message('cli.capacity', { count: report.total, total: storageBytes(report.total_bytes, language),
                available: storageBytes(report.reclaimable_bytes, language) }),
        ];
        if (report.incomplete) lines.push(message('cli.incomplete'));
        for (const operation of report.recovery) {
            const details = operation.blocked ? reasons(operation.reasons) : cliCommandHint(launch, ...operation.args);
            lines.push(message('cli.recover', { kind: storageKind(operation.kind, language), id: operation.id, details }));
        }
        for (const row of report.rows) lines.push(...entry(row));
        const next = report.offset + report.rows.length;
        if (next < report.total) lines.push(message('cli.next', { command: hint(['--offset', String(next)], report.prefix) }));
        if (report.rows.length) lines.push(message('help'));
        return lines;
    }

    function review(report: BackupRestoreReview): string[] {
        const lines = [message('cli.restore', { id: report.id, path: configDir })];
        for (const file of report.files) {
            lines.push([restoreAction(file.action, language), storageRole(file.role, language), '.' + file.state, file.path].join(' · '));
            if (file.fields.length) lines.push('  ' + file.fields.join(', '));
            const absent = message('cli.absent');
            lines.push('  ' + message('cli.revisions', { current: file.current ?? absent, proposed: file.proposed ?? absent }));
        }
        if (report.preserved_count) lines.push(message('cli.preserved', { count: report.preserved_count }));
        if (report.warnings.length) lines.push(reasons(report.warnings));
        lines.push(report.files.some(file => file.action !== 'preserve' && file.action !== 'unchanged')
            ? confirm('restore', report.id, null, report.revision) : message('cli.unchanged'));
        return lines;
    }

    function cleanup(row: StorageEntry, prefix: string | null): string[] {
        const lines = entry(row);
        if (row.removable) {
            lines.push(message('cli.cleanup', { path: row.path }), confirm('cleanup', row.id, prefix, row.revision));
        }
        return lines;
    }

    function receipt(result: StorageActionResult): string[] {
        const lines = [result.changed ? message('cli.applied.' + result.action, { id: result.id }) : message('cli.unchanged')];
        if (result.backup_dir) lines.push(t('cli.backup', language, { path: result.backup_dir }));
        return lines;
    }

    return { inventory, review, cleanup, receipt };
}

export function storageCommand(service: ConfigurationService, args: readonly string[], language: Language): string {
    const request = parse(args);
    const view = describe(service, language);
    const format = <T>(value: T, lines: (value: T) => string[]) => args.includes('--json')
        ? JSON.stringify(value)
        : lines(value).map(storageText).join('\n');
    if (request.action === 'inventory')
        return format(storageInventory(service, request.prefix, request.offset, request.id), view.inventory);
    const { action, id, expected, prefix } = request;
    if (expected) return format(action === 'restore' ? restoreBackup(service, id, expected) :
        cleanupStorage(service, prefix, id, expected), view.receipt);
    if (action === 'restore') return format(reviewBackup(service, id), view.review);
    const [selected] = storageInventory(service, prefix, 0, id).rows;
    if (!selected) throw new ConfigError('storage.error.selection', {}, 'invalid_request');
    return format(selected, row => view.cleanup(row, prefix));
}

export function storageFailure(error: unknown, language: Language): string {
    const localization = error instanceof ConfigError ? localizedError(error) :
        error instanceof ArgumentError ? text(error.key, error.params) : text('storage.error.read');
    const code = error instanceof ConfigError ? error.code : error instanceof ArgumentError ? 'invalid_request' : 'io_error';
    return JSON.stringify({ error: { code, message: renderMessage(localization, language), localization } });
}
