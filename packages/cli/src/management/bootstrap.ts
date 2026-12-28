import * as fs from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { productIdentity, productRoot } from '@fbincon/statusline-platform/npm';
import { copyPackage } from '@fbincon/statusline-platform/package-copy';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { VERSION } from '@fbincon/statusline-core/release';
import { nonBlankPath } from '@fbincon/statusline-core/integration/binding';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { managementOptions } from './arguments.js';
import { configDirectoryArgument } from '../config/arguments.js';
import { expandUser, resolvedPath } from '@fbincon/statusline-platform/commands';

const directoryOverrides = ['CLAUDE_CONFIG_DIR', 'CLAUDE_STATUSLINE_RUNTIME_DIR', 'CLAUDE_STATUSLINE_SESSIONS_DIR'] as const;

/** Resolve user paths before moving the executor's working directory. */
export function managementPaths(argv: readonly string[], environment: NodeJS.ProcessEnv, cwd = process.cwd()): {
    args: string[];
    environment: NodeJS.ProcessEnv;
} {
    const args = [...argv], absolute = (value: string) => resolvedPath(resolve(cwd, expandUser(value)));
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--') break;
        const directory = configDirectoryArgument(args, i);
        if (directory) {
            const target = absolute(directory.value);
            if (directory.count === 1) args[i] = '--config-dir=' + target;
            else args[++i] = target;
            continue;
        }
        const name = args[i]!.split('=')[0]!;
        if (name !== '--prefix')
            continue;
        if (args[i]!.includes('='))
            args[i] = name + '=' + absolute(args[i]!.slice(name.length + 1));
        else {
            args[i + 1] = absolute(args[i + 1]!);
            i++;
        }
    }
    const result = Object.fromEntries(Object.entries(environment).filter(([key]) => !directoryOverrides.some(name => key.toUpperCase() === name)));
    for (const name of directoryOverrides) {
        const value = nonBlankPath(environment[name]);
        if (value !== undefined)
            result[name] = name === 'CLAUDE_CONFIG_DIR' ? absolute(value) : resolve(cwd, value);
    }
    return { args, environment: result };
}
/** Do not load the original package's native adapter before replacing it on Windows. */
export async function bootstrap(argv: readonly string[], stderr: (text: string) => void): Promise<number> {
    let temporary: string | undefined;
    try {
        const flags = managementOptions(argv), request = managementPaths(argv, process.env), origin = productRoot(fileURLToPath(import.meta.url));
        if (!origin || productIdentity(origin)?.version !== VERSION) {
            stderr(t('package.reason_development', flags.language ?? 'en') + '\n');
            return 2;
        }
        temporary = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'claude-statusline-manager-')));
        fs.chmodSync(temporary, 0o700);
        const runner = join(temporary, 'runner');
        copyPackage(origin, runner);
        const entry = join(runner, 'node_modules/@fbincon/statusline-cli/dist/src/management/worker-entry.js');
        return await new Promise<number>((resolve, reject) => {
            const child = spawn(process.execPath, [entry, origin, JSON.stringify(request.args)], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], shell: false, cwd: temporary, env: request.environment });
            const stop = () => {
                if (child.connected)
                    child.send({ type: 'cancel' }, () => { });
            };
            process.on('SIGINT', stop);
            process.on('SIGTERM', stop);
            const cleanup = () => { process.off('SIGINT', stop); process.off('SIGTERM', stop); };
            child.once('error', error => { cleanup(); reject(error); });
            child.once('exit', (code, signal) => { cleanup(); resolve(code ?? (signal ? 130 : 2)); });
        });
    }
    catch (error) {
        stderr((error instanceof Error ? error.message : 'Package runner failed') + '\n');
        return 2;
    }
    finally {
        if (temporary)
            removeTree(temporary);
    }
}
