import { GitInvocation } from '@fbincon/statusline-platform/git';
import { outsideGitWorktree } from '@fbincon/statusline-platform/git-project';
import { CommandTimeout, monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { SourceContext } from '@fbincon/statusline-core/contracts/ui';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
export type Checkout = Pick<SourceContext, 'project' | 'head'> & { invocation?: GitInvocation };
const BRANCH_PREFIX = 'refs/heads/';
export type CheckoutError = 'timeout' | 'read_error';
export type CheckoutProbe = { value: Checkout } | { reason: CheckoutError };
type Probe<T> = { value: T } | { reason: CheckoutError };

function probe<T>(read: () => T): Probe<T> {
    try { return { value: read() }; }
    catch (error) { return { reason: error instanceof CommandTimeout ? 'timeout' : 'read_error' }; }
}

function outputText(bytes: Buffer): string {
    return bytes.toString('utf8').replace(/\r?\n$/u, '');
}

function revParse(invocation: GitInvocation, ...args: string[]): string {
    const result = invocation.command(['rev-parse', ...args]);
    if (result.code !== 0) throw new Error('Git identity unavailable');
    return outputText(result.stdout);
}

function unbornHead(invocation: GitInvocation): boolean {
    const symbolic = invocation.command(['symbolic-ref', '-q', 'HEAD']);
    const ref = outputText(symbolic.stdout);
    if (symbolic.code !== 0 || symbolic.stderr.length || !ref.startsWith(BRANCH_PREFIX) ||
        ref.length <= BRANCH_PREFIX.length || /[\p{Cc}\p{Cs}]/u.test(ref))
        return false;
    const refs = invocation.command(['for-each-ref', '--count=1', '--format=%(refname)', '--', ref]);
    return refs.code === 0 && !refs.stdout.length && !refs.stderr.length;
}

/** A bounded probe can use an ordinary non-repository directory or a
 * worktree whose symbolic HEAD has no branch ref yet. */
export function sourceCheckout(project: string | null, timeoutMs?: number): Checkout {
    if (!project) return { project, head: null };
    try {
        if (timeoutMs !== undefined && timeoutMs <= 0)
            throw new CommandTimeout('Source checkout deadline expired');
        const invocation = new GitInvocation(project, timeoutMs ?? 1000);
        const result = invocation.command(['rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}']);
        const stdout = outputText(result.stdout);
        if (result.code === 0) {
            const lines = stdout.split(/\r?\n/u);
            if (lines.length === 2 && /^[a-f0-9]{40,64}$/u.test(lines[1]!)) {
                const root = projectPaths.canonical(lines[0]!);
                if (root || timeoutMs === undefined)
                    return { project: root ?? project, head: lines[1]!, invocation };
            }
        }
        else if (result.code === 128) {
            const stderr = outputText(result.stderr);
            if (/^fatal: not a git repository\b/mu.test(stderr))
                return { project, head: null };
            // Missing and broken HEAD both fail --verify. Confirm the
            // worktree and the absent branch ref within the same deadline.
            if (timeoutMs !== undefined && stderr === 'fatal: Needed a single revision' &&
                projectPaths.canonical(stdout) && unbornHead(invocation))
                return { project, head: null };
        }
        if (timeoutMs !== undefined)
            throw new Error('Git checkout could not be verified');
    } catch (error) {
        const failure = error as NodeJS.ErrnoException;
        if (failure.code === 'ENOENT' && failure.path === 'git' && outsideGitWorktree(project))
            return { project, head: null };
        if (timeoutMs !== undefined) throw error;
    }
    return { project, head: null };
}

export function checkoutBranch(checkout: Checkout, strict = false): string | null {
    if (!checkout.invocation) return null;
    try {
        const ref = revParse(checkout.invocation, '--symbolic-full-name', 'HEAD');
        if (ref.startsWith(BRANCH_PREFIX)) {
            const branch = ref.slice(BRANCH_PREFIX.length);
            if (!strict || branch && !/[\p{Cc}\p{Cs}]/u.test(branch))
                return branch;
        }
        if (strict && ref !== 'HEAD')
            throw new Error('Git branch could not be verified');
        return null;
    } catch (error) {
        if (strict) throw error;
        return null;
    }
}

/** Share live checkout probes for one frame or heartbeat. Failed lookups
 * stay local to this batch. A failed branch query preserves project evidence. */
export class SourceCheckouts {
    private readonly directories = new Map<string, string | null>();
    private readonly checkouts = new Map<string, Probe<Checkout>>();
    private readonly branches = new WeakMap<Checkout, Probe<string | null>>();
    private deadline?: number;

    constructor(private readonly budgetMs?: number, private readonly checkoutMs = budgetMs) {}

    private get strict(): boolean { return this.budgetMs !== undefined || this.checkoutMs !== undefined; }

    private remaining(): number | undefined {
        if (this.budgetMs === undefined) return this.checkoutMs;
        const now = monotonicMilliseconds();
        this.deadline ??= now + this.budgetMs;
        return Math.min(this.checkoutMs ?? this.budgetMs, this.deadline - now);
    }

    directory(cwd: string | null): string | null {
        let path = cwd ? this.directories.get(cwd) : null;
        if (cwd && path === undefined) {
            path = projectPaths.canonical(resolve(cwd));
            this.directories.set(cwd, path);
        }
        return path ?? null;
    }

    checkout(cwd: string | null): CheckoutProbe {
        const path = this.directory(cwd);
        if (!path) return this.strict ? { reason: 'read_error' } : { value: { project: null, head: null } };
        let found = this.checkouts.get(path);
        if (!found) {
            found = probe(() => sourceCheckout(path, this.remaining()));
            this.checkouts.set(path, found);
        }
        return found;
    }

    branch(checkout: Checkout): Probe<string | null> {
        let found = this.branches.get(checkout);
        if (!found) {
            found = probe(() => checkoutBranch(checkout, this.strict));
            this.branches.set(checkout, found);
        }
        return found;
    }
}

export function contextFor(project: string | null, session: string | null = null, agent: string | null = null): SourceContext {
    const checkout = sourceCheckout(project ? projectPaths.canonical(resolve(project)) : null);
    return { project: checkout.project, head: checkout.head, session, agent, branch: checkoutBranch(checkout) };
}
/** Local change detector only: no gh call or credential-store access on render. */
export function authRevision(env: NodeJS.ProcessEnv = process.env): string {
    const root = env.GH_CONFIG_DIR ?? (process.platform === 'win32' ? join(env.APPDATA ?? homedir(), 'GitHub CLI') : join(env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'gh'));
    let metadata = '';
    try {
        const s = statSync(join(root, 'hosts.yml'), { bigint: true });
        metadata = [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
    }
    catch { /* gh can use environment authentication. */ }
    // Only the aggregate digest is retained. No token or individual token digest is returned.
    return createHash('sha256').update(JSON.stringify([root, metadata, env.GH_HOST ?? '', ...['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'].map(key => env[key] ?? '')])).digest('hex');
}
