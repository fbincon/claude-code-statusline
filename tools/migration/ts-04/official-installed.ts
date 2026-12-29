import * as fs from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { agentRowCapabilities } from '@fbincon/statusline-core/integration/agent-row-capabilities';
import { claudeLaunch } from '@fbincon/statusline-platform/commands';
import { officialDriverBudget } from '../../acceptance/budgets.js';
import { sanitizeLog } from '../../acceptance/diagnostics.js';
import { installCandidate, officialEnvironment } from './package.js';

type DriverExit = Pick<SpawnSyncReturns<string>, 'status' | 'signal' | 'stdout' | 'stderr' | 'error'>;
const failureText = (error: unknown) => sanitizeLog(error instanceof Error ? error.message : String(error)).slice(-1000);
const step = (value: unknown): value is string => typeof value === 'string' && /^[a-z-]{1,64}$/u.test(value);

/** A successful exit and the final publication are both required. A partial
 * receipt explains where execution stopped, never a successful installation. */
export function officialDriverResult(exit: DriverExit, path: string, timeoutMs: number, elapsedMs: number) {
    let result: Record<string, unknown> | null = null;
    let receipt = 'missing';
    try {
        const value = JSON.parse(fs.readFileSync(path, 'utf8'));
        if (value && typeof value === 'object' && !Array.isArray(value)) result = value;
        const completed = (result?.layout_transition as { verified?: unknown } | undefined)?.verified;
        receipt = Array.isArray(completed) && completed.at(-1) === 'legacy-layout-restored' && Array.isArray(result?.installed_mods) ? 'complete'
            : Array.isArray(result?.verified) ? 'partial' : 'invalid';
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') receipt = 'unreadable';
    }
    if (!exit.error && exit.status === 0 && !exit.signal && receipt === 'complete')
        return { status: 'pass', result, error: null };
    const failure = {
        status: exit.status, signal: exit.signal, code: (exit.error as NodeJS.ErrnoException | undefined)?.code ?? null,
        message: exit.error ? failureText(exit.error) : null, elapsed_ms: Math.round(elapsedMs), timeout_ms: timeoutMs, receipt,
        active_step: step(result?.active_step) ? result.active_step : null,
        verified: Array.isArray(result?.verified) ? result.verified.filter(step).slice(0, 16) : [],
        output: sanitizeLog([exit.stderr, exit.stdout].filter(Boolean).join('\n')).slice(-4000),
    };
    return { status: 'fail', result: null, failure, error: JSON.stringify(failure) };
}

function main(path: string): void {
    fs.mkdirSync(dirname(path), { recursive: true });
    const report: Record<string, unknown> = {
        status: 'fail', host_system_utilities: process.platform === 'darwin' ? ['/usr/bin/security'] : [], result: null, error: null,
    };
    let candidate: ReturnType<typeof installCandidate> | undefined;
    let stage = 'install-candidate';
    try {
        candidate = installCandidate();
        report.source = candidate.packed.source;
        report.tarball_sha256 = candidate.packed.sha256;
        stage = 'host-version';
        const host = claudeLaunch(process.env.TS05_CLAUDE);
        const probe = spawnSync(host.executable, [...host.args, '--version'], { encoding: 'utf8', timeout: 10_000 });
        if (probe.error) throw probe.error;
        const text = probe.status === 0 ? probe.stdout.match(/\d+\.\d+\.\d+/u)?.[0] : undefined;
        const version = text?.split('.').map(Number);
        if (!version || version[0] !== 2 || version[1] !== 1 || version[2]! < 287)
            throw new Error('A fixed supported official host is required for this acceptance');
        stage = 'prepare-driver';
        const driver = join(candidate.temporary, 'official-driver.mjs');
        const request = join(candidate.temporary, 'request.json'), receipt = join(candidate.temporary, 'result.json');
        fs.copyFileSync(fileURLToPath(new URL('./test/installed-driver.js', import.meta.url)), driver);
        const restarts = agentRowCapabilities(version).mod &&
            candidate.packed.entries.includes('node_modules/@fbincon/statusline-cli/resources/statusline-agent-rows/resource-manifest.json');
        fs.writeFileSync(request, JSON.stringify({
            host, version, ...(restarts && { restartModule: new URL('./test/official-restart.js', import.meta.url).href }),
        }));
        // performance.now() accounts for this process's startup, fixture and host probe.
        const timeout = officialDriverBudget(restarts, performance.now());
        stage = 'installed-driver';
        const started = performance.now();
        const result = spawnSync(candidate.node, [driver, candidate.modules, 'official',
            join(candidate.temporary, 'official config 中文 &'), receipt, request], {
            cwd: candidate.directory, env: officialEnvironment(candidate), encoding: 'utf8', timeout, maxBuffer: 4 * 1024 * 1024,
        });
        Object.assign(report, officialDriverResult(result, receipt, timeout, performance.now() - started));
    } catch (error) {
        report.error = stage + ': ' + failureText(error);
    } finally {
        try { candidate?.cleanup(); }
        catch (error) {
            report.status = 'fail';
            report.cleanup_error = failureText(error);
            report.error ??= 'cleanup: ' + report.cleanup_error;
        }
        fs.writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
    }
    if (report.status !== 'pass') throw new Error('Installed official acceptance failed: ' + report.error);
    console.log(JSON.stringify({ status: report.status, ...report.result as object }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
    main(resolve(process.argv[2] ?? 'dist/validation/typescript-migration/ts-04/04-e/official-installed.json'));
