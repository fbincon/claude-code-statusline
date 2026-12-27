import { RENDER_IDLE_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { fileURLToPath } from 'node:url';
import { startNodeWorker } from '@fbincon/statusline-platform/node-worker';
import type { GitQuery } from '../runtime/git-display-snapshot.js';
import { TimerCadence } from '@fbincon/statusline-core/rendering/timer-cadence';
import { serveRenders } from '@fbincon/statusline-platform/windows-render-pipe';
import { isolatedRenderThread, loadRenderNative } from '@fbincon/statusline-platform/windows-render-thread';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { renderBinding } from './windows-main.js';

const [key, slot, ...extra] = process.argv.slice(2);
if (process.platform === 'win32' && process.arch === 'x64' && key && /^[a-f0-9]{64}$/u.test(key) &&
    slot && !extra.length && process.env.CLAUDECODE === '1' && process.env.CLAUDE_STATUSLINE_RENDER_WORKER !== '0') {
    try {
        if (isMainThread) {
            const git = fileURLToPath(new URL('../runtime/git-display-worker.js', import.meta.url));
            await isolatedRenderThread(new URL(import.meta.url), key, slot, args => startNodeWorker(git, args, process.cwd()));
        } else if (workerData?.role === 'collector') {
            // Each isolate owns its bindings. Check the private bytes again
            // and never load native code from the replaceable installation.
            loadRenderNative(workerData.folder, true);
            const { collectGitDisplay } = await import('../runtime/git-display-worker.js');
            const port = parentPort!;
            port.on('message', args => {
                if (args === null) return port.close();
                try { collectGitDisplay(args); }
                catch { /* A busy lock or stale ticket can be retried on a later frame. */ }
                port.postMessage('done');
            });
            port.postMessage('ready');
        } else {
            loadRenderNative(workerData);
            const { render, createRenderCache } = await import('./command.js');
            const cadence = new TimerCadence();
            const cache = await createRenderCache();
            const pending: Array<() => void> = [];
            const afterReply = (action: () => void) => { pending.push(action); };
            const launchGit = (directory: string, query: GitQuery, id: string) =>
                parentPort!.postMessage([directory, JSON.stringify(query), id]);
            let acknowledged = false;
            await serveRenders(key, RENDER_IDLE_MS, async request => {
                const input = request.subarray(32), binding = renderBinding(input);
                if (!binding || binding.key !== key || !binding.environment.equals(request.subarray(0, 32))) return null;
                cadence.begin();
                cache.sourceCache.begin();
                return Buffer.from('\x01' + await render(() => input, { ...cache, cadence, afterReply, launchGit }));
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
