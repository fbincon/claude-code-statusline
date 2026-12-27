import { RENDER_IDLE_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { TimerCadence } from '@fbincon/statusline-core/rendering/timer-cadence';
import { serveRenders } from '@fbincon/statusline-platform/windows-render-pipe';
import { isolatedRenderThread, loadRenderNative } from '@fbincon/statusline-platform/windows-render-thread';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { renderBinding } from './windows-main.js';

const [key, slot, ...extra] = process.argv.slice(2);
if (process.platform === 'win32' && process.arch === 'x64' && key && /^[a-f0-9]{64}$/u.test(key) &&
    slot && !extra.length && process.env.CLAUDECODE === '1' && process.env.CLAUDE_STATUSLINE_RENDER_WORKER !== '0') {
    try {
        if (isMainThread) await isolatedRenderThread(new URL(import.meta.url), key, slot);
        else {
            loadRenderNative(workerData);
            const { render, createRenderCache } = await import('./command.js');
            const cadence = new TimerCadence();
            const cache = await createRenderCache();
            const pending: Array<() => void> = [];
            const afterReply = (action: () => void) => { pending.push(action); };
            let acknowledged = false;
            await serveRenders(key, RENDER_IDLE_MS, async request => {
                const input = request.subarray(32), binding = renderBinding(input);
                if (!binding || binding.key !== key || !binding.environment.equals(request.subarray(0, 32))) return null;
                cadence.begin();
                cache.sourceCache.begin();
                return Buffer.from('\x01' + await render(() => input, { ...cache, cadence, afterReply }));
            }, () => {
                cadence.delivered();
                acknowledged = true;
                parentPort!.postMessage('delivered');
            }, () => {
                // A cancelled client cannot renew the lease. Still complete
                // any reserved work before serving the next request.
                for (const action of pending.splice(0)) {
                    try { action(); } catch { /* A later callback can retry. */ }
                }
                if (acknowledged) {
                    acknowledged = false;
                    cache.sourceCache.delivered();
                }
            });
        }
    } catch { /* The caller keeps its ordinary render path on any refusal. */ }
}
