import { activeExecution } from './execution.js';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { VERSION } from '@fbincon/statusline-core/release';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { compatibility, runtimeCompatibility } from '@fbincon/statusline-core/management/compatibility';
import { EDITOR_SHORTCUTS_FILENAME } from '@fbincon/statusline-core/contracts/ui';
import type { PackageHistoryRow, PackageStatus } from '@fbincon/statusline-core/contracts/ui';
import { globalPackageRoot, productIdentity, productRoot, readPackageManifest } from '@fbincon/statusline-platform/npm';
import { resolvedPath, which } from '@fbincon/statusline-platform/commands';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { processAlive } from '@fbincon/statusline-platform/processes';
import { previousBinding } from '../integration/ownership.js';
import { safeTarget } from '../integration/paths.js';
import { createStorage } from '../config/storage.js';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { packageConfigurationBytes, packagePreferenceTargets, configurationHashes, reviewConfiguration, readSnapshot, type ConfigBytes, type PackagePreferenceTarget } from './configuration.js';
import { MANAGEMENT_ROOT, operationPath, pendingPath, readInstallation, readOperation, type PackageOperation } from './store.js';
export interface InspectionContext {
    configDir: string;
    origin: string;
    hostVersion: () => readonly number[] | null;
}
export const packageReason = (error: unknown): string => error instanceof PackageError ? error.code : 'io_error';
function prefixFor(entry: string): string | null {
    const root = productRoot(resolvedPath(entry));
    if (!root)
        return null;
    let prefix = root;
    for (let i = 0; i < (process.platform === 'win32' ? 3 : 4); i++)
        prefix = dirname(prefix);
    return resolvedPath(globalPackageRoot(prefix)) === root ? prefix : null;
}
export function inspectPackage(context: InspectionContext, explicit: string | null = null, offset = 0): PackageStatus {
    const reasons: string[] = [], { configDir } = context;
    let prefix: string | null = explicit ? resolvedPath(explicit) : null;
    if (!prefix) {
        const candidates = new Set<string>();
        try {
            const binding = previousBinding(configDir, createStorage());
            const path = binding?.args.length === 1 ? binding.args[0] : binding?.executable;
            for (const entry of [path, context.origin, which('claude-statusline')])
                if (entry) {
                    const candidate = prefixFor(entry);
                    if (candidate)
                        candidates.add(candidate);
                }
        }
        catch (error) {
            reasons.push(packageReason(error));
        }
        if (candidates.size === 1)
            prefix = [...candidates][0]!;
        else
            reasons.push(candidates.size ? 'prefix_ambiguous' : 'not_installed');
    }
    let identity: ReturnType<typeof productIdentity> = null, history: ReturnType<typeof readInstallation> = null, pending: PackageOperation | null = null;
    let integrated = false;
    let host: string | null = null;
    try {
        host = context.hostVersion()?.join('.') ?? null;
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
    if (prefix) {
        try {
            identity = productIdentity(globalPackageRoot(prefix), prefix);
            if (!identity)
                reasons.push('not_installed');
            else {
                // npm manifests are ordinary public package files, not private journals.
                const manifest = readPackageManifest(identity.root);
                const declared = compatibility(manifest.statuslineCompatibility, identity.version);
                const binding = previousBinding(configDir, createStorage());
                reasons.push(...runtimeCompatibility(declared, process.versions.node, process.platform + '-' + process.arch, host, binding !== null));
                if (binding && (binding.args.length !== 1 || resolvedPath(binding.args[0]!) !== identity.entry))
                    reasons.push('prefix_ambiguous');
                else integrated = binding !== null;
                if (bytes) {
                    const review = reviewConfiguration(bytes, declared);
                    if (review.conflicts.some(name => name !== EDITOR_SHORTCUTS_FILENAME)) reasons.push('configuration');
                    if (review.scopeLabelSchema) reasons.push('scope_label_schema');
                    if (review.shortcutSchema) reasons.push('shortcut_schema');
                }
            }
        }
        catch (error) {
            reasons.push(packageReason(error));
        }
        try {
            history = readInstallation(configDir, prefix);
            if (history && (!identity || history.current.version !== identity.version || history.current.inventory_sha256 !== identity.inventory_sha256 || history.current.entry !== identity.entry)) {
                reasons.push('conflict');
                history = null;
            }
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
    const folder = join(configDir, MANAGEMENT_ROOT, 'transactions');
    try {
        safeTarget(configDir, folder);
        if (fs.existsSync(folder)) {
            const ids = fs.readdirSync(folder).filter(id => /^pkg-[0-9a-f-]{36}$/u.test(id)).sort();
            const selected=ids.flatMap(id=>{
                try{const path=join(folder,id,'operation.json');safeTarget(configDir,path);const raw=JSON.parse(readPrivateState(path,1024*1024).toString('utf8'));return raw.prefix===prefix?[{id,created:typeof raw.created==='string'?raw.created:''}]:[];}
                catch{return [{id,created:''}];}
            }).sort((a,b)=>b.created.localeCompare(a.created)||a.id.localeCompare(b.id));
            total=selected.length;
            if(prefix)for(const {id}of selected.slice(offset,offset+16)){
                try{records.push(row(readOperation(configDir,prefix,id)));}
                catch{records.push({id,version:null,created:null,stage:'invalid',backup:'invalid',running:false});}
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
    return { version: 1, execution, backend_version: VERSION, captured_at: new Date().toISOString(),
        revision: sha256(JSON.stringify({ identity, history, pending, hashes, prefix, configDir, host, preferences })), prefix, entry: identity?.entry ?? null, config_dir: configDir,
        current: identity?.version ?? null, previous: history?.previous?.version ?? null, channel: history?.channel ?? null, node_version: process.versions.node, host,
        compatible: !!identity && !unique.length, reasons: unique, pending: pending ? row(pending) : null, history: records, offset, total };
}
