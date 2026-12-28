import { EDITOR_SHORTCUTS_SCHEMA_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { object } from '@fbincon/statusline-core/config/validation';
import { integer } from '@fbincon/statusline-core/json';
import { readJson } from '@fbincon/statusline-core/json-read';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';

export const EDITOR_SHORTCUTS_MAX_BYTES = FILE_RULES.shortcuts.maxBytes;

/** Parse the persistence envelope before applying import or compatibility rules. */
export function parseShortcutDocument(raw: Uint8Array): { schema_version: 1 | 2; bindings: unknown } | 'future' | null {
    try {
        const value = readJson(decodeUtf8(raw), { duplicate() { throw new Error('Duplicate shortcut preference field'); } });
        if (!object(value)) return null;
        const version = integer(value.schema_version);
        if (version > BigInt(EDITOR_SHORTCUTS_SCHEMA_VERSION)) return 'future';
        if ((version !== 1n && version !== 2n) || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'bindings'))
            return null;
        return { schema_version: version === 1n ? 1 : 2, bindings: value.bindings };
    } catch {
        return null;
    }
}
