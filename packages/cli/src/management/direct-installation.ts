import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { dirname, join } from 'node:path';
import type { PackageInstallationEvidence } from '@fbincon/statusline-core/contracts/ui';
import type { PackageIdentity } from '@fbincon/statusline-core/management/package';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { ownedCommand, sameLaunchEntry } from '@fbincon/statusline-platform/commands';
import { revision } from '@fbincon/statusline-platform/hash';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { globalPackageBin, globalPrefixForRoot, npmDefaultPrefix } from '@fbincon/statusline-platform/npm';
import { needsMigration } from '../config/layout.js';
import { createStorage, readSettings } from '../config/storage.js';
import { bindingMatches, observedLocations, originIdentity, reviewedInstallation, selectInstallation, usableExecutable } from './identity.js';
import { knownSharedBindings, plannedSharedBinding, sharedInstallationEvidence } from './shared-bindings.js';
import { readInstallation, type InstallationRecord } from './store.js';

export interface DirectInstallationReview {
    identity: PackageIdentity;
    evidence: PackageInstallationEvidence;
    revision: string;
    requiresReview: boolean;
    registration?: string;
    differentBinding: { identity: PackageIdentity; node: string } | null;
}

interface DirectReviewOptions {
    environment?: NodeJS.ProcessEnv;
    defaultPrefix?: string | null;
}

/** Ordinary CLI install is intentionally anchored to the package that was
 * invoked. npm discovery and the prior Claude binding provide evidence about
 * it, without treating a different ambient launcher as authorization. */
export function directInstallationReview(configDir: string, launch: LaunchSpec,
    options: DirectReviewOptions = {}): (() => DirectInstallationReview) | null {
    const entry = launch.args.length === 1 ? launch.args[0]! : launch.executable;
    const running = originIdentity(entry);
    const prefix = running && globalPrefixForRoot(running.root);
    if (!running || !prefix) return null;
    const runningLaunch = { executable: process.execPath, args: [running.entry] };
    if (process.platform === 'win32' && !sameLaunchEntry(globalPackageBin(prefix), runningLaunch) &&
        sameLaunchEntry(join(dirname(dirname(running.root)), '.bin', 'claude-statusline.cmd'), runningLaunch))
        return null;
    const environment = options.environment ?? process.env;
    const defaultPrefix = options.defaultPrefix === undefined ? npmDefaultPrefix(environment) : options.defaultPrefix;
    return () => {
        const selected = selectInstallation({ configDir, origin: entry, explicit: prefix, defaultPrefix, environment });
        const identity = selected.identity;
        if (!identity || !bindingMatches(launch, identity) || identity.version !== running.version ||
            identity.inventory_sha256 !== running.inventory_sha256)
            throw new ConfigError('package.reason_conflict', {}, 'configuration_conflict');
        const launcherVerified = usableExecutable(launch.executable) && sameLaunchEntry(globalPackageBin(prefix), runningLaunch);
        let record: InstallationRecord | null = null, unreadable = false;
        try { record = readInstallation(configDir, prefix); }
        catch { unreadable = true; }
        const reviewed = reviewedInstallation(selected, record);
        const shared = knownSharedBindings(prefix, configDir, identity);
        let differentBinding: DirectInstallationReview['differentBinding'] = null;
        const other = selected.boundIdentity;
        // Node can be unavailable while the bound CLI's package is intact.
        // Its build still participates in an explicit prefix takeover.
        if (other && other.prefix !== prefix && selected.binding) {
            const [settings] = readSettings(configDir, createStorage());
            if (other.version === identity.version && other.inventory_sha256 !== identity.inventory_sha256 &&
                object(settings.statusLine) && ownedCommand(settings.statusLine.command, 'render', selected.binding))
                differentBinding = { identity: other, node: selected.binding.executable };
        }
        const requiresReview = !launcherVerified || unreadable || differentBinding !== null ||
            record?.current.version === identity.version && reviewed.state === 'conflict';
        const evidence = { ...reviewed, state: differentBinding || unreadable || reviewed.state === 'conflict' ? 'conflict' as const :
            !launcherVerified ? 'unverified' as const : reviewed.state,
            ...sharedInstallationEvidence(shared), migration_needed: needsMigration(configDir) };
        return {
            identity, evidence, differentBinding, requiresReview, registration: plannedSharedBinding(prefix, configDir),
            revision: revision({ configDir, identity, record, unreadable, launcherVerified, binding: selected.binding, boundVersion: selected.boundVersion,
                locations: observedLocations(selected), differentBinding, otherBindings: shared.bindings, unavailable: shared.unavailable,
                detached: shared.detached, indexIncomplete: shared.incomplete }),
        };
    };
}

export function describeDirectInstallation(review: DirectInstallationReview, language: Language): string[] {
    const { identity, evidence, differentBinding } = review;
    const lines = [t('package.install_identity', language, {
        version: identity.version, state: t('package.ui.identity_' + evidence.state, language),
        node: evidence.node, entry: identity.entry, inventory: evidence.inventory_sha256 ?? '—', registry: evidence.registry ?? '—',
    })];
    if (differentBinding) {
        lines.push(t('package.bound_identity', language, {
            node: differentBinding.node, entry: differentBinding.identity.entry,
            inventory: differentBinding.identity.inventory_sha256 ?? '—',
        }));
    }
    for (const location of evidence.locations) {
        if (location.entry === null && location.prefix === null) continue;
        lines.push(t('package.ui.location', language, {
            source: t('package.ui.location_' + location.source, language),
            state: t('package.ui.location_' + location.state, language),
            path: location.entry ?? location.prefix,
        }));
    }
    for (const binding of evidence.shared_bindings) lines.push(t('package.shared_refresh', language, { path: binding.config_dir }));
    if (!evidence.shared_bindings_verified) lines.push(t('package.ui.shared_bindings_unverified', language));
    return lines;
}
