import { DEFAULT_RUNTIME, enabledByDefault, INSTALLATION_PREFERENCE_SCHEMAS, selectedRuntimePreferences } from '@fbincon/statusline-core/config/backend-preferences';
import { PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { inspectInstallationPreference, type InstallationPreference, type InstallationPreferenceKind } from '../config/installation-preferences.js';
import { atLeast } from '../config/service.js';
import { jsonBytes } from '../config/storage.js';
import { automaticRequested } from '../sources/automatic-state.js';
import { cliCommandHint } from './command-hint.js';
import { NATIVE, VERSION, type InstallContext, type InstallOptions } from './model.js';
import { commandPreflight } from './mods.js';
import type { Change } from './transaction.js';

export function installablePreference<K extends InstallationPreferenceKind>(context: InstallContext, kind: K) {
    const current = inspectInstallationPreference(context.configDir, kind, context.io), { path, mode } = current;
    if (current.state === 'future')
        throw new ConfigError('install.preferences.future', { path, schema: current.schema }, 'unsupported_preference_schema');
    const repair = () => cliCommandHint(context.launch, 'recover', '--repair-preference', kind, '--config-dir', context.configDir, '--dry-run');
    if (current.state === 'damaged')
        throw new ConfigError('install.preferences.damaged', { path, command: repair() }, 'preference_repair_required');
    if (mode !== null && mode !== PRIVATE_FILE_MODE)
        throw new ConfigError('install.preferences.permissions', { path, mode: mode.toString(8).padStart(4, '0'), command: repair() }, 'preference_permissions');
    return current;
}

export interface InstallPreferencePlan {
    external: boolean;
    native: boolean;
    runtime: boolean;
    nativeTiming: boolean;
    liveMetrics: boolean;
    automaticRefresh: boolean;
    linkedLegacySwitch: boolean;
    changes: Change[];
}

/** Loading and checking all saved choices precedes applying any explicit flags. */
export function planInstallationPreferences(context: InstallContext, options: InstallOptions): InstallPreferencePlan {
    const feature = installablePreference(context, 'external-editor');
    const nativeEditor = installablePreference(context, 'native-editor');
    const collection = installablePreference(context, 'collection');
    const storedExternal = feature.state === 'missing' ? null : feature.value;
    const storedNative = nativeEditor.state === 'missing' ? null : nativeEditor.value;
    const storedModes = collection.state === 'missing' ? null : collection.value;
    const external = options.external ?? storedExternal ?? enabledByDefault(VERSION);
    const native = options.native ?? storedNative ?? enabledByDefault(VERSION);
    const modes = selectedRuntimePreferences(storedModes ?? DEFAULT_RUNTIME, options.liveMetrics, options.nativeTiming);
    const automaticRefresh = automaticRequested(context.configDir);
    const runtime = modes.native_timing || modes.live_metrics || automaticRefresh;
    if (native && atLeast(context.version, NATIVE.minimum)) commandPreflight(context.configDir, NATIVE);

    const changes: Change[] = [];
    const record = ({ filename: name, path, raw, mode, identity }: InstallationPreference, value: unknown) => {
        changes.push({ name, path, raw, desired: jsonBytes(value), reviewed: { mode, identity } });
    };
    if (options.external !== undefined && storedExternal !== external) {
        const [schema_version] = INSTALLATION_PREFERENCE_SCHEMAS['external-editor'];
        record(feature, { schema_version, experimental_slash_tui: external });
    }
    if (options.native !== undefined && storedNative !== native) {
        const [schema_version] = INSTALLATION_PREFERENCE_SCHEMAS['native-editor'];
        record(nativeEditor, { schema_version, native_editor: native });
    }
    const runtimeOptionsSupplied = options.liveMetrics !== undefined || options.nativeTiming !== undefined;
    const runtimeChanged = storedModes?.live_metrics !== modes.live_metrics || storedModes?.native_timing !== modes.native_timing;
    if (collection.state === 'legacy' || runtimeOptionsSupplied && runtimeChanged) record(collection, modes);
    return { external, native, runtime, nativeTiming: modes.native_timing, liveMetrics: modes.live_metrics,
        automaticRefresh, linkedLegacySwitch: options.liveMetrics !== undefined && options.nativeTiming === undefined,
        changes };
}
