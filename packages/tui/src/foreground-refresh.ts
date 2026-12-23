import { ACTIVE_REFRESH_MS, MAX_REFRESH_BACKOFF_MS } from '@fbincon/statusline-core/editor/refresh-policy';
export { ACTIVE_REFRESH_MS, IDLE_REFRESH_MS, MAX_REFRESH_BACKOFF_MS } from '@fbincon/statusline-core/editor/refresh-policy';

export type RefreshReason = 'entry' | 'manual' | 'automatic';
export type RefreshResult = boolean | { changed: boolean; failed: true };
const CHANGE_COALESCE_MS = 250;

export interface RefreshTarget {
    owner: object;
    key: string;
    /** Milliseconds between successful reads. Null permits entry and manual reads only. */
    interval: number | null;
    /** User pause leaves immediate reads available. */
    paused?: boolean;
    /** A manual read can include extra data, such as the current UI language. */
    rereadOnManualJoin?: boolean;
    /** Individual pages may show an in-progress read without animating ordinary polling. */
    announceRead?(reason: RefreshReason): boolean;
    /** A visible page can ask for a debounced verification before its next periodic read. */
    subscribe?(hint: () => void): () => void;
    read(signal: AbortSignal, reason: RefreshReason): Promise<() => RefreshResult>;
    failed(error: unknown): boolean;
}

interface ChangeSubscription {
    due: number | null;
    close?: () => void;
}

const sameTarget = (a: RefreshTarget | null, b: RefreshTarget | null) =>
    a?.owner === b?.owner && a?.key === b?.key && Boolean(a?.paused) === Boolean(b?.paused);

/** Background work produces a snapshot. Only the terminal queue can apply it and redraw. */
export class ForegroundRefresh {
    private submit?: (apply: () => boolean) => void;
    private current: RefreshTarget | null = null;
    private readonly readKeys = new WeakMap<object, string>();
    private pending: { controller: AbortController; reason: RefreshReason; owner: object; announced: boolean } | null = null;
    private subscription: ChangeSubscription | null = null;
    private manualQueued = false;
    private lastRead: number | null = null;
    private retryDelay = 0;
    private closed = false;

    constructor(private readonly target: () => RefreshTarget | null,
        private readonly now: () => number = () => performance.now()) {}

    bind(submit: (apply: () => boolean) => void): void {
        if (!this.closed) this.submit = submit;
    }

    tick(): void { this.schedule(false); }
    immediate(): void { this.schedule(true); }
    isReading(owner: object): boolean {
        const pending = this.pending;
        return pending?.owner === owner && pending.announced && !pending.controller.signal.aborted;
    }

    invalidate(): void {
        const subscription = this.subscription;
        this.subscription = null;
        this.current = null;
        this.lastRead = null;
        this.retryDelay = 0;
        this.manualQueued = false;
        this.pending?.controller.abort();
        subscription?.close?.();
    }

    close(): void {
        this.closed = true;
        this.invalidate();
        this.pending = null;
        this.submit = undefined;
    }

    private schedule(manual: boolean): void {
        if (this.closed || !this.submit) return;
        const target = this.target();
        if (!sameTarget(this.current, target)) {
            this.invalidate();
            if (target && !target.paused && target.interval !== null) this.subscribe(target);
        }
        this.current = target;
        if (!target) return;
        if (this.pending) {
            if (manual && (this.pending.controller.signal.aborted ||
                this.pending.reason === 'automatic' && target.rereadOnManualJoin)) this.manualQueued = true;
            return;
        }
        const manualRead = manual || this.manualQueued;
        if (!manualRead && target.paused) return;
        // A resumed page gets a fresh snapshot without repeating its entry work.
        const entry = this.lastRead === null &&
            (target.interval === null || this.readKeys.get(target.owner) !== target.key);
        const reason = manualRead ? 'manual' : entry ? 'entry' : 'automatic';
        const now = this.now();
        const hinted = this.subscription?.due != null && now >= this.subscription.due;
        if (reason === 'automatic' && (target.interval === null || this.lastRead !== null &&
            now - this.lastRead < (this.retryDelay || (hinted ? 0 : target.interval)))) return;

        if (this.subscription && reason !== 'entry') this.subscription.due = null;
        this.manualQueued = false;
        const controller = new AbortController();
        const announced = target.announceRead?.(reason) ?? false;
        this.pending = { controller, reason, owner: target.owner, announced };
        if (announced) this.submit(() => this.isReading(target.owner));
        void this.read(target, controller.signal, reason, announced);
    }

    private subscribe(target: RefreshTarget): void {
        if (!target.subscribe) return;
        const subscription: ChangeSubscription = { due: null };
        this.subscription = subscription;
        try {
            subscription.close = target.subscribe(() => {
                if (this.subscription === subscription) subscription.due ??= this.now() + CHANGE_COALESCE_MS;
            });
        } catch { this.subscription = null; }
    }

    private async read(target: RefreshTarget, signal: AbortSignal, reason: RefreshReason, announced: boolean): Promise<void> {
        let apply: () => RefreshResult;
        try { apply = await target.read(signal, reason); }
        catch (error) { apply = () => { throw error; }; }
        if (signal.aborted || this.closed) {
            this.settled();
            return;
        }
        this.submit!(() => {
            try {
                if (this.closed || signal.aborted || !sameTarget(target, this.target())) return false;
                this.lastRead = this.now();
                this.readKeys.set(target.owner, target.key);
                try {
                    const result = apply();
                    if (typeof result === 'boolean') {
                        this.retryDelay = 0;
                        return result || announced;
                    }
                    this.backOff(target);
                    return result.changed || announced;
                } catch (error) {
                    this.backOff(target);
                    return target.failed(error) || announced;
                }
            } finally { this.settled(); }
        });
    }

    private backOff(target: RefreshTarget): void {
        this.retryDelay = Math.min(MAX_REFRESH_BACKOFF_MS, 2 * (this.retryDelay || target.interval || ACTIVE_REFRESH_MS));
    }

    private settled(): void {
        this.pending = null;
        // A foreground operation may have invalidated the page before it finished.
        // Only resume if a terminal observation has selected a target since then.
        if (this.current) this.tick();
    }
}
