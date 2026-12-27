import { Worker } from 'node:worker_threads';
import { RENDER_IDLE_MS, RENDER_WATCHDOG_MS, WORKER_START_MS } from '@fbincon/statusline-core/runtime/render-refresh';

type Phase = 'empty' | 'starting' | 'running' | 'idle' | 'stopping' | 'disabled';

/** Own at most one synchronous collector beside the pipe listener. The
 * listener spends most of its time inside ConnectNamedPipe, so its owner
 * supervises the fixed collector entry and hands off reserved work. */
export class RenderCollector {
    private thread?: Worker;
    private phase: Phase = 'empty';
    private exited: Promise<void> = Promise.resolve();
    private closed = false;
    private timer?: NodeJS.Timeout;

    constructor(private readonly create: () => Worker, private readonly fallback: (args: string[]) => void,
        private readonly retire: () => void, private readonly idleMs = RENDER_IDLE_MS,
        private readonly startupMs = WORKER_START_MS) {}

    private detached(args: string[]): void {
        try { this.fallback(args); } catch { /* An unclaimed reservation expires. */ }
    }

    private watchdog(thread: Worker): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { void thread.terminate(); }, RENDER_WATCHDOG_MS);
    }

    private stop(thread: Worker): void {
        this.phase = 'stopping';
        this.watchdog(thread);
        thread.postMessage(null);
    }

    private submit(thread: Worker, args: string[]): void {
        this.phase = 'running';
        this.watchdog(thread);
        thread.postMessage(args);
    }

    start(args: string[]): void {
        if (this.closed) return;
        if (this.phase === 'idle' && this.thread) return this.submit(this.thread, args);
        if (this.phase !== 'empty') return this.detached(args);
        let thread: Worker;
        try { thread = this.thread = this.create(); }
        catch {
            this.phase = 'disabled';
            return this.detached(args);
        }
        this.phase = 'starting';
        // The reservation expires before the normal collection watchdog.
        // A late readiness message cannot hand it off or launch a fallback.
        const expires = performance.now() + this.startupMs;
        this.timer = setTimeout(() => {
            this.phase = 'disabled';
            void thread.terminate();
        }, this.startupMs);
        this.exited = new Promise<void>(resolve => {
            thread.once('exit', () => {
                clearTimeout(this.timer);
                // Only the first request can still be waiting for the
                // handshake. Never retry a job after handing it to a worker.
                if (this.phase === 'starting' && !this.closed && performance.now() < expires) this.detached(args);
                else if (this.phase === 'running') this.retire();
                this.phase = this.phase === 'stopping' ? 'empty' : 'disabled';
                this.thread = undefined;
                resolve();
            });
        });
        thread.on('error', () => { /* Wait for exit and the handoff state. */ });
        thread.on('message', message => {
            if (message === 'ready' && this.phase === 'starting') {
                if (performance.now() < expires) this.submit(thread, args);
                else this.stop(thread);
            } else if (message === 'done' && this.phase === 'running') {
                this.phase = 'idle';
                clearTimeout(this.timer);
                if (this.closed) this.stop(thread);
                else this.timer = setTimeout(() => this.stop(thread), this.idleMs);
            }
        });
    }

    async close(): Promise<void> {
        this.closed = true;
        if (this.thread && this.phase === 'starting') {
            this.phase = 'stopping';
            clearTimeout(this.timer);
            void this.thread.terminate();
        } else if (this.thread && this.phase === 'idle') this.stop(this.thread);
        await this.exited;
    }
}
