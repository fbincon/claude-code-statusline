import { dirname } from 'node:path';
import { newRecord, mirrorState } from '@fbincon/statusline-core/runtime/tasks/model';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { runtimeDirectories } from '@fbincon/statusline-cli/runtime/context';
import { runtimeSessionPath } from '@fbincon/statusline-cli/runtime/artifact';
import { atomicWrite, privateDirectory } from '@fbincon/statusline-platform/files';
/** Published synthetic evidence for installed readers; no prompt/model call. */
export function taskFixture(directory: string, session: string, environment: NodeJS.ProcessEnv = {}): {
    path: string;
    bytes: Buffer;
    advance(): void;
} {
    const now = BigInt(Date.now()) * 1000000n;
    const record = newRecord('captured-task', { wall_ns: now - 2000000000n, boot_ns: null, boot_id: null });
    Object.assign(record, { status: 'completed', duration_ns: 2000000000n, updated_wall_ns: now, agent_ids: ['agent-alpha', 'agent-beta'] });
    const path = runtimeSessionPath(runtimeDirectories(directory, environment), 'turns', session);
    const bytes = Buffer.from(pythonJson(mirrorState(session, { schema: 4, session_id: session, current_prompt_id: record.prompt_id, turns: [record], updated_wall_ns: now })));
    privateDirectory(dirname(path));
    atomicWrite(path, bytes);
    return { path, bytes, advance() {
        const next = newRecord('next-task', { wall_ns: now - 1000000000n, boot_ns: null, boot_id: null });
        Object.assign(next, { status: 'completed', duration_ns: 1000000000n, updated_wall_ns: now, agent_ids: ['agent-next'] });
        atomicWrite(path, pythonJson(mirrorState(session, {
            schema: 4, session_id: session, current_prompt_id: next.prompt_id, turns: [record, next], updated_wall_ns: now,
        })));
    } };
}
