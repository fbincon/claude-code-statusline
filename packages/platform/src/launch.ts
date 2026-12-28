import { spawn } from 'node:child_process';
import type { LaunchSpec } from '@fbincon/statusline-core/integration/binding';
export { binding } from '@fbincon/statusline-core/integration/binding';
export type { LaunchSpec } from '@fbincon/statusline-core/integration/binding';

export interface ProcessResult { code: number | null; stdout: string; stderr: string; timedOut: boolean }

export function nodeBinding(entry: string): LaunchSpec { return { executable: process.execPath, args: [entry] }; }
/** Forward an interactive command through the verified entry without changing
 * its argument boundaries or replacing the caller's terminal streams. */
export function runInherited(spec: LaunchSpec, args: readonly string[], env = process.env): Promise<number> {
    return new Promise((resolve, reject) => {
        const child = spawn(spec.executable, [...spec.args, ...args], { env, stdio: 'inherit', shell: false, windowsHide: true });
        const stop = () => child.kill('SIGTERM');
        const interrupt = () => child.kill('SIGINT');
        const resize = () => child.kill('SIGWINCH');
        process.on('SIGTERM', stop);
        process.on('SIGINT', interrupt);
        if (process.platform !== 'win32') process.on('SIGWINCH', resize);
        const cleanup = () => {
            process.off('SIGTERM', stop);
            process.off('SIGINT', interrupt);
            process.off('SIGWINCH', resize);
        };
        child.once('error', error => { cleanup(); reject(error); });
        child.once('exit', (code, signal) => { cleanup(); resolve(code ?? (signal === 'SIGINT' ? 130 : 2)); });
    });
}

/** Execute argv without a shell; callers explicitly supply environment and cwd when isolated. */
export function run(spec: LaunchSpec, args: readonly string[], input = '', timeoutMs = 30_000,
  env: NodeJS.ProcessEnv = process.env, cwd?: string): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.executable, [...spec.args, ...args], { env, cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
    child.stdin.on('error', error => { if ((error as NodeJS.ErrnoException).code !== 'EPIPE') reject(error); });
    child.stdin.end(input, 'utf8');
  });
}
