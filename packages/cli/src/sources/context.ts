import { GitInvocation } from '@fbincon/statusline-platform/git';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { SourceContext } from '@fbincon/statusline-core/contracts/ui';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
type Checkout = Pick<SourceContext, 'project' | 'head'> & { invocation?: GitInvocation };

function revParse(invocation: GitInvocation, ...args: string[]): string {
    const result = invocation.command(['rev-parse', ...args]);
    if (result.code !== 0) throw new Error('Git identity unavailable');
    return result.stdout.toString('utf8').replace(/\r?\n$/u, '');
}

/** A project-scoped local source still matches its working directory outside a usable checkout. */
export function sourceCheckout(project: string | null): Checkout {
    if (!project) return { project, head: null };
    try {
        const invocation = new GitInvocation(project, 1000);
        const lines = revParse(invocation, '--show-toplevel', '--verify', 'HEAD^{commit}').split(/\r?\n/u);
        if (lines.length === 2 && /^[a-f0-9]{40,64}$/u.test(lines[1]!))
            return { project: projectPaths.canonical(lines[0]!) ?? project, head: lines[1]!, invocation };
    } catch { /* A local source does not require a Git repository. */ }
    return { project, head: null };
}

export function checkoutBranch(checkout: Checkout): string | null {
    if (!checkout.invocation) return null;
    try {
        const ref = revParse(checkout.invocation, '--symbolic-full-name', 'HEAD'), prefix = 'refs/heads/';
        return ref.startsWith(prefix) ? ref.slice(prefix.length) : null;
    } catch { return null; }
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
