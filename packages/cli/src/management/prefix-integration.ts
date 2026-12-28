import { accessSync, constants, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import type { PackageIdentity } from '@fbincon/statusline-core/management/package';
import { normalizedPath, resolvedPath, sameLaunchEntry } from '@fbincon/statusline-platform/commands';
import { FileLockBusyError, lock, ownedByCurrentUser, sharedLockIfPresent } from '@fbincon/statusline-platform/files';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { boundPackage, globalPackageBin, globalPackageRoot, productIdentity, productRoot } from '@fbincon/statusline-platform/npm';
import { processAlive } from '@fbincon/statusline-platform/processes';
import { safeTarget } from '../integration/paths.js';
import { bindingMatches, sameIdentity } from './identity.js';
import { hasSharedBindingRegistration, registerSharedBindingUnderPrefixLock } from './shared-bindings.js';
import { editorReservationPath, pendingPath, readOperation } from './store.js';

interface ReviewedPackageBinding {
    prefix: string;
    identity: PackageIdentity | null;
    launch: LaunchSpec;
}

function readPackage(prefix: string): PackageIdentity | null {
    try { return productIdentity(globalPackageRoot(prefix), prefix); }
    catch { return null; }
}

/** Recognize the global path independently of its current bytes. A package
 * can be temporarily incomplete during an authorized replacement. */
export function reviewPackageBinding(launch: LaunchSpec): ReviewedPackageBinding | null {
    const entry = launch.args.length === 1 ? launch.args[0] : undefined;
    const located = entry ? boundPackage(resolvedPath(entry)) : null;
    if (!located?.prefix) return null;
    const prefix = resolvedPath(located.prefix), identity = readPackage(prefix);
    if (identity && process.platform === 'win32' &&
        !sameLaunchEntry(globalPackageBin(prefix), launch) &&
        sameLaunchEntry(join(dirname(dirname(identity.root)), '.bin', 'claude-statusline.cmd'), launch))
        return null;
    return { prefix, identity, launch };
}

function error(reason: string): ConfigError {
    return new ConfigError('package.reason_' + reason, {}, 'configuration_conflict');
}

function assertIdle(prefix: string, readOnly = false): void {
    const marker = pendingPath(prefix);
    try {
        safeTarget(prefix, marker);
        if (lstatSync(marker, { throwIfNoEntry: false })) throw error('pending');
        if (readOnly) {
            const editor = editorReservationPath(prefix);
            safeTarget(prefix, editor);
            if (lstatSync(editor, { throwIfNoEntry: false })) throw error('busy');
        }
    } catch (failure) {
        if (failure instanceof ConfigError) throw failure;
        throw error('journal');
    }
}

function verifyTarget(target: ReviewedPackageBinding): PackageIdentity {
    const current = readPackage(target.prefix);
    if (!current || !target.identity || !bindingMatches(target.launch, current) || !sameIdentity(target.identity, current))
        throw error('conflict');
    return current;
}

function denied(failure: unknown): boolean {
    const value = failure as NodeJS.ErrnoException & { winerror?: number };
    return value?.code === 'EACCES' || value?.code === 'EPERM' || value?.winerror === 5;
}

/** A denied lock file inside an otherwise writable prefix is not a read-only
 * install. Allow the read-only participation path only for a write-protected
 * volume or a system prefix this account cannot also use for package changes. */
function systemReadOnly(prefix: string, failure: unknown): boolean {
    const value = failure as NodeJS.ErrnoException & { winerror?: number };
    const writeProtected = value?.code === 'EROFS' || value?.winerror === 19;
    if (!writeProtected && !denied(failure)) return false;
    let directory;
    try { directory = lstatSync(prefix); }
    catch { return false; }
    if (!directory.isDirectory() || !writeProtected && process.platform !== 'win32' && ownedByCurrentUser(directory)) return false;
    try {
        accessSync(prefix, constants.W_OK | (process.platform === 'win32' ? 0 : constants.X_OK));
        return false;
    } catch (cause) {
        return denied(cause) || (cause as NodeJS.ErrnoException).code === 'EROFS';
    }
}

function windowsIntegrationRunner(): boolean {
    if (process.platform !== 'win32' || !process.argv[1]) return false;
    const entry = resolvedPath(process.argv[1]), root = productRoot(entry);
    return !!(root && normalizedPath(entry) === normalizedPath(join(root,
        'node_modules/@fbincon/statusline-cli/dist/src/management/integration-runner.js')));
}

function assertIntegrationWorker(configDir: string, target: ReviewedPackageBinding, lockPath: string): void {
    let exclusive = false;
    try { sharedLockIfPresent(lockPath)?.(); }
    catch (failure) {
        if (!(failure instanceof FileLockBusyError)) throw error('journal');
        exclusive = true;
    }
    if (!exclusive) throw error('busy');
    const directory = resolvedPath(configDir);
    // Older managers already register their integration subprocess. POSIX
    // execve preserves its identity. Windows records the live job supervisor
    // that starts this integration worker as its direct child.
    const executors = windowsIntegrationRunner() ? [process.pid, process.ppid] : [process.pid];
    for (const delay of [0, 10, 30]) {
        if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
        let operation;
        try { operation = readOperation(directory, target.prefix); }
        catch { throw error('busy'); }
        if (operation.stage !== 'integrating' || operation.integrated !== true || !operation.after ||
            !target.identity || !sameIdentity(operation.after, target.identity)) throw error('busy');
        if (operation.executors?.some(({ pid, token }) => executors.includes(pid) && processAlive(pid, token) === true)) {
            verifyTarget(target);
            return;
        }
    }
    throw error('busy');
}

function enroll(prefix: string, configDir: string, readOnly: boolean): boolean {
    try {
        if (readOnly) return hasSharedBindingRegistration(prefix, configDir);
        registerSharedBindingUnderPrefixLock(prefix, configDir);
        return true;
    } catch {
        throw error('journal');
    }
}

/** Hold the package lock before taking either layout or Claude file locks.
 * Enroll the root before publishing its binding so an interrupted installation
 * remains visible to subsequent changes to the shared npm package. */
export function withPackageBinding<T>(target: ReviewedPackageBinding | null, configDir: string, action: (indexed: boolean) => T): T {
    if (!target) return action(true);
    const { prefix } = target, lockPath = join(prefix, FILE_RULES['prefix-lock'].path);
    try { safeTarget(prefix, lockPath); }
    catch { throw error('journal'); }
    let release: (() => void) | null, readOnly = false;
    try {
        // A nested ordinary integration must fail fast as busy too. Taking
        // the writer lock below closes any gap after this read-only check.
        sharedLockIfPresent(lockPath)?.();
        release = lock(lockPath, true);
    } catch (failure) {
        if (failure instanceof FileLockBusyError) {
            assertIntegrationWorker(configDir, target, lockPath);
            return action(enroll(prefix, configDir, false));
        }
        if (!systemReadOnly(prefix, failure)) throw error(denied(failure) ? 'permissions' : 'journal');
        readOnly = true;
        try { release = sharedLockIfPresent(lockPath); }
        catch (failure) { throw error(failure instanceof FileLockBusyError ? 'busy' : 'journal'); }
    }
    try {
        assertIdle(prefix, readOnly);
        verifyTarget(target);
        return action(enroll(prefix, configDir, readOnly));
    } finally {
        release?.();
    }
}
