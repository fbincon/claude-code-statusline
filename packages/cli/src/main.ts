import { VERSION } from '@fbincon/statusline-core/release';
import { nonBlankPath } from '@fbincon/statusline-core/integration/binding';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import type { RuntimeContext } from './runtime/context.js';
import type { EditorLauncher } from './integration/editor.js';
import type { RenderEnvironment } from '@fbincon/statusline-core/rendering/context';
import type { Language } from '@fbincon/statusline-core/i18n/messages';
import type { DiagnosticProbe, DiagnosticTarget } from '@fbincon/statusline-core/diagnostics/report';
export interface CliEnvironment {
    configDir?: string;
    launch?: LaunchSpec;
    hostVersion?: () => readonly number[] | null;
    now?: () => Date;
    nextId?: () => string;
    stdin?: () => string;
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    runtime?: RuntimeContext;
    editor?: EditorLauncher;
    renderObservations?: Partial<RenderEnvironment>;
    installation?: { io?: import('./config/storage.js').Storage; host?: (spec: import('./integration/model.js').ModSpec) => import('./integration/model.js').Host };
}
export async function main(argv: readonly string[] = process.argv.slice(2), environment: CliEnvironment = {}): Promise<number> {
    const stdout = environment.stdout ?? (text => { process.stdout.write(text); });
    const stderr = environment.stderr ?? (text => { process.stderr.write(text); });
    const stdin = environment.stdin ?? (() => decodeUtf8(readFileSync(0)));
    const args = [...argv];
    if (args.length === 1 && args[0] === '--version') {
        stdout(`claude-statusline ${VERSION}\n`);
        return 0;
    }
    if (args.length === 1 && args[0] === 'hook') {
        const [{ hook }, { runtimeContext }] = await Promise.all([import('./runtime/hook.js'), import('./runtime/context.js')]);
        try {
            await hook(environment.stdin ?? (() => readFileSync(0)), environment.runtime ?? runtimeContext(environment.configDir));
        } catch { /* An unusable configuration target must leave the host turn alone. */ }
        return 0;
    }
    async function renderer(command: string): Promise<number> {
        const read = environment.stdin ?? (() => readFileSync(0));
        if (command === 'slash-hook') {
            const { slashHook } = await import('./integration/slash-hook.js');
            stdout(await slashHook(read, environment));
        }
        else {
            // The installed process boundary has a single-file renderer. Keep
            // injected callers on the shared module graph (including its locks).
            const { render } = Object.keys(environment).length === 0
                ? await import('./rendering/command.js') : await import('./rendering/main.js');
            stdout(await render(read, { configDir: environment.configDir, runtime: environment.runtime, now: environment.now ? () => environment.now!().getTime() / 1000 : undefined, observations: environment.renderObservations }, command === 'render-subagents'));
        }
        return 0;
    }
    if (args.length === 1 && ['render', 'render-subagents', 'slash-hook'].includes(args[0]!))
        return renderer(args[0]!);
    if (args[0] === 'render-subagents' && ['--agent-row-batch', '--agent-row-loaded', '--agent-row-ready'].includes(args[1] ?? '')) {
        const { agentRowCommand } = await import('./integration/agent-row-command.js');
        stdout(await agentRowCommand(args.slice(1), environment.configDir, environment.stdin));
        return 0;
    }
    if (args[0] === 'runtime') {
        // The Mod passes a single directory argument. The general parser still
        // owns help, extra arguments and positional values that resemble options.
        const flag = args[1], value = args[2];
        let directory: string | undefined;
        if (args.length === 3 && flag === '--config-dir' && value !== undefined && !value.startsWith('-'))
            directory = value;
        else if (args.length === 2 && flag?.startsWith('--config-dir='))
            directory = flag.slice('--config-dir='.length);
        if (args.length === 1 || nonBlankPath(directory) !== undefined) {
            const { runtimeCommand } = await import('./runtime/command.js');
            return runtimeCommand(environment, stdout, stderr, directory);
        }
    }
    // Self-replacement must move to an independent process before storage or
    // terminal adapters can load the installed native module on Windows.
    const { managementRequest } = await import('./management/arguments.js');
    if (managementRequest(args)) {
        const { bootstrap } = await import('./management/bootstrap.js');
        return bootstrap(args, stderr);
    }
    // Management translations and storage stay outside the rendering hot path.
    const { ArgumentError, configDirectoryArgument, isConfigDirectoryOption, parseConfig, validateConfigHelp } = await import('./config/arguments.js');
    const { ConfigError } = await import('@fbincon/statusline-core/config/validation');
    const { t } = await import('@fbincon/statusline-core/i18n/messages');
    const { resolveLanguage } = await import('@fbincon/statusline-core/i18n/registry');
    const { localizedError } = await import('./errors.js');
    let selectedLanguage: string | undefined;
    let language: Language = 'en';
    const commandIndex = args[0] === '--language' ? 2 : args[0]?.startsWith('--language=') ? 1 : 0;
    const storageJson = args[commandIndex] === 'storage' && args.slice(commandIndex + 1).includes('--json');
    const diagnosticName = args[commandIndex] === 'doctor' ? 'doctor' : args[commandIndex] === 'diagnose' ? 'diagnose' : null;
    const sourceInvocation = args[commandIndex] === 'source';
    const reportFlags = diagnosticName || sourceInvocation ? args.slice(commandIndex + 1) : [];
    const separator = reportFlags.indexOf('--'), reportOptions = separator === -1 ? reportFlags : reportFlags.slice(0, separator);
    const redactDiagnostic = reportOptions.some(flag => flag === '--redact' || flag.startsWith('--redact='));
    const redactedSource = sourceInvocation && redactDiagnostic;
    const machineDiagnostic = diagnosticName !== null &&
        (redactDiagnostic || reportOptions.some(flag => flag === '--json' || flag.startsWith('--json=')));
    const diagnosticProbes: DiagnosticProbe[] = [];
    let diagnosticTarget: DiagnosticTarget | undefined;
    function taskFailure(error: unknown): number {
        const localization = error instanceof ConfigError ? localizedError(error) : null;
        const message = localization ? t(localization.key, language, localization.params) : errorDescription(error);
        stdout(JSON.stringify({ error: { code: error instanceof ConfigError ? error.code : 'invalid_request', message, localization } }) + '\n');
        return 2;
    }
    try {
        if (args[0] === '--language' || args[0]?.startsWith('--language=')) {
            const flag = args.shift()!;
            selectedLanguage = resolveLanguage(flag.includes('=') ? flag.slice(11) : args.shift()) ?? undefined;
            if (selectedLanguage === undefined)
                throw new ArgumentError('unsupported --language');
            language = selectedLanguage as Language;
        }
        if (args.length === 1 && args[0] === '--version') {
            stdout(`claude-statusline ${VERSION}\n`);
            return 0;
        }
        // A literal after -- belongs to the command's payload.
        const literal = args.indexOf('--'), optionArgs = literal < 0 ? args : args.slice(0, literal);
        const first = !args.length || ['--prefix','--config-dir','--dry-run'].some(flag=>args[0]===flag || args[0]?.startsWith(flag+'='));
        const administrative = first || ['setup', 'install', 'uninstall', 'doctor', 'recover', 'migrate'].includes(args[0] ?? '');
        const directoryAnywhere = administrative || ['diagnose', 'task', 'storage', 'update', 'rollback'].includes(args[0] ?? '');
        // Bare host callbacks do not own --config-dir. Their help must still
        // work when preceded by an unrecognized argument.
        const directoryIndex = directoryAnywhere ? optionArgs.findIndex(isConfigDirectoryOption)
            : ['config', 'ui', 'runtime', 'configure', 'source'].includes(args[0] ?? '') ? 1 : -1;
        const help = optionArgs.includes('--help') || optionArgs.includes('-h');
        let directory: ReturnType<typeof configDirectoryArgument>;
        try {
            directory = configDirectoryArgument(optionArgs, directoryIndex);
        } catch (error) {
            // Preserve the JSON interfaces for diagnosed inputs and saved tasks.
            if (error instanceof ArgumentError && !help && optionArgs.includes('--json')) {
                if (args[0] === 'migrate') {
                    const { migrationFailure } = await import('./migration/command.js');
                    return migrationFailure(error, language, stdout, stderr, true);
                }
                if (args[0] === 'task') return taskFailure(error);
            }
            if (diagnosticName === 'diagnose' && error instanceof ArgumentError && !help && machineDiagnostic)
                throw new ConfigError('diagnose.error.argument', { value: optionArgs[directoryIndex] }, 'invalid_request');
            throw error;
        }
        const configOffset = 1 + (directory?.count ?? 0);
        if (!help && (args[0] === 'install' || args[0] === 'setup' || args[0] === 'doctor') && !Object.keys(environment).length) {
            const { parseAdministration } = await import('./integration/arguments.js');
            parseAdministration(args[0], args.slice(1));
            const { resolveConfigDirectory } = await import('@fbincon/statusline-platform/commands');
            const { handoffPersistent } = await import('./management/first-entry.js');
            if (diagnosticName) diagnosticTarget = { kind: 'configuration', role: 'configuration-root', path: directory?.value };
            const root = resolveConfigDirectory(directory?.value, process.env.CLAUDE_CONFIG_DIR);
            if (diagnosticName) diagnosticTarget = { kind: 'installation', role: 'package', path: root };
            const code = await handoffPersistent(argv, root, args[0]);
            if (code !== null) return code;
        }
        // Inspect the command before touching TTY streams. The independent editor
        // must start before native storage calls can pin the installed package.
        if (!help && (args[0] === 'configure' || args[0] === 'setup') && Object.keys(environment).length === 0 && process.stdin.isTTY && process.stdout.isTTY) {
            const { independentEditor } = await import('./integration/editor-bootstrap.js');
            const code = await independentEditor(argv);
            if (code !== null) return code;
        }
        const [{ resolveConfigDirectory, detectClaudeVersion }, { ConfigurationService }, { createStorage }, { readPreferences }] =
            await Promise.all([import('@fbincon/statusline-platform/commands'), import('./config/service.js'),
                import('./config/storage.js'), import('./config/preferences.js')]);
        if (diagnosticName) diagnosticTarget = { kind: 'configuration', role: 'configuration-root', path: directory?.value ?? environment.configDir };
        const configDir = resolveConfigDirectory(directory?.value ?? environment.configDir, process.env.CLAUDE_CONFIG_DIR);
        const preferences = readPreferences(configDir, createStorage(environment.now));
        language = (selectedLanguage ?? preferences.ui_language) as Language;
        if (help) {
            const command = args[0];
            if (command && !command.startsWith('-') && !['update', 'rollback', 'setup', 'install', 'uninstall', 'doctor', 'recover', 'migrate', 'storage', 'config', 'ui', 'runtime', 'configure', 'diagnose', 'task', 'source', 'hook', 'render', 'render-subagents', 'slash-hook'].includes(command)) throw new ArgumentError(`unknown command: ${command}`);
            if (command === 'config') {
                if (args[configOffset] === 'shortcuts') {
                    const [{ validateShortcutHelp }, { shortcutHelpText }] = await Promise.all([
                        import('./config/shortcut-command.js'), import('./help.js'),
                    ]);
                    validateShortcutHelp(args.slice(configOffset + 1));
                    stdout(shortcutHelpText(language));
                    return 0;
                }
                if (!['profile','project'].includes(args[configOffset] ?? '')) validateConfigHelp(args.slice(configOffset));
            }
            const { helpText } = await import('./help.js');
            stdout(helpText(args[0], language));
            return 0;
        }
        if(first){const {firstEntry}=await import('./management/first-entry.js');return firstEntry(args,{configDir,language,stdout,stderr});}
        if (args[0] === 'storage') {
            const { storageCommand } = await import('./recovery/storage-command.js');
            const launch = environment.launch ?? { executable: process.execPath, args: [fileURLToPath(new URL('./entry.js', import.meta.url))] };
            const service = new ConfigurationService({ configDir, launch, hostVersion: environment.hostVersion ?? detectClaudeVersion },
                createStorage(environment.now));
            stdout(storageCommand(service, args.slice(1), language) + '\n');
            return 0;
        }
        const command = args.shift();
        if (command === 'migrate') {
            // Even read-only Claude commands can create host state. The migration
            // preview works from the selected files and never launches the host.
            const { installContext } = await import('./integration/install.js');
            const { migrationCommand } = await import('./migration/command.js');
            const launch = environment.launch ?? { executable: process.execPath, args: [fileURLToPath(new URL('./entry.js', import.meta.url))] };
            const context = installContext(configDir, launch, null, environment.installation?.io, environment.installation?.host);
            return migrationCommand(context, args, language, stdout, stderr);
        }
        if (!['setup', 'install', 'uninstall', 'doctor', 'recover', 'config', 'ui', 'runtime', 'configure', 'diagnose', 'task', 'source', 'hook', 'render', 'render-subagents', 'slash-hook'].includes(command ?? ''))
            throw new ArgumentError(`unknown command: ${command ?? '(missing)'}`);
        if (administrative) {
            const { parseAdministration } = await import('./integration/arguments.js');
            const options = parseAdministration(command!, args);
            const { installContext, install, uninstall } = await import('./integration/install.js');
            const { renderMessage } = await import('@fbincon/statusline-core/i18n/messages');
            const launch = environment.launch ?? { executable: process.execPath, args: [fileURLToPath(new URL('./entry.js', import.meta.url))] };
            if (command === 'doctor') {
                const [{ doctorCommand }, { directInstallationReview }, { runDiagnosticProbe }] = await Promise.all([
                    import('./integration/doctor-command.js'), import('./management/direct-installation.js'), import('./diagnostics/report.js'),
                ]);
                diagnosticTarget = { kind: 'installation', role: 'claude-host' };
                const version = environment.hostVersion ? environment.hostVersion()
                    : runDiagnosticProbe(diagnosticProbes, 'local_process', diagnosticTarget, detectClaudeVersion);
                const context = installContext(configDir, launch, version, environment.installation?.io, environment.installation?.host);
                const entry = launch.args.length === 1 ? launch.args[0] : launch.executable;
                diagnosticTarget = { kind: 'installation', role: 'package', path: entry };
                const identity = environment.installation ? null : runDiagnosticProbe(diagnosticProbes, 'local_process', diagnosticTarget,
                    () => directInstallationReview(configDir, launch)?.() ?? null);
                return doctorCommand(context, identity, language, stdout, options, diagnosticProbes);
            }
            // Restoring a takeover reviews files. Official plugin removal
            // will inspect its host on apply, independent of version detection.
            const version = options.repair || options.restoreStatusLine ? null : (environment.hostVersion ?? detectClaudeVersion)();
            const context = installContext(configDir, launch, version, environment.installation?.io, environment.installation?.host);
            // A package replacement has a separate, pre-verified runner. The
            // ordinary user-facing commands must inspect their own entry.
            if (!environment.installation && (command === 'install' || command === 'setup')) {
                const { directInstallationReview, describeDirectInstallation } = await import('./management/direct-installation.js');
                const readIdentity = directInstallationReview(configDir, launch);
                if (readIdentity) {
                    context.installationIdentity = readIdentity;
                    const identity = readIdentity();
                    const identityConflict = identity.requiresReview || identity.evidence.state === 'conflict';
                    if (options.dryRun || identityConflict) {
                        for (const line of describeDirectInstallation(identity, language))
                            stdout(line + '\n');
                    }
                }
            }
            if (options.repair) {
                const { repairPreference } = await import('./integration/preference-repair.js');
                for (const message of repairPreference(context, options.repair)) stdout(renderMessage(message, language) + '\n');
                return 0;
            }
            if (command === 'setup') {
                const { setup } = await import('./integration/setup.js');
                return setup(context, options.dryRun ?? false, language, stdout, stderr);
            }
            if (command === 'recover') {
                const { recover } = await import('./recovery/service.js');
                const { cliCommandHint } = await import('./integration/command-hint.js');
                const { migrationPending } = await import('./config/layout.js');
                if (migrationPending(configDir)) {
                    const { loadMigration } = await import('./migration/journal.js');
                    const { cursor } = loadMigration(configDir);
                    const action = ['undo-plugins', 'restoring'].includes(cursor.phase) ? '--rollback' : '--resume';
                    stdout(t('migration.pending', language, {
                        command: cliCommandHint(context.launch, 'migrate', '--config-dir', configDir, action, '--dry-run'),
                    }) + '\n');
                    return options.dryRun ? 0 : 2;
                }
                const result = recover(context, options.dryRun);
                if (!result.transactions.length) stdout(t('recovery.none', language) + '\n');
                for (const transaction of result.transactions) {
                    const message = transaction.packagePrefix
                        ? t('recovery.package_pending', language, {
                            id: transaction.id,
                            command: cliCommandHint(context.launch, 'recover', '--package', '--prefix', transaction.packagePrefix, '--config-dir', configDir),
                        })
                        : t(options.dryRun ? 'recovery.preview' : 'recovery.result', language, transaction);
                    stdout(message + '\n');
                }
                return 0;
            }
            const result = command === 'install' ? install(context, options) : uninstall(context, options);
            const path = result.changedPaths.length === 1 ? result.changedPaths[0] : result.review.configDir;
            stdout(t('cli.change', language, { action: command, state: result.changed ? options.dryRun ? t('state.would_change', language) : t('state.updated', language) : t('state.correct', language), path }) + '\n');
            if (result.backupDir) stdout(t('cli.backup', language, { path: result.backupDir }) + '\n');
            for (const message of result.messages) stdout(renderMessage(message, language) + '\n');
            const { installationReviewMessages } = await import('./integration/install-review.js');
            for (const message of installationReviewMessages(result, context.launch, options.dryRun ?? false))
                stdout(renderMessage(message, language) + '\n');
            return result.failed ? 2 : 0;
        }
        if (['render', 'render-subagents', 'slash-hook'].includes(command!)) {
            if (args.length)
                throw new ArgumentError(`${command} takes no arguments`);
            return renderer(command!);
        }
        if (command === 'task') {
            const { taskCommand } = await import('./tasks/command.js');
            const { runtimeContext } = await import('./runtime/context.js');
            try {
                if(args[0]==='view'){const {taskViewCommand}=await import('./tasks/view.js');return await taskViewCommand(args,environment.runtime??configDir,language,selectedLanguage as Language|undefined);}
                stdout(taskCommand(args, environment.runtime ?? runtimeContext(configDir), language) + '\n');
                return 0;
            } catch (error) {
                if (!args.includes('--json')) throw error;
                return taskFailure(error);
            }
        }
        if (command === 'diagnose') {
            const launch = environment.launch ?? { executable: process.execPath, args: [fileURLToPath(new URL('./entry.js', import.meta.url))] };
            const service = new ConfigurationService({ configDir, launch, hostVersion: () => null }, createStorage(environment.now));
            const { diagnosticCommand } = await import('./diagnostics/command.js');
            return diagnosticCommand(args, service, language, stdout, stderr, { stdin: environment.stdin, runtime: environment.runtime, now: environment.now ? () => environment.now!().getTime() : undefined });
        }
        if (directory)
            args.splice(0, directory.count);
        if (command === 'runtime' || command === 'hook') {
            if (command === 'hook' && directory)
                throw new ArgumentError('hook does not accept --config-dir');
            if (args.length)
                throw new ArgumentError(`${command} takes no positional arguments`);
            const { runtimeContext } = await import('./runtime/context.js');
            const context = environment.runtime ?? runtimeContext(configDir);
            if (command === 'hook') {
                const { hook } = await import('./runtime/hook.js');
                await hook(environment.stdin ?? (() => readFileSync(0)), context);
                return 0;
            }
            const { serveRuntime } = await import('./runtime/command.js');
            return await serveRuntime(context, environment.stdin, stdout);
        }
        if (command === 'config' && args[0] === 'shortcuts') {
            const { shortcutCommand } = await import('./config/shortcut-command.js');
            const result = shortcutCommand(args.slice(1), configDir, createStorage(environment.now), language);
            stdout(result.stdout);
            return result.status;
        }
        const launch = environment.launch ?? { executable: process.execPath, args: [fileURLToPath(new URL('./entry.js', import.meta.url))] };
        const service = new ConfigurationService({ configDir, launch, hostVersion: environment.hostVersion ?? detectClaudeVersion }, createStorage(environment.now));
        if (command === 'source') {
            const { sourceCommand } = await import('./sources/command.js');
            try { const result = await sourceCommand(args, service, language); if (result) stdout(result + '\n');
                const job = ['refresh','status','cancel'].includes(args[0] ?? '') && result ? JSON.parse(result) : null;
                return job && ['failed','cancelled'].includes(job.state) ? 2 : 0; }
            catch(error) {
                if (redactedSource || !args.includes('--json')) throw error;
                stdout(JSON.stringify({error:{code:error instanceof ConfigError ? error.code : 'io_error',message:error instanceof ConfigError ? t(error.key,language,error.params) : 'Source operation failed'}})+'\n');return 2;
            }
        }
        if (command === 'configure') {
            const { configure } = await import('./integration/configure.js');
            const { ProfileService } = await import('./config/profiles.js');
            const { editorTarget } = await import('./config/profile-command.js');
            return configure(service, language, stdout, stderr, process.env, editorTarget(args, new ProfileService(service), process.cwd()), selectedLanguage as Language|undefined);
        }
        if (command === 'ui') {
            const { PROTOCOL_VERSION } = await import('@fbincon/statusline-core/contracts/ui');
            if (args.length)
                throw new ArgumentError('ui takes no positional arguments');
            const { ConfigurationProtocol } = await import('./ui/protocol.js');
            const { pythonJson } = await import('@fbincon/statusline-core/json-text');
            const { previewAdapter } = await import('./rendering/preview.js');
            const { diagnosisAdapter } = await import('./diagnostics/service.js');
            const protocol = new ConfigurationProtocol(service, await previewAdapter(), environment.nextId, await diagnosisAdapter(service, { runtime: environment.runtime, now: environment.now ? () => environment.now!().getTime() : undefined }));
            let raw: string;
            try {
                raw = stdin();
            }
            catch (error) {
                stdout(pythonJson({ protocol_version: PROTOCOL_VERSION, error: { code: 'invalid_request', message: error instanceof Error ? error.message : String(error), localization: null } }, { ensureAscii: false }) + '\n');
                return 2;
            }
            const { response, status } = protocol.handle(raw, error => stderr(String(error) + '\n'));
            stdout(pythonJson(response, { ensureAscii: false }) + '\n');
            return status;
        }
        if (command === 'config' && ['profile', 'project'].includes(args[0] ?? '')) {
            const { profileCommand } = await import('./config/profile-command.js');
            stdout(await profileCommand(args, service, language) + '\n');
            return 0;
        }
        const parsed = parseConfig(args);
        if (preferences.warning)
            stderr(t('cli.warning', language, { detail: preferences.warning }) + '\n');
        try {
            const { executeConfig } = await import('./config/commands.js');
            stdout(executeConfig(parsed, service, language, environment.nextId) + '\n');
            return 0;
        }
        catch (error) {
            const detail = error instanceof ConfigError ? localizedError(error) : errorDescription(error);
            stderr(t('cli.error', language, { detail }) + '\n');
            return 2;
        }
    }
    catch (error) {
        if (redactedSource) {
            const { redactedSourceFailure } = await import('./sources/diagnostic-report.js');
            stdout(JSON.stringify(redactedSourceFailure(error, language)) + '\n');
            return 2;
        }
        if (diagnosticName && machineDiagnostic && !reportOptions.some(flag => flag === '--help' || flag === '-h')) {
            const { reportDiagnosticFailure } = await import('./diagnostics/report.js');
            return reportDiagnosticFailure(error, language, stdout, stderr, true,
                { command: diagnosticName, redacted: redactDiagnostic, target: diagnosticTarget, probes: diagnosticProbes });
        }
        if (storageJson) {
            const { storageFailure } = await import('./recovery/storage-command.js');
            stdout(storageFailure(error, language) + '\n');
            return 2;
        }
        if (error instanceof ArgumentError) {
            stderr(t('cli.parser_error', language, { prog: 'claude-statusline', detail: language === 'en' ? error.message : t(error.key, language, error.params) }));
            return 2;
        }
        stderr(t('cli.error', language, { detail: error instanceof ConfigError ? localizedError(error) : String(error) }) + '\n');
        return 2;
    }
}
