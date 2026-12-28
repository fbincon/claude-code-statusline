import test from 'node:test';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { allowsPeriodicRender } from '@fbincon/statusline-platform/render-settings';
import { GIT_DISPLAY_MAX_AGE_MS, RENDER_IDLE_MS, RENDER_WATCHDOG_MS, FAST_REFRESH_SECONDS } from '@fbincon/statusline-core/runtime/render-refresh';
import { displayForRender, render } from '../src/rendering/main.js';
import type { RenderConfigurationCache } from '../src/rendering/configuration.js';
import { GitCollector } from '../src/runtime/git.js';
import { config } from './render-support.js';
import { assert, fs, join, setup } from './runtime-support.js';

test('the renderer can survive a full periodic interval without extending a blocked native call', () => {
    assert(RENDER_IDLE_MS > FAST_REFRESH_SECONDS * 1000);
    assert(GIT_DISPLAY_MAX_AGE_MS > FAST_REFRESH_SECONDS * 1000);
    assert(RENDER_IDLE_MS < RENDER_WATCHDOG_MS);
    assert.equal(RENDER_WATCHDOG_MS, 10_000);
});

test('a bound renderer reuses parsing, never the selected project or an older file with the same length', t => {
    const { root } = setup(t), display = join(root, CONFIG_FILENAME), profiles = join(root, PROFILES_FILENAME);
    const cache: RenderConfigurationCache = {};
    const project = join(root, 'project'), other = join(root, 'else');
    fs.mkdirSync(project);
    fs.mkdirSync(other);
    const read = (cwd: string) => displayForRender(root, { cwd }, undefined, cache);
    const draft = config(['model']);
    fs.writeFileSync(display, JSON.stringify(draft));
    const first = read(project);
    assert.equal(read(other), first);
    const replace = (file: string, bytes: string) => {
        fs.writeFileSync(file + '.new', bytes);
        fs.renameSync(file + '.new', file);
    };
    const next = { ...draft, statusline_language: 'ja' };
    assert.equal(JSON.stringify(draft).length, JSON.stringify(next).length);
    replace(display, JSON.stringify(next));
    const second = read(project);
    assert.equal(second.statusline_language, 'ja');
    const collection = (profile: string) => JSON.stringify({
        version: 1, profiles: ['a', 'b'].map((id, index) => ({
            id, name: id, display: { ...draft, statusline_language: index ? 'fr' : 'de' },
        })), bindings: [{ root: project, profile_id: profile }],
    });
    replace(profiles, collection('a'));
    assert.equal(read(other), second);
    assert.equal(cache.profiles?.collection, undefined);
    const bound = read(project);
    assert.equal(bound.statusline_language, 'de');
    assert.equal(read(project), bound);
    assert.equal(read(other), second);
    replace(profiles, collection('b'));
    assert.equal(read(project).statusline_language, 'fr');
    replace(profiles, collection('b').replace('"version":1', '"version":1,"version":1'));
    assert.equal(read(project), second);
    replace(display, '{');
    assert.equal(read(project).statusline_language, 'en');
});

test('system policy and uncertain project files veto deferral without inspecting commands', t => {
    const { root } = setup(t);
    const work = join(root, 'work'), policy = join(root, 'system'), local = join(work, '.claude');
    fs.mkdirSync(local, { recursive: true });
    fs.mkdirSync(policy);
    fs.mkdirSync(join(work, '.git'));
    const check = () => allowsPeriodicRender(work, () => assert.fail('Unexpected read'), policy);
    assert.equal(check(), true);
    assert.equal(allowsPeriodicRender('relative', () => true, policy), false);
    fs.mkdirSync(join(policy, 'managed-settings.d'));
    assert.equal(check(), false);
    fs.mkdirSync(join(local, 'settings.local.json'));
    assert.equal(allowsPeriodicRender(work, () => assert.fail('Not a regular file'), join(root, 'empty')), false);
});

test('linked checkouts and the real parent of a directory alias can veto a user timer', t => {
    const { root } = setup(t);
    const linked = join(root, 'linked'), work = join(root, 'main'), sub = join(work, 'nested');
    const override = join(work, '.claude'), alias = join(root, 'alias'), policy = join(root, 'empty');
    fs.mkdirSync(linked);
    fs.writeFileSync(join(linked, '.git'), 'gitdir: ../main/.git/worktrees/linked\n');
    assert.equal(allowsPeriodicRender(linked, () => true, policy), false);
    fs.mkdirSync(sub, { recursive: true });
    fs.mkdirSync(join(work, '.git'));
    fs.mkdirSync(override);
    fs.writeFileSync(join(override, 'settings.local.json'), 'override');
    fs.symlinkSync(sub, alias, process.platform === 'win32' ? 'junction' : 'dir');
    let reads = 0;
    assert.equal(allowsPeriodicRender(alias, bytes => {
        reads++;
        return bytes.toString() !== 'override';
    }, policy), false);
    assert.equal(reads, 1);
});

test('the warm reply precedes Git admission and a conflicting project setting restores single-frame collection', async t => {
    const { root, context } = setup(t), project = join(root, 'work'), launch = join(project, 'src');
    fs.mkdirSync(launch, { recursive: true });
    fs.mkdirSync(join(project, '.git'));
    fs.mkdirSync(join(project, '.claude'));
    const previous = process.env.CLAUDECODE;
    process.env.CLAUDECODE = '1';
    t.after(() => {
        if (previous === undefined) delete process.env.CLAUDECODE;
        else process.env.CLAUDECODE = previous;
    });
    fs.writeFileSync(join(root, CONFIG_FILENAME), JSON.stringify(config(['model', 'git'])));
    const line = { type: 'command', command: 'fixture', refreshInterval: 3 };
    fs.writeFileSync(join(root, 'settings.json'), JSON.stringify({ statusLine: line }));
    const local = join(project, '.claude', 'settings.local.json');
    fs.writeFileSync(local, JSON.stringify({ other: true }));
    const status = t.mock.method(GitCollector.prototype, 'status', () => ({ kind: 'ok', branch: 'one-shot' }));
    const packet = JSON.stringify({ version: '2.1.358', session_id: 's', workspace: { project_dir: launch },
        cwd: project, model: { id: 'Sample' } });
    const scheduled: Array<() => void> = [], policyRoot = join(root, 'system');
    fs.mkdirSync(policyRoot);
    const frame = (snapshotsOnly = false) => render(() => packet, {
        configDir: root, runtime: context, snapshotsOnly, policyRoot, afterReply: action => scheduled.push(action),
    }, false, '160');
    const first = await frame();
    assert.match(first, /Sample/);
    assert.match(first, /Git …/u);
    assert.equal(status.mock.callCount(), 0);
    assert.equal(scheduled.length, 1);
    assert(!fs.existsSync(join(root, 'git_cache')));
    assert.match(await frame(true), /Git …/u);
    for (const value of [{ type: 'command', command: 'fixture' }, { ...line, refreshInterval: 1 }]) {
        fs.writeFileSync(local, JSON.stringify({ statusLine: value }));
        assert.match(await frame(), /Git …/u);
    }
    assert.equal(scheduled.length, 3);
    for (const value of [JSON.stringify({ statusLine: { type: 'command', command: 'other' } }),
        JSON.stringify({ statusLine: { ...line, refreshInterval: 8 } }), '{']) {
        fs.writeFileSync(local, value);
        assert.match(await frame(), /Git one-shot/);
        assert.match(await frame(true), /Git one-shot/);
    }
    assert.equal(status.mock.callCount(), 6);
    assert.equal(scheduled.length, 3);
    fs.writeFileSync(local, JSON.stringify({ statusLine: line }));
    fs.writeFileSync(join(root, 'settings.json'), '{}');
    assert.match(await frame(), /Git one-shot/);
    // An otherwise eligible timer on a managed machine must still run synchronously.
    fs.writeFileSync(join(root, 'settings.json'), JSON.stringify({ statusLine: line }));
    fs.writeFileSync(join(policyRoot, 'managed-settings.json'), '{}');
    assert.match(await frame(), /Git one-shot/);
    assert.equal(scheduled.length, 3);
});
