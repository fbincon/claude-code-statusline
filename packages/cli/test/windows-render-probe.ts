import { readFileSync } from 'node:fs';
import { requestRender } from '@fbincon/statusline-platform/windows-render-pipe';
import { isolatedRenderThread } from '@fbincon/statusline-platform/windows-render-thread';

// Keep synchronous pipe I/O out of the test event loop. The owner loads the
// staged addon in its workers only, just as the installed renderer does.
const [action, key, slot] = process.argv.slice(2);
if (action === 'request' && key) {
    const reply = requestRender(key, Buffer.from(readFileSync(0, 'utf8'), 'base64'), 1000);
    process.stdout.write(JSON.stringify(reply.state === 'ok' ?
        { state: reply.state, output: reply.output.toString('base64') } : reply));
} else if (action === 'owner' && key && slot) {
    let fallbacks = 0;
    await isolatedRenderThread(new URL('../src/rendering/render-worker.js', import.meta.url),
        key, slot, () => { fallbacks++; });
    process.stdout.write(JSON.stringify({ fallbacks }));
} else throw new Error('Invalid renderer probe');
