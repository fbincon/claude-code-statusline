import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { LANGUAGES, messageOrigin, t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { CONFIG_ACTIONS } from '../src/config/arguments.js';
import { SOURCE_SWITCHES, SOURCE_VALUE_OPTIONS } from '../src/sources/actions.js';
import { invoke, traced } from './final-cli-support.js';

function fixture(testContext: TestContext) {
    const configDir = mkdtempSync(join(tmpdir(), 'statusline-cli-help-'));
    testContext.after(() => {
        removeTree(configDir);
        assert(!existsSync(configDir));
    });
    const run = (...args: string[]) => invoke(args, { configDir, hostVersion: () => assert.fail('help and source maintenance must stay local') });
    async function help(args: string[], language: Language = 'en') {
        const result = await run('--language', language, ...args, '--help');
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, '');
        return result.stdout;
    }
    return { configDir, run, help };
}

function positionals(help: string, language: Language): Map<string, string> {
    const lines = help.split('\n');
    const start = lines.indexOf(t('cli.positionals', language) + ':');
    const end = lines.indexOf(t('cli.options', language) + ':');
    assert(start >= 0 && end > start);
    const entries = new Map<string, string>();
    for (const line of lines.slice(start + 1, end)) {
        const match = /^ {2}([a-z][a-z0-9-]*)\s+(\S.*)$/u.exec(line);
        if (!match) continue;
        const name = match[1]!;
        assert(!entries.has(name), 'Duplicate help entry for ' + name);
        entries.set(name, match[2]!);
    }
    return entries;
}

test('root help lists the stable CLI commands and each accepts help without creating configuration', async testContext => {
    const f = fixture(testContext);
    const commands = [
        'config', 'configure', 'diagnose', 'doctor', 'hook', 'install', 'migrate', 'recover', 'render',
        'render-subagents', 'rollback', 'runtime', 'setup', 'slash-hook', 'source', 'storage', 'task',
        'ui', 'uninstall', 'update',
    ];
    assert.deepEqual([...positionals(await f.help([]), 'en').keys()].sort(), commands);
    for (const command of commands) assert.match(await f.help([command]), /claude-statusline/u);
    const unknown = await f.run('--language', 'en', 'unknown-command', '--help');
    assert.equal(unknown.status, 2);
    assert.equal(unknown.stdout, '');
    assert.match(unknown.stderr, /unknown command: unknown-command/u);
    assert.deepEqual(readdirSync(f.configDir), []);
});

test('config help covers parser actions and distinguishes component types from instance IDs', async testContext => {
    const f = fixture(testContext);
    const itemKey = 'cli.help.set_one_scoped_item_format_priority_width';
    const instanceKey = 'cli.help.manage_component_instances';
    const expected = [...CONFIG_ACTIONS, 'profile', 'project', 'shortcuts'].sort();
    for (const language of LANGUAGES) {
        const entries = positionals(await f.help(['config'], language), language);
        assert.deepEqual([...entries.keys()].sort(), expected, language);
        if (language === 'en' || language === 'zh-CN') {
            assert.equal(messageOrigin(itemKey, language), language);
            assert.equal(messageOrigin(instanceKey, language), language);
        }
        const item = entries.get('item')!, instance = entries.get('instance')!;
        assert.equal(item, t(itemKey, language));
        assert.equal(instance, t(instanceKey, language));
        assert.notEqual(item, instance);
        assert.notEqual(instance, instanceKey);
        if (language === 'en') {
            assert.match(item, /component type.*multiple matches.*use instance/iu);
            assert.match(instance, /instance ID/iu);
        } else if (language === 'zh-CN') {
            assert.match(item, /组件类型.*多个实例.*instance/u);
            assert.match(instance, /实例 ID/u);
        }
    }
});

test('source help exposes all public actions and their binding maintenance arguments', async testContext => {
    const f = fixture(testContext);
    const expected = [
        'add', 'auto-off', 'auto-on', 'bind', 'bindings', 'cancel', 'cleanup-bindings', 'diagnose', 'disable',
        'edit', 'enable', 'list', 'refresh', 'release-draft', 'remove', 'review', 'status', 'unbind',
    ];
    for (const language of LANGUAGES) {
        const output = await f.help(['source', '--config-dir', f.configDir], language);
        const entries = positionals(output, language);
        assert.deepEqual([...entries.keys()].sort(), expected);
        const actions = output.split(t('cli.positionals', language) + ':')[1]!.split(t('cli.options', language) + ':')[0]!;
        const options = new Set(actions.match(/--[\w-]+/gu));
        assert.deepEqual([...options].sort(), [...SOURCE_VALUE_OPTIONS, ...SOURCE_SWITCHES].sort());
        assert.match(output, /source \[--config-dir PATH\] ACTION/u);
        assert.doesNotMatch(output, /\b_worker\b/u);
        assert.equal(entries.get('bindings'), '[--offset N] [--json]');
        assert.equal(entries.get('cleanup-bindings'), 'BINDING_ID --review REVISION [--json]');
        assert.equal(entries.get('release-draft'), 'OWNER [--json]');
        assert.match(entries.get('unbind')!, /--binding BINDING_ID/u);
        assert.match(entries.get('diagnose')!, /--redact/u);
        assert.match(output, /^  diagnose --redact +\S/mu);
        assert.match(entries.get('refresh')!, /--session ID.*--agent ID/u);
    }
    const trace = traced(f.configDir, ['source', '--help'], '');
    assert(!trace.modules.some(url => url.endsWith('/sources/command.js')));
    assert.deepEqual(readdirSync(f.configDir), []);
});

test('source binding maintenance accepts its advertised arguments and preserves JSON errors', async testContext => {
    const f = fixture(testContext);
    const source = (...args: string[]) => f.run('--language', 'en', 'source', '--config-dir', f.configDir, ...args, '--json');
    const list = await source('bindings', '--offset', '2');
    assert.equal(list.status, 0, list.stderr);
    assert.equal(list.stderr, '');
    const review = JSON.parse(list.stdout);
    assert.equal(review.offset, 2);
    assert.deepEqual(review.rows, []);

    const cleanup = await source('cleanup-bindings', 'absent-binding', '--review', review.revision);
    assert.equal(cleanup.status, 2);
    assert.equal(cleanup.stderr, '');
    assert.equal(JSON.parse(cleanup.stdout).error.code, 'referenced');

    const release = await source('release-draft', 'abandoned-draft');
    assert.equal(release.status, 0, release.stderr);
    assert.equal(release.stderr, '');
    assert.match(JSON.parse(release.stdout).revision, /^[a-f0-9]{64}$/u);

    for (const args of [['constructor', 'value'], ['bindings', 'extra'], ['release-draft'], ['release-draft', 'draft:owner']]) {
        const invalid = await source(...args);
        assert.equal(invalid.status, 2);
        assert.equal(invalid.stderr, '');
        assert.equal(JSON.parse(invalid.stdout).error.code, 'invalid');
    }
});

test('install help names the legacy external editor flag and the explicit timing overrides', async testContext => {
    const f = fixture(testContext);
    for (const language of LANGUAGES) {
        const output = await f.help(['install'], language);
        assert.match(output, /^  --experimental-slash-tui\s+\S/mu);
        assert.match(output, /^  --no-experimental-slash-tui +\S/mu);
        assert.match(output, /^  --live-metrics\s+.*--no-native-timing/mu);
        assert.match(output, /^  --no-live-metrics\s+.*--native-timing/mu);
    }
});
