/** Inspect maintained Markdown, never execute its code fences. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BY_SCOPE, ITEMS, NODE_TYPES } from '@fbincon/statusline-core/config/catalog';
import { roleRelative, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import { SCHEMA_VERSION, SCOPE_LABEL_STYLE_SCHEMA, defaultDisplay, isSchema, storageDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import { requestObject } from '@fbincon/statusline-core/config/draft';
import { applyPreset, COMPLETE_SCHEMES, PRESET_PRESENTATION } from '@fbincon/statusline-core/config/presets';
import { EDITOR_SHORTCUTS_SCHEMA_VERSION, FORMAT_CHOICES, OPERATIONS, PROTOCOL_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { PROTOCOL_VERSION as RUNTIME_PROTOCOL_VERSION } from '@fbincon/statusline-core/contracts/runtime';
import { EDITOR_PAGES } from '@fbincon/statusline-core/editor/draft';
import { QUICK_GROUPS } from '@fbincon/statusline-core/editor/quick-catalog';
import { isShortcutDocument, reservedNativeKeys, shortcutAliases, shortcutKeys, shortcutSchema } from '@fbincon/statusline-core/editor/shortcut-map';
import { definition } from '@fbincon/statusline-core/extensions/model';
import { LANGUAGES, LANGUAGE_NAMES } from '@fbincon/statusline-core/i18n/registry';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { readJson } from '@fbincon/statusline-core/json-read';
import { PACKAGE_COMPATIBILITY, PAUSE_PROGRESS_PROTOCOL, SCOPED_SHORTCUTS_PROTOCOL } from '@fbincon/statusline-core/management/compatibility';
import { AGENT_ROW_MINIMUM, LEGACY_ROW_RANGES } from '@fbincon/statusline-core/integration/agent-row-capabilities';
import { MAX_REQUESTS, MAX_TASKS, MAX_TOOLS, MAX_TURNS } from '@fbincon/statusline-core/runtime/live/model';
import { TIMER_JITTER_MS } from '@fbincon/statusline-core/rendering/timer-cadence';
import { ACTIVE_END_GRACE_MS, FAST_REFRESH_SECONDS, FRAME_SCAN_BYTES, GIT_DISPLAY_MAX_AGE_MS, GIT_REFRESH_MS, GIT_PREFETCH_SECONDS, GIT_PREFETCH_MS,
    PERIODIC_HOSTS, RENDER_IDLE_MS, RENDER_REPLY_MS, RENDER_WATCHDOG_MS, SOURCE_CHECKOUT_MS, WORKER_START_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { DEVELOPMENT_CONTENT_PATHS, DOCUMENT_CONTENT_PATHS } from './impact-documentation.js';
import { developmentFacts, sourceReader, type SourceReader } from './docs-source-facts.js';
import { checkInterfaceVersions, checkNpmScripts, documentationProse, NUMBER, numericClaims } from './docs-markdown.js';
import { OPTIONS } from '@fbincon/statusline-cli/config/operations';
import { EDITOR_SHORTCUTS_MAX_BYTES, parseShortcutDocument } from '@fbincon/statusline-cli/config/shortcut-document';
import { shortcutHelpText } from '@fbincon/statusline-cli/help';
import { SOURCE_ACTIONS } from '@fbincon/statusline-cli/sources/actions';
import { parseAdministration } from '@fbincon/statusline-cli/integration/arguments';
import { AGENT_ROWS, NATIVE } from '@fbincon/statusline-cli/integration/model';
import { splitCommand } from '@fbincon/statusline-platform/commands';
import { DEADLINE_SECONDS, HOOK_TIMEOUT_SECONDS } from '@fbincon/statusline-platform/terminal/bridge';
import { ACTIVE_REFRESH_MS, IDLE_REFRESH_MS, MAX_REFRESH_BACKOFF_MS } from '@fbincon/statusline-tui/foreground-refresh';
import { MIN_COLUMNS, MIN_ROWS } from '@fbincon/statusline-tui/layout';
import { candidateCasesForNode } from './release-ci-policy.js';
import { diagnosticCatalog, MAX_TARGETS, MAX_MACOS } from './diagnostic-plan.js';
import { AGENT_ROWS_MANIFEST } from './runtime-inputs.js';
import { SCOPED_HOSTED_JOB_MS } from './impact-budget.js';
import { checkFileResponsibilityTable } from './file-responsibilities.js';
import { checkGuidedConfigRevision } from './skill-resources.js';
import { NAMING_SOURCE_ROOTS } from './naming.js';

export type Documents = ReadonlyMap<string, string>;
export function contentDocuments(root: string): Documents {
    return new Map(DOCUMENT_CONTENT_PATHS.map(path => [path, readFileSync(join(root, path), 'utf8')]));
}
export function example(markdown: string, id: string, language: string): string {
    assert(/^[a-z-]+$/u.test(id));
    const marker = `<!-- docs-example: ${id} -->`;
    assert.equal(markdown.split(marker).length - 1, 1, `Expected one ${id} example`);
    const tail = markdown.split(marker)[1]!.replaceAll('\r\n', '\n');
    const match = tail.match(/^\n(?:[ \t]*\n)*```([^\n]+)\n([\s\S]*?)\n```(?:\n|$)/u);
    assert(match && match[1] === language, `Missing ${language} fence for ${id}`);
    return match[2]!;
}
export function setupReplacementPreview(markdown: string): string[] {
    const tokens = splitCommand(example(markdown, 'setup-replacement-preview', 'sh'));
    assert(tokens && tokens[0] === 'claude-statusline', 'Expected a CLI replacement preview');
    const [, command, ...flags] = tokens;
    assert.equal(command, 'install', 'Replacement preview must use the install command');
    assert.deepEqual(parseAdministration(command, flags), { force: true, dryRun: true, directory: '/path with spaces/claude' });
    return tokens.slice(1);
}

export function storageRestoreExample(markdown: string): string[] {
    const lines = example(markdown, 'cli-storage-restore', 'text').split('\n');
    assert.deepEqual(lines.map(splitCommand), [
        ['claude-statusline', 'storage', '--json'],
        ['claude-statusline', 'storage', 'restore', 'BACKUP_ID', '--dry-run', '--json'],
        ['claude-statusline', 'storage', 'restore', 'BACKUP_ID', '--apply', '--expected-revision', 'STORAGE_REVISION', '--json'],
    ], 'Ordinary backup restoration must preview and apply the reviewed revision');
    return lines;
}

const configurationFileRoles = [
    'display', 'profiles', 'sources', 'ui-language', 'shortcuts', 'external-editor', 'native-editor',
    'collection', 'binding', 'statusline-takeover', 'plugin-preferences', 'agent-route', 'agent-evidence', 'settings',
] as const satisfies readonly FileRole[];

function installationLayoutReference(body: string, zh: boolean): void {
    const heading = zh ? '## 配置文件' : '## Configuration files';
    const section = body.split(heading + '\n')[1]?.split(/^#{1,3} /mu)[0];
    assert(section, 'Missing the configuration files section');

    const rows = [...section.matchAll(/^\| [^|]+ \| `([^`]+)` \| `([^`]+)` \|$/gmu)].map(row => row.slice(1).join(' | '));
    const paths = configurationFileRoles.map(role => [roleRelative(role, 'current'), roleRelative(role, 'legacy')].join(' | '));
    assert.deepEqual(rows.sort(), paths.sort(), 'Configuration file paths differ from the installation layouts');
    assert(PACKAGE_COMPATIBILITY.installation_layout, 'Current package layout capability is missing');
    const claims = [...body.matchAll(/`installation_layout` (\d+)/gu)].map(match => Number(match[1]));
    assert.deepEqual(claims, [PACKAGE_COMPATIBILITY.installation_layout], 'Installation layout capability differs from package compatibility');
    assert(PACKAGE_COMPATIBILITY.runtime_disabled_refresh, 'Current disabled Runtime refresh capability is missing');
    const refresh = [...body.matchAll(/`runtime_disabled_refresh` (\d+)/gu)].map(match => Number(match[1]));
    assert.deepEqual(refresh, [PACKAGE_COMPATIBILITY.runtime_disabled_refresh], 'Disabled Runtime refresh capability differs from package compatibility');
    assert.deepEqual(splitCommand(example(body, 'cli-migrate-layout', 'text')),
        ['claude-statusline', 'migrate', '--dry-run', '--json'], 'Layout migration example must use the read-only JSON preview');
}
export function sourceExample(markdown: string, id: 'local' | 'github' | 'command') {
    const value = exampleJson(markdown, id + '-source');
    assert(value && typeof value === 'object' && !Array.isArray(value), 'Source must be an object');
    // Registration owns these fields; the documented definition must not set them.
    for (const field of ['id', 'enabled', 'revision']) assert(!Object.hasOwn(value, field), 'Registration owns ' + field);
    const parsed = definition({ ...value, id: 'docs-example', enabled: false, revision: 'docs-review' });
    assert.equal(parsed.kind, id === 'local' ? 'json' : id);
    if (id === 'github') assert.equal(parsed.settings.branch, null, 'The GitHub example should follow the current branch');
    return value;
}
export function displayExample(markdown: string, id: 'display-config' | 'scope-label-style-config' = 'display-config') {
    const value = exampleJson(markdown, id);
    const display = validateDisplay(value);
    assert(value && typeof value === 'object' && 'schema_version' in value &&
        isSchema(value.schema_version, storageDisplay(display).schema_version), 'Example must use the storage schema required by its display settings');
    if (id === 'scope-label-style-config')
        assert(isSchema(value.schema_version, SCOPE_LABEL_STYLE_SCHEMA), 'Scope label style example must show an override');
    return display;
}
export function shortcutPreferenceExample(markdown: string, scope: 'shared' | 'scoped') {
    const source = example(markdown, 'editor-shortcuts-' + scope, 'json');
    const document = parseShortcutDocument(Buffer.from(source));
    const schema_version = scope === 'shared' ? shortcutSchema({}) : EDITOR_SHORTCUTS_SCHEMA_VERSION;
    assert(document && document !== 'future' && document.schema_version === schema_version, 'Shortcut preference example uses the wrong schema');
    assert(isShortcutDocument(document), 'Invalid shortcut preference example');
    assert.equal(shortcutSchema(document.bindings), schema_version, 'Shortcut preference example differs from the required save schema');
    assert.equal(document.bindings.save, 'Z', 'Shortcut preference example must retain the shared Save binding');
    if (scope === 'scoped') {
        assert.equal(document.bindings.terminal?.save, null, 'Scoped example must select the terminal Save preset');
        assert.equal(document.bindings.native?.save, 'J', 'Scoped example must override the Client Save binding');
    }
    assert.deepEqual(shortcutKeys('terminal', 'list', document.bindings, 'save'),
        scope === 'shared' ? ['Z'] : shortcutKeys('terminal', 'list', {}, 'save'), 'Terminal Save differs from the shortcut preference example');
    assert.deepEqual(shortcutKeys('native', 'list', document.bindings, 'save'),
        scope === 'shared' ? ['Z'] : ['J'], 'Client Save differs from the shortcut preference example');
    return document;
}
export function configSetOptions(markdown: string): string[] {
    const start = '<!-- cli-set-options:start -->', end = '<!-- cli-set-options:end -->';
    assert.equal(markdown.split(start).length, 2, 'Expected one set-options table start');
    assert.equal(markdown.split(end).length, 2, 'Expected one set-options table end');
    const tail = markdown.split(start)[1]!;
    assert(tail.includes(end), 'Set-options table end must follow its start');
    return [...tail.split(end)[0]!.replaceAll('\r\n', '\n').matchAll(/^\| `([^`]+)` \|/gmu)].map(match => match[1]!);
}
function exampleJson(markdown: string, id: string): unknown {
    return readJson(example(markdown, id, 'json'), { duplicate: key => assert.fail('Duplicate field ' + key), constant: token => assert.fail('Non-finite value ' + token) });
}
const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const han = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十'];
function count(value: string): number { return /^\d+$/u.test(value) ? Number(value) : Math.max(words.indexOf(value.toLowerCase()), han.indexOf(value)); }

function presetTable(body: string, heading: string): string[][] {
    const section = body.replaceAll('\r\n', '\n').split('\n' + heading + '\n')[1]?.split(/\n(?:#{1,6} |<a id=)/u)[0];
    assert(section, 'Missing scheme catalog section ' + heading);
    const lines = section.split('\n').filter(line => line.startsWith('| '));
    assert(lines.length >= 3, 'Missing scheme catalog table ' + heading);
    return lines.slice(2).map(line => {
        const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
        assert.equal(cells.length, 5, 'Expected group, localized name, ID, layout and description');
        return cells.slice(0, 4);
    });
}

function checkDiagnosticExamples(body: string): void {
    const catalog = diagnosticCatalog();
    const examples = body.matchAll(/(?:`|--targets )([a-z-]+\/(?:windows|ubuntu|macos)-[a-z0-9.-]+(?:\/[a-z0-9.-]+)?)(?=`|\s|$)/gu);
    let count = 0;
    for (const [, id] of examples) {
        assert(catalog.has(id!), 'Unknown diagnostic example: ' + id);
        count++;
    }
    assert(count, 'Missing targeted diagnostic examples');
}

function checkHistoricalCoverage(
    prose: string,
    zh: boolean,
    facts: Pick<ReturnType<typeof developmentFacts>, 'installations' | 'nodeCases' | 'hosts'>,
): void {
    const installation = NUMBER + (zh ? ' ?个安装目标' : ' installation targets');
    const node = NUMBER + (zh ? ' 个 Node 用例' : ' Node cases');
    const host = NUMBER + (zh ? ' 个固定宿主用例' : ' fixed host cases');
    const declaration = zh
        ? '历史 v2 覆盖清单包括 ?' + installation + '、' + node + '及 ' + host
        : 'The historical v2 coverage inventory lists ' + installation + ', ' + node + ' and ' + host;
    numericClaims(prose, declaration, [facts.installations, facts.nodeCases, facts.hosts],
        'Historical v2 coverage inventory differs from source');
    numericClaims(prose, installation, [facts.installations], 'Historical installation target count differs from source');
    numericClaims(prose, node, [facts.nodeCases], 'Historical Node case count differs from source');
    numericClaims(prose, host, [facts.hosts], 'Historical fixed host case count differs from source');

    const currentMatrix = zh ? /(?:完整手动诊断|当前验收矩阵)覆盖/u : /(?:full manual diagnostic suite|current acceptance matrix) covers/iu;
    assert(!currentMatrix.test(prose), 'Describe the v2 coverage inventory as historical');
    const retiredDispatch = /\bvalidation\s*=\s*(?:full|tiered-probe)\b|use the branch-only tiered-probe dispatch|在分支手工触发 tiered-probe/iu;
    assert(!retiredDispatch.test(prose), 'Select a targeted CI diagnostic');
}

export function contentErrors(pages: Documents, root = process.cwd(), readSource: SourceReader = sourceReader(root)): string[] {
    const errors: string[] = [];
    const page = (path: string) => { const value = pages.get(path); assert(value !== undefined, 'Missing page'); return value; };
    const check = (path: string, verify: (body: string) => void) => {
        try { verify(page(path)); } catch (error) { errors.push(path + ': ' + (error instanceof Error ? error.message : String(error))); }
    };
    const metricCounts = ['main', 'subagent'].map(scope => ITEMS.filter(item => item.scope === scope && !(NODE_TYPES as readonly string[]).includes(item.id)).length);
    const defaults = defaultDisplay();
    const defaultCounts = [defaults.instances, defaults.subagents.instances].map(instances => instances.filter(item => item.enabled && !(NODE_TYPES as readonly string[]).includes(item.type_id)).length);
    const complete = new Set<string>(COMPLETE_SCHEMES);
    const originals = PRESET_PRESENTATION.filter(preset => !complete.has(preset.id));
    const scripts = new Set(Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts as Record<string, string>));
    const configureSkill = readSource('packages/cli/resources/statusline-config/SKILL.md');
    const skillActions = configureSkill.match(/argument-hint: "\[([^\]]+)\]"/u)?.[1]?.split('|') ?? [];
    const toolDirs = readdirSync(join(root, 'tools'), { withFileTypes: true })
        .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
    const facts = developmentFacts(root, readSource);
    const releaseCases = candidateCasesForNode(readFileSync(join(root, '.node-version'), 'utf8').trim(), existsSync(join(root, AGENT_ROWS_MANIFEST)));
    const tabNames = EDITOR_PAGES.map(page => t('native.tabs.' + page));
    for (const suffix of ['', '.zh-CN']) {
        const readme = `README${suffix}.md`, metrics = `docs/DISPLAY_ITEMS${suffix}.md`, guide = `docs/USER_GUIDE${suffix}.md`, schemes = `docs/SCHEMES${suffix}.md`;
        const tabOrder = suffix ? tabNames.join('、') : tabNames.slice(0, -1).join(', ') + ' and ' + tabNames.at(-1);
        for (const path of [readme, metrics, guide]) check(path, body => {
            const counts = body.match(/(\d+)\s*(?:main metrics|个主栏指标)[^\n.。]*?(\d+)\s*(?:subagent metrics|个子(?:代理| Agent )指标)/u);
            assert(counts, 'Missing metric counts');
            assert.deepEqual(counts.slice(1).map(Number), metricCounts, 'Metric counts differ from the catalog');
        });
        check(metrics, body => {
            const descriptions = body + page(guide);
            for (const item of ITEMS) assert(descriptions.includes('`' + item.id + '`'), 'Missing metric ID ' + item.id);
        });
        check(readme, body => {
            const languages = body.split('\n').find(line => /languages independently|分别选择界面与输出语言/u.test(line));
            assert(languages, 'Missing language list');
            for (const language of LANGUAGES) assert(languages.includes(LANGUAGE_NAMES[language]), 'Missing language ' + language);
            const counts = body.match(suffix ? /跨([^\s]+?)种语言/u : /across (\w+) languages/u);
            assert.equal(count(counts?.[1] ?? ''), LANGUAGES.length, 'Language count differs from registry');
            const presetCounts = body.match(suffix ? /([^\s]+?)套完整显示方案与([^\s]+?)种原有预设/u : /(\w+) complete display schemes and (\w+) original presets/u);
            assert(presetCounts, 'Missing scheme/preset counts');
            assert.deepEqual(presetCounts.slice(1).map(count), [COMPLETE_SCHEMES.length, originals.length]);
        });
        check(guide, body => {
            assert(body.includes(tabOrder), 'Editor page order differs from the shared editor');
            const browser = t('settings.quick-setup', suffix ? 'zh-CN' : 'en');
            assert(body.includes('**' + browser + '**'), 'Missing the built-in scheme browser entry ' + browser);
            const declaration = body.match(/^(?:Supported codes are|语言代码为) (.+)$/mu)?.[1]?.split(/[.。]/u)[0];
            assert(declaration, 'Missing supported language declaration');
            assert.deepEqual([...declaration.matchAll(/`([^`]+)`/gu)].map(match => match[1]), [...LANGUAGES], 'Supported language codes differ from registry');
            const defaultMatches = body.match(/Defaults enable (\w+) main items and (\w+) subagent items|默认启用 ([0-9]+|[零一二三四五六七八九十]+) 个主栏条目和 ([0-9]+|[零一二三四五六七八九十]+) 个子代理条目/u);
            assert(defaultMatches, 'Missing default item counts');
            assert.deepEqual(defaultMatches.slice(1).filter((value): value is string => value !== undefined).map(count), defaultCounts, 'Default item counts differ from production defaults');
            const presetMatches = body.match(/(\w+) complete display schemes and (\w+) original presets|([0-9]+|[零一二三四五六七八九十]+)套完整显示方案与([0-9]+|[零一二三四五六七八九十]+)种原有预设/u);
            assert(presetMatches, 'Missing scheme/preset counts');
            assert.deepEqual(presetMatches.slice(1).filter((value): value is string => value !== undefined).map(count), [COMPLETE_SCHEMES.length, originals.length], 'Scheme/preset counts differ from the catalog');
            const listSeparator = suffix ? '、' : ', ';
            const legacyRanges = LEGACY_ROW_RANGES.map(([first, last]) => first.join('.') + '–' + last.join('.')).join(listSeparator);
            const agentRowRange = AGENT_ROW_MINIMUM.join('.') + '+';
            const effortRange = BY_SCOPE.subagent.get('effort')!.minimum_version + '–' + LEGACY_ROW_RANGES[0][1].join('.') + listSeparator + agentRowRange;
            const requiredRows = suffix
                ? [
                    `| 通过命令回调自定义子代理行 | ${legacyRanges} |`,
                    `| 通过 AgentRow Mod 自定义子代理行 | ${agentRowRange} |`,
                    '| 子代理生命周期 hooks | 2.1.205+ |',
                    `| 自定义子代理行中的显式强度 | ${effortRange} |`,
                    '| 带参数 slash 命令的本地执行、外部入口 | 2.1.258+ |',
                    '| 会话内 Client 编辑器 | 2.1.287+ |',
                    '| 原生计时及高级实时指标采集 | 2.1.289+ |',
                ]
                : [
                    `| Custom subagent rows via the command callback | ${legacyRanges} |`,
                    `| Custom subagent rows via the AgentRow Mod | ${agentRowRange} |`,
                    '| Subagent lifecycle hooks | 2.1.205+ |',
                    `| Configured effort in custom subagent rows | ${effortRange} |`,
                    '| Local argument-based slash commands, external entry | 2.1.258+ |',
                    '| In-session Client editor | 2.1.287+ |',
                    '| Native timing and advanced live-metrics collection | 2.1.289+ |',
                ];
            for (const row of requiredRows) assert(body.includes(row), 'Missing requirements row: ' + row);
            assert(body.includes('^22.0.0 || ^24.0.0'), 'Missing runtime Node range');
            assert(body.includes('complete `config apply`') || body.includes('完整 `config apply`'), 'Missing complete apply guidance');
            assert(body.includes('config language reset') && body.includes('config set statusline-language en'), 'Missing language downgrade guidance');
            assert(/claude-statusline setup --dry-run/u.test(body), 'Missing setup dry-run command');
            assert(/claude-statusline setup(?![ \t]+--dry-run)/u.test(body), 'Missing setup command');
            numericClaims(documentationProse(body), suffix
                ? 'Claude Code hook 为编辑器启动、编辑和清理共预留 ' + NUMBER + ' 分钟'
                : 'The Claude Code hook allows ' + NUMBER + ' minutes for editor startup, editing and cleanup',
            [HOOK_TIMEOUT_SECONDS / 60], 'Claude Code hook timeout differs from the installed integration');
        });
        check(`docs/EDITORS${suffix}.md`, body => {
            const rows = body.split(/\r?\n/u);
            const language = suffix ? 'zh-CN' : 'en';
            for (const [id, keys, object] of [
                ['find-items-and-inspect-requirements', ['guidance.title', 'guidance.overview', 'guidance.requirements'],
                    t('component_detail.type', language, { scope: t('component_detail.main', language), name: t('items.main.thinking.label', language) })],
                ['sample-preview-and-colors', ['explain.title', 'explain.examples', 'explain.requirements', 'preview.subject.whole-draft'],
                    t('component_detail.instance', language, { ordinal: ' #2', state: t('values.off', language) })],
            ] as const) {
                const section = body.split(`<a id="${id}"></a>`)[1]?.split('<a id=')[0];
                for (const key of keys) {
                    const label = t(key, language);
                    assert(section?.includes(`**${label}**`), 'Missing editor item detail label ' + label);
                }
                assert(section?.includes(`**${object}**`), 'Missing current editor detail example ' + object);
            }
            const terminal = rows.find(row => row.startsWith('| `claude-statusline configure` |'));
            const dimensions = terminal?.match(/(\d+)×(\d+)/u);
            assert(dimensions, 'Missing terminal editor minimum size');
            assert.deepEqual(dimensions.slice(1).map(Number), [MIN_COLUMNS, MIN_ROWS], 'Terminal editor minimum size differs from production layout');
            const client = rows.find(row => row.startsWith('| `/statusline-configure-native` |'));
            assert.equal(client?.match(/(\d+\.\d+\.\d+)\+/u)?.[1], NATIVE.minimum.join('.'), 'Client minimum host differs from integration');
            numericClaims(documentationProse(body), suffix
                ? '通过斜杠命令启动的编辑器在 ' + NUMBER + ' 分钟后超时'
                : 'The slash-launched editor times out after ' + NUMBER + ' minutes',
            [DEADLINE_SECONDS / 60], 'Slash-launched editor timeout differs from the terminal bridge');
            const undo = rows.find(row => row.startsWith(suffix ? '| 撤销 |' : '| Undo |'));
            const keyboard = body.split('<a id="keyboard-controls"></a>')[1]?.split('### ', 3);
            for (const [index, surface] of (['terminal', 'native'] as const).entries()) {
                const tabs = keyboard?.[index + 1]?.split(/\r?\n/u).find(row => row.startsWith('| Tab / Shift+Tab'));
                assert(tabs && tabs.includes(tabOrder), surface + ' page order differs from the shared editor');
                if (surface === 'native')
                    assert(tabs.includes(EDITOR_PAGES.map((_, i) => i + 1).join(' / ')), 'Client page numbers differ from the shared editor');
                const key = shortcutAliases(surface, 'list', {}, 'undo');
                assert(undo?.includes(key), 'Missing editor undo preset ' + key);
                const toggle = shortcutAliases(surface, 'list', {}, 'toggle-item').replaceAll('/', ' / ');
                assert(keyboard?.[index + 1]?.includes('| ' + toggle + ' |'), 'Missing ' + surface + ' component toggle presets ' + toggle);
            }
            const eventRefresh = shortcutAliases('terminal', 'refresh-settings', {}, 'event-refresh');
            assert(keyboard?.[1]?.includes('| ' + eventRefresh + ' |'), 'Missing terminal event-only refresh preset ' + eventRefresh);
            const customization = body.split('<a id="customize-keyboard-shortcuts"></a>')[1]?.split('<a id="text-input"></a>')[0];
            for (const key of reservedNativeKeys('save'))
                assert(customization?.includes(key), 'Missing Claude host restriction ' + key);
            const apply = t('shortcuts.action.apply-color', language);
            const colorExample = customization?.split(/\r?\n/u).find(line => line.includes(`**${apply}**`));
            for (const surface of ['terminal', 'native'] as const) {
                const nextRow = shortcutAliases(surface, 'colors', {}, 'preview-row');
                const fallback = shortcutAliases(surface, 'colors', { 'apply-color': nextRow }, 'preview-row');
                assert(nextRow !== fallback && colorExample?.includes(`**${nextRow}**`) && colorExample.includes(`**${fallback}**`),
                    'Color picker fallback example differs from active shortcuts');
            }
            const close = t('native.close.keep', language);
            const saveSection = body.split('<a id="save-cancel-and-recover"></a>')[1]?.split('<a id=')[0];
            assert(saveSection?.includes(`**${close}**`), 'Missing the Client close confirmation default ' + close);
            const presets = body.split('<a id="presets-import-review-and-export"></a>')[1]?.split('<a id=')[0];
            for (const key of ['settings.quick-setup', 'native.settings.quick-setup']) {
                const label = t(key, language);
                assert(presets?.includes('**' + label + '**'), 'Missing the unified editor preset entry ' + label);
            }
            for (const surface of ['terminal', 'native'] as const) {
                const binding = shortcutAliases(surface, 'settings', {}, 'quick-setup');
                assert(presets?.includes('**' + binding + '**'), 'Missing the quick setup shortcut for ' + surface);
            }
        });
        check(`docs/DRAFT_HISTORY${suffix}.md`, body => {
            const language = suffix ? 'zh-CN' : 'en';
            const directions = t('history.comparison.2', language);
            assert(body.includes(`**${directions}**`), 'Missing current file to draft comparison ' + directions);
            for (const surface of ['terminal', 'native'] as const) {
                for (const action of ['compare-saved', 'export-draft', 'discard-to-saved'] as const) {
                    const binding = shortcutAliases(surface, 'history', {}, action);
                    assert(body.includes(`**${binding}**`), 'Missing history action ' + `${action} (${binding})`);
                }
            }
        });
        check(schemes, body => {
            const language = suffix ? 'zh-CN' : 'en';
            const quick = body.split('<a id="editor-quick-setup"></a>')[1]?.split(/\r?\n## /u)[1];
            for (const key of ['settings.quick-setup', 'native.settings.quick-setup', 'quick.reset', 'quick.back', 'quick.review', 'quick.fine_tune',
                'quick.save_stay', 'quick.save_exit', 'quick.choose_target', 'quick.copy', 'quick.powerline.apply']) {
                const label = t(key, language);
                assert(quick?.includes('**' + label + '**'), 'Missing Quick setup control ' + label);
            }
            const counts = body.match(suffix ? /下方([^\s]+?)套完整方案/u : /The (\w+) complete schemes below/u);
            assert.equal(count(counts?.[1] ?? ''), COMPLETE_SCHEMES.length, 'Scheme count differs from registry');
            const originalCount = body.match(suffix ? /^这([^\s]+?)种预设沿用/mu : /^These (\w+) presets use/mu);
            assert.equal(count(originalCount?.[1] ?? ''), originals.length, 'Original preset count differs from registry');
            const groupedPresets = QUICK_GROUPS.flatMap(group => group.ids.map(id => ({ id, group: group.id })));
            assert.deepEqual(groupedPresets.map(preset => preset.id).sort(), PRESET_PRESENTATION.map(preset => preset.id).sort(),
                'Quick setup groups differ from the preset registry');
            for (const isComplete of [true, false]) {
                const heading = isComplete
                    ? (suffix ? '## 内置方案' : '## Built-in schemes')
                    : (suffix ? '### 原有预设' : '### Original presets');
                const expected = groupedPresets.filter(({ id }) => complete.has(id) === isComplete).map(({ group, id }) => {
                    let sequence = 0;
                    const layout = applyPreset(defaults, id, () => 'docs-item-' + ++sequence).layout;
                    const rows = layout.rows.length;
                    const shownLayout = layout.mode === 'auto' ? (suffix ? '自动' : 'Automatic') : rows + (suffix ? ' 行' : rows === 1 ? ' row' : ' rows');
                    return [
                        t('quick.group.' + group, language),
                        '**' + t('presets.' + id, language) + '**',
                        isComplete ? '[`' + id + '`](../examples/schemes/' + id + '.json)' : '`' + id + '`',
                        shownLayout,
                    ];
                });
                assert.deepEqual(presetTable(body, heading), expected, 'Scheme groups, IDs, localized names or layouts differ from the browser');
            }
        });
        for (const base of ['docs/COMPOSITION', 'docs/EXTENSIONS', 'docs/SCHEMES', 'docs/reference/cli', 'docs/USER_GUIDE', 'docs/DISPLAY_ITEMS']) check(base + suffix + '.md', body => {
            // A compatibility range such as v1–v17 is not a current-version claim.
            const schemas = [...body.matchAll(/(?:display schema|显示 schema)\s*v?(\d+)(?![\d–-])/giu)];
            const protocols = [...body.matchAll(/(?:editor protocol|编辑器协议)\s*(\d+)/giu)];
            if (base === 'docs/USER_GUIDE') {
                for (const layout of ['legacy', 'current'] as const)
                    assert(body.includes('`' + roleRelative('native-editor', layout) + '`'),
                        'Native editor preference differs from the ' + layout + ' file rule');
            }
            if (base === 'docs/reference/cli') {
                assert(schemas.length && protocols.length, 'Missing centralized current interface versions');
                const rowLabel = suffix ? 'AgentRow Mod 协议' : 'AgentRow Mod protocol';
                assert(body.includes(`| ${rowLabel} | ${AGENT_ROWS.protocol} |`), 'AgentRow protocol differs from the plugin integration');
                const editor = body.match(/`editor_protocol`\s+(\d+)\b/gu) ?? [];
                assert.deepEqual(editor, [`\`editor_protocol\` ${PACKAGE_COMPATIBILITY.editor_protocol}`], 'Editor protocol differs from package compatibility');
                const declared = body.match(/`agent_rows_protocol`\s+(\d+)\b/gu) ?? [];
                assert.deepEqual(declared, [`\`agent_rows_protocol\` ${PACKAGE_COMPATIBILITY.agent_rows_protocol}`], 'AgentRow protocol differs from package compatibility');
            }
            if (['docs/COMPOSITION', 'docs/EXTENSIONS'].includes(base)) {
                const link = suffix ? 'reference/cli.zh-CN.md#协议与-schema-版本' : 'reference/cli.md#protocol-and-schema-versions';
                assert(body.includes(link), 'Missing centralized version link');
            }
            for (const match of schemas) assert.equal(Number(match[1]), SCHEMA_VERSION, 'Display schema differs from core');
            for (const match of protocols) assert.equal(Number(match[1]), PROTOCOL_VERSION, 'Editor protocol differs from core');
        });
        check(`docs/EXTENSIONS${suffix}.md`, body => {
            for (const kind of ['local', 'github', 'command'] as const) sourceExample(body, kind);
            for (const id of ['github-workflow', 'command-workflow']) example(body, id, 'text');
            example(body, 'source-powershell', 'powershell');
        });
        for (const base of ['docs/COMPOSITION', 'docs/DRAFT_HISTORY']) check(base + suffix + '.md', body => { example(body, 'alignment-review', 'text'); });
        check(`docs/SETUP${suffix}.md`, body => {
            const language = suffix ? 'zh-CN' : 'en';
            for (const key of ['setup.keep', 'setup.keep_defaults', 'setup.choose', 'setup.save', 'setup.integrate']) {
                const label = t(key, language);
                assert(body.includes('**' + label + '**'), 'Missing first-use setup option ' + label);
            }
            example(body, 'setup-powershell', 'powershell');
            setupReplacementPreview(body);
        });
        check(`docs/reference/cli${suffix}.md`, body => {
            displayExample(body);
            displayExample(body, 'scope-label-style-config');
            shortcutPreferenceExample(body, 'shared');
            shortcutPreferenceExample(body, 'scoped');
            const shortcutForms = shortcutHelpText(suffix ? 'zh-CN' : 'en').split('\n')
                .filter(line => line.startsWith('  ')).map(line => 'claude-statusline config shortcuts ' + line.trim());
            assert.deepEqual(example(body, 'cli-shortcuts-syntax', 'text').split('\n'), shortcutForms, 'Shortcut command syntax differs from CLI help');
            const sourceForms = ['cli-source-actions', 'cli-source-bindings']
                .flatMap(id => example(body, id, 'text').split('\n'));
            const sourceHelp = Object.entries(SOURCE_ACTIONS).map(([action, { syntax }]) =>
                'claude-statusline source ' + action + ' ' + syntax.replace(/\n +/gu, ' '));
            assert.deepEqual(sourceForms.sort(), sourceHelp.sort(), 'Source command syntax differs from CLI help');
            for (const id of ['cli-shortcuts-edit', 'cli-shortcuts-transfer']) example(body, id, 'text');
            const lines = body.split(/\r?\n/u);
            const displayRow = lines.filter(line => line.startsWith(suffix ? '| 显示配置 |' : '| Display configuration |') &&
                line.includes(suffix ? '显示 schema' : 'display schema'));
            assert.equal(displayRow.length, 1, 'Expected one display configuration version row');
            const compatibility = displayRow[0]!.split('|')[3]!.trim();
            const displayRange = (suffix ? /^读取 (\d+)–(\d+) 时保留文件原样。/u : /^Reads schemas (\d+)–(\d+) without rewriting\./u).exec(compatibility);
            assert.deepEqual(displayRange?.slice(1).map(Number), PACKAGE_COMPATIBILITY.read.display, 'Display configuration read range differs from core');
            const shortcuts = lines.filter(line => line.startsWith(suffix ? '| 编辑器快捷键偏好 |' : '| Editor shortcut preferences |'));
            assert.equal(shortcuts.length, 1, 'Expected one editor shortcut preference version row');
            const cells = shortcuts[0]!.split('|').map(cell => cell.trim());
            const sharedSchema = shortcutSchema({});
            assert.equal(cells[2], String(EDITOR_SHORTCUTS_SCHEMA_VERSION), 'Editor shortcut preference schema differs from core');
            const range = (suffix ? /^读取 (\d+)–(\d+) 时保留文件原样。/u : /^Reads schemas (\d+)–(\d+) without rewriting\./u).exec(cells[3]!);
            assert.deepEqual(range?.slice(1).map(Number), [sharedSchema, EDITOR_SHORTCUTS_SCHEMA_VERSION], 'Shortcut preference read range differs from core');
            installationLayoutReference(body.replaceAll('\r\n', '\n'), suffix === '.zh-CN');
            const prose = documentationProse(body);
            numericClaims(prose, (suffix ? '文件上限为 ' : 'accept shortcut files up to ') + NUMBER + ' KiB',
                [EDITOR_SHORTCUTS_MAX_BYTES / 1024], 'Shortcut file size limit differs from the reader');
            numericClaims(prose, suffix
                ? 'Schema ' + EDITOR_SHORTCUTS_SCHEMA_VERSION + ' 要求协议 ' + NUMBER + ' 或更新版本'
                : 'Schema ' + EDITOR_SHORTCUTS_SCHEMA_VERSION + ' requires protocol ' + NUMBER + ' or later',
                [SCOPED_SHORTCUTS_PROTOCOL], 'Scoped shortcut protocol threshold differs from package compatibility');
            numericClaims(prose, suffix
                ? '改绑了 pause-progress 的旧 schema ' + sharedSchema + ' 文件要求协议 ' + NUMBER + ' 或更新版本'
                : 'Earlier schema ' + sharedSchema + ' files that override pause-progress require protocol ' + NUMBER + ' or later',
                [PAUSE_PROGRESS_PROTOCOL], 'Legacy progress shortcut protocol threshold differs from package compatibility');
            for (const key of ['display', 'sources'] as const) {
                const rows = lines.filter(row => row.startsWith('| ') && row.includes('`' + key + '`'));
                assert.equal(rows.length, 1, 'Expected one read range for ' + key);
                const bounds = /^\| [^|]+\| `\[(\d+), (\d+)\]` \|$/u.exec(rows[0]!);
                assert.deepEqual(bounds?.slice(1).map(Number), PACKAGE_COMPATIBILITY.read[key], 'Read range differs from package compatibility for ' + key);
            }
            assert.deepEqual(configSetOptions(body).sort(), [...OPTIONS].sort(), 'Set option IDs differ from CLI');
            const iconRow = lines.find(line => line.startsWith('| `icons` |'))?.split('|');
            assert.deepEqual([...(iconRow?.[2] ?? '').matchAll(/`([^`]+)`/gu)].map(match => match[1]), [...FORMAT_CHOICES.icons],
                'Icon styles differ from core');
            assert.equal(iconRow?.[3]?.trim(), '`' + defaults.formatting.icons + '`', 'Icon fallback differs from core');
            for (const id of ['cli-order', 'cli-layout', 'cli-icons', 'cli-semantic-separators', 'cli-profile-target', 'cli-recover', 'cli-repair-preference', 'cli-style-reuse', 'cli-group-reuse', 'cli-diagnose', 'cli-task'])
                example(body, id, 'text');
            for (const id of ['cli-config-target-review', 'cli-diagnostic-redaction']) example(body, id, 'text');
            storageRestoreExample(body);
        });
    }
    const [mainTypeCount, subagentTypeCount] = ['main', 'subagent'].map(scope => ITEMS.filter(item => item.scope === scope).length);
    for (const suffix of ['', '.zh-CN']) {
        const zh = suffix === '.zh-CN';
        for (const base of DEVELOPMENT_CONTENT_PATHS) check(base + suffix + '.md', body => {
            const expected = (value: string, message: string) => assert(body.includes(value), message);
            const storage = (role: FileRole) => {
                for (const layout of ['legacy', 'current'] as const)
                    expected('`' + roleRelative(role, layout) + '`', `Storage path differs from the ${layout} file rule for ${role}`);
            };
            const prose = documentationProse(body);
            const numeric = (pattern: string, values: number[], message: string) => numericClaims(prose, pattern, values, message);
            assert(!/Historical record \(frozen|历史记录（冻结/u.test(body), 'Current development page retains a historical banner');
            assert(!/^At this delivery\b|^本次交付中[，,]/mu.test(body), 'Current development page uses historical delivery framing');
            checkInterfaceVersions(body, { schema: SCHEMA_VERSION, editor: PROTOCOL_VERSION, runtime: RUNTIME_PROTOCOL_VERSION }, base === 'docs/development/live');
            checkNpmScripts(body, scripts);
            const relative = base.slice('docs/development/'.length);
            if (existsSync(join(root, 'docs/development/history/deliveries', relative + '.md')))
                assert(body.includes('history/deliveries/' + relative), 'Missing delivery record link');
            switch (base) {
                case 'docs/development/rendering':
                    for (const host of PERIODIC_HOSTS) {
                        const name = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[host];
                        const description = body.split('\n').find(line => line.includes('runtime/render-refresh.ts)'));
                        assert(description?.includes(name), 'Missing periodic render host: ' + name);
                    }
                    numeric((zh ? '命令刷新间隔为 ' : 'refresh interval of ') + NUMBER + '–' + NUMBER + (zh ? ' 秒' : ' seconds'),
                        [1, FAST_REFRESH_SECONDS], 'Fast main-line cadence differs from the renderer');
                    numeric((zh ? '连续 ' : 'The worker exits after ') + NUMBER + (zh ? ' 秒没有完成一次通信' : ' seconds without a completed exchange'),
                        [RENDER_IDLE_MS / 1000], 'Render worker idle period differs');
                    numeric((zh ? '通信等待上限为 ' : 'The client allows ') + NUMBER + (zh ? ' 毫秒' : ' ms for the exchange'),
                        [RENDER_REPLY_MS], 'Render client reply deadline differs');
                    numeric((zh ? '看门狗在 ' : 'The watchdog requests termination after ') + NUMBER + (zh ? ' 秒' : ' seconds'),
                        [RENDER_WATCHDOG_MS / 1000], 'Render watchdog deadline differs');
                    numeric((zh ? 'Git 刷新最早在 ' : 'Git refresh becomes eligible after ') + NUMBER + (zh ? ' 秒' : ' seconds'),
                        [GIT_REFRESH_MS / 1000], 'Git refresh cadence differs from the renderer');
                    numeric((zh ? '刷新间隔为 ' : 'For timers of ') + NUMBER + '–' + NUMBER +
                        (zh ? ' 秒时，Git 可在样本满 ' : ' seconds, Git can refresh after ') + NUMBER + (zh ? ' 秒时' : ' seconds'),
                        [GIT_PREFETCH_SECONDS, FAST_REFRESH_SECONDS, GIT_PREFETCH_MS / 1000], 'Git prefetch timing differs from the renderer');
                    numeric((zh ? '样本在 ' : 'Samples expire after ') + NUMBER + (zh ? ' 秒' : ' seconds'),
                        [GIT_DISPLAY_MAX_AGE_MS / 1000], 'Git display sample expiry differs from the renderer');
                    numeric((zh ? '预估最多读取 ' : 'A frame estimates up to ') + NUMBER + ' MiB',
                        [Number(FRAME_SCAN_BYTES) / 1048576], 'Transcript scan budget differs from the renderer');
                    numeric((zh ? '未领取的请求在 ' : 'Unclaimed requests expire after ') + NUMBER + (zh ? ' 秒' : ' seconds'),
                        [WORKER_START_MS / 1000], 'Background worker startup deadline differs');
                    numeric((zh ? '来源的 Git 查询共享 ' : 'Source Git queries share a ') + NUMBER + (zh ? ' 毫秒' : ' ms'),
                        [SOURCE_CHECKOUT_MS], 'Source checkout budget differs from the renderer');
                    break;
                case 'docs/development/timer':
                    storage('turns');
                    numeric((zh ? '保留位置，最多 ' : 'position for up to ') + NUMBER + (zh ? ' 秒' : ' seconds'),
                        [ACTIVE_END_GRACE_MS / 1000], 'Active timer completion window differs from the renderer');
                    numeric((zh ? '允许 ' : 'allows ') + NUMBER + (zh ? ' 毫秒的间隔和整秒边界抖动' : ' ms of jitter'),
                        [TIMER_JITTER_MS], 'Running timer display tolerance differs');
                    break;
                case 'docs/development/testing':
                    checkHistoricalCoverage(prose, zh, facts);
                    checkDiagnosticExamples(body);
                    numeric(NUMBER + (zh ? ' 类检查' : ' check categories'), [facts.installedCategories], 'Installed check category count differs');
                    break;
                case 'docs/development/contracts': {
                    checkFileResponsibilityTable(body);
                    numeric(zh ? '全部 ' + NUMBER + ' 项' : 'all ' + NUMBER + ' current OPERATIONS', [OPERATIONS.length], 'Operation count differs from core');
                    for (const operation of OPERATIONS.filter(name => name.endsWith('_editor_shortcuts'))) expected('`' + operation + '`', 'Missing shortcut operation ' + operation);
                    for (const operation of OPERATIONS.filter(name => /^(?:storage|backup)_/u.test(name))) {
                        expected('`' + operation + '`', 'Missing storage operation ' + operation);
                    }
                    numeric(NUMBER + (zh ? ' 个主栏类型和 ' : ' main and ') + NUMBER + (zh ? ' 个子代理类型' : ' subagent types'),
                        [mainTypeCount!, subagentTypeCount!], 'Catalog type count differs from core');
                    const request = exampleJson(body, 'editor-read');
                    requestObject(request, ['protocol_version', 'operation', 'payload'], 'request');
                    assert(isSchema(request.protocol_version, PROTOCOL_VERSION), 'Read example requires the current editor protocol');
                    assert.equal(request.operation, 'read', 'Expected a read operation');
                    requestObject(request.payload, [], 'read payload');
                    const history = body.split(zh ? '<a id="功能契约演进"></a>' : '<a id="feature-contract-evolution"></a>')[1]?.split(/\r?\n### /u)[0];
                    const latest = history?.split(/\r?\n/u).filter(row => /^\| \d+ \|/u.test(row)).at(-1);
                    assert(latest?.startsWith(`| ${PROTOCOL_VERSION} | ${SCHEMA_VERSION} |`), 'Latest protocol history row differs from core');
                    break;
                }
                case 'docs/development/i18n':
                    storage('ui-language');
                    for (const code of LANGUAGES) expected('`' + code + '`', 'Missing language ' + code);
                    break;
                case 'docs/development/node-regional-languages':
                    for (const code of LANGUAGES) expected('`' + code + '`', 'Missing language ' + code);
                    checkHistoricalCoverage(prose, zh, facts);
                    break;
                case 'docs/development/i18n-workflow':
                    numeric(NUMBER + (zh ? ' 组语言组合' : ' language combinations'), [LANGUAGES.length ** 2], 'Language combination count differs from registry');
                    break;
                case 'docs/development/impact-checks':
                    numeric(zh ? NUMBER + ' 分钟的托管作业上限' : 'hosted job limit of ' + NUMBER + ' minutes',
                        [SCOPED_HOSTED_JOB_MS / 60_000], 'Scoped job limit differs from the scheduling policy');
                    break;
                case 'docs/development/live':
                    storage('live');
                    for (const [unit, bound] of [[zh ? ' 个 turn' : ' turns', MAX_TURNS], [zh ? ' 个工具' : ' tools', MAX_TOOLS],
                        [zh ? ' 个任务' : ' tasks', MAX_TASKS], [zh ? ' 个请求' : ' requests', MAX_REQUESTS]] as const)
                        numeric(NUMBER + unit, [bound], 'Runtime bound differs from core: ' + unit);
                    break;
                case 'docs/development/naming':
                    for (const root of NAMING_SOURCE_ROOTS)
                        expected('`' + root + '/`', 'Missing naming check root ' + root);
                    expected('../../tools/checks/test/naming.test.ts', 'Missing naming test entry point');
                    expected('`npm run check`', 'Missing full naming check route');
                    expected('`checks`', 'Missing scoped naming check route');
                    break;
                case 'docs/development/native':
                    storage('native-mod');
                    expected(zh ? '## 外部 TUI' : '## External TUI', 'Missing current External TUI section');
                    expected('A/D/X', 'Missing native control order');
                    break;
                case 'docs/development/ci-maintenance':
                    checkDiagnosticExamples(body);
                    expected('`validation=targeted`', 'Missing manual target selection');
                    numeric((zh ? '最多选 ' : 'Select up to ') + NUMBER + (zh ? ' 项验证作业' : ' verification jobs'),
                        [MAX_TARGETS], 'Diagnostic verification job limit differs');
                    numeric((zh ? '其中最多 ' : 'including at most ') + NUMBER + (zh ? ' 项 macOS 作业' : ' macOS jobs'),
                        [MAX_MACOS], 'Diagnostic macOS job limit differs');
                    numeric(NUMBER + (zh ? ' 项发版 PR 作业' : ' release PR jobs'), [releaseCases.length + 2], 'Release PR job count differs from the matrix');
                    numeric(NUMBER + (zh ? ' 项逻辑' : ' logical'), [facts.logical], 'Logical obligation count differs from the matrix');
                    numeric(NUMBER + (zh ? ' 条完整和 ' : ' full and ') + NUMBER + (zh ? ' 条短历史' : ' short histories'),
                        [facts.fullHistory, facts.shortHistory], 'Installation and Node history split differs from the matrix');
                    numeric(NUMBER + (zh ? ' 个宿主' : ' fixed hosts'), [facts.hosts], 'Host count differs from the matrix');
                    numeric(NUMBER + (zh ? ' 条完整／' : ' full / ') + NUMBER + (zh ? ' 条短历史' : ' short'),
                        [facts.fullHosts, facts.shortHosts], 'Host history split differs from the matrix');
                    break;
                case 'docs/development/README':
                    storage('display');
                    expected('packages/cli/resources/statusline-config/SKILL.md', 'Missing canonical skill path');
                    expected('packages/cli/resources/statusline-configure/SKILL.md', 'Missing canonical skill path');
                    break;
                case 'docs/development/architecture':
                    for (const name of toolDirs) expected(name + '/', 'Missing tools directory ' + name);
                    break;
                case 'docs/development/skill-workflows': {
                    checkGuidedConfigRevision(configureSkill);
                    const segment = zh ? body.match(/顶层动作：(.+?)。/u)?.[1] : body.match(/top-level actions are (.+?)\./u)?.[1];
                    assert(segment, 'Missing skill action list');
                    assert.deepEqual([...segment.matchAll(/`([^`]+)`/gu)].map(match => match[1]), skillActions, 'Skill actions differ from the canonical template');
                    for (const [command, key] of [['config', 'config_description'], ['configure', 'tui_description']] as const)
                        expected('`/statusline-' + command + '` — ' + t('slash.' + key, zh ? 'zh-CN' : 'en'), 'Skill menu description differs from the installed language');
                    expected('`config show --target-summary --json`', 'Missing the guided target read');
                    expected('--expected-revision', 'Missing the guided apply revision');
                    break;
                }
                case 'docs/development/source-command-package-management':
                    numeric((zh ? '命令默认自动间隔 ' : 'Commands start automatic policy at ') + NUMBER + (zh ? ' 秒' : ' seconds'),
                        [facts.initial], 'Automatic interval default differs from source');
                    numeric((zh ? '允许 ' : 'adjustable ') + NUMBER + '–' + NUMBER + (zh ? ' 秒' : ' separately'),
                        [facts.minimum, facts.maximum], 'Automatic interval range differs from source');
                    numeric(zh ? NUMBER + '秒续租、' + NUMBER + '秒过期' : 'renew every ' + NUMBER + ' seconds and expire after ' + NUMBER,
                        [facts.renewalSeconds, facts.leaseSeconds], 'Lease timing differs from source');
                    break;
                case 'docs/development/task-version-review':
                    numeric(zh ? '每 ' + NUMBER + ' 秒读取运行中的任务或作业' : 'checks a running task or job every ' + NUMBER + ' seconds',
                        [ACTIVE_REFRESH_MS / 1000], 'Active terminal refresh interval differs from the scheduler');
                    numeric(zh ? '每 ' + NUMBER + ' 秒读取一次' : 'checks an idle task or an uncertain job every ' + NUMBER + ' seconds',
                        [IDLE_REFRESH_MS / 1000], 'Idle terminal refresh interval differs from the scheduler');
                    numeric(zh ? '重试间隔，最长 ' + NUMBER + ' 秒' : 'retry interval to a maximum of ' + NUMBER + ' seconds',
                        [MAX_REFRESH_BACKOFF_MS / 1000], 'Terminal read retry limit differs from the scheduler');
                    break;
            }
        });
    }
    return errors;
}
