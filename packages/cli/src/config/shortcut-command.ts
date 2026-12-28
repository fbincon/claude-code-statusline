import { isAbsolute, relative, resolve, sep } from 'node:path';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import type { EditorShortcutsResult } from '@fbincon/statusline-core/contracts/ui';
import {
    canAssignKey, canonicalShortcutBindings, isBindingMap, isShortcutAction, isShortcutDocument, keyToken, listedShortcut,
    sameShortcutBindings, setShortcutBinding, shortcutConflict, shortcutContexts, shortcutKeys, shortcutLayerLabel,
    shortcutLayerValue, shortcutSchema,
    SHORTCUT_GROUPS, type ShortcutAction, type ShortcutBindings, type ShortcutConflict, type ShortcutScope,
} from '@fbincon/statusline-core/editor/shortcut-map';
import { renderMessage, t, text, type Language } from '@fbincon/statusline-core/i18n/messages';
import { expandUser, resolvedPath } from '@fbincon/statusline-platform/commands';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import { localizedError } from '../errors.js';
import { hash } from '../recovery/journal.js';
import { ArgumentError, parseConfigOptions } from './arguments.js';
import { readEditorShortcuts, setEditorShortcuts } from './editor-shortcuts.js';
import { EDITOR_SHORTCUTS_MAX_BYTES, parseShortcutDocument } from './shortcut-document.js';
import { jsonBytes, type Storage } from './storage.js';
import { exportBytes } from './transfer.js';

const surfaces = ['terminal', 'native'] as const;
const scopes = ['shared', ...surfaces] as const;
const actions = Object.values(SHORTCUT_GROUPS).flat();
const subcommands = ['show', 'check', 'set', 'reset', 'import', 'export'] as const;
const mutationOptions = { '--dry-run': 'boolean', '--expected-revision': 'one' } as const;
const optionKinds = {
    show: {},
    check: {},
    set: { ...mutationOptions, '--scope': 'one' },
    reset: { ...mutationOptions, '--scope': 'one', '--preset': 'boolean' },
    import: { ...mutationOptions, '--source-revision': 'one', '--overwrite': 'boolean' },
    export: { '--overwrite': 'boolean' },
} as const;
const isRevision = (value: string): boolean => value.length === 64 && /^[a-f0-9]{64}$/u.test(value);

function invalidChoice(value: string, option: string, choices: string): ArgumentError {
    return new ArgumentError(`invalid value for ${option}: ${value}`, 'cli.invalid_option_value', { option, value, choices });
}

function parseShortcutArguments(args: readonly string[]) {
    const [first, ...rest] = args;
    if (first === undefined)
        throw new ArgumentError('config shortcuts requires a subcommand', 'cli.required', { arguments: subcommands.join(', ') });
    const operation = subcommands.find(value => value === first);
    if (!operation)
        throw new ArgumentError('unknown shortcuts subcommand: ' + first, 'cli.invalid_choice', { value: first, choices: subcommands.join(', ') });
    const { flags, positional } = parseConfigOptions(rest, { '--json': 'boolean', ...optionKinds[operation] });
    const minimum = operation === 'set' ? 2 : operation === 'import' || operation === 'export' ? 1 : 0;
    const maximum = operation === 'set' ? 2 : 1;
    if (positional.length < minimum)
        throw new ArgumentError('not enough arguments for shortcuts ' + operation, 'cli.required',
            { arguments: operation === 'set' ? 'ACTION KEY' : 'PATH' });
    if (positional.length > maximum)
        throw new ArgumentError('too many arguments for shortcuts ' + operation, 'cli.unrecognized', { arguments: positional.slice(maximum).join(' ') }, { pending: true });
    let action: ShortcutAction | undefined;
    let path: string | undefined;
    if (operation === 'show' || operation === 'set' || operation === 'reset') {
        const id = positional[0];
        if (id !== undefined) {
            if (!isShortcutAction(id))
                throw new ConfigError('shortcuts.cli-unknown-action', { action: id }, 'invalid_request');
            action = id;
        }
    } else path = positional[0];
    const scope = scopes.find(value => value === flags.scope);
    if (typeof flags.scope === 'string' && scope === undefined)
        throw invalidChoice(flags.scope, '--scope', scopes.join(', '));
    if (flags.preset && (!action || !scope || scope === 'shared'))
        throw new ConfigError('shortcuts.cli-preset-arguments', {}, 'invalid_request');
    const expected = flags['expected-revision'];
    const source = flags['source-revision'];
    if (typeof expected === 'string' && expected !== 'absent' && !isRevision(expected))
        throw invalidChoice(expected, '--expected-revision', 'SHA-256, absent');
    if (typeof source === 'string' && !isRevision(source))
        throw invalidChoice(source, '--source-revision', 'SHA-256');
    return {
        operation, action, path, scope, key: positional[1], preset: flags.preset === true,
        dryRun: flags['dry-run'] === true, overwrite: flags.overwrite === true,
        expectedRevision: typeof expected === 'string' ? expected === 'absent' ? null : expected : undefined,
        sourceRevision: typeof source === 'string' ? source : undefined,
    };
}

export function validateShortcutHelp(args: readonly string[]): void {
    const help = args.findIndex(arg => arg === '--help' || arg === '-h');
    const prefix = help < 0 ? args : args.slice(0, help);
    if (!prefix.length) return;
    try { parseShortcutArguments(prefix); }
    catch (error) {
        if (!(error instanceof ArgumentError) || (error.key !== 'cli.required' && !error.help?.pending)) throw error;
    }
}

function shortcutPath(value: string): string {
    if (!value.trim()) throw new ArgumentError('shortcuts requires a path', 'cli.required', { arguments: 'PATH' });
    return resolve(expandUser(value));
}

function shortcutImportPath(value: string, directory: string): string {
    const path = shortcutPath(value);
    const protectedPath = (base: string, target: string) => {
        // A new target on a case-insensitive volume has no canonical filename yet.
        const insensitive = process.platform === 'win32' || process.platform === 'darwin';
        const name = insensitive ? relative(base.toLowerCase(), target.toLowerCase()) : relative(base, target);
        const protectedFiles = [roleRelative('shortcuts', 'legacy'), roleRelative('shortcuts', 'current')];
        const protectedTrees = ['backups', roleRelative('backups', 'current')];
        return !isAbsolute(name) && (protectedFiles.some(file => name === file.split('/').join(sep)) ||
            protectedTrees.some(tree => {
                const root = tree.split('/').join(sep);
                return name === root || name.startsWith(root + sep);
            }));
    };
    // Check the path and its resolved target, including paths through a linked parent.
    if (protectedPath(resolve(directory), path) || protectedPath(resolvedPath(directory), resolvedPath(path)))
        throw new ConfigError('shortcuts.cli-protected-path', { path });
    return path;
}

function readShortcutFile(value: string, directory: string) {
    const path = shortcutImportPath(value, directory);
    let raw: Buffer | null;
    try { raw = readBoundedRegularFile(path, EDITOR_SHORTCUTS_MAX_BYTES); }
    catch (error) {
        throw new ConfigError('shortcuts.cli-read-file', { path, detail: errorDescription(error) }, 'io_error');
    }
    if (!raw) throw new ConfigError('shortcuts.cli-missing-file', { path }, 'io_error');
    const document = parseShortcutDocument(raw);
    if (document === 'future') throw new ConfigError('shortcuts.future');
    if (!isShortcutDocument(document)) {
        if (document && isBindingMap(document.bindings)) {
            // The strict guard also rejects conflicts. Explain validly shaped
            // action collisions without ever applying a compatibility projection.
            const conflict = shortcutConflict(document.bindings);
            if (conflict) throw conflictError(conflict);
        }
        throw new ConfigError('shortcuts.cli-invalid-file', { path });
    }
    return { ...document, source_revision: hash(raw)! };
}

function effectiveShortcuts(bindings: ShortcutBindings, selected?: ShortcutAction) {
    return Object.fromEntries((selected ? [selected] : actions).map(action => [
        action, Object.fromEntries(surfaces.map(surface => [surface,
            Object.fromEntries(shortcutContexts(surface, action).map(context => [context, shortcutKeys(surface, context, bindings, action)]))])),
    ]));
}

function shortcutListing(bindings: ShortcutBindings, language: Language, action?: ShortcutAction): string[] {
    const title = (id: ShortcutAction) => id + '  ' + t('shortcuts.action.' + id, language);
    if (!action) {
        return actions.map(id => [title(id), ...surfaces.flatMap(surface => {
            const keys = listedShortcut(surface, id, bindings);
            return keys ? [t('shortcuts.' + surface + '-short', language) + ' ' + keys] : [];
        })].join(' · '));
    }
    const layer = (scope: ShortcutScope) => '  ' + t('shortcuts.' + scope + '-short', language) +
        ' · ' + shortcutLayerLabel(bindings, scope, action, language);
    return [title(action), layer('shared'), ...surfaces.flatMap(surface => {
        const entries = shortcutContexts(surface, action);
        return entries.length ? [
            layer(surface),
            ...entries.map(context => '    ' + context + '  ' + shortcutKeys(surface, context, bindings, action).join(' / ')),
        ] : [];
    })];
}

function shortcutChanges(before: ShortcutBindings, after: ShortcutBindings, language: Language): string[] {
    const rows: string[] = [];
    for (const scope of scopes) for (const action of actions) {
        if (shortcutLayerValue(before, scope, action) === shortcutLayerValue(after, scope, action)) continue;
        const from = shortcutLayerLabel(before, scope, action, language);
        const to = shortcutLayerLabel(after, scope, action, language);
        rows.push('  ' + t('shortcuts.' + scope + '-short', language) + ' · ' + action + '  ' + from + ' → ' + to);
    }
    return rows;
}

function conflictError(conflict: ShortcutConflict): ConfigError {
    const { key, surface, context, first, second } = conflict;
    return new ConfigError('shortcuts.cli-conflict', { key, context, editor: text('shortcuts.' + surface),
        first: text('shortcuts.action.' + first), second: text('shortcuts.action.' + second) }, 'invalid_request');
}

function normalizedKey(raw: string): string | null {
    if (/[^ -~]/u.test(raw)) return null;
    const key = raw.toLowerCase();
    return key.startsWith('ctrl+') ? keyToken({ key: key.slice(5), ctrl: true }) : keyToken({ key });
}

function appliesInScope(action: ShortcutAction, scope: ShortcutScope): boolean {
    return scope === 'shared' || shortcutContexts(scope, action).length > 0;
}

function changedBindings(args: ReturnType<typeof parseShortcutArguments>, current: ShortcutBindings): ShortcutBindings {
    const { action, scope } = args;
    if (action && scope && !appliesInScope(action, scope))
        throw new ConfigError('shortcuts.cli-unused-scope', { action, scope }, 'invalid_request');
    if (args.operation === 'set') {
        const key = normalizedKey(args.key!), editScope = scope ?? 'shared';
        if (!key || !canAssignKey(action!, key, editScope))
            throw new ConfigError('shortcuts.cli-invalid-key', { action, scope: editScope, key: JSON.stringify(args.key) }, 'invalid_request');
        return setShortcutBinding(current, editScope, action!, key);
    }
    if (!scope && !action) return {};
    let candidate = current;
    for (const layer of scope ? [scope] : scopes) {
        for (const id of action ? [action] : actions) {
            if (appliesInScope(id, layer))
                candidate = setShortcutBinding(candidate, layer, id, args.preset ? null : undefined);
        }
    }
    return candidate;
}

function currentProblem(current: EditorShortcutsResult): ConfigError {
    const warning = current.warning!;
    return new ConfigError(warning.key, warning.params, warning.key === 'shortcuts.read-failed' ? 'io_error' : 'invalid_configuration');
}

type Output = { status: number; stdout: string };

export function shortcutCommand(argv: readonly string[], directory: string, io: Storage, language: Language): Output {
    const delimiter = argv.indexOf('--');
    const json = (delimiter < 0 ? argv : argv.slice(0, delimiter)).includes('--json');
    const emit = (data: unknown, human: string, status = 0): Output => ({
        status, stdout: json ? JSON.stringify(data, null, 2) + '\n' : human + '\n',
    });
    try {
        const args = parseShortcutArguments(argv);
        const { action, operation, path } = args;
        if (operation === 'check' && path !== undefined) {
            const source = readShortcutFile(path, directory);
            return emit({ valid: true, ...source },
                t('shortcuts.cli-check-ok', language) + '\n--source-revision ' + source.source_revision);
        }

        const current = readEditorShortcuts(directory, io);
        const { revision, bindings, warning } = current;
        const message = warning ? renderMessage(warning, language) : null;
        if (operation === 'check')
            return emit({ valid: warning === null, ...current }, message ?? t('shortcuts.cli-check-ok', language), warning ? 2 : 0);
        if (operation === 'show') {
            const revisionLine = t('shortcuts.cli-revision', language, { revision: revision ?? 'absent' });
            const lines = [revisionLine, ...(message ? [t('cli.warning', language, { detail: message })] : []),
                ...shortcutListing(bindings, language, action)];
            return emit({ ...current, effective: effectiveShortcuts(bindings, action) }, lines.join('\n'), warning?.key === 'shortcuts.read-failed' ? 2 : 0);
        }
        if (operation === 'export') {
            if (warning) throw currentProblem(current);
            const document = { schema_version: shortcutSchema(bindings), bindings: canonicalShortcutBindings(bindings) };
            const written = exportBytes(shortcutPath(path!), jsonBytes(document), directory, args.overwrite, 'shortcuts');
            return emit({ path: written, ...document }, t('shortcuts.cli-exported', language, { path: written }));
        }

        const readOnlyWarning = warning?.key === 'shortcuts.future' || warning?.key === 'shortcuts.read-failed';
        const replacesAll = operation === 'import' || operation === 'reset' && !action && !args.scope;
        if (warning && (readOnlyWarning || !replacesAll)) throw currentProblem(current);
        if (args.expectedRevision !== undefined && args.expectedRevision !== revision)
            throw new ConfigError('shortcuts.changed', {}, 'configuration_conflict');
        const source = operation === 'import' ? readShortcutFile(path!, directory) : null;
        if (args.sourceRevision !== undefined && args.sourceRevision !== source?.source_revision)
            throw new ConfigError('shortcuts.cli-source-changed', {}, 'configuration_conflict');

        const candidate = source ? source.bindings : changedBindings(args, bindings);
        const conflict = shortcutConflict(candidate);
        if (conflict) throw conflictError(conflict);
        const document = { schema_version: shortcutSchema(candidate), bindings: canonicalShortcutBindings(candidate) };
        const changesFormat = revision !== null && (current.schema_version !== document.schema_version || !Object.keys(candidate).length);
        const changed = warning !== null || changesFormat || !sameShortcutBindings(bindings, candidate);
        const requiresOverwrite = operation === 'import' && revision !== null && changed && !args.overwrite;
        const requirement = requiresOverwrite ? t('shortcuts.cli-overwrite', language) : '';
        const metadata = { expected_revision: revision, ...(source ? { source_revision: source.source_revision } : {}) };
        if (args.dryRun) {
            const summary = t(changed ? 'shortcuts.cli-would-change' : 'shortcuts.cli-current', language);
            const revisionLine = t('shortcuts.cli-revision', language, { revision: revision ?? 'absent' });
            const sourceLine = source ? '--source-revision ' + source.source_revision : '';
            const changes = json ? [] : shortcutChanges(bindings, candidate, language);
            const effective = !json && action ? shortcutListing(candidate, language, action) : [];
            return emit({ ...document, ...metadata, dry_run: true, changed, requires_overwrite: requiresOverwrite, warning },
                [summary, message, requirement, revisionLine, sourceLine, ...changes, ...effective].filter(Boolean).join('\n'));
        }
        if (requiresOverwrite) throw new ConfigError('shortcuts.cli-overwrite', {}, 'configuration_conflict');
        const saved = setEditorShortcuts(directory, candidate, revision, io);
        return emit({ ...saved, ...metadata, dry_run: false, changed: saved.revision !== revision },
            t(saved.revision !== revision ? 'shortcuts.saved' : 'shortcuts.cli-current', language));
    } catch (error) {
        if (!json) throw error;
        const localization = error instanceof ConfigError ? localizedError(error) :
            error instanceof ArgumentError && language !== 'en' ? text(error.key, error.params) : null;
        const code = error instanceof ConfigError ? error.code : error instanceof ArgumentError ? 'invalid_request' : 'io_error';
        return emit({ error: { code, message: localization ? renderMessage(localization, language) : errorDescription(error), localization } }, '', 2);
    }
}
