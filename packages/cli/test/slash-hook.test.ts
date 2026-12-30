import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handlePayload, experimentalReason, safeErrorReason, slashHook } from '../src/integration/slash-hook.js';
import { UNAVAILABLE_MESSAGE, type EditorLauncher, type EditorResult } from '../src/integration/editor.js';
import { cliCommandHint } from '../src/integration/command-hint.js';
import { ConfigurationService } from '../src/config/service.js';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import type { CliEnvironment } from '../src/main.js';
import { FEATURE_FILENAME } from '@fbincon/statusline-core/config/backend-preferences';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { readRenderDisplayOrDefault } from '../src/rendering/main.js';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { CONFIG_ACTIONS } from '../src/config/arguments.js';
import { UI_FILENAME } from '../src/config/preferences.js';
import { lifecycle, promptLine } from './lifecycle-support.js';
import { collectTask } from '../src/runtime/tasks/collect.js';
import { t as message } from '@fbincon/statusline-core/i18n/messages';
function setup(t: TestContext) {
    const configDir = mkdtempSync(join(tmpdir(), 'ts03-slash-'));
    t.after(() => { removeTree(configDir); assert.equal(existsSync(configDir), false); });
    const launch = { executable: process.execPath, args: [fileURLToPath(new URL('../src/entry.js', import.meta.url))] };
    return { configDir, launch, hostVersion: () => [2, 1, 288], editor: (() => assert.fail('unexpected editor')) as EditorLauncher };
}
const payload = (command_args: unknown = '', command_name = 'statusline-config') => ({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name, command_args });
const fileSnapshot = (path: string) => ({ bytes: readFileSync(path), mode: statSync(path).mode });
function setFeatureFixture(configDir: string, enabled: boolean): void {
    writeFileSync(join(configDir, FEATURE_FILENAME), JSON.stringify({ schema_version: 1, experimental_slash_tui: enabled }), { mode: 0o600 });
}
for (const explicit of [true, false]) test(`blocked configuration hides only its own timer, with prompt ID: ${explicit}`, async testContext => {
    const harness = lifecycle(testContext);
    harness.rawEvent('UserPromptSubmit', 1, 'human', { prompt: 'A real task' });
    const entry = harness.feed([promptLine('human', 1)]);
    harness.rawEvent('UserPromptSubmit', 3, 'configure', { prompt: '/statusline-configure' });
    let opened!: () => void, complete!: (result: EditorResult) => void;
    const launch = new Promise<void>(resolve => { opened = resolve; });
    const result = new Promise<EditorResult>(resolve => { complete = resolve; });
    const pending = slashHook(() => JSON.stringify({ ...payload('', 'statusline-configure'), session_id: 's', ...(explicit ? { prompt_id: 'configure' } : {}) }), {
        configDir: harness.root, runtime: harness.context, hostVersion: () => [2, 1, 322], editor: () => { opened(); return result; }
    });
    await launch;
    harness.clock(5000000000n);
    assert.equal(harness.render(collectTask(harness.tasks, 's', 'human', entry.last_pt, entry)), '⏱ 0m 02s');
    complete({ outcome: explicit ? 'updated' : 'cancelled', message: 'test outcome' });
    assert.equal(JSON.parse(await pending).decision, 'block');
    assert.equal(harness.state('configure').status, 'ignored');
    assert.equal(harness.state('configure').end_reason, 'blocked_statusline_configure');
    assert.equal(harness.state('human').status, 'running');
    for (const id of [null, 'human', 'configure'])
        assert.equal(harness.render(collectTask(harness.tasks, 's', id, entry.last_pt, entry)), null);
    harness.rawEvent('UserPromptSubmit', 6, 'next', { prompt: 'Next real task' });
    assert.equal(collectTask(harness.tasks, 's', 'next', entry.last_pt, entry)?.prompt_id, 'next');
});
test('configuration expansion never guesses between candidates or changes an unrelated human record', async testContext => {
    const harness = lifecycle(testContext), fixture = { configDir: harness.root, runtime: harness.context };
    harness.rawEvent('UserPromptSubmit', 1, 'human', { prompt: 'A real task' });
    harness.rawEvent('UserPromptSubmit', 2, 'one', { prompt: '/statusline-configure' });
    harness.rawEvent('UserPromptSubmit', 3, 'two', { prompt: '/statusline-configure' });
    const args = { ...payload('--help', 'statusline-configure'), session_id: 's' };
    for (const event of [args, { ...args, prompt_id: 'human' }])
        assert.equal(JSON.parse(await slashHook(() => JSON.stringify(event), fixture)).decision, 'block');
    assert.equal(harness.state('one').status, 'running');
    assert.equal(harness.state('two').status, 'running');
    assert.equal(harness.state('human').status, 'running');
    assert.equal(JSON.parse(await slashHook(() => JSON.stringify({ ...args, prompt_id: 'two' }), fixture)).decision, 'block');
    assert.equal(harness.state('two').status, 'ignored');
    assert.equal(harness.state('one').status, 'running');
    assert.equal(JSON.parse(await slashHook(() => JSON.stringify(args), { ...fixture, runtime: { ...harness.context, sample: () => { throw new Error('clock unavailable'); } } })).decision, 'block');
});
test('tests.integration.test_slash_hook.SlashHookTests.test_empty_arguments_pass_through_to_guided_skill', async (t) => {
    assert.equal(await handlePayload(payload('   '), setup(t)), null);
});
test('tests.integration.test_slash_hook.SlashHookTests.test_unrelated_events_and_commands_are_ignored', async (t) => {
    const f = setup(t);
    for (const data of [{}, { ...payload('show'), hook_event_name: 'UserPromptSubmit' }, { ...payload('show'), expansion_type: 'mcp_prompt' }, payload('show', 'other')])
        assert.equal(await handlePayload(data, f), null);
    assert.deepEqual(readdirSync(f.configDir), []);
});
test('tests.integration.test_slash_hook.SlashHookTests.test_direct_arguments_update_locally_and_block_model_expansion', async (t) => {
    const f = setup(t);
    let result = JSON.parse((await handlePayload(payload('set-items git tokens'), f))!);
    assert.equal(result.decision, 'block');
    assert.ok(result.reason.includes('updated'));
    assert.deepEqual(readRenderDisplayOrDefault(f.configDir).instances.filter(n => n.enabled).map(n => n.id), ['git', 'tokens']);
    result = JSON.parse((await handlePayload(payload('subagents set-items status name tokens'), f))!);
    assert.equal(result.decision, 'block');
    assert.deepEqual(readRenderDisplayOrDefault(f.configDir).subagents.instances.filter(n => n.enabled).map(n => n.id), ['status', 'name', 'tokens']);
    assert.equal(JSON.parse((await handlePayload(payload('set scope-labels always'), f))!).decision, 'block');
    assert.equal(readRenderDisplayOrDefault(f.configDir).scope_labels, 'always');
});
test('an I/O failure keeps the transaction diagnostic without promising an unchanged configuration', async t => {
    const f = setup(t);
    t.mock.method(ConfigurationService.prototype, 'mutate', () => {
        throw new ConfigError('errors.service.configuration_update_failed', { exc: 'rollback pending', suffix: '' }, 'io_error');
    });
    const result = JSON.parse((await handlePayload(payload('set-items git'), f))!);
    assert.deepEqual(result, { decision: 'block', reason: 'configuration update failed: rollback pending' });
});
test('tests.integration.test_slash_hook.SlashHookTests.test_show_returns_configuration_in_block_reason', async (t) => {
    const result = JSON.parse((await handlePayload(payload('show'), setup(t)))!);
    assert.equal(result.decision, 'block');
    assert.ok(result.reason.includes('Items:'));
    assert.ok(result.reason.includes('Installed: no'));
});
test('tests.integration.test_slash_hook.SlashHookTests.test_help_and_invalid_arguments_block_without_changes', async (t) => {
    const f = setup(t);
    assert.ok(JSON.parse((await handlePayload(payload('help'), f))!).reason.includes('Usage:'));
    const result = JSON.parse((await handlePayload(payload('set-items clock'), f))!);
    assert.equal(result.decision, 'block');
    assert.ok(result.reason.includes('was not changed'));
    assert.ok(!existsSync(join(f.configDir, CONFIG_FILENAME)));
});
test('localized slash help advertises every supported action and parser refusals preserve files', async (t) => {
    const f = setup(t), preference = join(f.configDir, UI_FILENAME);
    for (const language of ['en', 'zh-CN'] as const) {
        writeFileSync(preference, JSON.stringify({ schema_version: 1, ui_language: language }), { mode: 0o600 });
        const before = fileSnapshot(preference);
        for (const alias of ['help', '-h', '--help']) {
            const response = await slashHook(() => JSON.stringify(payload(alias)), f);
            assert.equal(response.split('\n').length, 2);
            const { decision, reason } = JSON.parse(response);
            assert.equal(decision, 'block');
            assert.ok(reason.startsWith(language === 'en' ? 'Usage: /statusline-config ' : '用法：/statusline-config '));
            assert.ok(reason.endsWith(CONFIG_ACTIONS.join(', ')));
            assert.match(reason, language === 'en' ? /model turns/u : /模型回合/u);
        }
        for (const [args, en, zh] of [
            ['show --bad-option', 'unrecognized option', '无法识别的参数：--bad-option'],
            ['set colors "off', 'No closing quotation', '引号未闭合'],
            ['"profile" list', 'config profile', 'config profile'],
            ['project list', 'config project', 'config project'],
        ] as const) {
            const { decision, reason } = JSON.parse((await handlePayload(payload(args), f))!);
            assert.equal(decision, 'block');
            assert.ok(reason.includes(language === 'en' ? en : zh), reason);
        }
        assert.equal(await handlePayload(payload('   '), f), null);
        assert.deepEqual(readdirSync(f.configDir), [UI_FILENAME]);
        assert.deepEqual(fileSnapshot(preference), before);
    }
});
test('tests.integration.test_slash_hook.SlashHookTests.test_non_string_arguments_are_rejected', async (t) => {
    const result = JSON.parse((await handlePayload(payload(['show']), setup(t)))!);
    assert.equal(result.decision, 'block');
    assert.ok(result.reason.includes('invalid arguments'));
});
test('tests.integration.test_slash_hook.ExperimentalSlashHookTests.test_empty_arguments_launch_and_every_outcome_blocks_model', async (t) => {
    const f = setup(t);
    setFeatureFixture(f.configDir, true);
    const cases = [
        ['updated', 'Status line configuration updated. Backup: /backup', 'Status line configuration updated. Backup: /backup'],
        ['already-current', 'Status line configuration already current. · Work', 'Status line configuration already current. · Work'],
        ['cancelled', 'Status line configuration unchanged.', 'The external statusline editor closed.'],
        ['interrupted', 'Interactive status line configuration interrupted; no changes were saved.', 'The external statusline editor was interrupted.'],
        ['timed-out', 'Interactive status line configuration timed out; no changes were saved.', 'The external statusline editor reached its time limit.'],
        ['error', 'Interactive status line configuration failed: popup failed', 'Interactive status line configuration failed: popup failed'],
    ] as const;
    for (const [outcome, message, expected] of cases) {
        let calls = 0;
        const result = JSON.parse((await handlePayload(payload('', 'statusline-configure'), { ...f, editor: request => {
            calls++;
            assert.deepEqual(request, { configDir: f.configDir, backend: f.launch, cwd: undefined });
            return { outcome, message };
        } }))!);
        assert.deepEqual(result, { decision: 'block', reason: expected });
        assert.equal(calls, 1);
    }
});
test('external editor exits with an unconfirmed save tell the user how to check the same target', async (t) => {
    const f = setup(t), preference = join(f.configDir, UI_FILENAME);
    for (const language of ['en', 'zh-CN'] as const) {
        writeFileSync(preference, JSON.stringify({ schema_version: 1, ui_language: language }), { mode: 0o600 });
        const before = fileSnapshot(preference);
        for (const outcome of ['cancelled', 'interrupted', 'timed-out', 'error'] as const) {
            const editor: EditorLauncher = () => ({ outcome, save_unconfirmed: true, message: 'Discarded transport message.' });
            const result = await slashHook(() => JSON.stringify(payload('', 'statusline-configure')), { ...f, editor });
            assert.deepEqual(JSON.parse(result), {
                decision: 'block', reason: message('ui.session.external_editor_save_unconfirmed', language),
            });
            assert.equal(result.split('\n').length, 2);
            assert.doesNotMatch(result, /Ctrl\+K|no changes were saved|未保存/u);
            assert.deepEqual(readdirSync(f.configDir), [UI_FILENAME]);
            assert.deepEqual(fileSnapshot(preference), before);
        }
    }
});
test('tests.integration.test_slash_hook.ExperimentalSlashHookTests.test_stable_default_launches_without_a_preference_file', async (t) => {
    const f = setup(t);
    let calls = 0;
    const result = JSON.parse((await handlePayload(payload('', 'statusline-configure'), { ...f, editor: request => { calls++; assert.deepEqual(request.backend, f.launch); return { outcome: 'cancelled', message: 'unchanged' }; } }))!);
    assert.equal(result.decision, 'block');
    assert.equal(calls, 1);
    assert.ok(!existsSync(join(f.configDir, FEATURE_FILENAME)));
});
test('tests.integration.test_slash_hook.ExperimentalSlashHookTests.test_help_and_unsupported_arguments_never_launch', async (t) => {
    const f = setup(t), preference = join(f.configDir, UI_FILENAME);
    for (const language of ['en', 'zh-CN'] as const) {
        writeFileSync(preference, JSON.stringify({ schema_version: 1, ui_language: language }), { mode: 0o600 });
        const before = fileSnapshot(preference), usage = message('slash.tui_usage', language);
        for (const arg of ['help', '-h', '--help']) {
            const result = JSON.parse((await handlePayload(payload(arg, 'statusline-configure'), f))!);
            assert.deepEqual(result, { decision: 'block', reason: usage });
        }
        const unsupported = JSON.parse((await handlePayload(payload('extra --help', 'statusline-configure'), f))!);
        assert.deepEqual(unsupported, { decision: 'block', reason: message('slash.no_arguments', language, { usage }) });
        const invalid = JSON.parse((await handlePayload(payload(['bad'], 'statusline-configure'), f))!);
        assert.deepEqual(invalid, { decision: 'block', reason: message('slash.tui_invalid_arguments', language) });
        assert.deepEqual(readdirSync(f.configDir), [UI_FILENAME]);
        assert.deepEqual(fileSnapshot(preference), before);
    }
});
test('tests.integration.test_slash_hook.ExperimentalSlashHookTests.test_disabled_corrupt_and_suspended_preferences_do_not_launch', async (t) => {
    const f = setup(t), request = payload('', 'statusline-configure'), path = join(f.configDir, FEATURE_FILENAME);
    const reason = async (environment: CliEnvironment = f) => {
        const before = fileSnapshot(path);
        const result = JSON.parse((await handlePayload(request, environment))!);
        assert.equal(result.decision, 'block');
        assert.deepEqual(fileSnapshot(path), before);
        assert.deepEqual(readdirSync(f.configDir), [FEATURE_FILENAME]);
        return result.reason as string;
    };
    setFeatureFixture(f.configDir, false);
    assert.match(await reason(), /disabled.*install --experimental-slash-tui/u);
    assert.ok((await reason()).includes(cliCommandHint(f.launch, 'install', '--experimental-slash-tui', '--config-dir', f.configDir)));
    assert.ok((await reason()).includes(cliCommandHint(f.launch, 'configure', '--config-dir', f.configDir)));
    writeFileSync(path, 'broken');
    const damaged = await reason();
    assert.ok(damaged.includes(cliCommandHint(f.launch, 'recover', '--repair-preference', 'external-editor', '--dry-run', '--config-dir', f.configDir)));
    assert.doesNotMatch(damaged, /install --experimental-slash-tui/u);
    writeFileSync(path, JSON.stringify({ schema_version: 2, experimental_slash_tui: true }));
    assert.match(await reason(), /cannot read the external editor entry preference format/u);
    assert.doesNotMatch(await reason(), /install --experimental-slash-tui/u);
    assert.doesNotMatch(await reason(), /--repair-preference/u);
    setFeatureFixture(f.configDir, true);
    assert.match(await reason({ ...f, hostVersion: () => [2, 1, 257] }), /suspended.*2\.1\.258/u);
    assert.match(await reason({ ...f, hostVersion: () => null }), /claude --version/u);
    const unreadable = setup(t), unreadablePath = join(unreadable.configDir, FEATURE_FILENAME);
    mkdirSync(unreadablePath);
    const invalid = JSON.parse((await handlePayload(request, unreadable))!);
    assert.equal(invalid.decision, 'block');
    assert.match(invalid.reason, /Could not read the external editor entry preference/u);
    assert.doesNotMatch(invalid.reason, /install --experimental-slash-tui/u);
    assert.ok(statSync(unreadablePath).isDirectory());
});
test('tests.integration.test_slash_hook.ExperimentalSlashHookTests.test_unavailable_launcher_returns_documented_fallback', async (t) => {
    const f = setup(t), preference = join(f.configDir, UI_FILENAME);
    const configure = cliCommandHint(f.launch, 'configure', '--config-dir', f.configDir);
    for (const language of ['en', 'zh-CN'] as const) {
        writeFileSync(preference, JSON.stringify({ schema_version: 1, ui_language: language }), { mode: 0o600 });
        const result = JSON.parse((await handlePayload(payload('', 'statusline-configure'), { ...f, editor: () => ({ outcome: 'error', message: UNAVAILABLE_MESSAGE }) }))!);
        assert.deepEqual(result, { decision: 'block', reason: message('slash.unavailable', language, { configure }) });
        assert.ok(result.reason.includes('configure --config-dir'));
    }
});
test('editor boundary preserves exact launch arguments, cwd and bounded Unicode results without starting a terminal', async (t) => {
    const f = setup(t), cwd = '/中文 path', source = '👩'.repeat(2001);
    let requests = 0;
    const response = JSON.parse((await handlePayload({ ...payload('', 'statusline-configure'), cwd }, { ...f, editor: async (request) => { requests++; assert.equal(request.cwd, cwd); assert.deepEqual(request.backend.args, f.launch.args); return { outcome: 'updated', message: source }; } }))!);
    assert.equal(requests, 1);
    assert.equal([...response.reason].length, 2000);
    assert.equal(safeErrorReason('\n  first line  \nsecret\n'), 'first line');
    assert.equal([...safeErrorReason('界'.repeat(501)) as string].length, 500);
    assert.equal(experimentalReason(null), 'Interactive status line configuration failed.');
    const failed = JSON.parse((await handlePayload(payload('', 'statusline-configure'), { ...f, editor: () => { throw new Error('popup unavailable\ninternal detail'); } }))!);
    assert.equal(failed.decision, 'block');
    assert.ok(!failed.reason.includes('internal detail'));
    for (const input of ['{broken', '[]', '{"hook_event_name":1}'])
        assert.equal(await slashHook(() => input, f), '');
    assert.equal(await slashHook(() => { throw new Error('read failed'); }, f), '');
});
