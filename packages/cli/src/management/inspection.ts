import { activeExecution } from './execution.js';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { VERSION } from '@fbincon/statusline-core/release';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { compatibility, runtimeCompatibility } from '@fbincon/statusline-core/management/compatibility';
import { EDITOR_SHORTCUTS_FILENAME } from '@fbincon/statusline-core/contracts/ui';
import type { PackageHistoryRow, PackageStatus } from '@fbincon/statusline-core/contracts/ui';
import { npmDefaultPrefix, readPackageManifest } from '@fbincon/statusline-platform/npm';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { processAlive } from '@fbincon/statusline-platform/processes';
import { safeTarget } from '../integration/paths.js';
import { needsMigration, layoutOf } from '../config/layout.js';
import { installContext } from '../integration/install.js';
import { inspectPluginReviews } from '../integration/plugin-review.js';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { packageConfigurationBytes, packagePreferenceTargets, configurationHashes, reviewConfiguration, readSnapshot, type ConfigBytes, type PackagePreferenceTarget } from './configuration.js';
import { operationPath, packageHistoryEntries, pendingPath, readInstallation, readOperation, type PackageOperation } from './store.js';
import { bindingMatches, observedLocations, reviewedInstallation, selectInstallation } from './identity.js';
import { knownSharedBindings, sharedInstallationEvidence, unobservedSharedBindings } from './shared-bindings.js';
export interface InspectionContext {
    configDir: string;
    origin: string;
    hostVersion: () => readonly number[] | null;
    environment?: NodeJS.ProcessEnv;
    npmDefault?: string | null;
}
export const packageReason = (error: unknown): string => error instanceof PackageError ? error.code : 'io_error';
export function inspectPackage(context: InspectionContext, explicit: string | null = null, offset = 0, includeDefault = explicit === null): PackageStatus {
    const { configDir } = context, environment = context.environment ?? process.env;
    const selection = selectInstallation({ configDir, origin: context.origin, explicit, environment,
        defaultPrefix: context.npmDefault !== undefined ? context.npmDefault : includeDefault ? npmDefaultPrefix(environment) : null });
    const { prefix, identity } = selection, reasons = [...selection.reasons];
    let history: ReturnType<typeof readInstallation> = null, pending: PackageOperation | null = null;
    const integrated = !!(selection.binding && identity && bindingMatches(selection.binding, identity));
    if (!identity && !reasons.length) reasons.push('not_installed');
    let host: string | null = null, hostVersion: readonly number[] | null = null;
    try {
        hostVersion = context.hostVersion();
        host = hostVersion?.join('.') ?? null;
    }
    catch {
        reasons.push('host');
    }
    let bytes: ConfigBytes | undefined, hashes: Record<string, string | null> = {};
    try {
        bytes = packageConfigurationBytes(configDir);
        hashes = configurationHashes(bytes);
    }
    catch (error) {
        reasons.push(packageReason(error));
    }
    if (identity) {
        try {
            const manifest = readPackageManifest(identity.root);
            const declared = compatibility(manifest.statuslineCompatibility, identity.version);
            reasons.push(...runtimeCompatibility(declared, process.versions.node, process.platform + '-' + process.arch, host, integrated));
            if (bytes) {
                const review = reviewConfiguration(bytes, declared);
                if (review.conflicts.some(name => name !== EDITOR_SHORTCUTS_FILENAME)) reasons.push('configuration');
                if (review.scopeLabelSchema) reasons.push('scope_label_schema');
                if (review.shortcutSchema) reasons.push('shortcut_schema');
            }
        }
        catch (error) {
            reasons.push(packageReason(error));
        }
    }
    if (prefix) {
        try {
            history = readInstallation(configDir, prefix);
        }
        catch (error) {
            reasons.push(packageReason(error));
        }
        try {
            if (fs.existsSync(pendingPath(prefix)))
                pending = readOperation(configDir, prefix);
        }
        catch (error) {
            reasons.push(packageReason(error));
        }
    }
    const reviewed = reviewedInstallation(selection, history);
    if (reviewed.state === 'conflict') reasons.push('conflict');
    const shared = prefix ? knownSharedBindings(prefix, configDir, identity) : unobservedSharedBindings();
    let migration = false, layout: string | null = null;
    try { layout = layoutOf(configDir); migration = needsMigration(configDir); }
    catch (error) { reasons.push(packageReason(error)); }
    const installation: NonNullable<PackageStatus['installation']> = {
        ...reviewed, ...sharedInstallationEvidence(shared), migration_needed: migration,
    };
    if (includeDefault && identity) {
        const launch = integrated ? selection.binding! : { executable: process.execPath, args: [identity.entry] };
        try { installation.plugins = inspectPluginReviews(installContext(configDir, launch, hostVersion), identity); }
        catch { /* Unreadable configuration cannot confirm plugin evidence. */ }
    }
    const row = (operation: PackageOperation): PackageHistoryRow => {
        let backup: PackageHistoryRow['backup'] = 'missing';
        if (operation.snapshot)
            try {
                readSnapshot(configDir, dirname(operationPath(operation)), operation.snapshot);
                backup = 'verified';
            }
            catch {
                backup = 'invalid';
            }
        const states=(operation.executors??[]).map(p=>processAlive(p.pid,p.token));
        const stage = operation.stage === 'complete' && !operation.after && operation.results?.error === 'conflict' ? 'reviewed' : operation.stage;
        return { id: operation.id, version: operation.version, created: operation.created, stage, backup,
            running: states.includes(true)?true:states.includes(null)?null:false };
    };
    const records: PackageHistoryRow[] = [];
    let total = 0;
    try {
        if (prefix) {
            const selected = packageHistoryEntries(configDir, 'transactions').flatMap(({ name: id, path: directory }) => {
                try {
                    const path = join(directory, 'operation.json');
                    safeTarget(configDir, path);
                    const raw = JSON.parse(readPrivateState(path, 1024 * 1024).toString('utf8'));
                    return raw.prefix === prefix ? [{ id, created: typeof raw.created === 'string' ? raw.created : '' }] : [];
                } catch {
                    return [{ id, created: '' }];
                }
            }).sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
            total=selected.length;
            for (const { id } of selected.slice(offset, offset + 16)) {
                try { records.push(row(readOperation(configDir, prefix, id))); }
                catch { records.push({ id, version: null, created: null, stage: 'invalid', backup: 'invalid', running: false }); }
            }
        }
    }
    catch (error) {
        reasons.push(packageReason(error));
    }
    let execution:import('@fbincon/statusline-core/contracts/ui').PackageExecution|null=null;
    if(prefix)try{execution=activeExecution(configDir,prefix);}catch(error){reasons.push(packageReason(error));}
    let preferences: PackagePreferenceTarget[] | null | undefined;
    if (integrated && !pending) {
        // A separately approved editor review must also notice a changed
        // permission or a same-byte replacement. Keep the public check read-only.
        try { preferences = packagePreferenceTargets(configDir); }
        catch { preferences = null; }
    }
    const unique = [...new Set(reasons)];
    const recorded = reviewed.state === 'conflict' ? null : history;
    return { version: 1, execution, backend_version: VERSION, captured_at: new Date().toISOString(),
        revision: sha256(JSON.stringify({ identity, history, pending, hashes, prefix, configDir, host, preferences, layout,
            node: installation.node, binding: selection.binding, boundVersion: selection.boundVersion, boundIdentity: selection.boundIdentity,
            locations: observedLocations(selection), shared })), prefix, entry: identity?.entry ?? null, config_dir: configDir,
        current: identity?.version ?? null, previous: recorded?.previous?.version ?? null, channel: recorded?.channel ?? null, node_version: process.versions.node, host,
        compatible: !!identity && !unique.length, reasons: unique, pending: pending ? row(pending) : null, history: records, offset, total, installation };
}
