import { basename, dirname } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { applySubagentActivity, deliveredSubagents, emptySubagentState, observedSubagentActivity,
    readSubagentState, subagentActivity, type SubagentActivity, type TerminalAgentNotification } from '@fbincon/statusline-core/runtime/active-subagents';
import { classicResumePrompt } from '@fbincon/statusline-core/runtime/live/agent-endings';
import { lifecycleId, storeFromState } from '@fbincon/statusline-core/runtime/tasks/model';
import type { Data } from '@fbincon/statusline-core/runtime/values';
import type { Sample } from '@fbincon/statusline-core/timing/sample';
import { atomicWrite, privateDirectory, withLock } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import type { RuntimeContext } from './context.js';
import { runtimeIO } from './io.js';
import { assertRuntimeWritable, guardRuntimeArtifact, guardRuntimeLock, runtimeLockPath, runtimePath } from './artifact.js';
import { TaskStore } from './tasks/store.js';

const MAX_SESSIONS = 100;

export function activeSubagentsPath(context: RuntimeContext, sessionId: string): string {
    return runtimePath(context, 'active-subagents', sha256(context.configDir), sha256(sessionId) + '.json');
}
export function activeSubagentsFromState(raw: unknown, sessionId: unknown, observedThroughMs: number): boolean | null {
    const id = lifecycleId(sessionId);
    return id ? observedSubagentActivity(readSubagentState(raw, id), observedThroughMs) : null;
}
function snapshot(context: RuntimeContext, target: string, session: string) {
    let bytes: Buffer;
    try {
        guardRuntimeArtifact(context.runtimeRoot, target, { sharedRoot: context.configDir });
        bytes = readPrivateState(target, FILE_RULES['active-subagents'].maxBytes);
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
    try { return readSubagentState(JSON.parse(decodeUtf8(bytes)), session); }
    catch { return null; }
}

/** One bounded private snapshot for this configuration and session. */
export function activeSubagents(context: RuntimeContext, sessionId: unknown, observedThroughMs = context.nowMs()): boolean | null {
    const session = lifecycleId(sessionId);
    if (!session) return null;
    try {
        const target = activeSubagentsPath(context, session);
        const state = snapshot(context, target, session);
        if (state?.boot_id) {
            const boot = context.sample().boot_id;
            if (boot !== null && boot !== state.boot_id) return null;
        }
        return observedSubagentActivity(state, observedThroughMs);
    } catch { return null; }
}
function prune(context: RuntimeContext, directory: string, own: string): void {
    try {
        const root = context.runtimeRoot, sharedRoot = context.configDir;
        guardRuntimeArtifact(root, directory, { sharedRoot, directory: true });
        const io = runtimeIO();
        const others = io.entries(directory).filter(entry => entry.file && !entry.link &&
            entry.name !== own && /^[a-f0-9]{64}\.json$/u.test(entry.name));
        if (others.length < MAX_SESSIONS) return;
        const ranked = others.map(entry => ({ ...entry, time: io.stat(entry.path, false).mtimeNs }))
            .sort((a, b) => a.time > b.time ? -1 : a.time < b.time ? 1 : 0);
        for (const row of ranked.slice(MAX_SESSIONS - 1)) {
            guardRuntimeArtifact(root, row.path, { sharedRoot });
            assertRuntimeWritable(context, 'active-subagents', basename(directory), row.name);
            io.remove(row.path);
        }
    } catch { /* Keep inaccessible state and preserve the new snapshot. */ }
}

function publish(context: RuntimeContext, event: SubagentActivity, clock: Sample): void {
    const target = activeSubagentsPath(context, event.session), directory = dirname(target);
    const namespace = basename(directory), name = basename(target);
    const root = context.runtimeRoot, sharedRoot = context.configDir;
    const lock = runtimeLockPath(context, 'active-subagents', namespace, 'publish.lock');
    guardRuntimeArtifact(root, target, { sharedRoot });
    guardRuntimeLock(context, 'active-subagents', lock);
    privateDirectory(directory);
    withLock(lock, () => {
        assertRuntimeWritable(context, 'active-subagents', namespace, name);
        const previous = snapshot(context, target, event.session);
        const boot = clock.boot_id;
        const state = previous && (!previous.boot_id || !boot || previous.boot_id === boot)
            ? previous : emptySubagentState(event.session, boot);
        const changed = applySubagentActivity(state, event, clock, (agent, prompt, at) => {
            const history = new TaskStore(context).load(event.session);
            return history !== null && classicResumePrompt(history, agent, prompt, at) !== null;
        });
        if (!changed) return;
        const bytes = Buffer.from(JSON.stringify(state) + '\n');
        if (bytes.length > FILE_RULES['active-subagents'].maxBytes) return;
        guardRuntimeArtifact(root, target, { sharedRoot });
        atomicWrite(target, bytes);
        if (!previous) prune(context, directory, name);
    });
}
export function observeSubagents(context: RuntimeContext, input: unknown): void {
    try {
        const event = subagentActivity(input);
        // Sample before taking the writer lock so contending hooks keep their observation order.
        if (event) publish(context, event, context.sample());
    } catch { /* Visibility evidence must never fail a Claude hook. */ }
}
export function observeSubagentNotification(context: RuntimeContext, notice: TerminalAgentNotification, clock: Sample, timing: Data | null): void {
    try {
        if (timing?.session_id !== notice.session) return;
        const event = deliveredSubagents(storeFromState(timing, notice.session), notice, clock);
        if (event) publish(context, event, clock);
    } catch { /* The timing hook has already handled the notification. */ }
}
