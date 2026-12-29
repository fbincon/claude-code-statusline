import test from 'node:test';
import { parse as parseYaml } from 'yaml';
import { fresh, snapshot, assert, fs, join, doctor } from './install-support.js';
import { layoutPath } from '@fbincon/statusline-cli/config/layout';
import { main } from '@fbincon/statusline-cli/main';
import { ConfigurationService } from '@fbincon/statusline-cli/config/service';
import { CONFIG_ACTIONS } from '@fbincon/statusline-cli/config/arguments';
import { configCommand, parseSlashArguments, executeConfig } from '@fbincon/statusline-cli/config/commands';
import { setLanguage, readPreferences } from '@fbincon/statusline-cli/config/preferences';
import { exportFile, importFile } from '@fbincon/statusline-cli/config/transfer';
import { wizardGroups, renderSkill, skillMenuStatus } from '@fbincon/statusline-cli/integration/resources';
import { schemaDiagnostic } from '@fbincon/statusline-cli/integration/doctor';
import { parseAdministration } from '@fbincon/statusline-cli/integration/arguments';
import { claudeLaunch, commandFor, quoteArgument } from '@fbincon/statusline-platform/commands';
import { shellQuote } from '@fbincon/statusline-platform/terminal/launchers';
import { CONFIG_FILENAME, LEGACY_DISPLAY_SCHEMA, SCHEMA_VERSION, defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { LANGUAGES, LANGUAGE_NAMES } from '@fbincon/statusline-core/i18n/registry';
import { renderMessage, t } from '@fbincon/statusline-core/i18n/messages';
import { BY_SCOPE, conflicts } from '@fbincon/statusline-core/config/catalog';
import { THEME_IDS } from '@fbincon/statusline-core/editor/themes';
const simple = { native: false, nativeTiming: false, liveMetrics: false };
function skillHeader(value: string): Record<string, unknown> {
    const header = /^---\n([\s\S]+?)\n---\n/u.exec(value);
    assert.ok(header, 'Bundled skill must have a YAML frontmatter block');
    return parseYaml(header[1]!) as Record<string, unknown>;
}
const skillMenus = [
    { name: 'statusline-config', external: false, key: 'slash.config_description',
        legacy: 'Configure the installed claude-statusline display and Claude Code host settings.',
        helpStart: 'For a non-empty invocation, parse the arguments as literal argv using the rules',
        helpEnd: 'If the invocation arguments are non-empty, the local hook did not handle this',
        error: 'doctor.doctor.skill_is_missing_or_not_owned' },
    { name: 'statusline-configure', external: true, key: 'slash.tui_description',
        legacy: 'Open the local external terminal status line configuration editor.',
        helpStart: 'The invocation arguments are: `$ARGUMENTS`. Treat them as literal text.',
        helpEnd: 'Do not call tools, start a terminal interface, or change configuration.',
        error: 'doctor.doctor.skill_is_missing_or_not_owned_2' },
] as const;
function previousSkill(current: Buffer, menu: typeof skillMenus[number]): Buffer {
    const oldDescription = current.toString().replace(/^description: [^\r\n]*/mu, 'description: ' + menu.legacy);
    const from = oldDescription.indexOf(menu.helpStart), to = oldDescription.indexOf(menu.helpEnd, from);
    assert.ok(from >= 0 && to > from);
    return Buffer.from(oldDescription.slice(0, from) + oldDescription.slice(to));
}
const menuFiles = skillMenus.map(({ name }) => 'skills/' + name + '/SKILL.md');
const menuMarkers = skillMenus.map(({ name }) => 'skills/' + name + '/.claude-statusline-owner.json');
const menuRefresh = 'doctor.doctor.skill_menu_refresh';
function menuRefreshes(f: ReturnType<typeof fresh>): string[] {
    const directory = process.platform === 'win32' ? "'" + f.root.replaceAll("'", "''") + "'" : shellQuote(f.root);
    return doctor(f.context).flatMap(({ level, message }) => {
        if (typeof message === 'string' || message.key !== menuRefresh)
            return [];
        assert.equal(level, 'WARN');
        assert.ok(String(message.params.command).endsWith(' install --config-dir ' + directory));
        assert.equal(typeof message.params.name, 'string');
        return [String(message.params.name)];
    });
}

test('skill templates preserve literal replacement syntax and placeholder-looking launch paths', () => {
    const launch = { executable: '/tmp/node $& $` $$', args: ["/tmp/entry $' __CLAUDE_STATUSLINE_LANGUAGES__.js"] };
    const bash = [launch.executable, ...launch.args].map(quoteArgument).join(' ');
    const powershell = '& ' + [launch.executable, ...launch.args].map(value => "'" + value.replaceAll("'", "''") + "'").join(' ');
    for (const language of ['en', 'zh-CN'] as const) {
        const current = renderSkill(launch, false, language), rendered = current.toString();
        const rules = skillHeader(rendered)['allowed-tools'] as string[];
        assert.ok(rules.includes(`Bash(${bash} config *)`));
        if (process.platform === 'win32') assert.ok(rules.includes(`PowerShell(${powershell} config *)`));
        assert.ok(rendered.includes('Use only `' + (process.platform === 'win32' ? powershell : bash) + ' config ...`.'));
        assert.equal(skillMenuStatus(launch, false, language, previousSkill(current, skillMenus[0])), 'refresh');
    }
});

test('the shortcut guidance refreshes only intact earlier localized config skills', () => {
    const launch = { executable: '/tmp/node', args: ['/tmp/launch $&.js'] };
    for (const language of LANGUAGES) {
        const current = renderSkill(launch, false, language).toString();
        const start = current.indexOf('If the first parsed token is `shortcuts`');
        const end = current.indexOf('Forward arguments only', start);
        assert.ok(start >= 0 && end > start);
        assert.match(current.slice(start, end), /claude-statusline config shortcuts --help/u);
        assert.match(current.slice(start, end), /Stop without calling tools/u);
        const prior = current.slice(0, start) + current.slice(end);
        assert.equal(skillMenuStatus(launch, false, language, Buffer.from(prior)), 'refresh');
        assert.equal(skillMenuStatus(launch, false, 'en', Buffer.from(prior)), 'refresh');
        assert.equal(skillMenuStatus(launch, false, language, Buffer.from(prior + ' ')), 'mismatch');
        assert.equal(skillMenuStatus(launch, false, language, Buffer.from(prior.replace('  - Read', '  - Write'))), 'mismatch');
    }
});

test('every supported skill menu changes only the description field', () => {
    const launch = { executable: '/tmp/node', args: ['/tmp/entry.js'] };
    for (const { external, key } of skillMenus) {
        const english = renderSkill(launch, external).toString();
        assert.notEqual(t(key, 'zh-CN'), t(key, 'en'));
        for (const language of LANGUAGES) {
            const rendered = renderSkill(launch, external, language).toString();
            assert.equal(skillHeader(rendered).description, t(key, language));
            assert.equal(rendered.replace(/^description: [^\r\n]*/mu, ''), english.replace(/^description: [^\r\n]*/mu, ''));
        }
    }
});

test('install uses the saved UI language and dry runs and doctor preserve installed menu bytes and modes', async fTest => {
    const f = fresh(fTest);
    f.put(CONFIG_FILENAME, { ...defaultDisplay(), statusline_language: 'ja' });
    setLanguage(f.root, 'zh-CN', f.io);
    assert.equal(await main(['--language', 'en', 'install', '--config-dir', f.root, '--no-native-editor', '--no-native-timing', '--no-live-metrics'], {
        launch: f.launch, hostVersion: () => f.context.version, installation: { io: f.io, host: f.context.host }, stdout: () => { },
    }), 0);
    const paths = [...menuFiles, ...menuMarkers];
    const installedMenus = () => paths.map(path => [f.read(path), fs.lstatSync(join(f.root, path)).mode]);
    const zhMenus = installedMenus();
    assert.deepEqual(menuFiles.map(path => skillHeader(f.read(path).toString()).description), skillMenus.map(({ key }) => t(key, 'zh-CN')));
    assert.deepEqual(menuRefreshes(f), []);

    setLanguage(f.root, 'en', f.io);
    const unrefreshed = snapshot(f.root);
    assert.deepEqual(installedMenus(), zhMenus);
    assert.deepEqual(menuRefreshes(f), skillMenus.map(({ name }) => name));
    const preview = f.install({ ...simple, dryRun: true });
    assert.deepEqual(preview.changedPaths, menuFiles.map(path => join(f.root, path)));
    assert.deepEqual(snapshot(f.root), unrefreshed);
    assert.deepEqual(installedMenus(), zhMenus);

    assert.equal(f.install(simple).failed, false);
    assert.deepEqual(menuFiles.map(path => skillHeader(f.read(path).toString()).description), skillMenus.map(({ key }) => t(key, 'en')));
    assert.deepEqual(installedMenus().slice(menuFiles.length), zhMenus.slice(menuFiles.length));
    assert.deepEqual(menuRefreshes(f), []);
    assert.equal(f.install(simple).changed, false);
    assert.equal(f.json(CONFIG_FILENAME).statusline_language, 'ja');
});

test('doctor recognizes complete previous skill bytes and rejects unexpected descriptions, bodies, permissions and ownership', t => {
    const f = fresh(t);
    f.install(simple);
    const original = menuFiles.map(path => f.read(path));
    for (const [index, menu] of skillMenus.entries())
        f.put(menuFiles[index]!, previousSkill(original[index]!, menu));
    const old = snapshot(f.root);
    assert.deepEqual(menuRefreshes(f), skillMenus.map(({ name }) => name));
    assert.deepEqual(snapshot(f.root), old);
    for (const [index, { error, name, external, legacy: legacyDescription }] of skillMenus.entries()) {
        const path = menuFiles[index]!, marker = menuMarkers[index]!, owner = f.read(marker);
        const legacy = f.read(path);
        const body = legacy.toString();
        for (const raw of [
            Buffer.from(body.replace(/^description: [^\r\n]*/mu, 'description: An unrelated skill')),
            Buffer.from(original[index]!.toString().replace(/^description: [^\r\n]*/mu, 'description: ' + legacyDescription)),
            Buffer.from(body.replace('disable-model-invocation: true', 'disable-model-invocation: false')),
            Buffer.from(external ? body.replace('  - Bash\n', '') : body.replace('  - Read\n', '  - Write\n')),
            Buffer.concat([legacy, Buffer.from('\nUnexpected body text\n')]),
        ]) {
            assert.notDeepEqual(raw, legacy);
            f.put(path, raw);
            assert.ok(doctor(f.context).some(row => row.level === 'ERROR' && typeof row.message !== 'string' && row.message.key === error));
            assert.ok(!menuRefreshes(f).includes(name));
        }
        f.put(path, legacy);
        f.put(marker, { owner: 'other-tool', schema_version: 1 });
        assert.ok(doctor(f.context).some(row => row.level === 'ERROR' && typeof row.message !== 'string' && row.message.key === error));
        assert.ok(!menuRefreshes(f).includes(name));
        f.put(marker, owner);
    }
    assert.equal(f.install(simple).failed, false);
    assert.deepEqual(menuFiles.map(path => f.read(path)), original);
});

function service(f: ReturnType<typeof fresh>) { return new ConfigurationService({ configDir: f.root, launch: f.launch, hostVersion: () => f.context.version }, f.io); }
function legacy(version: number) {
    const d = defaultDisplay(), { instances: _instances, groups: _groups, ...subagents } = d.subagents;
    return { schema_version: version, items: ['model'], use_colors: true, palette: 'default', directory_style: 'home', separator_style: 'classic', ...(version >= 2 ? { scope_labels: d.scope_labels, subagents: version === 2 ? { enabled: true, items: ['name'] } : { ...subagents, items: ['name'], item_options: {} } } : {}), ...(version >= 3 ? { formatting: d.formatting, item_options: {}, layout: d.layout } : {}), ...(version >= 4 ? { metrics: d.metrics } : {}) };
}
test('tests.config.test_catalog.CatalogTests.test_wizard_uses_generated_groups_and_constraints', t => {
    const f = fresh(t); f.install(simple);
    const value = f.read('skills/statusline-config/SKILL.md').toString(), groups = wizardGroups();
    assert.ok(value.includes(groups));
    const pages = groups.split('\n').filter(line => line.startsWith('   - ')).map(line => {
        const page = /^   - (Main|Subagents) \/ ([a-z-]+) \/ page ([1-9]\d*): (.+)$/u.exec(line);
        assert.ok(page, 'Every generated catalog row must identify its scope, group and page');
        const ids = [...page[4]!.matchAll(/`([^`]+)`/gu)].map(match => match[1]!);
        assert.ok(ids.length >= 1 && ids.length <= 3, 'Reserve one of the four question options for selecting no metrics');
        return { scope: page[1] === 'Main' ? 'main' as const : 'subagent' as const, group: page[2]!, number: Number(page[3]), ids };
    });
    for (const scope of ['main', 'subagent'] as const) {
        const expected = [...BY_SCOPE[scope].values()].filter(item => !['text', 'spacer'].includes(item.id));
        const selected = pages.filter(page => page.scope === scope);
        assert.deepEqual(selected.flatMap(page => page.ids).sort(), expected.map(item => item.id).sort());
        for (const group of new Set(expected.map(item => item.group))) {
            const grouped = selected.filter(page => page.group === group);
            assert.deepEqual(grouped.map(page => page.number), grouped.map((_page, index) => index + 1));
            assert.deepEqual(grouped.flatMap(page => page.ids), expected.filter(item => item.group === group).map(item => item.id));
        }
    }
    assert.equal(conflicts('subagent', ['status-elapsed', 'status', 'elapsed']), false);
});
test('installed skill metadata advertises the shared slash parser and registry-derived theme choices', t => {
    const f = fresh(t); f.install(simple);
    const value = f.read('skills/statusline-config/SKILL.md').toString(), header = skillHeader(value);
    assert.equal(header.name, 'statusline-config');
    assert.equal(header['disable-model-invocation'], true);
    const allowed = header['allowed-tools'] as string[];
    assert.ok(allowed.includes('AskUserQuestion') && allowed.includes('Read'));
    assert.ok(allowed.every(tool => ['AskUserQuestion', 'Read'].includes(tool) || /^(?:Bash|PowerShell)\(/u.test(tool)));
    for (const contract of ["Every Bash or PowerShell call must invoke only that installed configuration command.",
        "command's persisted tool-output file", 'If required command data remains unavailable, stop without writing.']) assert.ok(value.includes(contract));
    const commands: Record<string, string> = {
        show: 'show --json', 'list-items': 'list-items --json', 'set-items': 'set-items model', enable: 'enable model',
        disable: 'disable model', order: 'order model', subagents: 'subagents list-items --json', set: 'set colors on',
        apply: 'apply --items model --colors on --palette default --directory-style full --separator-style classic --padding 0 --refresh-interval event --hide-vim-mode-indicator off',
        item: 'item main model foreground ansi:5', instance: 'instance main list --json', group: 'group main list --json',
        alignment: 'alignment list --json', layout: 'layout auto', preset: 'preset minimal', import: 'import example.json --dry-run',
        export: 'export example.json', language: 'language show --json', reset: 'reset',
    };
    assert.equal(typeof header['argument-hint'], 'string');
    const advertised = (header['argument-hint'] as string).replace(/^\[|\]$/gu, '').split('|');
    assert.deepEqual(advertised, [...CONFIG_ACTIONS]);
    assert.deepEqual([...advertised].sort(), Object.keys(commands).sort());
    const actions = /Supported actions are ([\s\S]+?)\.\r?\n/u.exec(value);
    assert.ok(actions);
    assert.deepEqual([...actions[1]!.matchAll(/`([^`]+)`/gu)].map(match => match[1]), [...CONFIG_ACTIONS]);
    for (const instruction of [
        'the only argument is `help`, `-h`, or `--help`', 'usage\n`/statusline-config [ACTION]`',
        'without calling any tools', 'first parsed token exactly matches a supported',
        'leading option or `--`', 'Reject `--config-dir` and `--config-dir=PATH` as options',
    ]) assert.ok(value.includes(instruction), instruction);
    for (const [action, command] of Object.entries(commands)) assert.equal(parseSlashArguments(command).action, action);
    for (const command of ['profile list', 'project list', 'shortcuts reset', '--config-dir folder show', '--config-dir=folder show', '-- show'])
        assert.throws(() => parseSlashArguments(command));
    const themes = /set theme ([a-z|-]+)`/u.exec(value);
    assert.ok(themes, 'Rendered appearance guidance must expose the theme choices');
    assert.deepEqual(themes[1]!.split('|'), [...THEME_IDS]);
    assert.equal(value.includes('__CLAUDE_STATUSLINE_'), false);
    const externalValue = f.read('skills/statusline-configure/SKILL.md').toString(), external = skillHeader(externalValue);
    assert.equal(external.name, 'statusline-configure');
    assert.equal(external['disable-model-invocation'], true);
    assert.deepEqual(external['disallowed-tools'], ['Bash', 'PowerShell']);
    assert.match(externalValue, /the only argument is `help`, `-h`, or `--help`, show usage `\/statusline-configure`/iu);
    assert.match(externalValue, /other non-empty arguments, show the same usage/u);
    assert.match(externalValue, /stop without\r?\ncalling tools, starting an editor, or changing configuration/u);
    assert.doesNotMatch(value + externalValue, /statusline-(?:argument|shortcut)-help/u);
});
test('tests.config.test_catalog.LanguageWizardContractTests.test_legacy_wizard_reads_interface_language_and_saves_output_language_atomically', t => { const f = fresh(t); f.install(simple); const value = f.read('skills/statusline-config/SKILL.md').toString(); for (const text of ['config language show --json', 'ui_language', 'Do not write anything if the user cancels', '--statusline-language ' + LANGUAGES.join('|')])
    assert.ok(value.includes(text)); for (const language of LANGUAGES)
    assert.ok(value.includes(`${language} (${LANGUAGE_NAMES[language]})`)); assert.equal(value.split(' config apply ').length, 2); });
test('tests.config.test_statusline_language.StatuslineLanguageConfigTests.test_cli_and_legacy_parser_share_language_option', async (t) => { const f = fresh(t); f.install(simple); const s = service(f); executeConfig(parseSlashArguments('set statusline-language zh-CN'), s, 'en'); assert.equal(s.read().display.statusline_language, 'zh-CN'); assert.equal(await main(['config', '--config-dir', f.root, 'set', 'statusline-language', 'ja'], { launch: f.launch, hostVersion: () => f.context.version, stdout: () => { } }), 0); assert.equal(s.read().display.statusline_language, 'ja'); assert.ok(renderSkill(f.launch).toString().includes('--statusline-language ' + LANGUAGES.join('|'))); });
test('tests.integration.test_cli.CliTests.test_administration_uses_the_invoked_console_entry_instead_of_another_path_install', async (t) => { const f = fresh(t); assert.equal(await main(['install', '--config-dir', f.root, '--no-native-editor', '--no-native-timing'], { launch: f.launch, hostVersion: () => null, stdout: () => { } }), 0); assert.equal(f.json('settings.json').statusLine.command, commandFor(f.launch, 'render')); assert.deepEqual(JSON.parse(fs.readFileSync(layoutPath(f.root, 'statusline_runtime/installation.json'), 'utf8')).launch, f.launch); });
test('tests.integration.test_cli.CliTests.test_help_lists_public_commands', async () => { let output = ''; assert.equal(await main(['--help'], { stdout: value => { output += value; } }), 0); for (const command of ['install', 'uninstall', 'doctor', 'configure', 'config', 'ui', 'runtime', 'render', 'render-subagents', 'hook', 'slash-hook'])
    assert.ok(output.includes(command)); });
test('tests.integration.test_cli.CliTests.test_install_experimental_flags_are_mutually_exclusive', () => { for (const name of ['experimental-slash-tui', 'native-editor', 'live-metrics', 'native-timing'])
    for (const pair of [[`--${name}`, `--no-${name}`], [`--no-${name}`, `--${name}`]])
        assert.throws(() => parseAdministration('install', pair)); assert.throws(() => parseAdministration('doctor', ['--force'])); assert.throws(() => parseAdministration('uninstall', ['--native-editor'])); });
test('tests.integration.test_installer.DisplaySchemaDoctorTests.test_current_schema_reports_its_actual_version_without_writes', t => { const f = fresh(t); f.put(CONFIG_FILENAME, defaultDisplay()); const before = snapshot(f.root), rows = doctor(f.context); assert.ok(rows.some(row => renderMessage(row.message) === `display config schema: v${SCHEMA_VERSION}`)); assert.deepEqual(snapshot(f.root), before); });
test('tests.integration.test_installer.DisplaySchemaDoctorTests.test_all_supported_legacy_schemas_report_current_migration_target', t => { for (const version of [1, 2, 3, 4]) {
    const f = fresh(t);
    f.put(CONFIG_FILENAME, legacy(version));
    const before = snapshot(f.root);
    assert.ok(doctor(f.context).some(row => row.level === 'WARN' && renderMessage(row.message).includes(`schema v${version} is valid and will migrate to v${LEGACY_DISPLAY_SCHEMA}`)));
    assert.deepEqual(snapshot(f.root), before);
} });
test('a compatible v17 display stays current in doctor when the package reads newer schemas', t => {
    const f = fresh(t);
    f.put(CONFIG_FILENAME, storageDisplay(defaultDisplay()));
    const before = snapshot(f.root);
    assert.ok(doctor(f.context).some(row => row.level === 'OK' && renderMessage(row.message) === 'display config schema: v17'));
    assert.deepEqual(snapshot(f.root), before);
});
test('tests.integration.test_installer.DisplaySchemaDoctorTests.test_schema_messages_follow_a_changed_supported_version', () => { const future = SCHEMA_VERSION + 1; assert.equal(renderMessage(schemaDiagnostic(future, future).message), `display config schema: v${future}`); assert.ok(renderMessage(schemaDiagnostic(4, future).message).includes(`migrate to v${future}`)); assert.equal(schemaDiagnostic(4, future).level, 'WARN'); });
test('tests.integration.test_installer.DisplaySchemaDoctorTests.test_missing_display_uses_defaults_without_creating_files', t => { const f = fresh(t); assert.ok(doctor(f.context).some(row => renderMessage(row.message) === 'display config: built-in defaults')); assert.equal(fs.existsSync(f.root), false); });
test('tests.integration.test_installer.DisplaySchemaDoctorTests.test_invalid_and_newer_schemas_report_errors_without_writes', t => { for (const raw of ['{broken', '{"schema_version":0}', JSON.stringify({ schema_version: SCHEMA_VERSION + 1 })]) {
    const f = fresh(t);
    f.put(CONFIG_FILENAME, Buffer.from(raw));
    const before = snapshot(f.root), rows = doctor(f.context);
    assert.ok(rows.some(row => row.level === 'ERROR' && /(?:schema|JSON)/u.test(renderMessage(row.message))));
    assert.deepEqual(snapshot(f.root), before);
} });
test('tests.integration.test_language_cli.LanguageCliTests.test_every_output_language_survives_portable_roundtrip_without_ui_changes', t => { const f = fresh(t); f.install(simple); const s = service(f); setLanguage(f.root, 'zh-CN', f.io); for (const language of LANGUAGES) {
    configCommand(['set', 'statusline-language', language], s);
    const saved = s.read(), value = { display: saved.display, host: saved.host }, path = join(f.temporary, 'portable.json');
    exportFile(path, value, f.root, true);
    const imported = importFile(path, value);
    s.apply(imported);
    assert.equal(s.read().display.statusline_language, language);
    assert.equal(readPreferences(f.root, f.io).ui_language, 'zh-CN');
} });
test('tests.integration.test_language_cli.LanguageCliTests.test_help_and_parser_errors_are_localized_including_groups', async (t) => { const f = fresh(t); for (const language of LANGUAGES) {
    let output = '', error = '';
    const environment = { configDir: f.root, stdout: (value: string) => { output += value; }, stderr: (value: string) => { error += value; } };
    assert.equal(await main(['--language', language, 'install', '--help'], environment), 0);
    assert.ok(output.includes('--no-experimental-slash-tui'));
    assert.equal(await main(['--language', language, 'install', '--native-editor', '--no-native-editor'], environment), 2);
    assert.ok(error.includes('--native-editor'));
    if (language !== 'en')
        assert.equal(error.includes('not allowed with argument'), false);
} });
test('tests.integration.test_native_installer.NativeInstallerTests.test_windows_batch_host_is_invoked_through_node_without_cmd_interpolation', t => {
    const f = fresh(t), shim = f.put('npm/node_modules/.bin/claude.cmd', Buffer.from('shim')), script = f.put('npm/node_modules/@anthropic-ai/claude-code/cli.js', Buffer.from('script'));
    f.put('npm/node_modules/@anthropic-ai/claude-code/package.json', { bin: { claude: 'cli.js' } });
    const expected = { executable: fs.realpathSync.native(process.execPath), args: [fs.realpathSync.native(script)] };
    assert.deepEqual(claudeLaunch('claude', true, name => name === 'claude' ? shim : process.execPath), expected);
    const posixShim = f.put('npm/node_modules/.bin/claude', Buffer.from('#!/bin/sh\n'));
    assert.deepEqual(claudeLaunch('claude', true, name => name === 'claude' ? posixShim : name === posixShim + '.cmd' ? shim : process.execPath), expected);
});
test('tests.integration.test_native_installer.NativeInstallerTests.test_windows_npm_native_binary_is_resolved_from_package_bin_metadata', t => { const f = fresh(t), shim = f.put('npm/node_modules/.bin/claude.cmd', Buffer.from('shim')), binary = f.put('npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe', Buffer.from('MZ')); f.put('npm/node_modules/@anthropic-ai/claude-code/package.json', { bin: { claude: 'bin/claude.exe' } }); assert.deepEqual(claudeLaunch('claude', true, () => shim), { executable: fs.realpathSync.native(binary), args: [] }); f.put('npm/node_modules/@anthropic-ai/claude-code/package.json', { bin: { claude: '../outside.cmd' } }); assert.throws(() => claudeLaunch('claude', true, () => shim)); });
test('tests.integration.test_native_installer.NativeInstallerTests.test_windows_stripped_console_name_resolves_its_adjacent_executable', t => { const f = fresh(t); f.install(simple); const argv = f.json('statusline_runtime/installation.json').launch; assert.equal(argv.executable, process.execPath); assert.deepEqual(argv.args, f.launch.args); assert.equal(f.json('settings.json').statusLine.command.includes('claude-statusline.exe'), false); });
