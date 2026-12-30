import { VERSION } from '@fbincon/statusline-core/release';
import { enabledByDefault } from '@fbincon/statusline-core/config/backend-preferences';
export { loadRuntime } from './runtime-preferences.js';
import type { Storage } from './storage.js';
import { readInstallationPreferenceValue } from './installation-preferences.js';

export function resolveNativeEditorEnabled(directory: string, explicit?: boolean, version = VERSION, io?: Pick<Storage, 'read'>): boolean {
    return explicit ?? readInstallationPreferenceValue(directory, 'native-editor', io) ?? enabledByDefault(version);
}
export function resolveExternalEditorEnabled(directory: string, version = VERSION, io?: Pick<Storage, 'read'>): boolean {
    return readInstallationPreferenceValue(directory, 'external-editor', io) ?? enabledByDefault(version);
}
