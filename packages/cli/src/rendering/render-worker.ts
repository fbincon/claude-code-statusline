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
            const { render } = await import('./command.js');
            const cadence = new TimerCadence();
            await serveRenders(key, RENDER_IDLE_MS, async request => {
                const input = request.subarray(32), binding = renderBinding(input);
                if (!binding || binding.key !== key || !binding.environment.equals(request.subarray(0, 32))) return null;
                cadence.begin();
                return Buffer.from('\x01' + await render(() => input, { cadence }));
            }, () => {
                cadence.delivered();
                parentPort!.postMessage('delivered');
            });
        }
    } catch { /* The caller keeps its ordinary render path on any refusal. */ }
}
