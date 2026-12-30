import { automaticRequested } from '../sources/automatic-state.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { inspectOwnedFile, OwnedFileError, probeDirectory, UnsafeArtifactPath } from '@fbincon/statusline-platform/file-access';
import { inspectStorageDirectory, storageDirectories, storageLocations } from '@fbincon/statusline-platform/file-locations';
import type { DiagnosticAction, DiagnosticProbe, DiagnosticState, DiagnosticTarget } from '@fbincon/statusline-core/diagnostics/report';
import { which, ownedCommand, resolvedPath, sameLaunchEntry } from '@fbincon/statusline-platform/commands';
import { HOOK_TIMEOUT_SECONDS } from '@fbincon/statusline-platform/terminal/bridge';
import { chooseLauncher } from '@fbincon/statusline-platform/terminal/launchers';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { object } from '@fbincon/statusline-core/config/validation';
import { safeInteger } from '@fbincon/statusline-core/json';
import { supportedNode, NODE_RUNTIME_RANGE } from '@fbincon/statusline-core/node-runtime';
import { readJson } from '@fbincon/statusline-core/json-read';
import { storageDisplay } from '@fbincon/statusline-core/config/display';
import { enabledByDefault } from '@fbincon/statusline-core/config/backend-preferences';
import { FILE_RULES, PRIVATE_DIRECTORY_MODE, PRIVATE_FILE_MODE, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import { atLeast } from '../config/service.js';
import { hostFromSettings } from '../config/host.js';
import { storageRoots } from '../config/file-locations.js';
import { readDisplaySnapshot, readSettings, decodeUtf8 } from '../config/storage.js';
import { readPreferences } from '../config/preferences.js';
import { layoutPath, rolePath } from '../config/layout.js';
import { installablePreference } from './install-preferences.js';
import { readEditorShortcuts } from '../config/editor-shortcuts.js';
import { MANAGED_MODS, SKILL, EXTERNAL, OWNER_FILE, HOOKS, SUBAGENT_HOOKS, NATIVE, RUNTIME, VERSION, type InstallContext, type Diagnostic, type ModSpec } from './model.js';
import { skillOwned } from './ownership.js';
import { owner, registered, cacheOwned } from './mod-ownership.js';
import { bundledFiles, digest, skillMenuStatus } from './resources.js';
import { bindingValues, bindingMatches, commandPreflight } from './mods.js';
import { pending, readJournal, refreshIntents } from '../recovery/journal.js';
import { GitInvocation, GitPolicyError } from '@fbincon/statusline-platform/git';
import { colorCapability } from '@fbincon/statusline-platform/terminal/capabilities';
import { captureWindowsModes } from '@fbincon/statusline-platform/terminal/windows-modes';
import { inspectAgentRowDiagnostics } from './agent-row-diagnostics.js';
import { cliCommandHint } from './command-hint.js';
import { inspectPluginReviews } from './plugin-review.js';
import { pluginReviewMessage } from './install-review.js';
import { doctorFailure, doctorRow, doctorTarget, onTarget, pluginRole, type DoctorDiagnostic } from './doctor-findings.js';
import { readProfiles } from '../rendering/configuration.js';
import { runDiagnosticProbe } from '../diagnostics/report.js';

function storageFailure(error: unknown, path: string): [string, DiagnosticState] {
    if (error instanceof UnsafeArtifactPath) return ['storage_unsafe_target', 'unsafe_target'];
    if (error instanceof OwnedFileError) {
        if (error.reason === 'target') {
            // Identify a regular-file override without following the failed target.
            try {
                if (fs.lstatSync(path, { throwIfNoEntry: false })?.isFile()) return ['storage_not_directory', 'invalid'];
            } catch { /* The target may have changed during the check. */ }
            return ['storage_unsafe_target', 'unsafe_target'];
        }
        if (error.reason === 'owner') return ['storage_ownership', 'denied'];
    }
    return ['storage_unavailable', 'unreadable'];
}

/** Probe only existing, inspected directories. Neither inspection nor the
 * writability test creates a missing directory or updates its permissions. */
function storageDiagnostics(configDir: string, rows: DoctorDiagnostic[], probes: DiagnosticProbe[]): void {
    const roots = storageRoots(configDir);
    const roles = new Map(storageLocations(roots).map(({ path, role }) => [path, role]));
    const targets = [
        { role: 'configuration-root', key: 'doctor.storage_config', path: roots.config },
        { role: 'runtime-root', key: 'doctor.storage_runtime', path: roots.runtime },
        { role: 'cache-root', key: 'doctor.storage_cache', path: roots.cache },
    ] as const;
    for (const { role, key, path } of targets)
        onTarget(rows, doctorTarget('storage', role, path))('OK', 'storage_root_selected', 'selected', key, { path });
    for (const [path, { root, probe }] of storageDirectories(roots)) {
        const role = targets.find(item => item.path === path)?.role ?? roles.get(path) ?? 'product-storage';
        const target = doctorTarget('storage', role, path), add = onTarget(rows, target);
        const skipProbe = () => { if (probe) probes.push({ effect: 'temporary_file', target, outcome: 'skipped' }); };
        try {
            const entry = inspectStorageDirectory(root, path);
            if (!entry) {
                if (probe) add('OK', 'storage_directory_absent', 'absent', 'doctor.directory_missing', { path });
                skipProbe();
                continue;
            }
            // An explicit root may be shared with other user files.
            if (path !== root && entry.mode !== null && entry.mode !== PRIVATE_DIRECTORY_MODE)
                add('WARN', 'storage_directory_mode', 'denied', 'doctor.private_directory_mode', {
                    path, mode: entry.mode.toString(8).padStart(4, '0'),
                }, 'check_storage', { mode: entry.mode });
            if (!probe) continue;
        } catch (error) {
            const [code, state] = storageFailure(error, path);
            add('ERROR', code, state, 'doctor.directory_failed', { path }, 'check_storage');
            skipProbe();
            continue;
        }
        try {
            runDiagnosticProbe(probes, 'temporary_file', target, () => probeDirectory(path));
            add('OK', 'storage_directory_writable', 'verified', 'doctor.directory_probe', { path });
        } catch {
            add('ERROR', 'storage_directory_unwritable', 'unwritable', 'doctor.doctor.runtime_directory_is_not_writable',
                { runtime_dir: path }, 'check_storage');
        }
    }
}
export function pathCollisions(context: InstallContext, environment: NodeJS.ProcessEnv = process.env): DoctorDiagnostic[] {
    const path = which('claude-statusline', environment);
    if (!path || sameLaunchEntry(path, context.launch))
        return [];
    let python = false;
    try {
        const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK), bytes = Buffer.alloc(1024);
        try {
            const size = fs.fstatSync(fd).isFile() ? fs.readSync(fd, bytes, 0, bytes.length, 0) : 0;
            python = /(?:python|pipx)/iu.test(bytes.subarray(0, size).toString('utf8')) || /pipx/iu.test(resolvedPath(path));
        }
        finally {
            fs.closeSync(fd);
        }
    }
    catch { /* The path is still a collision even if unreadable. */ }
    return [doctorRow('WARN', 'launcher_path_collision', doctorTarget('installation', 'launcher', path), 'different',
        `PATH selects another ${python ? 'Python/pipx ' : ''}entry: ${path}. Integration uses the explicit Node/JS binding. Keep the Python environment available for rollback.`,
        'review_installation', { python })];
}
export function schemaDiagnostic(source: number, storedVersion: number, path?: string): DoctorDiagnostic {
    const needsMigration = source < storedVersion;
    return doctorRow(needsMigration ? 'WARN' : 'OK', needsMigration ? 'display_schema_legacy' : 'display_schema_valid',
        doctorTarget('configuration', 'display', path), 'valid',
        text(needsMigration ? 'doctor.doctor.display_config_schema_v_is_valid_and' : 'doctor.doctor.display_config_schema_v', {
            display_source_schema: source, SCHEMA_VERSION: needsMigration ? storedVersion : source,
        }), null, { schema: source, write_schema: storedVersion });
}
export function doctor(context: InstallContext, findLauncher = chooseLauncher): Diagnostic[] {
    return inspectDoctor(context, findLauncher).rows.map(({ level, message }) => ({ level, message }));
}

export function inspectDoctor(context: InstallContext, findLauncher = chooseLauncher, inspectTerminal = true) {
    const { configDir, launch, version, io } = context;
    const rows: DoctorDiagnostic[] = [], probes: DiagnosticProbe[] = [];
    const configuration = doctorTarget('configuration', 'configuration-root', configDir);
    const file = (role: FileRole, kind: DiagnosticTarget['kind'] = 'configuration') => {
        let path: string | undefined;
        try { path = rolePath(configDir, role); }
        catch { /* The check itself will report an unavailable layout. */ }
        return doctorTarget(kind, role, path);
    };
    const capture = <T>(target: DiagnosticTarget, code: string, next: DiagnosticAction, action: () => T): T | undefined => {
        try { return action(); }
        catch (error) { rows.push(doctorFailure(target, code, next, error)); return undefined; }
    };
    // Observe calls to the official host without changing the existing probes.
    const observedContext: InstallContext = { ...context, host(spec) {
        const host = context.host(spec), target = file(pluginRole(spec), 'installation');
        return {
            run: (args, values, json) => runDiagnosticProbe(probes, 'local_process', target, () => host.run(args, values, json)),
            listing: () => runDiagnosticProbe(probes, 'local_process', target, () => host.listing()),
        };
    } };
    const recoveryTarget = file('transactions');
    capture(recoveryTarget, 'recovery_unreadable', 'review_recovery', () => {
        const add = onTarget(rows, recoveryTarget);
        const addPending = (id: string, phase: string) => add('ERROR', 'recovery_pending', 'pending', 'recovery.pending', {
            id, phase, command: cliCommandHint(launch, 'recover', '--config-dir', configDir, '--dry-run'),
        }, 'review_recovery', { id, phase });
        for (const id of refreshIntents(configDir)) addPending(id, 'restore-disabled');
        for (const path of pending(configDir)) {
            const journal = readJournal(configDir, path);
            addPending(journal.id, journal.phase);
        }
    });
    const nodeSupported = supportedNode(process.versions.node);
    const executable = doctorTarget('installation', 'node', launch.executable);
    onTarget(rows, executable)(nodeSupported ? 'OK' : 'ERROR', nodeSupported ? 'node_supported' : 'node_unsupported',
        nodeSupported ? 'valid' : 'incompatible', 'doctor.node_runtime',
        { version: process.versions.node, range: NODE_RUNTIME_RANGE, platform: process.platform, architecture: process.arch },
        nodeSupported ? null : 'use_supported_version',
        { version: process.versions.node, range: NODE_RUNTIME_RANGE, platform: process.platform, architecture: process.arch });
    rows.push(...pathCollisions(context));
    const terminal = doctorTarget('terminal', 'terminal');
    if (inspectTerminal) capture(terminal, 'terminal_probe_failed', 'check_terminal', () => {
        const winTTY = process.platform === 'win32' && !!process.stdin.isTTY && !!process.stdout.isTTY;
        const capability = runDiagnosticProbe(probes, winTTY ? 'temporary_terminal_mode' : 'read_local', terminal, () => {
            const restore = captureWindowsModes(!!process.stdin.isTTY, !!process.stdout.isTTY, true);
            try {
                return colorCapability({ environment: process.env, platform: process.platform,
                    tty: !!process.stdout.isTTY, windowsVT: restore.vt });
            } finally { restore(); }
        });
        onTarget(rows, terminal)('OK', 'terminal_colors_detected', 'observed', 'doctor.terminal_colors',
            { colors: capability.colors, reason: capability.reason }, null,
            { colors: capability.colors, reason: capability.reason });
    });
    else probes.push({ effect: 'temporary_terminal_mode', target: terminal, outcome: 'skipped' });
    let worktree = doctorTarget('configuration', 'git-worktree');
    try {
        const cwd = process.cwd();
        worktree = doctorTarget('configuration', 'git-worktree', cwd);
        runDiagnosticProbe(probes, 'local_process', worktree, () => {
            try { new GitInvocation(cwd, 2000).worktreePolicy(); }
            catch (error) { if (!(error instanceof GitPolicyError && error.reason === 'not_repo')) throw error; }
        });
    } catch (error) {
        const reason = error instanceof GitPolicyError ? error.reason : 'policy_unavailable';
        onTarget(rows, worktree)('WARN', 'git_policy_' + reason, 'unverified', 'doctor.git_policy', { reason }, 'check_git_policy');
    }
    capture(executable, 'node_executable_unavailable', 'check_storage', () => {
        fs.accessSync(launch.executable, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
        onTarget(rows, executable)('OK', 'node_executable_accessible', 'verified', 'doctor.doctor.executable', { executable: launch.executable });
    });
    const settingsTarget = file('settings');
    const settings = capture(settingsTarget, 'settings_unavailable', 'check_configuration', () => readSettings(configDir, io)[0]);
    if (settings) capture(settingsTarget, 'statusline_binding_unavailable', 'review_installation', () => {
        const { installed } = hostFromSettings(settings, launch);
        onTarget(rows, settingsTarget)(installed ? 'OK' : 'ERROR', installed ? 'statusline_binding_owned' : 'statusline_binding_mismatch',
            installed ? 'matched' : 'different', installed ? 'doctor.doctor.statusline_command_and_host_options'
                : 'doctor.doctor.statusline_is_not_configured_for_this_executable', {}, installed ? null : 'review_installation');
    });
    capture(configuration, 'storage_layout_unavailable', 'check_storage', () => storageDiagnostics(configDir, rows, probes));
    if (settings) {
        const hooks = object(settings.hooks) ? settings.hooks : {};
        for (const event of [...HOOKS, ...SUBAGENT_HOOKS]) {
            const groups = hooks[event];
            const actions = Array.isArray(groups)
                ? groups.flatMap(group => object(group) && Array.isArray(group.hooks) ? group.hooks.filter(object) : []) : [];
            const count = actions.filter(action => ownedCommand(action.command, 'hook', launch)).length;
            const supported = (HOOKS as readonly string[]).includes(event) || atLeast(version, [2, 1, 205]), valid = count === Number(supported);
            const key = supported ? valid ? 'hook_exactly_one' : 'hook_expected_one_found'
                : count ? 'hook_is_unsupported_but_owned_hook_s' : 'hook_suspended';
            onTarget(rows, doctorTarget('installation', 'hook', settingsTarget.path))(
                valid ? 'OK' : 'ERROR', valid ? supported ? 'hook_owned' : 'hook_suspended' : 'hook_count_unexpected',
                valid ? supported ? 'verified' : 'suspended' : 'invalid', 'doctor.doctor.' + key, { event, count },
                valid ? null : 'review_installation', { event, count, expected: Number(supported) });
        }
    }
    const displayTarget = file('display');
    const display = capture(displayTarget, 'display_unavailable', 'check_configuration', () => {
        const [display, raw] = readDisplaySnapshot(configDir, io);
        if (raw === null)
            onTarget(rows, displayTarget)('OK', 'display_defaults', 'absent', 'doctor.doctor.display_config_built_in_defaults');
        else {
            const schema = safeInteger((readJson(decodeUtf8(raw)) as Record<string, unknown>).schema_version);
            rows.push(schemaDiagnostic(schema, storageDisplay(display).schema_version, displayTarget.path));
        }
        return display;
    });
    const profiles = display && capture(file('profiles'), 'profiles_unavailable', 'check_configuration', () => readProfiles(configDir, io)[0]);
    if (settings && display && profiles) capture(file('agent-rows-mod', 'installation'), 'agent_rows_unavailable', 'review_installation', () => {
        inspectAgentRowDiagnostics(observedContext, settings, display, profiles, rows);
    });
    const shortcuts = readEditorShortcuts(configDir, io);
    const preferences = readPreferences(configDir, io);
    for (const [kind, warning] of [['ui-language', preferences.warning], ['shortcuts', shortcuts.warning]] as const) {
        const target = file(kind);
        if (warning) {
            const future = ['preferences.future_schema', 'shortcuts.future'].includes(warning.key);
            const unreadable = ['preferences.read_failed', 'shortcuts.read-failed'].includes(warning.key);
            rows.push(doctorRow('WARN', future ? 'preference_schema_unsupported' : unreadable ? 'preference_unreadable' : 'preference_warning',
                target, future ? 'incompatible' : unreadable ? 'unreadable' : 'invalid', warning,
                unreadable && kind === 'shortcuts' ? 'review_recovery' : 'review_preference'));
            continue;
        }
        capture(target, 'preference_unreadable', 'review_preference', () => {
            const rule = FILE_RULES[kind], path = rolePath(configDir, kind);
            const mode = inspectOwnedFile(path, rule.maxBytes)?.mode;
            if (mode != null && mode !== PRIVATE_FILE_MODE)
                // These two preferences have their own writers. A mode warning
                // must not turn a successful plugin or package refresh into a failure.
                onTarget(rows, target)('WARN', 'preference_permissions', 'denied', 'install.preferences.permissions', {
                    path, mode: mode.toString(8).padStart(4, '0'),
                    command: cliCommandHint(launch, 'recover', '--repair-preference', kind, '--config-dir', configDir, '--dry-run'),
                }, 'review_preference', { mode });
        });
    }
    function checkSkillMenu(name: typeof SKILL | typeof EXTERNAL, root: string, owned: boolean): void {
        const external = name === EXTERNAL, add = onTarget(rows, doctorTarget('installation', external ? 'editor-skill' : 'config-skill', root));
        const status = owned ? skillMenuStatus(launch, external, preferences.ui_language, io.read(join(root, 'SKILL.md'))) : 'mismatch';
        if (status === 'refresh') {
            add('WARN', 'skill_menu_outdated', 'different', 'doctor.doctor.skill_menu_refresh', {
                name, command: cliCommandHint(launch, 'install', '--config-dir', configDir),
            }, 'review_installation');
            return;
        }
        const valid = status === 'current';
        const key = external ? valid ? 'skill_and_owner_marker' : 'skill_is_missing_or_not_owned_2'
            : valid ? 'skill' : 'skill_is_missing_or_not_owned';
        add(valid ? 'OK' : 'ERROR', valid ? 'skill_owned' : 'skill_unverified', valid ? 'verified' : 'unverified',
            'doctor.doctor.' + key, external ? { EXPERIMENTAL_SLASH_COMMAND_NAME: name } : { SLASH_COMMAND_NAME: name },
            valid ? null : 'review_installation', { owned });
    }
    const primary = join(configDir, 'skills', SKILL);
    capture(doctorTarget('installation', 'config-skill', primary), 'skill_unavailable', 'review_installation',
        () => checkSkillMenu(SKILL, primary, skillOwned(io.read(join(primary, OWNER_FILE)))));
    const externalPreference = capture(file('external-editor'), 'preference_unreadable', 'review_preference',
        () => installablePreference(context, 'external-editor'));
    const externalRoot = join(configDir, 'skills', EXTERNAL);
    const externalTarget = doctorTarget('installation', 'editor-skill', externalRoot);
    if (externalPreference) capture(externalTarget, 'skill_unavailable', 'review_installation', () => {
        const entry = externalPreference, supported = atLeast(version, [2, 1, 258]);
        const add = onTarget(rows, externalTarget);
        const enabled = entry.state === 'missing' ? enabledByDefault(VERSION) : entry.value;
        const owned = skillOwned(io.read(join(externalRoot, OWNER_FILE)));
        const settingsHooks = settings?.hooks;
        const expansion = object(settingsHooks) ? settingsHooks.UserPromptExpansion : undefined;
        const groups = Array.isArray(expansion) ? expansion.filter(object) : [];
        const hooks = groups.filter(group => group.matcher === EXTERNAL)
            .flatMap(group => Array.isArray(group.hooks) ? group.hooks.filter(object) : []);
        const ownedHooks = hooks.filter(action => ownedCommand(action.command, 'slash-hook', launch));
        const hasArtifacts = owned || ownedHooks.length > 0;
        if (!enabled || !supported) {
            if (!settings && !owned) return;
            const key = hasArtifacts ? enabled ? 'is_suspended_but_owned_artifacts_remain_rerun' : 'is_disabled_but_owned_artifacts_remain_rerun'
                : enabled ? 'suspended_on_claude_code_requires_2_1' : 'disabled';
            add(hasArtifacts ? 'ERROR' : enabled ? 'WARN' : 'OK',
                hasArtifacts ? 'editor_artifacts_retained' : enabled ? 'editor_suspended' : 'editor_disabled',
                enabled ? 'suspended' : 'disabled', 'doctor.doctor.' + key, {
                    EXPERIMENTAL_SLASH_COMMAND_NAME: EXTERNAL, version_text: version?.join('.') ?? 'unknown',
                }, hasArtifacts ? 'review_installation' : enabled ? 'use_supported_version' : null);
        }
        else {
            checkSkillMenu(EXTERNAL, externalRoot, owned);
            if (settings) {
                let validHook = false;
                try { validHook = ownedHooks.length === 1 && safeInteger(ownedHooks[0]!.timeout) === HOOK_TIMEOUT_SECONDS; }
                catch { /* Report a malformed timeout as an invalid hook. */ }
                add(validHook ? 'OK' : 'ERROR', validHook ? 'editor_hook_owned' : 'editor_hook_invalid', validHook ? 'verified' : 'invalid',
                    validHook ? 'doctor.doctor.hook_exactly_one_600s' : 'doctor.doctor.hook_expected_one_600s_hook_in_exactly',
                    { EXPERIMENTAL_SLASH_COMMAND_NAME: EXTERNAL, timeout_seconds: HOOK_TIMEOUT_SECONDS },
                    validHook ? null : 'review_installation', { count: ownedHooks.length, expected_timeout: HOOK_TIMEOUT_SECONDS });
            }
            if (!runDiagnosticProbe(probes, 'local_process', doctorTarget('terminal', 'launcher'), () => findLauncher(process.env)))
                add('WARN', 'editor_launcher_unavailable', 'absent', 'doctor.doctor.no_supported_interactive_launcher_is_installed_install', {
                    command: cliCommandHint(launch, 'configure', '--config-dir', configDir),
                }, 'check_terminal');
        }
    });
    const native = capture(file('native-editor'), 'preference_unreadable', 'review_preference',
        () => installablePreference(context, 'native-editor'));
    if (native) capture(file('native-mod', 'installation'), 'plugin_unavailable', 'review_installation',
        () => modDiagnostics(observedContext, NATIVE, native.state === 'missing' ? enabledByDefault(VERSION) : native.value, rows, settings));
    const collection = capture(file('collection'), 'preference_unreadable', 'review_preference',
        () => installablePreference(context, 'collection'));
    const automaticRefresh = capture(file('sources'), 'sources_unavailable', 'check_configuration', () => automaticRequested(configDir));
    const runtimeTarget = file('runtime-mod', 'installation');
    if (collection && automaticRefresh !== undefined) capture(runtimeTarget, 'plugin_unavailable', 'review_installation', () => {
        const modes = collection.state === 'missing' ? null : collection.value;
        const requested = modes?.native_timing === true || modes?.live_metrics === true;
        if (!requested && automaticRefresh)
            onTarget(rows, runtimeTarget)('OK', 'automatic_refresh_requires_runtime', 'enabled', 'sources.runtime_required');
        modDiagnostics(observedContext, RUNTIME, requested || automaticRefresh, rows, settings);
    });
    if (settings) capture(configuration, 'plugin_review_unavailable', 'review_installation', () => {
        for (const review of inspectPluginReviews(observedContext)) {
            const spec = MANAGED_MODS.find(item => item.plugin === review.plugin);
            if (!spec) continue;
            const warning = review.registration === 'unverified' || review.source === 'unverified' || review.cache === 'different';
            rows.push(doctorRow(warning ? 'WARN' : 'OK', warning ? 'plugin_inventory_unverified' : 'plugin_inventory_read',
                file(pluginRole(spec), 'installation'), warning ? 'unverified' : 'observed', pluginReviewMessage(review),
                warning ? 'review_installation' : null, {
                    requested: review.requested, host_disabled: review.hostDisabled, compatibility: review.compatibility,
                    registration: review.registration, source: review.source, cache: review.cache, loaded_at: review.loadedAt, used_at: review.usedAt,
                }));
        }
    });
    return { rows, probes };
}
function modDiagnostics(context: InstallContext, spec: ModSpec, requested: boolean, rows: DoctorDiagnostic[],
    settings: Record<string, unknown> | undefined): void {
    const { configDir, version, io } = context, prefix = spec === RUNTIME ? 'runtime.' : '';
    const target = doctorTarget('installation', pluginRole(spec), rolePath(configDir, pluginRole(spec)));
    const check = onTarget(rows, target);
    const add = (level: Diagnostic['level'], code: string, state: DiagnosticState, key: string,
        params: Record<string, unknown> = {}, next: DiagnosticAction | null = null, details?: Record<string, unknown>) =>
        check(level, code, state, prefix + 'doctor.native.' + key, params, next, details);
    add('OK', 'plugin_preference', requested ? 'enabled' : 'disabled', 'native_editor_preference', { value0: requested ? 'enabled' : 'disabled' });
    const marker = owner(configDir, spec, io), compatible = atLeast(version, spec.minimum);
    if (!compatible && requested)
        add('WARN', 'plugin_host_unsupported', 'suspended', 'native_editor_suspended_preference_retained_rerun_install',
            {}, 'use_supported_version', { minimum_host: spec.minimum.join('.'), host: version?.join('.') ?? null });
    if (!marker) {
        add(requested && compatible ? 'WARN' : 'OK', 'plugin_absent', 'absent', 'native_plugin_on_disk_absent',
            { value0: '' }, requested && compatible ? 'review_installation' : null);
        return;
    }
    if (!compatible) {
        const enabledPlugins = settings?.enabledPlugins;
        if (object(enabledPlugins) && enabledPlugins[spec.plugin] === true)
            add('ERROR', 'plugin_enabled_on_unsupported_host', 'incompatible', 'native_plugin_is_still_enabled_on_an',
                {}, 'review_installation');
        return;
    }
    const bundle = bundledFiles(spec), manifest = bundle.inventory;
    if (marker.backend_version !== manifest.backend_version || marker.mod_version !== manifest.mod_version || marker.protocol_version !== manifest.protocol_version)
        add('ERROR', 'plugin_build_incompatible', 'incompatible', 'native_mod_backend_version_or_protocol_differs',
            {}, 'review_installation');
    else {
        const relative = 'plugins/' + spec.name + '/';
        if (Object.keys(marker.files).length !== bundle.files.size + 1 ||
            [...bundle.files].some(([name, raw]) => marker.files[relative + name] !== digest(raw)))
            check('ERROR', 'plugin_bundle_mismatch', 'different', 'install.review.bundle_differs', { plugin: spec.plugin }, 'review_installation');
    }
    const host = context.host(spec), [markets, plugins] = host.listing(), [registration, row] = registered(configDir, spec, markets, plugins, marker);
    add(registration ? 'OK' : 'ERROR', registration ? 'plugin_marketplace_registered' : 'plugin_marketplace_missing',
        registration ? 'verified' : 'absent', 'native_marketplace_on_disk', { value0: registration ? 'registered' : 'missing' },
        registration ? null : 'review_installation');
    if (row) {
        cacheOwned(configDir, spec, row, marker, io, true);
        add(row.enabled ? 'OK' : 'WARN', 'plugin_registration', row.enabled ? 'enabled' : 'disabled',
            'native_plugin_on_disk_installed_enabled_tool', { value0: row.enabled, value1: marker.suspended },
            row.enabled ? null : 'check_configuration', { enabled: row.enabled === true, suspended: marker.suspended });
        const matches = bindingMatches(host.run(['configure', spec.plugin, '--json'], undefined, true), bindingValues(context, spec));
        add(matches ? 'OK' : 'ERROR', matches ? 'plugin_binding_matches' : 'plugin_binding_mismatch',
            matches ? 'matched' : 'different', 'native_backend_binding', { value0: matches ? 'matches' : 'differs; rerun install' },
            matches ? null : 'review_installation');
    }
    else
        add('ERROR', 'plugin_registration_missing', 'absent', 'native_plugin_on_disk_missing_rerun_install', {}, 'review_installation');
    commandPreflight(configDir, spec);
    if (settings?.disableAllHooks === true)
        add('WARN', 'plugin_loading_restricted', 'disabled', 'native_loading_restricted_by_disableallhooks_rerun_install',
            {}, 'check_configuration');
    add('WARN', 'plugin_loading_unverified', 'unverified', 'native_session_loading_unverified_restart_in_a',
        spec === RUNTIME ? { plugin: spec.name } : {}, 'restart_host');
}
