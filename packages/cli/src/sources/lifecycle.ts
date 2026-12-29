/** Loaded only for the runtime v3 lifecycle operation, never ordinary observations. */
import { fileURLToPath } from 'node:url';
import { monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { withLock } from '@fbincon/statusline-platform/files';
import { startNodeWorker } from '@fbincon/statusline-platform/node-worker';
import type { RuntimeContext } from '../runtime/context.js';
import { ConfigurationService } from '../config/service.js';
import { configurationLockPath, createStorage } from '../config/storage.js';
import { runtimeCallbacksBlocked } from '../config/plugin-callbacks.js';
import { safeTarget } from '../integration/paths.js';
import { SourceService } from './service.js';
import { AutomaticRefresh } from './automatic.js';
import { automaticRequested, readAutomatic } from './automatic-state.js';
import { sourceLockPath } from './locks.js';

function service(configDir: string, now: () => number): SourceService {
    const configuration = new ConfigurationService({ configDir, hostVersion: () => null,
        launch: { executable: process.execPath, args: [fileURLToPath(new URL('../entry.js', import.meta.url))] } }, createStorage(() => new Date(now())));
    return new SourceService(configuration, now);
}

export function sourceLifecycle(context: RuntimeContext, payload: unknown) {
    return new AutomaticRefresh(service(context.configDir, context.nowMs), () => {
        const worker = fileURLToPath(new URL('job-index-worker.js', import.meta.url));
        startNodeWorker(worker, [context.configDir], process.cwd());
    }).lifecycle(payload);
}

/** Continue a cold scan off the two-second host path. There is no listener,
 * source execution, lease extension or job mutation in this worker. Readers
 * still check the actual names and fingerprints before using any hint. */
export function prepareSourceHistory(directory: string): void {
    const active = () => !runtimeCallbacksBlocked(directory) && automaticRequested(directory) && readAutomatic(directory).leases
        .some(lease => !lease.closed && lease.expires > Date.now() && lease.keys.length > 0);
    const sources = service(directory, Date.now);
    const lock = sourceLockPath(directory, 'terminal-jobs'), install = configurationLockPath(directory);
    safeTarget(directory, lock);
    safeTarget(directory, install);
    if (!active()) return;
    withLock(lock, () => {
        sources.prepareJobIndex(monotonicMilliseconds() + 7000, write => {
            safeTarget(directory, install);
            withLock(install, () => { if (active()) write(); }, true);
        });
    }, true);
}
