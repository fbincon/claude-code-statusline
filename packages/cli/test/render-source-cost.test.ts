import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILENAME, defaultDisplay } from '@fbincon/statusline-core/config/display';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { SOURCE_REGISTRY_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { definition, parseObservation, SOURCE_FILENAME } from '@fbincon/statusline-core/extensions/model';
import { CommandTimeout } from '@fbincon/statusline-platform/command';
import { lock } from '@fbincon/statusline-platform/files';
import { GitInvocation } from '@fbincon/statusline-platform/git';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
import { renderEnvironment } from '../src/rendering/environment.js';
import { contextFor } from '../src/sources/context.js';
import { SourceObservations } from '../src/sources/observations.js';
import { renderSources } from '../src/sources/rendering.js';
import { setup } from './final-support.js';
import { traced } from './final-cli-support.js';
import { agentConfig, config, rendered } from './render-support.js';

test('a busy frame distinguishes deferred source reads from unbound items without touching providers', async t => {
    const { root } = setup(t), payload = { session_id: 'test', cwd: root };
    const reads = t.mock.method(SourceObservations.prototype, 'readRegistry');
    const views = t.mock.method(SourceObservations.prototype, 'viewSource');
    const git = t.mock.method(GitInvocation.prototype, 'command');
    for (const [language, pending, unbound] of [['en', 'pending', 'unbound'], ['zh-CN', '等待中', '未绑定']] as const) {
        const display = config(['external-value', 'github-pr', 'github-ci'], { statusline_language: language });
        for (const node of display.instances) {
            if (node.type_id === 'external-value' || node.type_id === 'github-pr')
                node.source = { binding: 'fixture', hint: 'Balance' };
        }
        const env = await renderEnvironment(display, payload, { configDir: root, snapshotsOnly: true });
        const text = rendered(payload, display, env);
        assert.equal(text.split('[' + pending + ']').length - 1, 2, text);
        assert.equal(text.split('! [' + unbound + ']').length - 1, 1, text);
        assert.ok(text.includes('Balance') && text.includes('GitHub PR') && text.includes('GitHub CI'), text);
    }
    assert.equal(reads.mock.callCount(), 0);
    assert.equal(views.mock.callCount(), 0);
    assert.equal(git.mock.callCount(), 0);
});

test('five different agent directories share one global JSON observation without Git', async t => {
    const { root } = setup(t);
    const display = defaultDisplay(), node = newInstance('external-value', []);
    display.subagents.instances = [node];
    const reads = t.mock.method(SourceObservations.prototype, 'readRegistry'), views = t.mock.method(SourceObservations.prototype, 'viewSource');
    const git = t.mock.method(GitInvocation.prototype, 'command');
    const payload = { session_id: 'session', cwd: root };
    assert.equal((await renderEnvironment(display, payload, { configDir: root }, true)).source, undefined);
    assert.equal(reads.mock.callCount(), 0);

    const path = join(root, 'value.json'), source = definition({ id: 'shared', revision: 'r1', name: 'Shared', kind: 'json',
        enabled: true, scope: { project: null, session: null, agent: null }, ttl_seconds: 60, settings: { path } });
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({
        version: SOURCE_REGISTRY_VERSION, sources: [source], bindings: [{ id: 'binding', source_id: source.id }], automatic: [],
    }));
    node.source = { binding: 'binding', hint: '' };
    const environment = await renderEnvironment(display, payload, { configDir: root }, true);
    writeFileSync(path, '{"value":42}');
    for (let index = 0; index < 5; ++index) {
        const cwd = join(root, 'worktree-' + index);
        mkdirSync(cwd);
        assert.equal(environment.source!(node, { cwd }, 'agent-' + index).value, 42);
        writeFileSync(path, '{"value":10}');
    }
    assert.equal(reads.mock.callCount(), 1);
    assert.equal(views.mock.callCount(), 1);
    assert.equal(git.mock.callCount(), 0);
    const fresh = await renderEnvironment(display, payload, { configDir: root }, true);
    assert.equal(fresh.source!(node, payload, 'agent-0').value, 10);
});

test('source scope short-circuits Git and eligible providers share only the required checkout fields', async t => {
    const { root } = setup(t), project = projectPaths.canonical(root)!;
    const scope = { project, session: null, agent: null };
    const path = join(root, 'project-value.json'), head = 'a'.repeat(40);
    const common = { name: 'Fixture', revision: 'r1', enabled: true, ttl_seconds: 60 };
    const sources = [
        definition({ ...common, id: 'scoped', kind: 'json', scope, settings: { path } }),
        definition({ ...common, id: 'agent', kind: 'json', scope: { ...scope, session: 'session', agent: 'expected' }, settings: { path } }),
        definition({ ...common, id: 'command', kind: 'command', scope: { project: null, session: null, agent: null },
            settings: { executable: process.execPath, args: [], cwd: project, input: { branch: 'branch', commit: 'head' } } }),
    ];
    const bindings = sources.map(source => ({ id: source.id, source_id: source.id }));
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources, bindings, automatic: [] }));
    writeFileSync(path, '{"value":7}');
    const display = defaultDisplay();
    display.subagents.instances = [];
    const nodes = display.subagents.instances;
    for (const binding of bindings) {
        const node = newInstance('external-value', nodes);
        node.source = { binding: binding.id, hint: '' };
        nodes.push(node);
    }
    const [scoped, agentScoped, command] = nodes;
    const git = t.mock.method(GitInvocation.prototype, 'command', (args: readonly string[]) => ({
        code: 0, stderr: Buffer.alloc(0),
        stdout: Buffer.from(args.includes('--show-toplevel') ? project + '\n' + head + '\n' : 'refs/heads/feature\n'),
    }));
    const views = t.mock.method(SourceObservations.prototype, 'viewSource');
    const payload = { cwd: project, session_id: 'session' };
    const environment = await renderEnvironment(display, payload, { configDir: root }, true);
    assert.equal(environment.source!(agentScoped!, payload, 'other').state, 'mismatch');
    assert.equal(git.mock.callCount(), 0);
    assert.equal(environment.source!(scoped!, payload, 'other').value, 7);
    assert.equal(git.mock.callCount(), 1);
    assert.equal(environment.source!(agentScoped!, payload, 'expected').value, 7);
    assert.equal(environment.source!(command!, payload, 'expected').reason, 'not_refreshed');
    assert.equal(environment.source!(command!, payload, 'other').reason, 'not_refreshed');
    assert.deepEqual(git.mock.calls.map(call => call.arguments[0]), [
        ['rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}'],
        ['rev-parse', '--symbolic-full-name', 'HEAD'],
    ]);
    assert.equal(views.mock.callCount(), 3);
    assert.equal(views.mock.calls[2]!.arguments[1].project, project);
    assert.equal(views.mock.calls[2]!.arguments[1].branch, 'feature');
    assert.equal(views.mock.calls[2]!.arguments[1].head, head);
});

test('a cold command need not discover a project until it has a saved observation', t => {
    const { root } = setup(t), project = projectPaths.canonical(root)!;
    const source = definition({
        id: 'cost', name: 'Cost', revision: 'r1', enabled: true, kind: 'command', ttl_seconds: 60,
        scope: { project: null, session: null, agent: null },
        settings: { executable: process.execPath, args: [], cwd: project, input: { root: 'project', id: 'session' } },
    });
    const node = { ...newInstance('external-value', []), source: { binding: source.id, hint: '' } };
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources: [source],
        bindings: [{ id: source.id, source_id: source.id }], automatic: [] }));
    const git = t.mock.method(GitInvocation.prototype, 'command', () => ({
        code: 0, stdout: Buffer.from(project + '\n' + 'a'.repeat(40) + '\n'), stderr: Buffer.alloc(0),
    }));
    const input = { cwd: project, session_id: 'session' };
    const view = () => renderSources(root, input, 180)(node, input);
    assert.equal(view().reason, 'not_refreshed');
    assert.equal(git.mock.callCount(), 0);
    const context = { project, session: 'session', agent: null, branch: null, head: null };
    const cache = new SourceObservations(root);
    cache.publish(source, context, parseObservation({ value: 7 }, source, context));
    assert.equal(view().value, 7);
    assert.equal(git.mock.callCount(), 1);
    git.mock.mockImplementation(() => { throw new CommandTimeout('unavailable'); });
    assert.equal(view().reason, 'timeout');
    assert.equal(view().value, null);
});

test('an expired checkout never uses the unverified directory as a project scope', t => {
    const { root } = setup(t), project = projectPaths.canonical(root)!;
    const path = join(root, 'project-value.json');
    const scope = { project, session: null, agent: null };
    const node = newInstance('external-value', []);
    const source = definition({ id: 'scope', name: 'Scoped', revision: 'r1', enabled: true,
        kind: 'json', scope, ttl_seconds: 60, settings: { path } });
    node.source = { binding: 'scope', hint: '' };
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources: [source],
        bindings: [{ id: 'scope', source_id: source.id }], automatic: [] }));
    writeFileSync(path, '{"value":99}');
    const payload = { cwd: project, session_id: 'session' };
    const git = t.mock.method(GitInvocation.prototype, 'command', (_args: readonly string[]) => {
        throw new CommandTimeout('fixture exhausted the checkout budget');
    });
    const view = renderSources(root, payload, 100);
    for (const result of [view(node, payload), view(node, payload)]) {
        assert.equal(result.state, 'error');
        assert.equal(result.reason, 'timeout');
        assert.equal(result.value, null);
    }
    assert.equal(git.mock.callCount(), 1);
    git.mock.mockImplementation(() => ({ code: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: not a git repository (or any of the parent directories): .git\n') }));
    assert.equal(renderSources(root, payload, 100)(node, payload).value, 99);
    git.mock.mockImplementation((args: readonly string[]) => {
        if (args.includes('--verify'))
            return { code: 128, stdout: Buffer.from(project + '\n'), stderr: Buffer.from('fatal: Needed a single revision\n') };
        // HEAD is symbolic, but the target ref exists with an unreadable object.
        return { code: 0, stdout: Buffer.from('refs/heads/broken\n'), stderr: Buffer.alloc(0) };
    });
    const broken = renderSources(root, payload, 100)(node, payload);
    assert.equal(broken.reason, 'read_error');
    assert.equal(broken.value, null);
});

test('a live unborn checkout keeps the same project scope as the source worker', t => {
    const { root } = setup(t), repo = join(root, 'repo'), nested = join(repo, 'nested');
    mkdirSync(nested, { recursive: true });
    const overrides = ['user.name=Fixture', 'user.email=fixture@example.invalid', 'commit.gpgsign=false', 'core.hooksPath=' + join(root, 'no-hooks')];
    const run = (...args: string[]) => {
        const result = new GitInvocation(repo, 10_000).command(args, overrides);
        assert.equal(result.code, 0, result.stderr.toString('utf8'));
    };
    run('init', '-q', '-b', 'newborn');
    const project = projectPaths.canonical(nested)!, top = projectPaths.canonical(repo)!;
    const path = join(root, 'value.json'), common = { revision: 'r1', enabled: true, ttl_seconds: 60, name: 'Local value' };
    const scope = { project, session: null, agent: null };
    const sources = [
        definition({ ...common, id: 'nested', kind: 'json', settings: { path }, scope }),
        definition({ ...common, id: 'top', kind: 'json', settings: { path }, scope: { ...scope, project: top } }),
        definition({ ...common, id: 'github', kind: 'github', scope: { ...scope, project: top },
            settings: { repository: 'example/project', account: 'example', branch: null } }),
    ];
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources,
        bindings: sources.map(source => ({ id: source.id, source_id: source.id })), automatic: [] }));
    writeFileSync(path, '{"value":21}');
    const node = (binding: string, type = 'external-value') => ({ ...newInstance(type, []), source: { binding, hint: '' } });
    const input = { cwd: project, session_id: 'session' };
    const manual = contextFor(project, 'session');
    assert.deepEqual(manual, { project, head: null, session: 'session', agent: null, branch: null });
    const newborn = renderSources(root, input, 5000);
    assert.equal(newborn(node('nested'), input).value, 21);
    assert.equal(newborn(node('top'), input).state, 'mismatch');

    run('commit', '-q', '--allow-empty', '-m', 'Fixture');
    run('checkout', '-q', '--detach', 'HEAD');
    const detached = renderSources(root, input, 5000);
    assert.equal(detached(node('nested'), input).state, 'mismatch');
    assert.equal(detached(node('top'), input).value, 21);
    assert.equal(detached(node('github', 'github-pr'), input).reason, 'detached');
});

test('an expired branch probe preserves other source values in the same frame', t => {
    const { root } = setup(t), project = projectPaths.canonical(root)!, path = join(root, 'value.json');
    const scope = { project, session: null, agent: null }, common = { revision: 'r1', enabled: true, ttl_seconds: 60 };
    const local = definition({ ...common, id: 'local', name: 'Local', kind: 'json', scope, settings: { path } });
    const command = definition({ ...common, id: 'command', name: 'Command', kind: 'command', scope,
        settings: { executable: process.execPath, cwd: project, args: [], input: { gitBranch: 'branch' } } });
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources: [local, command],
        bindings: [local, command].map(source => ({ id: source.id, source_id: source.id })), automatic: [] }));
    writeFileSync(path, '{"value":12}');
    const node = (binding: string) => ({ ...newInstance('external-value', []), source: { binding, hint: '' } });
    const git = t.mock.method(GitInvocation.prototype, 'command', (args: readonly string[]) => {
        if (args.includes('--symbolic-full-name'))
            throw new CommandTimeout('fixture exhausted the branch budget');
        return { code: 0, stdout: Buffer.from(project + '\n' + 'a'.repeat(40) + '\n'), stderr: Buffer.alloc(0) };
    });
    const payload = { cwd: project, session_id: 'session' };
    const view = renderSources(root, payload, 100);
    const unavailable = view(node('command'), payload);
    assert.equal(unavailable.reason, 'timeout');
    assert.equal(unavailable.value, null);
    assert.equal(view(node('local'), payload).value, 12);
    assert.equal(view(node('command'), payload).reason, 'timeout');
    assert.equal(git.mock.callCount(), 2);
});

function globalJsonSource(root: string) {
    const path = join(root, 'value.json'), node = newInstance('external-value', []);
    node.source = { binding: 'queue', hint: '' };
    const source = definition({ id: 'queue', name: 'Queue', kind: 'json', revision: 'r1', enabled: true,
        scope: { project: null, session: null, agent: null }, ttl_seconds: 60, settings: { path } });
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources: [source],
        bindings: [{ id: 'queue', source_id: source.id }], automatic: [] }));
    writeFileSync(path, '{"value":42}');
    return { path, node };
}

test('bound source rendering omits management, provider execution and the editor locale catalog', t => {
    const { root } = setup(t), { node } = globalJsonSource(root);
    const display = agentConfig([], { enabled: true }, { scope_labels: 'off' });
    display.instances = [node];
    display.subagents.instances = [node];
    writeFileSync(join(root, CONFIG_FILENAME), JSON.stringify(display));
    const input = JSON.stringify({ session_id: 'session', cwd: root, columns: 120, tasks: [{ id: 'agent', status: 'running' }] });
    for (const operation of ['render', 'render-subagents']) {
        const result = traced(root, [operation], input);
        assert.match(result.stdout, /Queue: 42/u);
        assert.ok(result.modules.some(url => url.endsWith('/sources/observations.js')));
        assert.deepEqual(result.modules.filter(url => /\/(?:config\/service|sources\/(?:service|providers|command|automatic)|source-process|recovery\/files|i18n\/generated-locales)\.js$/u.test(url)), []);
    }
});

test('a render still shows the current JSON value while another process holds the publication lock', t => {
    const { root } = setup(t), { node, path } = globalJsonSource(root);
    const display = config(['model']);
    display.instances.push(node);
    writeFileSync(join(root, CONFIG_FILENAME), JSON.stringify(display));
    const input = JSON.stringify({ cwd: root, model: { id: 'Fixture' } });
    const render = () => {
        // The parent owns the lock until this process exits. A regression
        // that waits for the lock must hit a hard timeout even on POSIX.
        const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/entry.js', import.meta.url)), 'render'], {
            input, encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL',
            env: { ...process.env, CLAUDE_CONFIG_DIR: root, CLAUDE_STATUSLINE_RUNTIME_DIR: join(root, 'runtime') },
        });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, '');
        assert.match(result.stdout, /Fixture/u);
        return result.stdout;
    };
    assert.match(render(), /Queue: 42/u);
    const { root: sourceDir } = new SourceObservations(root), cacheDir = join(sourceDir, 'observations');
    const cache = join(cacheDir, readdirSync(cacheDir)[0]!);
    const before = readFileSync(cache), mode = statSync(cache).mode;
    writeFileSync(path, '{"value":99}');
    const release = lock(join(sourceDir, 'observations.lock'));
    try {
        assert.match(render(), /Queue: 99/u);
        assert.deepEqual(readFileSync(cache), before);
        assert.equal(statSync(cache).mode, mode);
    } finally {
        release();
    }
    assert.match(render(), /Queue: 99/u);
    assert.equal(JSON.parse(readFileSync(cache, 'utf8')).current.value, 99);
});
