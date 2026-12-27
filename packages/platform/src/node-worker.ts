import { spawn } from 'node:child_process';

/** A fixed internal entry and literal arguments. Never keep a host pipe open. */
export function startNodeWorker(entry: string, args: readonly string[], directory: string): number {
    const child = spawn(process.execPath, [entry, ...args], {
        cwd: directory, env: process.env, stdio: 'ignore', detached: true, windowsHide: true, shell: false,
    });
    child.on('error', () => { }); // Callers also bound the lifetime of an unclaimed request.
    child.unref();
    if (!child.pid) throw new Error('Node worker could not start');
    return child.pid;
}
