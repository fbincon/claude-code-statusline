import { join } from 'node:path';
import { EDITOR_SHORTCUTS_FILENAME, type EditorShortcutsResult } from '@fbincon/statusline-core/contracts/ui';
import { canonicalShortcutBindings, isBindingMap, isShortcutDocument, readShortcutBindings, sameShortcutBindings, shortcutConflict, shortcutSchema } from '@fbincon/statusline-core/editor/shortcut-map';
import { ConfigError, fail } from '@fbincon/statusline-core/config/validation';
import { text, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { FileLockBusyError } from '@fbincon/statusline-platform/files';
import { artifact, errorDetail, jsonBytes, readWithConfigurationLock, type Storage } from './storage.js';
import { parseShortcutDocument } from './shortcut-document.js';
import { safeTarget } from '../integration/paths.js';
import { commit, recoverFiles } from '../recovery/files.js';
import { assertClear, hash, pending, readJournal, type FileEntry } from '../recovery/journal.js';
import { layoutName, rolePath } from './layout.js';

type DecodedShortcuts = Pick<EditorShortcutsResult, 'schema_version' | 'bindings' | 'warning'>;

function defaults(warning: LocalizedText | null = null): DecodedShortcuts {
    return { schema_version: 1, bindings: {}, warning };
}

export function decodeEditorShortcuts(raw: Buffer | null): DecodedShortcuts {
    if (raw === null) return defaults();
    const document = parseShortcutDocument(raw);
    if (document === 'future') return defaults(text('shortcuts.future'));
    if (isShortcutDocument(document)) return { ...document, warning: null };
    if (document?.schema_version === 1) {
        const decoded = readShortcutBindings(document.bindings);
        if (decoded) return { schema_version: 1, ...decoded };
    }
    return defaults(text('shortcuts.invalid'));
}

export function readEditorShortcuts(directory: string, io: Storage): EditorShortcutsResult {
    const failed = (detail: string | LocalizedText): EditorShortcutsResult => ({
        schema_version: 1, revision: null, bindings: {}, warning: text('shortcuts.read-failed', { detail }),
    });
    try {
        return readWithConfigurationLock(directory, locked => {
            const name = layoutName(directory, EDITOR_SHORTCUTS_FILENAME), path = join(directory, name);
            safeTarget(directory, path);
            let committed: FileEntry | undefined;
            try {
                for (const file of pending(directory)) {
                    const journal = readJournal(directory, file);
                    if (journal.kind !== 'files') continue;
                    const entry = journal.entries.find(item => item.path === name);
                    if (!entry) continue;
                    if (!locked || committed || journal.phase !== 'committed' || journal.progress !== journal.entries.length)
                        return failed(text('shortcuts.read-recovery'));
                    // Recovery verifies every target and before-image without clearing the journal.
                    recoverFiles(journal, io, true);
                    committed = entry;
                }
            } catch { return failed(text('shortcuts.read-recovery')); }
            const raw = io.read(path), revision = hash(raw);
            if (committed && committed.after !== revision) return failed(text('shortcuts.read-recovery'));
            const { schema_version, bindings, warning } = decodeEditorShortcuts(raw);
            return { schema_version, revision, bindings, warning };
        });
    } catch (error) {
        return failed(error instanceof FileLockBusyError ? text('shortcuts.read-busy') : errorDetail(error));
    }
}

export function setEditorShortcuts(directory: string, bindings: unknown, expected: unknown, io: Storage): EditorShortcutsResult {
    if (!isBindingMap(bindings) || shortcutConflict(bindings) || !(expected === null || typeof expected === 'string' && expected.length === 64 && /^[a-f0-9]{64}$/u.test(expected)))
        throw new ConfigError('shortcuts.invalid-request', {}, 'invalid_request');
    const canonical = canonicalShortcutBindings(bindings);
    const schema_version = shortcutSchema(canonical);
    const result = { schema_version, bindings: canonical, warning: null };
    try {
        return io.lock(directory, () => {
            assertClear(directory);
            const path = rolePath(directory, 'shortcuts');
            safeTarget(directory, path);
            const raw = io.read(path), revision = hash(raw), current = decodeEditorShortcuts(raw);
            if (current.warning?.key === 'shortcuts.future') fail('shortcuts.future');
            if (expected !== revision) throw new ConfigError('shortcuts.changed', {}, 'configuration_conflict');
            const hasBindings = Object.keys(canonical).length > 0;
            if (hasBindings && current.schema_version === schema_version && current.warning === null && sameShortcutBindings(canonical, current.bindings))
                return { ...result, revision };
            const desired = hasBindings ? jsonBytes({ schema_version, bindings: canonical }) : null;
            if (desired !== null || raw !== null) commit(directory, 'editor-shortcuts', [{ ...artifact(path, raw, EDITOR_SHORTCUTS_FILENAME), desired }], io, raw !== null);
            return { ...result, revision: hash(desired) };
        });
    } catch (error) {
        if (error instanceof ConfigError) throw error;
        throw new ConfigError('shortcuts.write-failed', { detail: errorDetail(error) }, 'io_error');
    }
}
