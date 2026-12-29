import { DIAGNOSTIC_PATH_MAX_CODE_POINTS, SHARED_HOST_SETTING_FIELDS, type ConfigurationTargetSummary,
    type ResolvedConfiguration } from '@fbincon/statusline-core/contracts/ui';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { FileChangedError, FileLockBusyError } from '@fbincon/statusline-platform/files';
import { explicitProjectPath } from '@fbincon/statusline-platform/project-paths';
import type { EffectiveConfig } from './service.js';
import { readWithConfigurationLock } from './storage.js';

/** Report an unavailable snapshot when a concurrent publication holds or replaces the lock. */
export function readTargetSnapshot<T>(directory: string, read: () => T): T {
    try { return readWithConfigurationLock(directory, read); }
    catch (error) {
        if (error instanceof FileLockBusyError || error instanceof FileChangedError)
            throw new ConfigError('configuration_target.unavailable', {}, 'configuration_conflict');
        throw error;
    }
}

/** An observation path cannot redirect a write. It is only used for resolution. */
export function summaryProject(value: unknown): string | null {
    if (value === null) return null;
    if (typeof value !== 'string' || !value.trim() || /[\p{Cc}\p{Cs}]/u.test(value) ||
        [...value].length > DIAGNOSTIC_PATH_MAX_CODE_POINTS)
        throw new ConfigError('configuration_target.invalid_project', {}, 'invalid_request');
    const path = explicitProjectPath(value);
    if ([...path].length > DIAGNOSTIC_PATH_MAX_CODE_POINTS)
        throw new ConfigError('configuration_target.invalid_project', {}, 'invalid_request');
    return path;
}

export function configurationTargetSummary(configDir: string, effective: EffectiveConfig,
    active: ResolvedConfiguration | null, selected?: ResolvedConfiguration): ConfigurationTargetSummary {
    return {
        config_dir: configDir,
        user_default_path: effective.config_path,
        editing: {
            target: selected?.target ?? { kind: 'user' },
            profile_id: selected?.profile_id ?? null,
            profile_name: selected?.profile_name ?? null,
            project_root: selected?.project_root ?? null,
        },
        project: active?.target.kind !== 'project' ? null : {
            path: active.target.path,
            profile_id: active.profile_id,
            profile_name: active.profile_name,
            project_root: active.project_root,
            reason: active.reason,
        },
        shared_host_fields: SHARED_HOST_SETTING_FIELDS,
        display_effect: effective.installed ? 'next_refresh' : 'after_integration',
    };
}
