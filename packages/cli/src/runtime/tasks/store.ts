import { join, dirname } from 'node:path';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { readJson } from '@fbincon/statusline-core/json-read';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { object, truth, string, type Data } from '@fbincon/statusline-core/runtime/values';
import { storeFromState, findTurn, mirrorState, type TaskStore as State, type Turn } from '@fbincon/statusline-core/runtime/tasks/model';
import type { RuntimeContext } from '../context.js';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { runtimeIO, type RuntimeIO } from '../io.js';

const MAX_SESSIONS = 100;

export class TaskStore {
    constructor(public readonly context: RuntimeContext, public readonly io: RuntimeIO = runtimeIO(),
        private readonly options: { pruneOnCreate?: boolean } = {}) { }
    directory(): string { return join(this.context.runtimeRoot, 'turns'); }
    path(sessionId: string): string { return join(this.directory(), sha256(sessionId) + '.json'); }
    raw(sessionId: string): Data | null {
        try { return this.read(sessionId); }
        catch { return null; }
    }
    private read(sessionId: string): Data | null {
        const target = this.path(sessionId);
        const bytes = this.io.readPrivateSnapshot ? this.io.readPrivateSnapshot(target) : this.io.read(target);
        if (bytes === null) return null;
        const state = readJson(decodeUtf8(bytes));
        if (!object(state) || !equalSettings(state.schema, 1) || state.session_id !== sessionId)
            throw new Error('Invalid task store');
        return state;
    }
    load(sessionId: unknown): State | null {
        if (!truth(sessionId))
            return null;
        const session = string(sessionId), raw = this.raw(session);
        return raw ? storeFromState(raw, session) : null;
    }
    state(sessionId: unknown, promptId: unknown = null): Turn | null {
        const state = this.load(sessionId);
        if (!state)
            return null;
        const record = findTurn(state, promptId);
        return record ? { ...record } : null;
    }
    write(sessionId: string, state: Data): void {
        this.io.privateDirectory(dirname(this.directory()));
        this.io.privateDirectory(this.directory());
        this.io.write(this.path(sessionId), Buffer.from(pythonJson(state, { compact: true, sortKeys: true, allowNan: true })));
    }
    mutate(sessionId: unknown, transition: (store: State) => unknown, stillCurrent?: () => boolean): Data | null {
        const session = string(sessionId), target = this.path(session);
        this.io.privateDirectory(dirname(this.directory()));
        this.io.privateDirectory(this.directory());
        let created = false;
        const result = this.io.lock(target.slice(0, -5) + '.lock', () => {
            // Best-effort render mutations defer recovery to the normal writers.
            // A rejected private snapshot cannot serve as an empty ledger.
            const raw = this.io.readPrivateSnapshot ? this.read(session) : this.raw(session);
            const state = storeFromState(raw ?? {}, session);
            if (stillCurrent && !stillCurrent()) return null;
            const preferred = transition(state);
            const updated = mirrorState(session, state, preferred ?? null);
            if (updated && !equalSettings(updated, raw)) {
                this.write(session, updated);
                created = raw === null;
            }
            return updated;
        });
        if (created && this.options.pruneOnCreate)
            this.prune({ retain: target });
        return result;
    }
    prune({ retain }: { retain?: string } = {}): void {
        try {
            const entries = this.io.entries(this.directory()).filter(entry => entry.file && !entry.link &&
                (retain ? /^[a-f0-9]{64}\.json$/u.test(entry.name) : entry.name.endsWith('.json')));
            if (entries.length <= MAX_SESSIONS)
                return;
            const candidates = entries.filter(entry => entry.path !== retain);
            const capacity = MAX_SESSIONS - (entries.length - candidates.length);
            const ranked = candidates.map(entry => ({ ...entry, info: this.io.stat(entry.path, false) })).sort((a, b) =>
                a.info.mtimeNs > b.info.mtimeNs ? -1 : a.info.mtimeNs < b.info.mtimeNs ? 1 : 0);
            for (const entry of ranked.slice(capacity)) {
                try {
                    if (!retain) {
                        this.io.remove(entry.path);
                        continue;
                    }
                    // A concurrent writer can replace a ledger after the scan.
                    // Leave changed or locked files for a later sweep.
                    this.io.lock(entry.path.slice(0, -5) + '.lock', () => {
                        const previous = entry.info, now = this.io.stat(entry.path, false);
                        if (now.dev === previous.dev && now.ino === previous.ino && now.mtimeNs === previous.mtimeNs)
                            this.io.remove(entry.path);
                    });
                }
                catch { /* Retain inaccessible history. */ }
            }
        }
        catch { /* History cleanup never blocks a published observation. */ }
    }
}
