import test, { type TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setup, assert, fs, join, plain, pythonJson } from './runtime-support.js';
import { GitCollector } from '../src/runtime/git.js';
import { parsePorcelain, numstat, GIT_CACHE_TTL_NS, GIT_CACHE_VERSION } from '@fbincon/statusline-core/runtime/git';
import { CommandTimeout, runCommand } from '@fbincon/statusline-platform/command';
import { atomicWrite, lock } from '@fbincon/statusline-platform/files';
import { createStorage } from '../src/config/storage.js';
import { cleanupCache, reviewCaches } from '../src/recovery/cache.js';
import { GIT_CACHE_MAINTENANCE_LOCK } from '../src/runtime/git-cache-entry.js';
import { gitCacheLock } from '../src/runtime/git-display-snapshot.js';
import { runtimeIO } from '../src/runtime/io.js';
const OID = '0123456789abcdef0123456789abcdef01234567';
const ok = (updates = {}) => ({ kind: 'ok', branch: 'main', oid: OID, upstream: null, ahead: 0, behind: 0, upstream_gone: false, staged: 0, unstaged: 0, conflicts: 0, untracked: 0, ...updates });
function git(path: string, ...args: string[]): string { const r = spawnSync('git', ['-C', path, ...args], { encoding: 'utf8', timeout: 10000, windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout; }
function repository(t: TestContext) {
    const f = setup(t), path = join(f.root, 'repo');
    fs.mkdirSync(path);
    git(path, 'init', '-q', '-b', 'main');
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'], ['core.hooksPath', join(f.root, 'no-hooks')]])
        git(path, 'config', key!, value!);
    const commit = () => { git(path, 'add', '--all'); git(path, 'commit', '-q', '-m', 'test'); };
    fs.writeFileSync(join(path, 'text'), 'one\ntwo\n');
    commit();
    git(path, 'checkout', '-q', '-b', 'feature');
    const collector = new GitCollector(f.context);
    return { ...f, path, commit, collector };
}
test('tests.rendering.test_statusline_git.GitParserTests.test_all_change_codes_and_all_conflicts', () => {
    const records = [`# branch.oid ${OID}`, '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1'];
    for (const code of 'MTADC')
        records.push(`1 ${code}. N... metadata staged-${code}`, `1 .${code} N... metadata unstaged-${code}`);
    records.push('2 R. N... metadata renamed-new\trenamed-old', '2 .R N... metadata renamed-new\trenamed-old', '1 MM N... metadata both.txt');
    for (const xy of ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])
        records.push(`u ${xy} N... metadata conflict-${xy}`);
    records.push('? nested/one.txt', '? nested/two.txt', '! ignored.log');
    assert.deepEqual(plain(parsePorcelain(records.join('\n') + '\n')), ok({ upstream: 'origin/main', ahead: 2, behind: 1, staged: 7, unstaged: 7, conflicts: 7, untracked: 2 }));
});
test('tests.rendering.test_statusline_git.GitParserTests.test_branch_variants', () => {
    for (const [raw, expected] of [
        [`# branch.oid ${OID}\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -0\n`, ok({ upstream: 'origin/main' })],
        [`# branch.oid ${OID}\n# branch.head local\n`, ok({ branch: 'local' })],
        [`# branch.oid ${OID}\n# branch.head main\n# branch.upstream origin/main\n`, ok({ upstream: 'origin/main', upstream_gone: true })],
        [`# branch.oid ${OID}\n# branch.head (detached)\n`, ok({ branch: 'HEAD@' + OID.slice(0, 7) })],
        ['# branch.oid (initial)\n# branch.head newborn\n', ok({ branch: 'newborn', oid: null })],
    ] as const)
        assert.deepEqual(plain(parsePorcelain(raw)), expected);
});
test('tests.rendering.test_statusline_git.GitParserTests.test_non_repo_and_git_failures_are_distinct', t => {
    const f = setup(t);
    for (const stderr of ['fatal: not a git repository (or any parent): .git\n', 'fatal: detected dubious ownership in repository\n', 'fatal: cannot open .git/index: Permission denied\n', 'fatal: bad object HEAD\n']) {
        const collector = new GitCollector(f.context, undefined, () => ({ code: 128, stdout: Buffer.alloc(0), stderr: Buffer.from(stderr) }));
        assert.deepEqual(collector.uncached(f.root), { kind: stderr.includes('not a git repository') ? 'not_repo' : 'error', ...(stderr.includes('not a git repository') ? {} : {reason:'policy_unavailable'}) });
    }
    for (const error of [new CommandTimeout(), Object.assign(new Error(), { code: 'EACCES' }), Object.assign(new Error(), { code: 'ENOENT' })])
        assert.deepEqual(new GitCollector(f.context, undefined, () => { throw error; }).uncached(f.root), { kind: 'error' });
});
test('tests.rendering.test_statusline_git.GitParserTests.test_malformed_porcelain_is_an_error', () => {
    for (const raw of ['', `# branch.oid ${OID}\n`, `# branch.oid ${OID}\n# branch.head main\n# branch.ab ahead behind\n`, `# branch.oid ${OID}\n# branch.head main\nx unknown\n`, `# branch.oid ${OID}\n# branch.head main\n1 U. metadata\n`])
        assert.deepEqual(parsePorcelain(raw), { kind: 'error' });
});
test('tests.rendering.test_statusline_git.GitCacheTests.test_write_read_permissions_ttl_and_atomicity', t => {
    const f = setup(t), collector = new GitCollector(f.context), now = 1000000000000n;
    f.clock(now);
    collector.writeCache('session-a', f.root, ok({ staged: 1 }));
    const path = collector.path('session-a');
    assert.ok(fs.existsSync(path));
    if (process.platform !== 'win32') {
        assert.equal(fs.statSync(path).mode & 0o777, 0o600);
        assert.equal(fs.statSync(collector.directory()).mode & 0o777, 0o700);
    }
    assert.deepEqual(fs.readdirSync(collector.directory()).filter(n => n.endsWith('.tmp')), []);
    const raw = JSON.parse(fs.readFileSync(path, 'utf8'));
    assert.equal(raw.version, GIT_CACHE_VERSION);
    assert.equal(raw.cwd, f.root);
    f.clock(now + GIT_CACHE_TTL_NS);
    assert.deepEqual(plain(collector.readCache('session-a', f.root)), ok({ staged: 1 }));
    f.clock(now + GIT_CACHE_TTL_NS + 1n);
    assert.equal(collector.readCache('session-a', f.root), null);
    f.clock(now - 1n);
    assert.equal(collector.readCache('session-a', f.root), null);
});
test('tests.rendering.test_statusline_git.GitCacheTests.test_schema_and_directory_mismatch_are_misses', t => {
    const f = setup(t), collector = new GitCollector(f.context);
    collector.writeCache('session-b', f.root, ok());
    assert.equal(collector.readCache('session-b', join(f.root, 'other')), null);
    fs.writeFileSync(collector.path('legacy'), pythonJson({ checked_ns: f.context.sample().wall_ns, cwd: f.root, value: ['main', 0, 0, 0] }));
    assert.equal(collector.readCache('legacy', f.root), null);
});
test('tests.rendering.test_statusline_git.GitCacheTests.test_git_status_caches_each_session_current_directory', t => {
    const f = setup(t);
    let calls = 0;
    const collector = new GitCollector(f.context, undefined, (spec, options) => { if (spec.args.includes('config') || spec.args.includes('ls-files')) return {code:spec.args.includes('config') ? 1 : 0,stdout:Buffer.alloc(0),stderr:Buffer.alloc(0)}; calls++; assert.ok(spec.args.includes('--porcelain=v2')); assert.ok(spec.args.includes('--renames')); assert.ok(spec.args.includes('--untracked-files=all')); assert.ok(options.timeoutMs > 0 && options.timeoutMs <= 2000); assert.equal(options.environment!.LC_ALL, 'C'); return { code: 0, stdout: Buffer.from(`# branch.oid ${OID}\n# branch.head main\n`), stderr: Buffer.alloc(0) }; });
    collector.status(f.root, 's');
    collector.status(f.root, 's');
    assert.equal(calls, 1);
    collector.status(join(f.root, 'other'), 's');
    assert.equal(calls, 2);
});
test('a branch-only layout uses one read-only probe and cannot satisfy a full status request', t => {
    const f = repository(t), nested = join(f.path, 'nested 中文 & $');
    fs.mkdirSync(nested);
    fs.writeFileSync(join(nested, 'untracked.txt'), 'new\n');
    git(f.path, 'tag', 'feature', 'main');
    const global = join(f.root, 'fixture-gitconfig');
    fs.writeFileSync(global, '');
    const args: Array<readonly string[]> = [];
    const collector = new GitCollector(f.context, undefined, (spec, options) => {
        args.push(spec.args);
        return runCommand(spec, { ...options, environment: { ...options.environment,
            GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: global } });
    });
    const branch = { kind: 'branch', branch: 'feature' };
    assert.deepEqual(collector.status(nested, 's', true), branch);
    assert.equal(args.length, 1);
    assert.ok(args[0]!.includes('rev-parse'));
    assert.deepEqual(collector.readCache('s', nested, true), branch);
    assert.equal(collector.readCache('s', nested), null);

    const status = plain(collector.status(nested, 's'));
    assert.equal(status.kind, 'ok');
    assert.equal(status.untracked, 1);
    assert.equal(args.length, 4);
    assert.deepEqual(collector.readCache('s', nested, true), branch);
    assert.notEqual(collector.path('s'), collector.path('s', true));

    // Some hosted runners install system filter settings. Full status must
    // then resolve the worktree roots to establish filter ownership.
    fs.writeFileSync(global, '[filter "fixture"]\n\trequired = false\n');
    args.length = 0;
    assert.deepEqual(collector.status(nested, 'with-filter', true), branch);
    assert.equal(args.length, 1);
    assert.deepEqual(plain(collector.status(nested, 'with-filter')), status);
    assert.deepEqual(args.map(call => call.find(arg => ['rev-parse', 'config', 'ls-files', 'status'].includes(arg))),
        ['rev-parse', 'config', 'ls-files', 'rev-parse', 'status']);
    assert(args[3]?.includes('--absolute-git-dir'));
});
test('tests.rendering.test_statusline_git.GitCacheTests.test_pruning_removes_stale_and_oldest_excess_files', t => {
    const f = setup(t), collector = new GitCollector(f.context), now = 1000000000;
    fs.mkdirSync(collector.directory(), { recursive: true });
    f.clock(BigInt(now) * 1000000000n);
    const seed = (session: string, version: number, at: number) => {
        const path = collector.path(session);
        atomicWrite(path, pythonJson({ version, cwd: f.root, checked_ns: BigInt(now) * 1000000000n, value: ok() }));
        fs.utimesSync(path, at, at);
        return path;
    };
    const oldVersion = seed('stale', 2, now - 10);
    for (let i = 0; i < 5; i++) {
        seed('live-' + i, GIT_CACHE_VERSION, now - i / 10);
    }
    const unexpected = join(collector.directory(), 'foreign.json');
    atomicWrite(unexpected, '{}');
    fs.utimesSync(unexpected, now - 10, now - 10);
    const future = seed('future-format', GIT_CACHE_VERSION + 1, now - 10);
    const before = [unexpected, future].map(path => ({ path, raw: fs.readFileSync(path), mode: fs.statSync(path).mode }));
    collector.prune(1000000000n, 3);
    assert(!fs.existsSync(oldVersion));
    assert.deepEqual(fs.readdirSync(collector.directory()).sort(), [
        GIT_CACHE_MAINTENANCE_LOCK, 'foreign.json', basename(future),
        ...[0, 1, 2].map(i => basename(collector.path('live-' + i))),
    ].sort());
    for (const expected of before) {
        assert.deepEqual(fs.readFileSync(expected.path), expected.raw);
        assert.equal(fs.statSync(expected.path).mode, expected.mode);
    }
});

test('[storage-cache-synchronous] actual Git status, branch and diff samples share reviewed cleanup and publication locks', t => {
    const f = repository(t), { collector } = f;
    fs.writeFileSync(join(f.path, 'text'), 'one\nnew\nextra\n');
    f.commit();
    assert.equal(collector.status(f.path, 'status').kind, 'ok');
    assert.equal(collector.status(f.path, 'branch', true).kind, 'branch');
    assert.deepEqual(plain(collector.branchDiff(f.path)).value, { files: 1, added: 2, removed: 1 });
    const diff = fs.readdirSync(collector.directory()).find(name => name.startsWith('diff-') && name.endsWith('.json'));
    assert(diff);
    const paths = [collector.path('status'), collector.path('branch', true), join(collector.directory(), diff)];
    const rows = reviewCaches(f.root, {}).rows;
    const release = lock(gitCacheLock(f.context, GIT_CACHE_MAINTENANCE_LOCK).path, true);
    const apply = (id: string, expected: string) => createStorage().lock(f.root, () => cleanupCache(f.root, id, expected, {}));
    try {
        const target = rows.find(row => row.path === paths[0]);
        assert(target?.removable);
        assert.throws(() => apply(target.id, target.revision), { code: 'configuration_conflict' });
        assert(fs.existsSync(paths[0]!));
        assert.equal(collector.status(f.path, 'during-review').kind, 'ok');
        assert(!fs.existsSync(collector.path('during-review')));
    } finally { release(); }
    for (const path of paths) {
        const row = rows.find(candidate => candidate.path === path);
        assert(row?.removable, 'Expected a removable Git cache at ' + path);
        assert(apply(row.id, row.revision));
        assert(!fs.existsSync(path));
    }
    assert.equal(collector.status(f.path, 'status').kind, 'ok');
    assert.equal(collector.status(f.path, 'branch', true).kind, 'branch');
    assert.deepEqual(plain(collector.branchDiff(f.path)).value, { files: 1, added: 2, removed: 1 });
    for (const path of paths) assert(fs.existsSync(path));
});
test('background Git publishers share the directory maintenance interval', t => {
    const f = setup(t), io = runtimeIO();
    let scans = 0, now = 1_790_000_000;
    const adapters = {
        ...io,
        entries(path: string) { scans++; return io.entries(path); },
        write(path: string, bytes: Buffer) {
            io.write(path, bytes);
            fs.utimesSync(path, now, now);
        },
    };
    const first = new GitCollector(f.context, adapters), second = new GitCollector(f.context, adapters);
    fs.mkdirSync(first.directory());
    const prune = (collector: GitCollector) => {
        f.clock(BigInt(now) * 1_000_000_000n);
        collector.pruneAfterDisplay();
    };
    prune(first);
    now += 59;
    prune(second);
    assert.equal(scans, 1);
    now++;
    prune(second);
    assert.equal(scans, 2);
    now -= 61;
    prune(first);
    assert.equal(scans, 3, 'Do not retain a maintenance marker from a future clock value');
});
test('tests.runtime.test_branch_diff.BranchDiffTests.test_merge_base_excludes_worktree_and_binary_counts_only_files', t => {
    const f = repository(t);
    fs.writeFileSync(join(f.path, 'text'), 'one\nnew\nextra\n');
    fs.writeFileSync(join(f.path, 'binary'), Buffer.from('\0binary'));
    f.commit();
    fs.writeFileSync(join(f.path, 'text'), 'uncommitted');
    const result = plain(f.collector.branchDiff(f.path));
    assert.deepEqual(result.value, { files: 2, added: 2, removed: 1 });
    assert.equal(result.base_ref, 'main');
    git(f.path, 'checkout', '-q', '--detach');
    assert.deepEqual(plain(f.collector.branchDiff(f.path)).value, result.value);
    assert.deepEqual(plain(f.collector.branchDiff(f.path, 'HEAD')).value, { files: 0, added: 0, removed: 0 });
});
test('tests.runtime.test_branch_diff.BranchDiffTests.test_cache_reuses_diff_and_invalidates_when_base_or_head_changes', t => {
    const f = repository(t);
    fs.writeFileSync(join(f.path, 'text'), 'one\ntwo\nthree\n');
    f.commit();
    const first = plain(f.collector.branchDiff(f.path));
    let expensive = 0;
    const collector = new GitCollector(f.context, undefined, (spec, options) => { if (spec.args.includes('diff') || spec.args.includes('merge-base'))
        expensive++; return runCommand(spec, options); });
    assert.deepEqual(plain(collector.branchDiff(f.path)).value, first.value);
    assert.equal(expensive, 0);
    git(f.path, 'branch', '-f', 'main', 'HEAD');
    assert.equal(plain(collector.branchDiff(f.path)).value.files, 0);
    fs.writeFileSync(join(f.path, 'text'), 'new head\n');
    f.commit();
    assert.equal(plain(collector.branchDiff(f.path)).value.files, 1);
});
test('a cached commit diff checks HEAD and the ordered base candidates with two Git processes', t => {
    const f = repository(t);
    fs.appendFileSync(join(f.path, 'text'), 'feature change\n');
    f.commit();
    git(f.path, 'tag', '-a', 'base-tag', 'main', '-m', 'base');
    const sample = plain(f.collector.branchDiff(f.path));
    const launches: Array<{ args: readonly string[]; input?: string }> = [];
    const collector = new GitCollector(f.context, undefined, (spec, options) => {
        if (spec.args.includes('cat-file'))
            assert.equal(options.maxOutputBytes, 4096);
        launches.push({ args: spec.args, input: options.input?.toString('utf8') });
        return runCommand(spec, options);
    });
    assert.deepEqual(plain(collector.branchDiff(f.path)), sample);
    assert.equal(launches.length, 2);
    assert.ok(launches[0]!.args.includes('--show-toplevel'));
    assert.ok(launches[1]!.args.includes('cat-file'));
    assert.equal(launches[1]!.input, 'HEAD^{commit}\norigin/HEAD^{commit}\nmain^{commit}\nmaster^{commit}\n');

    launches.length = 0;
    assert.deepEqual(plain(collector.branchDiff(f.path, 'base-tag')), { ...sample, base_ref: 'base-tag' });
    assert.equal(launches.length, 2);
    assert.equal(launches[1]!.input, 'HEAD^{commit}\nbase-tag^{commit}\n');

    const worktreeHead = f.collector.uncached(f.path).oid as string;
    launches.length = 0;
    const combined = () => collector.branchDiff(f.path, null, 2000, { worktreeHead });
    assert.deepEqual(plain(combined()), sample);
    // The first combined query on Windows may have used a different path
    // representation from Git's forward-slash spelling in the standalone key.
    launches.length = 0;
    assert.deepEqual(plain(combined()), sample);
    assert.equal(launches.length, 1);
    assert.ok(launches[0]!.args.includes('cat-file'));
    launches.length = 0;
    assert.deepEqual(plain(collector.branchDiff(f.path, 'HEAD', 2000, { worktreeHead })).value, { files: 0, added: 0, removed: 0 });
    assert.equal(launches.length, 1, 'identical verified commits do not need a merge base or diff process');
    fs.appendFileSync(join(f.path, 'text'), 'another change\n');
    f.commit();
    assert.deepEqual(combined(), { value: null, reason: 'source_unavailable' });

    launches.length = 0;
    for (const rejected of ['main\nHEAD', '--untrusted', 'a'.repeat(257), 'x'.repeat(513)])
        assert.deepEqual(collector.branchDiff(f.path, rejected), { value: null, reason: 'base_unavailable' });
    assert.deepEqual(launches, []);
});
test('a malformed or oversized batch response cannot supply a commit pair', t => {
    const f = setup(t), stdout = [Buffer.from(OID + ' commit\n'), Buffer.alloc(4097, 10)];
    for (const bytes of stdout) {
        const collector = new GitCollector(f.context, undefined, (spec, options) => {
            if (spec.args.includes('--show-toplevel'))
                return { code: 0, stdout: Buffer.from(f.root + '\n'), stderr: Buffer.alloc(0) };
            assert.ok(spec.args.includes('cat-file'));
            assert.equal(options.maxOutputBytes, 4096);
            return { code: 0, stdout: bytes, stderr: Buffer.alloc(0) };
        });
        assert.deepEqual(collector.branchDiff(f.root), { value: null, reason: 'source_unavailable' });
    }
    assert.equal(fs.existsSync(join(f.root, 'git_cache')), false);
});
test('tests.runtime.test_branch_diff.BranchDiffTests.test_unavailable_ref_or_unrelated_history_never_invent_zero', t => {
    const f = repository(t);
    assert.equal(f.collector.branchDiff(f.path, 'missing').reason, 'base_unavailable');
    git(f.path, 'checkout', '-q', '--orphan', 'unrelated');
    fs.writeFileSync(join(f.path, 'other'), 'other');
    f.commit();
    const result = f.collector.branchDiff(f.path, 'main');
    assert.equal(result.reason, 'merge_base_unavailable');
    assert.equal(result.value, null);
});
test('tests.runtime.test_branch_diff.BranchDiffTests.test_origin_head_precedes_local_main_and_timeout_is_shared', t => {
    const f = repository(t);
    git(f.path, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
    git(f.path, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    assert.equal(f.collector.branchDiff(f.path).base_ref, 'origin/HEAD');
    assert.equal(new GitCollector(f.context, undefined, () => { throw new CommandTimeout(); }).branchDiff(f.path).reason, 'timeout');
    assert.equal(f.collector.branchDiff(f.path, null, 0).reason, 'timeout');
    let time = 0, calls = 0;
    const collector = new GitCollector(f.context, undefined, (spec, options) => { calls++; assert.equal(options.timeoutMs, 2000); time += 2001; return runCommand(spec, options); }, () => time);
    assert.equal(collector.branchDiff(f.path).reason, 'timeout');
    assert.equal(calls, 1);
});
test('tests.runtime.test_branch_diff.BranchDiffTests.test_nul_filenames_and_rename_numstat_are_parsed', () => {
    assert.deepEqual(plain(numstat(Buffer.from('1\t2\tline\nfile\0-\t-\tbinary\0'))), { files: 2, added: 1, removed: 2 });
    assert.deepEqual(plain(numstat(Buffer.from('1\t0\t\0old\0new\0'))), { files: 1, added: 1, removed: 0 });
    assert.throws(() => numstat(Buffer.from('1\t0\t\0old')));
    assert.throws(() => numstat(Buffer.from('-\t2\tbad\0')));
});
test('tests.runtime.test_branch_diff.BranchDiffTests.test_shallow_clone_without_merge_base_is_unavailable', t => {
    const f = repository(t);
    fs.writeFileSync(join(f.path, 'text'), 'changed\n');
    f.commit();
    const clone = join(f.root, 'clone');
    git(f.root, 'clone', '-q', '--depth', '1', '--branch', 'feature', pathToFileURL(f.path).href, clone);
    assert.equal(f.collector.branchDiff(clone, git(f.path, 'rev-parse', 'main').trim()).value, null);
});
test('tests.rendering.test_statusline_git.GitIntegrationTests.test_real_status_counts_types_rename_both_and_nested_untracked', { skip: process.platform === 'win32' }, t => {
    const f = repository(t);
    for (const name of ['staged-type', 'unstaged-type', 'rename-old', 'both'])
        fs.writeFileSync(join(f.path, name), 'initial\n');
    f.commit();
    fs.unlinkSync(join(f.path, 'staged-type'));
    fs.symlinkSync('target', join(f.path, 'staged-type'));
    git(f.path, 'add', 'staged-type');
    fs.unlinkSync(join(f.path, 'unstaged-type'));
    fs.symlinkSync('target', join(f.path, 'unstaged-type'));
    git(f.path, 'mv', 'rename-old', 'rename-new');
    fs.writeFileSync(join(f.path, 'both'), 'staged\n');
    git(f.path, 'add', 'both');
    fs.appendFileSync(join(f.path, 'both'), 'unstaged\n');
    fs.mkdirSync(join(f.path, 'nested'));
    for (const name of ['nested/one.txt', 'nested/two.txt', 'root-untracked.txt'])
        fs.writeFileSync(join(f.path, name), 'new\n');
    const result = plain(f.collector.uncached(f.path));
    assert.equal(result.kind, 'ok');
    assert.deepEqual([result.staged, result.unstaged, result.conflicts, result.untracked], [3, 2, 0, 3]);
});
test('tests.rendering.test_statusline_git.GitIntegrationTests.test_real_submodule_dirty_state', t => {
    const f = repository(t), source = join(f.root, 'submodule-source');
    fs.mkdirSync(source);
    git(source, 'init', '-q', '-b', 'main');
    git(source, 'config', 'user.name', 'Test');
    git(source, 'config', 'user.email', 'test@example.invalid');
    git(source, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(join(source, 'seed.txt'), 'initial\n');
    git(source, 'add', '.');
    git(source, 'commit', '-q', '-m', 'seed');
    git(f.path, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source, 'vendor/lib');
    f.commit();
    fs.writeFileSync(join(f.path, 'vendor/lib/seed.txt'), 'changed\n');
    const result = plain(f.collector.uncached(f.path));
    assert.equal(result.kind, 'ok');
    assert.equal(result.unstaged, 1);
});
test('tests.rendering.test_statusline_git.GitIntegrationTests.test_real_divergence_gone_detached_unborn_and_worktree', t => {
    const f = repository(t), remote = join(f.root, 'remote.git');
    git(f.path, 'checkout', '-q', 'main');
    git(f.root, 'init', '-q', '--bare', '--initial-branch=main', remote);
    git(f.path, 'remote', 'add', 'origin', remote);
    git(f.path, 'push', '-q', '-u', 'origin', 'main');
    const peer = join(f.root, 'peer');
    git(f.root, 'clone', '-q', remote, peer);
    git(peer, 'config', 'user.name', 'Test');
    git(peer, 'config', 'user.email', 'test@example.invalid');
    git(peer, 'config', 'commit.gpgsign', 'false');
    git(peer, 'commit', '-q', '--allow-empty', '-m', 'remote commit');
    git(peer, 'push', '-q', 'origin', 'main');
    git(f.path, 'commit', '-q', '--allow-empty', '-m', 'local commit');
    git(f.path, 'fetch', '-q', 'origin');
    const diverged = plain(f.collector.uncached(f.path));
    assert.deepEqual([diverged.ahead, diverged.behind], [1, 1]);
    const worktree = join(f.root, 'linked-worktree');
    git(f.path, 'worktree', 'add', '-q', '-b', 'linked', worktree);
    assert.equal(f.collector.uncached(worktree).branch, 'linked');
    assert.deepEqual(f.collector.uncached(worktree, true), { kind: 'branch', branch: 'linked' });
    git(f.path, 'checkout', '-q', '--detach');
    const detached = 'HEAD@' + git(f.path, 'rev-parse', 'HEAD').trim().slice(0, 7);
    assert.equal(f.collector.uncached(f.path).branch, detached);
    assert.deepEqual(f.collector.uncached(f.path, true), { kind: 'branch', branch: detached });
    git(f.path, 'checkout', '-q', 'main');
    git(f.root, `--git-dir=${remote}`, 'update-ref', '-d', 'refs/heads/main');
    git(f.path, 'fetch', '-q', '--prune', 'origin');
    assert.equal(f.collector.uncached(f.path).upstream_gone, true);
    const unborn = join(f.root, 'unborn');
    fs.mkdirSync(unborn);
    git(unborn, 'init', '-q', '-b', 'newborn');
    const result = f.collector.uncached(unborn);
    assert.equal(result.branch, 'newborn');
    assert.equal(result.oid, null);
    assert.deepEqual(f.collector.uncached(unborn, true), { kind: 'branch', branch: 'newborn' });
    assert.deepEqual(f.collector.uncached(f.root, true), { kind: 'not_repo' });
});
