import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test, { type TestContext } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { renderEnvironment } from '../src/rendering/environment.js';
import { runtimeContext } from '../src/runtime/context.js';
import { displayGit, refreshGit } from '../src/runtime/git-display.js';
import { contextFor, SourceCheckouts } from '../src/sources/context.js';
import { SourceObservations } from '../src/sources/observations.js';
import { renderSources } from '../src/sources/rendering.js';
import { RenderSourceCache } from '../src/sources/render-project-cache.js';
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

function sourceCacheFixture(t: TestContext): string {
    const root = mkdtempSync(join(tmpdir(), 'source checkout cache '));
    t.after(() => { removeTree(root); assert.equal(existsSync(root), false); });
    return projectPaths.canonical(root)!;
}

test('a verified renderer reuses project-only command evidence and drops it when checkout inputs change', t => {
    const root = sourceCacheFixture(t);
    mkdirSync(join(root, 'project'));
    const project = projectPaths.canonical(join(root, 'project'))!;
    const gitDir = join(project, '.git'), head = 'a'.repeat(40), changedHead = 'b'.repeat(40);
    const loose = join(gitDir, 'objects', head.slice(0, 2)), ref = join(gitDir, 'refs', 'heads', 'main');
    mkdirSync(loose, { recursive: true });
    mkdirSync(join(gitDir, 'refs', 'heads'), { recursive: true });
    writeFileSync(join(loose, head.slice(2)), 'fixture object');
    writeFileSync(join(gitDir, 'config'), '[core]\nrepositoryformatversion = 0\n');
    writeFileSync(join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(ref, head + '\n');
    const system = join(root, 'system-config'), global = join(root, 'global-config');
    writeFileSync(system, '[core]\neditor = code\n');
    const path = join(root, 'bin'), gitName = process.platform === 'win32' ? 'git.exe' : 'git';
    mkdirSync(path);
    writeFileSync(join(path, gitName), 'placeholder used only for file identity', { mode: 0o700 });
    const env: NodeJS.ProcessEnv = { PATH: path, PROGRAMDATA: project, GIT_CONFIG_NOSYSTEM: '0', GIT_CONFIG_GLOBAL: global };
    let now = 0;
    const cache = new RenderSourceCache(() => now, env);
    const source = definition({
        id: 'project-value', revision: 'r1', name: 'Cost', enabled: true, kind: 'command', ttl_seconds: 60,
        scope: { project: null, session: null, agent: null },
        settings: { executable: process.execPath, args: [], cwd: project, input: { root: 'project', id: 'session' } },
    });
    const node = { ...newInstance('external-value', []), source: { binding: source.id, hint: '' } };
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources: [source],
        bindings: [{ id: source.id, source_id: source.id }], automatic: [] }));
    const payload = { cwd: project, session_id: 'session' };
    const context = { project, session: 'session', agent: null, branch: null, head: null };
    const observations = new SourceObservations(root);
    observations.publish(source, context, parseObservation({ value: 7 }, source, context));
    let verifiedHead = head, verify = 0, discovery = 0, timeout = false, returnedGlobal = global;
    t.mock.method(GitInvocation.prototype, 'command', (args: readonly string[]) => {
        if (args[0] === 'var') {
            discovery++;
            return { code: 0, stdout: Buffer.from((args[1] === 'GIT_CONFIG_SYSTEM' ? system : returnedGlobal) + '\n'), stderr: Buffer.alloc(0) };
        }
        verify++;
        if (timeout) throw new CommandTimeout('checkout now unavailable');
        return { code: 0, stdout: Buffer.from(project + '\n' + verifiedHead + '\n'), stderr: Buffer.alloc(0) };
    });
    const view = (delivered = true) => {
        cache.begin();
        const result = renderSources(root, payload, 180, cache)(node, payload);
        if (delivered) cache.delivered();
        return result;
    };
    const hasIdentity = (target: string): boolean => {
        const file = statSync(target, { bigint: true });
        return file.ino !== 0n && file.dev !== 0n;
    };
    const identitiesAvailable = [project, gitDir, ref, join(path, gitName)].every(hasIdentity);
    const discoveryExpected = identitiesAvailable ? 2 : 0;
    assert.equal(view(false).value, 7);
    assert.equal(discovery, 0);
    assert.equal(view().value, 7);
    assert.equal(discovery, discoveryExpected, 'config path discovery takes place only after delivery');
    assert.equal(verify, identitiesAvailable ? 3 : 2, 'the first ACK can seed a verified project after discovery');
    assert.equal(view(false).value, 7);
    assert.equal(verify, 3);
    assert.equal(view().value, 7);
    assert.equal(verify, identitiesAvailable ? 3 : 4, 'the next frame can use that verified project');

    now = 1000;
    // New siblings of the repository and its config must not force a Git
    // process. The parents' identity and every actual config are still checked.
    mkdirSync(join(project, 'build-output'));
    writeFileSync(join(root, 'temporary-artifact'), 'artifact');
    assert.equal(view().value, 7);
    assert.equal(verify, identitiesAvailable ? 3 : 5);
    now = 4001;
    if (identitiesAvailable) {
        assert.equal(view(false).value, 7);
        assert.equal(verify, 4);
    }
    assert.equal(view().value, 7);
    assert.equal(verify, identitiesAvailable ? 5 : 6, 'discard an expired result whose new client did not ACK the frame');
    assert.equal(discovery, discoveryExpected);

    if (identitiesAvailable) {
        now = 7001;
        assert.equal(view(false).value, 7);
        assert.equal(verify, 5, 'a still current frame does not wait for a renewal');
        assert.equal(view().value, 7);
        assert.equal(verify, 6, 'the acknowledged response renews the verified checkout');
        now = 8050;
        assert.equal(view().value, 7);
        assert.equal(verify, 6);
        now = 10001;
        timeout = true;
        assert.equal(view().value, 7, 'the response was valid at delivery');
        assert.equal(view().reason, 'timeout', 'a failed renewal invalidates the old result');
    }
    timeout = true;
    writeFileSync(global, '[include]\npath = relative-to-global\n');
    assert.equal(view().reason, 'timeout', 'new config inputs invalidate the sample before the next display');
    writeFileSync(global, '[core]\neditor = code\n');
    assert.equal(view().reason, 'timeout');

    timeout = false;
    assert.equal(view().value, 7);
    writeFileSync(ref, changedHead + '\n');
    verifiedHead = changedHead;
    timeout = true;
    assert.equal(view().reason, 'timeout', 'a different HEAD never receives the previous checkout result');
    timeout = false;
    const newLoose = join(gitDir, 'objects', changedHead.slice(0, 2));
    mkdirSync(newLoose);
    writeFileSync(join(newLoose, changedHead.slice(2)), 'second object');
    assert.equal(view().value, 7);
    env.GIT_WORK_TREE = join(project, 'different-root');
    timeout = true;
    assert.equal(view().reason, 'timeout');
    assert.equal(discovery, discoveryExpected, 'unsupported or failed probes do not repeat preparation');

    delete env.GIT_WORK_TREE;
    timeout = false;
    assert.equal(view().value, 7);

    const redirectedConfig = join(root, 'redirected-config-dir');
    symlinkSync(project, redirectedConfig, process.platform === 'win32' ? 'junction' : 'dir');
    env.GIT_CONFIG_GLOBAL = returnedGlobal = join(redirectedConfig, 'global');
    writeFileSync(join(project, 'global'), '[core]\neditor = code\n');
    assert.equal(view().value, 7);
    assert.equal(view().value, 7);
    timeout = true;
    assert.equal(view().reason, 'timeout', 'the cache declines configuration with a linked ancestor');

    if (process.platform === 'win32') {
        const previousDiscovery = discovery;
        env.GIT_CONFIG_GLOBAL = '\\\\127.0.0.1\\statusline-fixture-no-share\\config';
        timeout = false;
        assert.equal(view().value, 7);
        assert.equal(discovery, previousDiscovery, 'an explicit UNC configuration never starts cache preparation');
        env.GIT_CONFIG_GLOBAL = global;
        returnedGlobal = '\\\\127.0.0.1\\statusline-fixture-no-share\\config';
        assert.equal(view().value, 7);
        timeout = true;
        assert.equal(view().reason, 'timeout', 'a UNC path reported by Git cannot enable reuse');
    }
    env.GIT_CONFIG_GLOBAL = returnedGlobal = global;
    timeout = false;
    assert.equal(view().value, 7);
    assert.equal(view().value, 7);
    const beforeLink = discovery;
    const original = join(root, 'moved-git-dir');
    renameSync(gitDir, original);
    symlinkSync(original, gitDir, process.platform === 'win32' ? 'junction' : 'dir');
    timeout = true;
    assert.equal(view().reason, 'timeout', 'a redirected Git directory never supplies reusable evidence');
    assert.equal(discovery, beforeLink);
});

test('a verified Git display snapshot cannot authorize a project-only command observation', t => {
    const root = sourceCacheFixture(t), project = projectPaths.canonical(root)!;
    const source = definition({
        id: 'cost', revision: 'r1', name: 'Cost', enabled: true, kind: 'command', ttl_seconds: 60,
        scope: { project: null, session: null, agent: null },
        settings: { executable: process.execPath, args: [], cwd: project, input: { root: 'project', id: 'session' } },
    });
    const node = { ...newInstance('external-value', []), source: { binding: source.id, hint: '' } };
    writeFileSync(join(root, SOURCE_FILENAME), JSON.stringify({ version: SOURCE_REGISTRY_VERSION, sources: [source],
        bindings: [{ id: source.id, source_id: source.id }], automatic: [] }));
    const context = { project, session: 'session', agent: null, branch: null, head: null };
    new SourceObservations(root).publish(source, context, parseObservation({ value: 7 }, source, context));
    const runtime = runtimeContext(root, {}), query = { cwd: project, status: true, diff: false, base: null };
    let ticket = '';
    displayGit(runtime, query, action => action(), (_directory, _query, id) => { ticket = id; });
    assert.ok(ticket);
    assert(refreshGit(runtime, query, ticket, () => ({ checked: runtime.nowMs(), diff: null,
        status: { kind: 'ok', branch: 'main', oid: 'a'.repeat(40), upstream: null, upstream_gone: false,
            ahead: 0, behind: 0, staged: 0, unstaged: 0, conflicts: 0, untracked: 0 } })));
    assert.equal(displayGit(runtime, query, () => assert.fail('Fresh snapshot should be reusable'))?.status?.branch, 'main');

    const cache = new RenderSourceCache(), input = { cwd: project, session_id: 'session' };
    const probe = t.mock.method(GitInvocation.prototype, 'command', (args: readonly string[]) => {
        assert.equal(args[0], 'rev-parse', 'failed verification should not start config discovery');
        throw new CommandTimeout('fixture timed out');
    });
    for (let frame = 0; frame < 2; ++frame) {
        cache.begin();
        const view = renderSources(root, input, 180, cache)(node, input);
        assert.equal(view.reason, 'timeout');
        assert.equal(view.value, null);
        cache.delivered();
    }
    assert.equal(probe.mock.callCount(), 2);
});

test('a missing Git executable permits only a confirmed ordinary project directory', t => {
    const root = sourceCacheFixture(t), project = join(root, 'ordinary');
    mkdirSync(project);
    const lookup = () => new SourceCheckouts(180).checkout(project);
    const probe = t.mock.method(GitInvocation.prototype, 'command', () => {
        throw Object.assign(new Error('Git absent'), { code: 'ENOENT', path: 'git' });
    });
    assert.deepEqual(lookup(), { value: { project, head: null } });
    probe.mock.mockImplementation(() => { throw Object.assign(new Error('unrelated missing file'), { code: 'ENOENT' }); });
    assert.deepEqual(lookup(), { reason: 'read_error' });
    probe.mock.mockImplementation(() => { throw Object.assign(new Error('Git absent'), { code: 'ENOENT', path: 'git' }); });
    writeFileSync(join(root, '.git'), 'gitdir: ../other');
    assert.deepEqual(lookup(), { reason: 'read_error' }, 'a linked ancestor may own this directory');
    renameSync(join(root, '.git'), join(root, 'marker'));
    mkdirSync(join(project, '.git'));
    assert.deepEqual(lookup(), { reason: 'read_error' }, 'a project checkout still requires Git');
    renameSync(join(project, '.git'), join(project, 'objects'));
    writeFileSync(join(project, 'HEAD'), 'ref: refs/heads/main');
    assert.deepEqual(lookup(), { reason: 'read_error' }, 'a bare repository is not an ordinary directory');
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
