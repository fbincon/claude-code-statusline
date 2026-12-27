import { dirname, join, resolve, extname } from 'node:path';
import { object, own, int, string, truth, dictionary, type Data } from '@fbincon/statusline-core/runtime/values';
import * as usage from '@fbincon/statusline-core/runtime/usage';
import { applyTurnMetadata, TurnAccumulator, type TurnEvents } from '@fbincon/statusline-core/runtime/transcript';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { scalarCompare } from '@fbincon/statusline-core/json';
import { sha256 } from '@fbincon/statusline-platform/hash';
import type { RuntimeContext } from './context.js';
import { runtimeIO, visitTranscript, type FileInfo, type RuntimeIO } from './io.js';
import { TaskService, type TaskServiceOptions } from './tasks/service.js';
import { readDataJson, dumpDataJson } from './json-data.js';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { orderedDataRecord, recordEntries } from '@fbincon/statusline-core/ordered-record';
import { UsageIndex } from './usage-index.js';
import { FRAME_SCAN_BYTES } from '@fbincon/statusline-core/runtime/render-refresh';
import { queueReplay, readReplay, replayPath, type Defer } from './usage-replay.js';
import { safeTarget } from '../integration/paths.js';
export const humanizeTokens = usage.usageTokenText;
export type UsageResult = [
    string,
    string,
    string,
    unknown,
    usage.UsageEntry
];
const TURN_METADATA = ['last_pt', 'last_prompt_id', 'last_interrupt', 'last_local_command', 'last_assistant_ts', 'transcript_prompt_id'] as const;
interface TurnScan {
    session: string;
    start: bigint;
    reset: boolean;
    upgrade: boolean;
    replayThrough: bigint;
}
interface FileScanOptions {
    session?: string;
    lifecycleOnly?: boolean;
    onLifecycle?: (entry: Data) => void;
}
interface UsageOptions extends TaskServiceOptions {
    defer?: Defer;
}
class ReplayRequired extends Error {}
function cursorFor(saved: Data | null | undefined, stat: FileInfo): { start: bigint; reset: boolean; changed: boolean } {
    const recorded = int(saved?.size, false);
    const pending = int(saved?.partial_end);
    const scanned = recorded !== null && pending !== null && pending > recorded ? pending : recorded;
    const reset = recorded === null || recorded < 0n || scanned === null || !equalSettings(saved?.identity, [stat.dev, stat.ino]) ||
        stat.size < scanned || stat.size === scanned && stat.mtimeNs !== int(saved?.mtime_ns);
    return { start: reset ? 0n : recorded, reset, changed: reset || stat.size > scanned };
}
function cursorState(stat: FileInfo, cursor: bigint): Data {
    // Avoid replaying an unchanged unterminated tail on every tick. Appends
    // always start at the last complete line, including with older readers.
    return { size: cursor, mtime_ns: stat.mtimeNs, identity: [stat.dev, stat.ino],
        ...(cursor < stat.size ? { partial_end: stat.size } : {}) };
}
export class UsageCollector {
    readonly tasks: TaskService;
    private index: UsageIndex | null = null;
    private remaining: bigint | null = null;
    constructor(public readonly context: RuntimeContext, public readonly io: RuntimeIO = runtimeIO(), private readonly options: UsageOptions = {}) {
        this.tasks = new TaskService(context, io, options);
    }
    path(): string { return join(this.context.cacheRoot, 'statusline_usage_v2/state.json'); }
    load(): {
        state: Data & {
            sessions: Record<string, usage.UsageEntry>;
        };
        dropped: boolean;
    } {
        try {
            const current = this.io.read(this.path()), bytes = current ?? this.io.read(join(this.context.cacheRoot, 'statusline_state.json'));
            const raw = bytes === null ? null : readDataJson(decodeUtf8(bytes));
            if (object(raw) && object(raw.sessions)) {
                const sessions = orderedDataRecord(raw.sessions);
                Object.setPrototypeOf(sessions, null);
                raw.sessions = sessions;
                let dropped = false;
                for (const [key, entry] of recordEntries(sessions))
                    if (!object(entry) || !object(entry.files) || !object(entry.ids)) {
                        delete sessions[key];
                        dropped = true;
                    }
                    else {
                        entry.ids = orderedDataRecord(entry.ids);
                        Object.setPrototypeOf(entry.ids, null);
                        if (current === null && object(entry.base) && Object.values(entry.base).some(value => usage.usageInt(value) > 0n)) entry.usage_incomplete = true;
                    }
                return { state: raw as Data & {
                        sessions: Record<string, usage.UsageEntry>;
                    }, dropped: dropped || current === null };
            }
        }
        catch { /* A corrupt cache is rebuilt from transcript evidence. */ }
        return { state: { sessions: dictionary() }, dropped: false };
    }
    private scan(entry: usage.UsageEntry, path: string, start: bigint, mode: 'merge' | 'observe' | 'none',
        cost = false, prompts: TurnScan | null = null, limit?: bigint) {
        // Budget unread data across the whole frame, including upgrades and
        // agent logs. A long replay must never commit a prefix as a full scan.
        if (limit === undefined) {
            try { limit = this.io.stat(path).size; }
            catch { return null; }
        }
        if (this.remaining !== null) {
            const unread = limit - start;
            if (unread > this.remaining) throw new ReplayRequired();
            if (unread > 0n) this.remaining -= unread;
        }
        const observed = entry.token_observed ? { ...entry.token_observed } : undefined;
        const ids = mode === 'merge' ? dictionary<usage.Counters>() : null;
        const turns = prompts ? new TurnAccumulator(prompts.reset ? null : entry.transcript_prompt_id ?? null, prompts.session) : null;
        let appended: TurnAccumulator | null = null;
        const costs = cost ? new usage.CostAccumulator(observed) : null;
        const pending = !cost && mode !== 'none' && object(entry._pending_api_snapshot) && object(entry._pending_api_snapshot._snapshot_ts) ? { ...entry._pending_api_snapshot, _post_ids: dictionary<usage.Counters>() } : null;
        const delta = { _pending_api_snapshot: pending } as unknown as usage.UsageEntry;
        const read = visitTranscript(this.io, path, start, (row, end) => {
            if (mode !== 'none') usage.addUsage(ids, row, observed);
            if (turns && prompts && prompts.replayThrough > 0n && end > prompts.replayThrough) {
                appended ??= new TurnAccumulator(turns.result.context_prompt_id, prompts.session);
                appended.push(row);
            }
            else turns?.push(row);
            costs?.push(row);
            if (pending) usage.stageSubagentDelta(delta, [row]);
        }, limit);
        return read ? { ...read, ids, observed, turns: turns?.result, appended: (appended as TurnAccumulator | null)?.result,
            snapshot: costs?.finish(sha256) ?? null, post: pending?._post_ids } : null;
    }
    private turnPlan(entry: usage.UsageEntry, path: string, stat: FileInfo, session: string): TurnScan | null {
        const saved = object(entry.turn_file) && entry.turn_file.path === path ? entry.turn_file : null;
        const cursor = cursorFor(saved, stat), upgrade = !equalSettings(entry.turn_scan_version, usage.TURN_SCAN_VERSION);
        if (!upgrade && !cursor.changed)
            return null;
        const old = cursorFor(saved ?? own(entry.files, path), stat);
        return { session, start: upgrade ? 0n : cursor.start, reset: upgrade || cursor.reset, upgrade,
            replayThrough: upgrade && entry.turn_scan_version != null ? old.reset ? stat.size : old.start : 0n };
    }
    private recordTurns(entry: usage.UsageEntry, path: string, stat: FileInfo, plan: TurnScan, scan: { cursor: bigint; turns?: TurnEvents; appended?: TurnEvents } | null): boolean {
        if (!scan?.turns)
            return false;
        // Commit the lifecycle cursor only after its observations reach the task store.
        const older = scan.turns.observations, newer = scan.appended?.observations ?? [];
        if (older.length || newer.length) {
            try { this.tasks.transcript(plan.session, older, plan.replayThrough > 0n, newer); }
            catch { return false; }
        }
        if (plan.upgrade)
            for (const key of TURN_METADATA)
                delete entry[key];
        applyTurnMetadata(entry, scan.turns);
        if (scan.appended)
            applyTurnMetadata(entry, scan.appended);
        entry.turn_file = { path, ...cursorState(stat, scan.cursor) };
        entry.turn_scan_version = usage.TURN_SCAN_VERSION;
        return true;
    }
    private applyScan(entry: usage.UsageEntry, scan: NonNullable<ReturnType<UsageCollector['scan']>>, session: string | null, cost: boolean, force = false): void {
        if (scan.observed && entry.token_observed) Object.assign(entry.token_observed, scan.observed);
        if (scan.ids) {
            if (!this.index) {
                this.index = new UsageIndex(join(this.context.cacheRoot, 'statusline_usage_v2', sha256(session ?? this.activeSession)), this.context.cacheRoot, this.io, entry.usage_index);
                if (entry.usage_index == null) {
                    // Seed exact retained identities without changing their totals.
                    this.index.merge(entry.ids, { ids: dictionary(), base: { ...usage.BASE }, files: dictionary() });
                }
            }
            this.index.merge(scan.ids, entry);
        }
        if (cost) usage.stageParsedCostSnapshot(entry, scan.snapshot, force);
        else if (scan.post && object(entry._pending_api_snapshot)) {
            const pending = entry._pending_api_snapshot;
            usage.mergeIds((pending._post_ids ??= dictionary<usage.Counters>()) as Record<string, usage.Counters>, scan.post);
        }
    }
    updateFile(entry: usage.UsageEntry, path: string, { session, lifecycleOnly = false, onLifecycle }: FileScanOptions = {}): boolean {
        let stat: FileInfo;
        try {
            stat = this.io.stat(path);
        }
        catch {
            return false;
        }
        const cursor = cursorFor(own(entry.files, path), stat);
        const plan = session ? this.turnPlan(entry, path, stat, session) : null;
        const account = !lifecycleOnly && cursor.changed, shared = account && plan?.start === cursor.start;
        const trackCost = session !== undefined && !lifecycleOnly;
        const scan = account ? this.scan(entry, path, cursor.start, 'merge', trackCost, shared ? plan : null, stat.size) : null;
        let changed = false;
        if (!plan && session && object(entry.turn_file) && entry.turn_file.partial_end == null) onLifecycle?.(entry);
        else if (plan) {
            const turns = shared ? scan : this.scan(entry, path, plan.start, 'none', false, plan, stat.size);
            if (this.recordTurns(entry, path, stat, plan, turns)) {
                if (turns?.cursor === stat.size) onLifecycle?.(entry);
                changed = true;
            }
        }
        if (scan && stat.size > 0n) {
            entry.files[path] = cursorState(stat, scan.cursor);
            if (scan.count) this.applyScan(entry, scan, session ?? null, trackCost);
            changed = true;
        }
        return changed;
    }
    subagentFiles(root: string): string[] {
        const paths: string[] = [];
        const walk = (directory: string) => {
            let entries;
            try {
                entries = this.io.entries(directory);
            }
            catch {
                return;
            }
            for (const entry of entries) {
                if (entry.directory && !entry.link)
                    walk(entry.path);
                else if (!entry.directory && entry.name.startsWith('agent-') && entry.name.endsWith('.jsonl'))
                    paths.push(entry.path);
            }
        };
        walk(root);
        return paths.sort(scalarCompare);
    }
    private withTranscript<T>(data: unknown, accounting: boolean, action: (session: string, path: string) => T): T | null {
        if (!object(data) || !truth(data.session_id) || typeof data.transcript_path !== 'string' || !data.transcript_path)
            return null;
        const session = string(data.session_id), path = resolve(data.transcript_path);
        // Lock acquisition failures are soft; failures inside a collector are observable
        // to the renderer's existing boundary and are never mistaken for valid totals.
        let entered = false;
        try {
            safeTarget(this.context.cacheRoot, this.path());
            return this.io.lock(this.path() + '.lock', () => {
                entered = true;
                this.remaining = this.options.defer ? FRAME_SCAN_BYTES : null;
                try { return action(session, path); }
                catch (error) {
                    if (!(error instanceof ReplayRequired) || !this.options.defer) throw error;
                    queueReplay(this.context, { session, path, accounting }, this.options.defer);
                    return null;
                } finally { this.remaining = null; }
            });
        }
        catch (error) {
            if (entered)
                throw error;
            return null;
        }
    }
    collect(data: unknown, onLifecycle?: (entry: Data) => void): UsageResult | null {
        return this.withTranscript(data, true, (session, path) => this.locked(session, path, onLifecycle));
    }
    collectLifecycle(data: unknown): Data | null {
        return this.withTranscript(data, false, (session, path) => this.lifecycleLocked(session, path));
    }
    private lifecycleLocked(session: string, path: string): Data | null {
        const { state, dropped } = this.load();
        const entry = state.sessions[session] ?? { files: dictionary(), ids: dictionary(), base: { ...usage.BASE } };
        let lifecycle: Data | null = null;
        const changed = this.updateFile(entry, path, { session, lifecycleOnly: true, onLifecycle: value => { lifecycle = value; } });
        if (changed || dropped && own(state.sessions, session))
            this.save(state, session, entry, false);
        return lifecycle;
    }
    /** A single worker resumes from the last durable transaction. It cannot
     * dispatch another worker, or replay a superseded or modified request. */
    replay(digest: string): boolean {
        safeTarget(this.context.cacheRoot, this.path());
        return this.io.lock(this.path() + '.lock', () => {
            const job = readReplay(this.context, digest);
            if (!job) return false;
            this.io.remove(replayPath(this.context));
            if (job.accounting) this.locked(job.session, job.path);
            else this.lifecycleLocked(job.session, job.path);
            return true;
        });
    }
    private activeSession = '';
    private publishIndex(entry: usage.UsageEntry): void { if (this.index) entry.usage_index = this.index.publish(); }
    private pruneIndex(): void { this.index?.prune(); }
    private save(state: ReturnType<UsageCollector['load']>['state'], session: string, entry: usage.UsageEntry, accounting: boolean): void {
        delete state.sessions[session];
        state.sessions[session] = entry;
        while (Object.keys(state.sessions).length > usage.MAX_SESSIONS)
            delete state.sessions[Object.keys(state.sessions)[0]!];
        try {
            this.io.write(this.path(), Buffer.from(dumpDataJson(state)));
            if (accounting) {
                this.pruneIndex();
                UsageIndex.pruneSessions(join(this.context.cacheRoot, 'statusline_usage_v2'), this.context.cacheRoot, Object.keys(state.sessions), this.io);
            }
        }
        catch { /* Retain this result even if the cache cannot be saved. */ }
    }
    private locked(session: string, path: string, onLifecycle?: (entry: Data) => void): UsageResult | null {
        this.index = null;
        this.activeSession = session;
        const { state, dropped } = this.load();
        const entry = state.sessions[session] ??= { files: dictionary(), ids: dictionary(), base: { ...usage.BASE } };
        let changed = dropped, rescan = false;
        if (!object(entry.token_observed)) {
            entry.token_observed = usage.tokenObservations(entry, true);
            changed = true;
        }
        if (this.updateFile(entry, path, { session, onLifecycle }))
            changed = true;
        if (!equalSettings(entry.usage_scan_version, usage.USAGE_SCAN_VERSION)) {
            const scan = this.scan(entry, path, 0n, 'observe', true);
            if (scan?.count) this.applyScan(entry, scan, null, true, true);
            entry.usage_scan_version = usage.USAGE_SCAN_VERSION;
            rescan = true;
            changed = true;
        }
        let root = join(path.slice(0, path.length - extname(path).length), 'subagents');
        const directory = (target: string) => {
            try {
                this.io.entries(target);
                return true;
            }
            catch {
                return false;
            }
        };
        if (!directory(root)) {
            const alternative = join(dirname(path), session, 'subagents');
            if (directory(alternative))
                root = alternative;
        }
        for (const sub of this.subagentFiles(root)) {
            if (this.updateFile(entry, sub))
                changed = true;
            if (rescan) {
                const scan = this.scan(entry, sub, 0n, 'observe');
                if (scan?.count) this.applyScan(entry, scan, null, false);
            }
        }
        this.publishIndex(entry);
        while (usage.collapseIds(entry))
            changed = true;
        const visible = usage.visibleTotals(entry);
        if (usage.acceptPending(entry, visible))
            changed = true;
        if (changed)
            this.save(state, session, entry, true);
        const displayed = usage.displayTotals(entry, visible);
        if (entry.usage_incomplete === true) return null;
        return [humanizeTokens(displayed.hit), humanizeTokens(displayed.miss), humanizeTokens(displayed.out), entry.last_pt ?? null, { ...entry, _raw_token_counts: displayed }];
    }
}
