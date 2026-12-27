import { int, object, string, truth, type Data } from '@fbincon/statusline-core/runtime/values';
import type { RuntimeContext } from './context.js';
import { readStored, runtimeIO, type Entry, type FileInfo, type RuntimeIO } from './io.js';

const isEntry = (entry: Entry): boolean => entry.file && !entry.link && /^\d+\.json$/u.test(entry.name);

function parseStatus(io: Pick<RuntimeIO, 'read'>, entry: Entry) {
    const data = readStored(io, entry.path);
    if (!object(data)) return null;
    const pid = int(data.pid), updated = int(data.statusUpdatedAt);
    return pid === null || pid !== BigInt(entry.name.slice(0, -5)) || updated === null ? null : {
        session: data.sessionId, pid, stamp: updated * 1000000n,
        token: truth(data.procStart) ? string(data.procStart) : '', status: data.status ?? null,
    };
}

function bestStatus(context: RuntimeContext, session: string, entries: readonly Entry[],
    read: (entry: Entry) => ReturnType<typeof parseStatus>): Data | null {
    let best: Data | null = null, bestStamp: bigint | null = null;
    for (const entry of entries) {
        let row: ReturnType<typeof parseStatus>;
        try { row = read(entry); } catch { continue; }
        if (!row || row.session !== session || bestStamp !== null && row.stamp <= bestStamp)
            continue;
        const token = context.processToken(Number(row.pid));
        if (token === null || row.token !== token)
            continue;
        bestStamp = row.stamp;
        best = { status: row.status, status_updated_wall_ns: row.stamp, pid: row.pid };
    }
    return best;
}

export function registryStatus(context: RuntimeContext, sessionId: unknown, io: RuntimeIO = runtimeIO()): Data | null {
    if (!truth(sessionId))
        return null;
    let entries;
    try {
        entries = io.entries(context.sessionsDir).filter(isEntry);
    }
    catch {
        return null;
    }
    return bestStatus(context, string(sessionId), entries, entry => parseStatus({ read: io.readRegistry ?? io.read }, entry));
}

function same(before: FileInfo, after: FileInfo): boolean {
    return before.ino !== 0n && before.dev === after.dev && before.ino === after.ino && before.size === after.size &&
        before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs && before.regular === after.regular;
}

/** Retain only a small index of unrelated sessions. A host can rewrite a
 * status in place within one filesystem tick (e.g. busy -> idle). Always
 * read the requested session and verify its process before using it. */
export class RegistryReadCache {
    private directory: { path: string; identity: FileInfo; entries: Entry[] } | null = null;
    private readonly rows = new Map<string, { identity: FileInfo; row: ReturnType<typeof parseStatus> }>();
    read(context: RuntimeContext, session: string, io: RuntimeIO): Data | null {
        const path = context.sessionsDir;
        let metadata: FileInfo;
        try { metadata = io.stat(path); }
        catch (error) {
            this.directory = null;
            this.rows.clear();
            return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : registryStatus(context, session, io);
        }
        let directory = this.directory;
        const reuse = directory && directory.path === path && same(directory.identity, metadata);
        if (!directory || !reuse) {
            this.directory = null;
            this.rows.clear();
            try {
                const entries = io.entries(path).filter(isEntry);
                if (entries.length > 128)
                    return bestStatus(context, session, entries, entry => parseStatus({ read: io.readRegistry ?? io.read }, entry));
                this.directory = directory = { path, identity: metadata, entries };
            } catch { return null; }
        }
        const status = bestStatus(context, session, directory.entries, entry => {
            const identity = io.stat(entry.path, false), saved = this.rows.get(entry.path);
            if (identity.regular === false) return null;
            if (saved?.row && saved.row.session !== session && same(saved.identity, identity)) return saved.row;
            this.rows.delete(entry.path);
            if (io.isLink(entry.path)) return null;
            const row = parseStatus({ read: io.readRegistry ?? io.read }, entry);
            if (!same(identity, io.stat(entry.path, false))) return null;
            if (identity.size <= 64n * 1024n) this.rows.set(entry.path, { identity, row });
            return row;
        });
        // A newly registered process may have the same coarse directory
        // timestamp. Never settle a task from cached membership alone.
        if (status?.status === 'idle' && reuse) {
            this.directory = null;
            return this.read(context, session, io);
        }
        return status;
    }
}
