import { object } from '@fbincon/statusline-core/config/validation';
import { ownedCommand } from '@fbincon/statusline-platform/commands';
import { revision } from '@fbincon/statusline-platform/hash';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import type { AgentRowRoute } from './agent-row-state.js';
import { AGENT_ROWS, VERSION, type InstallContext } from './model.js';
import { bindingRecord } from './ownership.js';

type Context = Pick<InstallContext, 'configDir' | 'launch' | 'io'>;
type Settings = Record<string, unknown>;

export function reviewedLegacyLaunch(callback: unknown, route: AgentRowRoute | null): LaunchSpec | null {
    const launch = route?.mode === 'standby' ? route.legacyLaunch : null;
    if (!launch || !object(callback) || callback.type !== 'command' ||
        revision(callback) !== route?.legacyRevision || !ownedCommand(callback.command, 'render-subagents', launch))
        return null;
    return launch;
}

export function ownedLegacyLaunch(context: Context, callback: unknown, route: AgentRowRoute | null): LaunchSpec | null {
    if (!object(callback) || callback.type !== 'command') return null;
    // A standby callback with the reviewed argv also needs its complete value
    // to match, even if the legacy and current launches happen to be the same.
    if (route?.mode === 'standby' && route.legacyLaunch &&
        ownedCommand(callback.command, 'render-subagents', route.legacyLaunch))
        return reviewedLegacyLaunch(callback, route);
    if (ownedCommand(callback.command, 'render-subagents', context.launch)) return context.launch;
    const previous = bindingRecord(context.configDir, context.io)?.launch as LaunchSpec | undefined;
    return previous && ownedCommand(callback.command, 'render-subagents', previous) ? previous : null;
}

export function hasAgentRowOptions(settings: Settings, { configDir, launch }: Omit<Context, 'io'>, installationId: string): boolean {
    const enabled = object(settings.enabledPlugins) ? settings.enabledPlugins[AGENT_ROWS.plugin] : undefined;
    const config = object(settings.pluginConfigs) ? settings.pluginConfigs[AGENT_ROWS.plugin] : undefined;
    const options = object(config) ? config.options : undefined;
    if (enabled !== true || !object(options) || options.installationId !== installationId || options.backendVersion !== VERSION ||
        options.configDir !== configDir || options.backendExecutable !== launch.executable) return false;
    try {
        const args: unknown = typeof options.backendArgs === 'string' ? JSON.parse(options.backendArgs) : options.backendArgs;
        return Array.isArray(args) && revision(args) === revision(launch.args);
    } catch { return false; }
}

export function hasBoundAgentRowMod(context: Context, settings: Settings, route: AgentRowRoute | null): boolean {
    if (route?.mode !== 'mod' || !route.installationId || route.backendVersion !== VERSION ||
        route.launchRevision !== revision(context.launch) || settings.disableAllHooks === true || settings.subagentStatusLine != null ||
        !hasAgentRowOptions(settings, context, route.installationId)) return false;
    const binding = bindingRecord(context.configDir, context.io);
    return binding?.backend_version === VERSION && revision(binding.launch) === route.launchRevision &&
        !(Array.isArray(binding.refresh_disabled) && binding.refresh_disabled.includes(AGENT_ROWS.name));
}
