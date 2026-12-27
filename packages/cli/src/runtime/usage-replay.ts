import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { object } from '@fbincon/statusline-core/runtime/values';
import { WORKER_START_MS, recent } from '@fbincon/statusline-core/runtime/render-refresh';
import { atomicWrite } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { startNodeWorker } from '@fbincon/statusline-platform/node-worker';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { safeTarget } from '../integration/paths.js';
import type { RuntimeContext } from './context.js';

export type Defer = (start: () => void) => void;
const PENDING_BYTES = 64 * 1024;

interface Replay {
    session: string;
    path: string;
    accounting: boolean;
}

export function replayPath(context: RuntimeContext) {
    const path = join(context.cacheRoot, 'statusline_usage_v2', 'pending-render.json');
    safeTarget(context.cacheRoot, path);
    return path;
}

/** Both admission and claim happen under the existing usage lock. Only the
 * digest of this short-lived private request crosses the command line. */
export function readReplay(context: RuntimeContext, expected?: string): Replay | null {
    try {
        const bytes = readPrivateState(replayPath(context), PENDING_BYTES);
        if (expected !== undefined && expected !== sha256(bytes)) return null;
        const raw: unknown = JSON.parse(decodeUtf8(bytes));
        if (!object(raw) || raw.version !== 1 || typeof raw.session !== 'string' || !raw.session ||
            typeof raw.path !== 'string' || !isAbsolute(raw.path) || raw.path.includes('\0') ||
            typeof raw.accounting !== 'boolean' || typeof raw.at !== 'number' || !Number.isSafeInteger(raw.at)) return null;
        return recent(raw.at, context.nowMs(), WORKER_START_MS)
            ? { session: raw.session, path: raw.path, accounting: raw.accounting } : null;
    } catch { return null; }
}

export function queueReplay(context: RuntimeContext, job: Replay, defer: Defer): void {
    if (readReplay(context)) return;
    const bytes = Buffer.from(JSON.stringify({ version: 1, id: randomUUID(), at: context.nowMs(), ...job }));
    if (bytes.length > PENDING_BYTES) return;
    atomicWrite(replayPath(context), bytes, undefined, false);
    const digest = sha256(bytes);
    defer(() => {
        try {
            const entry = fileURLToPath(new URL('../runtime/usage-replay-worker.js', import.meta.url));
            startNodeWorker(entry, [context.configDir, digest], process.cwd());
        } catch { /* An unclaimed request expires on its own. */ }
    });
}
