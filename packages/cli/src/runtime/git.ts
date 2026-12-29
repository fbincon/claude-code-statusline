import { join, resolve } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { baseRef as validateBaseRef } from '@fbincon/statusline-core/config/validation';
import { object, int, truth, type Data } from '@fbincon/statusline-core/runtime/values';
import { validGitResult, validGitBranch, validDiffCounts, parsePorcelain, numstat, GIT_CACHE_VERSION, GIT_CACHE_TTL_NS, GIT_CACHE_MAX_AGE_NS, GIT_CACHE_MAX_FILES } from '@fbincon/statusline-core/runtime/git';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { runCommand, CommandTimeout, monotonicMilliseconds, type CommandRunner } from '@fbincon/statusline-platform/command';
import type { RuntimeContext } from './context.js';
import { runtimeIO, type RuntimeIO } from './io.js';
import { guardRuntimeArtifact, readRuntimeArtifact } from './artifact.js';
import { readDataJson } from './json-data.js';
import { decodeJsonBytes, decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { GitInvocation, GitPolicyError } from '@fbincon/statusline-platform/git';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { assertGitCacheWritable, gitSessionCachePath, gitCacheEnvironmentKey, gitCacheRoot, gitCachePath, gitCacheLock } from './git-display-snapshot.js';

const BRANCH_PREFIX = 'refs/heads/';
const COMMIT_ID = '[a-f0-9]{40}(?:[a-f0-9]{24})?';
const COMMIT_ROW = new RegExp('^(' + COMMIT_ID + ') commit$');
const OBJECT_ID = new RegExp('^' + COMMIT_ID + '$');
const COMMIT_LOOKUP_BYTES = 4096;
const DISPLAY_PRUNE_INTERVAL_MS = 60_000;
const CACHE = FILE_RULES['git-cache'];

function withoutLineEnd(raw: Buffer): Buffer {
    if (raw.at(-1) !== 10) return raw;
    return raw.subarray(0, process.platform === 'win32' && raw.at(-2) === 13 ? -2 : -1);
}

function worktreeStatus(invocation: GitInvocation): Data {
    const policy = invocation.statusPolicy();
    const result = invocation.command(['status', '--porcelain=v2', '--branch', '--ahead-behind', '--renames', '--untracked-files=all'], policy);
    if (result.code !== 0)
        return { kind: result.stderr.toString('utf8').includes('not a git repository') ? 'not_repo' : 'error' };
    return parsePorcelain(result.stdout.toString('utf8'));
}

function narrowBranch(invocation: GitInvocation): Data {
    // The first revision provides the full ref name. The second must
    // resolve to a commit even though we only display the ref name.
    const result = invocation.command(['rev-parse', '--revs-only', '--is-inside-work-tree',
        '--symbolic-full-name', 'HEAD', '--symbolic', 'HEAD^{commit}', '--']);
    if (result.code === 0) {
        const lines = withoutLineEnd(result.stdout).toString('utf8').split(/\r?\n/u);
        const ref = lines[1];
        if (lines.length === 3 && lines[0] === 'true' && lines[2] === 'HEAD^{commit}' && ref?.startsWith(BRANCH_PREFIX)) {
            const branch = { kind: 'branch', branch: ref.slice(BRANCH_PREFIX.length) };
            return validGitBranch(branch) ? branch : { kind: 'error' };
        }
    } else if (result.stderr.toString('utf8').includes('not a git repository')) {
        return { kind: 'not_repo' };
    }
    // Detached and unborn HEADs, and Git versions without the combined query,
    // retain the existing worktree checks and labels on the same deadline.
    const full = worktreeStatus(invocation);
    return full.kind === 'ok' ? { kind: 'branch', branch: full.branch } : full;
}

/** Resolve HEAD and all base candidates in one process. Each input is one
 * complete revision expression, never a Git option or a batch command. */
function commits(invocation: GitInvocation, refs: readonly string[]): Array<string | null> {
    const queries = refs.map(ref => ref + '^{commit}');
    const input = Buffer.from(queries.join('\n') + '\n');
    const result = invocation.command(['cat-file', '--batch-check=%(objectname) %(objecttype)'], [],
        { input, maxOutputBytes: COMMIT_LOOKUP_BYTES });
    if (result.code !== 0) return queries.map(() => null);
    if (result.stdout.length > COMMIT_LOOKUP_BYTES) throw new Error('Oversized Git commit lookup');
    const rows = withoutLineEnd(result.stdout).toString('utf8').split(/\r?\n/u);
    if (rows.length !== queries.length) throw new Error('Incomplete Git commit lookup');
    return rows.map((line, i) => {
        const oid = COMMIT_ROW.exec(line)?.[1];
        if (oid) return oid;
        const query = queries[i]!;
        if (line === query + ' missing' || line === query + ' ambiguous') return null;
        throw new Error('Invalid Git commit lookup');
    });
}

export class GitCollector {
    constructor(public readonly context: RuntimeContext, public readonly io: RuntimeIO = runtimeIO(), public readonly run: CommandRunner = runCommand, public readonly monotonic: () => number = monotonicMilliseconds) { }
    directory(): string { return gitCachePath(this.context); }
    path(session: unknown, branchOnly = false): string { return gitSessionCachePath(this.context, session, branchOnly); }
    readCache(session: unknown, cwd: string, branchOnly = false): Data | null {
        if (!truth(session))
            return null;
        try {
            const bytes = readRuntimeArtifact(gitCacheRoot(this.context), this.path(session, branchOnly), CACHE.maxBytes,
                (path, limit) => this.io.read(path, limit), this.context.configDir);
            const raw = bytes === null ? null : readDataJson(decodeUtf8(bytes));
            if (!object(raw) || !equalSettings(raw.version, GIT_CACHE_VERSION) || raw.cwd !== resolve(cwd) ||
                branchOnly && raw.environment !== gitCacheEnvironmentKey())
                return null;
            const checked = int(raw.checked_ns, false), age = checked === null ? -1n : this.context.sample().wall_ns - checked;
            const valid = branchOnly ? validGitBranch : validGitResult;
            return age >= 0n && age <= GIT_CACHE_TTL_NS && valid(raw.value) ? raw.value : null;
        }
        catch {
            return null;
        }
    }
    prune(maxAge = GIT_CACHE_MAX_AGE_NS, maxFiles = GIT_CACHE_MAX_FILES): void {
        const now = this.context.sample().wall_ns, live: {
            path: string;
            stamp: bigint;
        }[] = [];
        let entries;
        try {
            assertGitCacheWritable(this.context);
            guardRuntimeArtifact(gitCacheRoot(this.context), this.directory(), { sharedRoot: this.context.configDir, directory: true });
            entries = this.io.entries(this.directory());
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (!entry.file || entry.link || !entry.name.endsWith('.json'))
                continue;
            try {
                const stamp = this.io.stat(entry.path, false).mtimeNs, age = now - stamp;
                if (age >= 0n && age > maxAge) {
                    guardRuntimeArtifact(gitCacheRoot(this.context), entry.path, { sharedRoot: this.context.configDir });
                    this.io.remove(entry.path);
                } else
                    live.push({ path: entry.path, stamp });
            }
            catch { /* Ignore inaccessible cache entries. */ }
        }
        if (live.length > maxFiles)
            for (const entry of live.sort((a, b) => a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : a.path < b.path ? -1 : 1).slice(0, live.length - maxFiles)) {
                try {
                    guardRuntimeArtifact(gitCacheRoot(this.context), entry.path, { sharedRoot: this.context.configDir });
                    this.io.remove(entry.path);
                }
                catch { /* Retry on later pruning. */ }
            }
    }
    /** Detached publishers share maintenance for the cache directory. */
    pruneAfterDisplay(): void {
        const marker = join(this.directory(), '.display-pruned');
        const due = () => {
            try {
                const stamp = Number(this.io.stat(marker, false).mtimeNs / 1_000_000n);
                const age = this.context.nowMs() - stamp;
                return age < 0 || age >= DISPLAY_PRUNE_INTERVAL_MS;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
                throw error;
            }
        };
        try {
            guardRuntimeArtifact(gitCacheRoot(this.context), marker, { sharedRoot: this.context.configDir });
            if (!due()) return;
            const lock = gitCacheLock(this.context, '.display-pruned.lock');
            guardRuntimeArtifact(lock.root, lock.path, { sharedRoot: this.context.configDir });
            this.io.lock(lock.path, () => {
                if (!due()) return;
                assertGitCacheWritable(this.context);
                this.prune();
                guardRuntimeArtifact(gitCacheRoot(this.context), marker, { sharedRoot: this.context.configDir });
                this.io.write(marker, Buffer.alloc(0));
            });
        } catch { /* A later publisher can retry maintenance. */ }
    }
    writeCache(session: unknown, cwd: string, value: unknown, branchOnly = false): void {
        if (!truth(session) || !(branchOnly ? validGitBranch(value) : validGitResult(value)))
            return;
        try {
            const path = this.path(session, branchOnly);
            guardRuntimeArtifact(gitCacheRoot(this.context), path, { sharedRoot: this.context.configDir });
            this.io.privateDirectory(this.directory());
            const record = { version: GIT_CACHE_VERSION, checked_ns: this.context.sample().wall_ns, cwd: resolve(cwd), value,
                ...(branchOnly ? { environment: gitCacheEnvironmentKey() } : {}) };
            const bytes = Buffer.from(pythonJson(record, { compact: true, allowNan: true }));
            if (bytes.length > CACHE.maxBytes) return;
            assertGitCacheWritable(this.context);
            this.io.write(path, bytes);
            this.prune();
        }
        catch { /* Git collection remains useful without a cache. */ }
    }
    uncached(cwd: string, branchOnly = false): Data {
        try {
            const invocation = new GitInvocation(cwd, 2000, this.run, this.monotonic);
            return branchOnly ? narrowBranch(invocation) : worktreeStatus(invocation);
        }
        catch (error) {
            return error instanceof GitPolicyError ? error.reason === 'not_repo' ? { kind: 'not_repo' } : { kind: 'error', reason: error.reason } : { kind: 'error' };
        }
    }
    status(cwd: string, session: unknown = null, branchOnly = false): Data {
        const cached = this.readCache(session, cwd, branchOnly);
        if (cached)
            return cached;
        const result = this.uncached(cwd, branchOnly);
        this.writeCache(session, cwd, result, branchOnly);
        return result;
    }
    branchDiff(cwd: string, baseRef: string | null = null, timeoutMs = 2000,
        { prune = true, worktreeHead, headChanged }: { prune?: boolean; worktreeHead?: string; headChanged?: () => void } = {}): Data {
        try { validateBaseRef(baseRef); }
        catch { return { value: null, reason: 'base_unavailable' }; }
        try {
            const invocation = new GitInvocation(cwd, timeoutMs, this.run, this.monotonic);
            const git = (...args: string[]) => invocation.command(args);
            // A successful porcelain query in this same worker has already
            // verified a worktree. Scope that cache to the exact directory
            // and check HEAD again in the batch. No prior frame authorizes it.
            let repositoryPath: Buffer;
            if (worktreeHead && OBJECT_ID.test(worktreeHead)) {
                repositoryPath = Buffer.from(resolvedPath(cwd));
            } else {
                const repository = git('rev-parse', '--show-toplevel');
                if (repository.code !== 0) return { value: null, reason: 'not_repo' };
                repositoryPath = withoutLineEnd(repository.stdout);
            }
            if (!repositoryPath.length || repositoryPath.includes(0)) return { value: null, reason: 'source_unavailable' };
            const candidates = baseRef === null ? ['origin/HEAD', 'main', 'master'] : [baseRef];
            const [head, ...bases] = commits(invocation, ['HEAD', ...candidates]);
            if (worktreeHead && head && head !== worktreeHead) {
                headChanged?.();
                return { value: null, reason: 'source_unavailable' };
            }
            const index = bases.findIndex(oid => oid !== null);
            if (!head || index < 0)
                return { value: null, reason: 'base_unavailable' };
            const base = bases[index]!, selected = candidates[index]!;
            const success = (value: Data) => ({ value, reason: null, base_ref: selected, head, base });
            if (base === head) return success({ files: 0n, added: 0n, removed: 0n });
            const identity = Buffer.from('\0' + head + '\0' + base + '\0' + gitCacheEnvironmentKey());
            const key = sha256(Buffer.concat([repositoryPath, identity]));
            const cacheRoot = gitCacheRoot(this.context);
            const target = gitCachePath(this.context, 'diff-' + key + '.json');
            try {
                const bytes = readRuntimeArtifact(cacheRoot, target, CACHE.maxBytes, (path, limit) => this.io.read(path, limit), this.context.configDir);
                const cached = bytes === null ? null : readJson(decodeJsonBytes(bytes));
                if (validDiffCounts(cached))
                    return success(cached);
            }
            catch { /* Regenerate only this immutable commit-pair cache entry. */ }
            const ancestor = git('merge-base', base, head);
            const mergeBase = withoutLineEnd(ancestor.stdout).toString('utf8');
            if (ancestor.code !== 0 || !OBJECT_ID.test(mergeBase))
                return { value: null, reason: 'merge_base_unavailable' };
            const diff = git('diff', '--no-ext-diff', '--no-textconv', '--numstat', '-z', mergeBase, head, '--');
            if (diff.code !== 0)
                return { value: null, reason: 'source_unavailable' };
            const value = numstat(diff.stdout);
            try {
                guardRuntimeArtifact(cacheRoot, target, { sharedRoot: this.context.configDir });
                const bytes = Buffer.from(pythonJson(value));
                assertGitCacheWritable(this.context);
                if (bytes.length <= CACHE.maxBytes) this.io.write(target, bytes);
                if (prune) this.prune();
            }
            catch { /* A read result does not depend on cache publication. */ }
            return success(value);
        }
        catch (error) {
            return { value: null, reason: error instanceof CommandTimeout ? 'timeout' : 'source_unavailable' };
        }
    }
}
