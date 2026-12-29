import { isAbsolute } from 'node:path';
import { lstatSync, type BigIntStats } from 'node:fs';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { object } from '@fbincon/statusline-core/config/validation';
import { WORKER_START_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { TURN_SCAN_VERSION, USAGE_SCAN_VERSION } from '@fbincon/statusline-core/runtime/usage';
import { fileIdentity } from '@fbincon/statusline-platform/files';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import {
    guardRuntimeArtifact, runtimeLockPath, runtimeLockRoot, USAGE_LEDGER_LOCK,
    type RuntimeRole,
} from '../runtime/artifact.js';
import type { RuntimeContext } from '../runtime/context.js';
import { GIT_DISPLAY_BYTES, gitCacheLock, gitDisplayWriterLock } from '../runtime/git-display-snapshot.js';
import { GIT_CACHE_MAINTENANCE_LOCK, gitCacheFile, gitCacheRecord, type GitCacheFile } from '../runtime/git-cache-entry.js';
import { USAGE_DISPLAY_BYTES, usageDisplayPath, usageDisplayScope, usageLedgerPath } from '../runtime/usage-display.js';
import { assertReplayDrained, REPLAY_QUEUE_FILE, ReplayStorageError } from '../runtime/usage-replay.js';

type LockTarget = { root: string; path: string };
export type RebuildableCache = { kind: 'git'; file: GitCacheFile } | { kind: 'usage-display' };
type CacheProof = {
    fingerprint: string;
    references: string[];
    reason: 'active_work' | 'unreadable' | 'unverified_cache' | null;
};

export function rebuildableCache(role: RuntimeRole, name: string): RebuildableCache | null {
    if (role === 'git-cache') {
        const file = gitCacheFile(name);
        if (file) return { kind: 'git', file };
    }
    if (role === 'usage' && /^render-[a-f0-9]{64}\.json$/u.test(name))
        return { kind: 'usage-display' };
    return null;
}

export function cacheLocks(context: RuntimeContext, cache: RebuildableCache): LockTarget[] {
    if (cache.kind === 'git') {
        const maintenance = gitCacheLock(context, GIT_CACHE_MAINTENANCE_LOCK);
        return cache.file.kind === 'display'
            ? [gitDisplayWriterLock(context, cache.file.key), maintenance]
            : [maintenance];
    }
    // Replay publication uses the ledger lock. Queue updates nest inside it.
    const root = runtimeLockRoot(context, 'usage');
    return [USAGE_LEDGER_LOCK, REPLAY_QUEUE_FILE + '.lock'].map(name => ({
        root, path: runtimeLockPath(context, 'usage', name),
    }));
}

function timestamp(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validUsageProjection(raw: unknown, context: RuntimeContext, path: string): boolean {
    return object(raw) &&
        Object.keys(raw).sort().join(',') === 'accounting,checked,files,lifecycle,path,scope,session,tokens,turn,usage,version' &&
        raw.version === 1 && raw.turn === TURN_SCAN_VERSION && raw.tokens === USAGE_SCAN_VERSION &&
        raw.scope === usageDisplayScope(context) && typeof raw.session === 'string' &&
        usageDisplayPath(context, raw.session) === path && typeof raw.path === 'string' && isAbsolute(raw.path) &&
        typeof raw.accounting === 'boolean' && timestamp(raw.checked) &&
        (raw.lifecycle === null || object(raw.lifecycle)) && (raw.usage === null || object(raw.usage)) &&
        Array.isArray(raw.files) && raw.files.length !== 0 && raw.files.every(row =>
            Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && isAbsolute(row[0]) &&
            (row[1] === null || typeof row[1] === 'string'));
}

function fileStamp(path: string, stat: BigIntStats): string {
    const { dev, ino } = fileIdentity(path, stat);
    return [dev, ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size, stat.mode, stat.nlink, stat.uid].join('/');
}

/** Read only a bounded cache envelope. No data inside it selects an input
 * path, writer lock or eviction target. */
export function cacheProof(context: RuntimeContext, cache: RebuildableCache, root: string, path: string,
    directory: string, stat: BigIntStats): CacheProof {
    guardRuntimeArtifact(root, path, { sharedRoot: context.configDir });
    const before = fileStamp(path, stat);
    const maximum = cache.kind === 'usage-display' ? USAGE_DISPLAY_BYTES :
        cache.file.kind === 'display' ? GIT_DISPLAY_BYTES : FILE_RULES['git-cache'].maxBytes;
    const bytes = readPrivateState(path, maximum);
    guardRuntimeArtifact(root, path, { sharedRoot: context.configDir });
    if (before !== fileStamp(path, lstatSync(path, { bigint: true })))
        throw new Error('Cache changed during review');
    const fingerprint = revision([before, sha256(bytes)]);
    if (cache.kind === 'git') {
        const record = gitCacheRecord(cache.file, bytes);
        if (!record)
            return { fingerprint, references: [], reason: 'unverified_cache' };
        if (record.pending && context.nowMs() - record.pending.at < WORKER_START_MS)
            return { fingerprint, references: [record.pending.id], reason: 'active_work' };
        return { fingerprint, references: [], reason: null };
    }
    let raw: unknown;
    try { raw = decodeRecord(decodeUtf8(bytes)); }
    catch { return { fingerprint, references: [], reason: 'unverified_cache' }; }
    if (!validUsageProjection(raw, context, path))
        return { fingerprint, references: [], reason: 'unverified_cache' };
    try {
        assertReplayDrained(root, directory, context.configDir, context.nowMs());
    } catch (error) {
        return {
            fingerprint, references: error instanceof ReplayStorageError ? [error.path] : [],
            reason: error instanceof ReplayStorageError && error.reason === 'active' ? 'active_work' : 'unreadable',
        };
    }
    return { fingerprint, references: [usageLedgerPath(context)], reason: null };
}
