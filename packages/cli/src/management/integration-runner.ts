// This process loads only the target package's native adapter. Do not import
// the transaction runner's platform modules here (Windows cannot unload Koffi).
import * as fs from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { CONFIGURATION_LIMIT, FILE_RULES, layoutRelative } from '@fbincon/statusline-core/config/file-rules';
import type { PackageIntegrationProgress, PackageIntegrationReview } from '@fbincon/statusline-core/contracts/ui';
import { readLimitedInput } from '@fbincon/statusline-platform/input';
import { modFailureDetail } from '../integration/mod-diagnostic.js';
import type { ChangeResult, InstallContext } from '../integration/model.js';
import { mayReplaceOrEnablePlugin } from './plugin-command.js';
const [requestPath, receipt] = process.argv.slice(2);
const request = JSON.parse(fs.readFileSync(requestPath!, 'utf8'));
const load = (path: string) => import(pathToFileURL(join(request.root, 'node_modules/@fbincon/statusline-cli/dist/src', path + '.js')).href);
let progress: PackageIntegrationProgress | undefined;
let failure = 'integration_failed';
const receiptFile = (value: object) => fs.writeFileSync(receipt!, JSON.stringify(value) + '\n', { mode: 0o600 });
const digest = (buffer: Buffer | string) => createHash('sha256').update(buffer).digest('hex');

try {
    const [{ install, installContext }, { doctor }, { safeTarget }, model] = await Promise.all([load('integration/install'), load('integration/doctor'), load('integration/paths'), load('integration/model')]);
    function current(path: string, maximum = CONFIGURATION_LIMIT): string | null {
        safeTarget(request.configDir, path);
        try {
            const stat = fs.lstatSync(path);
            if (!stat.isFile() || stat.size > maximum) throw new Error('Invalid configuration file');
            const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
            try {
                const opened = fs.fstatSync(fd);
                if (!opened.isFile() || opened.size > maximum) throw new Error('Invalid configuration file');
                const raw = readLimitedInput(maximum, fd, opened.size);
                if (raw.length > maximum) throw new Error('Configuration file is oversized');
                return digest(raw);
            } finally { fs.closeSync(fd); }
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw error;
        }
    }
    const guard = () => {
        try {
            if (current(join(request.configDir, FILE_RULES.layout.path), FILE_RULES.layout.maxBytes) !== request.layoutDigest)
                throw new Error('Configuration layout changed after review');
            for (const [name, expected] of Object.entries(request.hashes)) {
                const path = join(request.configDir, layoutRelative(request.layout, name));
                if (current(path) !== expected)
                    throw new Error('Configuration changed after review');
            }
        } catch (error) {
            failure = 'conflict';
            throw error;
        }
    };
    guard();
    if (request.layout === 'current') {
        failure = 'installation_layout';
        const { layoutOf } = await load('config/layout');
        if (typeof layoutOf !== 'function' || layoutOf(request.configDir) !== request.layout)
            throw new Error('Target package cannot open the selected layout');
        failure = 'integration_failed';
    }
    const target: InstallContext = installContext(request.configDir, { executable: process.execPath, args: [request.entry] }, request.host);
    const bindingPath = join(request.configDir, layoutRelative(request.layout, FILE_RULES.binding.path));
    // An old installer checks the names in this field even during preview. Only
    // project the intent the current runner will remove before the real install.
    const previewIO = !model.AGENT_ROWS ? { ...target.io, read(path: string) {
        const raw = target.io.read(path);
        if (!raw || path !== bindingPath) return raw;
        const binding = JSON.parse(raw.toString('utf8'));
        if (!Array.isArray(binding.refresh_disabled) || !binding.refresh_disabled.includes('statusline-agent-rows')) return raw;
        binding.refresh_disabled = binding.refresh_disabled.filter((name: string) => name !== 'statusline-agent-rows');
        if (!binding.refresh_disabled.length) delete binding.refresh_disabled;
        return Buffer.from(JSON.stringify(binding));
    } } : target.io;
    const context: InstallContext = { ...target, host(spec) {
        const host = target.host(spec);
        if (spec.name !== 'statusline-native' && spec.name !== 'statusline-runtime') return host;
        const folder = join(target.configDir, layoutRelative(request.layout, spec.name), 'plugins', spec.name);
        // Older verified installers ask for directory-submission checks on the local bundle.
        return { listing: () => host.listing(), run(args, values, json) {
            if (spec.name === 'statusline-runtime' && request.preserveRuntimeDisablement === true && mayReplaceOrEnablePlugin(args)) {
                failure = 'runtime_disabled_refresh';
                throw new Error(failure);
            }
            const bundledValidation = args.length === 3 && args[0] === 'validate' && args[1] === '--strict' && args[2] === folder;
            return host.run(bundledValidation ? ['validate', folder] : args, values, json);
        } };
    } };
    const options = { initializeDisplay: false, beforeCommit: guard };
    const reviewed: ChangeResult = install({ ...context, io: previewIO }, { ...options, dryRun: true });
    const review = reviewed.review;
    if (reviewed.failed) {
        receiptFile({ valid: false, detail: modFailureDetail(reviewed.messages) });
        process.exitCode = 2;
    } else {
        const files = review?.files.map(file => file.path) ?? reviewed.changedPaths;
        const before = new Map(files.map(path => [path, current(path)]));
        if (request.dryRun) {
            const preferences = review?.preferences;
            const changes: PackageIntegrationReview = {
                files, settings_fields: review?.settingsFields ?? [],
                backups: review?.backupPaths ?? files.filter(file => before.get(file) !== null),
                plugins: review?.plugins.map(plugin => plugin.plugin + ': ' + plugin.actions.join(', ')) ?? [],
                collection: preferences ? [`native_timing=${preferences.nativeTiming}`, `live_metrics=${preferences.liveMetrics}`,
                    `automatic_refresh=${preferences.automaticRefresh}`] : [],
                restart_required: review?.restartRequired ?? reviewed.changed,
                host_verified: false,
                ...(review ? { plugin_reviews: review.plugins } : {}),
            };
            const revision = review?.revision ?? digest(JSON.stringify([request.layoutDigest, request.hashes, [...before], changes]));
            receiptFile({ valid: true, plan: { changes, revision } });
        } else {
            const result: ChangeResult = install(context, { ...options, expectedRevision: review?.revision });
            progress = {
                files: [...new Set([...result.changedPaths, ...files.filter(file => current(file) !== before.get(file))])],
                backups: result.backupDir ? [result.backupDir] : [],
                plugins: result.pluginStages?.map(({ plugin, state, completed }) => ({ plugin, state, completed })) ?? [],
            };
            const valid = !result.failed && !doctor(context).some((row: { level: string }) => row.level === 'ERROR');
            receiptFile({ valid, ...(!valid && failure !== 'integration_failed' ? { error: failure } : {}),
                detail: result.failed ? modFailureDetail(result.messages) : undefined, progress });
            process.exitCode = valid ? 0 : 2;
        }
    }
}
catch (error) {
    if (failure === 'integration_failed' && (error as { code?: unknown })?.code === 'configuration_conflict') failure = 'conflict';
    receiptFile({ valid: false, error: failure, progress });
    process.exitCode = 2;
}
