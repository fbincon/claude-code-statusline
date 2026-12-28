import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import test from 'node:test';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { RENDER_IDLE_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { nodeBinding, run as runProbe, type ProcessResult } from '@fbincon/statusline-platform/launch';
import { PIPE_LIMIT, type RenderReply } from '@fbincon/statusline-platform/windows-render-pipe';
import { launchInRenderSlot, renderSlot, renderTemporaryRoot } from '@fbincon/statusline-platform/windows-render-slot';
import { windowsCommandEnvironment } from '@fbincon/statusline-platform/windows-source-environment';
import { lock } from '@fbincon/statusline-platform/files';
import { renderBinding } from '../src/rendering/windows-main.js';
import { configDirectory } from '../src/rendering/config-directory.js';
import { gitDisplayLocation, readGitDisplay } from '../src/runtime/git-display-snapshot.js';
import { runtimeContext } from '../src/runtime/context.js';
import { assert, fs, join, setup } from './runtime-support.js';
import { config } from './render-support.js';

const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
const windows = process.platform === 'win32' && process.arch === 'x64';
const body = (session: string, model = 'test') =>
    Buffer.from(JSON.stringify({ session_id: session, version: '2.1.358', model: { id: model } }));

const probe = nodeBinding(fileURLToPath(new URL('windows-render-probe.js', import.meta.url)));
function checked(result: ProcessResult, step: string) {
    assert(!result.timedOut, step + ' timed out');
    assert.equal(result.code, 0, step + ' failed ' + result.stderr);
    assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
}
function client(env: NodeJS.ProcessEnv, cwd = process.cwd()) {
    return async (data: Buffer, target: NonNullable<ReturnType<typeof renderBinding>>): Promise<RenderReply> => {
        const input = Buffer.concat([target.environment, data]).toString('base64');
        const reply = checked(await runProbe(probe, ['request', target.key], input, 5000, env, cwd), 'Render request');
        return reply.state === 'ok' ? { state: 'ok', output: Buffer.from(reply.output, 'base64') } : reply;
    };
}

async function until(predicate: () => boolean | Promise<boolean>, timeout: number, step: string) {
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) {
        if (await predicate()) return;
        await delay(80);
    }
    assert.fail(step + ' timed out');
}

test('worker lookup and one-shot rendering share home expansion and ignore blank environment paths', () => {
    assert.equal(configDirectory('~/.claude'), join(homedir(), '.claude'));
    assert.equal(configDirectory('~\\.claude'), join(homedir(), '.claude'));
    assert.equal(configDirectory(undefined, { CLAUDE_CONFIG_DIR: '' }), join(homedir(), '.claude'));
    assert.equal(configDirectory(undefined, { CLAUDE_CONFIG_DIR: '\t \u3000' }), join(homedir(), '.claude'));
    assert.throws(() => configDirectory(''), /--config-dir requires a path/u);
});

test('render requests bind one installation, project, session, settings revision, terminal and environment', t => {
    const { root } = setup(t), settings = join(root, 'settings.json');
    const env = { CLAUDECODE: '1', CLAUDE_CONFIG_DIR: root, COLUMNS: '160', GIT_DIR: 'first' };
    const packet = body('session');
    const bind = (data = packet, input = env, cwd = root) => renderBinding(data, input, cwd);
    assert.equal(bind(), null);
    fs.writeFileSync(settings, '{}');
    const first = bind()!;
    assert.match(first.key, /^[0-9a-f]{64}$/u);
    assert.deepEqual(bind(body('session', 'new model')), first);
    assert.notEqual(bind(body('other'))!.key, first.key);
    assert.notEqual(bind(packet, env, join(root, 'other'))!.key, first.key);
    assert.notEqual(bind(packet, { ...env, COLUMNS: '60' })!.key, first.key);
    assert.notDeepEqual(bind(packet, { ...env, GIT_DIR: 'second' })!.environment, first.environment);
    assert.equal(bind(packet, { ...env, CLAUDECODE: '' }), null);
    for (const invalid of [Buffer.alloc(0), Buffer.alloc(PIPE_LIMIT), Buffer.from('{'), Buffer.from('{}'), body(''), body('x'.repeat(257))])
        assert.equal(bind(invalid), null);
    fs.writeFileSync(settings, '{"statusLine":null}');
    assert.notEqual(bind()!.key, first.key);
});

test('an installed-style Windows process warms one renderer and rereads the display and payload on each frame',
    { skip: !windows, timeout: 45_000 }, async t => {
        const { root } = setup(t), cfg = join(root, '临时 & settings'), temp = join(root, 'temp');
        fs.mkdirSync(cfg);
        fs.mkdirSync(temp);
        const display = join(cfg, CONFIG_FILENAME), settings = join(cfg, 'settings.json');
        const env = { ...windowsCommandEnvironment(process.env), CLAUDECODE: '1', CLAUDE_CONFIG_DIR: cfg, CLAUDE_STATUSLINE_RENDER_WORKER: '1',
            CLAUDE_STATUSLINE_RUNTIME_DIR: join(root, 'runtime'), TMPDIR: temp, TMP: temp, TEMP: temp, COLUMNS: '120' };
        const statusLine = { type: 'command', command: JSON.stringify(process.execPath) + ' ' + JSON.stringify(entry) + ' render' };
        fs.writeFileSync(display, JSON.stringify(config(['model'])));
        fs.writeFileSync(settings, JSON.stringify({ statusLine }));
        const session = randomUUID(), input = body(session, '最初');
        const run = (data: Buffer, options = env) => {
            const result = spawnSync(process.execPath, [entry, 'render'], {
                env: options, input: data, encoding: 'utf8', windowsHide: true, timeout: 10_000,
            });
            assert.ifError(result.error);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stderr, '');
            return result.stdout;
        };
        const binding = () => renderBinding(input, env)!;
        const request = client(env);
        assert.equal(run(Buffer.from('{')), '');
        assert.match(run(input), /最初/u);
        await delay(500);
        assert.equal((await request(input, binding())).state, 'missing');
        fs.writeFileSync(settings, JSON.stringify({ statusLine: { ...statusLine, refreshInterval: 1 } }));
        assert.match(run(input, { ...env, CLAUDE_STATUSLINE_RENDER_WORKER: '0' }), /最初/u);
        await delay(500);
        assert.equal((await request(input, binding())).state, 'missing');

        const original = fs.readFileSync(settings), current = binding();
        const independent = () => fs.readdirSync(renderTemporaryRoot()).filter(name => name.startsWith('claude-statusline-render-' + current.key + '-'));
        const warm = async (model: string, expected: RegExp) => {
            await until(async () => {
                const reply = await request(body(session, model), current);
                if (reply.state !== 'ok') return false;
                assert.equal(reply.output[0], 1);
                assert.match(reply.output.toString('utf8', 1), expected);
                return true;
            }, 10_000, 'Warm renderer response for ' + model);
        };
        try {
            assert.match(run(input), /最初/u);
            await warm('第二帧', /第二帧/u);
            assert.equal(independent().length, 1);
            assert.match(run(body(session, 'next')), /next/u);
            fs.writeFileSync(display, JSON.stringify(config(['hostname'])));
            await warm('ignored-model', /\S/u);
            assert.doesNotMatch(run(input), /最初/u);
            await delay(100);
            assert.equal((await request(body('wrong-session'), current)).state, 'unavailable');
            await delay(100);
            assert.equal((await request(input, { ...current, environment: Buffer.alloc(32) })).state, 'unavailable');
            fs.writeFileSync(display, JSON.stringify(config(['model'])));
            await warm('fresh', /fresh/u);
            assert.deepEqual(fs.readFileSync(settings), original);
        } finally {
            await until(() => independent().length === 0, RENDER_IDLE_MS + 8000, 'Native copy cleanup');
        }
        assert.equal((await request(input, current)).state, 'missing');
    });

test('a bound Windows renderer collects Git beside the listener and drains both before removing its native copy',
    { skip: !windows, timeout: 50_000 }, async t => {
        const deadline = performance.now() + 43_000;
        const { root } = setup(t), cfg = join(root, 'settings'), cwd = join(root, 'Git 中文 & workspace');
        const runtime = join(root, 'separate runtime');
        for (const path of [cfg, cwd, runtime]) fs.mkdirSync(path);
        // A caller's GIT_DIR or index must never redirect the fixture commit.
        const inherited = windowsCommandEnvironment(process.env);
        for (const name of Object.keys(inherited)) if (name.startsWith('GIT_')) delete inherited[name];
        const env = { ...inherited, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-global'),
            GIT_TERMINAL_PROMPT: '0', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: cfg, CLAUDE_STATUSLINE_RUNTIME_DIR: runtime,
            CLAUDE_STATUSLINE_RENDER_WORKER: '1', COLUMNS: '160' };
        const git = (...args: string[]) => {
            const r = spawnSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8', windowsHide: true, timeout: 10000 });
            assert.ifError(r.error);
            assert.equal(r.status, 0, r.stderr);
        };
        git('init', '--template=', '-q', '-b', 'first-branch');
        git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
            '-c', 'core.hooksPath=' + join(root, 'no-hooks'), 'commit', '--allow-empty', '-qm', 'initial');
        const settings = { statusLine: { type: 'command', command: 'fixture', refreshInterval: 1 } };
        fs.writeFileSync(join(cfg, 'settings.json'), JSON.stringify(settings));
        fs.writeFileSync(join(cfg, CONFIG_FILENAME), JSON.stringify(config(['model', 'git'])));
        const input = Buffer.from(JSON.stringify({ ...JSON.parse(body(randomUUID()).toString()), cwd }));
        const binding = renderBinding(input, env, cwd)!, { key } = binding;
        const query = { cwd, status: true, diff: false, base: null };
        const location = gitDisplayLocation(runtimeContext(cfg, env), query, env);
        let slot = '';
        launchInRenderSlot(key, RENDER_IDLE_MS, value => { slot = value; });
        const folder = renderSlot(key, slot);
        const request = client(env, cwd);
        const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
        const owner = runProbe(probe, ['owner', key, slot], '', remaining, env, cwd);
        const waitFor = (expected: string) => until(async () => {
            const result = await request(input, binding);
            return result.state === 'ok' && result.output.toString('utf8', 1).includes(expected);
        }, 10_000, 'Renderer observation for ' + expected);
        const observe = async () => {
            const release = lock(location.lock, true);
            try {
                await waitFor('test');
                await delay(200);
                await waitFor('test');
                assert.equal(readGitDisplay(location, query), null, 'another process holds the reservation lock');
            } finally { release(); }
            await waitFor('first-branch');
            assert.equal(readGitDisplay(location, query)?.sample?.status?.branch, 'first-branch');
            git('switch', '-qc', 'second-branch');
            await waitFor('second-branch');
            assert.equal(readGitDisplay(location, query)?.sample?.status?.branch, 'second-branch');
            assert(!fs.existsSync(join(cfg, 'git_cache')));
        };
        // Always drain the owner, preserving both errors if the probe and
        // the worker fail independently during the same exchange.
        const results = await Promise.allSettled([
            owner.then(result => assert.equal(checked(result, 'Renderer owner exit').fallbacks, 0)),
            observe(),
        ]);
        const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
        if (errors.length) throw new AggregateError(errors, errors.map(String).join('\n'));
        assert(!fs.existsSync(folder));
    });
