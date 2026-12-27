import { Worker } from 'node:worker_threads';
import { RENDER_WATCHDOG_MS } from '@fbincon/statusline-core/runtime/render-refresh';

/** Own at most one synchronous collector beside the pipe listener. The
 * listener itself spends most of its time inside ConnectNamedPipe and cannot
 * supervise another thread. No work or executable path comes from the pipe. */
export class RenderCollector {
    private thread?: Worker;
    private exited: Promise<void> = Promise.resolve();
    private pending?: string[];
    private busy = false;
    private ready = false;
    private closed = false;
    private timer?: NodeJS.Timeout;

    constructor(private readonly create: () => Worker, private readonly fallback: (args: string[]) => void,
        private readonly retire: () => void) {}

    private detached(args: string[]): void {
        try { this.fallback(args); } catch { /* An unclaimed reservation expires. */ }
    }

    start(args: string[]): void {
        if (this.closed || this.busy) return this.detached(args);
        this.busy = true;
        this.pending = args;
        try {
            if (!this.thread) {
                const thread = this.thread = this.create();
                this.exited = new Promise<void>(resolve => {
                    thread.once('exit', () => {
                        this.closed = true;
                        clearTimeout(this.timer);
                        // Before handoff, a single-shot child can take this
                        // reservation. Never duplicate work after handoff.
                        if (this.pending) this.detached(this.pending);
                        else if (this.busy) this.retire();
                        this.pending = undefined;
                        this.thread = undefined;
                        resolve();
                    });
                });
                thread.on('error', () => { /* Wait for exit and the handoff state. */ });
                thread.on('message', message => {
                    if (message === 'ready' && !this.ready) {
                        this.ready = true;
                        this.send();
                    } else if (message === 'done' && this.ready && !this.pending) {
                        this.busy = false;
                        clearTimeout(this.timer);
                        if (this.closed) thread.postMessage(null);
                    }
                });
            }
            this.timer = setTimeout(() => { void this.thread?.terminate(); }, RENDER_WATCHDOG_MS);
            if (this.ready) this.send();
        } catch {
            this.closed = true;
            if (this.pending) this.detached(this.pending);
            this.pending = undefined;
            this.busy = false;
        }
    }

    private send(): void {
        if (this.thread && this.pending) {
            this.thread.postMessage(this.pending);
            this.pending = undefined;
        }
    }

    async close(): Promise<void> {
        this.closed = true;
        if (!this.busy) this.thread?.postMessage(null);
        await this.exited;
    }
}
