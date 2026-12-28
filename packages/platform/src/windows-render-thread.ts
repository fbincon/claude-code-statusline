import { createRequire } from 'node:module';
import { Worker, isMainThread } from 'node:worker_threads';
import { dirname, join } from 'node:path';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { RENDER_WATCHDOG_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { initializeRenderNative } from './native.js';
import { readLimitedInput } from './input.js';
import { removeTree } from './remove-tree.js';
import { sha256 } from './hash.js';
import { renderSlot } from './windows-render-slot.js';
import { RenderCollector } from './windows-render-collector.js';

const require = createRequire(import.meta.url);
const libraries = {
    'koffi': ['package.json', 'index.cjs', 'src/koffi/index.cjs', 'src/koffi/src/static.cjs'],
    '@koromix/koffi-win32-x64': ['package.json', 'index.js', 'win32_x64/koffi.node'],
};

function bounded(path: string): Buffer {
    const stat = lstatSync(path), limit = 4 * 1024 * 1024;
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid native render dependency');
    const fd = openSync(path, 'r');
    try {
        const opened = fstatSync(fd);
        if (!opened.isFile() || opened.size !== stat.size || opened.ino !== stat.ino) throw new Error('Changed native render file');
        const bytes = readLimitedInput(limit, fd, stat.size);
        if (bytes.length !== stat.size) throw new Error('Incomplete native render file');
        return bytes;
    } finally { closeSync(fd); }
}

/** Keep the long-lived native mapping outside the npm tree. Copy only the
 * pinned CommonJS loader and one Windows addon. Never reuse a prior copy. */
function copyNative(folder: string, reuse: boolean): void {
    const root = dirname(dirname(require.resolve('koffi')));
    let inventory: Record<string, string> | undefined;
    try {
        inventory = JSON.parse(bounded(join(root, '..', 'candidate.json')).toString('utf8')).files;
        if (!inventory || typeof inventory !== 'object') throw new Error('Missing package inventory');
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    for (const [module, paths] of Object.entries(libraries)) {
        for (const path of paths) {
            const from = join(root, module, path), to = join(folder, 'node_modules', module, path);
            const original = bounded(from);
            if (inventory && inventory['node_modules/' + module + '/' + path] !== sha256(original))
                throw new Error('Changed native render dependency');
            if (!reuse) {
                mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
                // Inherit the staging directory's protected permissions.
                writeFileSync(to, original, { flag: 'wx', mode: 0o600 });
            }
            if (!bounded(to).equals(original)) throw new Error('Invalid native render copy');
        }
    }
}

export function loadRenderNative(folder: string, reuse = false): void {
    if (isMainThread || process.platform !== 'win32') throw new Error('A Windows render thread is required');
    copyNative(folder, reuse);
    initializeRenderNative(require(join(folder, 'node_modules', 'koffi')));
}

/** Windows releases the mapped addon when the thread exits. The owner can
 * then remove its own temporary directory without racing the package manager. */
export async function isolatedRenderThread(entry: URL, key: string, slot: string, fallback: (args: string[]) => void): Promise<void> {
    if (!isMainThread || process.platform !== 'win32' || !/^[a-f0-9]{64}$/u.test(key)) return;
    const folder = renderSlot(key, slot), before = lstatSync(folder, { bigint: true });
    if (!before.isDirectory() || realpathSync.native(folder) !== folder || readdirSync(folder).length) return;
    try {
        const thread = new Worker(entry, { argv: [key, slot], workerData: folder });
        const retire = () => { void thread.terminate(); };
        const collector = new RenderCollector(
            () => new Worker(entry, { argv: [key, slot], workerData: { folder, role: 'collector' } }), fallback, retire);
        await new Promise<void>(resolve => {
            // The owner remains responsive when a synchronous read on the
            // rendering thread stalls. Only accepted exchanges renew the lease.
            const watchdog = setTimeout(retire, RENDER_WATCHDOG_MS);
            thread.on('message', message => {
                if (message === 'delivered') watchdog.refresh();
                else if (Array.isArray(message) && message.length === 3 && message.every(arg => typeof arg === 'string'))
                    collector.start(message);
            });
            thread.on('error', () => { /* Wait for exit before removing a mapped addon. */ });
            thread.once('exit', () => { clearTimeout(watchdog); resolve(); });
        });
        // Both isolates can map the verified copy until their exit events.
        await collector.close();
    } finally {
        const after = lstatSync(folder, { bigint: true });
        if (after.isDirectory() && after.dev === before.dev && after.ino === before.ino) removeTree(folder);
    }
}
