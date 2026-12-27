import { spawn } from 'node:child_process';
import { CommandTimeout, runCommand, type CommandRunner } from './command.js';
import { nativeFunction } from './native.js';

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

/** For the detached, single-use Git collector only. A timeout has to
 * stop a wedged Git even if it ignores SIGTERM. Close the publication lock
 * and finish the transaction before reaping any remaining filter processes.
 * Never signal an inherited process group or a previously observed PID. */
export function withWorkerCommands<T>(work: (run: CommandRunner) => T): T {
    if (process.platform !== 'linux' && process.platform !== 'darwin') return work(runCommand);
    let timedOut = false;
    try {
        return work((spec, options) => {
            try { return runCommand(spec, { ...options, killSignal: 'SIGKILL' }); }
            catch (error) {
                if (error instanceof CommandTimeout) timedOut = true;
                throw error;
            }
        });
    } finally {
        if (timedOut && process.pid > 1) {
            const lib = process.platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6';
            if (nativeFunction(lib, 'int getsid(int pid)')(0) === process.pid &&
                nativeFunction(lib, 'int getpgrp(void)')() === process.pid)
                process.kill(-process.pid, 'SIGKILL');
        }
    }
}
