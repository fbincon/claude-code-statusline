import { join } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { object, own, int, dictionary, type Data } from '@fbincon/statusline-core/runtime/values';
import * as usage from '@fbincon/statusline-core/runtime/usage';
import { applyTurnMetadata, TurnAccumulator, type TurnEvents } from '@fbincon/statusline-core/runtime/transcript';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { scalarCompare } from '@fbincon/statusline-core/json';
import { sha256 } from '@fbincon/statusline-platform/hash';
import type { RuntimeContext } from './context.js';
import { runtimeIO, transcriptAtCursor, visitTranscript, type Entry, type FileInfo, type RuntimeIO } from './io.js';
import { TaskService, type TaskServiceOptions } from './tasks/service.js';
import { readDataJson, dumpDataJson } from './json-data.js';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { orderedDataRecord, recordEntries } from '@fbincon/statusline-core/ordered-record';
import { UsageIndex } from './usage-index.js';
import { FRAME_SCAN_BYTES } from '@fbincon/statusline-core/runtime/render-refresh';
import { dismissReplayWaiter, queueReplay, readReplay, replayPath, type Defer } from './usage-replay.js';
import { agentRoots, usageInput, usageDisplayPath, usageLedgerPath, UsageDisplayWatch } from './usage-display.js';
import { assertRuntimeWritable, guardRuntimeArtifact, guardRuntimeLock, LEGACY_USAGE_LEDGER,
    readRuntimeArtifact, runtimeLockPath, runtimePath, USAGE_LEDGER_LOCK } from './artifact.js';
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
    refreshObservations?: boolean;
    watch?: UsageDisplayWatch;
}
interface UsageOptions extends TaskServiceOptions {
    defer?: Defer;
    display?: boolean;
}
interface FileUpdate {
    changed: boolean;
    lifecycle: boolean;
}
const UNREAD: FileUpdate = { changed: false, lifecycle: false };
class ReplayRequired extends Error {}
function sameFile(before: FileInfo, after: FileInfo): boolean {
    return before.dev === after.dev && before.ino === after.ino;
}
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
    path(): string { return usageLedgerPath(this.context); }
    load(forMutation = false): {
        state: Data & {
            sessions: Record<string, usage.UsageEntry>;
        };
        dropped: boolean;
    } {
        const root = this.context.cacheRoot;
        const read = (path: string, maxBytes: number) =>
            readRuntimeArtifact(root, path, maxBytes, (file, limit) => this.io.read(file, limit), this.context.configDir);
        let current: Buffer | null, bytes: Buffer | null;
        try {
            current = read(this.path(), FILE_RULES.usage.maxBytes);
            const legacy = FILE_RULES['legacy-usage'];
            if (current === null && forMutation) assertRuntimeWritable(this.context, 'legacy-usage');
            bytes = current ?? read(runtimePath(this.context, 'legacy-usage'), legacy.maxBytes);
        } catch (error) {
            if (forMutation) throw error;
            return { state: { sessions: dictionary() }, dropped: false };
        }
        try {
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
    private scan(entry: usage.UsageEntry, path: string, start: bigint, limit: bigint, mode: 'merge' | 'observe' | 'none',
        cost = false, prompts: TurnScan | null = null) {
        // Budget unread data across the whole frame, including upgrades and
        // agent logs. A long replay must never commit a prefix as a full scan.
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
                const bucket = sha256(session ?? this.activeSession);
                assertRuntimeWritable(this.context, 'usage', bucket);
                this.index = new UsageIndex(runtimePath(this.context, 'usage', bucket),
                    this.context.cacheRoot, this.io, entry.usage_index, undefined, this.context.configDir,
                    name => assertRuntimeWritable(this.context, 'usage', bucket, name));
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
    private fileStat(path: string): FileInfo | null {
        try { return this.io.stat(path); }
        catch { return null; }
    }
    updateFile(entry: usage.UsageEntry, path: string, options: FileScanOptions = {}): boolean {
        return this.collectFile(entry, path, options).changed;
    }
    private collectFile(entry: usage.UsageEntry, path: string,
        { session, lifecycleOnly = false, refreshObservations = false, watch }: FileScanOptions = {}): FileUpdate {
        const unread = () => { watch?.invalidate(); return UNREAD; };
        const stat = this.fileStat(path);
        if (!stat || stat.regular === false) return unread();
        const cursor = cursorFor(own(entry.files, path), stat);
        const plan = session ? this.turnPlan(entry, path, stat, session) : null;
        const account = !lifecycleOnly && cursor.changed, shared = account && plan?.start === cursor.start;
        const trackCost = session !== undefined && !lifecycleOnly;
        const scan = account ? this.scan(entry, path, cursor.start, stat.size, 'merge', trackCost, shared ? plan : null) : null;
        const turns = !plan ? null : shared ? scan : this.scan(entry, path, plan.start, stat.size, 'none', false, plan);
        // Raw counts and authoritative snapshot deltas must cover the same
        // prefix, even if the host appends between the two passes.
        const observed = !refreshObservations ? null : account && cursor.start === 0n
            ? scan : this.scan(entry, path, 0n, stat.size, 'observe', trackCost);
        if (refreshObservations && (!observed || account && !scan)) return unread();
        if (account || plan || refreshObservations) {
            const current = this.fileStat(path);
            if (!current || !sameFile(stat, current) || current.size < stat.size ||
                current.size === stat.size && current.mtimeNs !== stat.mtimeNs)
                return unread();
        }
        let changed = false;
        let lifecycle = !plan && session !== undefined && object(entry.turn_file);
        const recorded = plan && this.recordTurns(entry, path, stat, plan, turns);
        if (recorded) {
            lifecycle = turns?.cursor === stat.size;
            changed = true;
        }
        if (scan && stat.size > 0n) {
            entry.files[path] = cursorState(stat, scan.cursor);
            if (scan.count) this.applyScan(entry, scan, session ?? null, trackCost, observed === scan);
            changed = true;
        }
        if (observed?.count && observed !== scan) this.applyScan(entry, observed, null, trackCost, true);
        if (plan && !recorded || account && !scan) watch?.invalidate();
        else watch?.file(path, stat);
        return { changed, lifecycle };
    }
    subagentFiles(root: string, watch?: UsageDisplayWatch, listed?: Entry[]): string[] {
        const paths: string[] = [];
        const walk = (directory: string, observed?: Entry[]) => {
            let entries;
            try {
                if (!observed) watch?.directory(directory);
                entries = observed ?? this.io.entries(directory);
            }
            catch {
                watch?.invalidate();
                return;
            }
            for (const entry of entries) {
                if (entry.directory && !entry.link)
                    walk(entry.path);
                else if (!entry.directory && entry.name.startsWith('agent-') && entry.name.endsWith('.jsonl'))
                    paths.push(entry.path);
            }
        };
        walk(root, listed);
        return paths.sort(scalarCompare);
    }
    private withTranscript<T>(data: unknown, accounting: boolean, action: (session: string, path: string) => T): T | null {
        const input = usageInput(data);
        if (!input) return null;
        const { session, path } = input;
        // Lock acquisition failures are soft; failures inside a collector are observable
        // to the renderer's existing boundary and are never mistaken for valid totals.
        let entered = false;
        try {
            const target = this.path(), lock = runtimeLockPath(this.context, 'usage', USAGE_LEDGER_LOCK);
            guardRuntimeArtifact(this.context.cacheRoot, target, { sharedRoot: this.context.configDir });
            guardRuntimeLock(this.context, 'usage', lock);
            return this.io.lock(lock, () => {
                assertRuntimeWritable(this.context, 'usage', LEGACY_USAGE_LEDGER);
                entered = true;
                this.remaining = this.options.defer ? FRAME_SCAN_BYTES : null;
                try {
                    const result = action(session, path);
                    if (this.options.defer) dismissReplayWaiter(this.context, this.io, { session, path, accounting });
                    return result;
                }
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
    dismissWaiter(data: unknown, accounting: boolean): void {
        const input = this.options.defer && usageInput(data);
        if (input) dismissReplayWaiter(this.context, this.io, { ...input, accounting });
    }
    private lifecycleLocked(session: string, path: string): Data | null {
        const { state, dropped } = this.load(true);
        const entry = state.sessions[session] ?? { files: dictionary(), ids: dictionary(), base: { ...usage.BASE } };
        const watch = this.options.display ? new UsageDisplayWatch(this.io) : undefined;
        const { changed, lifecycle } = this.collectFile(entry, path, { session, lifecycleOnly: true, watch });
        const saved = !(changed || dropped && own(state.sessions, session)) || this.save(state, session, entry, false);
        const evidence = lifecycle && transcriptAtCursor(this.io, entry.turn_file) ? entry : null;
        if (saved) watch?.publish(this.context, session, path, false, { lifecycle: evidence, usage: null });
        return evidence;
    }
    /** A single worker resumes from the last durable transaction. It cannot
     * dispatch another worker, or replay a superseded or modified request. */
    replay(digest: string): boolean {
        const target = this.path(), lock = runtimeLockPath(this.context, 'usage', USAGE_LEDGER_LOCK);
        guardRuntimeArtifact(this.context.cacheRoot, target, { sharedRoot: this.context.configDir });
        guardRuntimeLock(this.context, 'usage', lock);
        return this.io.lock(lock, () => {
            assertRuntimeWritable(this.context, 'usage', LEGACY_USAGE_LEDGER);
            const job = readReplay(this.context, digest);
            if (!job) return false;
            try {
                if (job.accounting) this.locked(job.session, job.path);
                else this.lifecycleLocked(job.session, job.path);
                return true;
            } finally { this.io.remove(replayPath(this.context)); }
        });
    }
    private activeSession = '';
    private publishIndex(entry: usage.UsageEntry): void { if (this.index) entry.usage_index = this.index.publish(); }
    private pruneIndex(): void { this.index?.prune(); }
    private save(state: ReturnType<UsageCollector['load']>['state'], session: string, entry: usage.UsageEntry, accounting: boolean): boolean {
        delete state.sessions[session];
        state.sessions[session] = entry;
        const evicted: string[] = [];
        while (Object.keys(state.sessions).length > usage.MAX_SESSIONS) {
            const old = Object.keys(state.sessions)[0]!;
            delete state.sessions[old];
            evicted.push(old);
        }
        try {
            const target = this.path(), bytes = Buffer.from(dumpDataJson(state));
            if (bytes.length > FILE_RULES.usage.maxBytes) return false;
            guardRuntimeArtifact(this.context.cacheRoot, target, { sharedRoot: this.context.configDir });
            this.io.write(target, bytes);
        }
        catch { return false; /* This invocation can still display its result. */ }
        for (const old of evicted) {
            try {
                const snapshot = usageDisplayPath(this.context, old);
                guardRuntimeArtifact(this.context.cacheRoot, snapshot, { sharedRoot: this.context.configDir });
                this.io.remove(snapshot);
            } catch { /* An inaccessible view remains bounded by its freshness window. */ }
        }
        try {
            if (accounting) {
                this.pruneIndex();
                UsageIndex.pruneSessions(runtimePath(this.context, 'usage'), this.context.cacheRoot,
                    Object.keys(state.sessions), this.io, this.context.configDir,
                    (bucket, page) => assertRuntimeWritable(this.context, 'usage', ...(page ? [bucket, page] : [bucket])));
            }
        }
        catch { /* Cleanup can be retried independently of the committed result. */ }
        return true;
    }
    private locked(session: string, path: string, onLifecycle?: (entry: Data) => void): UsageResult | null {
        this.index = null;
        this.activeSession = session;
        const { state, dropped } = this.load(true);
        const entry = state.sessions[session] ??= { files: dictionary(), ids: dictionary(), base: { ...usage.BASE } };
        const watch = this.options.display ? new UsageDisplayWatch(this.io) : undefined;
        let changed = dropped;
        const refreshObservations = !equalSettings(entry.usage_scan_version, usage.USAGE_SCAN_VERSION);
        if (!object(entry.token_observed)) {
            entry.token_observed = usage.tokenObservations(entry, true);
            changed = true;
        }
        const main = this.collectFile(entry, path, { session, refreshObservations, watch });
        changed ||= main.changed;
        const [primary, alternative] = agentRoots(path, session);
        const directory = (target: string): Entry[] | null => {
            const present = watch?.directory(target);
            try {
                return this.io.entries(target);
            }
            catch (error) {
                const reason = (error as NodeJS.ErrnoException).code;
                if (reason !== 'ENOENT' && reason !== 'ENOTDIR' || present && reason === 'ENOENT') watch?.invalidate();
                return null;
            }
        };
        let root = primary, entries = directory(primary);
        if (entries === null) {
            root = alternative;
            entries = directory(alternative);
        } else if (alternative !== primary) watch?.directory(alternative);
        for (const sub of entries ? this.subagentFiles(root, watch, entries) : []) {
            const agent = this.collectFile(entry, sub, { refreshObservations, watch });
            changed ||= agent.changed;
        }
        if (refreshObservations) {
            // Recovery is best effort. An unavailable transcript must not
            // force all other files to be scanned again on every callback.
            entry.usage_scan_version = usage.USAGE_SCAN_VERSION;
            changed = true;
        }
        this.publishIndex(entry);
        while (usage.collapseIds(entry))
            changed = true;
        const visible = usage.visibleTotals(entry);
        if (usage.acceptPending(entry, visible))
            changed = true;
        const saved = !changed || this.save(state, session, entry, true);
        const evidence = (watch || onLifecycle) && main.lifecycle && transcriptAtCursor(this.io, entry.turn_file) ? entry : null;
        if (evidence) onLifecycle?.(evidence);
        const displayed = usage.displayTotals(entry, visible);
        const result: UsageResult | null = entry.usage_incomplete === true ? null : [humanizeTokens(displayed.hit),
            humanizeTokens(displayed.miss), humanizeTokens(displayed.out), entry.last_pt ?? null, { ...entry, _raw_token_counts: displayed }];
        if (saved) watch?.publish(this.context, session, path, true, { lifecycle: evidence, usage: result });
        return result;
    }
}
