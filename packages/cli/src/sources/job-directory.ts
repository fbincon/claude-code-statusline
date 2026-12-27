import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SourceJob } from '@fbincon/statusline-core/contracts/ui';
import { stamp } from '@fbincon/statusline-core/extensions/model';
import { atomicWrite, FileChangedError } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { sourceFileStamp } from '@fbincon/statusline-platform/source-files';
import { safeTarget } from '../integration/paths.js';
import { sourceRoot } from './storage.js';

const INDEX_LIMIT = 384 * 1024;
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

/** A single configuration-lock transaction. Enumerate actual names each time
 * so that older writers, new jobs and removals need no index protocol. Only
 * validated durable terminal files can contribute ordering hints. Consumers,
 * cancellations, retry feedback and authorization use actual job records. */
export class SourceJobDirectory {
    readonly running: SourceJob[] = [];
    readonly active: SourceJob[] = [];
    private readonly headers = new Map<string, Header>();
    private readonly records = new Map<string, SourceJob>();

    constructor(directory: string, private readonly read: (id: string) => SourceJob, private readonly now: () => number) {
        const root = sourceRoot(directory), jobs = join(root, 'jobs'), path = join(root, 'terminal-jobs.json');
        let names: string[];
        try { names = readdirSync(jobs).filter(name => /^[A-Za-z0-9_-]+\.json$/u.test(name)); }
        catch { return; }
        const indexed = names.length >= MIN_HISTORY && names.length <= INDEX_ROWS;
        const prior = indexed ? previous(directory, path) : new Map<string, Terminal>();
        const rows: Terminal[] = [];
        let changed = false;
        for (const name of names) {
            const id = name.slice(0, -5), file = join(jobs, name);
            const saved = prior.get(id), before = indexed ? sourceFileStamp(file) : null;
            if (saved && saved.stamp === before) {
                rows.push(saved);
                this.headers.set(id, saved);
                continue;
            }
            let job: SourceJob;
            try { job = read(id); } catch { continue; }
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
                const bytes = Buffer.from(JSON.stringify({ version: 1, rows, digest: checksum(path, rows) }) + '\n');
                safeTarget(directory, path);
                if (bytes.length <= INDEX_LIMIT) atomicWrite(path, bytes, undefined, false);
            } catch { /* The next sweep can try again. */ }
        }
    }

    private verified(header: Header): SourceJob {
        const loaded = this.records.get(header.id);
        if (loaded) return loaded;
        const job = this.read(header.id);
        if (job.id !== header.id || job.identity !== header.identity || job.started_at !== header.started_at || job.state === 'running')
            throw new FileChangedError();
        this.records.set(header.id, job);
        return job;
    }

    latest(identity: string, processedId: string | null): SourceJob | undefined {
        const prior = processedId === null ? undefined : this.headers.get(processedId);
        let latest: Header | undefined;
        for (const row of this.headers.values()) {
            if (row.identity !== identity || prior && row.id !== prior.id && Date.parse(row.started_at) <= Date.parse(prior.started_at)) continue;
            const delta = latest ? Date.parse(row.started_at) - Date.parse(latest.started_at) : 1;
            if (delta > 0 || delta === 0 && latest && row.id.localeCompare(latest.id) > 0) latest = row;
        }
        return latest && jobView(this.verified(latest), this.now());
    }

    superseded(job: SourceJob): boolean {
        for (const row of this.headers.values()) {
            if (row.id !== job.id && row.identity === job.identity && Date.parse(row.started_at) > Date.parse(job.started_at)) {
                this.verified(row);
                return true;
            }
        }
        return false;
    }
}
