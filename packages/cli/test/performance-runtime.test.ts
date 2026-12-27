import test from 'node:test';
import { setup, fs, join, assert } from './runtime-support.js';
import { invoke, subprocess, traced } from './final-cli-support.js';
import { main } from '../src/main.js';

const read = JSON.stringify({ protocol_version: 2, operation: 'read', payload: { session_id: 's', prompt_id: null } });

const directoryArgs = (directory: string) => [
    ['runtime', '--config-dir', directory],
    ['runtime', '--config-dir=' + directory],
];

test('direct runtime preserves protocol results, invalid input and the one MiB boundary', async t => {
    const f = setup(t);
    for (const input of [read, '', '{', '{"protocol_version":2,"protocol_version":2}', '{"protocol_version":NaN}', JSON.stringify({ protocol_version: 999, operation: 'read', payload: {} }), ' '.repeat(1048577)]) {
        const environment = { configDir: f.root, runtime: f.context, stdin: () => input };
        const expected = await invoke(['--language=en', 'runtime'], environment);
        for (const args of [['runtime'], ...directoryArgs(f.root)])
            assert.deepEqual(await invoke(args, environment), expected);
    }
    assert.equal(fs.existsSync(join(f.root, 'statusline-ui.json')), false);
});

test('bare runtime keeps invalid runtime preferences on the existing protocol error boundary', async t => {
    const f = setup(t);
    for (const raw of ['{', '{"schema_version":9}', '{"schema_version":2,"native_timing":true,"live_metrics":false,"unknown":1}', '{"schema_version":2,"native_timing":true,"native_timing":false,"live_metrics":false}']) {
        fs.writeFileSync(join(f.root, 'claude-statusline-runtime.json'), raw);
        const environment = { configDir: f.root, runtime: f.context, stdin: () => read };
        const fast = await invoke(['runtime'], environment);
        assert.equal(fast.status, 2);
        assert.deepEqual(fast, await invoke(['--language=en', 'runtime'], environment));
        assert.equal(fs.readFileSync(join(f.root, 'claude-statusline-runtime.json'), 'utf8'), raw);
    }
});

test('successful Mod runtime uses its explicit directory without loading management or editor modules', t => {
    const f = setup(t), target = join(f.root, '配置 with spaces & sign');
    fs.mkdirSync(target);
    fs.writeFileSync(join(target, 'claude-statusline-runtime.json'), '{"schema_version":2,"native_timing":false,"live_metrics":true}');
    for (const args of [['runtime'], ...directoryArgs(target)]) {
        const result = traced(f.root, args, read);
        assert.equal(JSON.parse(result.stdout).result.enabled, args.length > 1);
        for (const suffix of ['/management/arguments.js', '/config/arguments.js', '/config/service.js',
            '/config/preferences.js', '/config/storage.js', '/config/display.js', '/i18n/generated-locales.js',
            '/tui/dist/src/session.js']) {
            assert.equal(result.modules.some(module => module.endsWith(suffix)), false, suffix);
        }
    }
});

test('Mod runtime reads its bounded input from stdin', t => {
    const f = setup(t);
    const maximum = read.padEnd(1024 * 1024, ' ');
    const args = ['runtime', '--config-dir', f.root];
    const accepted = subprocess(f.root, args, maximum);
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(accepted.stderr, '');
    assert.equal(JSON.parse(accepted.stdout).result.enabled, false);
    const refused = subprocess(f.root, args, maximum + ' ');
    assert.equal(refused.status, 2, refused.stderr);
    assert.equal(refused.stderr, '');
    assert.match(JSON.parse(refused.stdout).error.message, /larger than 1 MiB/);
});

test('direct runtime resolves a linked config directory and honors the explicit path', async t => {
    const f = setup(t), target = join(f.root, '实际 配置'), link = join(f.root, 'linked');
    fs.mkdirSync(target);
    fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    fs.writeFileSync(join(target, 'claude-statusline-runtime.json'), '{"schema_version":2,"native_timing":false,"live_metrics":true}');
    const stdin = () => read;
    const expected = await invoke(['--language=en', 'runtime'], { configDir: target, stdin });
    assert.equal(JSON.parse(expected.stdout).result.enabled, true);
    assert.deepEqual(await invoke(['runtime'], { configDir: link, stdin }), expected);
    for (const args of directoryArgs(link))
        assert.deepEqual(await invoke(args, { configDir: f.root, stdin }), expected);
});

test('runtime help and malformed arguments keep their parser results without reading stdin', async t => {
    const f = setup(t);
    let reads = 0;
    const environment = { configDir: f.root, stdin: () => { reads++; return read; } };
    for (const [options, status] of [
        [['--config-dir'], 2],
        [['--config-dir', '-h'], 2],
        [['--config-dir', f.root, 'extra'], 2],
        [['--config-dir', f.root, '--help'], 0],
    ] as const) {
        const expected = await invoke(['--language=en', 'runtime', ...options], environment);
        assert.equal(expected.status, status);
        assert.deepEqual(await invoke(['runtime', ...options], environment), expected);
    }
    assert.equal(reads, 0);
});

test('unexpected runtime output failure retains the selected directory UI language and status', async t => {
    const f = setup(t), target = join(f.root, 'localized');
    fs.mkdirSync(target);
    fs.writeFileSync(join(target, 'statusline-ui.json'), '{"schema_version":1,"ui_language":"zh-CN"}');
    const run = async (args: string[]) => {
        let stderr = '';
        const status = await main(args, { configDir: f.root, runtime: f.context, stdin: () => read,
            stdout: () => { throw new Error('output blocked'); }, stderr: text => { stderr += text; } });
        return { status, stderr };
    };
    const expected = await run(['--language=zh-CN', 'runtime', '--config-dir', target]);
    assert.equal(expected.status, 2);
    assert.notDeepEqual(await run(['runtime']), expected);
    for (const args of directoryArgs(target))
        assert.deepEqual(await run(args), expected);
});
