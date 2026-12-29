import { join } from 'node:path';
import { validDiffCounts, validGitBranch, validGitResult } from '@fbincon/statusline-core/runtime/git';
import { object, string, type Data } from '@fbincon/statusline-core/runtime/values';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import { gitEnvironmentInputs } from '@fbincon/statusline-platform/git';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { assertRuntimeWritable, guardRuntimeArtifact, runtimeLockPath, runtimeLockRoot, runtimePath } from './artifact.js';
import type { RuntimeContext } from './context.js';
import { readDataJson } from './json-data.js';

export const GIT_DISPLAY_BYTES = 64 * 1024;

export interface GitQuery {
    cwd: string;
    status: boolean;
    diff: boolean;
    base: string | null;
    branchOnly?: true;
}

export interface GitSample {
    checked: number;
    headMarker?: string;
    status: Data | null;
    diff: Data | null;
}

interface Reservation {
    id: string;
    at: number;
}

export interface Snapshot {
    sample: GitSample | null;
    pending: Reservation | null;
}

export function gitSessionCacheFile(session: unknown, branchOnly = false): string {
    return (branchOnly ? 'branch-' : '') + sha256(string(session)) + '.json';
}

export function gitCacheEnvironmentKey(env: NodeJS.ProcessEnv = process.env): string {
    return sha256(JSON.stringify(gitEnvironmentInputs(env)));
}

export function gitCacheRoot(context: RuntimeContext, configDir?: string): string {
    // A configuration-root alias is part of the selected installation identity.
    return context.cacheRoot && context.cacheRoot !== context.configDir ? context.cacheRoot : configDir ?? resolvedPath(context.configDir);
}

export function gitCacheContext(context: RuntimeContext, root = gitCacheRoot(context)): RuntimeContext {
    return root === context.cacheRoot ? context : { ...context, configDir: root, cacheRoot: root };
}

export function gitCachePath(context: RuntimeContext, ...names: string[]): string {
    return runtimePath(gitCacheContext(context), 'git-cache', ...names);
}

export function gitSessionCachePath(context: RuntimeContext, session: unknown, branchOnly = false): string {
    return gitCachePath(context, gitSessionCacheFile(session, branchOnly));
}

export function gitCacheLock(context: RuntimeContext, name: string) {
    const selected = gitCacheContext(context);
    return { root: runtimeLockRoot(selected, 'git-cache'), path: runtimeLockPath(selected, 'git-cache', name) };
}

/** Keep the writer, pruner and explicit cleanup in the same 256 lock stripes. */
export function gitDisplayWriterLock(context: RuntimeContext, key: string): ReturnType<typeof gitCacheLock> {
    return gitCacheLock(context, 'display-' + key.slice(0, 2) + '.lock');
}

export function assertGitCacheWritable(context: RuntimeContext): void {
    assertRuntimeWritable(gitCacheContext(context), 'git-cache');
}

/** Keep case-sensitive worktrees and process-specific Git overrides separate.
 * No environment values, user input or session identities are written as keys. */
export function gitDisplayLocation(context: RuntimeContext, query: GitQuery, env = process.env) {
    // Diagnosis resolves the configured directory before looking up the renderer's sample.
    // Keep the same identity across a junction, including with a separate runtime root.
    const configDir = resolvedPath(context.configDir);
    const identity = [configDir, query.cwd, query.status, query.diff, query.base, gitEnvironmentInputs(env)];
    if (query.branchOnly) identity.push('branch');
    const key = sha256(JSON.stringify(identity));
    const root = gitCacheRoot(context, configDir);
    const selected = gitCacheContext(context, root);
    const directory = runtimePath(selected, 'git-cache');
    // Lock files are never removed under active readers. Limit the set to 256.
    let writer: ReturnType<typeof gitCacheLock> | undefined;
    const writerLock = () => writer ??= gitDisplayWriterLock(selected, key);
    return { root, sharedRoot: configDir, key, path: join(directory, 'display-' + key + '.json'),
        get lock() { return writerLock().path; }, get lockRoot() { return writerLock().root; } };
}
export type Location = ReturnType<typeof gitDisplayLocation>;

function timestamp(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function validSample(value: unknown, query: GitQuery): value is GitSample {
    if (!object(value) || !timestamp(value.checked)) return false;
    if (value.headMarker !== undefined && (typeof value.headMarker !== 'string' || !/^[a-f0-9]{64}$/u.test(value.headMarker))) return false;
    if (query.status ? !(query.branchOnly ? validGitBranch(value.status) : validGitResult(value.status)) : value.status !== null) return false;
    if (object(value.status) && typeof value.status.branch === 'string' && /[\p{Cc}\p{Cs}]/u.test(value.status.branch)) return false;
    return query.diff ? object(value.diff) && (value.diff.value === null || validDiffCounts(value.diff.value)) : value.diff === null;
}

function gitDisplaySnapshot(raw: unknown, key: string, query: GitQuery): Snapshot | null {
    if (!object(raw) || raw.version !== 1 || raw.key !== key) return null;
    const { sample, pending } = raw;
    if (sample !== null && !validSample(sample, query)) return null;
    if (pending === null) return { sample, pending };
    if (!object(pending) || typeof pending.id !== 'string' || !timestamp(pending.at)) return null;
    return { sample, pending: { id: pending.id, at: pending.at } };
}

export function readGitDisplay(location: Location, query: GitQuery, read?: (path: string) => Buffer | null): Snapshot | null {
    try {
        guardRuntimeArtifact(location.root, location.path, { sharedRoot: location.sharedRoot });
        const bytes = read ? read(location.path) : readPrivateState(location.path, GIT_DISPLAY_BYTES);
        if (!bytes || bytes.length > GIT_DISPLAY_BYTES) return null;
        const raw = readDataJson(decodeUtf8(bytes));
        return gitDisplaySnapshot(raw, location.key, query);
    } catch { return null; }
}
