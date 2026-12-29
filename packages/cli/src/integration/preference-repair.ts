import { DEFAULT_RUNTIME, INSTALLATION_PREFERENCE_SCHEMAS, type InstallationPreferenceKind } from '@fbincon/statusline-core/config/backend-preferences';
import { FILE_RULES, PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { text, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { revision } from '@fbincon/statusline-platform/hash';
import { checkDirectoryCreation } from '@fbincon/statusline-platform/file-access';
import { inspectInstallationPreference, preferenceSnapshot } from '../config/installation-preferences.js';
import { decodePreferences } from '../config/preferences.js';
import { decodeEditorShortcuts } from '../config/editor-shortcuts.js';
import { jsonBytes } from '../config/storage.js';
import { layoutOf, rolePath, withLayout } from '../config/layout.js';
import { assertClear, hash } from '../recovery/journal.js';
import { administration } from '../recovery/service.js';
import type { PreferenceRole, RepairRequest } from './arguments.js';
import { cliCommandHint } from './command-hint.js';
import type { InstallContext } from './model.js';
import { commit, type Change } from './transaction.js';

/** A damaged file cannot attest to an opt-in. Enabling a feature remains an
 * explicit installation decision, independent of this file-only repair. */
function replacement(kind: InstallationPreferenceKind): Buffer {
    switch (kind) {
        case 'external-editor': return jsonBytes({ schema_version: INSTALLATION_PREFERENCE_SCHEMAS[kind][0], experimental_slash_tui: false });
        case 'native-editor': return jsonBytes({ schema_version: INSTALLATION_PREFERENCE_SCHEMAS[kind][0], native_editor: false });
        case 'collection': return jsonBytes(DEFAULT_RUNTIME);
    }
}

interface Proposal {
    change: Change;
    details: LocalizedText[];
    revision: string;
    backup: string;
}

function readCandidate(context: InstallContext, kind: PreferenceRole) {
    const { configDir, io, launch } = context;
    if (kind !== 'ui-language' && kind !== 'shortcuts') {
        const entry = inspectInstallationPreference(configDir, kind, io);
        if (entry.state === 'missing') return null;
        if (entry.state === 'future')
            throw new ConfigError('install.preferences.future', { path: entry.path, schema: entry.schema }, 'unsupported_preference_schema');
        return { ...entry, desired: entry.state === 'damaged' ? replacement(kind) : entry.raw };
    }
    // The existing language and shortcut workflows own their content repairs.
    // This entry point may only restore permissions on a readable document.
    const path = rolePath(configDir, kind);
    const entry = preferenceSnapshot(configDir, kind, io);
    if (!entry) return null;
    const { bytes: raw, identity, mode } = entry;
    const warning = kind === 'ui-language' ? decodePreferences(path, raw).warning : decodeEditorShortcuts(raw).warning;
    if (warning) {
        if (warning.key === 'preferences.future_schema' || warning.key === 'shortcuts.future')
            throw new ConfigError(warning.key, warning.params, 'unsupported_preference_schema');
        const command = cliCommandHint(launch, 'config', '--config-dir', configDir,
            ...(kind === 'ui-language' ? ['language', 'show'] : ['shortcuts', 'check']));
        throw new ConfigError('install.preferences.other', { path, command });
    }
    return { path, raw, identity, mode, desired: raw };
}

function propose(context: InstallContext, kind: PreferenceRole): Proposal | null {
    return withLayout(context.configDir, layoutOf(context.configDir), () => prepareRepair(context, kind));
}

function prepareRepair(context: InstallContext, kind: PreferenceRole): Proposal | null {
    const { configDir } = context;
    const name = FILE_RULES[kind].path, path = rolePath(configDir, kind), backup = rolePath(configDir, 'backups');
    let current: ReturnType<typeof readCandidate>;
    try {
        current = readCandidate(context, kind);
        if (!current) return null;
    } catch (error) {
        if (error instanceof ConfigError && (error.code === 'unsupported_preference_schema' || error.key === 'install.preferences.other'))
            throw error;
        throw new ConfigError('install.preferences.unsafe', { path }, 'io_error');
    }
    const { raw, identity, mode, desired } = current;
    const details: LocalizedText[] = [];
    if (!raw.equals(desired))
        details.push(text('install.preferences.replace', { content: desired.toString('utf8').trimEnd() }));
    if (mode !== null && mode !== PRIVATE_FILE_MODE)
        details.push(text(details.length ? 'install.preferences.replace_mode' : 'install.preferences.mode',
            { mode: mode.toString(8).padStart(4, '0') }));
    if (!details.length) return null;
    try { checkDirectoryCreation(configDir, backup); }
    catch { throw new ConfigError('install.preferences.backup_unsafe', { path: backup }, 'io_error'); }
    const reviewed = { identity, mode };
    return {
        change: { name, path, raw, desired, reviewed }, details, backup,
        revision: revision({ kind, path, ...reviewed, before: hash(raw), after: hash(desired), backup }),
    };
}

function stale(): never {
    throw new ConfigError('install.preferences.changed', {}, 'configuration_conflict');
}

/** Preview does not acquire locks, create a backup, run a write probe or contact the host. */
export function repairPreference(context: InstallContext, request: RepairRequest): LocalizedText[] {
    const { kind, expectedRevision } = request, { configDir, io, launch } = context;
    assertClear(configDir, true);
    const plan = propose(context, kind);
    if (expectedRevision === undefined) {
        if (!plan) return [text('install.preferences.none', { path: rolePath(configDir, kind) })];
        const command = cliCommandHint(launch, 'recover', '--config-dir', configDir, '--repair-preference', kind,
            '--expected-revision', plan.revision, '--yes');
        return [text('install.preferences.preview', { path: plan.change.path, backup: plan.backup }), ...plan.details,
            text('install.preferences.apply', { command })];
    }
    if (expectedRevision !== plan?.revision) stale();
    // A retained plugin refresh can itself depend on a repaired preference.
    // Serialize with that refresh, but never consume or run it here.
    return administration(context, false, () => io.lock(configDir, () => {
        const checked = propose(context, kind);
        if (!checked || expectedRevision !== checked.revision) stale();
        const backup = commit(configDir, 'repair-' + kind, [checked.change], io);
        return [text('install.preferences.done', { path: checked.change.path, backup })];
    }));
}
