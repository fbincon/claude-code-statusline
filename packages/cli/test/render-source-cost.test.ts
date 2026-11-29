import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultDisplay } from '@fbincon/statusline-core/config/display';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { SOURCE_REGISTRY_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { definition, SOURCE_FILENAME } from '@fbincon/statusline-core/extensions/model';
import { GitInvocation } from '@fbincon/statusline-platform/git';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
import { renderEnvironment } from '../src/rendering/environment.js';
import { SourceService } from '../src/sources/service.js';
import { setup } from './final-support.js';

test('five different agent directories share one global JSON observation without Git', async t => {
    const { root } = setup(t);
    const display = defaultDisplay(), node = newInstance('external-value', []);
    display.subagents.instances = [node];
    const reads = t.mock.method(SourceService.prototype, 'read'), views = t.mock.method(SourceService.prototype, 'viewSource');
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
    const views = t.mock.method(SourceService.prototype, 'viewSource');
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
