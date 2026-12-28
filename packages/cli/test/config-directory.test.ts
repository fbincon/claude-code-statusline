import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { PROTOCOL_VERSION as RUNTIME_PROTOCOL } from '@fbincon/statusline-core/contracts/runtime';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { main } from '../src/main.js';
import { managementPaths } from '../src/management/bootstrap.js';
import { runtimeDirectories } from '../src/runtime/context.js';
import { config } from './render-support.js';

const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
const preferences = 'statusline-ui.json';
const runtimeRead = JSON.stringify({ protocol_version: RUNTIME_PROTOCOL, operation: 'read', payload: { session_id: 's', prompt_id: null } });
const blank = ' \t\u3000';
const emptyOptions = [['--config-dir='], ['--config-dir', ''], ['--config-dir=' + blank], ['--config-dir', blank]];

function fixture(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'statusline-directory-')));
    t.after(() => removeTree(root));
    const home = join(root, 'home'), fallback = join(home, '.claude');
    const configured = join(root, 'configured'), cwd = join(root, 'work');
    for (const path of [fallback, configured, cwd]) {
        mkdirSync(path, { recursive: true, mode: 0o700 });
        writeFileSync(join(path, preferences), '{"schema_version":1,"ui_language":"en"}\n', { mode: 0o600 });
    }
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: configured, PATH: '',
        CLAUDE_STATUSLINE_RUNTIME_DIR: '', CLAUDE_STATUSLINE_SESSIONS_DIR: blank, CLAUDECODE: '', COLUMNS: '120' };
    function run(argv: readonly string[], input = '', overrides: NodeJS.ProcessEnv = {}) {
        const child = spawnSync(process.execPath, [entry, ...argv], {
            cwd, env: { ...env, ...overrides }, input, encoding: 'utf8', windowsHide: true, timeout: 15_000,
        });
        assert.ifError(child.error);
        return { status: child.status, stdout: child.stdout, stderr: child.stderr };
    }
    function language(directory: string): string {
        return JSON.parse(readFileSync(join(directory, preferences), 'utf8')).ui_language;
    }
    return { root, fallback, configured, cwd, run, language };
}

function snapshot(path: string): unknown {
    const info = lstatSync(path);
    return [info.mode, info.isDirectory()
        ? readdirSync(path).sort().map(name => [name, snapshot(join(path, name))])
        : readFileSync(path).toString('base64')];
}

test('[explicit-empty-config] empty directory options fail before touching any candidate directory', t => {
    const f = fixture(t), before = snapshot(f.root);
    for (const option of emptyOptions) {
        for (const args of [['config', ...option, 'language', 'set', 'zh-CN'], ['install', '--dry-run', ...option],
            ['update', '--check', ...option], ['--dry-run', ...option], ['runtime', ...option]]) {
            const result = f.run(args, runtimeRead);
            assert.equal(result.status, 2, JSON.stringify(args));
            assert.equal(result.stdout, '');
            assert.match(result.stderr, /--config-dir requires a path/u);
            assert.deepEqual(snapshot(f.root), before, JSON.stringify(args));
        }
    }
    for (const args of [['task', 'show', '--json', '--session-id', 's', '--config-dir=' + blank],
        ['diagnose', '--input', '-', '--json', '--config-dir', blank]]) {
        const result = f.run(args);
        assert.equal(result.status, 2);
        assert.equal(result.stderr, '');
        assert.equal(JSON.parse(result.stdout).error.code, 'invalid_request');
        assert.deepEqual(snapshot(f.root), before);
    }
});

test('configuration writes honor explicit paths, configured paths, and the home fallback', t => {
    const f = fixture(t);
    assert.equal(f.run(['config', 'language', 'set', 'fr']).status, 0);
    assert.equal(f.language(f.configured), 'fr');
    assert.equal(f.language(f.fallback), 'en');
    assert.equal(f.language(f.cwd), 'en');

    const relative = ' 配置 & $ path';
    const target = join(f.cwd, relative);
    for (const option of [['--config-dir', relative], ['--config-dir=' + relative]]) {
        const result = f.run(['config', ...option, 'language', 'set', 'zh-CN']);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(f.language(target), 'zh-CN');
    }
    for (const selected of [undefined, '', blank]) {
        const result = f.run(['config', 'language', 'set', 'id'], '', { CLAUDE_CONFIG_DIR: selected });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(f.language(f.fallback), 'id');
        assert.equal(f.language(f.configured), 'fr');
        assert.equal(f.language(f.cwd), 'en');
    }
    assert.deepEqual(readdirSync(f.cwd).sort(), [relative, preferences].sort());
});

test('rendering and hooks share the effective directory and stay silent on malformed input', t => {
    const f = fixture(t);
    for (const [directory, label] of [[f.fallback, 'Home label'], [f.configured, 'Environment label'], [f.cwd, 'Working label']] as const) {
        const display = config(['model']);
        display.instances.find(item => item.type_id === 'model')!.options.label = label;
        writeFileSync(join(directory, CONFIG_FILENAME), JSON.stringify(display));
    }
    const input = JSON.stringify({ model: { id: 'test-model', display_name: 'Test model' } });
    assert.match(f.run(['render'], input).stdout, /Environment label/u);
    for (const selected of ['', blank]) {
        const overrides = { CLAUDE_CONFIG_DIR: selected };
        const frame = f.run(['render'], input, overrides);
        assert.equal(frame.status, 0);
        assert.equal(frame.stderr, '');
        assert.match(frame.stdout, /Home label/u);
        const before = snapshot(f.root);
        for (const command of ['render', 'render-subagents', 'hook', 'slash-hook'])
            assert.deepEqual(f.run([command], '{', overrides), { status: 0, stdout: '', stderr: '' });
        assert.deepEqual(snapshot(f.root), before);
    }
    const event = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'fixture', source: 'startup' });
    assert.deepEqual(f.run(['hook'], event, { CLAUDE_CONFIG_DIR: blank }), { status: 0, stdout: '', stderr: '' });
    assert.ok(existsSync(join(f.fallback, 'statusline_runtime', 'active-subagents')));
    assert.equal(existsSync(join(f.configured, 'statusline_runtime')), false);
    assert.equal(existsSync(join(f.cwd, 'statusline_runtime')), false);
});

test('a linked configuration root selects the same installation for commands, rendering, runtime and both hooks', t => {
    const f = fixture(t), alias = join(f.root, 'selected configuration');
    symlinkSync(f.configured, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const env = { CLAUDE_CONFIG_DIR: alias };
    const real = realpathSync.native(f.configured);
    assert.equal(runtimeDirectories(undefined, env).configDir, real);
    writeFileSync(join(real, 'claude-statusline-features.json'), '{"schema_version":1,"experimental_slash_tui":false}', { mode: 0o600 });
    writeFileSync(join(real, 'claude-statusline-runtime.json'), '{"schema_version":2,"native_timing":false,"live_metrics":true}', { mode: 0o600 });
    const display = config(['model']);
    display.instances.find(item => item.type_id === 'model')!.options.label = 'Symlink root';
    writeFileSync(join(real, CONFIG_FILENAME), JSON.stringify(display), { mode: 0o600 });
    assert.match(f.run(['render'], JSON.stringify({ model: { id: 'test-model' } }), env).stdout, /Symlink root/u);
    assert.equal(JSON.parse(f.run(['runtime'], runtimeRead, env).stdout).result.enabled, true);
    const slash = JSON.stringify({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command',
        command_name: 'statusline-configure', command_args: '' });
    assert.match(JSON.parse(f.run(['slash-hook'], slash, env).stdout).reason, /disabled.*install --experimental-slash-tui/u);
    const event = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'linked', source: 'startup' });
    assert.deepEqual(f.run(['hook'], event, env), { status: 0, stdout: '', stderr: '' });
    assert.ok(existsSync(join(real, 'statusline_runtime', 'active-subagents')));
    assert.equal(f.run(['config', '--config-dir', alias, 'language', 'set', 'fr']).status, 0);
    assert.equal(f.language(real), 'fr');
    assert.equal(f.language(f.fallback), 'en');
    assert.equal(f.language(f.cwd), 'en');
});

test('Agent Rows refuses an explicit blank directory without reading its pipe', async t => {
    const f = fixture(t), before = snapshot(f.root);
    let reads = 0;
    for (const invalid of ['', blank]) {
        let stdout = '', stderr = '';
        const status = await main(['render-subagents', '--agent-row-loaded', '--config-dir', invalid], {
            configDir: f.configured, stdin: () => { reads++; return '{}'; },
            stdout: value => { stdout += value; }, stderr: value => { stderr += value; },
        });
        assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: '{"protocol":1,"mode":"pass","rows":[]}\n', stderr: '' });
    }
    assert.equal(reads, 0);
    assert.deepEqual(snapshot(f.root), before);
});

test('relative runtime, cache, and host-session overrides keep their original working directory', t => {
    const f = fixture(t), relative = ' 数据 & path', registry = 'host-session-list';
    const before = snapshot(f.root);
    const blankOverrides = { CLAUDE_CONFIG_DIR: blank, CLAUDE_STATUSLINE_RUNTIME_DIR: '', CLAUDE_STATUSLINE_SESSIONS_DIR: blank };
    assert.deepEqual(runtimeDirectories(f.configured, blankOverrides, f.cwd), {
        configDir: f.configured, runtimeRoot: join(f.configured, 'statusline_runtime'),
        cacheRoot: f.configured, sessionsDir: join(f.configured, 'sessions'),
    });
    const overrides = { CLAUDE_CONFIG_DIR: relative, CLAUDE_STATUSLINE_RUNTIME_DIR: relative, CLAUDE_STATUSLINE_SESSIONS_DIR: registry };
    const external = join(f.cwd, relative), expected = {
        configDir: external, runtimeRoot: external, cacheRoot: external, sessionsDir: join(f.cwd, registry),
    };
    assert.deepEqual(runtimeDirectories(undefined, overrides, f.cwd), expected);
    const worker = managementPaths(['update', '--check', '--config-dir=' + relative], overrides, f.cwd);
    assert.deepEqual(worker.args, ['update', '--check', '--config-dir=' + external]);
    assert.deepEqual(runtimeDirectories(undefined, worker.environment, f.root), expected);
    assert.deepEqual(managementPaths(['update', '--check'], blankOverrides, f.cwd).environment, {});
    for (const option of emptyOptions)
        assert.throws(() => managementPaths(['update', '--check', ...option], overrides, f.cwd), /--config-dir requires a path/u);
    assert.deepEqual(snapshot(f.root), before);
});
