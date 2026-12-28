import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { agentRowCapabilities } from '@fbincon/statusline-core/integration/agent-row-capabilities';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { MAX_PROFILES_BYTES, PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { lock } from '@fbincon/statusline-platform/files';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { createStorage, jsonBytes, readSettings, type Storage } from '../config/storage.js';
import { assertLayoutWritable, layoutPath, rolePath } from '../config/layout.js';
import { assertClear } from '../recovery/journal.js';
import { AGENT_ROWS, VERSION } from './model.js';
import { owner } from './mod-ownership.js';
import { BINDING_FILE, bindingRecord } from './ownership.js';
import { commit, safeTarget } from './transaction.js';
import { isGeneration, isHost, privateJson, readAgentRowRoute, routeChange, routeSnapshot, type AgentRowMode } from './agent-row-state.js';
import { addSession, findSession, readEvidence, saveEvidence, type AgentRowIdentity } from './agent-row-evidence.js';
import { AGENT_ROW_EVIDENCE_FILE, AGENT_ROW_ROUTE_FILE } from './agent-row-paths.js';
import { hasAgentRowOptions, ownedLegacyLaunch, reviewedLegacyLaunch } from './agent-row-ownership.js';
export type { AgentRowIdentity };

const CONFIG_LIMIT = FILE_RULES.display.maxBytes;
const CONFIRMATION_LIFETIME_MS = 120_000;
// Settings, bindings and plugin resources are normal installation artifacts; only
// our route and its changing session receipt require private-state permissions.
const io: Storage = { ...createStorage(), read: path => readBoundedRegularFile(path, CONFIG_LIMIT) };

function validIdentity(identity: AgentRowIdentity): boolean {
    return typeof identity.session_id === 'string' && identity.session_id.length > 0 && identity.session_id.length <= 256 &&
        !/[\u0000-\u001f]/u.test(identity.session_id) && isHost(identity.host_version) &&
        agentRowCapabilities(identity.host_version.split('.').map(Number)).mod &&
        identity.backend_version === VERSION && isGeneration(identity.installation_id) &&
        typeof identity.cwd === 'string' && identity.cwd.length > 0 && !identity.cwd.includes('\0');
}

function current(directory: string, identity: AgentRowIdentity) {
    if (!validIdentity(identity)) return null;
    const before = routeSnapshot(directory), state = before.state;
    if (!state || state.installationId !== identity.installation_id || state.backendVersion !== identity.backend_version ||
        (state.mode !== 'standby' && state.mode !== 'mod')) return null;
    const binding = bindingRecord(directory, io);
    if (!binding || binding.backend_version !== VERSION || state.launchRevision !== revision(binding.launch) ||
        Array.isArray(binding.refresh_disabled) && binding.refresh_disabled.includes(AGENT_ROWS.name)) return null;
    safeTarget(directory, join(directory, 'settings.json'));
    const [settings, settingsRaw] = readSettings(directory, io);
    // Check the next session's settings as well as the running plugin's identity.
    if (!settingsRaw || settings.disableAllHooks === true ||
        !hasAgentRowOptions(settings, { configDir: directory, launch: binding.launch as LaunchSpec }, identity.installation_id)) return null;
    const callback = settings.subagentStatusLine;
    if (state.mode === 'standby') {
        if (!reviewedLegacyLaunch(callback, state)) return null;
    } else if (callback != null) return null;
    return { before, state, settings, settingsRaw, mode: state.mode as 'standby' | 'mod' };
}

type Checked = NonNullable<ReturnType<typeof current>>;

function installedResourcesMatch(directory: string, checked: Checked): boolean {
    const marker = owner(directory, AGENT_ROWS, io);
    if (!marker || marker.suspended || marker.protocol_version !== AGENT_ROWS.protocol ||
        marker.backend_version !== VERSION || marker.mod_version !== VERSION) return false;
    if (!checked.state.resourceRevision) return true;
    const path = rolePath(directory, 'agent-rows-mod', 'plugins', AGENT_ROWS.name, 'resource-manifest.json');
    safeTarget(directory, path);
    const manifest = readBoundedRegularFile(path, 256 * 1024);
    return !!manifest && revision(privateJson(manifest)) === checked.state.resourceRevision;
}

function reviewRevision(directory: string, identity: AgentRowIdentity, checked: Checked): string {
    function configHash(name: string, maximum: number): string | null {
        const path = layoutPath(directory, name);
        safeTarget(directory, path);
        const raw = readBoundedRegularFile(path, maximum);
        return raw === null ? null : sha256(raw);
    }
    return revision([checked.state, identity.host_version, identity.cwd,
        configHash(CONFIG_FILENAME, CONFIG_LIMIT), configHash(PROFILES_FILENAME, MAX_PROFILES_BYTES)]);
}

/** Match install/recover lock order. A concurrent installation gets priority over
 * a host observation; the Mod can retry on its next eligible batch. */
function underInstallLock<T>(directory: string, action: () => T): T {
    const path = rolePath(directory, 'admin-lock');
    safeTarget(directory, path);
    const release = lock(path, true);
    try {
        return io.lock(directory, () => {
            assertClear(directory);
            assertLayoutWritable(directory, BINDING_FILE);
            assertLayoutWritable(directory, AGENT_ROW_ROUTE_FILE);
            assertLayoutWritable(directory, AGENT_ROW_EVIDENCE_FILE);
            return action();
        });
    } finally { release(); }
}

export function agentRowAccess(directory: string, identity: AgentRowIdentity, requireSession?: 'loaded' | 'verified', expectedReview?: string): AgentRowMode {
    const checked = current(directory, identity);
    if (!checked) return 'pass';
    if (requireSession) {
        const session = findSession(readEvidence(directory, identity.installation_id), identity);
        if (!session || requireSession === 'verified' && session.verifiedAt === null) return 'pass';
    }
    if (expectedReview !== undefined) {
        assertClear(directory);
        if (reviewRevision(directory, identity, checked) !== expectedReview) return 'pass';
    }
    return checked.mode;
}

/** Only relevant to a zero row limit. A saved preference alone cannot hide the host's own rows. */
export function managesAgentRows(directory: string, input: Record<string, unknown>, at = Date.now()): boolean {
    if (!isHost(input.version) || typeof input.session_id !== 'string' || !input.session_id) return false;
    const caps = agentRowCapabilities(input.version.split('.').map(Number));
    try {
        const route = readAgentRowRoute(directory);
        if (caps.mod && route?.installationId && route.mode === 'mod') {
            const identity = { session_id: input.session_id, host_version: input.version,
                backend_version: VERSION, installation_id: route.installationId, cwd: directory };
            if (current(directory, identity)?.mode !== 'mod') return false;
            const session = findSession(readEvidence(directory, route.installationId), identity);
            return !!session && session.verifiedAt !== null &&
                session.verifiedAt >= session.loadedAt && session.verifiedAt <= at;
        }
        if (!caps.legacy) return false;
        const [settings] = readSettings(directory, io);
        const binding = bindingRecord(directory, io);
        return settings.disableAllHooks !== true && binding?.backend_version === VERSION &&
            !!ownedLegacyLaunch({ configDir: directory, io, launch: binding.launch as LaunchSpec }, settings.subagentStatusLine, route);
    } catch {
        // Missing, replaced or unreadable installation state cannot establish ownership.
        return false;
    }
}

export function agentRowLoaded(directory: string, identity: AgentRowIdentity): AgentRowMode {
    if (!current(directory, identity)) return 'pass';
    return underInstallLock(directory, () => {
        const now = current(directory, identity);
        if (!now || !installedResourcesMatch(directory, now)) return 'pass';
        const evidence = readEvidence(directory, identity.installation_id);
        // Claude can resume a saved session in a new process. Each load verifies
        // the current resources even if this session id was observed previously.
        const session = findSession(evidence, identity);
        if (session) {
            // The previous process's first successful row cannot certify this load.
            session.loadedAt = Date.now();
            session.verifiedAt = null;
            session.confirmation = null;
        }
        else addSession(evidence, identity, Date.now());
        saveEvidence(directory, evidence);
        return now.mode;
    });
}

/** Capture the reviewed input before rendering. Once this session is verified, a
 * regular frame only needs read-only route and evidence snapshots. */
export function beginAgentRowBatch(directory: string, identity: AgentRowIdentity): { mode: AgentRowMode; revision?: string } {
    const checked = current(directory, identity);
    if (!checked) return { mode: 'pass' };
    const session = findSession(readEvidence(directory, identity.installation_id), identity);
    if (!session) return { mode: 'pass' };
    return session.verifiedAt === null ?
        { mode: checked.mode, revision: reviewRevision(directory, identity, checked) } : { mode: checked.mode };
}

/** Only called after at least one applicable row (including an intentional hide)
 * was rendered successfully from the reviewed batch. No row content is stored. */
export function confirmAgentRowBatch(directory: string, identity: AgentRowIdentity, expected: string): string | undefined {
    if (!current(directory, identity)) return;
    return underInstallLock(directory, () => {
        const checked = current(directory, identity);
        if (!checked || reviewRevision(directory, identity, checked) !== expected) return;
        const evidence = readEvidence(directory, identity.installation_id);
        const row = findSession(evidence, identity);
        if (!row || row.verifiedAt !== null) return;
        const now = Date.now();
        if (row.confirmation && row.confirmation.revision === expected && row.confirmation.expiresAt > now) return row.confirmation.token;
        row.confirmation = { token: randomUUID(), expiresAt: now + CONFIRMATION_LIFETIME_MS, revision: expected };
        saveEvidence(directory, evidence);
        return row.confirmation.token;
    });
}

/** Called outside the render event. This consumes one successful session batch
 * and completes only the previously authorized installation's owned handoff. */
export function agentRowReady(directory: string, identity: AgentRowIdentity, confirmation: unknown): AgentRowMode {
    if (!isGeneration(confirmation) || !current(directory, identity)) return 'pass';
    return underInstallLock(directory, () => {
        const checked = current(directory, identity);
        if (!checked) return 'pass';
        const evidence = readEvidence(directory, identity.installation_id);
        const row = findSession(evidence, identity);
        if (!row) return 'pass';
        if (row.verifiedAt !== null) return checked.mode;
        const now = Date.now(), ticket = row.confirmation;
        if (!ticket || ticket.token !== confirmation || ticket.expiresAt <= now ||
            ticket.revision !== reviewRevision(directory, identity, checked) || !installedResourcesMatch(directory, checked))
            return checked.mode === 'standby' ? 'standby' : 'pass';
        if (checked.mode === 'standby') {
            const state = { ...checked.state, mode: 'mod' as const, reason: 'mod-selected' as const,
                legacyRevision: null, legacyLaunch: null };
            const change = routeChange(directory, checked.before, state)!;
            const updated = { ...checked.settings };
            delete updated.subagentStatusLine;
            commit(directory, 'agent-row-handoff', [
                { name: 'settings.json', path: join(directory, 'settings.json'), raw: checked.settingsRaw, desired: jsonBytes(updated) },
                change,
            ], io);
        }
        row.confirmation = null;
        row.verifiedAt = now;
        saveEvidence(directory, evidence);
        return 'mod';
    });
}
