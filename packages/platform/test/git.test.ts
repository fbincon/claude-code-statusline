import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter, dirname, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { GitInvocation, GitPolicyError, gitEnvironment, gitEnvironmentInputs, filterEntries, filterOverrides } from '../src/git.js';
import { runCommand } from '../src/command.js';
import { configurationInputs } from '../src/git-project.js';
import { removeTree } from '../src/remove-tree.js';

test('a cached Windows checkout follows direct executable lookup and refuses a shadowing COM program',
    { skip: process.platform !== 'win32' }, t => {
        const { root, repo } = fixture(t);
        const first = join(root, 'earlier'), second = join(root, 'later');
        fs.mkdirSync(first);
        fs.mkdirSync(second);
        const env = { PATH: [first, second].join(delimiter), PROGRAMDATA: root, PATHEXT: '.EXE;.BAT;.CMD;.COM' };
        fs.writeFileSync(join(first, 'git.exe.CMD'), 'unused');
        assert.equal(configurationInputs(repo, env), null);
        const git = join(second, 'git.exe');
        fs.writeFileSync(git, 'ordinary');
        const original = configurationInputs(repo, env);
        if (!fs.statSync(git, { bigint: true }).dev) {
            assert.equal(original, null, 'without a volume identity, use the live probe');
            return;
        }
        assert.ok(original);
        const runtimePair = configurationInputs(repo, {
            ...env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Kept',
        });
        assert.ok(runtimePair);
        assert.equal(configurationInputs(repo, {
            Path: env.PATH, ProgramData: env.PROGRAMDATA, Pathext: env.PATHEXT,
            Git_Config_Count: '1', Git_Config_Key_0: 'user.name', Git_Config_Value_0: 'Kept',
        })?.key, runtimePair.key);
        fs.writeFileSync(join(first, 'git.exe.CMD'), 'another shell-only suffix');
        assert.equal(configurationInputs(repo, env)?.key, original.key);
        fs.writeFileSync(join(first, 'git.exe'), 'new first executable');
        const changed = configurationInputs(repo, env);
        assert.ok(changed);
        assert.notEqual(changed.key, original.key);
        fs.writeFileSync(join(first, 'git.com'), 'ambiguous');
        assert.equal(configurationInputs(repo, env), null);
    });

test('a detached POSIX collector finishes its timeout path and stops the remaining helper', {
    skip: process.platform !== 'darwin' && process.platform !== 'linux', timeout: 15_000,
}, async t => {
    const { root } = fixture(t);
    const marker = join(root, 'helper-pulse'), reported = join(root, 'reported');
    const helper = join(root, 'helper.mjs'), tool = join(root, 'slow.mjs'), driver = join(root, 'worker.mjs');
    fs.writeFileSync(helper, [
        "import { appendFileSync } from 'node:fs';",
        "setInterval(() => appendFileSync(process.argv[2], 'x'), 40);",
        "setTimeout(() => process.exit(), 6000);",
    ].join('\n'));
    fs.writeFileSync(tool, [
        "import { spawn } from 'node:child_process';",
        "process.on('SIGTERM', () => {});",
        "spawn(process.execPath, process.argv.slice(2), { stdio: 'ignore' });",
    ].join('\n'));
    fs.writeFileSync(driver, [
        'import { withWorkerCommands } from ' + JSON.stringify(new URL('../src/node-worker.js', import.meta.url).href) + ';',
        'import { CommandTimeout } from ' + JSON.stringify(new URL('../src/command.js', import.meta.url).href) + ';',
        "import { writeFileSync } from 'node:fs';",
        'withWorkerCommands(run => {',
        '  try { run({ executable: process.execPath, args: process.argv.slice(3) }, { timeoutMs: 2000 }); }',
        '  catch (error) { if (!(error instanceof CommandTimeout)) throw error; }',
        '  writeFileSync(process.argv[2], "finished");',
        '});',
    ].join('\n'));
    const child = spawn(process.execPath, [driver, reported, tool, helper, marker], {
        cwd: root, detached: true, stdio: 'ignore', timeout: 10_000,
    });
    const [code, signal] = await once(child, 'exit');
    assert.deepEqual([code, signal], [null, 'SIGKILL']);
    assert.equal(fs.readFileSync(reported, 'utf8'), 'finished');
    const bytes = fs.statSync(marker).size;
    assert(bytes > 0);
    await delay(400);
    assert.equal(fs.statSync(marker).size, bytes);
});

function fixture(t: TestContext) {
    const temporary = resolve(tmpdir());
    const root = fs.mkdtempSync(join(temporary, 'git policy 中文 ~(paths) ')), repo = join(root, 'repo spaces'), global = join(root, 'global');
    t.after(() => {
        assert.equal(dirname(resolve(root)), temporary);
        removeTree(root);
        assert.equal(fs.existsSync(root), false);
    });
    fs.mkdirSync(repo); fs.writeFileSync(global, '');
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
    Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: global, LC_ALL: 'C' });
    const gitWithTimeout = (timeout: number, ...args: string[]) => {
        const r = spawnSync('git', ['-C', repo, ...args], { env, encoding: 'utf8', timeout, windowsHide: true });
        assert.equal(r.status, 0, JSON.stringify({ args, status: r.status, signal: r.signal, error: r.error ? { code: (r.error as NodeJS.ErrnoException).code, message: r.error.message } : null, stderr: r.stderr })); return r.stdout;
    };
    const git = (...args: string[]) => gitWithTimeout(10000, ...args);
    git('init', '-q', '-b', 'main');
    for (const [key, value] of [['user.name','Test'], ['user.email','test@example.invalid'], ['core.autocrlf','false'], ['commit.gpgsign','false']]) git('config', key!, value!);
    fs.writeFileSync(join(repo, 'file.txt'), 'aaaa\n'); git('add', '.'); git('commit', '-qm', 'fixture');
    const marker = join(root, 'marker'), script = join(root, 'probe.cjs');
    fs.writeFileSync(script, "require('fs').appendFileSync(process.argv[2],'called\\n'); if(process.argv[3]==='clean')process.stdout.write(require('fs').readFileSync(0));");
    // Git executes filters with its POSIX shell on all supported platforms.
    const q = (s: string) => "'" + s.replaceAll('\\', '/').replaceAll("'", "'\\''") + "'";
    const command = [process.execPath, script, marker].map(q).join(' ');
    const invocation = (directory = repo) => new GitInvocation(directory, 5000, undefined, undefined, env);
    return { root, repo, global, env, git, gitWithTimeout, marker, command, invocation };
}
const status = ['status', '--porcelain=v2', '--branch', '--untracked-files=all'];
test('status uses a command-local Windows cache without changing porcelain or starting extra Git processes', t => {
    const f = fixture(t);
    f.git('config', '--local', 'core.ignorecase', 'true');
    fs.writeFileSync(join(f.repo, 'Before.txt'), 'rename me\n');
    f.git('add', '--', 'Before.txt');
    f.git('commit', '-qm', 'case fixture');
    f.git('mv', '--', 'Before.txt', 'temporary.txt');
    f.git('mv', '--', 'temporary.txt', 'BEFORE.txt');
    fs.writeFileSync(join(f.repo, 'file.txt'), 'changed contents\n');
    fs.writeFileSync(join(f.repo, 'untracked.txt'), 'new contents\n');

    const paths = ['config', 'index'].map(name => join(f.repo, '.git', name));
    const before = paths.map(path => fs.readFileSync(path));
    const args = [...status, '--renames', '--ahead-behind'];
    const ordinary = f.invocation();
    assert.deepEqual(ordinary.worktreePolicy(), []);
    const baseline = ordinary.command(args);

    const calls: Array<readonly string[]> = [];
    const probe = new GitInvocation(f.repo, 10_000, (spec, options) => {
        calls.push(spec.args);
        assert.doesNotMatch(options.environment?.GIT_CONFIG_PARAMETERS ?? '', /core\.fscache/u);
        return runCommand(spec, options);
    }, undefined, f.env);
    const expected = process.platform === 'win32' ? ['core.fscache=true'] : [];
    const policy = probe.statusPolicy();
    assert.deepEqual(policy, expected);
    const actual = probe.command(args, policy);
    assert.equal(baseline.code, 0, baseline.stderr.toString('utf8'));
    assert.equal(actual.code, 0, actual.stderr.toString('utf8'));
    assert.deepEqual(actual.stdout, baseline.stdout);
    const porcelain = actual.stdout.toString('utf8');
    assert.match(porcelain, /^2 R.*BEFORE\.txt\tBefore\.txt\r?$/mu);
    assert.match(porcelain, /^1 \.M .*file\.txt\r?$/mu);
    assert.match(porcelain, /^\? untracked\.txt\r?$/mu);
    assert.equal(calls.length, 3);
    for (const [i, name] of ['config', 'ls-files', 'status'].entries()) assert.ok(calls[i]?.includes(name));
    assert.equal(calls[0]?.at(-1)?.includes('fscache'), process.platform === 'win32');
    assert.equal(calls[1]?.includes('core.fscache=true'), false);
    assert.equal(calls[2]?.includes('core.fscache=true'), process.platform === 'win32');
    assert.deepEqual(paths.map(path => fs.readFileSync(path)), before);
});
test('Windows status respects Git case configuration and existing cache settings', { skip: process.platform !== 'win32' }, t => {
    const f = fixture(t), config = join(f.repo, '.git', 'config');
    f.git('config', '--local', 'core.ignorecase', 'true');
    const original = fs.readFileSync(config);
    const policy = (env = f.env) => new GitInvocation(f.repo, 10_000, undefined, undefined, env).statusPolicy();
    for (const value of ['false', 'true', '', null]) {
        if (value === null) fs.appendFileSync(config, '\n[core]\n\tfscache\n');
        else f.git('config', '--local', 'core.fscache', value);
        assert.deepEqual(policy(), []);
        fs.writeFileSync(config, original);
    }

    const included = join(f.root, 'included');
    fs.writeFileSync(included, '[core]\n\tfscache = false\n');
    f.git('config', '--local', 'include.path', included);
    assert.deepEqual(policy(), []);
    fs.writeFileSync(config, original);
    assert.deepEqual(policy({ ...f.env, GIT_CONFIG_NOSYSTEM: '0', GIT_CONFIG_SYSTEM: included }), []);
    assert.deepEqual(policy({ ...f.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fscache', GIT_CONFIG_VALUE_0: 'false' }), []);
    assert.deepEqual(policy({ ...f.env, GIT_CONFIG_PARAMETERS: "'core.fscache=false'" }), []);
    assert.deepEqual(policy({ ...f.env, GIT_CONFIG_PARAMETERS: "'core.ignorecase=false'" }), []);
    assert.deepEqual(policy({ ...f.env, GIT_TEST_FSCACHE: '0' }), []);

    f.git('config', '--local', 'core.ignorecase', 'false');
    assert.deepEqual(policy(), []);
    f.git('config', '--local', '--unset-all', 'core.ignorecase');
    f.git('config', '--global', 'core.ignorecase', 'true');
    assert.deepEqual(policy(), [], 'An inherited setting does not establish the worktree case mode');
    fs.writeFileSync(config, original);
    f.git('config', '--local', 'extensions.worktreeConfig', 'true');
    f.git('config', '--worktree', 'core.ignorecase', 'false');
    assert.deepEqual(policy(), []);
    f.git('config', '--worktree', 'core.ignorecase', 'true');
    assert.deepEqual(policy(), ['core.fscache=true']);

    const oid = f.git('rev-parse', 'HEAD').trim();
    f.git('update-index', '--add', '--cacheinfo', '160000,' + oid + ',uninitialized');
    assert.deepEqual(policy(), [], 'Even an uninitialized gitlink prevents the cache override');
});
test('Windows status omits the cache override when its inspection output is inconclusive', { skip: process.platform !== 'win32' }, () => {
    const config = Buffer.from('local\0file:.git/config\0core.ignorecase\ntrue\0');
    const empty = Buffer.alloc(0), warning = Buffer.from('warning\n');
    const statusPolicy = (index: Buffer, configError: Buffer, indexError: Buffer) => {
        const probe = new GitInvocation(process.cwd(), 5000, (spec) => spec.args.includes('config') ?
            { code: 0, stdout: config, stderr: configError } : { code: 0, stdout: index, stderr: indexError }, () => 0, {});
        return probe.statusPolicy();
    };
    assert.deepEqual(statusPolicy(empty, warning, empty), []);
    assert.deepEqual(statusPolicy(empty, empty, warning), []);
    assert.deepEqual(statusPolicy(Buffer.from('truncated'), empty, empty), []);
});
test('repository fsmonitor never runs, while ordinary clean/dirty semantics and config bytes survive', t => {
    const f = fixture(t); f.git('config', 'core.fsmonitor', f.command);
    const before = fs.readFileSync(join(f.repo, '.git/config'));
    const git = f.invocation(), policy = git.worktreePolicy();
    assert.equal(git.command(status, policy).code, 0);
    assert.equal(fs.existsSync(f.marker), false);
    fs.writeFileSync(join(f.repo, 'file.txt'), 'bbbb\n');
    assert.match(git.command(status, policy).stdout.toString(), /1 \.M /u);
    assert.equal(fs.existsSync(f.marker), false);
    assert.deepEqual(fs.readFileSync(join(f.repo, '.git/config')), before);
});
test('same-length clean filter reproduction is blocked before status, including included and worktree configs', t => {
    const f = fixture(t);
    fs.writeFileSync(join(f.repo, '.gitattributes'), '*.txt filter=probe\n');
    f.git('add', '.'); f.git('commit', '-qm', 'filter');
    f.git('config', 'filter.probe.clean', f.command + ' clean');
    fs.writeFileSync(join(f.repo, 'file.txt'), 'bbbb\n');
    fs.utimesSync(join(f.repo, 'file.txt'), new Date(0), new Date(0));
    const before = fs.readFileSync(join(f.repo, '.git/config'));
    assert.throws(() => f.invocation().worktreePolicy(), (e: unknown) => e instanceof GitPolicyError && e.reason === 'filter_blocked');
    assert.throws(() => f.invocation().statusPolicy(), (e: unknown) => e instanceof GitPolicyError && e.reason === 'filter_blocked');
    assert(!fs.existsSync(f.marker)); assert.deepEqual(fs.readFileSync(join(f.repo, '.git/config')), before);
    f.git('config', '--unset', 'filter.probe.clean');
    const included = join(f.root, 'included'); fs.writeFileSync(included, '[filter "probe"]\nclean = ' + JSON.stringify(f.command + ' clean') + '\n');
    f.git('config', 'include.path', included);
    assert.throws(() => f.invocation().worktreePolicy(), GitPolicyError);
    f.git('config', '--unset', 'include.path'); f.git('config', 'extensions.worktreeConfig', 'true');
    f.git('config', '--worktree', 'filter.probe.clean', f.command + ' clean');
    assert.throws(() => f.invocation().worktreePolicy(), GitPolicyError); assert(!fs.existsSync(f.marker));
    // Exercise the unguarded control only after every protected observation.
    // No prior probe or marker deletion can influence the absence assertion.
    f.git('--no-optional-locks', ...status); assert(fs.existsSync(f.marker), 'baseline executes clean');
});
test('user-managed global filters retain their transformation and configuration', t => {
    const f = fixture(t);
    fs.writeFileSync(join(f.repo, '.gitattributes'), '*.txt filter=probe\n'); f.git('add', '.'); f.git('commit', '-qm', 'filter');
    f.git('config', '--global', 'filter.probe.clean', f.command + ' clean'); fs.writeFileSync(join(f.repo, 'file.txt'), 'bbbb\n');
    fs.utimesSync(join(f.repo, 'file.txt'), new Date(0), new Date(0));
    const before = fs.readFileSync(f.global), git = f.invocation();
    assert.equal(git.command(status, git.worktreePolicy()).code, 0); assert(fs.existsSync(f.marker));
    assert.deepEqual(fs.readFileSync(f.global), before);
});
test('implicit bare discovery is refused and linked worktrees keep the common repository identity', t => {
    const f = fixture(t), bare = join(f.root, 'bare'), tree = join(f.root, 'linked tree');
    f.git('init', '--bare', '-q', bare);
    assert.notEqual(f.invocation(bare).command(['rev-parse', '--is-bare-repository']).code, 0);
    f.git('worktree', 'add', '-qb', 'linked', tree);
    const linked = f.invocation(tree); assert.equal(linked.command(status, linked.worktreePolicy()).code, 0);
    f.git('config', 'filter.bad.clean', f.command); assert.throws(() => f.invocation(tree).worktreePolicy(), GitPolicyError);
});
test('nested submodule filters cannot bypass the parent status policy', t => {
    const f = fixture(t), source = fixture(t);
    f.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source.repo, 'nested');
    f.git('commit', '-qm', 'submodule');
    const module = join(f.repo, 'nested');
    const configured = spawnSync('git', ['-C', module, 'config', 'filter.hidden.clean', f.command + ' clean'], {env:f.env});
    assert.equal(configured.status, 0);
    assert.throws(() => f.invocation().worktreePolicy(), GitPolicyError); assert(!fs.existsSync(f.marker));
});
test('indirect Git receives policy after both forms of user runtime configuration', t => {
    const f = fixture(t), env = gitEnvironment({ ...f.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Kept', GIT_CONFIG_PARAMETERS: "'core.fsmonitor=unsafe'" });
    const result = spawnSync('git', ['-C', f.repo, 'config', '--get', 'core.fsmonitor'], { env, encoding: 'utf8' });
    assert.equal(result.status, 0); assert.equal(result.stdout.trim(), '');
    assert.equal(spawnSync('git', ['-C', f.repo, 'config', '--get', 'user.name'], { env, encoding: 'utf8' }).stdout.trim(), 'Kept');
    assert.throws(() => gitEnvironment({GIT_CONFIG_COUNT:'-1'}), GitPolicyError);
    assert.throws(() => gitEnvironment({GIT_CONFIG_COUNT:'1'}), GitPolicyError);
});
test('Git runtime overrides and cache inputs use Windows casing rules without changing POSIX lookup', () => {
    const env = {
        PATH: '/old', Path: '/reviewed',
        GIT_CONFIG_COUNT: '0', Git_Config_Count: '1',
        Git_Config_Key_0: 'user.name', Git_Config_Value_0: 'Kept',
        Git_Config_Parameters: "'user.email=kept@example.invalid'",
        Git_Optional_Locks: '1', git_terminal_prompt: '1', lc_all: 'other', custom_value: 'Kept',
    };
    const result = gitEnvironment(env);
    assert.equal(result.GIT_OPTIONAL_LOCKS, '0');
    assert.equal(result.GIT_TERMINAL_PROMPT, '0');
    assert.equal(result.LC_ALL, 'C');
    assert.equal(result.custom_value, 'Kept');
    if (process.platform === 'win32') {
        assert.equal(result.PATH, env.Path);
        assert.equal(result.GIT_CONFIG_COUNT, '3');
        assert.equal(result.GIT_CONFIG_KEY_0, env.Git_Config_Key_0);
        assert.equal(result.GIT_CONFIG_VALUE_0, env.Git_Config_Value_0);
        assert.equal(result.GIT_CONFIG_PARAMETERS, env.Git_Config_Parameters + " 'core.fsmonitor=' 'safe.bareRepository=explicit'");
        for (const alias of ['Path', 'Git_Config_Count', 'Git_Optional_Locks', 'git_terminal_prompt', 'lc_all'])
            assert.equal(Object.hasOwn(result, alias), false);
        const canonical = {
            PATH: env.Path, GIT_CONFIG_COUNT: env.Git_Config_Count,
            GIT_CONFIG_KEY_0: env.Git_Config_Key_0, GIT_CONFIG_VALUE_0: env.Git_Config_Value_0,
            GIT_CONFIG_PARAMETERS: env.Git_Config_Parameters, GIT_OPTIONAL_LOCKS: '1', GIT_TERMINAL_PROMPT: '1',
        };
        assert.deepEqual(gitEnvironmentInputs(env), gitEnvironmentInputs(canonical));
        assert.throws(() => gitEnvironment({ Git_Config_Count: '1' }), GitPolicyError);
    } else {
        assert.equal(result.PATH, env.PATH);
        assert.equal(result.Path, env.Path);
        assert.equal(result.GIT_CONFIG_COUNT, '2');
        assert.equal(result.GIT_CONFIG_KEY_0, 'core.fsmonitor');
        assert.equal(result.Git_Config_Key_0, env.Git_Config_Key_0);
        assert.equal(result.GIT_CONFIG_PARAMETERS, "'core.fsmonitor=' 'safe.bareRepository=explicit'");
        assert.deepEqual(gitEnvironmentInputs({ PATH: env.PATH, Path: env.Path }), [['PATH', env.PATH], ['Path', env.Path]]);
    }
});
test('local Git probes disable lazy fetching without changing provider environment construction', () => {
    const env = { GIT_NO_LAZY_FETCH: '0', Git_No_Lazy_Fetch: '0' };
    const invocation = new GitInvocation(process.cwd(), 1000, (_spec, options) => {
        assert.equal(options.environment?.GIT_NO_LAZY_FETCH, '1');
        assert.equal(options.environment?.Git_No_Lazy_Fetch, process.platform === 'win32' ? undefined : '0');
        return { code: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    }, () => 0, env);
    assert.equal(invocation.command(['rev-parse', 'HEAD']).code, 0);
    assert.equal(env.GIT_NO_LAZY_FETCH, '0');
    assert.equal(gitEnvironment(env).GIT_NO_LAZY_FETCH, '0');
});
test('a local batch probe leaves a missing partial-clone object unhydrated', t => {
    const f = fixture(t);
    const support = spawnSync('git', ['--no-lazy-fetch', '--version'], { env: f.env, encoding: 'utf8', timeout: 5000, windowsHide: true });
    if (support.status !== 0 && support.stderr?.includes('unknown option: --no-lazy-fetch')) {
        t.skip('This Git version has no opt-out for lazy object fetches');
        return;
    }
    assert.equal(support.status, 0, support.stderr);
    f.git('config', 'uploadpack.allowFilter', 'true');
    f.git('config', 'uploadpack.allowAnySHA1InWant', 'true');
    const clone = join(f.root, 'partial clone');
    const partial = spawnSync('git', ['-C', f.repo, '-c', 'protocol.file.allow=always', 'clone', '-q',
        '--filter=blob:none', '--no-checkout', pathToFileURL(f.repo).href, clone],
    { env: f.env, encoding: 'utf8', timeout: 10000, windowsHide: true });
    if (partial.stderr && /unknown option:? [\x27"]?(?:--)?filter|filtering not recognized by server, ignoring/u.test(partial.stderr)) {
        t.skip('This Git or its local transport does not support filtered clones');
        return;
    }
    assert.equal(partial.status, 0, partial.stderr);
    const oid = f.git('rev-parse', 'HEAD:file.txt').trim();
    const pack = join(clone, '.git', 'objects', 'pack');
    const before = fs.readdirSync(pack).sort();
    const probe = f.invocation(clone).command(['cat-file', '--batch-check=%(objectname) %(objecttype)'], [], { input: Buffer.from(oid + '\n') });
    assert.equal(probe.code, 0, probe.stderr.toString('utf8'));
    assert.equal(probe.stdout.toString('utf8').trim(), oid + ' missing');
    assert.deepEqual(fs.readdirSync(pack).sort(), before);

    const control = spawnSync('git', ['-C', clone, '-c', 'protocol.file.allow=always', 'cat-file', '-t', oid],
        { env: f.env, encoding: 'utf8', timeout: 10000, windowsHide: true });
    assert.equal(control.status, 0, control.stderr);
    assert.equal(control.stdout.trim(), 'blob');
    assert.notDeepEqual(fs.readdirSync(pack).sort(), before);
});
test('known drivers pin external executables and reject repository shims, operators and unsafe names', t => {
    const f = fixture(t), external = join(f.root, process.platform === 'win32' ? 'git-crypt.exe' : 'git-crypt');
    fs.writeFileSync(external, '', {mode:0o700});
    const entry = (value: string, name = 'crypt') => ({scope:'local', origin:'file:.git/config', key:'filter.' + name + '.clean', name, field:'clean', value});
    assert.equal(filterOverrides([entry('"' + external + '" clean')], [f.repo], f.env).length, 1);
    for (const value of ['"' + external + '" clean; anything', 'node -e anything', 'git-lfs clean -- %f && anything'])
        assert.throws(() => filterOverrides([entry(value)], [f.repo], f.env), GitPolicyError);
    assert.throws(() => filterOverrides([entry('', 'a=b')], [f.repo], f.env), GitPolicyError);
    const local = join(f.repo, process.platform === 'win32' ? 'git-crypt.exe' : 'git-crypt'); fs.writeFileSync(local, '', {mode:0o700});
    assert.throws(() => filterOverrides([entry('"' + local + '" clean')], [f.repo], f.env), GitPolicyError);
    const lfs = join(f.root, process.platform === 'win32' ? 'git-lfs.exe' : 'git-lfs'); fs.writeFileSync(lfs, '', {mode:0o700});
    const lfsEnv = {...f.env, PATH:f.root + delimiter + (f.env.PATH ?? '')};
    assert.match(filterOverrides([entry('git-lfs clean -- %f', 'lfs')], [f.repo], lfsEnv)[0]!, /git-lfs(?:\.exe)?' clean -- %f$/u);
    fs.copyFileSync(lfs, join(f.repo, process.platform === 'win32' ? 'git-lfs.exe' : 'git-lfs'));
    if (process.platform !== 'win32') fs.chmodSync(join(f.repo, 'git-lfs'), 0o700);
    assert.throws(() => filterOverrides([entry('git-lfs clean -- %f', 'lfs')], [f.repo], {...lfsEnv, PATH:f.repo}), GitPolicyError);
    assert.throws(() => filterEntries('local\0file:.git/config\0broken\0'), GitPolicyError);
    if(process.platform!=='win32'){
        // An outside alias named git-crypt must not resolve to a different
        // interpreter that could execute a repository file named "clean".
        fs.unlinkSync(external);fs.symlinkSync(process.execPath,external);
        assert.throws(()=>filterOverrides([entry('"'+external+'" clean')],[f.repo],f.env),GitPolicyError);
        fs.unlinkSync(lfs);fs.symlinkSync(process.execPath,lfs);
        assert.throws(()=>filterOverrides([entry('git-lfs clean -- %f','lfs')],[f.repo],lfsEnv),GitPolicyError);
    }
});
test('standard repository Git LFS retains real clean-filter semantics and unchanged configuration',t=>{
    const f=fixture(t);
    // Allow cold executable preparation before the bounded product checks.
    f.gitWithTimeout(30000,'lfs','version');
    for(const [field,value] of [['clean','git-lfs clean -- %f'],['smudge','git-lfs smudge -- %f'],['process','git-lfs filter-process'],['required','true']])f.git('config','filter.lfs.'+field,value!);
    fs.writeFileSync(join(f.repo,'.gitattributes'),'*.bin filter=lfs diff=lfs merge=lfs -text\n');
    fs.writeFileSync(join(f.repo,'large.bin'),'same length before\n');f.git('add','.');f.git('commit','-qm','LFS pointer');
    assert.match(f.git('show','HEAD:large.bin'),/^version https:\/\/git-lfs.github.com\/spec\/v1/u);
    const before=fs.readFileSync(join(f.repo,'.git/config')),clean=f.invocation();
    assert(!clean.command(status,clean.worktreePolicy()).stdout.toString().includes('large.bin'));
    fs.writeFileSync(join(f.repo,'large.bin'),'same length after!\n');fs.utimesSync(join(f.repo,'large.bin'),new Date(0),new Date(0));
    const changed=f.invocation(),result=changed.command(status,changed.worktreePolicy());assert.equal(result.code,0,result.stderr.toString());assert.match(result.stdout.toString(),/1 \.M .*large\.bin/u);
    assert.deepEqual(fs.readFileSync(join(f.repo,'.git/config')),before);
});
