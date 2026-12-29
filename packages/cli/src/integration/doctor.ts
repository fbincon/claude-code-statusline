import { automaticRequested } from '../sources/automatic-state.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { inspectOwnedFile, probeDirectory } from '@fbincon/statusline-platform/file-access';
import { inspectStorageDirectory, storageDirectories } from '@fbincon/statusline-platform/file-locations';
import { which, ownedCommand, resolvedPath, sameLaunchEntry } from '@fbincon/statusline-platform/commands';
import { HOOK_TIMEOUT_SECONDS } from '@fbincon/statusline-platform/terminal/bridge';
import { chooseLauncher } from '@fbincon/statusline-platform/terminal/launchers';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { safeInteger } from '@fbincon/statusline-core/json';
import { supportedNode, NODE_RUNTIME_RANGE } from '@fbincon/statusline-core/node-runtime';
import { readJson } from '@fbincon/statusline-core/json-read';
import { storageDisplay } from '@fbincon/statusline-core/config/display';
import { enabledByDefault } from '@fbincon/statusline-core/config/backend-preferences';
import { FILE_RULES, PRIVATE_DIRECTORY_MODE, PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { atLeast } from '../config/service.js';
import { hostFromSettings } from '../config/host.js';
import { storageRoots } from '../config/file-locations.js';
import { readDisplay, readSettings, decodeUtf8 } from '../config/storage.js';
import { readPreferences } from '../config/preferences.js';
import { layoutPath } from '../config/layout.js';
import { installablePreference } from './install-preferences.js';
import { readEditorShortcuts } from '../config/editor-shortcuts.js';
import { localizedError } from '../errors.js';
import { SKILL, EXTERNAL, OWNER_FILE, HOOKS, SUBAGENT_HOOKS, NATIVE, RUNTIME, VERSION, type InstallContext, type Diagnostic, type ModSpec } from './model.js';
import { skillOwned } from './ownership.js';
import { owner, registered, cacheOwned } from './mod-ownership.js';
import { bundledFiles, digest, skillMenuStatus } from './resources.js';
import { bindingValues, bindingMatches, commandPreflight } from './mods.js';
import { pending, readJournal, refreshIntents } from '../recovery/journal.js';
import { GitInvocation, GitPolicyError } from '@fbincon/statusline-platform/git';
import { colorCapability } from '@fbincon/statusline-platform/terminal/capabilities';
import { captureWindowsModes } from '@fbincon/statusline-platform/terminal/windows-modes';
import { agentRowDiagnostics } from './agent-row-diagnostics.js';
import { cliCommandHint } from './command-hint.js';
import { inspectPluginReviews } from './plugin-review.js';
import { pluginReviewMessage } from './install-review.js';

/** Neither setup inspection nor a repair preview needs a trial write,
 * a directory creation or a chmod. */
function storageDiagnostics(configDir: string, rows: Diagnostic[]): void {
    for (const [path, { root, probe }] of storageDirectories(storageRoots(configDir))) {
        try {
            const entry = inspectStorageDirectory(root, path);
            if (!entry) {
                if (probe) rows.push({ level: 'OK', message: text('doctor.directory_missing', { path }) });
                continue;
            }
            // An explicit root may be shared with other user files.
            if (path !== root && entry.mode !== null && entry.mode !== PRIVATE_DIRECTORY_MODE)
                rows.push({ level: 'WARN', message: text('doctor.private_directory_mode', {
                    path, mode: entry.mode.toString(8).padStart(4, '0'),
                }) });
            if (!probe) continue;
        } catch {
            rows.push({ level: 'ERROR', message: text('doctor.directory_failed', { path }) });
            continue;
        }
        try {
            probeDirectory(path);
            rows.push({ level: 'OK', message: text('doctor.directory_probe', { path }) });
        } catch {
            rows.push({ level: 'ERROR', message: text('doctor.doctor.runtime_directory_is_not_writable', { runtime_dir: path }) });
        }
    }
}
export function pathCollisions(context: InstallContext, environment: NodeJS.ProcessEnv = process.env): Diagnostic[] {
    const path = which('claude-statusline', environment);
    if (!path || sameLaunchEntry(path, context.launch))
        return [];
    let python = false;
    try {
        const fd = fs.openSync(path, 'r'), bytes = Buffer.alloc(1024);
        try {
            const size = fs.readSync(fd, bytes, 0, bytes.length, 0);
            python = /(?:python|pipx)/iu.test(bytes.subarray(0, size).toString('utf8')) || /pipx/iu.test(resolvedPath(path));
        }
        finally {
            fs.closeSync(fd);
        }
    }
    catch { /* The path is still a collision even if unreadable. */ }
    return [{ level: 'WARN', message: `PATH selects another ${python ? 'Python/pipx ' : ''}entry: ${path}. Integration uses the explicit Node/JS binding. Keep the Python environment available for rollback.` }];
}
export function schemaDiagnostic(source: number, storedVersion: number): Diagnostic {
    const needsMigration = source < storedVersion;
    return {
        level: needsMigration ? 'WARN' : 'OK',
        message: text(needsMigration ? 'doctor.doctor.display_config_schema_v_is_valid_and' : 'doctor.doctor.display_config_schema_v', {
            display_source_schema: source, SCHEMA_VERSION: needsMigration ? storedVersion : source,
        }),
    };
}
export function doctor(context: InstallContext, findLauncher = chooseLauncher): Diagnostic[] {
    const { configDir, launch, version, io } = context, rows: Diagnostic[] = [];
    const add = (level: Diagnostic['level'], key: string, params: Record<string, unknown> = {}) => rows.push({ level, message: text(key, params) });
    const capture = (action: () => void) => { try {
        action();
    }
    catch (error) {
        rows.push({ level: 'ERROR', message: error instanceof ConfigError ? localizedError(error) : String(error) });
    } };
    capture(() => {
        const addPending = (id: string, phase: string) => add('ERROR', 'recovery.pending', {
            id, phase, command: cliCommandHint(launch, 'recover', '--config-dir', configDir, '--dry-run'),
        });
        for (const id of refreshIntents(configDir)) addPending(id, 'restore-disabled');
        for (const path of pending(configDir)) {
            const journal = readJournal(configDir, path);
            addPending(journal.id, journal.phase);
        }
    });
    rows.push({ level: supportedNode(process.versions.node) ? 'OK' : 'ERROR', message: `Node runtime: ${process.versions.node}; supported ${NODE_RUNTIME_RANGE}; ${process.platform}/${process.arch}` }, ...pathCollisions(context));
    capture(() => {
        const restore = captureWindowsModes(!!process.stdin.isTTY, !!process.stdout.isTTY, true);
        try {
            const capability = colorCapability({environment:process.env,platform:process.platform,tty:!!process.stdout.isTTY,windowsVT:restore.vt});
            add('OK', 'doctor.terminal_colors', {colors:capability.colors,reason:capability.reason});
        } finally { restore(); }
    });
    try { new GitInvocation(process.cwd(), 2000).worktreePolicy(); }
    catch (error) { if (error instanceof GitPolicyError && error.reason !== 'not_repo') add('WARN', 'doctor.git_policy', { reason: error.reason }); }
    capture(() => { fs.accessSync(launch.executable, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK); add('OK', 'doctor.doctor.executable', { executable: launch.executable }); });
    let settings: Record<string, unknown> = {};
    capture(() => { [settings] = readSettings(configDir, io); });
    capture(() => {
        const { installed } = hostFromSettings(settings, launch);
        add(installed ? 'OK' : 'ERROR', installed ? 'doctor.doctor.statusline_command_and_host_options' : 'doctor.doctor.statusline_is_not_configured_for_this_executable');
    });
    capture(() => storageDiagnostics(configDir, rows));
    function actions(event: string): Record<string, unknown>[] {
        const groups = object(settings.hooks) ? settings.hooks[event] : [];
        return Array.isArray(groups) ? groups.flatMap(group => object(group) && Array.isArray(group.hooks) ? group.hooks.filter(object) : []) : [];
    }
    for (const event of [...HOOKS, ...SUBAGENT_HOOKS]) {
        const count = actions(event).filter(action => ownedCommand(action.command, 'hook', launch)).length, supported = (HOOKS as readonly string[]).includes(event) || atLeast(version, [2, 1, 205]);
        add(count === Number(supported) ? 'OK' : 'ERROR', supported ? count === 1 ? 'doctor.doctor.hook_exactly_one' : 'doctor.doctor.hook_expected_one_found' : count ? 'doctor.doctor.hook_is_unsupported_but_owned_hook_s' : 'doctor.doctor.hook_suspended', { event, count });
    }
    capture(() => {
        const [display, raw] = readDisplay(configDir, io);
        if (raw === null)
            add('OK', 'doctor.doctor.display_config_built_in_defaults');
        else {
            const schema = safeInteger((readJson(decodeUtf8(raw)) as Record<string, unknown>).schema_version);
            rows.push(schemaDiagnostic(schema, storageDisplay(display).schema_version));
        }
        agentRowDiagnostics(context, settings, display, rows);
    });
    const shortcuts = readEditorShortcuts(configDir, io);
    if (shortcuts.warning) rows.push({ level: 'WARN', message: shortcuts.warning });
    const preferences = readPreferences(configDir, io);
    if (preferences.warning) rows.push({ level: 'WARN', message: preferences.warning });
    for (const [kind, warning] of [['ui-language', preferences.warning], ['shortcuts', shortcuts.warning]] as const) {
        if (warning) continue;
        capture(() => {
            const rule = FILE_RULES[kind], path = layoutPath(configDir, rule.path);
            const mode = inspectOwnedFile(path, rule.maxBytes)?.mode;
            if (mode != null && mode !== PRIVATE_FILE_MODE)
                // These two preferences have their own writers. A mode warning
                // must not turn a successful plugin or package refresh into a failure.
                add('WARN', 'install.preferences.permissions', { path, mode: mode.toString(8).padStart(4, '0'),
                    command: cliCommandHint(launch, 'recover', '--repair-preference', kind, '--config-dir', configDir, '--dry-run') });
        });
    }
    function checkSkillMenu(name: typeof SKILL | typeof EXTERNAL, root: string, owned: boolean): void {
        const external = name === EXTERNAL;
        const status = owned ? skillMenuStatus(launch, external, preferences.ui_language, io.read(join(root, 'SKILL.md'))) : 'mismatch';
        if (status === 'refresh') {
            add('WARN', 'doctor.doctor.skill_menu_refresh', {
                name, command: cliCommandHint(launch, 'install', '--config-dir', configDir),
            });
            return;
        }
        const valid = status === 'current';
        if (external)
            add(valid ? 'OK' : 'ERROR', valid ? 'doctor.doctor.skill_and_owner_marker' : 'doctor.doctor.skill_is_missing_or_not_owned_2', { EXPERIMENTAL_SLASH_COMMAND_NAME: name });
        else
            add(valid ? 'OK' : 'ERROR', valid ? 'doctor.doctor.skill' : 'doctor.doctor.skill_is_missing_or_not_owned', { SLASH_COMMAND_NAME: name });
    }
    const primary = join(configDir, 'skills', SKILL);
    capture(() => checkSkillMenu(SKILL, primary, skillOwned(io.read(join(primary, OWNER_FILE)))));
    capture(() => {
        const entry = installablePreference(context, 'external-editor'), supported = atLeast(version, [2, 1, 258]);
        const enabled = entry.state === 'missing' ? enabledByDefault(VERSION) : entry.value;
        const root = join(configDir, 'skills', EXTERNAL), owned = skillOwned(io.read(join(root, OWNER_FILE)));
        const groups = object(settings.hooks) && Array.isArray(settings.hooks.UserPromptExpansion) ? settings.hooks.UserPromptExpansion.filter(object) : [];
        const hooks = groups.filter(group => group.matcher === EXTERNAL)
            .flatMap(group => Array.isArray(group.hooks) ? group.hooks.filter(object) : []);
        const ownedHooks = hooks.filter(action => ownedCommand(action.command, 'slash-hook', launch));
        const hasArtifacts = owned || ownedHooks.length > 0;
        if (!enabled || !supported)
            add(hasArtifacts ? 'ERROR' : enabled ? 'WARN' : 'OK', hasArtifacts ? enabled ? 'doctor.doctor.is_suspended_but_owned_artifacts_remain_rerun' : 'doctor.doctor.is_disabled_but_owned_artifacts_remain_rerun' : enabled ? 'doctor.doctor.suspended_on_claude_code_requires_2_1' : 'doctor.doctor.disabled', { EXPERIMENTAL_SLASH_COMMAND_NAME: EXTERNAL, version_text: version?.join('.') ?? 'unknown' });
        else {
            checkSkillMenu(EXTERNAL, root, owned);
            let validHook = false;
            try { validHook = ownedHooks.length === 1 && safeInteger(ownedHooks[0]!.timeout) === HOOK_TIMEOUT_SECONDS; }
            catch { /* Report a malformed timeout as an invalid hook. */ }
            add(validHook ? 'OK' : 'ERROR', validHook ? 'doctor.doctor.hook_exactly_one_600s' : 'doctor.doctor.hook_expected_one_600s_hook_in_exactly', { EXPERIMENTAL_SLASH_COMMAND_NAME: EXTERNAL, timeout_seconds: HOOK_TIMEOUT_SECONDS });
            if (!findLauncher(process.env))
                add('WARN', 'doctor.doctor.no_supported_interactive_launcher_is_installed_install', {
                    command: cliCommandHint(launch, 'configure', '--config-dir', configDir),
                });
        }
    });
    capture(() => {
        const entry = installablePreference(context, 'native-editor');
        modDiagnostics(context, NATIVE, entry.state === 'missing' ? enabledByDefault(VERSION) : entry.value, rows);
    });
    capture(() => {
        const entry = installablePreference(context, 'collection');
        const requested = entry.state !== 'missing' && (entry.value.native_timing || entry.value.live_metrics);
        modDiagnostics(context, RUNTIME, requested || automaticRequested(configDir), rows);
    });
    capture(() => {
        for (const review of inspectPluginReviews(context))
            rows.push({
                level: review.registration === 'unverified' || review.source === 'unverified' || review.cache === 'different' ? 'WARN' : 'OK',
                message: pluginReviewMessage(review),
            });
    });
    return rows;
}
function modDiagnostics(context: InstallContext, spec: ModSpec, requested: boolean, rows: Diagnostic[]): void {
    const { configDir, version, io } = context, prefix = spec === RUNTIME ? 'runtime.' : '';
    const add = (level: Diagnostic['level'], key: string, params: Record<string, unknown> = {}) => rows.push({ level, message: text(prefix + 'doctor.native.' + key, params) });
    add('OK', 'native_editor_preference', { value0: requested ? 'enabled' : 'disabled' });
    const marker = owner(configDir, spec, io), compatible = atLeast(version, spec.minimum);
    if (!compatible && requested)
        add('WARN', 'native_editor_suspended_preference_retained_rerun_install');
    if (!marker) {
        add(requested && compatible ? 'WARN' : 'OK', 'native_plugin_on_disk_absent', { value0: '' });
        return;
    }
    const [settings] = readSettings(configDir, io);
    if (!compatible) {
        if (object(settings.enabledPlugins) && settings.enabledPlugins[spec.plugin] === true)
            add('ERROR', 'native_plugin_is_still_enabled_on_an');
        return;
    }
    const bundle = bundledFiles(spec), manifest = bundle.inventory;
    if (marker.backend_version !== manifest.backend_version || marker.mod_version !== manifest.mod_version || marker.protocol_version !== manifest.protocol_version)
        add('ERROR', 'native_mod_backend_version_or_protocol_differs');
    else {
        const prefix = 'plugins/' + spec.name + '/';
        if (Object.keys(marker.files).length !== bundle.files.size + 1 ||
            [...bundle.files].some(([name, raw]) => marker.files[prefix + name] !== digest(raw)))
            rows.push({ level: 'ERROR', message: text('install.review.bundle_differs', { plugin: spec.plugin }) });
    }
    const host = context.host(spec), [markets, plugins] = host.listing(), [registration, row] = registered(configDir, spec, markets, plugins, marker);
    add(registration ? 'OK' : 'ERROR', 'native_marketplace_on_disk', { value0: registration ? 'registered' : 'missing' });
    if (row) {
        cacheOwned(configDir, spec, row, marker, io, true);
        add(row.enabled ? 'OK' : 'WARN', 'native_plugin_on_disk_installed_enabled_tool', { value0: row.enabled, value1: marker.suspended });
        const matches = bindingMatches(host.run(['configure', spec.plugin, '--json'], undefined, true), bindingValues(context, spec));
        add(matches ? 'OK' : 'ERROR', 'native_backend_binding', { value0: matches ? 'matches' : 'differs; rerun install' });
    }
    else
        add('ERROR', 'native_plugin_on_disk_missing_rerun_install');
    commandPreflight(configDir, spec);
    if (settings.disableAllHooks === true)
        add('WARN', 'native_loading_restricted_by_disableallhooks_rerun_install');
    add('WARN', 'native_session_loading_unverified_restart_in_a', spec === RUNTIME ? { plugin: spec.name } : {});
}
