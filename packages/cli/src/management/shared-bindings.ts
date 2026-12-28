import * as fs from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { object } from '@fbincon/statusline-core/config/validation';
import { exactVersion, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import type { PackageInstallationEvidence, PackageSharedBinding } from '@fbincon/statusline-core/contracts/ui';
import { normalizedPath, ownedCommand, resolvedPath, splitCommand } from '@fbincon/statusline-platform/commands';
import { checkDirectoryCreation, inspectOwnedDirectory } from '@fbincon/statusline-platform/file-access';
import { atomicWrite, privateDirectory, withLock } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { boundPackage, globalPackageBin, globalPackageRoot, productIdentity } from '@fbincon/statusline-platform/npm';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { createStorage, readSettings } from '../config/storage.js';
import { bindingRecord } from '../integration/ownership.js';
import { safeTarget } from '../integration/paths.js';
import { bindingMatches, packageEntryPath, usableExecutable } from './identity.js';

const role = FILE_RULES['prefix-bindings'];
const maximumBindings = 64;
const configKey = (directory: string) => sha256(normalizedPath(directory)) + '.json';

function indexDirectory(prefix: string): string {
    const directory = join(prefix, role.path);
    safeTarget(prefix, directory);
    const info = inspectOwnedDirectory(directory);
    if (info && info.mode !== null && (info.mode & 0o077))
        throw new Error('Shared binding records require a private directory');
    return directory;
}

function registration(prefix: string, configDir: string) {
    const directory = resolvedPath(configDir), index = indexDirectory(prefix);
    const path = join(index, configKey(directory));
    safeTarget(prefix, path);
    return { index, path, value: JSON.stringify({ schema_version: 1, config_dir: directory }) + '\n' };
}

function registered({ path, value }: ReturnType<typeof registration>): boolean {
    if (!fs.lstatSync(path, { throwIfNoEntry: false })) return false;
    if (readPrivateState(path, role.maxBytes).toString('utf8') !== value)
        throw new Error('Unverified shared binding record');
    return true;
}

export function hasSharedBindingRegistration(prefix: string, configDir: string): boolean {
    return registered(registration(prefix, configDir));
}

/** A read-only system installation need not be able to enroll a new root.
 * Registration itself validates the path again under the package lock. */
export function plannedSharedBinding(prefix: string, configDir: string): string | undefined {
    try {
        const record = registration(prefix, configDir);
        if (registered(record)) return;
        checkDirectoryCreation(prefix, record.index);
        return record.path;
    } catch { return; }
}

/** Record the selected root before publishing its binding or changing its
 * layout. The caller holds the exclusive prefix lock and has verified the
 * package. An interrupted write still leaves a discoverable scope to inspect. */
export function registerSharedBindingUnderPrefixLock(prefix: string, configDir: string): void {
    const record = registration(prefix, configDir);
    if (registered(record)) return;
    privateDirectory(record.index);
    safeTarget(prefix, record.path);
    atomicWrite(record.path, record.value);
}

function liveBinding(directory: string): PackageSharedBinding | null {
    const io = createStorage(), record = bindingRecord(directory, io);
    if (!record) return null;
    const launch = record.launch as LaunchSpec, [settings] = readSettings(directory, io);
    if (launch.args.length !== 1 || !isAbsolute(launch.args[0]!) || !isAbsolute(launch.executable) ||
        !exactVersion(record.backend_version) || !object(settings.statusLine) ||
        !ownedCommand(settings.statusLine.command, 'render', launch))
        return null;
    return { config_dir: directory, node: launch.executable, entry: launch.args[0]!, backend_version: record.backend_version };
}

export interface SharedBindings {
    bindings: PackageSharedBinding[];
    verified: boolean;
    unavailable: string[];
    detached: string[];
    incomplete: boolean;
}

export function unobservedSharedBindings(): SharedBindings {
    return { bindings: [], verified: false, unavailable: [], detached: [], incomplete: false };
}

export function sharedInstallationEvidence(shared: SharedBindings): Pick<PackageInstallationEvidence, 'shared_bindings' | 'shared_bindings_verified' | 'shared_bindings_unavailable' | 'shared_bindings_detached' | 'shared_bindings_incomplete'> {
    return {
        shared_bindings: shared.bindings, shared_bindings_verified: shared.verified,
        ...(shared.unavailable.length ? { shared_bindings_unavailable: shared.unavailable } : {}),
        ...(shared.detached.length ? { shared_bindings_detached: shared.detached } : {}),
        ...(shared.incomplete ? { shared_bindings_incomplete: true } : {}),
    };
}

function connectedSettingsWithoutBinding(directory: string, prefix: string, expectedEntry: string): boolean {
    const [settings] = readSettings(directory, createStorage());
    if (!object(settings.statusLine)) return false;
    const args = splitCommand(settings.statusLine.command);
    if (!args || args.at(-1) !== 'render') return false;
    const path = args.at(-2)!;
    if (args.length === 2 && /^(?:claude-statusline|claude-statusline\.cmd|claude-statusline\.exe)$/iu.test(path)) return true;
    const canonical = normalizedPath(resolvedPath(path));
    return canonical === expectedEntry || canonical === normalizedPath(resolvedPath(globalPackageBin(prefix)));
}

/** Index an actual, owned Claude binding after integration commits.
 * Store separate records so concurrent installs do not replace one another.
 * System npm prefixes may be read-only to a user who can install integration. */
export function noteSharedBinding(configDir: string, launch: LaunchSpec): boolean {
    const target = launch.args.length === 1 ? boundPackage(launch.args[0]!) : null;
    if (!target?.prefix) return true;
    try {
        const prefix = resolvedPath(target.prefix), identity = productIdentity(globalPackageRoot(prefix), prefix);
        // A staged or in-repository build may deliberately use the same
        // directory shape. Its package need not have a persistent installation.
        if (!identity || !bindingMatches(launch, identity)) return false;
        const directory = resolvedPath(configDir), live = liveBinding(directory);
        if (!live || !bindingMatches({ executable: live.node, args: [live.entry] }, identity)) return false;
        if (hasSharedBindingRegistration(prefix, directory)) return true;
        const lock = join(prefix, FILE_RULES['prefix-lock'].path);
        safeTarget(prefix, lock);
        return withLock(lock, () => {
            const verified = productIdentity(globalPackageRoot(prefix), prefix);
            const current = liveBinding(directory);
            if (!verified || !current || !bindingMatches({ executable: current.node, args: [current.entry] }, verified)) return false;
            registerSharedBindingUnderPrefixLock(prefix, directory);
            return true;
        }, true);
    } catch {
        return false;
    }
}

/** Verify that each recorded Claude root still binds to the selected package.
 * No scan of the user's unrelated files is performed. Missing or invalid
 * evidence stays explicit and grants no authority over another directory. */
export function knownSharedBindings(prefix: string, selected: string, identity?: PackageIdentity | null):
    SharedBindings {
    const state = unobservedSharedBindings();
    let seen = 0, visited = 0, opened = false;
    try {
        let target = identity;
        if (identity === undefined) {
            try { target = productIdentity(globalPackageRoot(prefix), prefix); }
            catch { target = null; }
        }
        const selectedKey = normalizedPath(resolvedPath(selected));
        const expectedEntry = normalizedPath(resolvedPath(packageEntryPath(globalPackageRoot(prefix))));
        const index = indexDirectory(prefix), entries = fs.opendirSync(index);
        opened = true;
        try {
            for (let entry = entries.readSync(); entry; entry = entries.readSync()) {
                if (++visited > maximumBindings * 2) {
                    state.incomplete = true;
                    break;
                }
                // A publication beside another reader can leave a visible
                // temporary name until the atomic rename.
                if (!/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
                if (++seen > maximumBindings) {
                    state.incomplete = true;
                    break;
                }
                let directory: string | undefined;
                try {
                    const path = join(index, entry.name);
                    safeTarget(prefix, path);
                    const record: unknown = JSON.parse(readPrivateState(path, role.maxBytes).toString('utf8'));
                    if (!object(record) || Object.keys(record).sort().join(',') !== 'config_dir,schema_version' ||
                        record.schema_version !== 1 || typeof record.config_dir !== 'string' ||
                        !isAbsolute(record.config_dir) || /[\0\r\n]/u.test(record.config_dir) ||
                        configKey(record.config_dir) !== entry.name)
                        throw new Error('Invalid shared binding record');
                    directory = record.config_dir;
                    if (normalizedPath(record.config_dir) === selectedKey) continue;
                    const root = fs.lstatSync(directory, { throwIfNoEntry: false });
                    if (!root?.isDirectory() || resolvedPath(directory) !== directory)
                        throw new Error('Shared Claude configuration directory is unavailable');
                    const found = liveBinding(record.config_dir);
                    if (!found) {
                        // A readable configuration with no current owned
                        // binding and no remaining package callback is detached.
                        if (!bindingRecord(directory, createStorage()) && !connectedSettingsWithoutBinding(directory, prefix, expectedEntry))
                            state.detached.push(directory);
                        else state.unavailable.push(directory);
                        continue;
                    }
                    // Recovery can inspect an incomplete npm replacement.
                    // The binding still identifies this entry, even when its
                    // installed bytes cannot be verified at the moment.
                    const matches = target ? bindingMatches({ executable: found.node, args: [found.entry] }, target) :
                        normalizedPath(resolvedPath(found.entry)) === expectedEntry;
                    if (!matches) state.detached.push(directory);
                    else if (!usableExecutable(found.node)) state.unavailable.push(directory);
                    else state.bindings.push(found);
                } catch {
                    if (directory) state.unavailable.push(directory);
                    else state.incomplete = true;
                }
            }
        } finally {
            entries.closeSync();
        }
        state.verified = !!target && !state.incomplete && !state.unavailable.length;
    } catch (error) {
        if (opened || (error as NodeJS.ErrnoException).code !== 'ENOENT') state.incomplete = true;
    }
    state.bindings.sort((a, b) => a.config_dir < b.config_dir ? -1 : a.config_dir > b.config_dir ? 1 : 0);
    state.unavailable.sort();
    state.detached.sort();
    return state;
}
