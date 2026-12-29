import { lstatSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const CHECK_INTERVAL_MS = 250;
const FALLBACK_INTERVAL_MS = 5000;

interface Clock {
    now(): number;
    sleep(ms: number): Promise<void>;
}

function fingerprint(path: string | undefined): string | null {
    if (!path) return null;
    try {
        const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
        return stat?.isFile() ? [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join(':') : null;
    } catch {
        // A missing or unreadable file cannot establish progress or failure.
        return null;
    }
}

/** File metadata only tells the historical journey when to query the actual
 * installed command again. Process exit may occur without another write. */
export function progressWaiter(recordPath: () => string, deadline: number,
    clock: Clock = { now: () => performance.now(), sleep: delay }): (confirmExit?: boolean) => Promise<void> {
    let path: string | undefined;
    try { path = recordPath(); } catch { /* Use bounded regular CLI queries if hints are unavailable. */ }
    let observed = fingerprint(path), first = true;
    return async (confirmExit = false) => {
        const limit = Math.min(deadline, clock.now() + (first || confirmExit ? CHECK_INTERVAL_MS : FALLBACK_INTERVAL_MS));
        first = false;
        for (let remaining = limit - clock.now(); remaining > 0; remaining = limit - clock.now()) {
            await clock.sleep(Math.min(CHECK_INTERVAL_MS, remaining));
            const current = fingerprint(path);
            if (current !== observed) {
                observed = current;
                return;
            }
        }
    };
}
