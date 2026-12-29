import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { object } from '@fbincon/statusline-core/runtime/values';
import { WORKER_START_MS, recent } from '@fbincon/statusline-core/runtime/render-refresh';
import { atomicWrite, withLock } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { startNodeWorker } from '@fbincon/statusline-platform/node-worker';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import type { RuntimeContext } from './context.js';
import type { RuntimeIO } from './io.js';
import { assertRuntimeWritable, guardRuntimeArtifact, guardRuntimeLock, LEGACY_USAGE_LEDGER, runtimeLockPath, runtimePath } from './artifact.js';

export type Defer = (start: () => void) => void;
const PENDING_BYTES = 64 * 1024;
const QUEUE_BYTES = 16 * 1024, QUEUE_LIMIT = 24, QUEUE_WAIT_MS = 12_000;
export const REPLAY_FILE = 'pending-render.json';
export const REPLAY_QUEUE_FILE = 'pending-render-queue.json';

export interface Replay {
    session: string;
    path: string;
    accounting: boolean;
}
interface PendingReplay extends Replay { at: number; scope?: string }
interface Waiter { session: string; key: string; at: number; accounting: boolean }
interface QueueRead { requests: Waiter[]; expired: boolean }
const sameJob = (left: Replay, right: Replay) => left.session === right.session && left.path === right.path;
const covers = (left: Replay, right: Replay) => sameJob(left, right) && (left.accounting || !right.accounting);

export function replayPath(context: RuntimeContext) {
    const path = runtimePath(context, 'usage', REPLAY_FILE);
    guardRuntimeArtifact(context.cacheRoot, path, { sharedRoot: context.configDir });
    return path;
}

/** Both admission and claim happen under the existing usage lock. Only the
 * digest of this short-lived private request crosses the command line. */
function pendingReplay(context: RuntimeContext, expected?: string): PendingReplay | null {
    try {
        const bytes = readPrivateState(replayPath(context), PENDING_BYTES);
        if (expected !== undefined && expected !== sha256(bytes)) return null;
        const request = decodeReplay(bytes);
        return (expected === undefined || request.scope === context.configDir) &&
            recent(request.at, context.nowMs(), WORKER_START_MS) ? request : null;
    } catch { return null; }
}

export function readReplay(context: RuntimeContext, expected: string): Replay | null {
    return pendingReplay(context, expected);
}

function isPending(row: unknown): row is PendingReplay {
    return object(row) && typeof row.session === 'string' && Boolean(row.session) && !row.session.includes('\0') &&
        typeof row.path === 'string' && isAbsolute(row.path) && !row.path.includes('\0') &&
        typeof row.accounting === 'boolean' && typeof row.at === 'number' && Number.isSafeInteger(row.at) &&
        (row.scope === undefined || typeof row.scope === 'string');
}

function decodeReplay(bytes: Buffer): PendingReplay {
    const value: unknown = JSON.parse(decodeUtf8(bytes));
    if (!object(value) || value.version !== 1 || !isPending(value)) throw new Error('Invalid transcript replay request');
    return value;
}

function queuedPath(context: RuntimeContext): string {
    return runtimePath(context, 'usage', REPLAY_QUEUE_FILE);
}

function isWaiter(row: unknown): row is Waiter {
    const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
    return object(row) && hash(row.session) && hash(row.key) && typeof row.at === 'number' && Number.isSafeInteger(row.at) &&
        typeof row.accounting === 'boolean';
}

function decodeQueue(bytes: Buffer): Waiter[] {
    if (!bytes.length) return [];
    const data: unknown = JSON.parse(decodeUtf8(bytes));
    if (!object(data) || data.version !== 1 || !Array.isArray(data.requests) ||
        data.requests.length > QUEUE_LIMIT || !data.requests.every(isWaiter))
        throw new Error('Invalid transcript refresh queue');
    return data.requests;
}

export class ReplayStorageError extends Error {
    constructor(readonly reason: 'active' | 'unreadable', readonly path: string, message: string, cause?: unknown) {
        super(message, { cause });
        this.name = 'ReplayStorageError';
    }
}

/** Check reservations while holding the usage and queue writer locks. An
 * unexpired claim can still launch an earlier binary. Future timestamps
 * and unreadable state give no proof that the request has retired. */
export function assertReplayDrained(root: string, directory: string, sharedRoot: string, now = Date.now()): void {
    const read = (name: string, maximum: number): Buffer | null => {
        const path = join(directory, name);
        try {
            guardRuntimeArtifact(root, path, { sharedRoot });
            return readPrivateState(path, maximum);
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw new ReplayStorageError('unreadable', path, 'Cannot read the transcript replay state: ' + path, error);
        }
    };
    const pendingPath = join(directory, REPLAY_FILE), queuePath = join(directory, REPLAY_QUEUE_FILE);
    const pending = read(REPLAY_FILE, PENDING_BYTES);
    if (pending) {
        let at: number;
        try { at = decodeReplay(pending).at; }
        catch (error) {
            throw new ReplayStorageError('unreadable', pendingPath, 'Cannot verify the pending transcript replay: ' + directory, error);
        }
        if (now - at < WORKER_START_MS)
            throw new ReplayStorageError('active', pendingPath, 'Wait for the pending transcript replay before moving runtime files: ' + directory);
    }
    const queue = read(REPLAY_QUEUE_FILE, QUEUE_BYTES);
    if (!queue) return;
    let requests: Waiter[];
    try { requests = decodeQueue(queue); }
    catch (error) {
        throw new ReplayStorageError('unreadable', queuePath, 'Cannot verify the transcript replay queue: ' + directory, error);
    }
    if (requests.some(row => now - row.at < QUEUE_WAIT_MS))
        throw new ReplayStorageError('active', queuePath, 'Wait for queued transcript replays before moving runtime files: ' + directory);
}

function readQueue(context: RuntimeContext, path: string): QueueRead {
    try {
        guardRuntimeArtifact(context.cacheRoot, path, { sharedRoot: context.configDir });
        const bytes = readPrivateState(path, QUEUE_BYTES);
        const recorded = decodeQueue(bytes);
        const now = context.nowMs(), requests = recorded.filter(row => recent(row.at, now, QUEUE_WAIT_MS));
        return { requests, expired: requests.length !== recorded.length };
    } catch { /* A missing, invalid or expired queue may be replaced on admission. */ }
    return { requests: [], expired: false };
}

function updateQueue<T>(context: RuntimeContext, update: (queue: Waiter[], save: () => void, expired: boolean) => T): T | null {
    try {
        const path = queuedPath(context), lock = runtimeLockPath(context, 'usage', REPLAY_QUEUE_FILE + '.lock');
        guardRuntimeArtifact(context.cacheRoot, path, { sharedRoot: context.configDir });
        guardRuntimeLock(context, 'usage', lock);
        return withLock(lock, () => {
            assertRuntimeWritable(context, 'usage', LEGACY_USAGE_LEDGER);
            const { requests: queue, expired } = readQueue(context, path);
            return update(queue, () => {
                const body = queue.length ? Buffer.from(JSON.stringify({ version: 1, requests: queue })) : Buffer.alloc(0);
                if (body.length > QUEUE_BYTES) throw new Error('Transcript refresh queue is full');
                guardRuntimeArtifact(context.cacheRoot, path, { sharedRoot: context.configDir });
                atomicWrite(path, body, undefined, false);
            }, expired);
        }, true);
    } catch { return null; }
}

/** Merge a later demand without displacing the session's existing FIFO slot. */
function remember(queue: Waiter[], request: Waiter): boolean {
    const index = queue.findIndex(row => row.session === request.session), previous = queue[index];
    if (previous?.key === request.key &&
        (previous.accounting && !request.accounting || previous.accounting === request.accounting && recent(previous.at, request.at, QUEUE_WAIT_MS / 2)))
        return false;
    if (previous) queue[index] = request;
    else if (queue.length < QUEUE_LIMIT) queue.push(request);
    else return false;
    return true;
}

function waiter(context: RuntimeContext, job: Replay, at: number): Waiter {
    return { session: sha256(JSON.stringify([context.configDir, job.session])),
        key: sha256(JSON.stringify([context.configDir, job.session, job.path])), accounting: job.accounting, at };
}

/** A session whose input is now readable need not retain its place. The
 * ordinary warm path takes no queue lock, including on an empty queue. */
export function dismissReplayWaiter(context: RuntimeContext, io: Pick<RuntimeIO, 'stat'>, job: Replay): void {
    const path = queuedPath(context);
    try {
        guardRuntimeArtifact(context.cacheRoot, path, { sharedRoot: context.configDir });
        const stat = io.stat(path, false);
        if (stat.regular === false || stat.size === 0n || stat.size > QUEUE_BYTES) return;
    } catch { return; }
    const { key } = waiter(context, job, 0);
    const coversWaiter = (row: Waiter) => row.key === key && (job.accounting || !row.accounting);
    const observed = readQueue(context, path);
    if (!observed.requests.some(coversWaiter) && !(observed.expired && !observed.requests.length)) return;
    updateQueue(context, (queue, save, expired) => {
        const index = queue.findIndex(coversWaiter);
        if (index >= 0) {
            queue.splice(index, 1);
            save();
        } else if (expired && !queue.length) save();
    });
}

/** Waiters reserve their order by identity only. A worker may read only the
 * transcript supplied by the callback that actually owns the launch slot. */
export function queueReplay(context: RuntimeContext, job: Replay, defer: Defer): void {
    const active = pendingReplay(context);
    if (active?.scope === context.configDir && covers(active, job)) return;
    const at = context.nowMs(), request = waiter(context, job, at);
    const bytes = Buffer.from(JSON.stringify({ version: 1, id: randomUUID(), scope: context.configDir, ...job, at }));
    if (bytes.length > PENDING_BYTES || !isPending({ ...job, at })) return;
    const digest = updateQueue(context, (queue, save, expired) => {
        const queued = queue.length > 0 || expired, changed = remember(queue, request), first = queue[0];
        if (active || !first || first.key !== request.key || first.accounting && !job.accounting) {
            if (changed) save();
            return null;
        }
        atomicWrite(replayPath(context), bytes, undefined, false);
        // A lone request needs only the launcher file. Leave a prior FIFO
        // entry intact on a sharing failure so it can be retried later.
        queue.shift();
        if (queued) {
            try { save(); } catch { /* The launcher already owns the first request. */ }
        }
        return sha256(bytes);
    });
    if (!digest) return;
    defer(() => {
        try {
            const entry = fileURLToPath(new URL('../runtime/usage-replay-worker.js', import.meta.url));
            startNodeWorker(entry, [context.configDir, digest], process.cwd());
        } catch { /* An unclaimed request expires on its own. */ }
    });
}
