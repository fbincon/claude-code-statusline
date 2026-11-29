import type { DisplayDraft, ProfileCollection } from '@fbincon/statusline-core/contracts/ui';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { commandFor, ownedCommand } from '@fbincon/statusline-platform/commands';
import type { ConfigurationService } from './service.js';

/** Unbound profiles are portable drafts and do not request a host integration. */
export function configuredAgentRows(display: DisplayDraft, profiles?: ProfileCollection | null): boolean {
    return display.subagents.enabled || Boolean(profiles?.bindings.some(binding =>
        profiles.profiles.some(profile => profile.id === binding.profile_id && profile.display.subagents.enabled)));
}

/** A display save can reconcile an owned legacy callback; Mod setup stays with install. */
export function reconcileAgentRowSettings(service: ConfigurationService, settings: Record<string, unknown>, display: DisplayDraft,
    profiles: ProfileCollection): Record<string, unknown> {
    const main = settings.statusLine, launch = service.context.launch;
    if (!object(main) || main.type !== 'command' || !ownedCommand(main.command, 'render', launch)) return settings;
    const route = service.agentRowRoute(settings, configuredAgentRows(display, profiles));
    if (route.legacy === 'keep') return settings;
    if (route.legacy === 'write') {
        if (route.legacyOwner) return settings;
        if (settings.subagentStatusLine != null)
            throw new ConfigError('errors.service.claude_code_subagentstatusline_belongs_to_another_renderer', {}, 'ownership_mismatch');
        return { ...settings, subagentStatusLine: { type: 'command', command: commandFor(launch, 'render-subagents') } };
    }
    if (!route.legacyOwner) return settings;
    const updated = { ...settings };
    delete updated.subagentStatusLine;
    return updated;
}
