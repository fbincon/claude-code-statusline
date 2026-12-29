import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { VERSION, PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { NODE_RUNTIME_RANGE, supportedNode } from '@fbincon/statusline-core/node-runtime';
import { PackageError, entryAction, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import { runtimeCompatibility } from '@fbincon/statusline-core/management/compatibility';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { Npm, productRoot, productIdentity, verifyArchive, writablePrefix, within, type RegistryPackage } from '@fbincon/statusline-platform/npm';
import { atomicWrite, lock } from '@fbincon/statusline-platform/files';
import { normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import { runInherited } from '@fbincon/statusline-platform/launch';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { ArgumentError, configDirectoryArgument, optionToken } from '../config/arguments.js';
import { createPrefix, pendingPath, startOperation, saveOperation, recordInstallation, finishOperation, observeOperation, readInstallation, operationPath } from './store.js';
import { createStorage } from '../config/storage.js';
import { assertLayoutWritable, ensureLayout, layoutOf, needsMigration, withInstallationLayout } from '../config/layout.js';
import { cliCommandHint } from '../integration/command-hint.js';
import { safeTarget } from '../integration/paths.js';
import { assertSelected, describeInstallation, inferredNpxCache, observedLocations, originIdentity, packageEntryPath, recordedInstallation, sameIdentity, selectInstallation } from './identity.js';
import { assertClear } from '../recovery/journal.js';
export function entryOptions(args: readonly string[]): {
    prefix?: string;
    dryRun: boolean;
} {
    const result: {
        prefix?: string;
        dryRun: boolean;
    } = { dryRun: false }, seen = new Set<string>();
    for (let i = 0; i < args.length; i++) {
        const [name] = args[i]!.split('=');
        if (seen.has(name!))
            throw new ArgumentError('duplicate ' + name);
        seen.add(name!);
        if (name === '--dry-run' && args[i] === name) {
            result.dryRun = true;
            continue;
        }
        if (!['--prefix', '--config-dir'].includes(name!))
            throw new ArgumentError('unrecognized arguments: ' + args[i]);
        const directory = configDirectoryArgument(args, i);
        const value = directory?.value ?? (args[i]!.includes('=') ? args[i]!.slice(name!.length + 1) : args[++i]);
        if (!value?.trim() || !directory && optionToken(value) || /[\0\r\n]/u.test(value))
            throw new ArgumentError(name + ' requires a path');
        if (directory)
            i += directory.count - 1;
        if (name === '--prefix')
            result.prefix = value;
    }
    return result;
}
export async function confirmPackage(language: Language, output: (value: string) => void, signal?: AbortSignal): Promise<boolean> {
    output(t('package.confirm', language) + ' ');
    const reader = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    const closed = new AbortController();
    reader.once('close', () => closed.abort());
    try {
        return /^(?:y|yes)$/iu.test((await reader.question('', { signal: signal ? AbortSignal.any([signal, closed.signal]) : closed.signal })).trim());
    }
    catch {
        return false;
    }
    finally {
        reader.close();
    }
}
export interface FirstEntryOptions {
    configDir: string;
    language: Language;
    stdout: (value: string) => void;
    stderr: (value: string) => void;
    tty?: boolean;
    origin?: string | null;
    npm?: Npm;
    confirm?: () => Promise<boolean>;
    handoff?: (identity: PackageIdentity) => Promise<number>;
}

interface PersistentHandoffOptions {
    origin?: string;
    npm?: Npm;
    run?: (identity: PackageIdentity, argv: readonly string[]) => Promise<number>;
}

/** Explicit setup and install may use an existing matching durable entry.
 * Passing through a different build requires the separate first-entry review. */
export async function handoffPersistent(argv: readonly string[], configDir: string, operation: 'install' | 'setup' | 'doctor',
    options: PersistentHandoffOptions = {}): Promise<number | null> {
    const origin = options.origin ?? productRoot(fileURLToPath(import.meta.url));
    if (!origin) return null;
    const running = originIdentity(origin), inferred = running && inferredNpxCache(running);
    if (!running || !inferred) return null;
    const layoutChanged = () => new ConfigError('package.reason_conflict', {}, 'configuration_conflict');
    try {
        const npm = options.npm ?? new Npm();
        const layout = await npm.layout();
        if (normalizedPath(layout.cache) !== normalizedPath(resolvedPath(inferred)))
            throw new ConfigError('package.reason_npx_cache');
        const discover = (defaultPrefix = layout.prefix) => selectInstallation({ configDir, origin, defaultPrefix,
            npmCache: layout.cache, environment: npm.environment });
        const selected = discover(), target = selected.identity;
        if (selected.reasons.length || !target) {
            if (operation === 'doctor' && !selected.reasons.length) return null;
            throw new ConfigError('package.reason_' + (selected.reasons[0] ?? 'not_installed'));
        }
        if (fs.existsSync(pendingPath(target.prefix))) throw new ConfigError('package.reason_pending');
        const record = readInstallation(configDir, target.prefix);
        if (target.version !== running.version || target.inventory_sha256 !== running.inventory_sha256 ||
            recordedInstallation(target, record) === 'conflict')
            throw new ConfigError('package.first_entry_build', { installed: target.inventory_sha256 ?? '—', running: running.inventory_sha256 ?? '—' }, 'configuration_conflict');
        const durable = layout.prefix === target.prefix ? layout : await npm.layout(target.prefix);
        await npm.verify(target, durable.bin);
        const current = discover(await npm.defaultPrefix());
        if (current.reasons.length || !current.identity || !sameIdentity(current.identity, target) ||
            JSON.stringify(observedLocations(current)) !== JSON.stringify(observedLocations(selected)) ||
            JSON.stringify(current.binding) !== JSON.stringify(selected.binding) ||
            JSON.stringify(readInstallation(configDir, target.prefix)) !== JSON.stringify(record) ||
            fs.existsSync(pendingPath(target.prefix)))
            throw layoutChanged();
        return await (options.run?.(target, argv) ?? runInherited({ executable: process.execPath, args: [target.entry] }, argv, npm.environment));
    } catch (error) {
        if (error instanceof PackageError) throw new ConfigError('package.reason_' + error.code);
        throw error;
    }
}

export async function firstEntry(args: readonly string[], options: FirstEntryOptions): Promise<number> {
    const flags = entryOptions(args), { language, stdout, stderr } = options;
    if (!(options.tty ?? (process.stdin.isTTY && process.stdout.isTTY)) && !flags.dryRun) {
        stderr(t('package.tty', language) + '\n');
        return 2;
    }
    let stage = 'review', temporary: string | undefined, release: (() => void) | undefined, restoreNpmObserver: (() => void) | undefined;
    const controller = new AbortController(), cancel = () => controller.abort();
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    try {
        const configDir = resolvedPath(options.configDir);
        if (!supportedNode(process.versions.node))
            throw new PackageError('runtime');
        const origin = options.origin === undefined ? productRoot(fileURLToPath(import.meta.url)) : options.origin;
        const startingPackage = origin && productIdentity(origin);
        if (!startingPackage || startingPackage.version !== VERSION || !origin)
            throw new PackageError('development');
        const npm = options.npm ?? new Npm(process.env, undefined, undefined, controller.signal);
        const initial = await npm.layout(flags.prefix);
        const defaultPrefix = flags.prefix ? await npm.defaultPrefix().catch(() => null) : initial.prefix;
        const discover = (fallback = defaultPrefix) => selectInstallation({ configDir, origin, explicit: flags.prefix, defaultPrefix: fallback, npmCache: initial.cache, environment: npm.environment });
        const selected = discover();
        if (!selected.prefix || selected.reasons.length) {
            stdout(JSON.stringify({ locations: selected.locations }, null, 2) + '\n');
            throw new PackageError(selected.reasons[0] ?? 'prefix');
        }
        const layout = selected.prefix === initial.prefix ? initial : await npm.layout(selected.prefix);
        assertSelected(selected, layout.prefix);
        const before = selected.identity, action = entryAction(before, VERSION);
        const history = readInstallation(configDir, layout.prefix);
        const differentBuild = before !== null && (before.inventory_sha256 !== startingPackage.inventory_sha256 || recordedInstallation(before, history) === 'conflict');
        const plannedLayout = withInstallationLayout(configDir, () => layoutOf(configDir));
        if (within(configDir, layout.root))
            throw new PackageError('prefix');
        if (action === 'version_conflict') {
            stdout(JSON.stringify({ installed: before!.version, target: VERSION, prefix: layout.prefix }, null, 2) + '\n');
            throw new PackageError('version_conflict');
        }
        if (fs.existsSync(pendingPath(layout.prefix)))
            throw new PackageError('pending');
        if (!before) writablePrefix(layout.prefix);
        stdout(t('package.review', language, { action: t('package.action_' + action, language), name: PACKAGE_NAME, version: VERSION, prefix: layout.prefix, node: process.execPath, npm: layout.npmVersion, npm_entry: npm.entry, entry: packageEntryPath(layout.root), config_dir: configDir, registry: layout.registry }) + '\n');
        if (before) stdout(describeInstallation(selected, history, language) + '\n');
        if (needsMigration(configDir)) {
            const command = cliCommandHint({ executable: process.execPath, args: [startingPackage.entry] }, 'migrate', '--config-dir', configDir, '--dry-run');
            stdout(t('migration.available', language, { command }) + '\n');
        }
        if (differentBuild) {
            stdout(t('package.first_entry_build', language, { installed: before!.inventory_sha256 ?? '—', running: startingPackage.inventory_sha256 ?? '—' }) + '\n');
            // An explicit durable target and the ensuing reuse confirmation
            // are required when equal version labels describe different builds.
            if (!flags.prefix) throw new PackageError('prefix_ambiguous');
        }
        const stageCandidate = async (target: RegistryPackage, archive: string, directory: string) => {
            const staging = join(directory, 'staging');
            await npm.installArchive(archive, staging);
            const staged = await npm.validateStaged(staging, target);
            if (staged.inventory_sha256 !== startingPackage.inventory_sha256 || staged.version !== startingPackage.version)
                throw new PackageError('first_entry_registry_build');
            return staged;
        };
        const candidate = before ? null : await (async () => {
            const target = await npm.metadata(VERSION, layout);
            const reasons = runtimeCompatibility(target.compatibility, process.versions.node, process.platform + '-' + process.arch, null, false);
            if (reasons.length) throw new PackageError(reasons[0]!);
            // The supportedNode check above already verifies the canonical
            // product range. Let npm evaluate any other declared range.
            if (target.nodeEngine !== NODE_RUNTIME_RANGE && !await npm.nodeCompatible(target.nodeEngine)) throw new PackageError('runtime');
            const directory = temporary = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'claude-statusline-first-entry-')));
            fs.chmodSync(directory, 0o700);
            const archive = await npm.download(target, join(directory, 'download'));
            const verified = verifyArchive(archive, target);
            const staged = flags.dryRun || !npm.reviewFirstEntryArchive(verified, target, startingPackage)
                ? await stageCandidate(target, archive, directory) : null;
            stdout(t('package.first_entry_archive', language, { inventory: startingPackage.inventory_sha256, integrity: target.integrity }) + '\n');
            return { target, archive, staged, directory };
        })();
        if (flags.dryRun)
            return 0;
        const approved = await (options.confirm?.() ?? confirmPackage(language, stdout, controller.signal));
        if (controller.signal.aborted)
            throw new PackageError('interrupted');
        if (!approved) {
            stdout(t('package.cancelled', language) + '\n');
            return 0;
        }
        const handoff = async (installed: PackageIdentity): Promise<number> => {
            stdout(t('package.verified', language, { prefix: layout.prefix }) + '\n');
            if (options.handoff)
                return options.handoff(installed);
            return new Promise<number>((resolve, reject) => {
                const child = spawn(process.execPath, [installed.entry, '--language', language, 'setup', '--config-dir', configDir], { stdio: 'inherit', shell: false });
                const stop = () => child.kill('SIGTERM');
                controller.signal.addEventListener('abort', stop, { once: true });
                child.once('error', reject);
                child.once('exit', code => { controller.signal.removeEventListener('abort', stop); resolve(code ?? 2); });
            });
        };
        let liveDefault = defaultPrefix;
        const assertReview = () => {
            const current = discover(liveDefault);
            assertSelected(current, layout.prefix);
            if (!current.origin || !sameIdentity(current.origin, startingPackage) ||
                (before === null ? current.identity !== null : !current.identity || !sameIdentity(current.identity, before)) ||
                JSON.stringify(current.binding) !== JSON.stringify(selected.binding) ||
                JSON.stringify(observedLocations(current)) !== JSON.stringify(observedLocations(selected)) ||
                JSON.stringify(readInstallation(configDir, layout.prefix)) !== JSON.stringify(history) ||
                withInstallationLayout(configDir, () => layoutOf(configDir)) !== plannedLayout ||
                fs.existsSync(pendingPath(layout.prefix))) throw new PackageError('conflict');
        };
        if (before) {
            await npm.verify(before, layout.bin);
            if (!flags.prefix) liveDefault = await npm.defaultPrefix();
            assertReview();
            stage = 'package_verified';
            return await handoff(before);
        }
        if (!candidate) throw new PackageError('identity');
        let staged = candidate.staged;
        if (!staged) {
            verifyArchive(candidate.archive, candidate.target);
            staged = await stageCandidate(candidate.target, candidate.archive, candidate.directory);
        }
        if (controller.signal.aborted) throw new PackageError('interrupted');
        createPrefix(layout.prefix);
        release = lock(join(layout.prefix, FILE_RULES['prefix-lock'].path), true);
        if (!flags.prefix) liveDefault = await npm.defaultPrefix();
        assertReview();
        const operation = withInstallationLayout(configDir, () => {
            assertClear(configDir, true);
            assertLayoutWritable(configDir);
            ensureLayout(configDir);
            return createStorage().lock(configDir, () => {
                assertReview();
                assertClear(configDir, true);
                assertLayoutWritable(configDir);
                return startOperation(configDir, layout.prefix, VERSION, layout.registry, before, 'install', candidate.target);
            });
        });
        const observer = observeOperation(operation), previousObserver = npm.onProcess;
        restoreNpmObserver = () => { if (npm.onProcess === observer) npm.onProcess = previousObserver; };
        npm.onProcess = observer;
        try {
            const archive = join(dirname(operationPath(operation)), 'target.tgz');
            safeTarget(configDir, archive);
            verifyArchive(candidate.archive, candidate.target);
            atomicWrite(archive, fs.readFileSync(candidate.archive));
            verifyArchive(archive, candidate.target);
            operation.archive = 'target.tgz';
            operation.target = candidate.target;
            stage = 'installing';
            operation.stage = 'installing';
            saveOperation(operation);
            await npm.installArchive(archive, layout.prefix);
            const installed = await npm.validateStaged(layout.prefix, candidate.target);
            if (!sameIdentity(installed, { ...staged, prefix: layout.prefix, root: layout.root, entry: packageEntryPath(layout.root) }))
                throw new PackageError('integrity');
            operation.after = installed;
            stage = 'package_verified';
            operation.stage = 'package_verified';
            saveOperation(operation);
            recordInstallation(operation);
            finishOperation(operation);
            restoreNpmObserver();
            release();
            release = undefined;
            return await handoff(installed);
        }
        catch (error) {
            if (operation.stage !== 'complete') {
                operation.stage = 'uncertain';
                saveOperation(operation);
            }
            throw error;
        }
    }
    catch (error) {
        const reason = error instanceof PackageError ? error.code : 'io_error';
        stderr(t('package.failure', language, { reason: t('package.reason_' + reason, language) }) + '\n');
        if (stage !== 'review')
            stderr(t('package.partial', language, { stage }) + '\n');
        return reason === 'interrupted' ? 130 : 2;
    }
    finally {
        restoreNpmObserver?.();
        release?.();
        process.off('SIGINT', cancel);
        process.off('SIGTERM', cancel);
        if (temporary) removeTree(temporary);
    }
}
