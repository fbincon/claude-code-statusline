import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { lock } from '@fbincon/statusline-platform/files';
import { gitHeadMarker } from '@fbincon/statusline-platform/git-project';
import { displayGit, refreshGit } from '../src/runtime/git-display.js';
import { collectGitDisplay } from '../src/runtime/git-display-worker.js';
import { GitCollector } from '../src/runtime/git.js';
import { gitDisplayLocation, type GitQuery } from '../src/runtime/git-display-snapshot.js';
import { runtimeContext } from '../src/runtime/context.js';
import { periodicRefreshSeconds } from '../src/rendering/main.js';
import { renderEnvironment } from '../src/rendering/environment.js';
import { setup, assert, fs, join, plain } from './runtime-support.js';
import { config, rendered } from './render-support.js';

const status = { kind: 'ok', branch: 'topic', oid: 'a'.repeat(40), upstream: null, upstream_gone: false,
    ahead: 0, behind: 0, staged: 1, unstaged: 0, conflicts: 0, untracked: 2 };
const diff = { value: { added: 5, removed: 3, files: 1 }, reason: null };
const queryFor = (cwd: string): GitQuery => ({ cwd, status: true, diff: true, base: null });

test('defer collection for short explicit timers on the three supported host platforms', () => {
    const line = { type: 'command', refreshInterval: 1 };
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
        for (const refreshInterval of [1, 2, 3, 4, 5])
            assert.equal(periodicRefreshSeconds({ ...line, refreshInterval }, platform), refreshInterval);
        for (const refreshInterval of [undefined, null, '1', 0, -1, 1.5, 6, 3601])
            assert.equal(periodicRefreshSeconds({ ...line, refreshInterval }, platform), null);
        assert.equal(periodicRefreshSeconds({ ...line, type: 'other' }, platform), null);
    }
    assert.equal(periodicRefreshSeconds(line, 'freebsd'), null);
});

test('a cold host frame keeps other fields and distinguishes pending Git from an error or a clean tree', async t => {
    const f = setup(t), input = { model: { id: 'Test' }, cwd: f.root, session_id: 's' };
    const jobs: Array<() => void> = [];
    for (const items of [['git'], ['model', 'git-branch', 'branch-diff']]) {
        const display = config(items), env = await renderEnvironment(display, input, { runtime: f.context }, false,
            job => jobs.push(job));
        const text = rendered(input, display, env);
        assert.match(text, /Git …/u);
        assert.doesNotMatch(text, /Git!|clean/u);
        if (items.includes('model')) {
            assert.match(text, /Test/u);
            assert.match(text, /Diff —/u);
        }
    }
    assert.equal(jobs.length, 2);
    assert.deepEqual(fs.readdirSync(f.root), []);
    const display = config(['git', 'branch-diff']);
    const env = await renderEnvironment(display, input, { observations: { git: () => status, branchDiff: () => diff } },
        false, () => assert.fail('Injected observations cannot schedule work'));
    assert.match(rendered(input, display, env), /topic.*Diff 1 files \+5\/-3/u);
});

test('concurrent frames reserve one start, reuse recent values and expire unclaimed workers and stale samples', t => {
    const f = setup(t), query = queryFor(f.root), deferred: Array<() => void> = [], starts: string[] = [];
    const frame = () => displayGit(f.context, query, action => deferred.push(action), (_dir, _query, id) => { starts.push(id); });
    const flush = () => deferred.splice(0).forEach(action => action());
    assert.equal(frame(), null);
    assert.equal(frame(), null);
    flush();
    assert.equal(starts.length, 1);
    assert.equal(frame(), null);
    assert.equal(deferred.length, 0);
    f.clock(4000000000n);
    assert.equal(frame(), null);
    flush();
    assert.equal(starts.length, 2);
    assert.equal(refreshGit(f.context, query, starts[0]!, () => assert.fail('Obsolete worker ran')), false);
    const sample = { checked: 4000, status, diff };
    assert(refreshGit(f.context, query, starts[1]!, () => sample));
    assert.equal(refreshGit(f.context, query, starts[1]!, () => assert.fail('Receipt replay ran')), false);
    f.clock(6999000000n);
    assert.deepEqual(plain(frame()), sample);
    assert.equal(deferred.length, 0);
    f.clock(7000000000n);
    assert.deepEqual(plain(frame()), sample);
    flush();
    assert.equal(starts.length, 3);
    const held = lock(gitDisplayLocation(f.context, query).lock);
    try {
        f.clock(10000000000n);
        assert.deepEqual(plain(frame()), sample);
        flush();
        assert.equal(starts.length, 3);
        f.clock(12000000000n);
        assert.equal(frame(), null);
        flush();
        assert.equal(starts.length, 3);
    } finally { held(); }
    assert.equal(frame(), null);
    flush();
    assert.equal(starts.length, 4);
    assert(refreshGit(f.context, query, starts[3]!, () => ({ checked: 12000, status: { kind: 'error', reason: 'filter_blocked' },
        diff: { value: null, reason: 'timeout' } })));
    assert.equal(frame()?.status?.reason, 'filter_blocked');
    assert.equal(deferred.length, 0);
    f.clock(11000000000n);
    assert.equal(frame(), null, 'A clock rollback must not reuse future evidence');
});

test('slower timers can refresh at the next tick without duplicating work or extending display expiry', async t => {
    const f = setup(t), query = queryFor(f.root), jobs: Array<() => void> = [], starts: string[] = [];
    const frame = (interval?: number) => displayGit(f.context, query, action => jobs.push(action),
        (_dir, _query, id) => { starts.push(id); }, interval);
    const flush = () => jobs.splice(0).forEach(action => action());
    const sample = { checked: 1500, status, diff };
    f.clock(1_000_000_000n);
    assert.equal(frame(3), null);
    flush();
    f.clock(1_500_000_000n);
    assert(refreshGit(f.context, query, starts[0]!, () => sample));
    f.clock(3_499_000_000n);
    assert.deepEqual(plain(frame(5)), sample);
    assert.equal(jobs.length, 0, 'events during the prefetch cooldown must not start another worker');
    f.clock(4_000_000_000n);
    for (const interval of [1, 2, undefined, 3.5, 6]) assert.deepEqual(plain(frame(interval)), sample);
    assert.equal(jobs.length, 0);
    // Also exercise the option passed down from the renderer.
    const env = await renderEnvironment(config(['git', 'branch-diff']), { cwd: f.root, session_id: 's' },
        { runtime: f.context, interval: 3 }, false, action => jobs.push(action));
    assert.equal(env.git(f.root, 's')?.kind, 'ok');
    assert.equal(jobs.length, 1);
    jobs.length = 0;
    for (const interval of [3, 4, 5]) assert.deepEqual(plain(frame(interval)), sample);
    assert.equal(jobs.length, 3);
    flush();
    assert.equal(starts.length, 2, 'all callers share the same reservation');
    f.clock(6_990_000_000n);
    assert.deepEqual(plain(frame(5)), sample);
    assert.equal(jobs.length, 0);
    f.clock(9_500_000_000n);
    assert.equal(frame(5), null);
    assert.equal(jobs.length, 1, 'eligibility never extends the original sample lifetime');
});

test('replacing HEAD can request a single early check but cannot supply branch data or bypass the lock', t => {
    const f = setup(t), query = queryFor(f.root), jobs: Array<() => void> = [], starts: string[] = [];
    const marker = join(f.root, '.git'), head = join(marker, 'HEAD');
    fs.mkdirSync(marker);
    fs.writeFileSync(head, 'ref: refs/heads/topic\n');
    const headMarker = gitHeadMarker(query.cwd);
    assert.equal(gitHeadMarker(query.cwd, { GIT_DIR: marker }), undefined);
    if (!headMarker) {
        const info = fs.statSync(head, { bigint: true });
        assert(!info.dev || !info.ino || Object.keys(process.env).some(key => /^GIT_(?:DIR|WORK_TREE|COMMON_DIR)$/iu.test(key)));
        return;
    }
    const frame = () => displayGit(f.context, query, action => jobs.push(action), (_dir, _query, id) => { starts.push(id); }, 1);
    const flush = () => jobs.splice(0).forEach(action => action());
    assert.equal(frame(), null);
    flush();
    assert(refreshGit(f.context, query, starts[0]!, () => ({ checked: 1000, status, diff, headMarker })));
    fs.writeFileSync(join(marker, 'HEAD.new'), 'ref: refs/heads/other\n');
    fs.renameSync(join(marker, 'HEAD.new'), head);
    f.clock(1_499_000_000n);
    assert.equal(frame()?.status?.branch, 'topic');
    assert.equal(jobs.length, 0);
    f.clock(1_500_000_000n);
    assert.equal(frame()?.status?.branch, 'topic');
    assert.equal(jobs.length, 1);
    const held = lock(gitDisplayLocation(f.context, query).lock);
    try { flush(); assert.equal(starts.length, 1); } finally { held(); }
    frame();
    frame();
    flush();
    assert.equal(starts.length, 2);
    assert.equal(frame()?.status?.branch, 'topic');
    assert.equal(jobs.length, 0);
    const latest = gitHeadMarker(query.cwd);
    assert.ok(latest && latest !== headMarker);
    assert(refreshGit(f.context, query, starts[1]!, () => ({
        checked: 1500, status: { ...status, branch: 'verified' }, diff, headMarker: latest,
    })));
    f.clock(2_500_000_000n);
    assert.equal(frame()?.status?.branch, 'verified');
    assert.equal(jobs.length, 0, 'the unchanged marker does not request another probe');
});

test('a mixed checkout never publishes transient file counts and a second change releases its reservation', t => {
    const f = setup(t), ctx = runtimeContext(f.root), query = queryFor(f.root);
    let call = 0, unstable = false, id = '';
    const frame = () => displayGit(ctx, query, action => action(), (_directory, _query, ticket) => { id = ticket; });
    const collect = () => collectGitDisplay([f.root, JSON.stringify(query), id]);
    t.mock.method(GitCollector.prototype, 'uncached', () => {
        call++;
        return { ...status, unstaged: call === 2 ? 0 : 2 };
    });
    t.mock.method(GitCollector.prototype, 'branchDiff', (...args: Parameters<GitCollector['branchDiff']>) => {
        if (unstable || call === 1) args[3]?.headChanged?.();
        return diff;
    });
    assert.equal(frame(), null);
    collect();
    assert.equal(call, 2);
    const good = frame();
    assert.equal(plain(good?.status)?.unstaged, 0);
    unstable = true;
    const checked = good!.checked;
    // Avoid sleeping while keeping both the reservation and collection on
    // the same clock. The worker uses a real clock when validating the ticket.
    const realNow = Date.now();
    t.mock.method(Date, 'now', () => realNow + 3100);
    frame();
    const abandoned = id;
    collect();
    assert.equal(call, 4, 'only one additional attempt per reservation');
    const kept = frame();
    assert.equal(kept?.checked, checked);
    assert.equal(plain(kept?.status)?.unstaged, 0);
    assert.notEqual(id, abandoned, 'a later callback can immediately reserve another attempt');
});

test('a branch-only snapshot supplies a name without publishing full status', async t => {
    const f = setup(t), input = { model: { id: 'Test' }, cwd: f.root, session_id: 's' };
    const full: GitQuery = { cwd: f.root, status: true, diff: false, base: null };
    const branch: GitQuery = { ...full, branchOnly: true };
    let ticket = '';
    displayGit(f.context, branch, action => action(), (_cfg, _q, id) => { ticket = id; });
    assert.ok(ticket);
    assert(refreshGit(f.context, branch, ticket, () => ({ checked: f.context.nowMs(), status: { kind: 'branch', branch: 'feature' }, diff: null })));

    const narrow = config(['git-branch']);
    const narrowEnv = await renderEnvironment(narrow, input, { runtime: f.context, snapshotsOnly: true });
    assert.match(rendered(input, narrow, narrowEnv), /Git feature/u);
    const all = config(['git', 'git-changes']);
    const allEnv = await renderEnvironment(all, input, { runtime: f.context, snapshotsOnly: true });
    const text = rendered(input, all, allEnv);
    assert.match(text, /Git …/u);
    assert.doesNotMatch(text, /feature|clean/u);
    assert.notEqual(gitDisplayLocation(f.context, full).key, gitDisplayLocation(f.context, branch).key);
});

test('display cache never trusts a mismatched, linked, oversized or malformed observation', t => {
    const f = setup(t), query = queryFor(f.root), target = gitDisplayLocation(f.context, query);
    const keyFor = (change: Partial<GitQuery>) => gitDisplayLocation(f.context, { ...query, ...change }).key;
    for (const change of [{ base: 'main' }, { diff: false }, { status: false }, { cwd: join(f.root, 'nested') }])
        assert.notEqual(keyFor(change), target.key);
    assert.notEqual(gitDisplayLocation(f.context, { ...query, cwd: 'Case' }).key, keyFor({ cwd: 'case' }));
    assert.notEqual(gitDisplayLocation(f.context, query, { GIT_DIR: 'repo' }).key, gitDisplayLocation(f.context, query, {}).key);
    assert.notEqual(gitDisplayLocation({ ...f.context, configDir: join(f.root, 'other') }, query).key, target.key);
    fs.mkdirSync(join(f.root, 'git_cache'));
    const raw = { version: 1, key: target.key, sample: { checked: 1000, status, diff }, pending: null };
    const read = () => displayGit(f.context, query, () => {});
    for (const text of ['{', ' '.repeat(65536) + JSON.stringify(raw), JSON.stringify({ ...raw, key: keyFor({ base: 'main' }) }),
        JSON.stringify({ ...raw, sample: { ...raw.sample, status: { ...status, branch: 'x\x1b[2J' } } }),
        JSON.stringify({ ...raw, sample: { ...raw.sample, diff: { value: { ...diff.value, files: -1 } } } })]) {
        fs.writeFileSync(target.path, text, { mode: 0o600 });
        assert.equal(read(), null);
    }
    fs.writeFileSync(target.path, JSON.stringify(raw));
    assert.deepEqual(plain(read()), raw.sample);
    if (process.platform !== 'win32') {
        fs.chmodSync(target.path, 0o644);
        assert.equal(read(), null);
        fs.chmodSync(target.path, 0o600);
        const actual = join(f.root, 'other.json');
        fs.renameSync(target.path, actual);
        fs.symlinkSync(actual, target.path);
        assert.equal(read(), null);
        assert.equal(fs.readFileSync(actual, 'utf8'), JSON.stringify(raw));
    }
});

test('an explicitly linked cache root works, but a redirected git_cache child is refused', t => {
    const f = setup(t);
    const real = join(f.root, 'storage'), alias = join(f.root, 'configured');
    fs.mkdirSync(real);
    const link = (target: string, path: string) => fs.symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
    link(real, alias);
    const context = { ...f.context, configDir: alias, cacheRoot: alias }, query = queryFor(f.root);
    let ticket = '';
    const frame = () => displayGit(context, query, action => action(), (_cfg, _q, id) => { ticket = id; });
    assert.equal(frame(), null);
    assert(ticket);
    assert(refreshGit(context, query, ticket, () => ({ checked: 1000, status, diff })));
    assert.equal(frame()?.status?.branch, 'topic');
    const canonical = { ...context, configDir: real, cacheRoot: real };
    const existing = displayGit(canonical, query, () => assert.fail('The resolved configuration already has a fresh sample'));
    assert.equal(existing?.status?.branch, 'topic');
    assert.equal(gitDisplayLocation({ ...context, cacheRoot: f.root }, query).key,
        gitDisplayLocation({ ...canonical, cacheRoot: f.root }, query).key);
    const outside = join(f.root, 'other');
    fs.renameSync(join(real, 'git_cache'), outside);
    link(outside, join(real, 'git_cache'));
    const before = fs.readdirSync(outside);
    ticket = '';
    assert.equal(frame(), null);
    assert.equal(ticket, '');
    assert.deepEqual(fs.readdirSync(outside), before);
});

test('two independent callers share an admission across processes, including literal Windows paths', async t => {
    const f = setup(t), cwd = join(f.root, '工作 & $ (space)'), query = queryFor(cwd);
    fs.mkdirSync(cwd);
    const entry = new URL('../src/runtime/git-display.js', import.meta.url);
    const code = [
        'import {displayGit} from ' + JSON.stringify(entry.href) + ';',
        'import {runtimeContext} from ' + JSON.stringify(new URL('../src/runtime/context.js', import.meta.url).href) + ';',
        'const cfg = process.argv[1], q = JSON.parse(process.argv[2]);',
        'displayGit(runtimeContext(cfg, {}),q,action=>action(),(_cfg,_query,id)=>{process.stdout.write(id)});',
    ].join('\n');
    const call = async () => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', code, f.root, JSON.stringify(query)], {
            stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 15000,
        });
        let out = '', errors = '';
        child.stdout.on('data', chunk => { out += chunk; });
        child.stderr.on('data', chunk => { errors += chunk; });
        const [status] = await once(child, 'close');
        assert.equal(status, 0, errors);
        return out;
    };
    const attempts = (await Promise.all([call(), call()])).filter(Boolean);
    assert.equal(attempts.length, 1);
    assert.match(attempts[0]!, /^[a-f0-9-]{36}$/u);
});

test('a detached worker collects a real repo under the normal Git policy and leaves a reusable snapshot', async t => {
    const f = setup(t), cwd = join(f.root, 'code 中文 & $ (project)'), query = queryFor(cwd);
    fs.mkdirSync(cwd);
    const git = (...args: string[]) => {
        const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
        assert.equal(result.status, 0, result.stderr);
    };
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
        '-c', 'core.hooksPath=' + join(f.root, 'no-hooks'), 'commit', '-q', '--allow-empty', '-m', 'init');
    fs.writeFileSync(join(cwd, 'new file'), 'x');
    const driver = join(f.root, 'caller.mjs');
    fs.writeFileSync(driver, [
        'import {displayGit} from ' + JSON.stringify(new URL('../src/runtime/git-display.js', import.meta.url).href) + ';',
        'import {runtimeContext} from ' + JSON.stringify(new URL('../src/runtime/context.js', import.meta.url).href) + ';',
        'displayGit(runtimeContext(),JSON.parse(process.argv[2]),action=>action());',
        'process.stdout.write("done");',
    ].join('\n'));
    const env = { ...process.env, CLAUDE_CONFIG_DIR: f.root, CLAUDE_STATUSLINE_RUNTIME_DIR: f.root };
    const result = spawnSync(process.execPath, [driver, JSON.stringify(query)], { env, windowsHide: true, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'done');
    const context = runtimeContext(f.root, env), end = Date.now() + 15000;
    let data;
    do {
        await delay(40);
        data = displayGit(context, query, () => {});
    } while (!data && Date.now() < end);
    assert.equal(data?.status?.branch, 'main');
    assert.equal(data?.status?.untracked, 1);
    assert.deepEqual(plain(data?.diff?.value), { files: 0, added: 0, removed: 0 });
    const replay = spawnSync(process.execPath, [fileURLToPath(new URL('../src/runtime/git-display-worker.js', import.meta.url)),
        f.root, JSON.stringify({ ...query, base: '--untrusted' }), 'a'.repeat(36)], { windowsHide: true, env, encoding: 'utf8' });
    assert.deepEqual([replay.status, replay.stdout, replay.stderr], [0, '', '']);
});
