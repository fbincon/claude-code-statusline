export { startNodeWorker as startReviewWorker } from './node-worker.js';

/** Keep cancellation inside the native request budget; never infer exit from a signal. */
export function waitReviewExit(stopped: () => boolean, timeoutMs = 10000): boolean {
    const deadline = Date.now() + timeoutMs;
    const wait = new Int32Array(new SharedArrayBuffer(4));
    while (!stopped()) {
        if (Date.now() >= deadline) return false;
        Atomics.wait(wait, 0, 0, 25);
    }
    return true;
}
