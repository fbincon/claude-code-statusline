import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { GIT_DISPLAY_MAX_AGE_MS, gitRefreshDelay, WORKER_START_MS, recent } from '@fbincon/statusline-core/runtime/render-refresh';
import { atomicWrite, withLock } from '@fbincon/statusline-platform/files';
import { gitHeadMarker } from '@fbincon/statusline-platform/git-project';
import { GIT_CACHE_TTL_NS } from '@fbincon/statusline-core/runtime/git';
import { startNodeWorker } from '@fbincon/statusline-platform/node-worker';
import { guardRuntimeArtifact } from './artifact.js';
import type { RuntimeContext } from './context.js';
import { assertGitCacheWritable, GIT_DISPLAY_BYTES, gitDisplayLocation, readGitDisplay, validSample,
    type GitQuery, type GitSample, type Location, type Snapshot } from './git-display-snapshot.js';

function write(location: Location, snapshot: Snapshot): void {
    guardRuntimeArtifact(location.root, location.path, { sharedRoot: location.sharedRoot });
    const bytes = Buffer.from(pythonJson({ version: 1, key: location.key, ...snapshot }, { compact: true }));
    if (bytes.length > GIT_DISPLAY_BYTES) throw new Error('Oversized Git display snapshot');
    atomicWrite(location.path, bytes, undefined, false);
}

function due(snapshot: Snapshot | null, now: number, cwd: string, interval?: number): boolean {
    if (recent(snapshot?.pending?.at, now, WORKER_START_MS)) return false;
    const sample = snapshot?.sample;
    if (!sample || !recent(sample.checked, now, gitRefreshDelay(interval))) return true;
    // Bound bursts with the same minimum lifetime as synchronous status.
    if (!sample.headMarker || recent(sample.checked, now, Number(GIT_CACHE_TTL_NS / 1_000_000n))) return false;
    const current = gitHeadMarker(cwd);
    return current !== undefined && current !== sample.headMarker;
}

function launch(configDir: string, query: GitQuery, id: string) {
    const entry = fileURLToPath(new URL('../runtime/git-display-worker.js', import.meta.url));
    startNodeWorker(entry, [configDir, JSON.stringify(query), id], process.cwd());
}

/** The renderer never waits for an outstanding Git process. Recheck under
 * the admission lock, reserve one launch, release, then start the worker. */
export function displayGit(context: RuntimeContext, query: GitQuery, defer?: (action: () => void) => void, start = launch,
    interval?: number): GitSample | null {
    try {
        const location = gitDisplayLocation(context, query);
        const snapshot = readGitDisplay(location, query), now = context.nowMs();
        // A busy listener may itself be waiting on a slow worktree. The
        // snapshot fallback must not repeat the HEAD probe or start work.
        if (defer && due(snapshot, now, query.cwd, interval)) defer(() => {
            try {
                guardRuntimeArtifact(location.lockRoot, location.lock, { sharedRoot: location.sharedRoot });
                const reserved = withLock(location.lock, () => {
                    assertGitCacheWritable(context);
                    const current = readGitDisplay(location, query), at = context.nowMs();
                    if (!due(current, at, query.cwd, interval)) return null;
                    const pending = { id: randomUUID(), at };
                    write(location, { sample: current?.sample ?? null, pending });
                    return pending;
                }, true);
                if (reserved) start(context.configDir, query, reserved.id);
            } catch { /* Another renderer owns this refresh, or the next frame can retry. */ }
        });
        return snapshot?.sample && recent(snapshot.sample.checked, now, GIT_DISPLAY_MAX_AGE_MS) ? snapshot.sample : null;
    } catch { return null; }
}

/** Only a worker that still owns its reservation can collect and publish.
 * The OS releases the lock on termination, even after a host cancellation. */
export function refreshGit(context: RuntimeContext, query: GitQuery, id: string, collect: () => GitSample | null): boolean {
    const location = gitDisplayLocation(context, query);
    guardRuntimeArtifact(location.lockRoot, location.lock, { sharedRoot: location.sharedRoot });
    return withLock(location.lock, () => {
        assertGitCacheWritable(context);
        const current = readGitDisplay(location, query), pending = current?.pending;
        if (pending?.id !== id || !recent(pending.at, context.nowMs(), WORKER_START_MS)) return false;
        const sample = collect();
        if (sample === null) {
            // A moving checkout did not yield one coherent result. Give up
            // this ticket without advancing the previous sample's expiry.
            write(location, { sample: current?.sample ?? null, pending: null });
            return false;
        }
        if (!validSample(sample, query) || sample.checked < pending.at) return false;
        write(location, { sample, pending: null });
        return true;
    }, true);
}
