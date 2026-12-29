import { basename } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { lock, withLock } from '@fbincon/statusline-platform/files';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeJsonBytes } from '@fbincon/statusline-platform/utf8';
import { readJson } from '@fbincon/statusline-core/json-read';
import { scalarCompare } from '@fbincon/statusline-core/json';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { numeric, object } from '@fbincon/statusline-core/runtime/values';
import { empty, fresh, validateState, type LiveState } from '@fbincon/statusline-core/runtime/live/state';
import { applyObservation, mergePermission } from '@fbincon/statusline-core/runtime/live/reducer';
import { reconcileBindings } from '@fbincon/statusline-core/runtime/live/bindings';
import { MAX_SESSIONS, STALE_MS, TIMING_KINDS, number, text, type Observation } from '@fbincon/statusline-core/runtime/live/model';
import { storeFromState, type TaskStore as History } from '@fbincon/statusline-core/runtime/tasks/model';
import { observeNative } from '@fbincon/statusline-core/runtime/tasks/native';
import type { RuntimeContext } from '../context.js';
import { runtimeIO, type RuntimeIO } from '../io.js';
import { assertRuntimeWritable, guardRuntimeArtifact, guardRuntimeLock, readRuntimeArtifact, runtimePath, runtimeSessionLock, runtimeSessionPath } from '../artifact.js';
import { TaskStore } from '../tasks/store.js';

export class LiveStore {
    readonly tasks: TaskStore;
    constructor(public readonly context: RuntimeContext, public readonly io: RuntimeIO = runtimeIO()) { this.tasks = new TaskStore(context, io); }
    directory(): string { return runtimePath(this.context, 'live'); }
    path(session: string): string { return runtimeSessionPath(this.context, 'live', session); }
    private publish(target: string, state: LiveState, previous?: Buffer): boolean {
        const bytes = Buffer.from(pythonJson(state, { ensureAscii: false, compact: true }));
        if (previous?.equals(bytes)) return false;
        if (bytes.length > FILE_RULES.live.maxBytes) throw new Error('Oversized live store');
        guardRuntimeArtifact(this.context.runtimeRoot, target, { sharedRoot: this.context.configDir });
        this.io.write(target, bytes);
        return true;
    }
    private evidence(session: string): { state: LiveState; bytes: Buffer } | null {
        const bytes = readRuntimeArtifact(this.context.runtimeRoot, this.path(session), FILE_RULES.live.maxBytes,
            (path, limit) => this.io.read(path, limit), this.context.configDir);
        if (bytes === null) return null;
        try {
            const state = validateState(readJson(decodeJsonBytes(bytes)), session);
            return state ? { state, bytes } : null;
        }
        catch {
            return null;
        }
    }
    load(session: string): LiveState | null {
        try { return this.evidence(session)?.state ?? null; }
        catch { return null; }
    }
    history(session: string): History | null {
        try {
            const bytes = readRuntimeArtifact(this.context.runtimeRoot, this.tasks.path(session), FILE_RULES.turns.maxBytes,
                (path, limit) => this.io.read(path, limit), this.context.configDir);
            const raw = bytes === null ? null : readJson(decodeJsonBytes(bytes));
            return object(raw) && raw.session_id === session ? storeFromState(raw, session) : null;
        }
        catch {
            return null;
        }
    }
    /** Settings hooks supplement the current native epoch without joining the Mod's sequence ledger. */
    observeHookPermission(session: string, mode: string, observedAt: number): void {
        text(session, 'session_id');
        text(mode, 'mode', false, 64);
        number(observedAt, 'permission observation time');
        const target = this.path(session);
        const name = basename(target), lockPath = runtimeSessionLock(this.context, 'live', name);
        guardRuntimeArtifact(this.context.runtimeRoot, target, { sharedRoot: this.context.configDir });
        guardRuntimeLock(this.context, 'live', lockPath);
        this.io.stat(target, false);
        const release = lock(lockPath, true);
        try {
            assertRuntimeWritable(this.context, 'live', name);
            const size = Number(this.io.stat(target, false).size);
            if (size < 1 || size > FILE_RULES.live.maxBytes) return;
            const state = validateState(readJson(decodeJsonBytes(readPrivateState(target, size))), session);
            if (!state?.epoch) return;
            const now = this.context.nowMs();
            if (!fresh(state, now) || observedAt < (numeric(state.loaded_at_ms) ?? Infinity) || now < observedAt || now - observedAt > STALE_MS)
                return;
            if (mergePermission(state, { mode, live: false }, observedAt, 'classic_hook'))
                this.publish(target, state);
        } finally { release(); }
    }
    observe(observations: readonly Observation[], { timing = false, completeTiming = true, advanced = true } = {},
        onAccepted?: (observation: Observation) => void): {
        accepted: number;
        ignored: number;
    } {
        let accepted = 0, ignored = 0, published = false;
        const grouped = new Map<string, Observation[]>();
        for (const item of observations) {
            if (!grouped.has(item.session_id))
                grouped.set(item.session_id, []);
            grouped.get(item.session_id)!.push(item);
        }
        for (const [session, rows] of grouped) {
            const target = this.path(session);
            const name = basename(target), lockPath = runtimeSessionLock(this.context, 'live', name);
            guardRuntimeArtifact(this.context.runtimeRoot, target, { sharedRoot: this.context.configDir });
            guardRuntimeLock(this.context, 'live', lockPath);
            this.io.lock(lockPath, () => {
                assertRuntimeWritable(this.context, 'live', name);
                const previous = this.evidence(session), state = previous?.state ?? empty(session);
                for (const item of rows) {
                    const metadataOnly = !advanced && !TIMING_KINDS.has(item.kind);
                    if (applyObservation(state, item, metadataOnly)) {
                        accepted++;
                        // Sequence bookkeeping is not evidence that the
                        // observation contributed to the selected session.
                        if (!metadataOnly && state.epoch === item.epoch && (!state.invalidated || item.kind === 'heartbeat'))
                            onAccepted?.(item);
                    }
                    else
                        ignored++;
                }
                // Always acquire live before task. Task writers never acquire a live lock.
                if (timing)
                    this.tasks.mutate(session, history => {
                        reconcileBindings(state, history);
                        return observeNative(history, state, this.context.sample, completeTiming);
                    });
                else
                    reconcileBindings(state, this.history(session));
                if (this.publish(target, state, previous?.bytes)) published = true;
            });
        }
        if (published) this.prune();
        return { accepted, ignored };
    }
    prune(): void {
        try {
            const root = this.context.runtimeRoot, sharedRoot = this.context.configDir;
            guardRuntimeArtifact(root, this.directory(), { sharedRoot, directory: true });
            const entries = this.io.entries(this.directory()).filter(entry => entry.file && !entry.link && entry.name.endsWith('.json'));
            if (entries.length <= MAX_SESSIONS) return;
            const ranked = entries.map(entry => ({ ...entry, stat: this.io.stat(entry.path, false) })).sort((a, b) =>
                a.stat.mtimeNs > b.stat.mtimeNs ? -1 : a.stat.mtimeNs < b.stat.mtimeNs ? 1 : scalarCompare(a.name, b.name));
            for (const entry of ranked.slice(MAX_SESSIONS)) {
                try {
                    const lockPath = runtimeSessionLock(this.context, 'live', entry.name);
                    guardRuntimeArtifact(root, entry.path, { sharedRoot });
                    guardRuntimeLock(this.context, 'live', lockPath);
                    withLock(lockPath, () => {
                        assertRuntimeWritable(this.context, 'live', entry.name);
                        // A writer can publish between the scan and lock acquisition.
                        const current = this.io.stat(entry.path, false), previous = entry.stat;
                        if (current.dev === previous.dev && current.ino === previous.ino &&
                            current.mtimeNs === previous.mtimeNs && current.size === previous.size)
                            this.io.remove(entry.path);
                    }, true);
                } catch { /* Retry busy or inaccessible candidates on a later sweep. */ }
            }
        }
        catch { /* Cleanup cannot invalidate an already published observation. */ }
    }
}
