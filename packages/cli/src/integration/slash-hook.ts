import { VERSION } from '@fbincon/statusline-core/release';
import { enabledByDefault } from '@fbincon/statusline-core/config/backend-preferences';
import { EDITOR_OUTCOME_MESSAGES, EDITOR_SAVE_UNCONFIRMED, isEditorOutcome, isConfirmedEditorSave } from '@fbincon/statusline-core/terminal/editor-result';
import { fileURLToPath } from 'node:url';
import { object } from '@fbincon/statusline-core/runtime/values';
import { trim } from '@fbincon/statusline-core/runtime/transcript';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { text, renderMessage, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { detectClaudeVersion } from '@fbincon/statusline-platform/commands';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import type { CliEnvironment } from '../main.js';
import { ConfigurationService, atLeast } from '../config/service.js';
import { createStorage } from '../config/storage.js';
import { inspectInstallationPreference, type InstallationPreference } from '../config/installation-preferences.js';
import { readPreferences } from '../config/preferences.js';
import { executeConfig, parseSlashArguments } from '../config/commands.js';
import { ArgumentError, CONFIG_ACTIONS } from '../config/arguments.js';
import { configDirectory, renderInput } from '../rendering/main.js';
import { localizedError } from '../errors.js';
import { UNAVAILABLE_MESSAGE } from './editor.js';
import { cliCommandHint } from './command-hint.js';
import { runtimeContext } from '../runtime/context.js';
import { TaskService } from '../runtime/tasks/service.js';
import { lifecycleId } from '@fbincon/statusline-core/runtime/tasks/model';
const cut = (value: string, length: number) => [...value].slice(0, length).join('');
const defaultConfigure = (process.platform === 'win32' ? 'claude-statusline.cmd' : 'claude-statusline') + ' configure';
export function safeErrorReason(message: unknown, configure = defaultConfigure): string | LocalizedText {
    if (typeof message !== 'string')
        return 'Interactive status line configuration failed.';
    if (message === UNAVAILABLE_MESSAGE)
        return text('slash.unavailable', { configure });
    return cut(message.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u).map(trim).find(Boolean) ?? 'Interactive status line configuration failed.', 500);
}
export function experimentalReason(result: unknown, configure = defaultConfigure): string | LocalizedText {
    const row = object(result) ? result : {}, outcome = row.outcome;
    if (isEditorOutcome(outcome)) {
        const saved = isConfirmedEditorSave(outcome);
        if (!saved && row.save_unconfirmed === true)
            return text(EDITOR_SAVE_UNCONFIRMED);
        if (saved && typeof row.message === 'string')
            return cut(row.message, 2000);
        // Legacy results do not distinguish known and unknown save outcomes.
        if (outcome !== 'updated' && outcome !== 'error')
            return text(EDITOR_OUTCOME_MESSAGES[outcome]);
    }
    return safeErrorReason(row.message, configure);
}
export async function handlePayload(data: unknown, environment: CliEnvironment = {}): Promise<string | null> {
    if (!object(data) || data.hook_event_name !== 'UserPromptExpansion' || data.expansion_type !== 'slash_command' || !['statusline-config', 'statusline-configure'].includes(data.command_name as string))
        return null;
    const configDir = configDirectory(environment.configDir), io = createStorage(environment.now);
    const decision = (reason: string | LocalizedText) => pythonJson({ decision: 'block', reason: renderMessage(reason, readPreferences(configDir, io).ui_language) }, { ensureAscii: false, compact: true });
    const commandArgs = data.command_args ?? '', external = data.command_name === 'statusline-configure';
    if (typeof commandArgs !== 'string')
        return decision(text(external ? 'slash.tui_invalid_arguments' : 'slash.invalid_arguments'));
    const args = trim(commandArgs);
    if (!external && !args)
        return null;
    if (['help', '--help', '-h'].includes(args))
        return decision(external ? text('slash.tui_usage') : text('slash.config_usage', { actions: CONFIG_ACTIONS.join(', ') }));
    const launch = () => environment.launch ?? { executable: process.execPath, args: [fileURLToPath(new URL('../entry.js', import.meta.url))] };
    if (!external) {
        const language = readPreferences(configDir, io).ui_language;
        let message: string | LocalizedText;
        try {
            const parsed = parseSlashArguments(commandArgs), service = new ConfigurationService({ configDir, launch: launch(), hostVersion: environment.hostVersion ?? detectClaudeVersion }, io);
            const project = typeof data.cwd === 'string' && data.cwd.trim() && !/[\p{Cc}\p{Cs}]/u.test(data.cwd) ? data.cwd : undefined;
            message = executeConfig(parsed, service, language, environment.nextId, project);
        }
        catch (error) {
            if (!(error instanceof ConfigError || error instanceof ArgumentError))
                throw error;
            // A failed write or rollback cannot establish that the original bytes survived.
            if (error instanceof ConfigError && error.code === 'io_error') return decision(localizedError(error));
            const detail = error instanceof ConfigError ? localizedError(error) : language === 'en' ? error.message : text(error.key, error.params);
            message = text('slash.config_unchanged', { detail });
        }
        return decision(message);
    }
    if (args)
        return decision(text('slash.no_arguments', { usage: text('slash.tui_usage') }));
    const hint = (...args: string[]) => cliCommandHint(launch(), ...args, '--config-dir', configDir);
    try {
        let preference: InstallationPreference<'external-editor'>;
        try {
            preference = inspectInstallationPreference(configDir, 'external-editor', io);
        }
        catch (error) {
            if (!(error instanceof ConfigError)) throw error;
            return decision(text('slash.tui_preference_unreadable', { detail: localizedError(error), doctor: hint('doctor') }));
        }
        if (preference.state === 'future')
            return decision(text('slash.tui_preference_unsupported', { detail: localizedError(preference.error), doctor: hint('doctor') }));
        if (preference.state === 'damaged')
            return decision(text('install.preferences.damaged', {
                path: preference.path, command: hint('recover', '--repair-preference', 'external-editor', '--dry-run'),
            }));
        const enabled = preference.state === 'missing' ? enabledByDefault(VERSION) : preference.value;
        if (!enabled)
            return decision(text('slash.tui_disabled', { enable: hint('install', '--experimental-slash-tui'), configure: hint('configure') }));
        const version = (environment.hostVersion ?? detectClaudeVersion)();
        if (!atLeast(version, [2, 1, 258]))
            return decision(version === null ? text('slash.tui_host_unknown', { doctor: hint('doctor'), configure: hint('configure') })
                : text('slash.tui_suspended', { install: hint('install') }));
        const editor = environment.editor ?? (await import('./launcher.js')).launchEditor;
        const result = await editor({ configDir, backend: launch(), cwd: data.cwd });
        return decision(experimentalReason(result, result.message === UNAVAILABLE_MESSAGE ? hint('configure') : undefined));
    }
    catch (error) {
        return decision(safeErrorReason('Interactive status line configuration failed: ' + errorDescription(error)));
    }
}
export async function slashHook(read: () => string | Uint8Array, environment: CliEnvironment = {}): Promise<string> {
    try {
        const input = renderInput(read);
        const configure = object(input) && input.hook_event_name === 'UserPromptExpansion' && input.expansion_type === 'slash_command' &&
            input.command_name === 'statusline-configure' && lifecycleId(input.session_id) ? input : null;
        let timing: { context: ReturnType<typeof runtimeContext>; began: bigint } | null = null;
        if (configure) {
            try {
                const context = environment.runtime ?? runtimeContext(configDirectory(environment.configDir));
                timing = { context, began: context.sample().wall_ns };
            }
            catch {}
        }
        const result = await handlePayload(input, environment);
        if (result !== null && configure && timing) {
            try { new TaskService(timing.context).blockConfiguration(configure.session_id, configure.prompt_id, timing.began); }
            catch {}
        }
        return result === null ? '' : result + '\n';
    }
    catch {
        return '';
    }
}
