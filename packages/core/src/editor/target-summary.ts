import type { ConfigurationTargetSummary } from '../contracts/ui.js';
import { text, type LocalizedText } from '../i18n/messages.js';

/** Use the saved project selection, independently of the draft's destination. */
export function configurationProjectFacts(summary: ConfigurationTargetSummary): LocalizedText[] {
    const project = summary.project;
    if (!project) return [text('configuration_target.project_unknown')];
    return [
        project.profile_name ? text('configuration_target.project_profile', { name: project.profile_name })
            : text('profiles.reason.' + project.reason),
        ...(project.project_root ? [text('profiles.match_root', { path: project.project_root })] : []),
        text('configuration_target.project_path', { path: project.path }),
    ];
}

/** Setup saves only the display. Both editors and the CLI expose the same scope. */
export function configurationTargetFacts(summary: ConfigurationTargetSummary, surface: 'settings' | 'setup' = 'settings'): LocalizedText[] {
    return [
        text('configuration_target.editing', { name: summary.editing.profile_name ?? text('profiles.user') }),
        ...(summary.editing.project_root && summary.editing.project_root !== summary.project?.project_root
            ? [text('configuration_target.editing_root', { path: summary.editing.project_root })] : []),
        ...configurationProjectFacts(summary),
        text('configuration_target.' + summary.display_effect),
        text(surface === 'setup' ? 'configuration_target.setup_host_fields' : 'configuration_target.shared_host_fields'),
        text('configuration_target.separate_preferences'),
        text('configuration_target.directory', { path: summary.config_dir }),
        text('configuration_target.user_default', { path: summary.user_default_path }),
    ];
}
