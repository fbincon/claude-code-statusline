import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SourceJob } from '@fbincon/statusline-core/contracts/ui';
import { stamp } from '@fbincon/statusline-core/extensions/model';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { atomicWrite, FileChangedError } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { sourceFileStamp } from '@fbincon/statusline-platform/source-files';
import { InvalidUtf8Error } from '@fbincon/statusline-platform/utf8';
import { monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { rolePath } from '../config/layout.js';
import { safeTarget } from '../integration/paths.js';
import { assertSourceStateWritable, sourceRoot, TERMINAL_JOBS_INDEX } from './storage.js';

const INDEX_LIMIT = 512 * 1024;
const INDEX_ROWS = 1024;
const MIN_HISTORY = 32;
type Header = Pick<SourceJob, 'id' | 'identity' | 'started_at'>;
type Terminal = Header & { stamp: string };

export function jobView(job: SourceJob, now: number): SourceJob {
    return job.state === 'running' && Date.parse(job.deadline_at) + 2000 < now
        ? { ...job, state: 'failed', reason: 'timeout' } : job;
}

function checksum(path: string, rows: Terminal[]): string {
    return sha256(JSON.stringify([path, rows]));
}

function previous(directory: string, path: string): Map<string, Terminal> {
    try {
        safeTarget(directory, path);
        const value = JSON.parse(readPrivateState(path, INDEX_LIMIT).toString('utf8'));
        if (value?.version === 1 && Array.isArray(value.rows) && value.rows.length <= INDEX_ROWS &&
            value.rows.every((row: Terminal) => row && typeof row.id === 'string' && typeof row.stamp === 'string' &&
                typeof row.identity === 'string' && /^[a-f0-9]{64}$/u.test(row.identity) && stamp(row.started_at)) &&
            value.digest === checksum(path, value.rows))
            return new Map(value.rows.map((row: Terminal) => [row.id, row]));
    } catch { /* Rebuild missing, changed or unreadable hints from the jobs. */ }
    return new Map();
}

/** A single transaction. Enumerate actual names each time
 * so that older writers, new jobs and removals need no index protocol. Only
 * validated durable terminal files can contribute ordering hints. Consumers,
 * cancellations, retry feedback and authorization use actual job records. */
export class SourceJobDirectory {
    readonly complete: boolean;
    readonly sliced: boolean;
    readonly running: SourceJob[] = [];
    readonly active: SourceJob[] = [];
    private readonly headers = new Map<string, Header>();
    private readonly records = new Map<string, SourceJob>();
    private readonly jobs: string;

    constructor(directory: string, private readonly read: (id: string) => SourceJob, private readonly now: () => number,
        deadline?: number, publish?: (write: () => void) => void) {
        this.complete = true;
        this.sliced = false;
        const jobs = rolePath(directory, 'source-jobs'), path = join(sourceRoot(directory), TERMINAL_JOBS_INDEX);
        this.jobs = jobs;
        let names: string[];
        try {
            safeTarget(directory, jobs);
            names = readdirSync(jobs).filter(name => /^[A-Za-z0-9_-]+\.json$/u.test(name));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.complete = false;
            return;
        }
        // A short history normally needs no index. If it exceeded a heartbeat,
        // allow the continuation to publish progress and later scans to use it.
        const indexed = names.length >= MIN_HISTORY ||
            (names.length > 0 && (publish !== undefined || sourceFileStamp(path) !== null));
        const prior = indexed ? previous(directory, path) : new Map<string, Terminal>();
        const rows: Terminal[] = [];
        let changed = false;
        // A slow, uncacheable prefix must not starve every later name.
        // Ordering is by job timestamp and ID, independently of scan order.
        const offset = indexed && deadline !== undefined ? Math.floor(now() / 1000) % names.length : 0;
        for (let i = 0; i < names.length; i++) {
            const name = names[(i + offset) % names.length]!;
            const id = name.slice(0, -5), file = join(jobs, name);
            const saved = prior.get(id);
            if (!saved && deadline !== undefined && monotonicMilliseconds() >= deadline) {
                this.complete = false;
                this.sliced = true;
                continue;
            }
            const before = indexed ? sourceFileStamp(file) : null;
            if (saved && saved.stamp === before) {
                rows.push(saved);
                this.headers.set(id, saved);
                continue;
            }
            // Newly opened files can be much slower than subsequent reads.
            // Save the verified portion for later heartbeats. Keep checking
            // already-indexed names even after this tick runs out of time.
            if (saved && deadline !== undefined && monotonicMilliseconds() >= deadline) {
                this.complete = false;
                this.sliced = true;
                continue;
            }
            let job: SourceJob;
            try { job = read(id); }
            catch (error) {
                // Keep the historical handling of invalid records. An I/O
                // refusal, however, cannot prove that a job is inactive.
                if (!(error instanceof ConfigError || error instanceof SyntaxError || error instanceof InvalidUtf8Error) &&
                    (error as NodeJS.ErrnoException).code !== 'ENOENT')
                    this.complete = false;
                continue;
            }
            this.headers.set(id, job);
            this.records.set(id, job);
            if (job.state === 'running') {
                // The public timeout projection can still settle successfully.
                this.running.push(job);
                if (jobView(job, now()).state === 'running') this.active.push(job);
            } else if (before && job.id === id && before === sourceFileStamp(file)) {
                rows.push({ id, identity: job.identity, started_at: job.started_at, stamp: before });
                changed = true;
            }
        }
        if (indexed && (changed || rows.length !== prior.size)) {
            try {
                // Cap only the reusable hints. Never truncate the job census.
                const saved = rows.slice(0, INDEX_ROWS);
                const bytes = Buffer.from(JSON.stringify({ version: 1, rows: saved, digest: checksum(path, saved) }) + '\n');
                const write = () => {
                    assertSourceStateWritable(directory, path);
                    safeTarget(directory, path);
                    if (publish && previous(directory, path).size > saved.length) return;
                    if (bytes.length <= INDEX_LIMIT) atomicWrite(path, bytes, undefined, false);
                };
                if (publish) publish(write);
                else write();
            } catch { /* The next sweep can try again. */ }
        }
    }

    private verified(header: Header): SourceJob | null {
        const loaded = this.records.get(header.id);
        if (loaded) return loaded;
        let job: SourceJob;
        try { job = this.read(header.id); }
        catch (error) {
            // A previous version can prune old terminal files outside the
            // configuration lock. Only confirmed disappearance is harmless.
            if (lstatSync(join(this.jobs, header.id + '.json'), { throwIfNoEntry: false })) throw error;
            this.headers.delete(header.id);
            return null;
        }
        if (job.id !== header.id || job.identity !== header.identity || job.started_at !== header.started_at || job.state === 'running')
            throw new FileChangedError();
        this.records.set(header.id, job);
        return job;
    }

    latest(identity: string, processedId: string | null): SourceJob | undefined {
        if (!this.complete) throw new Error('Incomplete job history');
        const prior = processedId === null ? undefined : this.headers.get(processedId);
        let latest: Header | undefined;
        for (const row of this.headers.values()) {
            if (row.identity !== identity || prior && row.id !== prior.id && Date.parse(row.started_at) <= Date.parse(prior.started_at)) continue;
            const delta = latest ? Date.parse(row.started_at) - Date.parse(latest.started_at) : 1;
            if (delta > 0 || delta === 0 && latest && row.id.localeCompare(latest.id) > 0) latest = row;
        }
        if (!latest) return;
        const job = this.verified(latest);
        return job ? jobView(job, this.now()) : this.latest(identity, processedId);
    }

    superseded(job: SourceJob): boolean {
        if (!this.complete) throw new Error('Incomplete job history');
        for (const row of this.headers.values()) {
            if (row.id !== job.id && row.identity === job.identity && Date.parse(row.started_at) > Date.parse(job.started_at)) {
                if (this.verified(row)) return true;
            }
        }
        return false;
    }
}
