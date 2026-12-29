import type { DisplayDraft, ProfileCollection } from '@fbincon/statusline-core/contracts/ui';
import { object } from '@fbincon/statusline-core/config/validation';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { PrivateStateError } from '@fbincon/statusline-platform/private-state';
import { layoutPath, rolePath } from '../config/layout.js';
import { configuredAgentRows } from '../config/agent-rows.js';
import { readProfiles } from '../rendering/configuration.js';
import { agentRowCapabilities, inspectAgentRowRoute } from './agent-row-route.js';
import { latestAgentRowEvidence } from './agent-row-evidence.js';
import { AGENT_ROW_EVIDENCE_FILE } from './agent-row-paths.js';
import { AGENT_ROWS, type Diagnostic, type InstallContext } from './model.js';
import { cacheOwned, owner, registered } from './mod-ownership.js';
import { bindingMatches, bindingValues } from './mods.js';
import { bundledFiles, digest } from './resources.js';
import { UnsafeArtifactPath } from './paths.js';
import { doctorRow, doctorTarget, onTarget, type DoctorDiagnostic } from './doctor-findings.js';

type DiskState = 'absent' | 'disabled' | 'mismatch' | 'suspended' | 'verified';

function agentRowDisk(context: InstallContext, settings: Record<string, unknown>, installationId: string | null): DiskState {
    const {configDir, io, version} = context;
    const marker = owner(configDir, AGENT_ROWS, io);
    const explicitlyEnabled = object(settings.enabledPlugins) && settings.enabledPlugins[AGENT_ROWS.plugin] === true;
    if (!marker) return explicitlyEnabled ? 'mismatch' : 'absent';
    if (!agentRowCapabilities(version).mod) return explicitlyEnabled ? 'mismatch' : 'suspended';
    const bundle = bundledFiles(AGENT_ROWS), manifest = bundle.inventory;
    if (marker.backend_version !== manifest.backend_version || marker.mod_version !== manifest.mod_version ||
        marker.protocol_version !== manifest.protocol_version) return 'mismatch';
    const prefix = 'plugins/' + AGENT_ROWS.name + '/';
    if (bundle.files.size + 1 !== Object.keys(marker.files).length ||
        [...bundle.files].some(([name, raw]) => marker.files[prefix + name] !== digest(raw))) return 'mismatch';
    const host = context.host(AGENT_ROWS), [markets, plugins] = host.listing();
    const [market, row] = registered(configDir, AGENT_ROWS, markets, plugins, marker);
    if (!market || !row) return 'mismatch';
    cacheOwned(configDir, AGENT_ROWS, row, marker, io, true);
    if (row.enabled !== true) return 'disabled';
    if (!installationId) return 'mismatch';
    const options = host.run(['configure', AGENT_ROWS.plugin, '--json'], undefined, true);
    return bindingMatches(options, bindingValues(context, AGENT_ROWS)) ? 'verified' : 'mismatch';
}

export function agentRowDiagnostics(context: InstallContext, settings: Record<string, unknown>, display: DisplayDraft, rows: Diagnostic[]): void {
    const checks: DoctorDiagnostic[] = [];
    try { inspectAgentRowDiagnostics(context, settings, display, readProfiles(context.configDir, context.io)[0], checks); }
    finally { rows.push(...checks.map(({ level, message }) => ({ level, message }))); }
}

export function inspectAgentRowDiagnostics(context: InstallContext, settings: Record<string, unknown>, display: DisplayDraft,
    profiles: ProfileCollection, rows: DoctorDiagnostic[]): void {
    const requested = configuredAgentRows(display, profiles);
    const route = inspectAgentRowRoute(context, settings, requested, {evidence: false});
    const legacy = route.legacyOwner ? 'owned' : settings.subagentStatusLine == null ? 'absent' : 'foreign';
    const invalidLegacy = route.legacy === 'write' && legacy !== 'owned' || route.legacy === 'remove' && legacy === 'owned';
    const warning = requested && !['legacy', 'mod-selected'].includes(route.reason);
    const routeTarget = doctorTarget('installation', 'agent-route', rolePath(context.configDir, 'agent-route'));
    onTarget(rows, routeTarget)(invalidLegacy ? 'ERROR' : warning ? 'WARN' : 'OK',
        invalidLegacy ? 'agent_row_route_conflict' : warning ? 'agent_row_route_unavailable' : 'agent_row_route_selected',
        invalidLegacy ? 'conflict' : warning ? 'unverified' : 'selected', 'agent_rows.doctor.route', {
        preference: route.preference, mode: route.mode, legacy, reason: text('agent_rows.reason.' + route.reason),
    }, invalidLegacy || warning ? 'review_installation' : null, { preference: route.preference, mode: route.mode, legacy, reason: route.reason });
    const path = layoutPath(context.configDir, AGENT_ROW_EVIDENCE_FILE), target = doctorTarget('installation', 'agent-evidence', path);
    const observe = onTarget(rows, target);
    try {
        const evidence = latestAgentRowEvidence(context.configDir, route.installationId, context.version?.join('.') ?? '');
        const when = (stamp: number | null) => stamp !== null ? new Date(stamp).toISOString() : text('diagnose.status.not_observed');
        const observed = evidence.loadedAt !== null || evidence.verifiedAt !== null;
        observe('OK', observed ? 'agent_row_session_observed' : 'agent_row_session_unobserved', observed ? 'observed' : 'not_observed',
            'agent_rows.doctor.evidence', { loaded: when(evidence.loadedAt), verified: when(evidence.verifiedAt) },
            route.mode === 'mod' && !observed ? 'restart_host' : null,
            { loaded_at: evidence.loadedAt, verified_at: evidence.verifiedAt });
    } catch (error) {
        const problem = error instanceof PrivateStateError ? error.reason : error instanceof UnsafeArtifactPath ? 'target' : 'invalid';
        const key = problem === 'permissions' ? 'evidence_permissions' :
            problem === 'target' || problem === 'owner' ? 'evidence_target' : 'evidence_invalid';
        observe('ERROR', 'agent_row_' + key, key === 'evidence_permissions' ? 'denied' : key === 'evidence_target' ? 'unsafe_target' : 'invalid',
            'agent_rows.doctor.' + key, { path }, 'check_storage');
    }
    const disk = agentRowDisk(context, settings, route.installationId);
    const wantsMod = route.mode === 'mod' || route.mode === 'standby';
    const level = disk === 'mismatch' ? 'ERROR' : wantsMod && disk !== 'verified' ? 'WARN' : 'OK';
    rows.push(doctorRow(level, 'agent_row_plugin_' + disk, doctorTarget('installation', 'agent-rows-mod', rolePath(context.configDir, 'agent-rows-mod')),
        disk === 'mismatch' ? 'different' : disk, text('agent_rows.doctor.disk', { state: text('agent_rows.disk.' + disk) }),
        level === 'OK' ? null : 'review_installation'));
}
