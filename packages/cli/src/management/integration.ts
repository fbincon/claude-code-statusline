import * as fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { runSourceProcess, type SourceProcessResult } from '@fbincon/statusline-platform/source-process';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { PackageError, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import type { PackageIntegrationProgress, PackageIntegrationReview } from '@fbincon/statusline-core/contracts/ui';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { integrationDetail } from '../integration/mod-diagnostic.js';
import { layoutOf, layoutRecord } from '../config/layout.js';
import { safeTarget } from '../integration/paths.js';
import { type ConfigHashes } from './configuration.js';

export interface PackageIntegrationPlan {
    changes: PackageIntegrationReview;
    revision: string;
    preserveRuntimeDisablement?: true;
}

interface Receipt {
    valid: boolean;
    hashes?: ConfigHashes;
    plan?: PackageIntegrationPlan;
    progress?: PackageIntegrationProgress;
    error?: string;
    detail?: unknown;
}

function integrationReceipt(process: SourceProcessResult, path: string, onProgress?: (progress: PackageIntegrationProgress) => void): Receipt {
    if (process.reason === 'cancelled') throw new PackageError('interrupted');
    let result: Receipt | undefined;
    if (process.reason === 'completed' || process.reason === 'exit' && process.code === 2) {
        try { result = JSON.parse(readPrivateState(path, 1024 * 1024).toString('utf8')); }
        catch { /* An absent or unreadable receipt cannot confirm integration. */ }
    }
    if (result?.progress) onProgress?.(result.progress);
    if (process.reason === 'completed' && result?.valid === true) return result;
    const error = result?.error;
    const reason = error === 'installation_layout' || error === 'configuration' || error === 'conflict' ||
        error === 'runtime_disabled_refresh' ? error : 'integration_failed';
    throw new PackageError(reason, integrationDetail(result?.detail));
}

const union = <T>(first: readonly T[], second: readonly T[]): T[] => [...new Set([...first, ...second])];

function combinedPlan(transition: PackageIntegrationPlan, install: PackageIntegrationPlan): PackageIntegrationPlan {
    const a = transition.changes, b = install.changes;
    return {
        revision: revision([transition.revision, install.revision]),
        ...(transition.preserveRuntimeDisablement ? { preserveRuntimeDisablement: true } : {}),
        changes: {
            files: union(a.files, b.files), settings_fields: union(a.settings_fields, b.settings_fields),
            backups: union(a.backups, b.backups), plugins: union(a.plugins, b.plugins),
            collection: b.collection.length ? b.collection : a.collection,
            restart_required: a.restart_required || b.restart_required,
            host_verified: false, ...(b.plugin_reviews ? { plugin_reviews: b.plugin_reviews } : {}),
        },
    };
}

export function mergeIntegrationProgress(first: PackageIntegrationProgress | undefined, next: PackageIntegrationProgress): PackageIntegrationProgress {
    if (!first) return next;
    const plugins = new Map(first.plugins.map(plugin => [plugin.plugin, plugin]));
    for (const stage of next.plugins) {
        const previous = plugins.get(stage.plugin);
        plugins.set(stage.plugin, previous ? { ...stage, completed: union(previous.completed, stage.completed) } : stage);
    }
    return { files: union(first.files, next.files), backups: union(first.backups, next.backups), plugins: [...plugins.values()] };
}

export async function refreshIntegration(root: string, identity: PackageIdentity, configDir: string, host: readonly number[] | null,
    hashes: ConfigHashes, workspace: string, dryRun: boolean, environment: NodeJS.ProcessEnv, signal?: AbortSignal,
    onProcess?: (pid: number | null) => void, expected?: PackageIntegrationPlan,
    onProgress?: (progress: PackageIntegrationProgress) => void): Promise<PackageIntegrationPlan | void> {
    const id = randomUUID(), request = join(workspace, id + '-request.json'), receipt = join(workspace, id + '-result.json');
    const layout = layoutOf(configDir), marker = join(configDir, FILE_RULES.layout.path);
    safeTarget(configDir, marker);
    const bytes = readOwnedFile(marker, FILE_RULES.layout.maxBytes, 'private');
    const payload = { root, version: identity.version, entry: identity.entry, configDir, host, hashes,
        layout, selectedLayout: layoutRecord(configDir), layoutDigest: bytes && sha256(bytes) };
    let progress: PackageIntegrationProgress | undefined;
    const publish = (value: PackageIntegrationProgress) => {
        progress = mergeIntegrationProgress(progress, value);
        onProgress?.(progress);
    };
    const run = async (name: 'mod-transition-runner' | 'integration-runner', data: object, apply: boolean) => {
        fs.writeFileSync(request, JSON.stringify(data), { mode: 0o600 });
        try {
            const result = await runSourceProcess({ executable: process.execPath,
                args: [fileURLToPath(new URL('./' + name + '.js', import.meta.url)), request, receipt],
                cwd: workspace, input: '', timeoutMs: 180000, environment, signal, onProcess });
            return integrationReceipt(result, receipt, apply ? publish : undefined);
        } finally { removeTree(receipt); }
    };
    const transition = (preview: boolean, expectedRevision?: string) =>
        run('mod-transition-runner', { ...payload, dryRun: preview, expectedRevision }, !preview);
    const install = (preview: boolean, reviewedHashes: ConfigHashes, preserveRuntimeDisablement?: true) =>
        run('integration-runner', { ...payload, dryRun: preview, hashes: reviewedHashes, preserveRuntimeDisablement }, !preview);
    try {
        let transitionRevision: string | undefined;
        if (dryRun || expected) {
            const preserved = await transition(true);
            if (!preserved.hashes || !preserved.plan) throw new PackageError('integration_failed');
            const candidate = await install(true, preserved.hashes, preserved.plan.preserveRuntimeDisablement);
            if (!candidate.plan) throw new PackageError('integration_failed');
            const plan = combinedPlan(preserved.plan, candidate.plan);
            if (dryRun) return plan;
            if (expected!.revision !== plan.revision) throw new PackageError('conflict');
            transitionRevision = preserved.plan.revision;
        }
        const prepared = await transition(false, transitionRevision);
        if (!prepared.hashes || !prepared.plan) throw new PackageError('integration_failed');
        await install(false, prepared.hashes, prepared.plan.preserveRuntimeDisablement);
    }
    finally { removeTree(request); }
}
