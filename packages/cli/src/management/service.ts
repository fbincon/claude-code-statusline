import { phaseMarker } from '@fbincon/statusline-platform/performance';
import * as fs from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { PackageError, type PackageIdentity, type PackageReview } from '@fbincon/statusline-core/management/package';
import { compatibility, compareVersions, runtimeCompatibility } from '@fbincon/statusline-core/management/compatibility';
import { FILE_RULES, PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { EDITOR_SHORTCUTS_FILENAME } from '@fbincon/statusline-core/contracts/ui';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { Npm, productIdentity, productRoot, writablePrefix, within, verifyArchive, globalPackageRoot, readPackageManifest, type NpmLayout, type RegistryPackage } from '@fbincon/statusline-platform/npm';
import { lock, atomicWrite, FileLockBusyError, privateDirectory } from '@fbincon/statusline-platform/files';
import { copyPackage } from '@fbincon/statusline-platform/package-copy';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { detectClaudeVersion, resolveConfigDirectory, resolvedPath } from '@fbincon/statusline-platform/commands';
import { readPreferences } from '../config/preferences.js';
import { storageRoots } from '../config/file-locations.js';
import { probeStorageDirectories, unusableStorageDirectory } from '@fbincon/statusline-platform/file-locations';
import { configurationLockPath, createStorage } from '../config/storage.js';
import { cliCommandHint } from '../integration/command-hint.js';
import { assertClear } from '../recovery/journal.js';
import { safeTarget } from '../integration/paths.js';
import { managementOptions, type ManagementOptions } from './arguments.js';
import { confirmPackage } from './first-entry.js';
import { pendingPath, startOperation, saveOperation, recordInstallation, finishOperation, operationPath, readInstallation, readOperation, observeOperation, type PackageOperation } from './store.js';
import { packageConfigurationBytes, packageLayoutCompatible, packagePreferenceTargets, configurationHashes, reviewConfiguration, assertConfiguration, assertReviewedShortcuts, saveSnapshot, type ConfigHashes, type PackagePreferenceTarget } from './configuration.js';
import { mergeIntegrationProgress, refreshIntegration, type PackageIntegrationPlan } from './integration.js';
import { restoreConfiguration } from './restore.js';
import { ArgumentError } from '../config/arguments.js';
import { processAlive, processToken } from '@fbincon/statusline-platform/processes';
import { assertLayoutWritable, layoutOf, needsMigration } from '../config/layout.js';
import { bindingMatches, compareTargetBuild, observedLocations, packageEntryPath, reviewedInstallation, sameIdentity, selectInstallation } from './identity.js';
import { knownSharedBindings, noteSharedBinding, sharedInstallationEvidence, type SharedBindings } from './shared-bindings.js';
import type { PackageInstallationEvidence } from '@fbincon/statusline-core/contracts/ui';
export interface ManagementEnvironment {
    origin: string;
    /** The editor can ask to verify the archive after a metadata check,
     * including when the registry and the local record already agree. */
    verifyArtifact?: boolean;
    signal?: AbortSignal;
    review?: (review: PackageReview | import('./restore.js').ConfigurationRestoreReview) => void;
    failure?: (reason: string) => void;
    stdout: (text: string) => void;
    stderr: (text: string) => void;
    environment?: NodeJS.ProcessEnv;
    tty?: boolean;
    npm?: Npm;
    confirm?: () => Promise<boolean>;
    host?: () => readonly number[] | null;
    integrate?: typeof refreshIntegration;
    beforeMutation?: (review: PackageReview) => void;
    operationStarted?: (operation: PackageOperation) => void;
    checkpoint?: (stage: string, operation: PackageOperation) => void;
}
export function mutationAuthorized(flags: ManagementOptions, tty: boolean): void {
    if (flags.check || flags.dryRun)
        return;
    if (!tty && (!flags.yes || !flags.prefix || !flags.restoreConfig && !flags.version))
        throw new PackageError('noninteractive');
}
function lockConfiguration(directory: string): () => void {
    const path = configurationLockPath(directory);
    safeTarget(directory, path);
    privateDirectory(dirname(path));
    return lock(path, true);
}
/** Only for a new transaction, under both locks, before dispatching any replacement. */
function closeRejectedReview(operation: PackageOperation, layout: NpmLayout): boolean {
    if (!operation.before || operation.after || operation.stage !== 'installing') return false;
    const recorded = readOperation(operation.configDir, operation.prefix);
    if (JSON.stringify(recorded) !== JSON.stringify(operation) ||
        recorded.executors?.some(p => p.pid !== process.pid || p.token !== processToken(process.pid))) return false;
    const current = productIdentity(layout.root, layout.prefix);
    if (!current || !sameIdentity(current, operation.before)) return false;
    // Close the journal, keeping the original snapshot and explicit failed
    // result. No successful installation or previous version is recorded.
    operation.results = { package: false, integration: false, error: 'conflict' };
    finishOperation(operation);
    return true;
}
function selection(flags: ManagementOptions, before: PackageIdentity, history: ReturnType<typeof readInstallation>): {
    selector: string;
    channel: 'latest' | 'beta' | null;
} {
    if (flags.version)
        return { selector: flags.version, channel: flags.command === 'rollback' ? history?.previousChannel ?? (flags.version.includes('-') ? null : 'latest') : history?.channel ?? (flags.version.includes('-') ? null : 'latest') };
    if (flags.command === 'rollback') {
        if (!history?.previous || history.current.version !== before.version)
            throw new PackageError('no_previous');
        return { selector: history.previous.version, channel: history.previousChannel ?? (history.previous.version.includes('-') ? null : 'latest') };
    }
    const channel = flags.channel ?? history?.channel ?? (before.version.includes('-') ? null : 'latest');
    if (!channel)
        throw new PackageError('channel');
    return { selector: channel, channel };
}
function installedCompatibility(current: PackageIdentity) {
    const manifest = readPackageManifest(current.root);
    return compatibility(manifest.statuslineCompatibility, current.version);
}
function observedPackage(layout: NpmLayout, operation: PackageOperation): {
    identity: PackageIdentity | null;
    state: string;
} {
    if (operation.executors?.some(p => processAlive(p.pid, p.token) !== false))
        throw new PackageError('busy');
    try {
        const identity = productIdentity(layout.root, layout.prefix);
        if (identity && ![operation.before?.version, operation.version].includes(identity.version))
            throw new PackageError('conflict');
        return { identity, state: identity?.version ?? 'absent' };
    }
    catch (error) {
        if (error instanceof PackageError && error.code === 'conflict')
            throw error;
        const manifest = join(layout.root, 'package.json');
        if (fs.existsSync(manifest)) {
            const value = readPackageManifest(layout.root);
            if (value.name !== '@fbincon/claude-code-statusline' || ![operation.version, operation.before?.version].includes(value.version))
                throw new PackageError('identity');
        }
        return { identity: null, state: 'incomplete' };
    }
}
function preferencePermissionProblems(targets: readonly PackagePreferenceTarget[]) {
    return targets.flatMap(({ kind, filename, info }) => !info || info.mode === null || info.mode === PRIVATE_FILE_MODE ? [] :
        [{ kind, filename, mode: info.mode.toString(8).padStart(4, '0') }]);
}
function scopesAllowTarget(target: RegistryPackage, configDir: string, shared: SharedBindings): boolean {
    if (target.compatibility.installation_layout !== 2 && (shared.unavailable.length || shared.incomplete))
        return false;
    return packageLayoutCompatible(target.compatibility, configDir, shared.bindings.map(binding => binding.config_dir));
}
export async function manage(argv: readonly string[], options: ManagementEnvironment): Promise<number> {
    const mark = phaseMarker();
    const { stdout, stderr } = options, environment = options.environment ?? process.env;
    let flags: ManagementOptions | undefined, language: Language = 'en', temporary: string | undefined, release: (() => void) | undefined, operation: PackageOperation | undefined;
    let releaseConfiguration: (() => void) | undefined;
    let restoreNpmObserver: (() => void) | undefined;
    let evidence: PackageInstallationEvidence | undefined;
    const controller = new AbortController(), cancel = () => controller.abort();
    options.signal?.addEventListener('abort',cancel,{once:true});
    if(options.signal?.aborted)controller.abort();
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    try {
        flags = managementOptions(argv);
        const configDir = resolvedPath(resolveConfigDirectory(flags.configDir, environment.CLAUDE_CONFIG_DIR));
        language = flags.language ?? readPreferences(configDir, createStorage()).ui_language;
        mutationAuthorized(flags, options.tty ?? !!(process.stdin.isTTY && process.stdout.isTTY));
        if (flags.restoreConfig && flags.prefix) {
            const prefix = resolvedPath(flags.prefix);
            if (within(configDir, globalPackageRoot(prefix)))
                throw new PackageError('prefix');
            return await restoreConfiguration(flags, configDir, prefix, language, stdout, options.confirm, controller.signal, options.review);
        }
        const npm = options.npm ?? new Npm(environment, undefined, undefined, controller.signal);
        const initial = await npm.layout(flags.prefix);
        const defaultPrefix = flags.prefix ? await npm.defaultPrefix().catch(() => null) : initial.prefix;
        const discover = (fallback = defaultPrefix) => selectInstallation({
            configDir, origin: options.origin, explicit: flags!.prefix, defaultPrefix: fallback, npmCache: initial.cache, environment,
        });
        const selected = discover();
        if (!flags.package && !flags.restoreConfig && (!selected.prefix || selected.reasons.length || !selected.identity)) {
            evidence = { ...reviewedInstallation(selected, null), shared_bindings: [], shared_bindings_verified: false, migration_needed: needsMigration(configDir) };
            throw new PackageError(selected.reasons[0] ?? 'not_installed');
        }
        const layout = selected.prefix && selected.prefix !== initial.prefix ? await npm.layout(selected.prefix) : initial;
        if (within(configDir, layout.root))
            throw new PackageError('prefix');
        if (flags.restoreConfig)
            return await restoreConfiguration(flags, configDir, layout.prefix, language, stdout, options.confirm, controller.signal, options.review);
        let before = selected.identity;
        const recordedHistory = readInstallation(configDir, layout.prefix);
        const currentLayout = layoutOf(configDir), shared = knownSharedBindings(layout.prefix, configDir, before);
        const reviewed = reviewedInstallation(selected, recordedHistory);
        evidence = { ...reviewed, ...sharedInstallationEvidence(shared), migration_needed: needsMigration(configDir) };
        const history = flags.package || reviewed.state !== 'conflict' ? recordedHistory : null;
        if (before && history && reviewed.state === 'verified')
            before = { ...before, integrity: history.current.integrity, registry: history.current.registry };
        let target: RegistryPackage, channel: 'latest' | 'beta' | null, integrated: boolean, host: readonly number[] | null, hashes: ConfigHashes, observed: string | null = null;
        if (flags.package) {
            operation = readOperation(configDir, layout.prefix);
            if (flags.version && flags.version !== operation.version)
                throw new PackageError('version');
            observed = observedPackage(layout, operation).state;
            before = operation.before;
            target = operation.target ?? await npm.metadata(operation.version, { ...layout, registry: operation.registry });
            channel = operation.channel ?? null;
            integrated = operation.integrated ?? false;
        }
        else {
            if (!before || selected.prefix !== layout.prefix)
                throw new PackageError('conflict');
            if (fs.existsSync(pendingPath(layout.prefix)))
                throw new PackageError('pending');
            await npm.verify(before, layout.bin);
            installedCompatibility(before);
            integrated = selected.binding !== null && bindingMatches(selected.binding, before);
            const requested = selection(flags, before, history);
            channel = requested.channel;
            target = await npm.metadata(requested.selector, layout);
            const direction = compareVersions(target.version, before.version);
            const previousBuild = flags.command === 'rollback' && direction === 0 && history?.previous?.version === target.version &&
                history.previous.inventory_sha256 && history.previous.inventory_sha256 !== before.inventory_sha256;
            if (flags.command === 'rollback' && (!flags.version || previousBuild) && history?.previous?.integrity && target.integrity !== history.previous.integrity)
                throw new PackageError('integrity');
            if (flags.command === 'update' && direction < 0)
                throw new PackageError('use_rollback');
            if (flags.command === 'rollback' && (direction > 0 || direction === 0 && !previousBuild))
                throw new PackageError('rollback_direction');
        }
        host = integrated ? (options.host ?? detectClaudeVersion)() : null;
        const sameVersion = before?.version === target.version;
        const targetBuild = compareTargetBuild(before, target);
        const recordConflict = !flags.package && reviewed.state === 'conflict';
        const knownSame = !flags.package && flags.command === 'update' && sameVersion && !recordConflict && targetBuild.state === 'verified';
        const preferenceTargets = integrated && !flags.check && !flags.package && !knownSame
            ? packagePreferenceTargets(configDir) : null;
        const bytes = packageConfigurationBytes(configDir);
        hashes = configurationHashes(bytes);
        const { conflicts: configReasons, iconSchema, scopeLabelSchema, shortcutSchema } = reviewConfiguration(bytes, target.compatibility);
        const incompatibleBytes = configReasons.some(name => name !== EDITOR_SHORTCUTS_FILENAME);
        const initialPermissionProblems = preferencePermissionProblems(preferenceTargets ?? []);
        for (const { filename } of initialPermissionProblems)
            if (!configReasons.includes(filename)) configReasons.push(filename);
        const permissionHints = (problems: ReturnType<typeof preferencePermissionProblems>) => {
            if (!problems.length) return [];
            // The initiating package recognizes this command, even when an
            // explicitly selected prefix still contains an older CLI.
            const originEntry = selected.origin?.entry ?? packageEntryPath(options.origin);
            const launch = { executable: process.execPath, args: [fs.existsSync(originEntry) ? originEntry : before!.entry] };
            return problems.map(({ kind, filename, mode }) => t('install.preferences.permissions', language, { mode,
                path: join(configDir, filename),
                command: cliCommandHint(launch, 'recover', '--repair-preference', kind, '--config-dir', configDir, '--dry-run'),
            }));
        };
        const assertPreferenceReview = () => {
            if (!preferenceTargets) return;
            const unusable = unusableStorageDirectory(storageRoots(configDir, environment));
            if (unusable) throw new PackageError('conflict', t('doctor.directory_failed', language, { path: unusable }));
            let current: PackagePreferenceTarget[];
            try { current = packagePreferenceTargets(configDir); }
            catch { throw new PackageError('conflict'); }
            if (preferenceTargets.some(({ info }, index) => current[index]?.info?.identity !== info?.identity || current[index]?.info?.mode !== info?.mode)) {
                const detail = flags?.json ? undefined : permissionHints(preferencePermissionProblems(current)).join('\n');
                throw new PackageError('conflict', detail);
            }
        };
        const assertReviewedConfiguration = () => {
            try {
                if (assertLayoutWritable(configDir) !== currentLayout) throw new PackageError('conflict');
                for (const name of Object.keys(hashes)) assertLayoutWritable(configDir, name);
            } catch (error) {
                if (error instanceof ConfigError) throw new PackageError('conflict', t(error.key, language, error.params));
                throw error;
            }
            assertPreferenceReview();
            assertConfiguration(configDir, hashes);
        };
        const assertReviewedSelection = async () => {
            const latestDefault = flags!.prefix ? defaultPrefix : await npm.defaultPrefix();
            const live = discover(latestDefault);
            if (live.reasons.length || live.prefix !== layout.prefix || !live.identity || !before || !sameIdentity(live.identity, before) ||
                JSON.stringify(live.binding) !== JSON.stringify(selected.binding) ||
                JSON.stringify(observedLocations(live)) !== JSON.stringify(observedLocations(selected)) ||
                live.boundVersion !== selected.boundVersion ||
                JSON.stringify(readInstallation(configDir, layout.prefix)) !== JSON.stringify(recordedHistory) ||
                JSON.stringify(knownSharedBindings(layout.prefix, configDir, live.identity)) !== JSON.stringify(shared) ||
                !scopesAllowTarget(target, configDir, shared))
                throw new PackageError('conflict');
        };
        // An interrupted replacement may have left no usable previous package.
        // Finish recovery of the verified target while preserving shortcut bytes.
        const resumeTarget = flags.package && observed === target.version;
        const repairIncomplete = flags.package && (observed === 'incomplete' || observed === 'absent' && before !== null);
        const shortcutConflict = shortcutSchema && !resumeTarget && !repairIncomplete;
        // Always report the retained file, even when recovery can proceed.
        const reasons = runtimeCompatibility(target.compatibility, process.versions.node, process.platform + '-' + process.arch, host?.join('.') ?? null, integrated);
        if (!await npm.nodeCompatible(target.nodeEngine) && !reasons.includes('runtime'))
            reasons.push('runtime');
        if (incompatibleBytes || initialPermissionProblems.length)
            reasons.push('configuration');
        if (scopeLabelSchema) reasons.push('scope_label_schema');
        if (iconSchema) reasons.push('icon_schema');
        if (shortcutConflict) reasons.push('shortcut_schema');
        if (!scopesAllowTarget(target, configDir, shared))
            reasons.push('installation_layout');
        const review: PackageReview = { schema_version: 1, action: flags.package ? 'recover-package' : flags.command as 'update' | 'rollback', current: before?.version ?? null, observed_package: observed ?? before?.version ?? null, target: target.version, registry: target.registry, prefix: layout.prefix, entry: packageEntryPath(layout.root), node: process.execPath, npm_entry: npm.entry, config_dir: configDir, node_version: process.versions.node, node_engine: target.nodeEngine, host: host?.join('.') ?? null, channel, integrated, compatibility: target.compatibility, integrity: target.integrity, compatible: !reasons.length, reasons, configuration_conflicts: configReasons, backup_id: operation?.id ?? history?.transaction ?? null, artifact_verified: false,
            installation: evidence, target_build: targetBuild, unchanged: knownSame,
            replace_build: !flags.package && (recordConflict || sameVersion && targetBuild.state === 'conflict') };
        options.review?.(review);
        if (flags.check) {
            stdout(JSON.stringify(review, null, 2) + '\n');
            return reasons.length ? 2 : 0;
        }
        if (reasons.length) {
            stdout(JSON.stringify(review, null, 2) + '\n');
            if (!flags.json) {
                for (const [index, reason] of reasons.entries())
                    if (reason === 'icon_schema' || reason === 'scope_label_schema' || reason === 'shortcut_schema' || reason === 'installation_layout' ||
                        index === 0 && (reason !== 'configuration' || incompatibleBytes))
                        stderr(t('package.reason_' + reason, language) + '\n');
                for (const hint of permissionHints(initialPermissionProblems)) stderr(hint + '\n');
            }
            return 2;
        }
        const showMigration = () => {
            if (flags!.json || !evidence?.migration_needed) return;
            const originEntry = selected.origin?.entry ?? packageEntryPath(options.origin);
            const command = cliCommandHint({ executable: process.execPath, args: [fs.existsSync(originEntry) ? originEntry : review.entry] },
                'migrate', '--config-dir', configDir, '--dry-run');
            stdout(t('migration.available', language, { command }) + '\n');
        };
        const unchanged = () => {
            stdout(flags!.json ? JSON.stringify(review, null, 2) + '\n' : t('management.current', language, { version: target.version }) + '\n');
            showMigration();
            return 0;
        };
        if (knownSame && !(flags.dryRun && options.verifyArtifact)) {
            return unchanged();
        }
        assertClear(configDir, true);
        assertPreferenceReview();
        temporary = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'claude-statusline-operation-')));
        fs.chmodSync(temporary, 0o700);
        let archive: string;
        if (operation?.archive) {
            archive = join(dirname(operationPath(operation)), operation.archive);
            safeTarget(configDir, archive);
            verifyArchive(archive, target);
        }
        else
            archive = await npm.download(target, join(temporary, 'download'));
        const staging = join(temporary, 'staging');
        await npm.installArchive(archive, staging);
        const staged = await npm.validateStaged(staging, target);
        if (flags.command === 'rollback' && (!flags.version || sameVersion) && history?.previous?.inventory_sha256 && staged.inventory_sha256 !== history.previous.inventory_sha256)
            throw new PackageError('integrity');
        const expected = { ...staged, prefix: layout.prefix, root: layout.root, entry: review.entry };
        review.target_build = compareTargetBuild(before, target, staged);
        review.unchanged = !flags.package && flags.command === 'update' && sameVersion && !recordConflict && review.target_build.state === 'verified';
        review.replace_build = !flags.package && (recordConflict || sameVersion && review.target_build.state === 'conflict');
        const assertReviewedIdentity = (identity: PackageIdentity | null) => {
            // Older operation records can lack the original inventory digest.
            // Use every recorded field when recognizing the old install; only
            // the exact verified target can skip the replacement.
            if (identity && !sameIdentity(identity, expected) &&
                !(before && sameIdentity(identity, { ...before, inventory_sha256: before.inventory_sha256 ?? identity.inventory_sha256 })))
                throw new PackageError('conflict');
            if (shortcutSchema && resumeTarget && (!identity || !sameIdentity(identity, expected)))
                throw new PackageError('conflict');
        };
        if (flags.package) {
            const candidate = observedPackage(layout, operation!);
            if (candidate.state !== observed) throw new PackageError('conflict');
            assertReviewedIdentity(candidate.identity);
        }
        let prepared: PackageIntegrationPlan | void = undefined;
        if (integrated && !review.unchanged) {
            assertPreferenceReview();
            prepared = await (options.integrate ?? refreshIntegration)(staged.root, expected, configDir, host, hashes, temporary, true, environment, controller.signal);
            if (prepared) review.changes = prepared.changes;
            assertPreferenceReview();
        }
        review.artifact_verified = true;
        options.review?.(review);
        if (review.unchanged) return unchanged();
        if (!flags.json) {
            stdout(t('management.review', language) + '\n');
            showMigration();
            for (const binding of shared.bindings) stdout(t('package.shared_refresh', language, { path: binding.config_dir }) + '\n');
            if (shared.unavailable.length || shared.incomplete) {
                stdout(t('package.ui.shared_bindings_unverified', language) + '\n');
                for (const directory of shared.unavailable) stdout(directory + '\n');
            }
            if (review.replace_build) stdout(t('package.same_version_replace', language) + '\n');
        }
        stdout(JSON.stringify(review, null, 2) + '\n');
        if (flags.dryRun)
            return 0;
        if (review.replace_build && flags.yes && !flags.replaceBuild)
            throw new PackageError('replace_build');
        writablePrefix(layout.prefix);
        if (!flags.yes && !await (options.confirm?.() ?? confirmPackage(language, stdout, controller.signal))) {
            stdout(t('package.cancelled', language) + '\n');
            return 0;
        }
        if (controller.signal.aborted)
            throw new PackageError('interrupted');
        release = lock(join(layout.prefix, FILE_RULES['prefix-lock'].path), true);
        assertReviewedConfiguration();
        assertClear(configDir, true);
        const actual = flags.package ? observedPackage(layout, operation!) : { identity: productIdentity(layout.root, layout.prefix), state: null };
        const installed = actual.identity;
        if (flags.package) {
            const recorded = readOperation(configDir, layout.prefix);
            if (recorded.id !== operation!.id || actual.state !== observed)
                throw new PackageError('conflict');
            const currentShared = knownSharedBindings(layout.prefix, configDir, installed);
            if (JSON.stringify(currentShared) !== JSON.stringify(shared) ||
                !scopesAllowTarget(target, configDir, currentShared))
                throw new PackageError('conflict');
            assertReviewedIdentity(installed);
            operation = recorded;
        }
        else {
            if (!installed || !sameIdentity(installed, before!) || fs.existsSync(pendingPath(layout.prefix)))
                throw new PackageError('conflict');
            options.beforeMutation?.(review);
            releaseConfiguration = lockConfiguration(configDir);
            assertReviewedConfiguration();
            assertClear(configDir, true);
            await assertReviewedSelection();
            if (integrated) {
                const failed = probeStorageDirectories(storageRoots(configDir, environment));
                if (failed) throw new PackageError('conflict', t('doctor.directory_failed', language, { path: failed }));
            }
            operation = startOperation(configDir, layout.prefix, target.version, target.registry, before, flags.command as 'update' | 'rollback');
            operation.snapshot = saveSnapshot(configDir, dirname(operationPath(operation)), bytes);
            operation.beforeCompatibility = installedCompatibility(before!);
            operation.previousChannel = history?.channel ?? null;
        }
        if (!operation) throw new PackageError('journal');
        if(flags.package) options.beforeMutation?.(review);
        options.operationStarted?.(operation);
        if (operation.before && !operation.snapshot) {
            if (!installed || installed.version !== operation.before.version)
                throw new PackageError('backup');
            operation.snapshot = createStorage().lock(configDir, () => { assertConfiguration(configDir, hashes); return saveSnapshot(configDir, dirname(operationPath(operation!)), bytes); });
            operation.beforeCompatibility = installedCompatibility(installed);
        }
        const runnerRoot = productRoot(fileURLToPath(import.meta.url)), recoveryRunner = join(dirname(operationPath(operation)), 'recovery-runner');
        if (runnerRoot && !fs.existsSync(recoveryRunner)) {
            safeTarget(configDir, recoveryRunner);
            const staging = fs.mkdtempSync(join(dirname(recoveryRunner), '.runner-'));
            try {
                const copied = join(staging, 'package');
                copyPackage(runnerRoot, copied);
                if (!productIdentity(copied))
                    throw new PackageError('identity');
                fs.renameSync(copied, recoveryRunner);
            }
            finally {
                removeTree(staging);
            }
        }
        operation.target = target;
        operation.channel = channel;
        operation.integrated = integrated;
        const savedArchive = join(dirname(operationPath(operation)), 'target.tgz');
        safeTarget(configDir, savedArchive);
        if (archive !== savedArchive)
            atomicWrite(savedArchive, fs.readFileSync(archive));
        operation.archive = 'target.tgz';
        const earlierProgress = operation.results?.integration_progress;
        operation.results = { package: false, integration: false, ...(earlierProgress ? { integration_progress: earlierProgress } : {}) };
        saveOperation(operation);
        const observeProcess = observeOperation(operation);
        const previousObserver = npm.onProcess;
        restoreNpmObserver = () => { if (npm.onProcess === observeProcess) npm.onProcess = previousObserver; };
        npm.onProcess = observeProcess;
        mark('reviewed');
        options.checkpoint?.('reviewed', operation);
        verifyArchive(savedArchive, target);
        if (!installed || !sameIdentity(installed, expected)) {
            operation.stage = 'installing';
            saveOperation(operation);
            mark('installing');
            options.checkpoint?.('installing', operation);
            releaseConfiguration ??= lockConfiguration(configDir);
            try {
                assertReviewedConfiguration();
                if (!flags.package) await assertReviewedSelection();
                if (prepared) {
                    const latest = await (options.integrate ?? refreshIntegration)(staged.root, expected, configDir, host, hashes, temporary, true, environment, controller.signal);
                    if (!latest || latest.revision !== prepared.revision) throw new PackageError('conflict');
                }
            } catch (error) {
                if (!flags.package && error instanceof PackageError && error.code === 'conflict' &&
                    closeRejectedReview(operation, layout)) operation = undefined;
                throw error;
            }
            assertClear(configDir, true);
            await npm.installArchive(savedArchive, layout.prefix);
        }
        // Validation and integration can read or lock settings themselves.
        releaseConfiguration?.();
        releaseConfiguration = undefined;
        operation.after = await npm.validateStaged(layout.prefix, target);
        if (!sameIdentity(operation.after, expected))
            throw new PackageError('integrity');
        operation.stage = 'package_verified';
        operation.results.package = true;
        saveOperation(operation);
        mark('package-verified');
        options.checkpoint?.('package_verified', operation);
        assertReviewedConfiguration();
        if (integrated) {
            operation.stage = 'integrating';
            saveOperation(operation);
            mark('integrating');
            options.checkpoint?.('integrating', operation);
            const running = operation;
            await (options.integrate ?? refreshIntegration)(layout.root, operation.after, configDir, host, hashes, temporary, false, environment, controller.signal, observeProcess, prepared || undefined, progress => {
                running.results!.integration_progress = mergeIntegrationProgress(running.results!.integration_progress, progress);
                saveOperation(running);
                options.checkpoint?.('integration-progress', running);
            });
        }
        operation.after = await npm.validateStaged(layout.prefix, target);
        if (!sameIdentity(operation.after, expected))
            throw new PackageError('integrity');
        releaseConfiguration = lockConfiguration(configDir);
        assertReviewedShortcuts(configDir, hashes);
        operation.results.integration = true;
        saveOperation(operation);
        recordInstallation(operation);
        finishOperation(operation);
        releaseConfiguration();
        releaseConfiguration = undefined;
        release();
        release = undefined;
        if (integrated) noteSharedBinding(configDir, { executable: process.execPath, args: [operation.after.entry] });
        mark('complete');
        stdout(t('management.complete', language, { version: target.version, prefix: layout.prefix, backup: operation.snapshot ? operation.id : '—' }) + '\n');
        if (runnerRoot)
            stdout(t('management.runner', language, { entry: join(recoveryRunner, 'bin/claude-statusline.js') }) + '\n');
        return 0;
    }
    catch (error) {
        const reason = error instanceof PackageError ? error.code : error instanceof FileLockBusyError ? 'busy' : error instanceof ArgumentError ? 'arguments' : 'io_error';
        if (operation && operation.stage !== 'complete' && release) {
            operation.stage = 'uncertain';
            if (operation.results)
                operation.results.error = reason;
            try {
                saveOperation(operation);
            }
            catch { /* Preserve the last durable phase if the journal volume is unavailable. */ }
        }
        options.failure?.(reason);
        const message = t('package.reason_' + reason, language);
        if (flags?.json)
            stdout(JSON.stringify({ schema_version: 1, error: { code: reason, message }, ...(evidence ? { installation: evidence } : {}) }) + '\n');
        else {
            stderr(t('package.failure', language, { reason: message }) + '\n');
            if (reason === 'prefix_ambiguous' && evidence) {
                stderr(JSON.stringify(evidence.locations, null, 2) + '\n');
            }
        }
        if (error instanceof PackageError && error.code === 'integration_failed' && error.detail)
            stderr(error.detail + '\n');
        if (!flags?.json && error instanceof PackageError && error.code === 'conflict' && error.detail)
            stderr(error.detail + '\n');
        if (operation && release)
            stderr(t('management.partial', language, { id: operation.id, version: operation.version, prefix: operation.prefix, config: operation.configDir, stage: operation.stage }) + '\n');
        if (operation?.results?.integration_progress)
            stderr(JSON.stringify(operation.results.integration_progress, null, 2) + '\n');
        return reason === 'interrupted' ? 130 : 2;
    }
    finally {
        options.signal?.removeEventListener('abort',cancel);
        restoreNpmObserver?.();
        releaseConfiguration?.();
        release?.();
        process.off('SIGINT', cancel);
        process.off('SIGTERM', cancel);
        if (temporary)
            removeTree(temporary);
    }
}
