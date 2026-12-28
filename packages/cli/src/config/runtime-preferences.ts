/** Read-only runtime preferences must not import display/editor storage. */
import { DEFAULT_RUNTIME, selectedRuntimePreferences, type RuntimePreferences } from '@fbincon/statusline-core/config/backend-preferences';
import { readInstallationPreferenceValue } from './installation-preferences.js';
import type { Storage } from './storage.js';

export function loadRuntime(directory: string, io?: Pick<Storage, 'read'>, liveMetrics?: boolean, nativeTiming?: boolean): RuntimePreferences {
    const base = liveMetrics === undefined ? readInstallationPreferenceValue(directory, 'collection', io) ?? DEFAULT_RUNTIME : DEFAULT_RUNTIME;
    return selectedRuntimePreferences(base, liveMetrics, nativeTiming);
}
