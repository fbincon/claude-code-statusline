import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import type { Storage } from '../config/storage.js';
import type { LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { PROTOCOL_VERSION, type PackagePluginReview, type PackagePluginAction } from '@fbincon/statusline-core/contracts/ui';
import { AGENT_ROW_MINIMUM } from '@fbincon/statusline-core/integration/agent-row-capabilities';
import { MOD_LOCATIONS } from '@fbincon/statusline-core/config/file-rules';
import type { StatusLineRestoreReview } from './statusline-takeover.js';
export const OWNER = 'claude-code-statusline';
export const OWNER_FILE = '.claude-statusline-owner.json';
export const HOOKS = ['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure', 'SessionEnd'] as const;
export const SUBAGENT_HOOKS = ['SubagentStart', 'SubagentStop'] as const;
export const SKILL = 'statusline-config', EXTERNAL = 'statusline-configure';
export { VERSION } from '@fbincon/statusline-core/release';
export interface ModSpec {
    name: string;
    marketplace: string;
    minimum: readonly number[];
    protocol: number;
    plugin: string;
}
function spec({ name, marketplace }: typeof MOD_LOCATIONS[keyof typeof MOD_LOCATIONS], minimum: readonly number[], protocol: number): ModSpec {
    return { name, marketplace, minimum, protocol, plugin: name + '@' + marketplace };
}
export const NATIVE = spec(MOD_LOCATIONS.native, [2, 1, 287], PROTOCOL_VERSION);
export const RUNTIME = spec(MOD_LOCATIONS.runtime, [2, 1, 289], 3);
export const AGENT_ROWS = spec(MOD_LOCATIONS.agentRows, AGENT_ROW_MINIMUM, 1);
export const MANAGED_MODS = [NATIVE, RUNTIME, AGENT_ROWS] as const;
export const HOST_PLUGINS = { native: NATIVE, runtime: RUNTIME, 'agent-rows': AGENT_ROWS } as const;
export type HostPlugin = keyof typeof HOST_PLUGINS;
export interface Host {
    run(args: readonly string[], values?: Record<string, string>, json?: boolean): unknown;
    listing(): [
        Record<string, unknown>[],
        Record<string, unknown>[]
    ];
}
export interface InstallContext {
    configDir: string;
    launch: LaunchSpec;
    version: readonly number[] | null;
    io: Storage;
    host: (spec: ModSpec) => Host;
    installationIdentity?: () => { revision: string; requiresReview: boolean; registration?: string };
}
export interface InstallOptions {
    dryRun?: boolean;
    force?: boolean;
    external?: boolean;
    native?: boolean;
    liveMetrics?: boolean;
    nativeTiming?: boolean;
    subagentRenderer?: 'auto' | 'mod' | 'legacy';
    /** Reset selected opt-outs independently of the product preferences. */
    enablePlugins?: readonly HostPlugin[];
    /** Apply a previously reviewed set of inputs and changes. */
    expectedRevision?: string;
    /** Restore the statusLine archived by a proven takeover when disconnecting. */
    restoreStatusLine?: boolean;
    /** Integration refreshes must preserve a missing user display. */
    initializeDisplay?: boolean;
    /** Finish a retained plugin opt-out without selecting an unavailable renderer. */
    finishDisabledRefresh?: boolean;
    /** Internal review guard, evaluated under the file transaction lock. */
    beforeCommit?: () => void;
}
export interface ModResult {
    state: 'installed' | 'disabled' | 'plugin-disabled' | 'suspended' | 'blocked';
    changed: boolean;
    active: boolean;
    messages: (string | LocalizedText)[];
    completed: PluginAction[];
}
export type PluginReview = PackagePluginReview;
export type PluginAction = PackagePluginAction;
export interface InstallReviewFile {
    path: string;
    change: 'create' | 'replace' | 'remove';
    owner: 'configuration' | 'plugin' | 'installation';
}
export interface InstallReview {
    revision: string;
    configDir: string;
    layout: 'legacy' | 'current';
    migrationAvailable: boolean;
    packageReviewRequired: boolean;
    files: InstallReviewFile[];
    backupRoot: string;
    backupPaths: string[];
    settingsFields: string[];
    preferences: {
        external: boolean;
        native: boolean;
        nativeTiming: boolean;
        liveMetrics: boolean;
        automaticRefresh: boolean;
        linkedLegacySwitch: boolean;
    } | null;
    plugins: PluginReview[];
    restartRequired: boolean;
    statusLineRestoration?: StatusLineRestoreReview;
}
export interface PluginStage {
    plugin: string;
    state: ModResult['state'] | 'skipped';
    changed: boolean;
    completed: PluginAction[];
}
export interface ChangeResult {
    action: string;
    changed: boolean;
    settingsPath: string;
    backupDir: string | null;
    changedPaths: string[];
    nativeState?: string;
    messages: (string | LocalizedText)[];
    failed: boolean;
    review: InstallReview;
    pluginStages: PluginStage[];
}
export interface Diagnostic {
    level: 'OK' | 'WARN' | 'ERROR';
    message: string | LocalizedText;
}
