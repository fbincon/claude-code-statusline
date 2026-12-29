import { lstatSync, opendirSync } from 'node:fs';
import { join } from 'node:path';
import { guardArtifactPath } from './file-access.js';
import { isLinkOrReparse, ownedByCurrentUser } from './files.js';

const ENTRY_LIMIT = 32768;

export interface StorageFootprint {
    bytes: number | null;
    createdAt: string | null;
    entries: number;
}

/** An inventory can share a directory traversal limit across many trees. */
export interface StorageFootprintBudget {
    entries: number;
}

/** Inspect logical file bytes without opening contents or following links.
 * The inventory can report unknown sizes without claiming a partial tree size. */
export function storageFootprint(root: string, path: string, budget?: StorageFootprintBudget): StorageFootprint | null {
    let createdAt: string | null = null;
    let entries = 0;
    const unknown = () => ({ bytes: null, createdAt, entries });
    const reserve = () => {
        if (entries >= ENTRY_LIMIT || (budget?.entries ?? 1) <= 0) return false;
        entries++;
        if (budget) budget.entries--;
        return true;
    };
    try {
        if (!reserve()) return unknown();
        guardArtifactPath(root, path);
        const first = lstatSync(path, { bigint: true, throwIfNoEntry: false });
        if (!first) return null;
        const timestamp = first.birthtimeMs > 0n ? first.birthtime : first.mtime;
        if (Number.isFinite(timestamp.getTime())) createdAt = timestamp.toISOString();
        let bytes = 0;
        const pending = [path];
        while (pending.length) {
            const current = pending.pop()!;
            guardArtifactPath(root, current);
            const stat = lstatSync(current, { bigint: true });
            if (!ownedByCurrentUser(stat) || isLinkOrReparse(current, stat))
                return unknown();
            if (stat.isFile() && stat.nlink === 1n) {
                bytes += Number(stat.size);
                if (!Number.isSafeInteger(bytes)) return unknown();
            } else if (stat.isDirectory()) {
                const directory = opendirSync(current);
                try {
                    for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
                        if (!reserve()) return unknown();
                        pending.push(join(current, entry.name));
                    }
                } finally {
                    directory.closeSync();
                }
            } else return unknown();
        }
        return { bytes, createdAt, entries };
    } catch {
        return unknown();
    }
}
