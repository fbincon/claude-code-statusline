import { resolveMetrics, unavailable } from '@fbincon/statusline-core/runtime/live/snapshot';
import { loadRuntime } from '../../config/runtime-preferences.js';
import type { LiveStore } from './store.js';

interface FrameReads {
    preferences(): ReturnType<typeof loadRuntime> | null;
    state(session: string): ReturnType<LiveStore['load']>;
    history(session: string): ReturnType<LiveStore['history']>;
}

export function collectMetrics(store: LiveStore, session: unknown, prompt: unknown = null, nowMs = store.context.nowMs(),
    beforeRead?: () => void, frame?: FrameReads) {
    if (typeof session !== 'string' || !session)
        return unavailable('not_observed');
    try {
        const preferences = frame ? frame.preferences() : loadRuntime(store.context.configDir);
        if (!preferences) return unavailable('source_unavailable');
        const enabled = preferences.live_metrics;
        if (enabled)
            beforeRead?.();
        return resolveMetrics(enabled ? (frame ? frame.state(session) : store.load(session)) : null,
            enabled ? (frame ? frame.history(session) : store.history(session)) : null, prompt, nowMs, enabled, true);
    }
    catch {
        return unavailable('source_unavailable');
    }
}
