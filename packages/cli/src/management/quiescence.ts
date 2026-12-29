import { lstatSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { processAlive } from '@fbincon/statusline-platform/processes';
import { safeTarget } from '../integration/paths.js';
import { readExecution } from './execution.js';
import { editorReservationPath, packageHistoryEntries, pendingPath, prefixKey, readOperation } from './store.js';

function trustedPrefix(value: unknown): string {
    if (typeof value !== 'string' || !isAbsolute(value) || value !== resolve(value) || /[\0\r\n]/u.test(value))
        throw new PackageError('journal');
    return value;
}

function readRecord(directory: string, path: string, maximum = 1024 * 1024): unknown {
    safeTarget(directory, path);
    try { return JSON.parse(readPrivateState(path, maximum).toString('utf8')); }
    catch { throw new PackageError('journal'); }
}

function property(record: unknown, key: string): unknown {
    return record && typeof record === 'object' && Object.hasOwn(record, key) ? (record as Record<string, unknown>)[key] : undefined;
}

/** Repeat under the selected prefix and common configuration locks before migration writes. */
export function assertPackageLayoutQuiescent(configDir: string, boundPrefix?: string): void {
    const prefixes = new Set<string>(boundPrefix ? [trustedPrefix(boundPrefix)] : []);
    for (const { name, path } of packageHistoryEntries(configDir, 'installations')) {
        const record = readRecord(configDir, path), prefix = trustedPrefix(property(property(record, 'current'), 'prefix'));
        if (property(record, 'schema_version') !== 1 || name !== prefixKey(prefix) + '.json')
            throw new PackageError('journal');
        prefixes.add(prefix);
    }
    for (const { name, path } of packageHistoryEntries(configDir, 'transactions')) {
        const record = readRecord(configDir, join(path, 'operation.json'));
        const prefix = trustedPrefix(property(record, 'prefix'));
        const operation = readOperation(configDir, prefix, name);
        prefixes.add(prefix);
        if (operation.executors?.some(({ pid, token }) => processAlive(pid, token) !== false))
            throw new PackageError('busy');
        if (operation.stage !== 'complete')
            throw new PackageError('pending');
    }
    for (const { name } of packageHistoryEntries(configDir, 'executions')) {
        const { value, pid, token } = readExecution(configDir, name);
        prefixes.add(trustedPrefix(value.prefix));
        if (pid !== null && (token === null || processAlive(pid, token) !== false) ||
            pid === null && value.state === 'running')
            throw new PackageError('busy');
    }
    for (const prefix of prefixes) {
        const pending = pendingPath(prefix), editor = editorReservationPath(prefix);
        safeTarget(prefix, pending);
        if (lstatSync(pending, { throwIfNoEntry: false }))
            throw new PackageError('pending');
        safeTarget(prefix, editor);
        if (!lstatSync(editor, { throwIfNoEntry: false })) continue;
        const record = readRecord(prefix, editor, FILE_RULES['editor-reservation'].maxBytes);
        const id = property(record, 'id');
        if (property(record, 'owner') !== 'claude-code-statusline' || property(record, 'schema_version') !== 1 ||
            property(record, 'configDir') !== configDir || typeof id !== 'string')
            throw new PackageError('busy');
        const execution = readExecution(configDir, id);
        if (execution.value.prefix !== prefix || execution.pid === null || execution.token === null ||
            processAlive(execution.pid, execution.token) !== false)
            throw new PackageError('busy');
    }
}
