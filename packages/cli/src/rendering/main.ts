import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { guardArtifactPath, readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { join } from 'node:path';
import { defaultDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import { decode, safeInteger } from '@fbincon/statusline-core/json';
import { isAutoIconMode } from '@fbincon/statusline-core/icons';
import { readJson } from '@fbincon/statusline-core/json-read';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { configuredRows, liveDirectory } from '@fbincon/statusline-core/rendering/items';
import { DEFAULT_TERMINAL_COLUMNS, MIN_CONTENT_WIDTH, STATUSLINE_WIDTH_MARGIN } from '@fbincon/statusline-core/rendering/layout';
import { coercedInteger } from '@fbincon/statusline-core/rendering/formatters';
import { effortIdentity, sessionEffortEnabled } from '@fbincon/statusline-core/rendering/subagent-effort';
import { object } from '@fbincon/statusline-core/runtime/values';
import { FAST_REFRESH_SECONDS, PERIODIC_HOSTS } from '@fbincon/statusline-core/runtime/render-refresh';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { readDiagnosticFile } from '@fbincon/statusline-platform/diagnostic-files';
import { allowsPeriodicRender } from '@fbincon/statusline-platform/render-settings';
import { renderEnvironment, type EnvironmentOptions } from './environment.js';
import { CACHEABLE_CONFIGURATION_BYTES, resolveRenderDisplay, type RenderConfigurationCache } from './configuration.js';
import { configDirectory } from './config-directory.js';
import { layoutOf, renderFilePath, withLayout, type Layout } from '@fbincon/statusline-platform/layout-selection';
export { configDirectory };
function readRenderFile(directory: string, path: string, maxBytes: number): Buffer | null {
    guardArtifactPath(directory, path);
    return readOwnedFile(path, maxBytes);
}
function parseRenderDisplay(read: () => Buffer | null, cache?: RenderConfigurationCache) {
    try {
        const raw = read();
        if (!raw) return defaultDisplay();
        if (cache?.display?.bytes.equals(raw)) return cache.display.value;
        const value = validateDisplay(decode(decodeUtf8(raw)));
        if (cache) cache.display = raw.length <= CACHEABLE_CONFIGURATION_BYTES ? { bytes: raw, value } : undefined;
        return value;
    } catch {
        return defaultDisplay();
    }
}
export function readRenderDisplayOrDefault(directory: string, cache?: RenderConfigurationCache) {
    return parseRenderDisplay(() => readRenderFile(directory, renderFilePath(directory, 'display'), FILE_RULES.display.maxBytes), cache);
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
function readHostLine(directory: string): Record<string, unknown> {
    try {
        const raw = readDiagnosticFile(join(directory, 'settings.json'), true);
        const settings = raw && readJson(decodeUtf8(raw));
        if (object(settings) && object(settings.statusLine)) return settings.statusLine;
    } catch { /* Missing settings give no evidence of a periodic callback. */ }
    return {};
}
function hostPadding(line: Record<string, unknown>): number {
    try { return safeInteger(line.padding ?? 0, 0, 32); }
    catch { return 0; }
}
/** An event-only line might not get a follow-up callback. Never defer its only sample. */
export function periodicRefreshSeconds(line: Record<string, unknown>, platform = process.platform): number | null {
    if (!PERIODIC_HOSTS.some(host => host === platform) || line.type !== 'command') return null;
    try { return safeInteger(line.refreshInterval, 1, FAST_REFRESH_SECONDS); }
    catch { return null; }
}
function renderInterval(line: Record<string, unknown>, data: Record<string, unknown>, policyRoot?: string): number | null {
    let interval = periodicRefreshSeconds(line);
    if (!interval || typeof line.command !== 'string' || !line.command.trim()) return null;
    const launch = object(data.workspace) && typeof data.workspace.project_dir === 'string'
        ? data.workspace.project_dir : liveDirectory(data);
    const allowed = allowsPeriodicRender(launch, raw => {
        const settings = readJson(decodeUtf8(raw), { duplicate() { throw new Error('Ambiguous project settings'); } });
        if (!object(settings)) return false;
        if (!Object.hasOwn(settings, 'statusLine')) return true;
        const override = settings.statusLine;
        if (!object(override) || override.type !== 'command' || override.command !== line.command) return false;
        // Claude Code merges the statusLine fields. Omitting an interval
        // on the very same command retains the user timer. A longer or
        // invalid override must not leave a lone callback showing pending.
        if (Object.hasOwn(override, 'refreshInterval')) interval = periodicRefreshSeconds(override);
        return interval !== null;
    }, policyRoot);
    return allowed ? interval : null;
}
// Claude Code uses two terminal cells on each side, plus twice the configured padding.
function visibleHostWidth(columns: number, padding: number): number {
    return Math.max(0, columns - 4 - 2 * padding);
}
export interface RenderConfigurationFiles {
    display: Buffer | null;
    profiles: Buffer | null;
}
export function displayForRender(configDir: string, data: unknown, files?: RenderConfigurationFiles, cache?: RenderConfigurationCache) {
    // One layout supplies both files even if migration publishes its selection mid-frame.
    try {
        return withLayout(configDir, layoutOf(configDir), () =>
            resolveRenderDisplay(configDir, { read: path => files ? files.profiles : readRenderFile(configDir, path, FILE_RULES.profiles.maxBytes) },
                files ? parseRenderDisplay(() => files.display) : readRenderDisplayOrDefault(configDir, cache), liveDirectory(data), cache));
    } catch { return defaultDisplay(); }
}
interface RenderOptions extends EnvironmentOptions {
    configurationCache?: RenderConfigurationCache;
    afterReply?: (action: () => void) => void;
    /** Injected for isolated host-policy fixtures. CLI input cannot select it. */
    policyRoot?: string;
}
export async function render(read: () => string | Uint8Array, options: RenderOptions = {}, subagents = false,
    columns = process.env.COLUMNS, onPeriodicFrame?: () => void): Promise<string> {
    let data: unknown;
    let configDir: string, layout: Layout;
    try {
        data = renderInput(read);
        configDir = configDirectory(options.configDir);
        layout = layoutOf(configDir);
    }
    catch {
        return '';
    }
    return withLayout(configDir, layout, () => renderFrame(data, configDir, options, subagents, columns, onPeriodicFrame));
}

async function renderFrame(data: unknown, configDir: string, options: RenderOptions, subagents: boolean,
    columns?: string, onPeriodicFrame?: () => void): Promise<string> {
    const observedAt = options.runtime?.nowMs() ?? Date.now();
    const config = displayForRender(configDir, data, undefined, options.configurationCache);
    // An omitted override preserves the host's default agent rows.
    if (subagents && !config.subagents.enabled) return '';
    const insideClaude = !subagents && process.env.CLAUDECODE === '1' && object(data) && typeof data.version === 'string';
    const line = insideClaude ? readHostLine(configDir) : {};
    const interval = insideClaude && object(data) && effortIdentity(data.session_id) ? renderInterval(line, data, options.policyRoot) : null;
    // A busy worker may belong to a formerly periodic session. A new
    // project override can make this the only call for the current state.
    const snapshotsOnly = interval !== null && options.snapshotsOnly;
    if (!snapshotsOnly && !subagents && object(data) && effortIdentity(data.session_id) && sessionEffortEnabled(config)) {
        const [{ runtimeContext }, { publishSessionEffort }] = await Promise.all([
            import('../runtime/context.js'), import('../runtime/session-effort.js'),
        ]);
        publishSessionEffort(options.runtime ?? runtimeContext(configDir), data, observedAt);
    }
    const reportedColumns = terminalColumns(columns);
    const powerline = insideClaude && config.separator_style === 'powerline' && reportedColumns !== undefined;
    const autoIcons = insideClaude && !powerline && config.instances.some(node =>
        node.enabled && node.options.icon === null && isAutoIconMode(node.options.formatting.icons ?? config.formatting.icons));
    const afterRender: (() => void)[] = [];
    const defer = interval
        ? (action: () => void) => { afterRender.push(action); } : undefined;
    const cadence = interval === 1 ? options.cadence : undefined;
    const env = await renderEnvironment(config, data, { ...options, configDir, cadence, snapshotsOnly, interval: interval ?? undefined }, subagents, defer);
    if (subagents) {
        const { renderPayload } = await import('@fbincon/statusline-core/rendering/subagents');
        return renderPayload(data, config, env).map(item => pythonJson(item, { ensureAscii: false, compact: true }) + '\n').join('');
    }
    let width = standaloneWidth(reportedColumns);
    if (powerline) {
        width = visibleHostWidth(reportedColumns, hostPadding(line));
        if (!width)
            return '';
    } else if (autoIcons) {
        // Preserve the existing text budget for standalone width fallback and other styles.
        env.mainIconColumns = visibleHostWidth(width + STATUSLINE_WIDTH_MARGIN, hostPadding(line));
    }
    const rows = configuredRows(data, config, width, env);
    for (const action of afterRender) {
        if (options.afterReply) options.afterReply(action);
        else action();
    }
    if (defer && rows.length) onPeriodicFrame?.();
    return rows.length ? rows.join('\n') + '\n' : '';
}
