/** Remove caller-owned files without the old Windows rmSync Unicode bug. */
import * as fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';

function remove(path: string, directory: boolean, guard?: TreeRemovalGuard): void {
    for (const delay of [10, 20, 40, 80, 160, null]) {
        try {
            if (guard) {
                const stat = fs.lstatSync(path, { bigint: true });
                guard(path, stat, true);
                if (stat.isDirectory() !== directory) throw new Error('Reviewed path changed type');
            }
            if (directory) fs.rmdirSync(path);
            else fs.unlinkSync(path);
            return;
        }
        catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === 'ENOENT') return;
            if (process.platform !== 'win32' || delay === null || !['EACCES', 'EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? '')) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
        }
    }
}

export type TreeRemovalGuard = (path: string, stat: fs.BigIntStats, removing: boolean) => void;

/** The caller supplies its own private/owned target. Links are removed, never traversed.
 * A reviewed caller can reject new members or a replaced path during removal. */
export function removeTree(path: string, guard?: TreeRemovalGuard): void {
    const root = resolve(path);
    if (dirname(root) === root) throw new Error('Cannot remove a filesystem root');
    const pending = [{ path: root, visited: false }];
    while (pending.length) {
        const entry = pending.pop()!;
        let stat: fs.Stats | fs.BigIntStats;
        try {
            if (guard) {
                const snapshot = fs.lstatSync(entry.path, { bigint: true });
                if (snapshot.isDirectory() && !entry.visited) guard(entry.path, snapshot, false);
                stat = snapshot;
            } else stat = fs.lstatSync(entry.path);
        }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
        if (!stat.isDirectory()) remove(entry.path, false, guard);
        else if (entry.visited) remove(entry.path, true, guard);
        else {
            pending.push({ ...entry, visited: true });
            for (const name of fs.readdirSync(entry.path)) pending.push({ path: join(entry.path, name), visited: false });
        }
    }
}
