import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { CONFIG_FILENAME, defaultDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import { decode, safeInteger } from '@fbincon/statusline-core/json';
import { isAutoIconMode } from '@fbincon/statusline-core/icons';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { configuredRows, liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { DEFAULT_TERMINAL_COLUMNS, MIN_CONTENT_WIDTH, STATUSLINE_WIDTH_MARGIN } from '@fbincon/statusline-core/rendering/layout';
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
function terminalColumns(columns?: string): number | undefined {
    const width = Number(coercedInteger(columns) ?? 0n);
    return Number.isSafeInteger(width) && width > 0 ? width : undefined;
}
function standaloneWidth(columns: number = DEFAULT_TERMINAL_COLUMNS): number {
    return Math.max(MIN_CONTENT_WIDTH, columns - STATUSLINE_WIDTH_MARGIN);
}
export function contentWidth(columns?: string): number {
    return standaloneWidth(terminalColumns(columns));
}
function readHostPadding(directory: string): number {
    try {
        const raw = readDiagnosticFile(join(directory, 'settings.json'), true);
        const settings = raw && readJson(decodeUtf8(raw));
        if (object(settings) && object(settings.statusLine))
            return safeInteger(settings.statusLine.padding ?? 0, 0, 32);
    } catch { /* Missing or unusable host settings leave the default gutters. */ }
    return 0;
}
// Claude Code uses two terminal cells on each side, plus twice the configured padding.
function visibleHostWidth(columns: number, padding: number): number {
    return Math.max(0, columns - 4 - 2 * padding);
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
    const reportedColumns = terminalColumns(columns);
    let width = standaloneWidth(reportedColumns);
    const insideClaude = process.env.CLAUDECODE === '1' && object(data) && typeof data.version === 'string';
    if (insideClaude && config.separator_style === 'powerline' && reportedColumns !== undefined) {
        width = visibleHostWidth(reportedColumns, readHostPadding(configDir));
        if (!width)
            return '';
    } else if (insideClaude &&
        config.instances.some(node => node.enabled && node.options.icon === null &&
            isAutoIconMode(node.options.formatting.icons ?? config.formatting.icons))) {
        // Preserve the existing text budget for standalone width fallback and other styles.
        env.mainIconColumns = visibleHostWidth(width + STATUSLINE_WIDTH_MARGIN, readHostPadding(configDir));
    }
    const rows = configuredRows(data, config, width, env);
    return rows.length ? rows.join('\n') + '\n' : '';
}
