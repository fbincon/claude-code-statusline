import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { GIT_DISPLAY_MAX_AGE_MS, gitRefreshDelay, WORKER_START_MS, recent } from '@fbincon/statusline-core/runtime/render-refresh';
import { atomicWrite, withLock } from '@fbincon/statusline-platform/files';
import { startNodeWorker } from '@fbincon/statusline-platform/node-worker';
import { safeTarget } from '../integration/paths.js';
import type { RuntimeContext } from './context.js';
import { GIT_DISPLAY_BYTES, gitDisplayLocation, readGitDisplay, validSample,
    type GitQuery, type GitSample, type Location, type Snapshot } from './git-display-snapshot.js';

function write(location: Location, snapshot: Snapshot): void {
    safeTarget(location.root, location.path);
    const bytes = Buffer.from(pythonJson({ version: 1, key: location.key, ...snapshot }, { compact: true }));
    if (bytes.length > GIT_DISPLAY_BYTES) throw new Error('Oversized Git display snapshot');
    atomicWrite(location.path, bytes, undefined, false);
}

function due(snapshot: Snapshot | null, now: number, interval?: number): boolean {
    return !recent(snapshot?.sample?.checked, now, gitRefreshDelay(interval)) && !recent(snapshot?.pending?.at, now, WORKER_START_MS);
}

function launch(configDir: string, query: GitQuery, id: string) {
    const entry = fileURLToPath(new URL('../runtime/git-display-worker.js', import.meta.url));
    startNodeWorker(entry, [configDir, JSON.stringify(query), id], process.cwd());
}

/** The renderer never waits for an outstanding Git process. Recheck under
 * the admission lock, reserve one launch, release, then start the worker. */
export function displayGit(context: RuntimeContext, query: GitQuery, defer: (action: () => void) => void, start = launch,
    interval?: number): GitSample | null {
    const location = gitDisplayLocation(context, query);
    try {
        const snapshot = readGitDisplay(location, query), now = context.nowMs();
        if (due(snapshot, now, interval)) defer(() => {
            try {
                safeTarget(location.root, location.lock);
                const reserved = withLock(location.lock, () => {
                    const current = readGitDisplay(location, query), at = context.nowMs();
                    if (!due(current, at, interval)) return null;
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
export function refreshGit(context: RuntimeContext, query: GitQuery, id: string, collect: () => GitSample): boolean {
    const location = gitDisplayLocation(context, query);
    safeTarget(location.root, location.lock);
    return withLock(location.lock, () => {
        const pending = readGitDisplay(location, query)?.pending;
        if (pending?.id !== id || !recent(pending.at, context.nowMs(), WORKER_START_MS)) return false;
        const sample = collect();
        if (!validSample(sample, query) || sample.checked < pending.at) return false;
        write(location, { sample, pending: null });
        return true;
    }, true);
}
