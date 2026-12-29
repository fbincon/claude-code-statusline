import { isAbsolute } from 'node:path';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { readJson } from '@fbincon/statusline-core/json-read';
import { GIT_CACHE_VERSION, validDiffCounts, validGitBranch, validGitResult } from '@fbincon/statusline-core/runtime/git';
import { int, object } from '@fbincon/statusline-core/runtime/values';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { validSample } from './git-display-snapshot.js';

export const GIT_CACHE_MAINTENANCE_LOCK = '.display-pruned.lock';
export type GitCacheFile = {
    kind: 'display' | 'diff' | 'branch' | 'status';
    key: string;
};

/** Recognize the current and historical names. A name alone cannot authorize a deletion. */
export function gitCacheFile(name: string): GitCacheFile | null {
    const match = /^(?:(display|diff|branch)-)?([a-f0-9]{64})\.json$/u.exec(name);
    return match ? { kind: (match[1] ?? 'status') as GitCacheFile['kind'], key: match[2]! } : null;
}

type Pending = { id: string; at: number };
type RecordEvidence = { pending: Pending | null };

function validPending(value: unknown): value is Pending {
    return object(value) && Object.keys(value).sort().join(',') === 'at,id' &&
        typeof value.id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value.id) &&
        typeof value.at === 'number' && Number.isSafeInteger(value.at) && value.at >= 0;
}

function displayEvidence(raw: unknown, key: string): RecordEvidence | null {
    if (!object(raw) || Object.keys(raw).sort().join(',') !== 'key,pending,sample,version' ||
        raw.version !== 1 || raw.key !== key)
        return null;
    const { sample, pending } = raw;
    if (sample !== null) {
        if (!object(sample) || !validSample(sample, {
            cwd: '', status: sample.status !== null, diff: sample.diff !== null, base: null,
            branchOnly: object(sample.status) && sample.status.kind === 'branch' ? true : undefined,
        })) return null;
    }
    return pending === null || validPending(pending) ? { pending } : null;
}

/** Verify the envelope without reading the repository named in it. Version 2
 * session samples from Python and version 3 TypeScript samples remain known. */
export function gitCacheRecord(file: GitCacheFile, bytes: Buffer): RecordEvidence | null {
    try {
        const text = decodeUtf8(bytes);
        if (file.kind === 'display') return displayEvidence(decodeRecord(text), file.key);
        const raw = readJson(text, {
            duplicate() { throw new Error('Duplicate Git cache field'); },
            constant() { throw new Error('Invalid Git cache number'); },
        });
        if (file.kind === 'diff') return validDiffCounts(raw) ? { pending: null } : null;
        if (!object(raw) || typeof raw.cwd !== 'string' || !isAbsolute(raw.cwd) || raw.cwd.includes('\0') ||
            (int(raw.checked_ns) ?? -1n) < 0n)
            return null;
        const version = int(raw.version), keys = Object.keys(raw).sort().join(',');
        if (file.kind === 'branch')
            return version === BigInt(GIT_CACHE_VERSION) && keys === 'checked_ns,cwd,environment,value,version' &&
                typeof raw.environment === 'string' && /^[a-f0-9]{64}$/u.test(raw.environment) && validGitBranch(raw.value)
                ? { pending: null } : null;
        return (version === 2n || version === BigInt(GIT_CACHE_VERSION)) && keys === 'checked_ns,cwd,value,version' &&
            validGitResult(raw.value) ? { pending: null } : null;
    } catch { return null; }
}
