import { isAbsolute, resolve } from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { baseRef } from '@fbincon/statusline-core/config/validation';
import { object } from '@fbincon/statusline-core/runtime/values';
import { withWorkerCommands } from '@fbincon/statusline-platform/node-worker';
import { gitHeadMarker, gitIndexMarker } from '@fbincon/statusline-platform/git-project';
import { monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { runtimeContext } from './context.js';
import { GitCollector } from './git.js';
import { refreshGit } from './git-display.js';
import { gitCacheContext, gitDisplayLocation, type GitQuery } from './git-display-snapshot.js';
import { renderRuntimeIO } from './io.js';

/** One reserved query. Never accept executable paths, Git arguments or
 * arbitrary output paths from disk. GitCollector enforces the normal policy. */
export function collectGitDisplay([configDir, raw, id, ...extra]: string[]): void {
    if (!configDir || !isAbsolute(configDir) || !raw || !id || extra.length || !/^[a-f0-9-]{36}$/u.test(id)) return;
    const input: unknown = JSON.parse(raw);
    if (!object(input) || typeof input.cwd !== 'string' || !isAbsolute(input.cwd) || input.cwd.includes('\0') ||
        typeof input.status !== 'boolean' || typeof input.diff !== 'boolean' || !(input.status || input.diff)) return;
    if (input.branchOnly !== undefined && (input.branchOnly !== true || !input.status || input.diff)) return;
    const query: GitQuery = { cwd: resolve(input.cwd), status: input.status, diff: input.diff, base: baseRef(input.base),
        branchOnly: input.branchOnly };
    const context = runtimeContext(configDir);
    withWorkerCommands(runCommand => {
        const collector = new GitCollector(gitCacheContext(context, gitDisplayLocation(context, query).root), renderRuntimeIO(), runCommand);
        const published = refreshGit(context, query, id, () => {
            // A checkout can change both the index and the branch during
            // status. Retry a short overlap once inside the same reservation.
            const retryUntil = monotonicMilliseconds() + 1000;
            for (let attempt = 0; attempt < 2; attempt++) {
                const headMarker = gitHeadMarker(query.cwd);
                const indexMarker = headMarker && query.status && !query.branchOnly ? gitIndexMarker(query.cwd) : undefined;
                const status = query.status ? collector.uncached(query.cwd, query.branchOnly) : null;
                const worktreeHead = status?.kind === 'ok' && typeof status.oid === 'string' ? status.oid : undefined;
                let changed = false;
                const diff = query.diff ? collector.branchDiff(query.cwd, query.base, undefined,
                    { prune: false, worktreeHead, headChanged: () => { changed = true; } }) : null;
                if (!changed && (!headMarker || headMarker === gitHeadMarker(query.cwd)) &&
                    (!indexMarker || indexMarker === gitIndexMarker(query.cwd)))
                    return { status, diff, checked: context.nowMs(), ...(headMarker ? { headMarker } : {}) };
                if (monotonicMilliseconds() >= retryUntil) break;
            }
            return null;
        });
        if (published) collector.pruneAfterDisplay();
    });
}

if (isMainThread) {
    try { collectGitDisplay(process.argv.slice(2)); }
    catch { /* A failed launch or write leaves a bounded reservation for the next frame. */ }
}
