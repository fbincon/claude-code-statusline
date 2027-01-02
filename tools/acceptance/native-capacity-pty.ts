import { taskInputJourney } from './task-input-pty.js';
import { taskFixture } from './task-fixture.js';
/** Installed, real Claude PTYs for capacity and editor workflows. All inputs are local. */
import * as fs from 'node:fs';
import { delimiter, dirname, extname, join, parse, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { executableDigest } from './mod-types.js';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
import { release } from 'node:os';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { claudeLaunch, which } from '@fbincon/statusline-platform/commands';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { installCandidate, officialEnvironment, reserveInstallFixture } from './install.js';
import { findGitBash } from './editor-shells.js';
import { verifyDelivery } from '../build/verify.js';
import { repoRoot, sourceHashes } from '../migration/ts-03/common.js';
import { sha256 } from '../build/files.js';
import { nativeCapacityData } from '../generation/native-capacity.js';
import { openPty } from '../migration/ts-04/test/pty.js';
import { Capture, cellColors, cellColumn, checkedItemClick, selectedInFrame, showsInputCaret, type Cell } from '../migration/ts-04/capture.js';
import { EDITOR_SHORTCUTS_FILENAME, type Draft } from '@fbincon/statusline-core/contracts/ui';
import { ICON_DISPLAY_SCHEMA, storageDisplay } from '@fbincon/statusline-core/config/display';
import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { displayWidth } from '@fbincon/statusline-core/unicode/index';
import { diagnosisJourney, prepareDiagnosisJourney } from './editor-usability/diagnosis.js';
import { selectSetting, verifyCatalogPaging, verifySettingsOrder } from './editor-usability/navigation.js';
import { navigationLatencyJourney, prepareNavigationLatency } from './editor-usability/navigation-latency.js';
import { prepareSourceJourney, sourcesJourney } from './editor-usability/sources.js';
import { open as openChoice, snapshot, type EditorJourney } from './editor-usability/terminal.js';
import { dropApplyReplyFile, verifyInitialFocus, workflowJourney } from './editor-usability/workflow.js';
import { prepareProfileTargets, profileTargetsJourney } from './editor-usability/profile-targets.js';
import { prepareSaveReadback, saveReadbackJourney, saveReadbackScenarios } from './editor-usability/save-readback.js';
import { prepareSourceFeedback, sourceFeedbackJourney } from './editor-usability/source-feedback.js';
import { checkTaskHostCallbacks, taskDetailsJourney } from './editor-usability/tasks.js';
import { itemIdentitiesJourney, prepareItemIdentities } from './editor-usability/item-identities.js';
import { openPresetSettings, preparePresetTarget, presetJourney } from './editor-usability/presets.js';
import { iconPresetsJourney } from './editor-usability/icon-presets.js';
import { prepareScopeLabelStyle, scopeLabelStyleJourney } from './editor-usability/scope-label-style.js';
import { storageRecoveryFixture } from './editor-usability/storage-recovery-fixture.js';
import { storageRecoveryJourney } from './editor-usability/storage-recovery.js';
import { narrowShortcutConflictJourney, scopedShortcutJourney, shortcutModifierJourney } from './editor-usability/shortcut-journeys.js';
import { readInstalledJourneys, selectInstalledJourneys, supportsJourneyHost, verifyJourneyCheckpoints,
    type Journey, type JourneyCheckpoint } from './editor-usability/installed-journeys.js';

const shortcutCases: readonly { name: string; action: string; external?: boolean; language?: Language }[] = [
    { name: 'editor-shortcuts', action: 'editor-shortcuts' },
    { name: 'native-remapped-preset', action: 'shortcut-preset' },
    { name: 'native-shortcut-modifiers-and-catalog', action: 'shortcut-modifiers' },
    { name: 'scoped-editor-shortcuts', action: 'shortcut-scopes' },
    { name: 'terminal-shortcut-conflict-narrow', action: 'shortcut-conflict', external: true, language: 'zh-CN' },
];
const taskCases = ['native-task-viewer', 'native-task-docked', 'external-task-viewer'];
export const NATIVE_CAPACITY_PTY_WIN32 = true;
const { values } = parseArgs({ options: {
    artifact: { type: 'string' }, commit: { type: 'string' }, output: { type: 'string' },
    claude: { type: 'string', default: 'claude' }, 'component-picker': { type: 'boolean' }, 'header-controls': { type: 'boolean' },
    'editor-shortcuts': { type: 'boolean' }, 'version-installation': { type: 'boolean' }, 'item-details': { type: 'boolean' },
    'editor-usability': { type: 'string' }, 'only-case': { type: 'string' },
} });
if (!values.artifact || !values.commit || !values.output) throw new Error('Require --artifact TGZ --commit SHA --output NEW_DIRECTORY [--claude EXECUTABLE] [--component-picker | --header-controls | --editor-shortcuts | --version-installation | --item-details | --editor-usability SUITE] [--only-case NAME]');
const usability = values['editor-usability'];
const windows = process.platform === 'win32';
const platform = process.platform + '-' + process.arch;
const demonstrations = usability === 'sources' || usability === 'workflow';
const installedRegistry = usability && !demonstrations ? readInstalledJourneys(repoRoot) : undefined;
const probeInstalled = installedRegistry !== undefined;
const focused = [values['component-picker'], values['header-controls'], values['editor-shortcuts'],
    values['version-installation'], values['item-details'], usability].filter(Boolean);
assert(focused.length <= 1, 'Select one focused PTY journey');
assert(!values['only-case'] || usability ||
    values['editor-shortcuts'] && shortcutCases.some(item => item.name === values['only-case']) ||
    !focused.length && taskCases.includes(values['only-case']),
    '--only-case requires an editor usability suite, a named shortcut journey or a named task journey');
if (windows && process.arch !== 'x64') throw new Error('Windows x64 ConPTY required');
if (windows && (!NATIVE_CAPACITY_PTY_WIN32 || !installedRegistry))
    throw new Error('Windows ConPTY requires a declared installed journey');
if (!windows && process.platform !== 'linux') throw new Error('This receipt covers Linux PTYs and the Windows Native task journey');
const selectedJourneys = installedRegistry ? selectInstalledJourneys(installedRegistry, platform, usability!, values['only-case']) : [];
const artifact = verifyDelivery(resolve(values.artifact), values.commit);
assert.deepEqual(artifact.source.source_hashes, sourceHashes(), 'PTY collector differs from the candidate source');
const host = claudeLaunch(values.claude);
if (windows) assert(host.args.length === 0 && extname(host.executable).toLowerCase() === '.exe', 'Windows ConPTY requires a native Claude executable');
const output = resolve(values.output); fs.mkdirSync(output);
const record = (path: string, value: unknown) => fs.writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
const reportIdentity = { commit: artifact.source.commit, tarball_sha256: artifact.sha256,
    platform: process.platform, arch: process.arch, os: release(),
    ...(installedRegistry && { journeys_schema_version: 1, journeys_sha256: installedRegistry.sha256 }) };
function failWindowsStartup(stage: string, error: unknown, cleanup?: () => void): never {
    let cleanupError: unknown;
    try { cleanup?.(); }
    catch (failure) { cleanupError = failure; }
    try {
        record(join(output, 'report.json'), { ...reportIdentity, status: 'fail', startup_stage: stage, error: String(error),
            ...(cleanupError !== undefined ? { cleanup_error: String(cleanupError) } : {}),
            usability, only_case: values['only-case'], model_calls: null, physical_visual_acceptance: false, journeys: [] });
    } catch (failure) {
        throw new AggregateError([error, ...(cleanupError ? [cleanupError] : []), failure],
            'Windows PTY startup failed and the failure report could not be written');
    }
    if (cleanupError) throw new AggregateError([error, cleanupError], String(error));
    throw error;
}
function installFixture() {
    if (!windows) return installCandidate(values.artifact, values.commit);
    let temporary: string | undefined;
    try {
        temporary = reserveInstallFixture();
        return installCandidate(values.artifact, values.commit, temporary);
    } catch (error) {
        const reserved = temporary;
        failWindowsStartup('install-candidate', error, reserved ? () => {
            removeTree(reserved);
            assert(!fs.existsSync(reserved), 'Isolated installation remained after startup failure');
        } : undefined);
    }
}
const installed = installFixture(), reports: Record<string, unknown>[] = [];
const cleanInstallation = () => {
    installed.cleanup();
    assert(!fs.existsSync(installed.temporary), 'Isolated installation remained after the PTY journey');
};
function prepareCollector<T>(stage: string, action: () => T): T {
    try { return action(); }
    catch (error) {
        if (windows) failWindowsStartup(stage, error, cleanInstallation);
        throw error;
    }
}
const matrix = prepareCollector('load-fixtures', nativeCapacityData);
const project = join(installed.temporary, 'project 中文 &'), template = join(installed.temporary, 'template'), shim = join(installed.temporary, 'backend-entry.mjs');
const probe = join(installed.temporary, 'editor-transport.mjs');
async function prepareInstallation() {
    try {
        const hostSha = usability ? await executableDigest(host.executable) : undefined;
        const env = officialEnvironment(installed);
        if (windows) {
            const system = env.SYSTEMROOT ?? env.SystemRoot ?? 'C:\\Windows';
            const home = installed.env.HOME, drive = parse(home).root.slice(0, -1);
            env.APPDATA = join(home, 'AppData', 'Roaming');
            env.LOCALAPPDATA = join(home, 'AppData', 'Local');
            env.HOMEDRIVE = drive;
            env.HOMEPATH = home.slice(drive.length);
            for (const path of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(path, { recursive: true });
            const git = which('git.exe'), gitDir = git ? dirname(git) : null;
            const bash = findGitBash();
            if (bash && fs.existsSync(bash)) env.CLAUDE_CODE_GIT_BASH_PATH = bash;
            env.PATH = [installed.nodeDir, join(system, 'System32'), system, ...(gitDir ? [gitDir] : [])].join(delimiter);
        }
        const versionRun = spawnSync(host.executable, [...host.args, '--version'], { env, encoding: 'utf8', timeout: 10000 });
        const version = versionRun.stdout?.match(/(\d+)\.(\d+)\.(\d+)/u)?.slice(1).map(Number);
        assert(versionRun.status === 0 && version && supportsJourneyHost(version, installedRegistry?.hostMinimum ?? '2.1.289'),
            'An official host with both Mods is required');
        fs.mkdirSync(project); fs.mkdirSync(template);
        const publicBin = fs.realpathSync.native(windows ? join(installed.root, 'bin', 'claude-statusline.js') : installed.bin);
        const manifestBytes = fs.readFileSync(join(installed.root, 'candidate.json'));
        const installedManifest = JSON.parse(manifestBytes.toString('utf8'));
        assert.equal(installedManifest.commit, artifact.source.commit);
        const binHash = sha256(fs.readFileSync(publicBin)), entryHash = sha256(fs.readFileSync(installed.entry));
        assert.equal(installedManifest.files['bin/claude-statusline.js'], binHash);
        assert.equal(installedManifest.files['node_modules/@fbincon/statusline-cli/dist/src/entry.js'], entryHash);
        if (probeInstalled) {
            fs.copyFileSync(fileURLToPath(new URL('./editor-usability/transport.js', import.meta.url)), probe);
            if (windows) {
                const privateHost = join(installed.nodeDir, 'claude.exe');
                fs.copyFileSync(host.executable, privateHost, fs.constants.COPYFILE_EXCL);
                assert.equal(await executableDigest(privateHost), hostSha, 'Private Claude lookup differs from the selected host');
            } else fs.symlinkSync(host.executable, join(installed.nodeDir, 'claude'));
        }
        return { env, version, publicBin, manifestBytes, installedManifest, binHash, entryHash, hostSha };
    } catch (error) {
        if (windows) failWindowsStartup('prepare-installation', error, cleanInstallation);
        installed.cleanup();
        throw error;
    }
}
const { env, version, publicBin, manifestBytes, installedManifest, binHash, entryHash, hostSha } = await prepareInstallation();
const cliModule = (path: string) => JSON.stringify(pathToFileURL(join(installed.modules, 'statusline-cli/dist/src', path)).href);
function writeShim() {
    fs.writeFileSync(shim, `import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { main } from ${cliModule('main.js')};

const args = process.argv.slice(2), command = args[0];
const raw = ['ui', 'runtime', 'render', 'render-subagents', 'hook', 'slash-hook'].includes(command) ? fs.readFileSync(0, 'utf8') : '';
const log = path.join(process.env.CLAUDE_CONFIG_DIR, 'backend.jsonl');
const record = value => fs.appendFileSync(log, JSON.stringify(value) + '\\n');
const audit = process.env.STATUSLINE_EDITOR_USABILITY === '1';
const dropReply = operation => {
    if (!audit || operation !== 'apply') return false;
    const marker = path.join(process.env.CLAUDE_CONFIG_DIR, ${JSON.stringify(dropApplyReplyFile)});
    if (!fs.existsSync(marker)) return false;
    fs.renameSync(marker, marker + '.used');
    record({ command, operation, phase: 'reply-dropped' });
    return true;
};

if (command === 'configure') {
  // Action requests use the in-process protocol; a returning source list uses a separate worker.
  const { ConfigurationProtocol } = await import(${cliModule('ui/protocol.js')});
  const handle = ConfigurationProtocol.prototype.handle;
  ConfigurationProtocol.prototype.handle = function (request, diagnostics) {
    const { operation } = JSON.parse(request);
    if (typeof operation === 'string' && (audit || ['apply', 'explain', 'source_refresh', 'sources_apply'].includes(operation) || operation.startsWith('package_')))
        record({ command, operation, phase: 'request' });
    const result = handle.call(this, request, diagnostics);
    if (audit || operation === 'explain') record({ command, operation, phase: 'complete', status: result.status });
    if (result.status === 0 && dropReply(operation)) return { ...result, response: null };
    return result;
  };
  if (audit) {
    const { EditorObservations } = await import(${cliModule('integration/editor-observations.js')});
    const observe = EditorObservations.prototype.read;
    EditorObservations.prototype.read = function (operation, ...args) {
      if (operation !== 'sources_read') return observe.call(this, operation, ...args);
      const channel = 'foreground-observation';
      record({ command, operation, channel, phase: 'request' });
      const pending = observe.call(this, operation, ...args);
      pending.then(() => record({ command, operation, channel, phase: 'complete', status: 0 }),
        () => record({ command, operation, channel, phase: 'complete', status: 2 }));
      return pending;
    };
  }
}

let operation = null, sourceValue = null, preview = {};
try {
  const request = JSON.parse(raw);
  operation = request.operation ?? null;
  if (operation === 'preview') preview = {
    width: request.payload.width,
    draft_sha256: createHash('sha256').update(JSON.stringify(request.payload.draft)).digest('hex'),
  };
} catch { /* Only JSON requests carry operation and preview data. */ }
record({ command, operation, phase: 'request' });
process.exitCode = await main(args, {
  launch: { executable: process.execPath, args: [${JSON.stringify(shim)}] },
  hostVersion: () => ${JSON.stringify(version)},
  stdin: () => raw,
  stdout(value) {
    if (audit && operation === 'apply' && 'result' in JSON.parse(value) && dropReply(operation)) return;
    process.stdout.write(value);
    if (operation === 'source_inspect') {
      try { sourceValue = JSON.parse(value).result?.view?.value ?? null; }
      catch { /* A partial response cannot supply the source value. */ }
    }
  },
});
record({ command, operation, phase: 'complete', status: process.exitCode, ...preview,
  ...(operation === 'source_inspect' ? { source_value: sourceValue } : {}),
});
`);
}
prepareCollector('write-shim', writeShim);
function command(executable: string, args: string[], environment = env, timeout = 180000, input?: string) {
    const result = spawnSync(executable, args, { cwd: project, env: environment, encoding: 'utf8', input, timeout, maxBuffer: 8 * 1024 * 1024 });
    if (result.status !== 0 || result.error) throw new Error('Acceptance command failed: ' + JSON.stringify({ args, status: result.status, error: result.error?.message, stderr: result.stderr, stdout: result.stdout?.slice(-3000) }));
    return result.stdout;
}
const countModelCalls = (log: string) => (log.match(/\[API REQUEST\]/gu) ?? []).length;
function caseData(name: string): any {
    const row = matrix.cases.find(row => row.name === name); assert(row, 'Unknown fixture ' + name);
    return Object.fromEntries(Object.entries(row.editor).map(([key, index]) => [key, structuredClone(matrix.values[index])]));
}
const failures = /props serializes to more than|a tree serializing to more than|too many nodes|too deep|a hook returned a tree that does not validate|instance unmounted|returned a tree that does not validate/u;
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const searchRemaps = { category: '?', 'item-details': 'Ctrl+F', 'add-item': 'Ctrl+E' } as const;
function assertShortcutHelp(screen: Capture): void {
    const lines = screen.buffer.map(row => row.map(cell => cell.data).join(''));
    const top = lines.findIndex(line => /[┌╭]─ Keyboard shortcuts ─/u.test(line));
    const bottom = lines.findIndex((line, index) => index > top && /[└╰]──+/u.test(line));
    assert(top >= 0 && bottom > top, 'Shortcut content must have a frame');
    const body = lines.slice(top + 1, bottom);
    assert(body.some(line => line.includes('─ Editor and draft ─')), 'Shortcut group divider is inside the frame');
    assert(body.some(line => /OPTION +ACTIVE KEY/u.test(line)), 'Shortcut columns are inside the frame');
    for (const label of ['Save shortcuts', 'Restore all defaults', 'Read saved'])
        assert(body[0]?.includes('[' + label + ']'), 'Shortcut button is at the top of the frame: ' + label);
    assert.match(body.at(-1) ?? '', /Terminal (?:Ctrl\+S|Z) \[Ctrl\+S\] · Client (?:S|Z) \[S\]/u,
        'Selected keys are pinned against the bottom edge');
    const toolbar = screen.buffer.slice(top + 1, top + 3);
    const footer = screen.buffer.slice(bottom + 1, bottom + 2);
    for (const [area, key, label] of [[toolbar, 'Tab', 'to actions'], [footer, '/', 'filter'],
        [footer, 'Enter', 'change'], [footer, 'Delete', 'reset key'], [footer, 'Ctrl+G', 'back']] as const) {
        const hint = `${key} ${label}`;
        assert.ok(area.some(row => row.some((cell, start) => {
            if (!cell.bold || cell.data !== key[0]) return false;
            const cells = row.slice(start, start + hint.length);
            return cells.map(value => value.data).join('') === hint && cells.every((value, index) => value.bold === (index < key.length));
        })), `Missing styled shortcut help: ${hint}`);
    }
}

const detailLabel = 'Probe 样例';
const detailPreview = detailLabel + ' Opus high';
const pickerCopyType = 'context-remaining';
const pickerCopyId = 'catalog-context-second';
const pickerCopyLabels = ['Context first', 'Context second'] as const;
const pickerLanguages = ['en', 'zh-CN'] as const;
const pickerActions = ['picker-save', 'picker-discard'] as const;

function reportRange(text: string) {
    const match = /\b(\d+)–(\d+)\/(\d+)\b/u.exec(text);
    return match ? { start: Number(match[1]), end: Number(match[2]), total: Number(match[3]) } : null;
}

function showsText(screen: Capture, text: string, bold: boolean): boolean {
    return screen.buffer.some(row => {
        const start = cellColumn(row, text);
        return start >= 0 && row.slice(start, start + displayWidth(text))
            .every(cell => !cell.data.trim() || cell.bold === bold);
    });
}

let currentCase: string | undefined, runError: string | undefined;
async function runCase(name: string, fixtureName: string, action: string, external = false, language: Language = 'en',
    definition?: Journey) {
    if (values['only-case'] && name !== values['only-case']) return;
    currentCase = name;
    const directory = join(output, name); fs.mkdirSync(directory);
    const config = join(installed.temporary, name);
    // The live-command journey reruns the real installer, whose ownership
    // checks correctly refuse registrations copied from another config root.
    if (probeInstalled) prepareHost(config, join(directory, 'installed.json'));
    else if (action === 'live-command') fs.mkdirSync(config);
    else fs.cpSync(template, config, { recursive: true });
    const cli = (argv: string[], stdin?: string) => command(installed.node, [publicBin, ...argv], { ...env, CLAUDE_CONFIG_DIR: config }, 30000, stdin);
    const data = caseData(fixtureName), draft = (fixtureName === 'import-four-gradients' ? data.review.result.draft : data.draft) as Draft;
    const navigationLatency = action === 'usability-navigation-latency';
    if (navigationLatency) prepareNavigationLatency(draft);
    const pickerSave = action === 'picker-save';
    const pickerDiscard = action === 'picker-discard';
    if (pickerSave || pickerDiscard) {
        for (const instances of [draft.display.instances, draft.display.subagents.instances]) {
            const index = instances.findIndex(item => item.id === pickerCopyType);
            const first = instances[index];
            assert(first?.enabled, 'The picker fixture needs an enabled context instance');
            first.options.label = pickerCopyLabels[0];
            const second = structuredClone(first);
            second.id = pickerCopyId;
            second.enabled = false;
            second.options.label = pickerCopyLabels[1];
            instances.splice(index + 1, 0, second);
        }
    }
    const itemDetails = action === 'item-details';
    const sourceJourney = action === 'usability-source-new' || action === 'usability-source-disabled';
    const workflow = action === 'usability-workflow';
    const diagnosis = action === 'usability-diagnosis';
    const sourceFeedback = action === 'usability-source-feedback-new' || action === 'usability-source-feedback-existing';
    const profileTargets = action === 'usability-profile-targets';
    const taskDetails = action === 'usability-tasks';
    const itemIdentities = action === 'usability-item-identities';
    const presets = action === 'usability-presets';
    const iconPresets = action === 'usability-icon-presets';
    const scopeLabelStyle = action === 'usability-scope-label-style';
    const storageJourney = action === 'usability-storage-recovery';
    const readback = saveReadbackScenarios.find(scenario => action === 'usability-save-readback-' + scenario);
    if (definition) {
        assert([diagnosis, sourceFeedback, profileTargets, taskDetails, itemIdentities, presets, iconPresets,
            scopeLabelStyle, storageJourney, navigationLatency, readback].some(Boolean), 'Unimplemented installed journey ' + definition.action);
        assert.equal(definition.nativeEntry, taskDetails ? '/statusline-task' : '/statusline-configure-native');
        assert.equal(definition.evidence, taskDetails ? 'task-details' : 'editor');
        assert(!windows || !external, 'This ConPTY collector requires a native host journey');
    }
    const shortcutAudit = action === 'shortcut-modifiers' || action === 'shortcut-scopes' || action === 'shortcut-conflict';
    const audit = sourceJourney || workflow || diagnosis || probeInstalled || shortcutAudit;
    if (sourceJourney) prepareSourceJourney(draft, project, action === 'usability-source-disabled', args =>
        command(installed.node, [installed.entry, ...args], { ...env, CLAUDE_CONFIG_DIR: config }));
    if (diagnosis) prepareDiagnosisJourney(draft, project);
    if (sourceFeedback) prepareSourceFeedback(draft, project, action.endsWith('-existing'), cli, config);
    if (itemIdentities) prepareItemIdentities(draft, project, config, language);
    if (scopeLabelStyle) prepareScopeLabelStyle(draft, language);
    if (storageJourney) {
        // Keep the cache under review independent of the live render worker.
        draft.display.instances = draft.display.instances.filter(item => item.type_id === 'model-with-effort');
    }
    if (itemDetails) {
        const item = draft.display.instances[0]!;
        assert.equal(item.type_id, 'model-with-effort');
        // The catalog example retains the full model ID. The preview follows the configured label and short model format.
        item.options.label = detailLabel;
        draft.display.formatting.model_name = 'short';
    }
    const trustedProjects = windows ? [project, project.replaceAll('\\', '/')] : [project];
    record(join(config, '.claude.json'), { hasCompletedOnboarding: true, theme: 'dark',
        projects: Object.fromEntries(trustedProjects.map(path => [path, { hasTrustDialogAccepted: true }])) });
    if (presets || iconPresets) draft.display.statusline_language = language;
    if (iconPresets) {
        const installedDisplay = JSON.parse(fs.readFileSync(rolePath(config, 'display'), 'utf8'));
        assert.equal(installedDisplay.schema_version, ICON_DISPLAY_SCHEMA);
        assert.equal(installedDisplay.formatting.icons, 'featured');
        draft.display.formatting.icons = installedDisplay.formatting.icons;
        draft.display.instances = draft.display.instances.filter(node => node.id === 'model-with-effort');
    }
    record(rolePath(config, 'display'), storageDisplay(draft.display));
    record(rolePath(config, 'ui-language'), { schema_version: 1, ui_language: language });
    const shortcutPath = rolePath(config, 'shortcuts');
    let legacyShortcuts: { bytes: Buffer; mode: number } | undefined;
    if (action === 'editor-shortcuts') {
        record(shortcutPath, {
            schema_version: 1,
            bindings: { close: 'M', search: 'Y', ...searchRemaps, undo: 'Ctrl+Z', redo: 'U', 'reload-profiles': 'Ctrl+D', 'reload-sources': 'Ctrl+X' },
        });
        legacyShortcuts = { bytes: fs.readFileSync(shortcutPath), mode: fs.statSync(shortcutPath).mode };
    } else if (action === 'shortcut-preset') {
        record(shortcutPath, { schema_version: 1, bindings: { save: 'Q', close: 'Z', 'close-picker': 'Z' } });
    } else if (action === 'shortcut-scopes') {
        record(shortcutPath, { schema_version: 1, bindings: { save: 'Z' } });
    }
    if (data.profiles?.library) {
        const { revision: _, ...library } = data.profiles.library;
        record(rolePath(config, 'profiles'), {
            ...library, profiles: library.profiles.map((profile: { display: Draft['display'] }) => ({ ...profile, display: storageDisplay(profile.display) })),
        });
    }
    if (data.sources?.library) { const { revision: _, ...library } = data.sources.library; record(rolePath(config, 'sources'), library); }
    if (readback) prepareSaveReadback(config, project, readback, cli);
    if (profileTargets) prepareProfileTargets(config, cli);
    if (presets) preparePresetTarget(config, project, language, cli);
    if (diagnosis) cli(['config', '--config-dir', config, 'set', 'padding', '3']);
    const importPath = join(config, 'identical-display.json');const imported=structuredClone(draft.display);if(action==='style-reuse'){imported.instances[0]!.options.foreground='#abcdef';imported.instances[0]!.options.label='Copied style';}record(importPath, imported);
    const diagnosticPath=join(config,'explicit input 中文.json');record(diagnosticPath,{session_id:'explicit-file',version:'2.1.310',model:{id:'File-input-model'},context_window:{used_percentage:95,remaining_percentage:5}});
    const taskEvidence=taskFixture(config,'task-pty');
    if(action==='live-command'){
        const spec=join(config,'controlled-command.json');record(spec,{name:'Controlled active-session command',kind:'command',scope:{project,session:null,agent:null},ttl_seconds:300,settings:{executable:installed.node,args:['-e','process.stdout.write("live-session-command")'],cwd:project,input:{session:'session'},output:'text',timeout_ms:5000}});
        const cli=(args:string[])=>command(installed.node,[installed.entry,'source','--config-dir',config,...args],{...env,CLAUDE_CONFIG_DIR:config});
        cli(['add','pty-command','--file',spec]);const review=JSON.parse(cli(['review','pty-command','--json'])).review_revision;
        cli(['enable','pty-command','--review',review]);cli(['auto-on','pty-command','--review',review,'--interval','300']);
        // Policy approval and host integration are independent commit points.
        const refresh=join(config,'refresh-host.mjs');
        fs.writeFileSync(refresh,`import{install,installContext}from ${JSON.stringify(pathToFileURL(join(installed.modules,'statusline-cli/dist/src/integration/install.js')).href)};import{PluginHost}from ${JSON.stringify(pathToFileURL(join(installed.modules,'statusline-platform/dist/src/plugin-host.js')).href)};const directory=process.argv[2];const context=installContext(directory,{executable:process.execPath,args:[${JSON.stringify(shim)}]},${JSON.stringify(version)},undefined,()=>new PluginHost(directory,${JSON.stringify(host)}));const result=install(context,{native:true,external:true,nativeTiming:true,liveMetrics:false});if(result.failed)throw new Error(JSON.stringify(result.messages));`);
        command(installed.node,[refresh,config],{...env,CLAUDE_CONFIG_DIR:config});
    }
    const displayPath = rolePath(config, 'display');
    const storageRecovery = storageJourney ? storageRecoveryFixture(config, cli) : null;
    const before = fs.readFileSync(displayPath), beforeMode = fs.statSync(displayPath).mode;
    const pickerPreferencePaths = (['display', 'settings', 'ui-language', 'shortcuts'] as const).map(role => rolePath(config, role));
    const pickerPreferences = () => pickerPreferencePaths.map(snapshot);
    const beforePicker = pickerSave || pickerDiscard ? pickerPreferences() : null;
    const preferences = itemDetails ? (['settings', 'ui-language'] as const).map(role => {
        const path = rolePath(config, role);
        return { path, bytes: fs.readFileSync(path), mode: fs.statSync(path).mode };
    }) : [];
    fs.writeFileSync(join(config, 'backend.jsonl'), '');
    const hostLog = join(directory, 'host.log'), environment = { ...env, CLAUDE_CONFIG_DIR: config, COLORTERM: 'truecolor',
        ...(audit ? { STATUSLINE_EDITOR_USABILITY: '1' } : {}),
        ...(presets ? { STATUSLINE_EDITOR_PROBE_PRESETS: '1' } : {}),
        ...(navigationLatency || iconPresets || scopeLabelStyle || diagnosis ? { STATUSLINE_EDITOR_PROBE_PREVIEWS: '1' } : {}),
        ...(storageRecovery ? { STATUSLINE_EDITOR_PROBE_STORAGE: '1' } : {}),
        ...(diagnosis ? { STATUSLINE_EDITOR_PROBE_DIAGNOSIS: '1' } : {}),
        ...(probeInstalled ? { STATUSLINE_EDITOR_PROBE_ENTRY: installed.entry, STATUSLINE_EDITOR_PROBE_BIN: publicBin,
            NODE_OPTIONS: '--import=' + pathToFileURL(probe).href } : {}) };
    const nativeTask = action === 'native-task' || !external && taskDetails;
    const compactTask = nativeTask && name === 'native-task-viewer';
    const header = action === 'header-controls';
    const initialColumns = header ? 190 : nativeTask ? compactTask ? 80 : 140 : external ? 120 : 200;
    const initialRows = itemDetails ? 26 : header ? 40 : nativeTask ? compactTask ? 24 : 44 : action === 'tall' ? 220 : external ? 32 : 50;
    let columns = initialColumns, rows = initialRows;
    const startPty = () => openPty(config, columns, rows, environment, language, external
        ? { executable: installed.node, args: [probeInstalled ? publicBin : shim, 'configure', '--config-dir', config], cwd: project }
        : { executable: host.executable, args: [...host.args, '--debug-file', hostLog, '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'],
            cwd: project, windowsConPty: true });
    let p!: ReturnType<typeof openPty>;
    if (!windows) p = startPty();
    let screen = new Capture(columns, rows), offset = 0, accepted = false;
    const steps: { name: string; elapsed_ms: number }[] = [], start = Date.now();
    const checkpoints: JourneyCheckpoint[] = [], checkpointStart = performance.now();
    const checkpoint = (id: string) => checkpoints.push({ id, elapsed_ms: Math.floor(performance.now() - checkpointStart) });
    const registered = definition?.nativeEntry.slice(1) ?? 'statusline-configure-native';
    const hostReady = `$.command.register (statusline-native): /${registered} listed`;
    let observedModelCalls = 0;
    const records = () => {
        const input = fs.readFileSync(join(config, 'backend.jsonl'), 'utf8');
        return input.slice(0, input.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map(line => JSON.parse(line));
    };
    const completed = (operation: string) => records().some(row => row.operation === operation && row.phase === 'complete' && row.status === 0);
    const applyRequests = () => records().filter(row => row.operation === 'apply' && row.phase === 'request').length;
    const readPty = () => {
        const previous = offset, next = p.captured(previous);
        offset += next.length;
        if (next.includes(Buffer.from('\x1b[6n'))) p.send('\x1b[1;1R');
        return { bytes: next, offset: previous };
    };
    const read = () => {
        screen.feed(readPty().bytes);
        const text = screen.buffer.map(row => row.map(cell => cell.data).join('')).join('\n');
        if (!accepted && !external && text.includes('ANTHROPIC_API_KEY')) { p.send('\x1b[A\r'); accepted = true; }
        if (fs.existsSync(hostLog)) {
            const log = fs.readFileSync(hostLog, 'utf8');
            if (windows) {
                observedModelCalls = Math.max(observedModelCalls, countModelCalls(log));
                checkTaskHostCallbacks(log);
            }
            assert(!failures.test(log), 'Host refused a presentation');
            if (audit || nativeTask || pickerSave || pickerDiscard || action === 'editor-shortcuts')
                assert(!/\[API REQUEST\]/u.test(log), 'The UI journey submitted a model request');
        }
        return text;
    };
    const until = async (predicate: (text: string) => boolean, label: string, timeout = 15000) => {
        const stop = Date.now() + timeout;
        while (Date.now() < stop) {
            if (predicate(read())) { steps.push({ name: label, elapsed_ms: Date.now() - start }); return; }
            if (p.child.exitCode !== null) break;
            await delay(50);
        }
        throw new Error('PTY condition failed: ' + label + '\n' + read().slice(-3000));
    };
    const key = async (bytes: string, label: string) => { p.send(bytes); await delay(180); read(); steps.push({ name: label, elapsed_ms: Date.now() - start }); };
    const capture = (label: string, refresh = true) => { if (refresh) read(); record(join(directory, label + '.cells.json'), { columns, rows, cells: screen.buffer, terminal_foreground: '#dedee7', terminal_background: '#17191e' }); fs.writeFileSync(join(directory, label + '.txt'), screen.buffer.map(row => row.map(cell => cell.data).join('')).join('\n')); };
    const title = t('native.ui.client.draw.configure_status_line', language);
    const draftSample = t('preview.subject.draft', language);
    let reopened = 0;
    const journey: EditorJourney = { external, language, project, config, read, key, until, checkpoint, frame: capture, cli, requests: records,
        evidence: (name, value) => record(join(directory, name + '.json'), value),
        selected(label) { read(); return selectedInFrame(screen, label); },
        resize(nextColumns, nextRows) {
            columns = nextColumns;
            rows = nextRows;
            offset = p.captured().length;
            screen = new Capture(columns, rows);
            p.resize(columns, rows);
        },
        async reopenExternal() {
            assert(external);
            await p.exited();
            assert.equal(p.child.exitCode, 0);
            assert.deepEqual(p.attributes(), p.before);
            fs.writeFileSync(join(directory, reopened++ ? `session-${reopened}.ansi` : 'bound-session.ansi'), p.captured());
            await p.close();
            p = startPty();
            screen = new Capture(columns, rows);
            offset = 0;
            await until(text => text.includes(title) && text.includes('[x]'), 'external editor reopened against the saved display');
        },
        async reopenSaved() {
            if (external) { await journey.reopenExternal(); return; }
            const configured = t('composition.configured_title', language);
            if (read().includes(title)) await until(text => !text.includes(title + ' *'), 'Native confirmed the saved draft before closing');
            for (let layer = 0; layer < 4 && read().includes(title) && !read().includes(configured); layer++)
                await key('\x07', 'return from the saved result before closing the Native pane');
            if (read().includes(title)) {
                await until(text => text.includes(configured) && text.includes('[x]') && !text.includes(title + ' *'),
                    'the clean Native component list is ready to close');
                await focusBody();
                await key('q', 'close the saved Native editor');
                await until(text => !text.includes(title) && text.includes('❯'), 'Native editor fully closed');
            }
            const previous = journey.requestCount('read');
            await key('/statusline-configure-native\r', 'reopen the installed Native editor');
            await until(text => text.includes(title) && text.includes('[x]') && journey.requestCount('read') > previous,
                'reopened Native editor loaded its saved configuration');
            await focusBody();
        },
        requestCount: operation => records().filter(row => row.operation === operation && row.phase === 'request').length,
    };
    type ExternalWait = (label: string, matches?: (text: string, screen: Capture) => boolean) => Promise<string>;
    const runExternal = async (label: string, scenario: (
        tty: ReturnType<typeof openPty>, wait: ExternalWait, resize: (width: number, height: number) => void,
        view: Pick<EditorJourney, 'read' | 'selected'>,
    ) => Promise<void>) => {
        const child = openPty(config, 120, 30, environment, language, {
            executable: installed.node, args: [shim, 'configure', '--config-dir', config], cwd: project,
        });
        let capture = new Capture(120, 30), offset = 0;
        const screenText = () => {
            const bytes = child.captured(offset);
            capture.feed(bytes); offset += bytes.length;
            return capture.buffer.map(row => row.map(cell => cell.data).join('')).join('\n');
        };
        const resize = (width: number, height: number) => {
            offset = child.captured().length;
            capture = new Capture(width, height);
            child.resize(width, height);
        };
        const wait: ExternalWait = async (value, matches = text => text.includes(value)) => {
            let frame = '';
            await child.wait(() => {
                frame = screenText();
                return matches(frame, capture);
            });
            steps.push({ name: label + ': ' + value, elapsed_ms: Date.now() - start });
            return frame;
        };
        try {
            await scenario(child, wait, resize, {
                read: screenText,
                selected: value => { screenText(); return selectedInFrame(capture, value); },
            });
            await child.exited();
            assert.equal(child.child.exitCode, 0);
            assert.deepEqual(child.attributes(), child.before);
        } finally {
            fs.writeFileSync(join(directory, label + '.txt'), screenText());
            fs.writeFileSync(join(directory, label + '.ansi'), child.captured());
            await child.close();
        }
    };
    const focusBody = async () => {
        const click = checkedItemClick(screen.buffer);
        assert.ok(click, 'No observed Client item to focus');
        await key(click, 'focus Client');
    };
    let status = 'fail', error: string | null = null, bodyColumns: number | undefined;
    const evidenceErrors: Record<string, string> = {};
    const evidenceError = (step: string, failure: unknown) => {
        const detail = String(failure);
        evidenceErrors[step] = detail;
        error ??= detail;
        status = 'fail';
    };
    const retain = <T>(step: string, action: () => T): T | null => {
        try { return action(); }
        catch (failure) {
            if (!windows) throw failure;
            evidenceError(step, failure);
            return null;
        }
    };
    try {
        if (windows) p = startPty();
        if (!external) {
            await until(text => text.includes('❯') && fs.existsSync(hostLog) && fs.readFileSync(hostLog, 'utf8').includes(hostReady), 'host command ready', 30000);
            checkpoint('host-ready');
            if (!nativeTask) await key('/statusline-configure-native\r', 'open native command');
        }
        if (!nativeTask) await until(text => text.includes(title) && text.includes('[x]') && (external || completed('preview')), 'main and preview visible');
        if (!external && !nativeTask) {
            if (workflow) await verifyInitialFocus(journey, focusBody);
            else await focusBody();
        }
        if (!nativeTask) capture('before');
        checkpoint('journey-ready');
        if (navigationLatency) {
            await navigationLatencyJourney(journey, { send: p.send, read: readPty, exited: () => p.child.exitCode !== null }, screen, draft);
            capture('after-navigation');
        } else if (sourceJourney) {
            await sourcesJourney(journey, action === 'usability-source-disabled');
        } else if (workflow) {
            await workflowJourney(journey);
            if (!external) await focusBody();
        } else if (diagnosis) {
            await diagnosisJourney(journey);
        } else if (sourceFeedback) {
            await sourceFeedbackJourney(journey, action.endsWith('-existing'));
        } else if (profileTargets) {
            await profileTargetsJourney(journey);
        } else if (readback) {
            await saveReadbackJourney(journey, readback);
        } else if (taskDetails) {
            await taskDetailsJourney(journey, label => {
                read();
                return selectedInFrame(screen, label);
            });
        } else if (itemIdentities) {
            await itemIdentitiesJourney(journey);
        } else if (presets) {
            await presetJourney(journey, initialColumns, initialRows);
        } else if (iconPresets) {
            await iconPresetsJourney(journey);
        } else if (scopeLabelStyle) {
            await scopeLabelStyleJourney(journey);
        } else if (storageRecovery) {
            await storageRecoveryJourney(journey, storageRecovery);
        } else if (header) {
            const retry = '[ ' + t('native.hooks.register.retry', language) + ' ]';
            const close = '[ ' + t('native.hooks.register.close', language) + ' ]';
            await until(text => text.split('\n').some(line => {
                const start = line.indexOf(title), a = line.indexOf(retry), b = line.indexOf(close);
                return start >= 0 && a > start + title.length && b >= a + retry.length + 1 &&
                    b + close.length - start === 72;
            }), 'title and both complete controls fit the 72-cell row');
            bodyColumns = 72;
            capture('header');
            const previews = () => records().filter(row => row.operation === 'preview' && row.phase === 'complete' && row.status === 0);
            const initial = previews().at(-1)!;
            assert.equal(initial.width, 70, 'Framed Client did not request a 70-cell preview');
            await key(' ', 'edit the draft');
            await until(() => previews().at(-1)?.draft_sha256 !== initial.draft_sha256, 'draft preview changed');
            const edited = previews().at(-1)!;
            // The backend logs completion before the host installs the new Button handlers.
            await delay(350);
            const click = async (label: string) => {
                read();
                for (const [y, row] of screen.buffer.entries()) {
                    const x = row.findIndex((_, i) => row.slice(i, i + label.length).map(cell => cell.data).join('') === label);
                    if (x >= 0) {
                        await key('\x1b[<0;' + (x + 3) + ';' + (y + 1) + 'M\x1b[<0;' + (x + 3) + ';' + (y + 1) + 'm', 'click ' + label);
                        return;
                    }
                }
                assert.fail('No visible control ' + label);
            };
            const count = previews().length;
            await click(retry);
            await until(() => previews().length > count, 'Retry restarted the Client');
            assert.equal(previews().at(-1)?.draft_sha256, edited.draft_sha256, 'Retry lost the unsaved draft');
            await delay(350);
            await click(close);
            await until(text => !text.includes(title) && !text.includes(retry) && !text.includes(close), 'Close dismissed the pane');
            assert(!records().some(row => row.operation === 'apply'), 'Closing applied the draft');
        } else if (pickerSave || pickerDiscard) {
            if (pickerSave) {
                await verifySettingsOrder(journey);
                await verifyCatalogPaging(journey, matrix.description.catalog.filter(item => item.scope === 'main'), initialColumns, initialRows);
            }
            const marker = (text: string, value: string, label: string) =>
                text.split('\n').some(line => /›\s+\[([x –])\]/u.exec(line)?.[1] === value && line.includes(label));
            const instanceRow = (text: string, value: string, index: 0 | 1, selected: boolean) => {
                const label = `(${index + 1}) ${pickerCopyLabels[index]}`;
                const marker = `[${value}]`;
                return text.split('\n').some(line => {
                    const offset = line.indexOf(label);
                    const prefix = line.slice(0, offset).trimEnd();
                    return offset >= 0 && prefix.endsWith(marker) && prefix.endsWith('› ' + marker) === selected;
                });
            };
            const modelPreview = (text: string, scope: 'main' | 'subagent', enabled: boolean) => {
                const lines = text.split('\n');
                const heading = lines.findIndex(line => /[┌╭]─/u.test(line) && line.includes(draftSample) &&
                    line.includes(t('preview.scope.' + scope, language)));
                if (heading < 0) return false;
                const end = lines.findIndex((line, index) => index > heading && /[└╰]──/u.test(line));
                if (end < 0) return false;
                const rows = lines.slice(heading + 1, end);
                const [label, value] = scope === 'main' ? ['Main/Session', 'claude-opus high'] : ['Explore', 'sonnet-5/high'];
                return rows.some(line => line.includes(label)) && rows.some(line => line.includes(value)) === enabled;
            };
            // Some locales also use the catalog title as the Add shortcut's label.
            const pickerTitle = '─ ' + t('composition.picker', language);
            const instancesTitle = '─ ' + t('composition.picker_instances', language);
            const addedToDraft = t('composition.picker_added', language);
            const enabledInDraft = t('composition.picker_enabled', language);
            const disabledInDraft = t('composition.picker_disabled', language);
            const openCatalogKey = external ? '\x01' : 'a';
            const undoKey = external ? '\x1a' : '\x1f';
            const redoKey = '\x12';
            const format = t(external ? 'ui.drawing.item_format_2' : 'native.ui.client.draw.item_format', language).trim();
            const filter = external ? t('catalog.search.field', language) + ' [' : t('native.ui.client.draw.filter', language);
            const modelCategory = 'Ctrl+F ' + t('catalog.categories.model', language);
            const allCategories = t('catalog.categories.all', language);
            const modelWithEffort = 'model-with-effort';
            const noStaleNotice = (text: string) => ![addedToDraft, enabledInDraft, disabledInDraft].some(message => text.includes(message));
            const editQuery = async (id: string) => {
                await key('/', 'open search');
                await key('\x15', 'clear search');
                await key(id, 'type ' + id);
            };
            for (const scope of ['main', 'subagent'] as const) {
                if (scope === 'subagent') await key(external ? '\t' : '2', 'switch to subagents');
                const configuredTitle = !external && scope === 'subagent'
                    ? t('composition.configured_subagents', language, { state: t('values.on', language) })
                    : t('composition.configured_title', language);
                const catalog = matrix.description.catalog.filter(item => item.scope === scope);
                const categories = ['all', ...new Set(catalog.map(item => item.group))];
                await key('\x06', 'choose a category');
                await until(text => text.includes('› ' + allCategories), 'category choices visible');
                await key('\x1b[H', 'first category');
                for (let i = 0; i < categories.indexOf('model'); i++) await key('\x1b[B', 'next category');
                await key('\r', 'confirm Model category');
                const totals = t('composition.category_counts', language, {
                    configured: 1, unconfigured: catalog.filter(item => item.group === 'model').length - 1,
                });
                await until(text => text.includes(totals), 'configured and unconfigured counts visible');
                const modelLabel = t(`items.${scope}.${modelWithEffort}.label`, language);
                const modelOnlyLabel = t(`items.${scope}.model.label`, language);
                await editQuery(modelWithEffort);
                await key('\x05', 'open the selected format with Ctrl+E directly from search');
                await until(text => text.split('\n').some(line => line.includes(format) && line.includes(modelLabel)), 'the matching item format opened');
                await key('\x07', 'return from format');
                await until(text => text.includes(filter + modelWithEffort) && marker(text, 'x', modelLabel), 'query and selected item retained');

                await editQuery(modelWithEffort);
                if (scope === 'main') {
                    await key('\x1b[B', 'leave the search field with Down');
                    await key(' ', 'toggle the configured model instance with Space');
                } else {
                    await key('\t', 'leave the search field with Tab');
                    await key('\r', 'toggle the configured model instance with Enter');
                }
                await until(text => text.includes(filter + modelWithEffort) && marker(text, ' ', modelLabel), 'configured instance disabled in the draft');
                await key(openCatalogKey, 'open component catalog');
                await until(text => text.includes(pickerTitle) && text.includes(filter + modelWithEffort) &&
                    text.includes(modelCategory) && marker(text, '–', modelLabel), 'inherited search, category and disabled type');
                await key('\r', 'enable the existing instance');
                await until(text => text.includes(enabledInDraft) && marker(text, 'x', modelLabel) && modelPreview(text, scope, true),
                    'the same enabled type and its model sample are visible');
                await key(' ', 'disable the same instance from the catalog');
                await until(text => text.includes(disabledInDraft) && marker(text, '–', modelLabel) && modelPreview(text, scope, false),
                    'the disabled type stays selected and the model leaves the sample');
                const filteredType = (text: string, enabled: boolean) => text.includes(pickerTitle) &&
                    text.includes(filter + modelWithEffort) && text.includes(modelCategory) &&
                    marker(text, enabled ? 'x' : '–', modelLabel) && modelPreview(text, scope, enabled);
                await key(undoKey, 'undo the disabled type without leaving the catalog');
                await until(text => filteredType(text, true) && noStaleNotice(text) &&
                    (scope !== 'main' || text.includes(t('history.counts', language, { undo: 2, redo: 1 }))),
                    'undo restores the same type, filters and model sample');
                capture(scope + '-catalog-undo');
                await key(redoKey, 'redo the disabled type without leaving the catalog');
                await until(text => filteredType(text, false) && noStaleNotice(text), 'redo removes the model from the sample while keeping the same type and filters');
                capture(scope + '-catalog-redo');
                await key('\r', 'enable the same instance again');
                await until(text => text.includes(enabledInDraft) && marker(text, 'x', modelLabel) && modelPreview(text, scope, true),
                    'the enabled type stays selected and the model returns to the sample');
                await editQuery('model');
                await until(text => text.includes(filter + 'model') && marker(text, 'x', modelLabel), 'the enabled type stays selected while typing');
                await key('\x1b[B', 'select the next catalog result directly from search');
                await until(text => marker(text, ' ', modelOnlyLabel), 'first Down selects the unconfigured model');
                await key('\x1b[A', 'return to the original catalog result');
                await until(text => marker(text, 'x', modelLabel), 'Up selects the enabled type again');
                await key('\x15', 'clear the catalog search');
                const modelTypes = catalog.filter(item => item.group === 'model');
                for (const id of ['effort', 'model']) {
                    const label = t(`items.${scope}.${id}.label`, language);
                    await key('\x1b[H', 'first catalog type');
                    const index = modelTypes.findIndex(item => item.id === id);
                    assert.ok(index >= 0, id + ' is missing from the model category');
                    for (let i = 0; i < index; i++) await key('\x1b[B', 'next catalog type');
                    await until(text => marker(text, ' ', label), 'unconfigured ' + id);
                    await key(id === 'effort' ? '\r' : ' ', 'add ' + id + ' to draft');
                    await until(text => text.includes(pickerTitle) && text.includes(addedToDraft) && marker(text, 'x', label),
                        'selected type updated in place');
                    if (id === 'effort') {
                        await key(undoKey, 'undo the first addition in the catalog');
                        await until(text => text.includes(pickerTitle) && marker(text, ' ', label) && noStaleNotice(text),
                            'undo returns the new type to unconfigured');
                        await key(redoKey, 'redo the first addition in the catalog');
                        await until(text => text.includes(pickerTitle) && marker(text, 'x', label) && noStaleNotice(text),
                            'redo restores the new instance');
                        await key(undoKey, 'undo before adding the type again');
                        await until(text => text.includes(pickerTitle) && marker(text, ' ', label), 'the added instance is removed');
                        await key('\r', 'add the same type after undo');
                        await until(text => text.includes(addedToDraft) && marker(text, 'x', label), 'a new edit follows undo');
                        await key(redoKey, 'check that the new edit cleared redo');
                        await until(text => text.includes(pickerTitle) && marker(text, 'x', label) &&
                            text.includes(t('history.no_redo', language)) && noStaleNotice(text),
                            'the new edit cleared redo without duplicating the selected type');
                    }
                }
                await key('\r', 'disable the newly added model');
                await until(text => text.includes(disabledInDraft) && marker(text, '–', modelOnlyLabel), 'the new instance remains configured when disabled');
                await key(' ', 'enable the newly added model again');
                await until(text => text.includes(enabledInDraft) && marker(text, 'x', modelOnlyLabel), 'the new instance can be enabled again');
                await key('\x07', 'return to the configured list');
                await until(text => text.includes(configuredTitle) && text.includes(filter + modelWithEffort) &&
                    text.includes(modelCategory) && !text.includes(pickerTitle), 'configured filters restored');
                await key('\x07', 'clear the configured list filters');
                await until(text => text.includes(allCategories) && !text.includes(filter + modelWithEffort), 'all configured instances visible');

                await editQuery(pickerCopyType);
                await key('\r', 'accept the configured query');
                await key(openCatalogKey, 'open the catalog at the type with two instances');
                await until(text => text.includes(pickerTitle) && text.includes(filter + pickerCopyType) && marker(text, 'x', '(1/2)'),
                    'the selected type has one enabled instance out of two');
                await key('\r', 'open the instance list without a selected target');
                const untouched = (text: string) => text.includes(instancesTitle) &&
                    instanceRow(text, 'x', 0, false) && instanceRow(text, ' ', 1, false);
                await until(untouched, 'both instances are visible with no selection');
                await key('\r ', 'repeat both activation keys before selecting an instance');
                await until(untouched, 'repeated activation leaves the unselected instances unchanged');
                await key('\x1b[H', 'select the first instance');
                await until(text => instanceRow(text, 'x', 0, true), 'the first instance is selected and still enabled');
                await key('\x1b[B', 'select the second instance');
                await until(text => instanceRow(text, ' ', 1, true), 'the second instance is selected and still disabled');
                await key('\r', 'enable the second instance');
                await until(text => text.includes(instancesTitle) && text.includes(enabledInDraft) &&
                    instanceRow(text, 'x', 0, false) && instanceRow(text, 'x', 1, true),
                    'only the second instance changed and kept its selection');
                await key(' ', 'disable the selected second instance again');
                await until(text => text.includes(instancesTitle) && text.includes(disabledInDraft) &&
                    instanceRow(text, 'x', 0, false) && instanceRow(text, ' ', 1, true),
                    'only the selected second instance was disabled');
                const secondInstance = (text: string, enabled: boolean) => text.includes(instancesTitle) &&
                    instanceRow(text, 'x', 0, false) && instanceRow(text, enabled ? 'x' : ' ', 1, true);
                await key(undoKey, 'undo on the selected second instance');
                await until(text => secondInstance(text, true) && noStaleNotice(text), 'undo enables only the selected copy and stays in its instance list');
                capture(scope + '-instance-undo');
                await key(redoKey, 'redo on the selected second instance');
                await until(text => secondInstance(text, false) && noStaleNotice(text), 'redo disables only the selected copy and stays in its instance list');
                capture(scope + '-instance-redo');
                await key(' ', 'enable the selected second instance for readback');
                await until(text => text.includes(enabledInDraft) && instanceRow(text, 'x', 1, true),
                    'the same instance remains selected after enabling');
                await key('\x07', 'return one layer to the catalog');
                await until(text => text.includes(pickerTitle) && !text.includes(instancesTitle) &&
                    text.includes(filter + pickerCopyType) && marker(text, 'x', '(2/2)'), 'catalog selection and query restored with both instances enabled');
                await key('\x07', 'return to the configured instances');
                await until(text => text.includes(configuredTitle) && !text.includes(pickerTitle) &&
                    text.includes(filter + pickerCopyType) && marker(text, 'x', pickerCopyLabels[1]),
                    'the last toggled instance is selected in the configured list');
            }
            assert.deepEqual(pickerPreferences(), beforePicker, 'Catalog and settings navigation must preserve configuration files and modes');
            assert.equal(applyRequests(), 0, 'Activating configured or catalog rows applied the draft');
            await until(text => text.includes(draftSample), 'draft sample identified before save');
            capture('after');
            if (pickerSave) {
                if (external) {
                    await key('\x13', 'save with external Ctrl+S');
                    await p.exited();
                } else {
                    await key('s', 'save with Native S');
                    await until(text => completed('apply') && text.includes(title) && !text.includes(title + ' *'), 'saved draft visible');
                }
                assert.equal(applyRequests(), 1, 'Explicit save must apply the draft exactly once');
                const saved = JSON.parse(fs.readFileSync(displayPath, 'utf8')) as Draft['display'];
                for (const scope of ['main', 'subagent'] as const) {
                    const instances = scope === 'main' ? saved.instances : saved.subagents.instances;
                    const baseline = scope === 'main' ? draft.display.instances : draft.display.subagents.instances;
                    const expectedCopies = baseline.filter(item => item.type_id === pickerCopyType)
                        .map(item => item.id === pickerCopyId ? { ...item, enabled: true } : item);
                    assert.deepEqual(instances.filter(item => item.type_id === pickerCopyType), expectedCopies,
                        'Saving must preserve both instance identities, order and options');
                    const anchor = instances.findIndex(item => item.id === 'model-with-effort');
                    assert.ok(anchor >= 0);
                    assert.deepEqual(instances.slice(anchor, anchor + 3).map(item => item.type_id), ['model-with-effort', 'effort', 'model']);
                    const listing = JSON.parse(command(installed.node, [shim, 'config', '--config-dir', config,
                        ...(scope === 'subagent' ? ['subagents'] : []), 'list-items', '--json'], environment));
                    for (const id of ['model-with-effort', 'effort', 'model']) {
                        const row = listing.find((item: { id: string }) => item.id === id);
                        assert.equal(row?.enabled, true);
                        assert.equal(row?.instance_ids.length, 1);
                    }
                    const copies = listing.find((item: { id: string }) => item.id === pickerCopyType);
                    assert.deepEqual(copies?.instance_ids, [pickerCopyType, pickerCopyId]);
                    assert.deepEqual(copies?.enabled_instance_ids, [pickerCopyType, pickerCopyId]);
                }
            }
        } else if(action==='draft-history') {
            await key(external?'\x04':'d','one logical copy');await until(text=>text.includes('Configure Status Line *'),'copy retained');
            await key(external?'\x1a':'\x1f',external?'undo copy (Ctrl+Z)':'undo copy (Ctrl+_)');await until(text=>text.includes('Configure Status Line')&&!text.includes('Configure Status Line *'),'undo restored baseline');
            await key('\x12','redo copy');await until(text=>text.includes('Configure Status Line *'),'redo restored draft');
            await key('\x14','review changes');await until(text=>text.includes('Changes and history'),'history visible');
            await key('c','compare current file');await until(text=>text.includes('Baseline → current file'),'current revision compared');
            await key('\t','replacement comparison');capture('after');await key('e','export retained draft');await key('\x15','clear export path');
            const exportPath=join(directory,'retained-draft.json');await key(exportPath,'literal export path');await key('\r','export draft');await until(()=>fs.existsSync(exportPath),'draft export exists');assert(JSON.parse(fs.readFileSync(exportPath,'utf8')).draft.display.instances.length===draft.display.instances.length+1);
            await key('u','history page undo');await key('r','history page redo');await key('u','history page undo again');
            await key('q','return from review');await until(text=>text.includes('Configure Status Line')&&!text.includes('Configure Status Line *'),'original draft restored');
        } else if(action==='alignment-repair') {
            await key(external?'\x18':'x','delete referenced primary');await until(text=>text.includes('Review structural edit'),'repair proposal visible');capture('after');
            await key('a','accept atomic structural repair');await until(text=>text.includes('Configure Status Line *'),'structural edit retained');await key(external?'\x1a':'\x1f','undo complete repair');await until(text=>text.includes('Configure Status Line')&&!text.includes('Configure Status Line *'),'structure and references restored');
        } else if(action==='style-reuse') {
            await key('\x05','destination details');await key('\x1b[H','first detail');
            for(let i=0;i<15&&!read().split('\n').some(line=>line.includes('›')&&line.includes('Copy / paste visual style'));i++)await key('\x1b[B','find visual reuse');
            await key('\r','choose style source');await key('\x1b[B\r','portable style file');await key('\x15','clear source path');await key(importPath,'literal style path');await key('\r','read style file');
            await key('\x1b[B\r','source component');await key('\x1b[F\r','review selected visual fields');await until(text=>text.includes('Candidate only'),'style candidate visible');capture('after');
            await key('a','accept visual fields');await until(text=>text.includes('Applied to draft'),'style applied');await key('q','close reuse');await key('\x07','leave destination details');await key(external?'\x1a':'\x1f','undo style paste');await until(text=>text.includes('Configure Status Line')&&!text.includes('Configure Status Line *'),'original style restored');
        } else if(action==='group-reuse') {
            await key(external?'\t\t\t':'4','settings');await key('\x1b[H','first setting');
            for(let i=0;i<90&&!read().split('\n').some(line=>line.includes('›')&&line.includes('Reuse complete groups'));i++)await key('\x1b[B','find group reuse');
            await key('\r\r','select current source');await key('\x1b[B ','select first whole group');await key('\x1b[F\r','review dependencies');await until(text=>text.includes('Outside references require'),'outside references explicit');
            await key('x','expand reference closure');await key('\t','inspect mapped identities');capture('after');await key('a','accept complete group closure');await until(text=>text.includes('Applied to draft'),'groups accepted');
            await key('q','return from group reuse');await key(external?'\x1a':'\x1f','undo whole import');await until(text=>text.includes('Configure Status Line')&&!text.includes('Configure Status Line *'),'groups and rows restored');
        } else if(['version-status','package-cleanup','external-task'].includes(action)) {
            await key(external?'\x04':'d','unsaved copy');
            await key(external?'\t\t\t':'4','settings');await key('\x1b[H','first setting');
            const label=action==='external-task'?'Task details':'Version and installation';
            for(let i=0;i<90&&!read().split('\n').some(line=>line.includes('›')&&line.includes(label));i++)await key('\x1b[B','select read-only entry');
            await until(text=>text.split('\n').some(line=>line.includes('›')&&line.includes(label)),'read-only entry selected');
            await key('\r','open read-only view');
            if(action==='external-task'){
                const elapsed = t('task.overview.elapsed', language, { value: '2.0s' });
                const lifecycleFile = snapshot(taskEvidence.path);
                await key('task-pty\r', 'read explicit task');
                await until(text => text.includes('captured-task') && text.includes(elapsed), 'task and total time visible');
                await key('/agent-alpha\r', 'search subagents');
                await key('e', 'open the selected subagent sources');
                await until(text => text.includes(t('task.sources.agent_title', language)) && text.includes('task_store'),
                    'the subagent sources show the original record');
                await key('r', 'refresh while viewing sources');
                await until(text => text.includes(t('task.sources.agent_title', language)) && text.includes('agent-alpha'),
                    'refresh retained the subagent sources');
                capture('after');
                await key('e', 'return to the task overview');
                await until(text => text.includes(elapsed), 'read-only overview restored');
                await key('q', 'return to editor');
                assert.deepEqual(snapshot(taskEvidence.path), lifecycleFile);
            } else {
                await until(text=>text.includes('Local status'),'local status boundary visible');
                const installationGroup = '─ ' + t('package.ui.installation_actions', 'en') + ' ─';
                await until(text => text.includes(installationGroup), 'installation actions are separated by a group divider');
                const selected = (text: string, label: string) => text.split('\n').some(line => line.includes('›') && line.includes(label));
                const select = async (label: string) => {
                    await key('\x1b[H', 'first row');
                    for (let i = 0; i < 36 && !selected(read(), label); i++) await key('\x1b[B', 'seek ' + label);
                    await until(text => selected(text, label), label + ' selected');
                };
                const resize = (nextColumns: number, nextRows: number) => {
                    columns = nextColumns;
                    rows = nextRows;
                    offset = p.captured().length;
                    screen = new Capture(columns, rows);
                    p.resize(columns, rows);
                };
                const installation = t('package.ui.installation_details', 'en');
                const history = t('package.ui.history_title', 'en');
                await select(installation);
                await key('\r', 'open installation details');
                await until(text => selected(text, 'Enter edit · Prefix:'), 'editable prefix identified');
                // Select an owned temporary prefix to exercise local reads without depending on the real installation.
                await key('\r\x15', 'edit and clear the prefix');
                await key(project, 'type a literal prefix containing spaces and Unicode');
                await key('\r', 'inspect the selected prefix');
                await until(text => selected(text, 'Enter edit · Prefix:'), 'prefix selection restored after reading');
                await key('q', 'return from installation details');
                await until(text => selected(text, installation), 'installation details restored');
                if (action === 'package-cleanup') {
                    await select(history);
                    await key('\r', 'open recovery and history');
                    const cleanup = t('package.ui.cleanup_review', 'en');
                    await select(cleanup);
                    await key('\r', 'review local cleanup');
                    await until(text => text.includes(t('package.ui.cleanup_notice', 'en').slice(0, 32)), 'cleanup read completed');
                    capture('after');
                    await key(external ? '\x1b' : 'q', 'return from cleanup');
                    await until(text => selected(text, cleanup), 'cleanup entry restored');
                    await key('q', 'return from history');
                    await until(text => selected(text, history), 'history entry restored');
                } else {
                    await select('Enter choose · Channel:');
                    const versionGroup = '─ ' + t('package.ui.version_options', 'en') + ' ─';
                    await until(text => text.includes(versionGroup), 'version options are separated by a group divider after specifying a prefix');
                    await key('\r', 'open channel choices');
                    await until(text => text.includes('latest') && text.includes('beta') &&
                        selected(text, 'Use installation channel'), 'all available channels and the current value visible');
                    await key('\x1b[F\r', 'select beta');
                    await until(text => selected(text, 'Channel: beta'), 'channel selection restored after choosing beta');
                    await key('\r\x1b[H', 'reopen channel choices and highlight the inherited value');
                    if (external) {
                        resize(64, 18);
                        await until(text => selected(text, 'Use installation channel'), 'channel chooser available at 64×18');
                        capture('compact');
                    }
                    await key(external ? '\x1b' : '\x07', 'cancel the pending channel choice');
                    await until(text => selected(text, 'Channel: beta'), 'cancel preserves beta and restores the channel row');
                    capture('after');
                    if (external) {
                        resize(initialColumns, initialRows);
                        await until(text => selected(text, 'Channel: beta'), 'channel selection retained after resize');
                    }
                }
                await key('q', 'return to the selected Settings row');
                await until(text => selected(text, label), 'settings row restored');
                assert(!records().some(row => ['package_review_start', 'package_execute_start', 'package_cleanup_apply'].includes(row.operation)),
                    'Browsing started a review or requested a package change');
            }
            await until(text=>text.includes('Configure Status Line *'),'unsaved draft retained');
        } else if(action==='live-command'){
            const jobs=()=>{const folder=rolePath(config, 'source-jobs');return fs.existsSync(folder)?fs.readdirSync(folder).filter(name=>name.endsWith('.json')).map(name=>JSON.parse(fs.readFileSync(join(folder,name),'utf8'))).filter(job=>job.source_id==='pty-command'):[];};
            await until(()=>jobs().some(job=>job.state==='completed'),'actual runtime lease dispatched the controlled command',25000);
            const observed=jobs();assert.equal(observed.length,1);assert.equal(observed[0].result.summary,'live-session-command');assert.equal(observed[0].result.exit_code,0);assert.equal(typeof observed[0].context.session,'string');
            await key('\x19','show controlled source');
            await until(text => text.includes('Controlled active-session command'), 'controlled source visible');
            await openChoice(journey, 'Controlled active-session command');
            await openChoice(journey, t('sources.diagnose', language));
            await until(() => completed('source_inspect'), 'saved controlled result read');
            assert(records().some(row => row.operation === 'source_inspect' && row.phase === 'complete' && row.source_value === 'live-session-command'));
            capture('after');
            await key('\x07', 'return to controlled source actions');
            await key('\x07', 'return to source library');
            await key('\x07', 'return to retained editor');
        } else if(nativeTask){
            const selected = () => {
                read();
                return screen.buffer.filter(line => line.some(cell => cell.data === '›'))
                    .map(line => line.map(cell => cell.data).join('').trim()).join('\n');
            };
            const clickText = async (text: string) => {
                read();
                for (const [y,row] of screen.buffer.entries()) {
                    const x = row.findIndex((_, i) => row.slice(i,i + text.length).map(cell => cell.data).join('') === text);
                    if (x >= 0) {
                        await key(`\x1b[<0;${x + 1};${y + 1}M\x1b[<0;${x + 1};${y + 1}m`, 'click visible report row ' + text);
                        return;
                    }
                }
                assert.fail('No visible report row contains ' + text);
            };
            await taskInputJourney(config, { key, read, until, selected, capture, clickText, resize: journey.resize,
                reads: () => records().filter(row => row.operation === 'task_details' && row.phase === 'complete').length,
                readRequests: () => journey.requestCount('task_details') }, compactTask);
        } else if(action==='colors') {
            await key(external?'\t\t\t':'4','settings');await key('\x1b[H','first setting');
            for(let i=0;i<80&&!/›.*Statusline theme/u.test(read());i++)await key('\x1b[B','find theme');
            await until(text=>/›.*Statusline theme/u.test(text),'theme selected');await key('\r','open color selector');
            await until(text=>text.includes('Colors and gradients'),'color selector visible');
            await key('\x1b[B'.repeat(4)+'\r','preview ocean theme');await until(text=>text.includes('Ocean'),'new theme candidate visible');capture('after');await key('\x07','cancel candidate');
        } else if(action==='scenarios') {
            await key('\x16','warning sample');await until(text=>text.includes('Warning'),'sample identity visible');
            await key('\x17','40-column sample');await until(text=>text.includes('40c'),'sample width visible');capture('after');
        } else if(action==='diagnose-file') {
            await key('\x0c','open file diagnosis');await until(text=>text.includes('Diagnose input file'),'file form visible');
            await key('\r','edit file path');await key(diagnosticPath,'insert explicit input path');await key('\r','accept path');
            await key('\x1b[B'.repeat(4)+'\r','diagnose input only');await until(text=>(external||completed('diagnose_file'))&&text.includes('File diagnosis output')&&text.includes('File-input-model')&&text.includes('Evidence: supplied input only'),'file result visible');capture('after');
            await key('\x07','back to form');await key('\x07','back to retained editor');
        } else if (action === 'shortcut-modifiers') {
            await shortcutModifierJourney(journey);
        } else if (action === 'shortcut-scopes') {
            await scopedShortcutJourney(journey, (label, scenario) => runExternal(label, (tty, wait, _resize, view) => scenario({
                ...view, external: true, language,
                async key(bytes, step) { tty.send(bytes); steps.push({ name: label + ': ' + step, elapsed_ms: Date.now() - start }); },
                async until(predicate, step) { await wait(step, predicate); },
            })));
        } else if (action === 'shortcut-conflict') {
            await narrowShortcutConflictJourney(journey);
        } else if (action === 'editor-shortcuts') {
            const preference = shortcutPath, languageBytes = fs.readFileSync(rolePath(config, 'ui-language'));
            const settingsPath = join(config, 'settings.json');
            const settingsBytes = fs.readFileSync(settingsPath), settingsMode = fs.statSync(settingsPath).mode;
            const firstItem = 'model-with-effort', firstLabel = t('items.main.model-with-effort.label', language);
            const terminalFilter = t('catalog.search.field', language) + ' [';
            const catalogTitle = t('composition.picker', language);
            const emptyQuery = 'zz-pty-search-no-match';
            const emptyHelp = t('catalog.search.confirm_catalog', language, { enter: 'Tab', key: searchRemaps['add-item'] });
            const shortcutSetting = t('settings.keyboard-shortcuts', language);
            const formatOpened = (text: string, external: boolean) => {
                const format = t(external ? 'ui.drawing.item_format_2' : 'native.ui.client.draw.item_format', language).trim();
                return text.split('\n').some(line => line.includes(format) && line.includes(firstLabel));
            };
            assert.ok(legacyShortcuts);
            const { bytes: legacy, mode: preferenceMode } = legacyShortcuts;
            const openNativeSettings = async () => {
                await key('4', 'open native Settings');
                await key('\x1b[F', 'start at last setting');
                for (let i = 0; i < 16 && !journey.selected(shortcutSetting); i++) await key('\x1b[A', 'find shortcut setting');
                await until(() => journey.selected(shortcutSetting), 'native shortcut setting identifies the in-panel save');
                await key('\r', 'open native shortcut list');
                await until(text => /›.*Save display/u.test(text), 'native save binding selected');
            };
            await openNativeSettings();
            await until(text => text.includes('Skipped unavailable or conflicting keys'), 'incompatible legacy shortcuts reported');
            await until(text => text.includes('/ filter') && text.includes('Tab to actions'), 'native shortcut help visible');
            assertShortcutHelp(screen);
            capture('native-shortcut-help');
            await key('/', 'open shortcut filter');
            await key('save display', 'filter shortcut actions');
            await key('\r', 'accept shortcut filter');
            await until(text => text.includes('Filter save display') && /›.*Save display/u.test(text), 'filtered save action remains selected');
            await key('\r', 'capture save binding');
            await until(text => text.includes('New key for Save display') && text.includes('Claude reserves Ctrl+D, Ctrl+X, Ctrl+Z'), 'native recorder shows host restrictions');
            await key('z', 'stage Z for save');
            assert.deepEqual(fs.readFileSync(preference), legacy);
            assert.equal(fs.statSync(preference).mode, preferenceMode);
            await key('\t\r', 'save shortcut changes');
            await until(text => text.includes('Keyboard shortcuts saved'), 'native shortcut save confirmed');
            assert.deepEqual(JSON.parse(fs.readFileSync(preference, 'utf8')).bindings, { close: 'M', save: 'Z', search: 'Y', ...searchRemaps });
            const backupRoot = rolePath(config, 'backups');
            const shortcutBackup = fs.readdirSync(backupRoot).find(name => name.includes('editor-shortcuts'));
            assert.ok(shortcutBackup);
            assert.deepEqual(fs.readFileSync(join(backupRoot, shortcutBackup, EDITOR_SHORTCUTS_FILENAME + '.before')), legacy);
            assert.deepEqual(fs.readFileSync(displayPath), before);
            assert.equal(fs.statSync(displayPath).mode, beforeMode);
            capture('native-custom');
            await key('\x071', 'return to main editor');
            await until(text => /\bZ +save\b/u.test(text), 'native footer shows Z');
            await key('y', 'use remapped native search');
            await key('z', 'type the bound save key in search');
            const filterLabel = t('native.ui.client.draw.filter', language);
            const inverse = (normal: Cell) => {
                const [foreground, background] = cellColors(normal);
                return (cell: Cell) => {
                    const [fg, bg] = cellColors(cell);
                    return foreground !== background && bg === foreground && (cell.data === ' ' || fg === background);
                };
            };
            await until(() => screen.buffer.some(row => {
                const filter = cellColumn(row, filterLabel + 'z');
                const x = filter + displayWidth(filterLabel);
                return filter >= 0 && showsInputCaret(row, x, 'z', 'z', inverse(row[x]!));
            }), 'native search treats Z as input with a caret on the trailing blank');
            const y = screen.buffer.findIndex(row => cellColumn(row, filterLabel + 'z') >= 0);
            const x = cellColumn(screen.buffer[y]!, filterLabel) + displayWidth(filterLabel);
            const marked = inverse(screen.buffer[y]![x]!);
            await key('\x1b[D', 'move the native caret to the first letter');
            await until(() => showsInputCaret(screen.buffer[y]!, x, 'z', '', marked), 'native caret overlays Z without moving it');
            await key('a', 'insert before the native caret');
            await until(() => showsInputCaret(screen.buffer[y]!, x, 'az', 'a', marked), 'native insertion keeps both letters adjacent and marks Z');
            capture('native-search-caret');
            await key('\x1b[F', 'move the native caret to the end');
            await until(() => showsInputCaret(screen.buffer[y]!, x, 'az', 'az', marked), 'native caret moves to the blank after the same letters');
            capture('native-search-caret-end');
            assert.equal(records().filter(row => row.operation === 'apply').length, 0);
            await key('\x07', 'cancel native search');
            await key('y', 'reopen the remapped native search');
            await key(firstItem, 'filter to the model component');
            await key('\x06', 'open item format from search with the remapped Ctrl+F');
            await until(text => formatOpened(text, false), 'native format opened without Enter');
            await key('\x07', 'return from the native format');
            await until(text => text.includes(filterLabel + firstItem), 'native format retained the query');
            await key('y', 'edit the retained native query');
            await key('\x15', 'clear the retained native query');
            await key(emptyQuery, 'type a query with no results');
            await until(text => text.includes(emptyHelp), 'native empty-result help names Tab and the remapped catalog key');
            await key('\t', 'return focus to the empty native list');
            await key('\x05', 'open the remapped native catalog with Ctrl+E');
            await until(text => text.includes(catalogTitle) && text.includes(filterLabel + emptyQuery), 'native catalog inherited the unmatched query');
            await key('\x07', 'return to the native configured list');
            await until(text => text.includes(filterLabel + emptyQuery) && !text.includes(catalogTitle), 'native configured list retained the unmatched query');
            await key('\x07', 'clear the native query');
            await key('s', 'try previous native save key');
            assert.equal(records().filter(row => row.operation === 'apply').length, 0);
            await key('z', 'use new native save key');
            await until(() => completed('apply'), 'native saves through Z');
            assert.deepEqual(fs.readFileSync(displayPath), before, 'Clean native save changed the display');

            const customSave = 'Z ' + t('ui.hints.save_and_exit', 'en');
            const customClose = 'M/Esc ' + t('ui.hints.close', 'en');
            const toggleHint = 'Enter/Space ' + t('ui.hints.toggle', 'en');
            const appliesBeforeCustom = applyRequests();
            await runExternal('terminal-custom', async (tty, wait) => {
                await wait(customSave);
                await wait('the remapped Search key is shown beside the terminal search field', text => text.split('\n').some(line =>
                    line.includes(terminalFilter) && line.includes('Y ' + t('ui.hints.search', language))));
                await wait(customClose);
                tty.send('yz');
                await wait('terminal search treats Z as input with a caret on the trailing blank', (_text, screen) => screen.buffer.some(row => {
                    const start = cellColumn(row, terminalFilter + 'z');
                    return start >= 0 && showsInputCaret(row, start + displayWidth(terminalFilter), 'z', 'z', cell => cell.reverse);
                }));
                assert.deepEqual(fs.readFileSync(displayPath), before);
                tty.send('\x1b');
                await wait(toggleHint);
                tty.send('y' + firstItem + '\x06');
                await wait('terminal format opened from search with remapped Ctrl+F', text => formatOpened(text, true));
                tty.send('\x07');
                await wait(terminalFilter + firstItem + ']');
                tty.send('y\x15' + emptyQuery);
                await wait(emptyHelp);
                tty.send('\t\x05');
                await wait('terminal catalog inherited the unmatched query after Tab and remapped Ctrl+E', text =>
                    text.includes(catalogTitle) && text.includes(terminalFilter + emptyQuery + ']'));
                tty.send('\x07');
                await wait('terminal configured list retained the unmatched query', text =>
                    text.includes(terminalFilter + emptyQuery + ']') && !text.includes(catalogTitle));
                tty.send('\x07');
                await wait(toggleHint);
                tty.send('\r');
                await wait('Configure Status Line *');
                await wait('› [ ]');
                tty.send('\x1b');
                await wait('› ' + t('ui.exit.keep', 'en'));
                tty.send('\r');
                await wait('Configure Status Line *');
                tty.send('\x13');
                await delay(350);
                assert.equal(tty.child.exitCode, null);
                assert.equal(applyRequests(), appliesBeforeCustom);
                assert.deepEqual(fs.readFileSync(displayPath), before);
                assert.equal(fs.statSync(displayPath).mode, beforeMode);
                tty.send('z');
            });
            assert.equal(applyRequests(), appliesBeforeCustom + 1);
            assert.equal(JSON.parse(fs.readFileSync(displayPath, 'utf8')).instances[0].enabled, false);
            const savedDisplay = fs.readFileSync(displayPath);
            const savedMode = fs.statSync(displayPath).mode;
            await runExternal('terminal-escape', async (tty, wait) => {
                await wait(customClose);
                tty.send('\x1b');
            });
            await runExternal('terminal-restore', async (tty, wait, resize) => {
                await wait(customSave);
                tty.send('\t\t\t\x1b[F\r');
                await wait('/ filter');
                const help = new Capture(120, 30);
                help.feed(tty.captured());
                assertShortcutHelp(help);
                resize(32, 12);
                await wait('save row and two column headings survive a resize to 32×12', text =>
                    /OPTION +ACTIVE KEY/u.test(text) && /› Save display +Z/u.test(text) &&
                    ['[Save]', '[Defaults]', '[Reload]', 'Tab to actions'].every(value => text.includes(value)));
                tty.send('\t\x1b[C');
                await wait('compact Restore defaults button has focus', text => text.includes('›[Defaults]') && text.includes('Tab to list'));
                resize(120, 30);
                await wait('button focus and three column headings survive widening', text =>
                    /OPTION +ACTIVE KEY +DEFAULT KEY/u.test(text) && text.includes('›[Restore all defaults]') && text.includes('Tab to list'));
                tty.send('\r\x1b[A\r');
                await wait('Keyboard shortcuts saved');
                assert.equal(fs.existsSync(preference), false);
                tty.send('\x07\x1b');
            });
            await openNativeSettings();
            await key('\t\x1b[B\x1b[B\r', 'read saved defaults in the open native pane');
            await until(text => text.includes('Read the saved shortcuts'), 'native loaded restored defaults');
            await key('\x071', 'restore normal editor focus');
            await until(text => /\bS +save\b/u.test(text) && !/\bZ +save\b/u.test(text), 'native shows the preset save key');
            assert.deepEqual(fs.readFileSync(displayPath), savedDisplay);
            assert.equal(fs.statSync(displayPath).mode, savedMode);
            capture('after');

            const appliesBeforeDefault = applyRequests();
            await runExternal('terminal-default', async (tty, wait) => {
                await wait('Ctrl+S ' + t('ui.hints.save_and_exit', 'en'));
                await wait(toggleHint);
                await wait('› [ ]');
                tty.send(firstItem);
                await wait(terminalFilter + firstItem + ']');
                tty.send('\r');
                await wait('Configure Status Line *');
                await wait('› [x]');
                tty.send('\x14');
                await wait(t('history.counts', 'en', { undo: 1, redo: 0 }));
                tty.send('q');
                await wait(toggleHint);
                assert.equal(applyRequests(), appliesBeforeDefault);
                assert.deepEqual(fs.readFileSync(displayPath), savedDisplay);
                assert.equal(fs.statSync(displayPath).mode, savedMode);
                tty.send('\x13');
            });
            assert.equal(applyRequests(), appliesBeforeDefault + 1);
            const expected = JSON.parse(savedDisplay.toString('utf8')) as Draft['display'];
            expected.instances[0]!.enabled = true;
            const committedDisplay = fs.readFileSync(displayPath);
            assert.deepEqual(JSON.parse(committedDisplay.toString('utf8')), expected);
            await runExternal('terminal-default-reopened', async (tty, wait) => {
                await wait(toggleHint);
                await wait('› [x]');
                tty.send('\x1b');
            });
            assert.deepEqual(fs.readFileSync(displayPath), committedDisplay);
            assert.equal(applyRequests(), appliesBeforeDefault + 1);
            assert.deepEqual(fs.readFileSync(settingsPath), settingsBytes);
            assert.equal(fs.statSync(settingsPath).mode, settingsMode);

            const expectedSettings = JSON.parse(settingsBytes.toString('utf8'));
            const previousRefresh = String(expectedSettings.statusLine.refreshInterval ?? 'event');
            const refreshSeconds = previousRefresh === '37' ? '42' : '37';
            const refreshLabel = t('settings.refresh_interval', 'en');
            const refreshRow = '› ' + refreshLabel + ':';
            const enterEdit = 'Enter ' + t('ui.hints.edit', 'en');
            const enterAccept = 'Enter ' + t('ui.hints.accept', 'en');
            const selectRefresh = async (tty: ReturnType<typeof openPty>, wait: ExternalWait) => {
                const selected = (screen: string) => /^│ › (.*?)(?::|…)/mu.exec(screen)?.[1];
                tty.send('\t\t\t\x1b[H');
                let frame = await wait('› ' + t('settings.colors', 'en') + ':');
                for (let i = 0; i < 32 && selected(frame) !== refreshLabel; i++) {
                    const previous = selected(frame);
                    assert.ok(previous, 'Settings has no selected field');
                    tty.send('\x1b[B');
                    frame = await wait('advance from ' + previous, text => !!selected(text) && selected(text) !== previous);
                }
                await wait(refreshRow);
            };
            const waitForRefresh = (wait: ExternalWait, value: string, editing = false) => wait(
                refreshLabel + ' = ' + value + (editing ? ' (editing)' : ''), (_text, screen) => screen.buffer.some(row => {
                    const label = cellColumn(row, refreshRow);
                    if (label < 0) return false;
                    const afterLabel = label + displayWidth(refreshRow);
                    const start = row.findIndex((cell, column) => column >= afterLabel && cell.data !== ' ');
                    if (start < 0 || row.slice(start).map(cell => cell.data).join('').split('│')[0]?.trim() !== value) return false;
                    if (editing) return showsInputCaret(row, start, value, value, cell => cell.reverse);
                    const end = start + displayWidth(value);
                    return row.slice(start, end).every(cell => cell.reverse) &&
                        row[end]?.data === ' ' && row[end]?.reverse === false;
                }));
            const appliesBeforeSettings = applyRequests(), committedDisplayMode = fs.statSync(displayPath).mode;
            const assertRefreshReadOnly = () => {
                assert.equal(applyRequests(), appliesBeforeSettings);
                assert.deepEqual(fs.readFileSync(settingsPath), settingsBytes);
                assert.equal(fs.statSync(settingsPath).mode, settingsMode);
                assert.deepEqual(fs.readFileSync(displayPath), committedDisplay);
                assert.equal(fs.statSync(displayPath).mode, committedDisplayMode);
            };
            await runExternal('terminal-refresh', async (tty, wait) => {
                await selectRefresh(tty, wait);
                await wait('E ' + t('shortcuts.action.event-refresh', 'en'));
                await wait(enterEdit);
                tty.send('\r');
                await waitForRefresh(wait, previousRefresh, true);
                await wait(enterAccept);
                tty.send('\x153601\r');
                await waitForRefresh(wait, '3601', true);
                await wait(t('native.numeric.event', 'en', { minimum: 1, maximum: 3600 }));
                assertRefreshReadOnly();
                tty.send('\x07');
                await waitForRefresh(wait, previousRefresh);
                await wait(enterEdit);

                const acceptRefresh = async (value: string) => {
                    tty.send('\r');
                    await wait(enterAccept);
                    tty.send('\x15' + value);
                    await waitForRefresh(wait, value, true);
                    tty.send('\r');
                    await waitForRefresh(wait, value);
                    await wait(enterEdit);
                    assertRefreshReadOnly();
                };
                await acceptRefresh(refreshSeconds);
                tty.send('e');
                await waitForRefresh(wait, 'event');
                assertRefreshReadOnly();
                await acceptRefresh(refreshSeconds);
                await acceptRefresh('event');
                await acceptRefresh(refreshSeconds);
                await wait('Ctrl+S ' + t('ui.hints.save_and_exit', 'en'));
                tty.send('\x13');
            });
            assert.equal(applyRequests(), appliesBeforeSettings + 1);
            expectedSettings.statusLine.refreshInterval = Number(refreshSeconds);
            const savedSettings = fs.readFileSync(settingsPath), savedSettingsMode = fs.statSync(settingsPath).mode;
            assert.deepEqual(JSON.parse(savedSettings.toString('utf8')), expectedSettings);
            await runExternal('terminal-refresh-reopened', async (tty, wait) => {
                await selectRefresh(tty, wait);
                await waitForRefresh(wait, refreshSeconds);
                tty.send('\x1b');
            });
            assert.equal(applyRequests(), appliesBeforeSettings + 1);
            assert.deepEqual(fs.readFileSync(settingsPath), savedSettings);
            assert.equal(fs.statSync(settingsPath).mode, savedSettingsMode);
            assert.deepEqual(fs.readFileSync(displayPath), committedDisplay);
            assert.equal(fs.statSync(displayPath).mode, committedDisplayMode);
            assert.deepEqual(fs.readFileSync(rolePath(config, 'ui-language')), languageBytes);

            const labelPresets = ['inherit', 'legacy', 'short', 'off'];
            const formatted = JSON.parse(committedDisplay.toString('utf8')) as Draft['display'];
            const item = formatted.instances[0]!.options;
            const preset = labelPresets[(labelPresets.indexOf(item.formatting.labels ?? 'inherit') + 1) % labelPresets.length]!;
            const customLabel = 'PTY custom label';
            await runExternal('terminal-item-format', async (tty, wait) => {
                await wait(toggleHint);
                tty.send('\x05');
                const form = await wait('› Custom label:');
                const fields = ['Label preset:', 'Custom label:', 'Icon preset:', 'Custom icon:'];
                const indexes = fields.map(field => form.indexOf(field));
                assert.ok(indexes.every((position, index) => position > (indexes[index - 1] ?? -1)));
                tty.send('\x1b[A\x1b[C');
                await wait('←→/Enter switch preset');
                tty.send('\x1b[B\r\x15' + customLabel + '\r');
                await wait('custom label in sample preview', text => text.slice(text.lastIndexOf(t('preview.subject.draft', 'en'))).includes(customLabel));
                assert.deepEqual(fs.readFileSync(displayPath), committedDisplay);
                tty.send('\x13');
            });
            item.label = customLabel;
            if (preset === 'inherit') delete item.formatting.labels;
            else item.formatting.labels = preset;
            assert.deepEqual(JSON.parse(fs.readFileSync(displayPath, 'utf8')), formatted);
            await runExternal('terminal-item-format-reopened', async (tty, wait) => {
                await wait(toggleHint);
                tty.send('\x05');
                await wait('saved custom label and preset visible', text => text.split('\n').some(line => line.includes('Custom label:') && line.includes(customLabel)) &&
                    text.split('\n').some(line => line.includes('Label preset:') && line.includes(preset)));
                tty.send('\x07');
                await wait(toggleHint);
                tty.send('\x1b');
            });
            assert.deepEqual(fs.readFileSync(settingsPath), savedSettings);
        } else if (action === 'shortcut-preset') {
            await openPresetSettings(journey);
            await until(text => text.includes(t('quick.title', 'en')) && completed('preset'), 'the default preset is ready');
            await key('\r', 'review the highlighted preset');
            await until(() => journey.selected(t('quick.fine_tune', 'en')), 'the draft action is selected');
            await key('\r', 'put the preset in the draft');
            const notice = t('preset.staged', 'en', { save: 'Q', preset: t('presets.daily-development', 'en') });
            await until(text => text.includes(notice) && text.includes('Configure Status Line *') && completed('preset'), 'dirty preset shows the current Q save key');
            assert.equal(applyRequests(), 0);
            capture('remapped-preset');
        } else if (action === 'quick') {
            await key('\x10', 'quick setup'); await until(text => text.includes(t('quick.title', 'en')) && text.includes(t('quick.scenario', 'en')), 'quick setup visible');
            await key('a', 'adjust the highlighted preset');
            await until(text => text.includes(t('fields.global.theme.label', 'en')), 'candidate appearance visible');
            capture('after');
            await key(external ? '\x1b' : '\x07', 'cancel quick setup');
        } else if (action === 'import') {
            await key(external ? '\t\t\t' : '4', 'settings');
            await selectSetting(journey, t('settings.import-file', language));
            await key('\r', 'edit import path'); await key('\x15', 'clear path'); await key(importPath, 'insert literal path'); await key('\r', 'review import');
            await until(text => /no (changes|differences)/iu.test(text), 'identical import review visible'); capture('after');
            await key('\x07', 'cancel import');
        } else if (action === 'profiles' || action === 'profile-actions') {
            await key('\x0f', 'profile library'); await until(text => text.includes('Capacity profile 0'), 'profile list visible');
            if (action === 'profile-actions') { await key('\x1b[B', 'select profile'); await key('\r', 'profile actions'); await until(text => text.includes('Edit') || text.includes('Activate'), 'profile actions visible'); }
            capture('after');
            await key(external ? '\x1b' : '\x07', 'cancel profile page');
            if (action === 'profile-actions') await key(external ? '\x1b' : '\x07', 'cancel library');
        } else if (['sources','source-review','source-inspect','source-bindings'].includes(action)) {
            await key('\x19', 'source library'); await until(text => text.includes('Local sample 0'), 'source list visible');
            if (action === 'source-review' || action === 'source-inspect') {
                await openChoice(journey, 'Local sample 0');
                if (action === 'source-review') {
                    await openChoice(journey, t('sources.review', language));
                    await until(text => completed('source_review') && text.includes(t('sources.review_title', language)), 'source review completed');
                } else {
                    await openChoice(journey, t('sources.diagnose', language));
                    await until(text => text.includes(t('sources.no_observation', language, { reason: t('sources.error.disabled', language) })), 'readable source inspection');
                }
                capture('after');
                await key('\x07', 'return to source actions');
                await key('\x07', 'return to the library');
            } else if (action === 'source-bindings') {
                await key('\x1b[F\r', 'inspect binding inventory');
                await until(text => text.includes(t('sources.bindings_empty', language)), 'binding inventory reported its empty state');
                capture('after');
                await key('\x07', 'return to the library');
            } else capture('after');
            await key('\x07', 'close source library');
        } else if (action === 'save') {
            for (let i = 0; i < 14; i++) await key('d', 'copy ' + (i + 1));
            await key('s', 'save 24 instances'); await until(text => completed('apply') && /saved/iu.test(text), 'save outcome visible');
            assert.equal(JSON.parse(fs.readFileSync(rolePath(config, 'display'), 'utf8')).instances.length, 24);
            assert.equal(records().filter(row => row.operation === 'apply' && row.phase === 'request').length, 1); capture('after');
        } else if (action === 'explain') {
            await key('\x05', 'item format'); await key('\x1b[H', 'explanation setting'); await key('\r', 'open explanation');
            await until(text => text.includes('Configuration and sample explanation') && completed('explain'), 'explanation result visible'); capture('after');
            await key('\x07', 'back from explanation'); await key('\x07', 'back from format');
        } else if (itemDetails) {
            const explanation = t('explain.title', language), guidance = t('guidance.title', language);
            const scenario = t('preview.scenario.warning', language);
            const reference = 'claude-opus high';
            const configuration = t('explain.configuration', language);
            const overview = t('guidance.overview', language);
            const currentSample = t('explain.sample_result', language, { scenario, width: 40 });
            const scope = t('component_detail.main', language);
            const state = t('values.on', language);
            const ordinal = ' #1';
            const instanceHeading = t('component_detail.instance', language, { ordinal, state });
            const instanceName = t('component_detail.scope_name', language, { scope, name: detailLabel });
            const typeHeading = t('component_detail.type', language, { scope, name: t('items.main.model-with-effort.label', language) });
            const openedFrom = t('component_detail.from_instance', language, { ordinal, state, name: detailLabel });
            const wholeDraft = t('preview.subject.whole-draft', language);
            const format = t(external ? 'ui.drawing.item_format_2' : 'native.ui.client.draw.item_format', language).trim();
            const selected = (text: string, label: string) => text.split('\n').some(line => line.includes('›') && line.includes(label));
            const selectedFormat = (text: string, actionLabel: string) =>
                text.includes(format) && text.includes(detailLabel) && selected(text, actionLabel);

            const inspectReport = async (label: string, title: string, retained: readonly string[], evidence: readonly (readonly [string, boolean])[]) => {
                const first = reportRange(read());
                assert(first && first.start === 1 && first.end < first.total, title + ' must start in a scrollable report');
                const capacity = first.end, lastStart = first.total - capacity + 1;
                const waitForStart = (start: number, step: string) => until(text => {
                    const range = reportRange(text);
                    return text.includes(title) && range?.start === start && range.total === first.total &&
                        range.end === Math.min(first.total, start + capacity - 1);
                }, step);
                const remaining = new Set(evidence);
                for (let start = 1; ; start = Math.min(lastStart, start + capacity)) {
                    assert(retained.every(label => read().includes(label)), title + ' lost its object identity while scrolling');
                    for (const expected of remaining)
                        if (showsText(screen, ...expected)) remaining.delete(expected);
                    capture(label + '-' + start);
                    if (start === lastStart) break;
                    await key('\x1b[6~', 'page down in ' + title);
                    await waitForStart(Math.min(lastStart, start + capacity), 'next report page');
                }
                assert.deepEqual([...remaining], [], title + ' text or emphasis is missing');
                await key('\x1b[H', 'return to the start of ' + title);
                await waitForStart(1, 'Home reached the first row');
                await key('\x1b[F', 'jump to the end of ' + title);
                await waitForStart(lastStart, 'End reached the last row');
                await key('\x1b[A', 'scroll up one row from the end');
                await waitForStart(lastStart - 1, 'Up moved one row from End');
                await key('\x1b[5~', 'page up in ' + title);
                await waitForStart(Math.max(1, lastStart - 1 - capacity), 'Page Up moved by the visible row count');
            };

            await key('\x16', 'select the warning sample');
            await until(text => text.includes(scenario), 'warning sample identity visible');
            await key('\x17', 'choose the 40-column sample');
            await until(text => text.includes('40c') && text.includes(detailPreview), 'formatted production sample visible');
            await key('\x05', 'open the selected item format');
            await key('\x1b[H', 'select the explanation action');
            await until(text => selectedFormat(text, explanation), 'explanation selected in the item format');
            await key('\r', 'open configuration and sample explanation');
            await until(text => {
                const lines = text.split('\n');
                const caption = lines.findIndex(line => line.includes(wholeDraft) && line.includes('40c'));
                const sampleVisible = caption >= 0 && lines.slice(caption + 1, caption + 4).some(line => line.includes(detailPreview));
                return text.includes(explanation) && completed('explain') && showsText(screen, configuration, true) && sampleVisible;
            }, 'read-only explanation and the selected 40-column whole-draft sample are visible in the same frame');
            const referenceRow = screen.buffer.findIndex(row => cellColumn(row, reference) >= 0);
            const configurationRow = screen.buffer.findIndex(row => cellColumn(row, configuration) >= 0);
            assert(referenceRow >= 0 && configurationRow >= 0, 'The reference and draft configuration must both be on the first report page');
            assert.equal(configurationRow - referenceRow, 2, 'The reference and draft configuration must be one empty row apart');
            const referenceColumn = cellColumn(screen.buffer[referenceRow]!, reference);
            const configurationColumn = cellColumn(screen.buffer[configurationRow]!, configuration);
            const firstContentColumn = Math.min(referenceColumn, configurationColumn);
            const endContentColumn = Math.max(referenceColumn + displayWidth(reference), configurationColumn + displayWidth(configuration));
            assert(screen.buffer[referenceRow + 1]!.slice(firstContentColumn, endContentColumn).every(cell => !cell.data.trim()),
                'The report separator must be empty across the adjacent content, inside the pane');
            steps.push({ name: 'empty separator visible below the reference example', elapsed_ms: Date.now() - start });
            await inspectReport('explanation', explanation, [instanceHeading, instanceName], [
                [t('explain.examples', language), true], [reference, false],
                [configuration, true], [t('explain.reason.configured_on', language), false],
                [currentSample, true], [t('explain.row.main', language), true], [t('explain.reason.sample_visible', language), false],
                [t('explain.requirements', language), true],
            ]);
            await key('\x07', 'return from the explanation');
            await until(text => selectedFormat(text, explanation), 'the explanation action regained selection');

            await key('\x1b[B', 'select the sources action');
            await until(text => selectedFormat(text, guidance), 'sources selected in the item format');
            await key('\r', 'open sources and requirements');
            await until(text => text.includes(guidance) && showsText(screen, overview, true), 'sources and the source overview visible');
            await inspectReport('guidance', guidance, [typeHeading, openedFrom], [
                [overview, true], [t('guidance.sources.official_input', language), false],
                [t('guidance.requirements', language), true], [t('guidance.details', language), true],
                ['model.id', false], ['effort.level', false], ['claude-statusline doctor', false],
            ]);
            if (external) {
                await key('\x1b[F', 'go to the end before reducing the viewport');
                await until(text => {
                    const range = reportRange(text);
                    return range !== null && range.start > 1 && range.end === range.total;
                }, 'source report scrolled before resize');
                columns = 64; rows = 18; offset = p.captured().length;
                screen = new Capture(columns, rows); p.resize(columns, rows);
                await until(text => text.includes(guidance) && (reportRange(text)?.start ?? 0) > 1,
                    'compact source report kept its reading position');
                capture('guidance-compact');
                await key('\x1b[H', 'go to the start in the compact report');
                await until(text => reportRange(text)?.start === 1 && text.includes(typeHeading) && text.includes(openedFrom),
                    'source type and draft instance visible at 64×18');
            }
            await key('\x07', 'return from sources');
            await until(text => selectedFormat(text, guidance), 'the sources action regained selection');
            await key('\x07', 'return to the selected component');
            await until(text => text.includes(t('composition.configured_title', language)) && selected(text, detailLabel),
                'the original component regained selection');
            capture('after');
        } else if (action === 'tall') {
            await key('d', 'unsaved copy before resize'); capture('after');
            rows = 50; offset = p.captured().length; screen = new Capture(columns, rows); p.resize(columns, rows);
            await until(text => text.includes('Configure Status Line *') && text.includes(draftSample), 'draft and sample retained after safe resize'); capture('resized');
        } else { await key('2', 'subagent page'); await key('1', 'main page'); capture('after'); }
        if (external) {
            if (!pickerSave && !sourceJourney && p.child.exitCode === null && (!probeInstalled || read().includes(title))) p.send('\x1b');
            if (pickerDiscard || ['version-status', 'package-cleanup', 'external-task'].includes(action)) {
                await until(text => text.includes(t('ui.exit.unsaved', language)) && text.includes('› ' + t('ui.exit.keep', language)), 'keep dirty draft selected');
                await key('\x1b[B\r', 'confirm discard');
            }
            await p.exited(); assert.equal(p.child.exitCode, 0); assert.deepEqual(p.attributes(), p.before);
        }
        else if (!nativeTask && !header && (!probeInstalled || read().includes(title))) {
            const review = t('native.close.title', language);
            const closeKey = action === 'shortcut-preset' ? 'z' : 'q';
            const mustReview = workflow || pickerDiscard || action === 'shortcut-preset' || action === 'tall';
            const beforeClose = snapshot(displayPath), beforeApplies = applyRequests();
            const componentRows = () => {
                read();
                return screen.buffer.flatMap((row, y) => {
                    const line = row.map(cell => cell.data).join('');
                    const match = /(?:^|│)\s*(›?)\s*(\[[x ]\] +[^│]+)│?\s*$/u.exec(line);
                    if (!match) return [];
                    const label = match[2]!.trimEnd(), selected = match[1] === '›';
                    return [{ label, selected, y, x: selected ? cellColumn(row, '› ' + label) : -1 }];
                });
            };
            const originalRows = workflow ? componentRows() : [];
            await key(closeKey, 'close without another save');
            if (mustReview) {
                const described = (text: string) => text.includes(review) && text.includes(t('native.close.loss.display', language)) &&
                    text.includes(t('native.close.discard', language)) && text.includes(t('native.close.keep', language));
                await until(described, 'close review lists the pending display draft and both choices');
                capture('close-review');
                if (workflow) {
                    const keep = t('native.close.keep', language);
                    const guide = t('native.close.resume_keys', language);
                    const index = originalRows.findIndex(row => row.selected);
                    assert(index >= 0 && originalRows.length > 1, 'The dirty draft needs an identifiable selected component and a neighbor');
                    const original = originalRows[index]!;
                    const next = originalRows[index + 1] ?? originalRows[index - 1]!;
                    const arrow = originalRows[index + 1] ? '\x1b[B' : '\x1b[A';
                    assert.notEqual(original.label, next.label, 'The two components must have distinct visible identities');
                    const componentState = () => componentRows().map(({ label, selected }) => ({ label, selected }));
                    await until(text => text.includes('c: ' + keep), 'the focused close review offers Keep editing');
                    await key('c', 'use the displayed key to keep editing without saving or discarding');
                    await until(text => text.includes(title + ' *') && !text.includes(review), 'close cancellation retained the dirty draft');
                    assert.deepEqual(componentState(), originalRows.map(({ label, selected }) => ({ label, selected })));
                    assert.equal(applyRequests(), beforeApplies);
                    assert.deepEqual(snapshot(displayPath), beforeClose);
                    const moved = () => componentRows().find(row => row.selected)?.label === next.label;
                    const firstKeyAt = Date.now();
                    await key(arrow, 'try the first navigation key without clicking the editor');
                    await until(text => moved() || text.includes(guide) && Date.now() - firstKeyAt >= 800,
                        'first key navigated or the host displayed the click instruction');
                    if (!moved()) {
                        const retained = componentRows().find(row => row.selected);
                        assert.equal(retained?.label, original.label);
                        assert(retained && retained.x >= 0 && read().includes(guide));
                        capture('close-resume-click-instruction');
                        const at = `${retained.x + 4};${retained.y + 1}`;
                        await key(`\x1b[<0;${at}M\x1b[<0;${at}m`,
                            'click the selected component as instructed');
                        assert.equal(componentRows().find(row => row.selected)?.label, original.label);
                        await key(arrow, 'navigate after following the click instruction');
                        await until(text => moved() && !text.includes(guide), 'navigation resumed and cleared the click instruction');
                    } else {
                        await until(text => !text.includes(guide), 'direct navigation cleared the click instruction');
                    }
                    assert(read().includes(title + ' *'));
                    assert.deepEqual(componentRows().map(row => row.label), originalRows.map(row => row.label));
                    capture('close-resume-navigation');
                    await key(closeKey, 'reopen the close review');
                    await until(described, 'explicitly choose what happens to the same draft');
                }
            } else await until(text => text.includes(review) || !text.includes(title), 'pane closed or edits shown for review');
            if (read().includes(review)) {
                await until(text => text.includes('d: ' + t('native.close.discard', language)), 'the focused close review offers explicit discard');
                await key('d', 'discard the listed pending edits');
            }
            await until(text => !text.includes(title) && !text.includes(review), 'pane closed');
            assert.equal(applyRequests(), beforeApplies);
            assert.deepEqual(snapshot(displayPath), beforeClose);
        }
        if (action === 'shortcut-preset') assert.equal(applyRequests(), 0, 'Discarding the native preset requested a configuration save');
        if (pickerDiscard) {
            assert.equal(applyRequests(), 0, 'Discarding the catalog draft requested a configuration save');
            assert.deepEqual(pickerPreferences(), beforePicker, 'Discarding catalog edits changed persisted bytes or modes');
        }
        if (action !== 'save' && action !== 'editor-shortcuts' && action !== 'shortcut-modifiers' && !pickerSave && !sourceJourney && !workflow && !readback && !profileTargets && !sourceFeedback && !itemIdentities && !presets && !iconPresets && !scopeLabelStyle && !storageRecovery) {
            assert.deepEqual(fs.readFileSync(displayPath), before, 'Cancelled journey changed display configuration');
            if (pickerDiscard || header || action === 'shortcut-preset' || itemDetails) assert.equal(fs.statSync(displayPath).mode, beforeMode, 'Cancelled journey changed display file mode');
        }
        if (!sourceJourney && !sourceFeedback) assert(!records().some(row => row.operation === 'source_refresh'), 'A disabled source was executed');
        if (itemDetails) {
            assert(!records().some(row => ['apply', 'sources_apply'].includes(row.operation)), 'Reading item details requested a configuration change');
            for (const preference of preferences) {
                assert.deepEqual(fs.readFileSync(preference.path), preference.bytes, preference.path + ' bytes changed while reading item details');
                assert.equal(fs.statSync(preference.path).mode, preference.mode, preference.path + ' mode changed while reading item details');
            }
            steps.push({ name: 'display, settings and UI preference bytes and modes preserved', elapsed_ms: Date.now() - start });
        }
        checkpoint('journey-finished');
        if (windows) {
            const paneTitle = taskDetails ? t('task.title', language) : title;
            await until(text => text.includes('❯') && !text.includes(paneTitle),
                taskDetails ? 'Native task pane closed' : 'Native editor pane closed');
            checkpoint('host-pane-closed');
            await key('/exit\r', 'exit the isolated host');
            await p.exited();
            assert.equal(p.child.exitCode, 0);
            checkpoint('host-exited');
        }
        if (definition) verifyJourneyCheckpoints(checkpoints, definition, windows);
        status = 'pass';
    } catch (failure) {
        error = String(failure);
        if (!windows || p) retain('failure_screen', () => capture('failure', false));
    }
    finally {
        const terminalFile = join(directory, 'terminal.ansi');
        if (windows) {
            if (p) {
                try { await p.close(); }
                catch (failure) { evidenceError('terminal_cleanup', failure); }
                retain('terminal_capture', () => fs.writeFileSync(terminalFile, p.captured()));
            }
        } else {
            try {
                fs.writeFileSync(terminalFile, p.captured());
                try { process.kill(-p.child.pid!, 'SIGTERM'); } catch { /* Already ended. */ }
                await delay(100);
                try { process.kill(-p.child.pid!, 'SIGKILL'); } catch { /* Already ended. */ }
            } finally { await p.close(); }
        }
        retain('backend_log', () => fs.copyFileSync(join(config, 'backend.jsonl'), join(directory, 'backend.jsonl')));
        const terminal = windows ? p?.windowsEvidence() : null;
        if (windows && p && !evidenceErrors.terminal_cleanup &&
            !(terminal && terminal.transport === 'windows-conpty' && terminal.job_active_processes_after === 0 &&
                terminal.job_total_processes > 0 && terminal.output_pipe_closed))
            evidenceError('terminal_cleanup', new Error('ConPTY cleanup was not confirmed'));
        const probeSha = probeInstalled ? retain('probe_digest', () => sha256(fs.readFileSync(probe))) : undefined;
        const modelCalls = windows ? retain('host_debug_log', () => {
            const log = fs.readFileSync(hostLog, 'utf8');
            assert(log.includes(hostReady), 'Host debug log does not record the Native task command registration');
            const count = countModelCalls(log);
            assert(count >= observedModelCalls, 'Host debug log lost previously observed model requests');
            observedModelCalls = count;
            retain('host_callback', () => checkTaskHostCallbacks(log));
            assert(terminal && !evidenceErrors.terminal_cleanup, 'Host debug log could not be finalized after the ConPTY cleanup failure');
            return count;
        }) : fs.existsSync(hostLog) ? countModelCalls(fs.readFileSync(hostLog, 'utf8')) : 0;
        if (windows && modelCalls !== null && modelCalls !== 0)
            evidenceError('host_debug_log', new Error('The UI journey submitted a model request'));
        const displayAfterSha = retain('display_digest', () => sha256(fs.readFileSync(displayPath)));
        const report = { name, status, error, external, host: version.join('.'), terminal_columns: initialColumns, initial_rows: initialRows, language, body_columns: bodyColumns,
            ...(Object.keys(evidenceErrors).length > 0 && { evidence_errors: evidenceErrors }),
            ...(terminal && { terminal }),
            ...(probeInstalled ? { entry: external ? publicBin : taskDetails ? '/statusline-task' : '/statusline-configure-native', installed_backend: installed.entry,
                node: installed.node, probe_sha256: probeSha, installed_host: host.executable } : {}),
            model_calls: modelCalls,
            ...(windows && modelCalls === null && observedModelCalls > 0 && { observed_model_calls: observedModelCalls }),
            source_commands: action==='live-command'?1:0, source_commit: artifact.source.commit, tarball_sha256: artifact.sha256, display_before_sha256: sha256(before),
            display_after_sha256: displayAfterSha, steps, ...(definition && { checkpoints }) };
        try { record(join(directory, 'result.json'), report); }
        catch (failure) {
            if (!windows) throw failure;
            evidenceError('journey_report', failure);
        }
        reports.push({ ...report, status, error, ...(Object.keys(evidenceErrors).length > 0 && { evidence_errors: evidenceErrors }) });
        console.log(JSON.stringify({ name, status, error }));
    }
}
const driver = join(installed.temporary, 'prepare-host.mjs'), request = join(installed.temporary, 'prepare.json');
function prepareHost(directory: string, receipt: string): void {
    command(installed.node, [driver, installed.modules, 'prepare-host', directory, receipt, request], { ...env, CLAUDE_CONFIG_DIR: directory });
}
function usabilityActions(suite: string): string[] {
    if (suite === 'sources') return ['source-new', 'source-disabled'];
    return [suite];
}
const expectedJourneys = installedRegistry ? selectedJourneys.length : values['only-case'] ? 1 :
    usability ? 4 * usabilityActions(usability).length : values['editor-shortcuts'] ? shortcutCases.length : values['header-controls'] ? 3 :
    values['component-picker'] ? 2 * pickerLanguages.length * pickerActions.length :
        values['version-installation'] || values['item-details'] ? 4 : 43;
try {
    record(request, { host, version, launch: { executable: installed.node, args: [probeInstalled ? installed.entry : shim] } });
    fs.copyFileSync(fileURLToPath(new URL('../migration/ts-04/test/installed-driver.js', import.meta.url)), driver);
    if (!probeInstalled) prepareHost(template, join(installed.temporary, 'prepared.json'));
    if (installedRegistry) {
        for (const journey of selectedJourneys)
            await runCase(journey.name, 'plain-main-w72', 'usability-' + journey.action, journey.external, journey.language, journey);
    } else if (usability) {
        for (const external of [false, true]) for (const language of ['en', 'zh-CN'] as const) {
            const name = (external ? 'external' : 'native') + '-' + language;
            for (const action of usabilityActions(usability))
                await runCase(name + '-' + action, usability === 'workflow' ? 'profiles-list-2-w72' : 'plain-main-w72', 'usability-' + action, external, language);
        }
    } else if (values['editor-shortcuts']) {
        for (const item of shortcutCases) await runCase(item.name, 'plain-main-w72', item.action, item.external, item.language);
    } else if (values['header-controls']) {
        for (const language of ['de', 'pt-BR', 'en'] as const)
            await runCase('native-header-' + language, 'plain-main-w72', 'header-controls', false, language);
    } else if (values['component-picker']) {
        for (const external of [false, true]) for (const language of pickerLanguages) for (const action of pickerActions) {
            const name = (external ? 'external-' : 'native-') + action + (language === 'en' ? '' : '-' + language);
            await runCase(name, 'plain-main-w72', action, external, language);
        }
    } else if (values['version-installation']) {
        for (const external of [false, true]) for (const action of ['version-status', 'package-cleanup']) {
            await runCase((external ? 'external-' : 'native-') + action, 'plain-main-w72', action, external);
        }
    } else if (values['item-details']) {
        for (const external of [false, true]) for (const language of ['en', 'zh-CN'] as const)
            await runCase((external ? 'external' : 'native') + '-item-details-' + language, 'plain-main-w72', 'item-details', external, language);
    } else {
    for (const [name, fixture, action] of [
        ['quick-opening','plain-main-w72','quick'], ['import-identical','plain-main-w72','import'],
        ['profiles-two','profiles-list-2','profiles'], ['profiles-select-one','profiles-list-1','profile-actions'],
        ['sources-thirty','sources-list-30','sources'], ['source-review-command','sources-list-command-arg-4096','source-review'],
        ['disabled-main-extra-16','disabled-main-extra-16','pages'], ['save-after-copies','plain-main-w72','save'],
        ['background-gradient-2','background-gradient-2','pages'], ['agent-gradient-all','agent-gradient-all','pages'],
        ['gradient-text-128','gradient-text-128','pages'], ['tall-minimal','minimal-main','tall'],
        ['foreground-gradients','import-four-gradients','pages'], ['explanation','plain-main-w72','explain'],
        ['native-version-status','plain-main-w72','version-status'],['native-task-viewer','plain-main-w72','native-task'],['native-task-docked','plain-main-w72','native-task'],
        ['theme-selector','plain-main-w72','colors'],['sample-scenarios','plain-main-w72','scenarios'],['input-file-diagnosis','plain-main-w72','diagnose-file'],
    ]) await runCase(name!, fixture!, action!);
    for (const [name, fixture, action] of [['external-quick','plain-main-w72','quick'], ['external-profiles','profiles-list-2','profiles'], ['external-import','plain-main-w72','import'],['external-colors','plain-main-w72','colors'],['external-scenarios','plain-main-w72','scenarios'],['external-file-diagnosis','plain-main-w72','diagnose-file'],['external-version-status','plain-main-w72','version-status'],['external-task-viewer','plain-main-w72','external-task']]) await runCase(name!, fixture!, action!, true);
    for(const external of [false,true])for(const [name,fixture,action]of [['source-summary','sources-list-30','source-inspect'],['source-bindings','sources-list-30','source-bindings'],['package-cleanup','plain-main-w72','package-cleanup']])await runCase((external?'external-':'native-')+name!,fixture!,action!,external);
    for(const external of [false,true])for(const [name,fixture,action]of [['draft-history','plain-main-w72','draft-history'],['style-reuse','plain-main-w72','style-reuse'],['group-reuse','draft-reuse-groups-review-w196','group-reuse'],['alignment-repair','draft-reuse-groups-review-w196','alignment-repair']])await runCase((external?'external-':'native-')+name!,fixture!,action!,external);
    await runCase('native-live-command','plain-main-w72','live-command');
    }
    assert.equal(reports.length, expectedJourneys);
    const failedJourney = reports.find(report => report.status !== 'pass');
    assert(!failedJourney, 'Native or external PTY journey failed' +
        (windows && failedJourney?.error ? '\n' + String(failedJourney.error) : ''));
    if (windows) {
        assert(reports.every(report => report.model_calls === 0), 'The Windows Native task journey made a model request');
        assert.equal(await executableDigest(host.executable), hostSha, 'Selected Claude executable changed during the journey');
    }
} catch (error) { runError = String(error); console.error(runError); process.exitCode = 1; }
finally {
    try {
        cleanInstallation();
    } catch (error) {
        runError = [runError, String(error)].filter(Boolean).join('\n');
        console.error(error);
        process.exitCode = 1;
    }
    const missingWindowsModelEvidence = windows &&
        (reports.length !== expectedJourneys || reports.some(report => typeof report.model_calls !== 'number'));
    record(join(output, 'report.json'), { ...reportIdentity,
        status: !runError && reports.length === expectedJourneys && reports.every(row => row.status === 'pass') ? 'pass' : 'fail',
        ...(runError && { error: runError, last_case: currentCase }),
        host: version.join('.'),
        ...(windows && reports[0]?.terminal ? { terminal_transport: (reports[0].terminal as { transport: string }).transport } : {}),
        ...(values['only-case'] && { only_case: values['only-case'] }),
        ...(usability ? { usability, node: process.version, node_sha256: sha256(fs.readFileSync(process.execPath)),
            host_sha256: hostSha, source_manifest_sha256: artifact.source.source_manifest_sha256 } : {}),
        ...(probeInstalled && { installed_package: { name: installedManifest.name, version: installedManifest.version,
            application_version: installedManifest.application_version, commit: installedManifest.commit, manifest_sha256: sha256(manifestBytes),
            bin: publicBin, bin_sha256: binHash, backend: installed.entry, backend_sha256: entryHash } }),
        model_calls: missingWindowsModelEvidence ? null : reports.reduce((count, report) => count + Number(report.model_calls), 0),
        physical_visual_acceptance: false, journeys: reports });
}
