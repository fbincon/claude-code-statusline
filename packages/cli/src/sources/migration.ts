import { opendirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { object } from '@fbincon/statusline-core/config/validation';
import { sourceError, stamp } from '@fbincon/statusline-core/extensions/model';
import { privateDirectory, withLock } from '@fbincon/statusline-platform/files';
import { readBaseline } from '@fbincon/statusline-platform/layout';
import { layoutRecord } from '../config/layout.js';
import { safeTarget } from '../integration/paths.js';
import { readAutomaticAt } from './automatic-state.js';
import { assertSourceClaimStopped } from './job-claim.js';
import { sourceLockPath } from './locks.js';
import { observationFile } from './observations.js';
import { readSourceState, TERMINAL_JOBS_INDEX } from './storage.js';

const JOB_FILE = /^([A-Za-z0-9][A-Za-z0-9_-]{0,95})\.json$/u;
const CLAIM = /^([A-Za-z0-9][A-Za-z0-9_-]{0,95})\.json\.claim$/u;
const ATOMIC_TEMP = /^\.(.+)\.statusline-[a-f0-9-]{36}\.tmp$/u;
const MAX_JOB_ENTRIES = 8192;

/** Relative to the source store. Derived indexes and coordination files stay at the original paths. */
export function sourceMigrationDisposition(name: string): 'copy' | 'retain' | null {
    if (name === 'automatic.json' || name === 'drafts.json' || name === 'jobs' || name === 'observations') return 'copy';
    if (name === TERMINAL_JOBS_INDEX || name === 'observations.lock' || name === 'terminal-jobs.lock') return 'retain';
    const [folder, entry, leaf, extra] = name.split('/');
    if (entry && leaf === undefined) {
        if (folder === 'jobs' && JOB_FILE.test(entry)) return 'copy';
        if (folder === 'observations' && observationFile(entry)) return 'copy';
    }
    if (folder === 'jobs' && entry && CLAIM.test(entry) && !extra) return 'retain';
    const temporary = ATOMIC_TEMP.exec(name.slice(name.lastIndexOf('/') + 1));
    if (temporary && sourceMigrationDisposition(name.slice(0, name.lastIndexOf('/') + 1) + temporary[1]!) !== null)
        return 'retain';
    return null;
}

/** Verify both stores. This does not modify expired leases or start any provider. */
export function assertSourcesQuiescent(configDir: string, now = Date.now()): void {
    for (const layout of ['legacy', 'current'] as const) {
        assertLeasesQuiescent(configDir, join(configDir, roleRelative('source-state', layout)), now);
        assertJobsQuiescent(configDir, join(configDir, roleRelative('source-jobs', layout)), now);
    }
}

function assertLeasesQuiescent(configDir: string, root: string, now: number): void {
    const state = readAutomaticAt(configDir, join(root, 'automatic.json'));
    if (state.leases.some(lease => !lease.closed && lease.expires > now))
        throw new Error('A Claude session is still refreshing sources from ' + root);
}

function assertJobsQuiescent(configDir: string, jobs: string, now: number, recorded?: ReadonlyMap<string, string>): void {
    safeTarget(configDir, jobs);
    let entries: ReturnType<typeof opendirSync>;
    try { entries = opendirSync(jobs); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
    }
    try {
        for (let count = 0; ; count++) {
            const entry = entries.readSync();
            if (!entry) break;
            if (count >= MAX_JOB_ENTRIES)
                throw new Error('Too many source records to verify: ' + jobs);
            const path = join(jobs, entry.name);
            const claim = CLAIM.exec(entry.name);
            if (claim) {
                assertSourceClaimStopped(configDir, path, claim[1]!);
                continue;
            }
            const file = JOB_FILE.exec(entry.name);
            if (!file) continue;
            // The cutover already drained these IDs. A new dispatch gets a
            // new ID, and any worker that uses an old ID still needs a claim.
            if (recorded?.has(roleRelative('source-jobs', 'legacy') + '/' + entry.name)) continue;
            safeTarget(configDir, path);
            const job = readSourceState(path);
            if (!object(job) || job.id !== file[1] || ![1, 2, 3, 4].includes(job.version as number) ||
                typeof job.state !== 'string' || !['running', 'completed', 'failed', 'cancelled'].includes(job.state))
                throw new Error('Unverifiable source job: ' + path);
            if (job.state !== 'running') continue;
            const deadline = stamp(job.deadline_at);
            // Any started worker has a separate claim even after its public deadline.
            if (!deadline || now <= Date.parse(deadline) + 2000)
                throw new Error('A source job is still pending: ' + path);
        }
    } finally { entries.closeSync(); }
}

/** A restarted old backend can reserve a job in the inactive store without
 * touching the current job's ID or the saved source registry. */
export function assertNoInactiveSourceWork(configDir: string, now: number): void {
    const record = layoutRecord(configDir);
    if (!record) return;
    const inactive = record.active === 'legacy' ? 'current' : 'legacy';
    try {
        assertLeasesQuiescent(configDir, join(configDir, roleRelative('source-state', inactive)), now);
        const recorded = readBaseline(configDir, record.baseline);
        assertJobsQuiescent(configDir, join(configDir, roleRelative('source-jobs', inactive)), now, recorded);
    }
    catch { sourceError('busy'); }
}

/** The caller holds the configuration lock. The index worker takes it in the
 * reverse order, so acquisition here must fail immediately on a busy lock. */
export function withSourceMigrationLocks<T>(configDir: string, action: () => T): T {
    const paths = [true, false].flatMap(legacy =>
        (['observations', 'terminal-jobs'] as const).map(lock => sourceLockPath(configDir, lock, legacy)));
    function acquire(index: number): T {
        const path = paths[index];
        if (!path) return action();
        safeTarget(configDir, path);
        privateDirectory(dirname(path));
        safeTarget(configDir, path);
        return withLock(path, () => acquire(index + 1), true);
    }
    return acquire(0);
}
