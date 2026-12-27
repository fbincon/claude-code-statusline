import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RENDER_IDLE_MS, RENDER_REPLY_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { startNodeWorker } from '@fbincon/statusline-platform/node-worker';
import { PIPE_LIMIT, requestRender } from '@fbincon/statusline-platform/windows-render-pipe';
import { launchInRenderSlot } from '@fbincon/statusline-platform/windows-render-slot';
import { configDirectory } from './config-directory.js';

const command = new URL('command.js', import.meta.url);
const worker = fileURLToPath(new URL('render-worker.js', import.meta.url));
const gitWorker = new URL('../runtime/git-display-worker.js', import.meta.url);
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest();

function identity(file: URL | string) {
    const stat = statSync(file, { bigint: true });
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs].map(String);
}

/** The public pipe name is an opaque session and installation identity.
 * The complete environment comparison stays inside the verified local pipe.
 * No environment variables are set from a client request. */
export function renderBinding(input: Buffer, env = process.env, cwd = process.cwd()) {
    if (!input.length || input.length + 32 > PIPE_LIMIT || env.CLAUDECODE !== '1') return null;
    try {
        const data = JSON.parse(input.toString('utf8').replace(/^\uFEFF/u, ''));
        if (typeof data?.version !== 'string' || typeof data.session_id !== 'string' ||
            !data.session_id || data.session_id.length > 256) return null;
        const directory = configDirectory(env.CLAUDE_CONFIG_DIR ?? '~/.claude');
        const key = digest([command.href, identity(command), identity(worker), identity(gitWorker), process.execPath, process.version, cwd,
            directory, identity(join(directory, 'settings.json')), data.session_id, env.COLUMNS, env.LINES]).toString('hex');
        const environment = digest(Object.keys(env).sort().map(name => [name, env[name]]));
        return { key, environment };
    } catch { return null; }
}

/** The first invocation always renders directly. A missing listener is the
 * only reason to start one. A busy listener never queues another process. */
export async function windowsMain(input: Buffer, stdout: (output: string) => void): Promise<void> {
    const binding = renderBinding(input);
    let missing = false, snapshotsOnly = false;
    if (binding) {
        const reply = requestRender(binding.key, Buffer.concat([binding.environment, input]), RENDER_REPLY_MS);
        if (reply.state === 'ok' && reply.output[0] === 1) {
            stdout(reply.output.toString('utf8', 1));
            return;
        }
        missing = reply.state === 'missing';
        snapshotsOnly = reply.state === 'busy';
    }
    const { render } = await import('./command.js');
    let periodic = false;
    const text = await render(() => input, { snapshotsOnly }, false, process.env.COLUMNS, () => { periodic = true; });
    stdout(text);
    if (periodic && missing && binding) {
        try { launchInRenderSlot(binding.key, RENDER_IDLE_MS, slot => startNodeWorker(worker, [binding.key, slot], process.cwd())); }
        catch { /* The one-shot frame is already complete. */ }
    }
}
