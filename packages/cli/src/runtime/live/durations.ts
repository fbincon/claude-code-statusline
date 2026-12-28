import { basename } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { decodeJsonBytes } from '@fbincon/statusline-platform/utf8';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { number, MAX_AGENTS, MAX_SESSIONS } from '@fbincon/statusline-core/runtime/live/model';
import { classicResumePrompt, latestAgentTurnEnds, type AgentEndEvidence } from '@fbincon/statusline-core/runtime/live/agent-endings';
import { lifecycleId } from '@fbincon/statusline-core/runtime/tasks/model';
import { object, own, numeric, dictionary, type Data } from '@fbincon/statusline-core/runtime/values';
import { float } from '@fbincon/statusline-core/runtime/transcript';
import type { RuntimeContext } from '../context.js';
import { runtimeIO, type RuntimeIO } from '../io.js';
import { assertRuntimeWritable, guardRuntimeArtifact, guardRuntimeLock, readRuntimeArtifact, runtimePath, runtimeSessionLock, runtimeSessionPath } from '../artifact.js';
import { LiveStore } from './store.js';
export class AgentDurations {
    readonly live: LiveStore;
    constructor(public readonly context: RuntimeContext, public readonly io: RuntimeIO = runtimeIO()) { this.live = new LiveStore(context, io); }
    directory(): string { return runtimePath(this.context, 'agent-durations'); }
    path(session: string): string { return runtimeSessionPath(this.context, 'agent-durations', session); }
    load(session: string): Record<string, Data> {
        try { return this.read(session); }
        catch { return dictionary(); }
    }
    private read(session: string): Record<string, Data> {
        const bytes = readRuntimeArtifact(this.context.runtimeRoot, this.path(session), FILE_RULES['agent-durations'].maxBytes,
            (path, limit) => this.io.read(path, limit), this.context.configDir);
        try {
            const data = bytes === null ? null : readJson(decodeJsonBytes(bytes));
            if (object(data) && data.session_id === session && object(data.agents))
                return data.agents as Record<string, Data>;
        }
        catch { /* No trustworthy duration evidence. */ }
        return dictionary();
    }
    observe(data: unknown, nowMs: unknown = float(this.context.nowMs())): void {
        if (!object(data) || !['SubagentStart', 'SubagentStop'].includes(data.hook_event_name as string))
            return;
        const session = data.session_id, agent = data.agent_id;
        if (typeof session !== 'string' || typeof agent !== 'string' || !session || !agent)
            return;
        const at = number(nowMs, 'agent observation time');
        const target = this.path(session);
        const name = basename(target), lock = runtimeSessionLock(this.context, 'agent-durations', name);
        const root = this.context.runtimeRoot, sharedRoot = this.context.configDir;
        guardRuntimeArtifact(root, target, { sharedRoot });
        guardRuntimeLock(this.context, 'agent-durations', lock);
        this.io.lock(lock, () => {
            assertRuntimeWritable(this.context, 'agent-durations', name);
            const agents = this.read(session), record = own(agents, agent);
            if (data.hook_event_name === 'SubagentStart') {
                const history = this.live.tasks.load(session);
                if (!history) return;
                const owners = history.turns.filter(row => row.agent_ids.includes(agent));
                if (owners.length !== 1)
                    return;
                const owner = owners[0]!.prompt_id;
                if (record === undefined) {
                    agents[agent] = { prompt_id: owner, started_at_ms: nowMs, ended_at_ms: null };
                } else {
                    if (!object(record) || record.prompt_id !== owner) return;
                    const prompt = classicResumePrompt(history, record, data.prompt_id, at);
                    if (prompt === null) return;
                    Object.assign(record, { run_prompt_id: prompt, started_at_ms: nowMs, ended_at_ms: null });
                }
            }
            else if (object(record) && record.ended_at_ms === null && at >= (numeric(record.started_at_ms) ?? Infinity) &&
                (!lifecycleId(record.run_prompt_id) || record.run_prompt_id === data.prompt_id))
                record.ended_at_ms = nowMs;
            else
                return;
            while (Object.keys(agents).length > MAX_AGENTS)
                delete agents[Object.keys(agents).reduce((best, key) => numeric(agents[key]!.started_at_ms)! < numeric(agents[best]!.started_at_ms)! ? key : best)];
            const bytes = Buffer.from(pythonJson({ session_id: session, agents }, { allowNan: true }));
            if (bytes.length > FILE_RULES['agent-durations'].maxBytes) throw new Error('Oversized agent duration store');
            guardRuntimeArtifact(root, target, { sharedRoot });
            this.io.write(target, bytes);
        });
        guardRuntimeArtifact(root, this.directory(), { sharedRoot, directory: true });
        const entries = this.io.entries(this.directory()).filter(entry => entry.file && !entry.link && entry.name.endsWith('.json'))
            .map(entry => ({ ...entry, stamp: this.io.stat(entry.path, false).mtimeNs }))
            .sort((a, b) => a.stamp > b.stamp ? -1 : a.stamp < b.stamp ? 1 : 0);
        for (const entry of entries.slice(MAX_SESSIONS)) {
            const entryLock = runtimeSessionLock(this.context, 'agent-durations', entry.name);
            guardRuntimeArtifact(root, entry.path, { sharedRoot });
            guardRuntimeLock(this.context, 'agent-durations', entryLock);
            this.io.lock(entryLock, () => {
                assertRuntimeWritable(this.context, 'agent-durations', entry.name);
                this.io.remove(entry.path);
            });
        }
    }
    endedAt(session: string): Record<string, AgentEndEvidence> {
        const result = dictionary<AgentEndEvidence>(), live = this.live.load(session);
        const classicStarts = new Map<string, number>();
        for (const [key, row] of Object.entries(live?.agents ?? {})) {
            const end = numeric(row.ended_at_ms);
            if (row.epoch === live?.epoch && end !== null && Number.isFinite(end) && end >= 0)
                result[key] = end;
        }
        for (const [key, row] of Object.entries(this.load(session))) {
            if (!object(row)) continue;
            const startedAt = numeric(row.started_at_ms), endedAt = numeric(row.ended_at_ms);
            const end = endedAt !== null && Number.isFinite(endedAt) && endedAt >= 0 ? endedAt : null;
            if (lifecycleId(row.run_prompt_id) && startedAt !== null && Number.isFinite(startedAt) && startedAt >= 0) {
                classicStarts.set(key, startedAt);
                if (end !== null && startedAt <= end) result[key] = { startedAt, endedAt: end };
                else delete result[key];
            } else if (end !== null) {
                result[key] = end;
            }
        }
        if (live) {
            for (const [id, turn] of latestAgentTurnEnds(live)) {
                if ((classicStarts.get(id) ?? -1) > (turn.endedAt ?? turn.startedAt)) continue;
                // An observed new turn needs its own end before it can show a duration.
                if (turn.endedAt === null) delete result[id];
                else result[id] = { startedAt: turn.startedAt, endedAt: turn.endedAt };
            }
        }
        return result;
    }
}
