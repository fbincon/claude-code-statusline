import { isAbsolute } from 'node:path';
import { isSchema } from '@fbincon/statusline-core/config/validation';
import { nonBlankPath } from '@fbincon/statusline-core/integration/binding';
import { decode } from '@fbincon/statusline-core/json';
import { object } from '@fbincon/statusline-core/runtime/values';
import { resolveConfigDirectory, resolvedPath } from '@fbincon/statusline-platform/commands';
import { FileLockBusyError, isLinkOrReparse } from '@fbincon/statusline-platform/files';
import { readLimitedInput } from '@fbincon/statusline-platform/input';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { AGENT_ROW_PROTOCOL_BYTES, retainedAgentRowInputs } from './agent-row-inputs.js';
import { agentRowAccess, agentRowLoaded, agentRowReady, beginAgentRowBatch, confirmAgentRowBatch, type AgentRowIdentity } from './agent-row-route.js';

// The Mod's streaming reader has its own limit in lib/batch.ts. Request and
// backend working bounds still use AGENT_ROW_PROTOCOL_BYTES.
const MOD_STREAM_BYTES = 4 * 1024 * 1024;
const PASS = '{"protocol":1,"mode":"pass","rows":[]}\n';

function identityOf(value: Record<string, unknown>): AgentRowIdentity | undefined {
    const { session_id, host_version, backend_version, installation_id, cwd } = value;
    const token = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\p{Cc}]/u.test(v);
    if (token(session_id) && token(host_version) && token(backend_version) && token(installation_id) &&
        typeof cwd === 'string' && isAbsolute(cwd) && !cwd.includes('\0'))
        return { session_id, host_version, backend_version, installation_id, cwd };
    return undefined;
}

/** Private Mod pipe. A missed observation or transient read leaves Claude's row intact. */
export async function agentRowCommand(args: readonly string[], defaultDirectory?: string, stdin?: () => string): Promise<string> {
    try {
        const [operation, flag, path] = args;
        let directory = defaultDirectory;
        if (args.length === 3 && flag === '--config-dir' && path && !path.startsWith('--') && nonBlankPath(path)) directory = path;
        else if (args.length !== 1) return PASS;
        const input = stdin ? stdin() : readLimitedInput(AGENT_ROW_PROTOCOL_BYTES, 0, 8192);
        if (Buffer.byteLength(input) > AGENT_ROW_PROTOCOL_BYTES) return PASS;
        const data = decode(typeof input === 'string' ? input : decodeUtf8(input));
        if (!object(data) || !isSchema(data.protocol, 1)) return PASS;
        const identity = identityOf(data);
        if (!identity) return PASS;
        let target = resolveConfigDirectory(directory, process.env.CLAUDE_CONFIG_DIR);
        if (isLinkOrReparse(target)) target = resolvedPath(target);
        if (operation === '--agent-row-loaded' || operation === '--agent-row-ready') {
            const mode = operation === '--agent-row-loaded'
                ? agentRowLoaded(target, identity)
                : agentRowReady(target, identity, data.confirmation);
            return JSON.stringify({ protocol: 1, mode, rows: [] }) + '\n';
        }
        if (operation !== '--agent-row-batch') return PASS;
        const batch = beginAgentRowBatch(target, identity);
        if (batch.mode === 'pass') return PASS;
        const verification = batch.revision ? 'loaded' : 'verified';
        const terminal = batch.mode === 'mod' && verification === 'verified' ? retainedAgentRowInputs(target, data) : undefined;
        if (terminal && data.reuse === terminal.key) {
            const mode = agentRowAccess(target, identity, 'verified');
            if (mode === 'pass') return PASS;
            return JSON.stringify({ protocol: 1, mode, rows: [], ...(mode === 'mod'
                ? { reuse: terminal.key, unchanged: true } : { unavailable: true }) }) + '\n';
        }
        const { renderAgentRowFrame } = await import('../rendering/agent-rows.js');
        // Reserve the possible reuse key or 36-character confirmation UUID and the newline.
        const envelope = JSON.stringify({ protocol: 1, mode: batch.mode, rows: [], reuse: terminal?.key,
            confirmation: batch.revision ? 'x'.repeat(36) : undefined });
        const maxRowBytes = MOD_STREAM_BYTES - Buffer.byteLength(envelope) + 1;
        const frame = await renderAgentRowFrame(data, target, { mode: batch.mode, files: terminal?.files, maxRowBytes });
        // The route and this session's authorization may have changed during collection.
        const mode = agentRowAccess(target, identity, verification);
        if (mode === 'pass') return PASS;
        const unavailable = () => JSON.stringify({ protocol: 1, mode, unavailable: true, rows: [] }) + '\n';
        if (!frame || mode !== batch.mode) return unavailable();
        const { rows } = frame, applicable = rows.some(row => row.body !== undefined);
        const reuse = mode === 'mod' && frame.reusable && applicable ? terminal?.key : undefined;
        const result = { protocol: 1, mode, rows, reuse };
        const response = JSON.stringify(result);
        if (Buffer.byteLength(response) + 1 > MOD_STREAM_BYTES) return unavailable();
        let confirmation: string | undefined;
        if (batch.revision && applicable) {
            try {
                confirmation = confirmAgentRowBatch(target, identity, batch.revision);
            } catch (error) {
                if (!(error instanceof FileLockBusyError)) throw error;
            }
            // Ticketless frames still require the authority and inputs reviewed
            // before rendering, even if the write lock was acquired.
            if (!confirmation && agentRowAccess(target, identity, verification, batch.revision) !== mode) return PASS;
        }
        if (!confirmation) return response + '\n';
        const confirmed = JSON.stringify({ ...result, confirmation }) + '\n';
        return Buffer.byteLength(confirmed) <= MOD_STREAM_BYTES ? confirmed : response + '\n';
    } catch {
        return PASS;
    }
}
