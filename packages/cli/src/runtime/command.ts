import { MAX_BYTES } from '@fbincon/statusline-core/runtime/live/model';
import { fileURLToPath } from 'node:url';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { resolveConfigDirectory } from '@fbincon/statusline-platform/commands';
import { readLimitedInput } from '@fbincon/statusline-platform/input';
import { runtimeContext, type RuntimeContext } from './context.js';
import { RuntimeProtocol } from './live/protocol.js';
import type { CliEnvironment } from '../main.js';

export async function serveRuntime(context: RuntimeContext, stdin: CliEnvironment['stdin'], stdout: (text: string) => void,
    launch: LaunchSpec = { executable: process.execPath, args: [fileURLToPath(new URL('../entry.js', import.meta.url))] }): Promise<number> {
    const result = await new RuntimeProtocol(context, undefined, launch).handle(stdin ?? (() => readLimitedInput(MAX_BYTES)));
    stdout(result.stdout);
    return result.status;
}

/** Direct runtime invocations use the protocol without loading management resources. */
export async function runtimeCommand(environment: CliEnvironment, stdout: (text: string) => void, stderr: (text: string) => void, explicitDirectory?: string): Promise<number> {
    let directory: string | undefined;
    try {
        directory = resolveConfigDirectory(explicitDirectory ?? environment.configDir, process.env.CLAUDE_CONFIG_DIR);
        const context = environment.runtime ?? runtimeContext(directory);
        return await serveRuntime(context, environment.stdin, stdout, environment.launch);
    } catch (error) {
        // Keep the existing localized CLI failure boundary, loading it only on failure.
        const [{ t }, { ConfigError }, { localizedError }] = await Promise.all([
            import('@fbincon/statusline-core/i18n/messages'), import('@fbincon/statusline-core/config/validation'), import('../errors.js'),
        ]);
        let language: import('@fbincon/statusline-core/i18n/messages').Language = 'en';
        if (directory !== undefined) {
            const [{ readPreferences }, { createStorage }] = await Promise.all([import('../config/preferences.js'), import('../config/storage.js')]);
            try { language = readPreferences(directory, createStorage(environment.now)).ui_language; }
            catch { /* The same unsafe layout can make the language preference unavailable. */ }
        }
        stderr(t('cli.error', language, { detail: error instanceof ConfigError ? localizedError(error) : String(error) }) + '\n');
        return 2;
    }
}
