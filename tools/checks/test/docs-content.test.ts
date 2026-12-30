import test from 'node:test';
import assert from 'node:assert/strict';
import { contentDocuments, contentErrors, example, sourceExample } from '../docs-content.js';
import { ITEMS, NODE_TYPES } from '@fbincon/statusline-core/config/catalog';
import { ICON_DISPLAY_SCHEMA, SCHEMA_VERSION, SCOPE_LABEL_STYLE_SCHEMA, defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { EDITOR_SHORTCUTS_FILENAME, EDITOR_SHORTCUTS_SCHEMA_VERSION, OPERATIONS, PROTOCOL_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { shortcutSchema } from '@fbincon/statusline-core/editor/shortcut-map';
import { PACKAGE_COMPATIBILITY, PAUSE_PROGRESS_PROTOCOL, SCOPED_SHORTCUTS_PROTOCOL } from '@fbincon/statusline-core/management/compatibility';
import { LANGUAGES, LANGUAGE_NAMES } from '@fbincon/statusline-core/i18n/registry';
import { EDITOR_SHORTCUTS_MAX_BYTES } from '@fbincon/statusline-cli/config/shortcut-document';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { developmentFacts, sourceReader, type SourceReader } from '../docs-source-facts.js';

const pages = contentDocuments(process.cwd());
test('source command reference rejects missing actions and wrong option names in either language', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/reference/cli${suffix}.md`;
        const original = pages.get(path)!;
        for (const modified of [
            original.replace(/^claude-statusline source release-draft OWNER \[--json\]\r?\n/mu, ''),
            original.replace('source unbind ID --binding', 'source unbind ID --binding-id'),
        ]) {
            const errors = contentErrors(new Map(pages).set(path, modified));
            assert(errors.some(error => error.startsWith(path + ': Source command syntax differs')), path);
        }
    }
});

test('the naming guide covers the checked source directories and test routes in both languages', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/development/naming${suffix}.md`;
        const original = pages.get(path)!;
        for (const [before, after, message] of [
            ['`mods/`', '`mod/`', 'Missing naming check root mods'],
            ['`checks`', '`naming`', 'Missing scoped naming check route'],
        ] as const) {
            const changed = new Map(pages);
            changed.set(path, original.replaceAll(before, after));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':') && error.includes(message)), path);
        }
    }
});

test('manual diagnostic examples and both job limits agree with the selector in both languages', () => {
    const path = (guide: string, zh: boolean) => 'docs/development/' + guide + (zh ? '.zh-CN' : '') + '.md';
    for (const [before, replacement, reason] of [
        [['3 verification jobs', '3 项验证作业'], '4', 'Diagnostic verification job limit'],
        [['2 macOS jobs', '2 项 macOS 作业'], '3', 'Diagnostic macOS job limit'],
        [['windows-2025/2.1.332', 'windows-2025/2.1.332'], 'windows-2025/2.1.999', 'Unknown diagnostic example'],
    ] as const) {
        const changed = new Map(pages);
        for (const zh of [false, true]) {
            const file = path('ci-maintenance', zh);
            const original = before[zh ? 1 : 0];
            const updated = replacement.length === 1 ? replacement + original.slice(1) : replacement;
            changed.set(file, changed.get(file)!.replaceAll(original, updated));
        }
        const errors = contentErrors(changed);
        for (const zh of [false, true]) {
            assert(errors.some(error => error.startsWith(path('ci-maintenance', zh)) && error.includes(reason)), errors.join('\n'));
        }
    }
});
test('current bilingual documentation facts and JSON examples agree with production definitions', () => {
    assert.deepEqual(contentErrors(pages), []);
    // Checkout may already use CRLF. Build each valid variant from LF rather
    // than doubling its CR, which would test malformed text on Windows only.
    const lf = new Map([...pages].map(([path, text]) => [path, text.replaceAll('\r\n', '\n')]));
    for (const ending of ['\n', '\r\n'])
        assert.deepEqual(contentErrors(new Map([...lf].map(([path, text]) => [path, text.replaceAll('\n', ending)]))), []);
});
test('both contracts guides reject an omitted or stale file responsibility', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/development/contracts${suffix}.md`;
        const original = pages.get(path)!;
        const preference = original.match(/^\|\s*`native-editor`\s*\|[^\r\n]*\r?\n/mu)?.[0];
        const migration = original.match(/^\|\s*`migration`\s*\|[^\r\n]*\r?\n/mu)?.[0];
        const takeover = original.match(/^\|\s*`statusline-takeover`\s*\|[^\r\n]*\r?\n/mu)?.[0];
        assert(preference && migration && takeover, path + ' lacks a file responsibility row');
        for (const [row, replacement, message] of [
            [migration, '', 'Missing file responsibilities: migration'],
            [takeover, '', 'Missing file responsibilities: statusline-takeover'],
            [takeover, takeover.replace('`transaction`', '`snapshot`'),
                'statusline-takeover write policy differs from the core file rule'],
            [preference, preference.replace(roleRelative('native-editor', 'legacy'), 'untracked.json'),
                'native-editor legacy path differs from the core file rule'],
            [preference, preference.replace(roleRelative('native-editor', 'current'), 'untracked.json'),
                'native-editor current path differs from the core file rule'],
        ] as const) {
            const changed = new Map(pages);
            changed.set(path, original.replace(row, replacement));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':') && error.includes(message)), path);
        }
    }
});
test('both references require confirmation of the revision from the ordinary backup review', () => {
    const changed = new Map(pages), paths = ['', '.zh-CN'].map(suffix => `docs/reference/cli${suffix}.md`);
    for (const path of paths) {
        const original = pages.get(path)!, reviewed = '--apply --expected-revision STORAGE_REVISION --json';
        assert(original.includes(reviewed));
        changed.set(path, original.replace(reviewed, '--apply --json'));
    }
    const errors = contentErrors(changed);
    for (const path of paths) {
        assert(errors.some(error => error.startsWith(path + ':') &&
            error.includes('Ordinary backup restoration must preview and apply the reviewed revision')), path);
    }
});
test('both contracts guides list the new storage operations by name', () => {
    const changed = new Map(pages), paths = ['', '.zh-CN'].map(suffix => `docs/development/contracts${suffix}.md`);
    for (const path of paths) {
        assert(changed.get(path)!.includes('`backup_restore`'));
        changed.set(path, changed.get(path)!.replaceAll('`backup_restore`', '`backup_apply`'));
    }
    const errors = contentErrors(changed);
    for (const path of paths) {
        assert(errors.some(error => error.startsWith(path + ':') && error.includes('Missing storage operation backup_restore')), path);
    }
});
test('documentation checks reject changed counts, missing IDs/languages/presets and stale contracts', () => {
    for (const suffix of ['', '.zh-CN']) {
        for (const [path, before, after] of [
            [`README${suffix}.md`, ITEMS.filter(item => item.scope === 'main' && !(NODE_TYPES as readonly string[]).includes(item.id)).length + ' ', '999 '],
            [`README${suffix}.md`, LANGUAGE_NAMES[LANGUAGES.at(-1)!], 'Missing language'],
            [`docs/USER_GUIDE${suffix}.md`, '`zh-HK`', '`missing-code`'],
            [`docs/USER_GUIDE${suffix}.md`, suffix ? '65 个主栏指标' : '65 main metrics', suffix ? '999 个主栏指标' : '999 main metrics'],
            [`docs/USER_GUIDE${suffix}.md`, suffix ? '5 个子代理条目' : '5 subagent items', suffix ? '6 个子代理条目' : '6 subagent items'],
            [`docs/USER_GUIDE${suffix}.md`, suffix ? '八套完整显示方案' : 'eight complete display schemes', suffix ? '九套完整显示方案' : 'nine complete display schemes'],
            [`docs/USER_GUIDE${suffix}.md`, suffix ? '**内置方案 · 快速配置**' : '**Built-in presets · Quick setup**', '**Preset**'],
            [`docs/USER_GUIDE${suffix}.md`, suffix ? 'Layout、Settings' : 'Layout and Settings', suffix ? 'Settings、Layout' : 'Settings and Layout'],
            [`docs/USER_GUIDE${suffix}.md`, '^22.0.0 || ^24.0.0', '^20.0.0 || ^24.0.0'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.205', '2.1.999'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.214', '2.1.999'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.205–2.1.322', '2.1.205+'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.326–2.1.332', '2.1.326+'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.326+', '2.1.325+'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.258', '2.1.999'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.287', '2.1.999'],
            [`docs/USER_GUIDE${suffix}.md`, roleRelative('native-editor', 'current'), 'untracked/current.json'],
            [`docs/USER_GUIDE${suffix}.md`, roleRelative('native-editor', 'legacy'), 'untracked/legacy.json'],
            [`docs/USER_GUIDE${suffix}.md`, '2.1.289', '2.1.999'],
            [`docs/reference/cli${suffix}.md`, suffix ? '| AgentRow Mod 协议 | 1 |' : '| AgentRow Mod protocol | 1 |', '| AgentRow | 99 |'],
            [`docs/reference/cli${suffix}.md`, '`agent_rows_protocol` 1', '`agent_rows_protocol` 11'],
            [`docs/USER_GUIDE${suffix}.md`, suffix ? '完整 `config apply`' : 'complete `config apply`', suffix ? '独立 `config apply`' : 'standalone `config apply`'],
            [`docs/USER_GUIDE${suffix}.md`, 'config language reset', 'config language clear'],
            [`docs/USER_GUIDE${suffix}.md`, 'claude-statusline setup --dry-run', 'claude-statusline setup --check'],
            [`docs/USER_GUIDE${suffix}.md`, suffix ? '共预留 31 分钟' : 'hook allows 31 minutes', suffix ? '共预留 10 分钟' : 'hook allows 10 minutes'],
            [`docs/EDITORS${suffix}.md`, '64×18', '63×18'],
            [`docs/EDITORS${suffix}.md`, '2.1.287+', '2.1.999+'],
            [`docs/EDITORS${suffix}.md`, suffix ? 'Layout、Settings' : 'Layout and Settings', suffix ? 'Settings、Layout' : 'Settings and Layout'],
            [`docs/EDITORS${suffix}.md`, '1 / 2 / 3 / 4', '1 / 2 / 4 / 3'],
            [`docs/EDITORS${suffix}.md`, suffix ? '在 30 分钟后超时' : 'times out after 30 minutes', suffix ? '在 31 分钟后超时' : 'times out after 31 minutes'],
            [`docs/EDITORS${suffix}.md`, '| Enter / Space |', '| Space |'],
            [`docs/EDITORS${suffix}.md`, '| E |', '| J |'],
            [`docs/EDITORS${suffix}.md`, 'Ctrl+/', 'Ctrl+F'],
            [`docs/EDITORS${suffix}.md`, 'Ctrl+Z', 'Ctrl+B'],
            [`docs/EDITORS${suffix}.md`, suffix ? '**数据来源与范围**' : '**Data source and scope**', 'Data'],
            [`docs/EDITORS${suffix}.md`, suffix ? '**参考示例**' : '**Reference examples**', 'Example'],
            [`docs/EDITORS${suffix}.md`, suffix ? '**主栏组件类型 · 思考模式**' : '**Main type · Thinking**', 'main:thinking'],
            [`docs/EDITORS${suffix}.md`, suffix ? '**草稿实例 #2 · 关闭**' : '**Draft instance #2 · off**', 'main:i-example'],
            [`docs/EDITORS${suffix}.md`, suffix ? '**整份草稿样例**' : '**Whole draft sample**', '**Selected instance sample**'],
            [`docs/EDITORS${suffix}.md`, '**Ctrl+P**', '**Ctrl+J**'],
            [`docs/EDITORS${suffix}.md`, suffix ? '**继续编辑**' : '**Keep editing**', '**Discard and close**'],
            [`docs/EDITORS${suffix}.md`, suffix ? '**内置方案 · 快速配置**' : '**Built-in presets · Quick setup**',
                suffix ? '**待展开的预设**' : '**Preset to expand**'],
            [`docs/DRAFT_HISTORY${suffix}.md`, suffix ? '**当前文件 → 草稿**' : '**Current file → draft**', '**Draft → current**'],
            [`docs/DRAFT_HISTORY${suffix}.md`, '**C**', '**V**'],
            [`docs/development/ci-maintenance${suffix}.md`, suffix ? '17 项发版 PR 作业' : '17 release PR jobs', suffix ? '65 项发版 PR 作业' : '65 release PR jobs'],
            [`docs/development/rendering${suffix}.md`, '1–5', '1–6'],
            [`docs/development/rendering${suffix}.md`, 'Linux', 'Other OS'],
            [`docs/development/rendering${suffix}.md`, suffix ? '看门狗在 10 秒' : 'watchdog requests termination after 10 seconds', suffix ? '看门狗在 12 秒' : 'watchdog requests termination after 12 seconds'],
            [`docs/development/rendering${suffix}.md`, suffix ? '连续 7 秒' : 'exits after 7 seconds', suffix ? '连续 6 秒' : 'exits after 6 seconds'],
            [`docs/development/rendering${suffix}.md`, suffix ? '320 毫秒' : '320 ms', suffix ? '321 毫秒' : '321 ms'],
            [`docs/development/rendering${suffix}.md`, suffix ? '最早在 3 秒' : 'eligible after 3 seconds', suffix ? '最早在 2 秒' : 'eligible after 2 seconds'],
            [`docs/development/rendering${suffix}.md`, suffix ? 'Git 可在样本满 2 秒时' : 'Git can refresh after 2 seconds', suffix ? 'Git 可在样本满 1 秒时' : 'Git can refresh after 1 second'],
            [`docs/development/rendering${suffix}.md`, suffix ? '样本在 8 秒' : 'Samples expire after 8 seconds', suffix ? '样本在 9 秒' : 'Samples expire after 9 seconds'],
            [`docs/development/rendering${suffix}.md`, '1 MiB', '11 MiB'],
            [`docs/development/rendering${suffix}.md`, suffix ? '请求在 3 秒' : 'requests expire after 3 seconds', suffix ? '请求在 4 秒' : 'requests expire after 4 seconds'],
            [`docs/development/rendering${suffix}.md`, suffix ? '180 毫秒' : '180 ms', suffix ? '1180 毫秒' : '1180 ms'],
            [`docs/development/timer${suffix}.md`, suffix ? '最多 2 秒' : 'up to 2 seconds', suffix ? '最多 3 秒' : 'up to 3 seconds'],
            [`docs/development/timer${suffix}.md`, suffix ? '250 毫秒' : '250 ms', suffix ? '150 毫秒' : '150 ms'],
            [`docs/development/impact-checks${suffix}.md`, suffix ? '360 分钟的托管作业上限' : 'hosted job limit of 360 minutes',
                suffix ? '377 分钟的托管作业上限' : 'hosted job limit of 377 minutes'],
            [`docs/SCHEMES${suffix}.md`, '`quota-cost`', '`wrong-scheme`'],
            [`docs/SCHEMES${suffix}.md`, suffix ? '**查看改动**' : '**Review changes**', '**Apply preset**'],
            [`docs/SCHEMES${suffix}.md`, suffix ? '**实心箭头 + 连续配色**' : '**Solid arrows + continuous colors**', '**Powerline mode**'],
            [`docs/SCHEMES${suffix}.md`, suffix ? '**另存为命名方案**' : '**Save as a named scheme**', '**Save current display**'],
            [`docs/SCHEMES${suffix}.md`, suffix ? '| 额度与费用 | **额度速览**' : '| Quotas & cost | **Quota overview**',
                suffix ? '| 多代理 | **额度速览**' : '| Agents | **Quota overview**'],
            [`docs/SCHEMES${suffix}.md`, suffix ? '**代理工作台**' : '**Agent workbench**', '**Old scheme name**'],
            [`docs/SCHEMES${suffix}.md`, '](../examples/schemes/quota-cost.json)', '](../examples/schemes/quota-watch.json)'],
            [`docs/SCHEMES${suffix}.md`, suffix ? 'narrow-terminal.json) | 自动 |' : 'narrow-terminal.json) | Automatic |',
                suffix ? 'narrow-terminal.json) | 1 行 |' : 'narrow-terminal.json) | 1 row |'],
            [`docs/SCHEMES${suffix}.md`, '`repeated-metrics`', '`wrong-preset`'],
            [`docs/SETUP${suffix}.md`, suffix ? '**选择并预览方案**' : '**Choose and preview a scheme**', '**Expand preset**'],
            [`docs/reference/cli${suffix}.md`, (suffix ? '显示 schema ' : 'display schema ') + SCHEMA_VERSION, (suffix ? '显示 schema 999' : 'display schema 999')],
            [`docs/reference/cli${suffix}.md`, (suffix ? '编辑器协议 ' : 'editor protocol ') + PROTOCOL_VERSION, (suffix ? '编辑器协议 999' : 'editor protocol 999')],
            [`docs/reference/cli${suffix}.md`, (suffix ? '| 编辑器快捷键偏好 | ' : '| Editor shortcut preferences | ') + EDITOR_SHORTCUTS_SCHEMA_VERSION,
                (suffix ? '| 编辑器快捷键偏好 | ' : '| Editor shortcut preferences | ') + (EDITOR_SHORTCUTS_SCHEMA_VERSION + 1)],
            [`docs/reference/cli${suffix}.md`, EDITOR_SHORTCUTS_FILENAME, 'different-shortcuts.json'],
            [`docs/development/contracts${suffix}.md`, '`read_editor_shortcuts`', '`read_shortcut_map`'],
            [`docs/reference/cli${suffix}.md`, `\`[${PACKAGE_COMPATIBILITY.read.sources.join(', ')}]\``, '`[1, 3]`'],
            [`docs/reference/cli${suffix}.md`, `\`[${PACKAGE_COMPATIBILITY.read.display.join(', ')}]\``, '`[1, 2]`'],
            [`docs/reference/cli${suffix}.md`, '`editor_protocol` ' + PACKAGE_COMPATIBILITY.editor_protocol, '`editor_protocol` 999'],
        ] as const) {
            const changed = new Map(pages), original = changed.get(path!)!;
            assert(original.includes(before!), path); changed.set(path!, original.replaceAll(before!, after!));
            assert(contentErrors(changed).some(error => error.startsWith(path! + ':')), path);
        }
        for (const [path, link] of [
            [`docs/COMPOSITION${suffix}.md`, suffix ? 'reference/cli.zh-CN.md#协议与-schema-版本' : 'reference/cli.md#protocol-and-schema-versions'],
            [`docs/EXTENSIONS${suffix}.md`, suffix ? 'reference/cli.zh-CN.md#协议与-schema-版本' : 'reference/cli.md#protocol-and-schema-versions'],
        ] as const) {
            const original = pages.get(path)!, changed = new Map(pages);
            assert(original.includes(link), path);
            changed.set(path, original.replace(link, suffix ? 'reference/cli.zh-CN.md' : 'reference/cli.md'));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':') && error.includes('Missing centralized version link')), path);
        }
        for (const [path, before, replacement] of [
            [`docs/reference/cli${suffix}.md`, (suffix ? '显示 schema ' : 'display schema ') + SCHEMA_VERSION, suffix ? '显示 schema' : 'display schema'],
            [`docs/reference/cli${suffix}.md`, (suffix ? '编辑器协议 ' : 'editor protocol ') + PROTOCOL_VERSION, suffix ? '编辑器协议' : 'editor protocol'],
        ] as const) {
            const original = pages.get(path)!, changed = new Map(pages);
            assert(original.includes(before), path);
            changed.set(path, original.replace(before, replacement));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':') && error.includes('Missing centralized current interface versions')), path);
        }
        const gateRows = suffix
            ? [
                '| 通过命令回调自定义子代理行 | 2.1.205–2.1.322、2.1.326–2.1.332 |',
                '| 通过 AgentRow Mod 自定义子代理行 | 2.1.326+ |',
                '| 子代理生命周期 hooks | 2.1.205+ |',
                '| 自定义子代理行中的显式强度 | 2.1.214–2.1.322、2.1.326+ |',
                '| 带参数 slash 命令的本地执行、外部入口 | 2.1.258+ |',
                '| 会话内 Client 编辑器 | 2.1.287+ |',
                '| 原生计时及高级实时指标采集 | 2.1.289+ |',
            ]
            : [
                '| Custom subagent rows via the command callback | 2.1.205–2.1.322, 2.1.326–2.1.332 |',
                '| Custom subagent rows via the AgentRow Mod | 2.1.326+ |',
                '| Subagent lifecycle hooks | 2.1.205+ |',
                '| Configured effort in custom subagent rows | 2.1.214–2.1.322, 2.1.326+ |',
                '| Local argument-based slash commands, external entry | 2.1.258+ |',
                '| In-session Client editor | 2.1.287+ |',
                '| Native timing and advanced live-metrics collection | 2.1.289+ |',
            ];
        for (const row of gateRows) {
            const path = `docs/USER_GUIDE${suffix}.md`, original = pages.get(path)!;
            assert(original.includes(row), path);
            const changed = new Map(pages); changed.set(path, original.replace(row, ''));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':') && error.includes('Missing requirements row')), path + ': ' + row);
        }
        const missing = new Map(pages);
        for (const base of ['docs/DISPLAY_ITEMS', 'docs/USER_GUIDE']) {
            const path = base + suffix + '.md'; missing.set(path, missing.get(path)!.replaceAll('`git-ahead-behind`', '`unknown-id`'));
        }
        assert(contentErrors(missing).some(error => error.includes('Missing metric ID git-ahead-behind')));
    }
});
test('display documentation distinguishes the editor protocol, read range and written display schemas', () => {
    const legacy = storageDisplay(defaultDisplay()).schema_version;
    const checkPage = (path: string, edited: string, error?: string) => {
        const changed = new Map(pages).set(path, edited);
        const failures = contentErrors(changed);
        if (error) assert(failures.some(failure => failure.startsWith(path + ':') && failure.includes(error)), failures.join('\n'));
        else assert.deepEqual(failures, []);
    };
    for (const suffix of ['', '.zh-CN']) {
        const cli = `docs/reference/cli${suffix}.md`, reference = pages.get(cli)!;
        const iconRow = reference.split(/\r?\n/u).find(line => line.startsWith('| `icons` |'))!;
        checkPage(cli, reference.replace(iconRow, iconRow.replace('`rich`', '`extra`')), 'Icon styles differ from core');
        checkPage(cli, reference.replace(iconRow, iconRow.replace('| `legacy` |', '| `featured` |')), 'Icon fallback differs from core');

        const raw = example(reference, 'display-config', 'json');
        const featured = JSON.parse(raw);
        assert.equal(featured.formatting.icons, 'featured');
        assert.equal(featured.schema_version, ICON_DISPLAY_SCHEMA);
        const compatible = { ...featured, formatting: { ...featured.formatting, icons: 'legacy' } };
        const replaceExample = (value: unknown) => reference.replace(/\r\n/gu, '\n').replace(raw, JSON.stringify(value, null, 2));
        checkPage(cli, replaceExample({ ...featured, schema_version: legacy }), 'icons.schema');
        checkPage(cli, replaceExample({ ...compatible, schema_version: legacy }));
        checkPage(cli, replaceExample({ ...compatible, schema_version: ICON_DISPLAY_SCHEMA }), 'Example must use the storage schema required by its display settings');
        const styleRaw = example(reference, 'scope-label-style-config', 'json');
        const styled = JSON.parse(styleRaw);
        assert.equal(styled.schema_version, SCOPE_LABEL_STYLE_SCHEMA);
        const replaceStyle = (value: unknown) => reference.replace(/\r\n/gu, '\n').replace(styleRaw, JSON.stringify(value, null, 2));
        const restored = { ...styled, scope_label_style: { text: null, foreground: null, background: null } };
        checkPage(cli, replaceStyle(restored), 'Example must use the storage schema required by its display settings');
        const staleRange = suffix ? '读取 1–' + (SCHEMA_VERSION - 1) + ' 时保留文件原样。'
            : 'Reads schemas 1–' + (SCHEMA_VERSION - 1) + ' without rewriting.';
        const rightRange = suffix ? '读取 1–' + SCHEMA_VERSION + ' 时保留文件原样。'
            : 'Reads schemas 1–' + SCHEMA_VERSION + ' without rewriting.';
        assert(reference.includes(rightRange));
        checkPage(cli, reference.replace(rightRange, staleRange), 'Display configuration read range differs from core');

        const contracts = `docs/development/contracts${suffix}.md`, body = pages.get(contracts)!;
        const request = example(body, 'editor-read', 'json');
        const oldRequest = { ...JSON.parse(request), protocol_version: PROTOCOL_VERSION - 1 };
        checkPage(contracts, body.replace(request, JSON.stringify(oldRequest)), 'Read example requires the current editor protocol');
    }
});
test('both languages bind shortcut schemas, commands and downgrade thresholds to production', () => {
    const sharedSchema = shortcutSchema({}), scopedSchema = EDITOR_SHORTCUTS_SCHEMA_VERSION;
    for (const suffix of ['', '.zh-CN']) {
        const reference = `docs/reference/cli${suffix}.md`, original = pages.get(reference)!.replaceAll('\r\n', '\n');
        const shared = example(original, 'editor-shortcuts-shared', 'json');
        const scoped = example(original, 'editor-shortcuts-scoped', 'json');
        const syntax = example(original, 'cli-shortcuts-syntax', 'text');
        const range = suffix ? `读取 ${sharedSchema}–${scopedSchema} 时保留文件原样。` : `Reads schemas ${sharedSchema}–${scopedSchema} without rewriting.`;
        const protocol = (version: number) => suffix ? `协议 ${version} 或更新版本` : `protocol ${version} or later`;
        const limit = (kib: number) => (suffix ? '文件上限为 ' : 'accept shortcut files up to ') + kib + ' KiB';
        for (const [before, after, message] of [
            [range, range.replace(`${sharedSchema}–${scopedSchema}`, `${scopedSchema}–${scopedSchema}`), 'Shortcut preference read range differs from core'],
            [protocol(SCOPED_SHORTCUTS_PROTOCOL), protocol(SCOPED_SHORTCUTS_PROTOCOL - 1), 'Scoped shortcut protocol threshold differs from package compatibility'],
            [protocol(PAUSE_PROGRESS_PROTOCOL), protocol(PAUSE_PROGRESS_PROTOCOL + 1), 'Legacy progress shortcut protocol threshold differs from package compatibility'],
            [shared, JSON.stringify({ ...JSON.parse(shared), schema_version: scopedSchema }), 'Shortcut preference example uses the wrong schema'],
            [scoped, scoped.replace(`"schema_version": ${scopedSchema}`, `"schema_version": ${scopedSchema}.0`), 'Shortcut preference example uses the wrong schema'],
            [scoped, JSON.stringify({ ...JSON.parse(scoped), schema_version: sharedSchema }), 'Shortcut preference example uses the wrong schema'],
            [scoped, scoped.replace('"native": {"save": "J"}', '"native": {"save": "D"}'), 'Invalid shortcut preference example'],
            [scoped, scoped.replace('"terminal": {"save": null}', '"terminal": {"save": "Z"}'), 'Scoped example must select the terminal Save preset'],
            ['<!-- docs-example: editor-shortcuts-scoped -->', '', 'Expected one editor-shortcuts-scoped example'],
            [syntax, syntax.replace(' [--source-revision REV]', ''), 'Shortcut command syntax differs from CLI help'],
            ['<!-- docs-example: cli-shortcuts-transfer -->', '', 'Expected one cli-shortcuts-transfer example'],
            [limit(EDITOR_SHORTCUTS_MAX_BYTES / 1024), limit(64), 'Shortcut file size limit differs from the reader'],
        ] as const) {
            assert(original.includes(before) && before !== after, message);
            const changed = new Map(pages).set(reference, original.replace(before, after));
            assert(contentErrors(changed).some(error => error.startsWith(reference + ':') && error.includes(message)), message);
        }
        const contracts = `docs/development/contracts${suffix}.md`, history = pages.get(contracts)!;
        const current = `| ${PROTOCOL_VERSION} | ${SCHEMA_VERSION} |`;
        assert(history.includes(current));
        assert(contentErrors(new Map(pages).set(contracts, history.replace(current, `| ${PROTOCOL_VERSION - 1} | ${SCHEMA_VERSION} |`)))
            .some(error => error.startsWith(contracts + ':') && error.includes('Latest protocol history row differs from core')));
    }
});
test('documentation examples require unique markers and strict production-compatible JSON', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/EXTENSIONS${suffix}.md`, original = pages.get(path)!;
        for (const [before, after] of [
            ['<!-- docs-example: github-source -->', ''],
            ['<!-- docs-example: command-workflow -->', '<!-- docs-example: removed -->'],
            ['"kind": "github",', '"kind": "github",,'],
            ['"branch": null,', '"branch": "feature/example",'],
            ['"ttl_seconds": 300,', '"ttl_seconds": 300, "ttl_seconds": 301,'],
            ['"ttl_seconds": 300,', '"ttl_seconds": NaN,'],
            ['"timeout_ms": 5000', '"unknown_timeout": 5000'],
        ] as const) {
            assert(original.includes(before));
            const changed = new Map(pages); changed.set(path, original.replaceAll(before, after));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':')), before);
        }
        assert.throws(() => example(original + '\n<!-- docs-example: github-source -->', 'github-source', 'json'));
        assert.throws(() => sourceExample(original.replace('"kind": "command"', '"kind": "github"'), 'command'));
        assert.throws(() => example(original.replace('```text', '```sh'), 'github-workflow', 'text'));
    }
});
test('the setup replacement preview must target install, use dry-run and preserve its quoted directory', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/SETUP${suffix}.md`, original = pages.get(path)!;
        const valid = "install --force --dry-run --config-dir '/path with spaces/claude'";
        assert(original.includes(valid));
        for (const invalid of [valid.replace('install', 'setup'), valid.replace(' --dry-run', ''), valid.replaceAll("'", '')]) {
            const changed = new Map(pages);
            changed.set(path, original.replace(valid, invalid));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':')), invalid);
        }
    }
});
test('CLI option tables reject missing, unknown and duplicate options in either language', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/reference/cli${suffix}.md`, original = pages.get(path)!.replaceAll('\r\n', '\n');
        const row = original.match(/^\| `powerline-padding` \|.*$/mu)![0];
        for (const replacement of ['', row.replace('`powerline-padding`', '`unknown-option`'), row + '\n' + row]) {
            const changed = new Map(pages); changed.set(path, original.replace(row, replacement));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':') && error.includes('Set option IDs differ from CLI')));
        }
        for (const replacement of ['', '<!-- docs-example: cli-order -->\n<!-- docs-example: cli-order -->']) {
            const changed = new Map(pages); changed.set(path, original.replace('<!-- docs-example: cli-order -->', replacement));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':') && error.includes('Expected one cli-order example')));
        }
    }
});

test('development content checks reject changed current facts and historical framing', () => {
    for (const suffix of ['', '.zh-CN']) {
        for (const [path, before, after] of [
            [`docs/development/testing${suffix}.md`, suffix ? '27 类检查' : '27 check categories', suffix ? '20 类检查' : '20 check categories'],
            [`docs/development/testing${suffix}.md`, suffix ? '7 个安装目标' : '7 installation targets', suffix ? '9 个安装目标' : '9 installation targets'],
            [`docs/development/contracts${suffix}.md`, suffix ? `全部 ${OPERATIONS.length} 项` : `all ${OPERATIONS.length} current \`OPERATIONS\``,
                suffix ? `全部 ${OPERATIONS.length - 1} 项` : `all ${OPERATIONS.length - 1} current \`OPERATIONS\``],
            [`docs/development/contracts${suffix}.md`, suffix ? '67 个主栏类型和 17 个子代理类型' : '67 main and 17 subagent types', suffix ? '66 个主栏类型和 17 个子代理类型' : '66 main and 17 subagent types'],
            [`docs/development/i18n${suffix}.md`, '`pt-BR`', '`xx-XX`'],
            [`docs/development/node-regional-languages${suffix}.md`, '`pt-BR`', '`xx-XX`'],
            [`docs/development/node-regional-languages${suffix}.md`, suffix ? '七个安装目标' : 'seven installation targets',
                suffix ? '八个安装目标' : 'eight installation targets'],
            [`docs/development/i18n-workflow${suffix}.md`, suffix ? '144 组语言组合' : '144 language combinations', suffix ? '143 组语言组合' : '143 language combinations'],
            [`docs/development/live${suffix}.md`, suffix ? '1,024 个工具' : '1,024 tools', suffix ? '2,024 个工具' : '2,024 tools'],
            [`docs/development/native${suffix}.md`, 'A/D/X', 'A/X/D'],
            [`docs/development/ci-maintenance${suffix}.md`, suffix ? '35 项逻辑' : '35 logical', suffix ? '40 项逻辑' : '40 logical'],
            [`docs/development/README${suffix}.md`, 'packages/cli/resources/statusline-config/SKILL.md', 'packages/cli/resources/statusline-config/SKILL-none.md'],
            [`docs/development/adaptive-row-scenarios${suffix}.md`, 'history/deliveries/adaptive-row-scenarios', 'history/missing-record'],
            [`docs/development/architecture${suffix}.md`, 'benchmarks/', 'benchmarkz/'],
            [`docs/development/skill-workflows${suffix}.md`, suffix ? '`show`、`list-items`' : '`show`, `list-items`', suffix ? '`show`、`missing-action`' : '`show`, `missing-action`'],
            [`docs/development/skill-workflows${suffix}.md`, '`/statusline-configure` — ', '`/statusline-configure` — obsolete '],
            [`docs/development/source-command-package-management${suffix}.md`, suffix ? '300 秒' : '300 seconds', suffix ? '600 秒' : '600 seconds'],
            [`docs/development/task-version-review${suffix}.md`, suffix ? '每 2 秒' : 'every 2 seconds', suffix ? '每 12 秒' : 'every 12 seconds'],
            [`docs/development/task-version-review${suffix}.md`, suffix ? '每 10 秒' : 'every 10 seconds', suffix ? '每 20 秒' : 'every 20 seconds'],
            [`docs/development/task-version-review${suffix}.md`, suffix ? '最长 30 秒' : 'maximum of 30 seconds', suffix ? '最长 60 秒' : 'maximum of 60 seconds'],
        ] as const) {
            const original = pages.get(path)!, changed = new Map(pages);
            assert(original.includes(before), path);
            changed.set(path, original.replaceAll(before, after));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':')), path + ': ' + before);
        }
        const path = `docs/development/architecture${suffix}.md`, original = pages.get(path)!;
        for (const injection of suffix
            ? ['> **历史记录（冻结于 v3.0.0，2026-01-01）。**\n\n', '本次交付中，页面为当前状态。\n\n', '显示 schema 8 为当前版本。\n\n', '运行 `npm run docs:checkk`。\n\n']
            : ['> **Historical record (frozen at v3.0.0, 2026-01-01).**\n\n', 'At this delivery, the page was current.\n\n', 'Display schema 8 is current.\n\n', 'Run `npm run docs:checkk`.\n\n']) {
            const changed = new Map(pages); changed.set(path, injection + original);
            assert(contentErrors(changed).some(error => error.startsWith(path + ':')), injection);
        }
    }
});

test('numeric declarations reject larger suffix matches, malformed values and conflicting duplicates', () => {
    for (const suffix of ['', '.zh-CN']) {
        const zh = Boolean(suffix);
        for (const [base, before, after] of [
            ['testing', zh ? '7 个安装目标' : '7 installation targets', zh ? '17 个安装目标' : '17 installation targets'],
            ['testing', zh ? '28 个 Node 用例' : '28 Node cases', zh ? '128 个 Node 用例' : '128 Node cases'],
            ['testing', zh ? '22 个固定宿主用例' : '22 fixed host cases', zh ? '116 个固定宿主用例' : '116 fixed host cases'],
            ['testing', zh ? '27 类检查' : '27 check categories', zh ? '127 类检查' : '127 check categories'],
            ['contracts', zh ? '67 个主栏类型和 17 个子代理类型' : '67 main and 17 subagent types', zh ? '167 个主栏类型和 17 个子代理类型' : '167 main and 17 subagent types'],
            ['i18n-workflow', zh ? '144 组语言组合' : '144 language combinations', zh ? '1144 组语言组合' : '1144 language combinations'],
            ['live', zh ? '1,024 个工具' : '1,024 tools', zh ? '11,024 个工具' : '11,024 tools'],
            ['live', zh ? '1,024 个工具' : '1,024 tools', zh ? '1,02 个工具' : '1,02 tools'],
            ['ci-maintenance', zh ? '35 项逻辑' : '35 logical', zh ? '135 项逻辑' : '135 logical'],
            ['ci-maintenance', zh ? '21 条短历史' : '21 short histories', zh ? '26 条短历史' : '26 short histories'],
            ['ci-maintenance', zh ? '17 项发版 PR 作业' : '17 release PR jobs', zh ? '18 项发版 PR 作业' : '18 release PR jobs'],
            ['source-command-package-management', zh ? '300 秒' : '300 seconds', zh ? '1300 秒' : '1300 seconds'],
            ['source-command-package-management', '60–86400', '160–86400'],
            ['source-command-package-management', '60–86400', '60–186400'],
            ['source-command-package-management', zh ? '五秒续租' : 'every five seconds', zh ? '五五秒续租' : 'every fifty-five seconds'],
        ]) {
            const path = `docs/development/${base}${suffix}.md`, original = pages.get(path)!;
            assert(original.includes(before!));
            const changed = new Map(pages); changed.set(path, original.replaceAll(before!, after!));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':')), path + ': ' + after);
        }
        const path = `docs/development/testing${suffix}.md`, original = pages.get(path)!;
        for (const addition of zh
            ? ['另需 18 个安装目标。', '另需 9 个安装目标。']
            : ['Also require 18 installation targets.', 'Also require 9 installation targets.']) {
            const changed = new Map(pages); changed.set(path, original + '\n' + addition);
            assert(contentErrors(changed).some(error => error.startsWith(path + ':')), addition);
        }
    }
});

test('current guides identify complete v2 coverage as historical and reject retired dispatch instructions', () => {
    const guides = ['testing', 'node-regional-languages'].flatMap(base => ['', '.zh-CN'].map(suffix => ({
        path: `docs/development/${base}${suffix}.md`, zh: Boolean(suffix),
    })));
    const rejects = (changed: Map<string, string>, message: string) => {
        const errors = contentErrors(changed);
        for (const { path } of guides)
            assert(errors.some(error => error.startsWith(path + ':') && error.includes(message)), path);
    };
    const unlabeled = new Map(pages);
    for (const { path, zh } of guides) {
        const original = pages.get(path)!;
        const historical = zh ? '历史 v2 覆盖清单包括' : 'The historical v2 coverage inventory lists';
        assert(original.includes(historical), path);
        unlabeled.set(path, original.replace(historical, zh ? '覆盖清单包括' : 'The coverage inventory lists'));
    }
    rejects(unlabeled, 'Missing declaration: Historical v2 coverage inventory');

    for (const [en, zh, message] of [
        ['The current acceptance matrix covers all these cases.', '当前验收矩阵覆盖上述全部用例。', 'Describe the v2 coverage inventory as historical'],
        ['Select `validation=full` to start the diagnostic.', '选择 `validation=full` 开始诊断。', 'Select a targeted CI diagnostic'],
        ['Use the branch-only `tiered-probe` dispatch.', '在分支手工触发 `tiered-probe`。', 'Select a targeted CI diagnostic'],
    ] as const) {
        const changed = new Map(pages);
        for (const { path, zh: translated } of guides) {
            changed.set(path, pages.get(path)! + '\n' + (translated ? zh : en));
        }
        rejects(changed, message);
    }
});

test('current live protocol declarations are required while explicit history and compatibility remain valid', () => {
    for (const suffix of ['', '.zh-CN']) {
        const zh = Boolean(suffix), path = `docs/development/live${suffix}.md`, original = pages.get(path)!;
        for (const [before, after] of [
            [zh ? '运行协议 **3**' : 'Runtime protocol **3**', zh ? '运行协议 **999**' : 'Runtime protocol **999**'],
            [zh ? '当前运行协议 v3' : 'Current runtime protocol v3', zh ? '当前运行协议 v999' : 'Current runtime protocol v999'],
            [zh ? '运行协议 **3**' : 'Runtime protocol **3**', zh ? '接口' : 'The interface'],
            [zh ? '当前运行协议 v3' : 'Current runtime protocol v3', zh ? '该接口' : 'The interface'],
        ]) {
            assert(original.includes(before!));
            const changed = new Map(pages); changed.set(path, original.replace(before!, after!));
            assert(contentErrors(changed).some(error => error.startsWith(path + ':')), after);
        }
        const compatible = new Map(pages);
        compatible.set(path, original + (zh
            ? '\n运行协议 v2 引入历史能力。读取兼容显示 schema v1–v17。\n\n## 协议历史\n\n| 引入 | 版本 |\n| --- | --- |\n| 运行协议 2 | 历史 |\n'
            : '\nRuntime protocol v2 introduced a historical capability. Read-compatible display schema v1–v17.\n\n## Protocol history\n\n| Introduction | Version |\n| --- | --- |\n| Runtime protocol 2 | Historical |\n'));
        assert.deepEqual(contentErrors(compatible), []);
        const duplicate = new Map(pages);
        duplicate.set(path, original + '\n' + (zh ? '当前运行协议 v3 保留兼容行为。' : 'Current runtime protocol v3 retains compatibility.'));
        assert(contentErrors(duplicate).some(error => error.startsWith(path + ':')));
        const currentTable = new Map(pages);
        currentTable.set(path, original + '\n## Current interface\n\n| Current | Version |\n| --- | --- |\n| runtime protocol 999 | Current |\n');
        assert(contentErrors(currentTable).some(error => error.startsWith(path + ':')));
    }
});

test('npm scripts are checked in literal inline commands, supported fences, arguments and continuations without execution', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/development/README${suffix}.md`, original = pages.get(path)!.replaceAll('\r\n', '\n');
        for (const ending of ['\n', '\r\n']) {
            const checkout = original.replaceAll('\n', ending), before = 'npm run build' + ending;
            assert(checkout.includes(before), 'Missing build command mutation target');
            const changed = new Map(pages); changed.set(path, checkout.replace(before, 'npm run builx' + ending));
            assert(contentErrors(changed).some(error => error.includes('Unknown npm script builx')), suffix + ': ' + JSON.stringify(ending));
        }
        for (const language of ['bash', 'sh', 'shell', 'powershell', 'ps1', 'console', 'text']) {
            const fence = (text: string) => '\n```' + language + '\n' + text + '\n```\n';
            const continuation = ['powershell', 'ps1'].includes(language) ? '`' : '\\';
            for (const command of ['npm run no-such-script -- --argument', 'npm run ' + continuation + '\n no-such-script -- --argument',
                'npm run build && npm run no-such-script', 'npm run --prefix mods/statusline-native no-such-script']) {
                const invalid = new Map(pages); invalid.set(path, original + fence(command));
                assert(contentErrors(invalid).some(error => error.startsWith(path + ':') && error.includes('Unknown npm script no-such-script')), language + ': ' + command);
            }
            const valid = new Map(pages);
            valid.set(path, original + fence('# npm run comment-is-not-a-command\necho "npm run quoted-prose"\nnpm run "build" -- --literal "x;y"\nnpm run ' + continuation + '\n clean -- --dry-run\nnpm run --prefix mods/statusline-native typecheck'));
            assert.deepEqual(contentErrors(valid), []);
        }
        for (const command of ['npm run no-such-script -- --argument', 'npm.cmd run no-such-script']) {
            const invalid = new Map(pages); invalid.set(path, original + '\n`' + command + '`\n');
            assert(contentErrors(invalid).some(error => error.includes('Unknown npm script no-such-script')));
        }
    }
});

type Patch = readonly [path: string, before: string, after: string];
function patchedSources(patches: readonly Patch[]): SourceReader {
    const read = sourceReader(process.cwd()), changed = new Map<string, string>();
    for (const [path, before, after] of patches) {
        const original = changed.get(path) ?? read(path); assert(original.includes(before), path + ': ' + before);
        changed.set(path, original.replaceAll(before, after));
    }
    return path => changed.get(path) ?? read(path);
}
test('source changes invalidate old docs and accept corrected docs through the same production fact reader', () => {
    const service = 'packages/cli/src/sources/service.ts', state = 'packages/cli/src/sources/automatic-state.ts';
    const registry = 'packages/core/src/extensions/model.ts', observer = 'mods/statusline-runtime/hooks/observe.ts';
    const cases: { patches: Patch[]; documents: [base: string, enBefore: string, enAfter: string, zhBefore: string, zhAfter: string][] }[] = [
        { patches: [service, state].map(path => [path, "kind === 'command' ? 300", "kind === 'command' ? 600"]),
            documents: [['source-command-package-management', '300 seconds', '600 seconds', '300 秒', '600 秒']] },
        { patches: [
            ...[service, state].map((path): Patch => [path, 'Math.max(60, Math.min(86400', 'Math.max(90, Math.min(86400']),
            ...[service, registry].map((path): Patch => [path, ", 60, 86400, 'interval_seconds'", ", 90, 86400, 'interval_seconds'"]),
        ], documents: [['source-command-package-management', '60–86400', '90–86400', '60–86400', '90–86400']] },
        { patches: [
            ...[service, state].map((path): Patch => [path, 'Math.min(86400,', 'Math.min(43200,']),
            ...[service, registry].map((path): Patch => [path, ", 60, 86400, 'interval_seconds'", ", 60, 43200, 'interval_seconds'"]),
        ], documents: [['source-command-package-management', '60–86400', '60–43200', '60–86400', '60–43200']] },
        { patches: [[observer, '$.clock.every(5000,', '$.clock.every(7000,']],
            documents: [['source-command-package-management', 'every five seconds', 'every seven seconds', '五秒续租', '七秒续租']] },
        { patches: [[state, 'LEASE_MS = 15000', 'LEASE_MS = 30000']],
            documents: [['source-command-package-management', 'expire after fifteen', 'expire after thirty', '十五秒过期', '三十秒过期']] },
        { patches: [['tools/migration/ts-04/test/installed.test.ts', 'i18n_workflow: false }', 'i18n_workflow: false, extra_category: false }']],
            documents: [['testing', '27 check categories', '28 check categories', '27 类检查', '28 类检查']] },
        { patches: [
            ['tools/checks/ci-coverage.ts', "'24.0.0', '24.x'];", "'24.0.0', '24.x', '24.1.0'];"],
            ['tools/checks/runtime-inputs.ts', "'24.x': latest(24)", "'24.x': latest(24), '24.1.0': '24.1.0'"],
        ], documents: [
            ['testing', '28 Node cases', '35 Node cases', '28 个 Node 用例', '35 个 Node 用例'],
            ['node-regional-languages', '28 Node cases', '35 Node cases', '28 个 Node 用例', '35 个 Node 用例'],
            ['ci-maintenance', '35 logical', '42 logical', '35 项逻辑', '42 项逻辑'],
            ['ci-maintenance', '21 short histories', '28 short histories', '21 条短历史', '28 条短历史'],
        ] },
    ];
    for (const { patches, documents } of cases) {
        const read = patchedSources(patches);
        assert(contentErrors(pages, process.cwd(), read).length > 0, patches[0]![1]);
        const corrected = new Map(pages);
        for (const [base, enBefore, enAfter, zhBefore, zhAfter] of documents) for (const suffix of ['', '.zh-CN']) {
            const path = `docs/development/${base}${suffix}.md`, original = corrected.get(path)!;
            const before = suffix ? zhBefore : enBefore, after = suffix ? zhAfter : enAfter;
            assert(original.includes(before)); corrected.set(path, original.replaceAll(before, after));
        }
        for (const ending of ['\n', '\r\n']) assert.deepEqual(contentErrors(new Map([...corrected].map(([path, body]) =>
            [path, body.replaceAll('\r\n', '\n').replaceAll('\n', ending)])), process.cwd(), read), [], patches[0]![1]);
    }
});

test('missing, ambiguous, unparsable and inconsistent production definitions fail closed', () => {
    for (const patches of [
        [['packages/cli/src/sources/automatic-state.ts', 'LEASE_MS = 15000', 'OTHER_LEASE_MS = 15000']],
        [['packages/cli/src/sources/automatic-state.ts', 'LEASE_MS = 15000', 'LEASE_MS = 15000; const LEASE_MS = 15000']],
        [['packages/cli/src/sources/automatic-state.ts', 'LEASE_MS = 15000', 'LEASE_MS = ;']],
        [['packages/cli/src/sources/automatic-state.ts', 'LEASE_MS = 15000', 'LEASE_MS = calculateLease()']],
        [['packages/cli/src/sources/service.ts', "kind === 'command' ? 300", "kind === 'command' ? 600"]],
        [['packages/core/src/extensions/model.ts', ", 60, 86400, 'interval_seconds'", ", 90, 86400, 'interval_seconds'"]],
        [['mods/statusline-runtime/hooks/observe.ts', '$.clock.every(5000,', '$.clock.after(5000,']],
        [['tools/migration/ts-04/test/installed.test.ts', 'i18n_workflow: false }', 'i18n_workflow: false, ...otherChecks }']],
        [['tools/checks/ci-coverage.ts', "'24.0.0', '24.x'];", "'24.0.0', '24.x', '24.1.0'];"]],
    ] as const) {
        const read = patchedSources(patches);
        assert.throws(() => developmentFacts(process.cwd(), read), patches[0][1]);
        assert.throws(() => contentErrors(pages, process.cwd(), read), patches[0][1]);
    }
    assert.throws(() => developmentFacts(process.cwd(), () => { throw new Error('Unavailable source'); }), /Unavailable source/u);
});

test('each CLI reference rejects stale layout paths, capability and preview syntax', () => {
    for (const suffix of ['', '.zh-CN']) {
        const path = `docs/reference/cli${suffix}.md`;
        const original = pages.get(path)!;
        const cases = [
            [roleRelative('display', 'current'), 'ignored/display.json', 'Configuration file paths differ'],
            ['`installation_layout` ' + PACKAGE_COMPATIBILITY.installation_layout, '`installation_layout` 99', 'Installation layout capability differs'],
            ['`runtime_disabled_refresh` ' + PACKAGE_COMPATIBILITY.runtime_disabled_refresh, '`runtime_disabled_refresh` 99', 'Disabled Runtime refresh capability differs'],
            ['claude-statusline migrate --dry-run --json', 'claude-statusline migrate --apply', 'Layout migration example must use the read-only JSON preview'],
        ] as const;
        for (const [before, after, error] of cases) {
            assert(original.includes(before), before);
            const changed = new Map(pages);
            changed.set(path, original.replace(before, after));
            assert(contentErrors(changed).some(message => message.startsWith(path + ':') && message.includes(error)), path + ' must reject ' + after);
        }
    }
});

test('technical guides reject stale layout paths for runtime, plugins and preferences', () => {
    const changed = new Map(pages);
    const expected = [];
    for (const [base, role] of [['live', 'live'], ['timer', 'turns'], ['native', 'native-mod'],
        ['README', 'display'], ['i18n', 'ui-language']] as const) {
        const before = roleRelative(role, 'current');
        for (const suffix of ['', '.zh-CN']) {
            const path = `docs/development/${base}${suffix}.md`;
            const original = pages.get(path)!;
            assert(original.includes(before), path);
            changed.set(path, original.replace(before, 'stale/' + role));
            expected.push([path, role] as const);
        }
    }
    const errors = contentErrors(changed);
    for (const [path, role] of expected) {
        assert(errors.some(error => error.startsWith(path + ':') && error.includes('Storage path differs from the current file rule for ' + role)), path);
    }
});
