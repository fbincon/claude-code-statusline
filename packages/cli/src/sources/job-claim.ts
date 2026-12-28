import { lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { object } from '@fbincon/statusline-core/config/validation';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { atomicWrite, durableUnlink, ownedByCurrentUser } from '@fbincon/statusline-platform/files';
import { processAlive, processToken } from '@fbincon/statusline-platform/processes';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { safeTarget } from '../integration/paths.js';
import { assertSourceStateWritable } from './storage.js';

const OWNER_FILE = 'owner.json';
const OWNER_LIMIT = 2048;

/** Caller holds the configuration lock until the claim and its identity are durable. */
export function claimSourceJob(configDir: string, jobPath: string, id: string): (() => void) | null {
    const claim = jobPath + '.claim', owner = join(claim, OWNER_FILE);
    assertSourceStateWritable(configDir, jobPath);
    safeTarget(configDir, owner);
    const pid = process.pid, token = processToken(pid);
    if (!token) throw new Error('Cannot verify the source worker identity');
    try {
        mkdirSync(claim, { mode: 0o700 });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
        throw error;
    }
    const bytes = Buffer.from(JSON.stringify({ schema_version: 1, id, pid, token }) + '\n');
    try {
        atomicWrite(owner, bytes);
    } catch (error) {
        try { rmdirSync(claim); } catch { /* Retain an uncertain publication for inspection. */ }
        throw error;
    }
    return () => {
        safeTarget(configDir, owner);
        const current = readOwnedFile(owner, OWNER_LIMIT, 'private');
        if (current?.equals(bytes)) {
            durableUnlink(owner);
            rmdirSync(claim);
        }
    };
}

/** Old claims lack an identity. Their age cannot prove that the worker exited. */
export function assertSourceClaimStopped(configDir: string, claim: string, id: string): void {
    const path = join(claim, OWNER_FILE);
    safeTarget(configDir, path);
    const stat = lstatSync(claim, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isDirectory() || !ownedByCurrentUser(stat))
        throw new Error('Unverifiable source worker claim: ' + claim);
    const bytes = readOwnedFile(path, OWNER_LIMIT, 'private');
    const value = bytes === null ? null : decodeRecord(decodeUtf8(bytes));
    if (!object(value) || Object.keys(value).sort().join(',') !== 'id,pid,schema_version,token' ||
        value.schema_version !== 1 || value.id !== id || typeof value.pid !== 'number' ||
        !Number.isSafeInteger(value.pid) || value.pid <= 0 || typeof value.token !== 'string' ||
        !value.token || value.token.length > 128 || processAlive(value.pid, value.token) !== false)
        throw new Error('Source worker has no confirmed exit: ' + claim);
}
