import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { decode } from '@fbincon/statusline-core/json';
import { object } from '@fbincon/statusline-core/config/validation';
import { normalizedPath, ownedCommand } from '@fbincon/statusline-platform/commands';
import { atomicWrite, durableUnlink, withLock } from '@fbincon/statusline-platform/files';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { assertLayoutWritable, layoutPath } from '../config/layout.js';
import { configurationLockPath, createStorage, decodeUtf8, readSettings } from '../config/storage.js';
import { atLeast } from '../config/service.js';
import { assertClear } from '../recovery/journal.js';
import { NATIVE, RUNTIME, OWNER, type InstallContext, type ModSpec } from './model.js';
import { bindingRecord } from './ownership.js';
import type { Bundle } from './resources.js';
import { safeTarget } from './transaction.js';

export const EVIDENCE_OPTION = 'installationEvidenceId';
type Plugin = 'statusline-native' | 'statusline-runtime';
type Context = Pick<InstallContext, 'configDir' | 'launch' | 'io'>;
type Observation = { host: string; loadedAt: number; usedAt: number | null };
type Authority = {
    id: string;
    build: string;
    launch: string;
    version: string;
    verified: boolean;
    hosts: Observation[];
};
type RecordSet = Partial<Record<Plugin, Authority>>;
type Status = { loadedAt: number | null; usedAt: number | null };
const ROLE = FILE_RULES['plugin-evidence'];
const MAX_HOSTS = 8;
const HOST = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const TOKEN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const exact = (value: Record<string, unknown>, keys: string) => Object.keys(value).sort().join(',') === keys;
const boundedTime = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
const canUse = (value: string): value is Plugin => value === NATIVE.name || value === RUNTIME.name;

function launchKey(directory: string, launch: LaunchSpec): string {
    return revision({ directory: normalizedPath(directory), executable: normalizedPath(launch.executable), args: launch.args });
}

function validAuthority(value: unknown): value is Authority {
    if (!object(value) || !exact(value, 'build,hosts,id,launch,verified,version') ||
        typeof value.id !== 'string' || !TOKEN.test(value.id) ||
        typeof value.build !== 'string' || !DIGEST.test(value.build) ||
        typeof value.launch !== 'string' || !DIGEST.test(value.launch) ||
        typeof value.version !== 'string' || !value.version || value.version.length > 128 ||
        typeof value.verified !== 'boolean' || !Array.isArray(value.hosts) || value.hosts.length > MAX_HOSTS) return false;
    const hosts = new Set<string>();
    for (const host of value.hosts) {
        if (!object(host) || !exact(host, 'host,loadedAt,usedAt') || typeof host.host !== 'string' || !HOST.test(host.host) ||
            !boundedTime(host.loadedAt) || host.usedAt !== null &&
                (!boundedTime(host.usedAt) || Number(host.usedAt) < Number(host.loadedAt)) || hosts.has(host.host)) return false;
        hosts.add(host.host);
    }
    return true;
}

function readPluginEvidence(directory: string): RecordSet {
    const path = layoutPath(directory, ROLE.path);
    safeTarget(directory, path);
    let raw: Buffer;
    try { raw = readPrivateState(path, ROLE.maxBytes); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
        throw error;
    }
    const json = decodeUtf8(raw);
    decode(json);
    const value: unknown = JSON.parse(json);
    if (!object(value) || !exact(value, 'installations,owner,schema_version') || value.owner !== OWNER ||
        value.schema_version !== 1 || !object(value.installations) ||
        !Object.entries(value.installations).every(([plugin, authority]) => canUse(plugin) && validAuthority(authority)))
        throw new Error('Invalid plugin session evidence: ' + path);
    return value.installations as RecordSet;
}

/** Both installation authorization and later observations use the configuration lock. */
function writePluginEvidence(directory: string, records: RecordSet): void {
    assertLayoutWritable(directory, ROLE.path);
    const path = layoutPath(directory, ROLE.path);
    safeTarget(directory, path);
    if (!Object.keys(records).length) {
        durableUnlink(path);
        return;
    }
    const bytes = Buffer.from(JSON.stringify({ owner: OWNER, schema_version: 1, installations: records }) + '\n');
    if (bytes.length > ROLE.maxBytes) throw new Error('Plugin session evidence exceeds its storage limit');
    atomicWrite(path, bytes);
}

export function evidenceSupported(spec: ModSpec, bundle: Bundle): boolean {
    if (!canUse(spec.name)) return false;
    const manifest = JSON.parse(decodeUtf8(bundle.files.get('.claude-plugin/plugin.json')!)) as { userConfig?: unknown };
    return object(manifest.userConfig) && Object.hasOwn(manifest.userConfig, EVIDENCE_OPTION);
}

function buildKey(bundle: Bundle): string {
    const manifest = bundle.files.get('resource-manifest.json');
    return manifest ? sha256(manifest) : revision(bundle.inventory);
}

export function currentPluginAuthority(context: Context, spec: ModSpec, bundle: Bundle): Authority | null {
    if (!canUse(spec.name) || !evidenceSupported(spec, bundle)) return null;
    const found = readPluginEvidence(context.configDir)[spec.name];
    return found?.build === buildKey(bundle) && found.launch === launchKey(context.configDir, context.launch) ? found : null;
}

export function evidencePlan(context: Context, spec: ModSpec, bundle: Bundle | undefined, remove: boolean,
    renew: boolean): { path: string; signature: string | null; change: 'create' | 'replace' | 'remove' | null } | null {
    if (!canUse(spec.name)) return null;
    const all = readPluginEvidence(context.configDir), found = all[spec.name];
    const path = layoutPath(context.configDir, ROLE.path);
    const signature = found ? revision([found.id, found.build, found.launch, found.verified]) : null;
    if (remove) return { path, signature, change: !found ? null : Object.keys(all).length === 1 ? 'remove' : 'replace' };
    if (!bundle || !evidenceSupported(spec, bundle)) return { path, signature, change: null };
    const current = !!found && found.build === buildKey(bundle) && found.launch === launchKey(context.configDir, context.launch) && found.verified;
    return { path, signature, change: current && !renew ? null : Object.keys(all).length ? 'replace' : 'create' };
}

/** A newer or newly installed resource generation does not inherit observations from an earlier session. */
export function authorizePluginEvidence(context: Context, spec: ModSpec, bundle: Bundle, renew: boolean): string | null {
    if (!canUse(spec.name) || !evidenceSupported(spec, bundle)) return null;
    const directory = context.configDir, plugin = spec.name;
    return context.io.lock(directory, () => {
        const records = readPluginEvidence(directory), before = records[plugin];
        const build = buildKey(bundle), launch = launchKey(directory, context.launch);
        if (!renew && before?.build === build && before.launch === launch) return before.id;
        const id = randomUUID();
        records[plugin] = { id, launch, build, version: bundle.inventory.backend_version, verified: false, hosts: [] };
        writePluginEvidence(directory, records);
        return id;
    });
}

export function confirmPluginEvidence(context: Context, spec: ModSpec, id: string): void {
    if (!canUse(spec.name)) return;
    const directory = context.configDir, plugin = spec.name;
    context.io.lock(directory, () => {
        const records = readPluginEvidence(directory), record = records[plugin];
        if (!record || record.id !== id) throw new Error('Plugin evidence authorization changed before confirmation');
        if (record.verified) return;
        record.verified = true;
        writePluginEvidence(directory, records);
    });
}

export function revokePluginEvidence(context: Context, spec: ModSpec): boolean {
    if (!canUse(spec.name) || !readPluginEvidence(context.configDir)[spec.name]) return false;
    const directory = context.configDir, plugin = spec.name;
    return context.io.lock(directory, () => {
        const records = readPluginEvidence(directory);
        if (!records[plugin]) return false;
        delete records[plugin];
        writePluginEvidence(directory, records);
        return true;
    });
}

export interface EvidenceRequest { id: string; host_version: string }
export function evidenceRequest(input: unknown): EvidenceRequest | null {
    if (!object(input) || !exact(input, 'host_version,id') || typeof input.id !== 'string' || !TOKEN.test(input.id) ||
        typeof input.host_version !== 'string' || !HOST.test(input.host_version)) return null;
    return { id: input.id, host_version: input.host_version };
}

export function currentPluginEvidence(context: Context, spec: ModSpec, bundle: Bundle, host: string): Status {
    const active = currentPluginAuthority(context, spec, bundle);
    const observed = active?.verified ? active.hosts.find(evidence => evidence.host === host) : undefined;
    return { loadedAt: observed?.loadedAt ?? null, usedAt: observed?.usedAt ?? null };
}

/** Private Mod callers may report a matching installation after a real callback. */
export function recordPluginEvidence(context: Context, spec: ModSpec, request: EvidenceRequest, used: boolean,
    now = Date.now()): { loaded: boolean; used: boolean } | undefined {
    if (!canUse(spec.name) || !boundedTime(now)) return;
    const directory = context.configDir, plugin = spec.name;
    if (!atLeast(request.host_version.split('.').map(Number), spec.minimum)) return;
    try {
        if (!readPluginEvidence(directory)[plugin]) return;
        const lock = configurationLockPath(directory);
        safeTarget(directory, lock);
        if (!existsSync(lock)) return;
        return withLock(lock, () => {
            assertClear(directory);
            if (configurationLockPath(directory) !== lock) return;
            const records = readPluginEvidence(directory), record = records[plugin];
            if (!record?.verified || record.id !== request.id || record.launch !== launchKey(directory, context.launch)) return;
            const binding = bindingRecord(directory, context.io);
            if (!binding || binding.backend_version !== record.version || launchKey(directory, binding.launch as LaunchSpec) !== record.launch) return;
            if (Array.isArray(binding.refresh_disabled) && binding.refresh_disabled.includes(plugin)) return;
            const [settings] = readSettings(directory, context.io);
            if (settings.disableAllHooks === true || !object(settings.enabledPlugins) || settings.enabledPlugins[spec.plugin] !== true ||
                !object(settings.statusLine) || !ownedCommand(settings.statusLine.command, 'render', context.launch)) return;
            const found = record.hosts.find(item => item.host === request.host_version);
            if (!found) {
                record.hosts = record.hosts.slice(-(MAX_HOSTS - 1));
                record.hosts.push({ host: request.host_version, loadedAt: now, usedAt: used ? now : null });
            } else if (used && found.usedAt === null && now >= found.loadedAt) found.usedAt = now;
            else return { loaded: true, used: found.usedAt !== null };
            writePluginEvidence(directory, records);
            return { loaded: true, used };
        }, true);
    } catch {
        // An unconfirmed observation must never interrupt a valid Mod callback.
        return undefined;
    }
}

/** Runtime loads this installed entry only on an explicit Mod evidence request. */
export function recordRuntimeEvidence(configDir: string, launch: LaunchSpec, request: EvidenceRequest, used: boolean, now: number) {
    return recordPluginEvidence({ configDir, launch, io: createStorage() }, RUNTIME, request, used, now);
}
