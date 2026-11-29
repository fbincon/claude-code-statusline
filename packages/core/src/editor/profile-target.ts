import type { DisplayProfile, ReadResult, ResolvedConfiguration } from '../contracts/ui.js';
import type { Editor } from './draft.js';
import { semantic } from './history.js';
import { t, text, type Language } from '../i18n/messages.js';

/** A retained draft has no write target until the user resolves this decision. */
export type ProfileTargetDecision =
    | { kind: 'deleted'; name: string; unverifiedSave?: true }
    | { kind: 'unverified'; name: string }
    | { kind: 'saved'; name: string; profile: DisplayProfile; root: string | null; observed: ResolvedConfiguration | null };

export function matchesProject(current: ReadResult, path: string, root: string | null, id: string | null): boolean {
    const configuration = current.configuration;
    return configuration?.target.kind === 'project' && configuration.target.path === path &&
        configuration.project_root === root && configuration.profile_id === id && usableProject(configuration);
}

function usableProject(configuration: ResolvedConfiguration): boolean {
    return configuration.reason === 'profile' && configuration.profile_id !== null && configuration.project_root !== null ||
        configuration.reason === 'unbound' && configuration.profile_id === null && configuration.project_root === null;
}

export function matchesProfile(current: ReadResult, id: string): boolean {
    const configuration = current.configuration;
    return configuration?.target.kind === 'profile' && configuration.target.id === id && configuration.profile_id === id && configuration.reason === 'profile';
}

/** A scheme transaction can update the subagent callback. The main installation still owns the editor. */
export function ownsEditor(e: Editor, current: ReadResult): boolean {
    return current.installed && current.backend_version === e.baseline.backend_version &&
        semantic(current.installation.statusLine) === semantic(e.baseline.installation.statusLine);
}

/** Load the verified target and carry only explicitly edited host fields over the new read. */
export function adoptProfile(e: Editor, current: ReadResult, keepDisplay: boolean): void {
    const host = { ...current.draft.host };
    for (const key of ['padding', 'refresh_interval', 'hide_vim_mode_indicator'] as const) {
        if (e.draft.host[key] !== e.baseline.draft.host[key]) Object.assign(host, { [key]: e.draft.host[key] });
    }
    const display = keepDisplay ? e.draft.display : current.draft.display;
    e.committed(current);
    e.replaceDraft({ display, host });
}

export function targetOptions(decision: ProfileTargetDecision) {
    const options = [{ action: 'keep', label: text('profiles.keep_draft') }];
    if (decision.kind === 'saved') {
        options.push({ action: 'saved', label: text('profiles.edit_saved', { name: decision.name }) });
        if (decision.root) options.push(decision.observed && usableProject(decision.observed)
            ? { action: 'project', label: text('profiles.open_project', { name: decision.observed.profile_name ?? text('profiles.user') }) }
            : { action: 'retry', label: text('profiles.recheck_project') });
    }
    options.push({ action: 'copy', label: text('profiles.action.save') });
    if (decision.kind !== 'saved' || !decision.root) options.push({ action: 'choose', label: text('profiles.choose_target') });
    return options;
}

export function targetFacts(decision: ProfileTargetDecision, language: Language): string[] {
    if (decision.kind === 'unverified') return [t('profiles.receipt_missing_scheme', language, { name: decision.name }), t('profiles.detached_help', language)];
    if (decision.kind === 'deleted') return [t('profiles.deleted_named', language, { name: decision.name }),
        ...(decision.unverifiedSave ? [t('profiles.vanished_save_unknown', language)] : []), t('profiles.detached_help', language)];
    const facts = [t('profiles.saved_named', language, { name: decision.name })];
    if (decision.root) {
        const observed = decision.observed;
        if (observed && usableProject(observed)) facts.push(observed.profile_name
            ? t('profiles.project_uses', language, { name: observed.profile_name })
            : t('profiles.reason.unbound', language));
        else {
            facts.push(t('profiles.project_unverified', language));
            if (observed && ['path_unavailable', 'ambiguous_binding', 'missing_profile', 'invalid_collection'].includes(observed.reason))
                facts.push(t('profiles.reason.' + observed.reason, language));
        }
        facts.push(t('profiles.confirm_project', language, { path: decision.root }));
        if (observed?.project_root && observed.project_root !== decision.root)
            facts.push(t('profiles.match_root', language, { path: observed.project_root }));
    }
    return [...facts, t('profiles.detached_help', language)];
}
