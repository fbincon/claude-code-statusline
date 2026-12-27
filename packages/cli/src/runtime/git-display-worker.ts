import { isAbsolute, resolve } from 'node:path';
import { baseRef } from '@fbincon/statusline-core/config/validation';
import { object } from '@fbincon/statusline-core/runtime/values';
import { withWorkerCommands } from '@fbincon/statusline-platform/node-worker';
import { runtimeContext } from './context.js';
import { GitCollector } from './git.js';
import { refreshGit } from './git-display.js';
import { gitDisplayLocation, type GitQuery } from './git-display-snapshot.js';
import { renderRuntimeIO } from './io.js';

/** Fixed single-shot child. Never accept executable paths, Git arguments or
 * arbitrary output paths from disk. GitCollector enforces the normal policy. */
function run([configDir, raw, id, ...extra]: string[]): void {
    if (!configDir || !isAbsolute(configDir) || !raw || !id || extra.length || !/^[a-f0-9-]{36}$/u.test(id)) return;
    const input: unknown = JSON.parse(raw);
    if (!object(input) || typeof input.cwd !== 'string' || !isAbsolute(input.cwd) || input.cwd.includes('\0') ||
        typeof input.status !== 'boolean' || typeof input.diff !== 'boolean' || !(input.status || input.diff)) return;
    if (input.branchOnly !== undefined && (input.branchOnly !== true || !input.status || input.diff)) return;
    const query: GitQuery = { cwd: resolve(input.cwd), status: input.status, diff: input.diff, base: baseRef(input.base),
        branchOnly: input.branchOnly };
    const context = runtimeContext(configDir);
    withWorkerCommands(runCommand => {
        const collector = new GitCollector({ ...context, cacheRoot: gitDisplayLocation(context, query).root }, renderRuntimeIO(), runCommand);
        const published = refreshGit(context, query, id, () => {
            const status = query.status ? collector.uncached(query.cwd, query.branchOnly) : null;
            let diff = query.diff ? collector.branchDiff(query.cwd, query.base, undefined, { prune: false }) : null;
            // HEAD can change between porcelain and the commit-pair lookup.
            if (diff?.head && status?.kind === 'ok' && status.oid !== diff.head)
                diff = { value: null, reason: 'source_unavailable' };
            return { status, diff, checked: context.nowMs() };
        });
        if (published) collector.pruneAfterDisplay();
    });
}

try { run(process.argv.slice(2)); }
catch { /* A failed launch or write leaves a bounded reservation for the next frame. */ }
