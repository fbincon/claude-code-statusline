/** Refresh policy for scheduled main-line renders. This does not change the
 * host's settings, the synchronous Git cache, or any observation's authority. */
export const FAST_REFRESH_SECONDS = 5;
export const PERIODIC_HOSTS = ['win32', 'linux', 'darwin'] as const;
export const GIT_REFRESH_MS = 3000;
export const GIT_DISPLAY_MAX_AGE_MS = 8000;
export const SOURCE_CHECKOUT_MS = 180;
export const FRAME_SCAN_BYTES = 1024n * 1024n;
export const WORKER_START_MS = 3000;
export const ACTIVE_END_GRACE_MS = 2000;
// Leave time for the slowest supported periodic callback to reach the pipe.
export const RENDER_IDLE_MS = FAST_REFRESH_SECONDS * 1000 + 2000;
export const RENDER_WATCHDOG_MS = 10000;
export const RENDER_REPLY_MS = 320;

export function recent(at: number | undefined, now: number, interval: number): boolean {
    return at !== undefined && now >= at && now - at < interval;
}
