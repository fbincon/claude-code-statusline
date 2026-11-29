import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { CONFIG_FILENAME, defaultDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import { decode } from '@fbincon/statusline-core/json';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { configuredRows, liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { coercedInteger } from '@fbincon/statusline-core/rendering/formatters';
import { effortIdentity, sessionEffortEnabled } from '@fbincon/statusline-core/rendering/subagent-effort';
import { object } from '@fbincon/statusline-core/runtime/values';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { readDiagnosticFile } from '@fbincon/statusline-platform/diagnostic-files';
import { renderEnvironment, type EnvironmentOptions } from './environment.js';
import { resolveRenderDisplay } from './configuration.js';
export function configDirectory(value?: string): string { value ??= process.env.CLAUDE_CONFIG_DIR ?? '~/.claude'; return resolve(value === '~' ? homedir() : value.startsWith('~/') || value.startsWith('~\\') ? join(homedir(), value.slice(2)) : value); }
function parseRenderDisplay(read: () => Buffer | null) {
    try {
        const raw = read();
        return raw ? validateDisplay(decode(decodeUtf8(raw))) : defaultDisplay();
    } catch {
        return defaultDisplay();
    }
}
export function readDisplay(directory: string) {
    return parseRenderDisplay(() => readFileSync(join(directory, CONFIG_FILENAME)));
}
export function renderInput(read: () => string | Uint8Array): unknown {
    const raw = read();
    let text = typeof raw === 'string' ? raw : decodeUtf8(raw);
    if (text.startsWith('\ufeff'))
        text = text.slice(1);
    return readJson(text);
}
export function contentWidth(columns?: string): number {
    const parsed = coercedInteger(columns), width = parsed !== null && parsed > 0n ? Number(parsed) : 120;
    return Math.max(2, width - 2);
}
export interface RenderConfigurationFiles {
    display: Buffer | null;
    profiles: Buffer | null;
}
export function displayForRender(configDir: string, data: unknown, files?: RenderConfigurationFiles) {
    return resolveRenderDisplay(configDir, { read: path => files ? files.profiles : readDiagnosticFile(path, true) },
        files ? parseRenderDisplay(() => files.display) : readDisplay(configDir), liveDirectory(data));
}
export async function render(read: () => string | Uint8Array, options: EnvironmentOptions = {}, subagents = false, columns = process.env.COLUMNS): Promise<string> {
    let data: unknown;
    try {
        data = renderInput(read);
    }
    catch {
        return '';
    }
    const observedAt = options.runtime?.nowMs() ?? Date.now();
    const configDir = configDirectory(options.configDir), config = displayForRender(configDir, data);
    // An omitted override preserves the host's default agent rows.
    if (subagents && !config.subagents.enabled) return '';
    if (!subagents && object(data) && effortIdentity(data.session_id) && sessionEffortEnabled(config)) {
        const [{ runtimeContext }, { publishSessionEffort }] = await Promise.all([
            import('../runtime/context.js'), import('../runtime/session-effort.js'),
        ]);
        publishSessionEffort(options.runtime ?? runtimeContext(configDir), data, observedAt);
    }
    const env = await renderEnvironment(config, data, { ...options, configDir }, subagents);
    if (subagents) {
        const { renderPayload } = await import('@fbincon/statusline-core/rendering/subagents');
        return renderPayload(data, config, env).map(item => pythonJson(item, { ensureAscii: false, compact: true }) + '\n').join('');
    }
    const rows = configuredRows(data, config, contentWidth(columns), env);
    return rows.length ? rows.join('\n') + '\n' : '';
}
