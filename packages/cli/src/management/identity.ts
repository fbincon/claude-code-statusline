import { accessSync, constants, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { PackageError, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import type { PackageInstallationEvidence, PackageLocationEvidence, PackageTargetBuild } from '@fbincon/statusline-core/contracts/ui';
import { normalizedPath, resolvedPath, sameLaunchEntry, which } from '@fbincon/statusline-platform/commands';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import {
    boundPackage, globalPackageBin, globalPackageRoot, globalPrefixForRoot, persistentStatuslineEntry, productIdentity, productRoot,
} from '@fbincon/statusline-platform/npm';
import { createStorage } from '../config/storage.js';
import { bindingRecord } from '../integration/ownership.js';
import type { InstallationRecord } from './store.js';

export const packageEntryPath = (root: string): string => join(root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
const samePath = (a: string, b: string): boolean => normalizedPath(resolvedPath(a)) === normalizedPath(resolvedPath(b));
const validDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const validIntegrity = (value: unknown): value is string => typeof value === 'string' && /^sha512-[A-Za-z0-9+/]{86}==$/u.test(value);

export interface InstallationContext {
    configDir: string;
    origin: string;
    explicit?: string | null;
    defaultPrefix: string | null;
    npmCache?: string;
    environment: NodeJS.ProcessEnv;
}

interface Candidate {
    evidence: PackageLocationEvidence;
    identity: PackageIdentity | null;
}

export interface InstallationSelection {
    prefix: string | null;
    identity: PackageIdentity | null;
    binding: LaunchSpec | null;
    boundVersion: string | null;
    boundIdentity: PackageIdentity | null;
    origin: PackageIdentity | null;
    locations: PackageLocationEvidence[];
    reasons: string[];
}

export function originIdentity(entry: string): PackageIdentity | null {
    try {
        // The caller may carry the package root or the entry path. Accept only
        // the known CLI files when using a path within a product installation.
        const root = productRoot(join(entry, 'package.json'));
        if (!root || ![root, packageEntryPath(root), join(root, 'bin/claude-statusline.js')].some(path => samePath(path, entry)))
            return null;
        return productIdentity(root);
    } catch {
        return null;
    }
}

export function inferredNpxCache(origin: PackageIdentity): string | undefined {
    const modules = dirname(dirname(origin.root)), run = dirname(modules), npx = dirname(run);
    const cache = dirname(npx);
    return samePath(npx, join(cache, '_npx')) && samePath(origin.root, join(run, 'node_modules', PACKAGE_NAME))
        ? cache : undefined;
}

/** Resolve a persistent npm target from observed paths. Do not run anything
 * found on PATH, and keep an empty npm default from masking a real install. */
export function selectInstallation(context: InstallationContext): InstallationSelection {
    const { configDir, environment } = context;
    const candidates: Candidate[] = [], reasons: string[] = [];
    const observed = new Map<string, PackageIdentity | null | 'unverified'>();
    function read(prefix: string): PackageIdentity | null | 'unverified' {
        const key = normalizedPath(prefix);
        if (!observed.has(key)) {
            try { observed.set(key, productIdentity(globalPackageRoot(prefix), prefix)); }
            catch { observed.set(key, 'unverified'); }
        }
        return observed.get(key)!;
    }
    function inspect(source: PackageLocationEvidence['source'], prefix: string | null, entry: string | null = null,
        verify?: (identity: PackageIdentity) => boolean, knownEntry = false): Candidate {
        const canonical = prefix ? resolvedPath(prefix) : null;
        const observation = canonical ? read(canonical) : null;
        const identity = observation && observation !== 'unverified' && (!verify || verify(observation)) ? observation : null;
        const state = identity ? 'verified' : observation || entry && !knownEntry || !canonical ? 'unverified' : 'empty';
        const candidate: Candidate = { identity, evidence: { source, prefix: canonical, entry: entry ?? identity?.entry ?? null, state } };
        candidates.push(candidate);
        return candidate;
    }
    const explicit = context.explicit ? inspect('explicit', context.explicit) : null;
    const defaultCandidate = inspect('npm-default', context.defaultPrefix);
    const origin = originIdentity(context.origin);
    const inferredCache = origin && inferredNpxCache(origin);
    const npxCache = context.npmCache ?? inferredCache;
    const runningPrefix = origin && globalPrefixForRoot(origin.root);
    const ignoredOrigin = origin && npxCache && inferredCache && samePath(npxCache, inferredCache);
    if (origin && runningPrefix && !ignoredOrigin) {
        inspect('running', runningPrefix, origin.entry, identity => samePath(identity.entry, origin.entry));
    } else if (context.origin) {
        candidates.push({ identity: null, evidence: { source: 'running', prefix: null, entry: origin?.entry ?? context.origin, state: origin ? 'ignored' : 'unverified' } });
    }
    const pathEntry = origin && npxCache ? persistentStatuslineEntry(origin, npxCache, environment) : which('claude-statusline', environment);
    const pathCandidate = pathEntry ? inspect('path', pathPrefix(pathEntry), pathEntry,
        identity => sameLaunchEntry(pathEntry, { executable: process.execPath, args: [identity.entry] })) : null;
    let binding: LaunchSpec | null = null, boundVersion: string | null = null, boundCandidate: Candidate | null = null;
    try {
        const record = bindingRecord(configDir, createStorage());
        if (record) {
            binding = record.launch as LaunchSpec;
            boundVersion = record.backend_version as string;
            const entry = binding.args.length === 1 ? binding.args[0]! : binding.executable;
            const bound = isAbsolute(entry) && isAbsolute(binding.executable) ? boundPackage(resolvedPath(entry)) : null;
            const prefix = bound?.prefix ?? (isAbsolute(entry) ? pathPrefix(entry) : null);
            boundCandidate = inspect('claude', prefix, entry, identity => bindingMatches(binding!, identity), !!(bound && bound.prefix));
            if (boundCandidate.identity && !usableExecutable(binding.executable)) boundCandidate.evidence.state = 'unverified';
        }
    } catch {
        reasons.push('io_error');
        inspect('claude', null);
    }
    let selected = explicit;
    if (explicit) {
        const sameMissing = boundCandidate?.evidence.state === 'empty' && explicit.evidence.state === 'empty' &&
            boundCandidate.evidence.prefix === explicit.evidence.prefix;
        if (boundCandidate && !sameMissing && (!boundCandidate.identity || !explicit.identity || !bindingMatches(binding!, explicit.identity)))
            reasons.push('prefix_ambiguous');
        if (explicit.evidence.state === 'unverified') reasons.push('identity');
    } else {
        const durable = candidates.filter(candidate => candidate.identity);
        const distinct = new Set(durable.map(candidate => normalizedPath(candidate.identity!.prefix)));
        const missingBinding = boundCandidate?.evidence.state === 'empty' ? boundCandidate : null;
        if (missingBinding?.evidence.prefix) distinct.add(normalizedPath(missingBinding.evidence.prefix));
        if (distinct.size > 1 || pathCandidate?.evidence.state === 'unverified' ||
            boundCandidate?.evidence.state === 'unverified' && !boundCandidate.identity ||
            defaultCandidate.evidence.prefix && defaultCandidate.evidence.state === 'unverified' ||
            runningPrefix && !ignoredOrigin && !durable.some(candidate => candidate.evidence.source === 'running')) {
            reasons.push('prefix_ambiguous');
        } else {
            selected = durable[0] ?? missingBinding ?? (defaultCandidate.evidence.state === 'empty' ? defaultCandidate : null);
        }
    }
    return {
        prefix: selected?.evidence.prefix ?? null, identity: selected?.identity ?? null,
        binding, boundVersion, boundIdentity: boundCandidate?.identity ?? null,
        origin, locations: candidates.map(candidate => candidate.evidence), reasons,
    };
}

function pathPrefix(entry: string): string | null {
    if (!isAbsolute(entry)) return null;
    const fromRoot = productRoot(resolvedPath(entry));
    if (fromRoot) return globalPrefixForRoot(fromRoot);
    const parent = dirname(entry);
    const prefix = process.platform === 'win32' ? parent : dirname(parent);
    return samePath(entry, globalPackageBin(prefix)) ? prefix : null;
}

export function bindingMatches(binding: LaunchSpec, identity: PackageIdentity): boolean {
    if (binding.args.length === 1)
        return isAbsolute(binding.executable) && isAbsolute(binding.args[0]!) && samePath(binding.args[0]!, identity.entry);
    return !binding.args.length && isAbsolute(binding.executable) && sameLaunchEntry(binding.executable, { executable: process.execPath, args: [identity.entry] });
}

export function usableExecutable(path: string): boolean {
    if (!isAbsolute(path)) return false;
    try {
        if (!statSync(path).isFile()) return false;
        accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

export function sameIdentity(a: PackageIdentity, b: PackageIdentity): boolean {
    return a.version === b.version && a.root === b.root && a.entry === b.entry && a.prefix === b.prefix &&
        a.inventory_sha256 === b.inventory_sha256;
}

/** Comparing automatic and explicit views of one target must use the same
 * evidence. Caller-provided selection and local npm discovery are separate
 * from the observed running entry, PATH launcher and Claude binding. */
export function observedLocations(selection: InstallationSelection): PackageLocationEvidence[] {
    return selection.locations.filter(({ source }) => source !== 'explicit' && source !== 'npm-default');
}

function validRegistry(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 8192) return false;
    try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && !/[\p{Cc}\p{Cs}]/u.test(value);
    } catch { return false; }
}

/** Missing historical digests remain readable with no verified provenance. */
export function recordedInstallation(identity: PackageIdentity | null, record: InstallationRecord | null): PackageInstallationEvidence['state'] {
    if (!record) return 'unverified';
    if (!identity) return 'conflict';
    const enrolled = record.current;
    if (enrolled.entry !== identity.entry || enrolled.root !== identity.root || enrolled.prefix !== identity.prefix)
        return 'conflict';
    // A different observed version can come from a normal npm installation or
    // an upgrade that refreshed a different Claude directory. Its old scope
    // record cannot authenticate the current version.
    if (enrolled.version !== identity.version) return 'unverified';
    if (enrolled.integrity != null && !validIntegrity(enrolled.integrity) ||
        enrolled.registry != null && !validRegistry(enrolled.registry)) return 'conflict';
    if (enrolled.inventory_sha256 === undefined) return 'unverified';
    return validDigest(enrolled.inventory_sha256) && sameIdentity(identity, enrolled) ? 'verified' : 'conflict';
}

export function reviewedInstallation(selection: InstallationSelection, record: InstallationRecord | null): Pick<PackageInstallationEvidence,
    'state' | 'node' | 'bound_node' | 'inventory_sha256' | 'registry' | 'integrity' | 'locations'> {
    const state = recordedInstallation(selection.identity, record);
    return {
        state, node: process.execPath, bound_node: selection.binding?.executable ?? null,
        inventory_sha256: selection.identity?.inventory_sha256 ?? null,
        registry: state === 'verified' && validRegistry(record!.current.registry) ? record!.current.registry : null,
        integrity: state === 'verified' && validIntegrity(record!.current.integrity) ? record!.current.integrity : null,
        locations: selection.locations,
    };
}

/** Metadata can prove equivalence only when the registered bytes still match.
 * A staged inventory compares the actual two artifacts. */
export function compareTargetBuild(current: PackageIdentity | null, target: { version: string; integrity: string; registry: string },
    staged?: PackageIdentity): PackageTargetBuild {
    const digest = staged?.inventory_sha256 ?? null;
    if (!current || current.version !== target.version)
        return { state: staged ? 'verified' : 'unverified', inventory_sha256: digest };
    const recorded = validIntegrity(current.integrity) && !!current.registry;
    const sameSource = recorded && current.integrity === target.integrity && current.registry === target.registry;
    if (staged)
        return { state: staged.inventory_sha256 === current.inventory_sha256 && (!recorded || sameSource) ? 'verified' : 'conflict', inventory_sha256: digest };
    if (!recorded)
        return { state: 'unverified', inventory_sha256: null };
    return sameSource
        ? { state: 'verified', inventory_sha256: current.inventory_sha256 ?? null }
        : { state: 'conflict', inventory_sha256: null };
}

export function assertSelected(selection: InstallationSelection, expectedPrefix: string): void {
    if (selection.reasons.length) throw new PackageError(selection.reasons[0]!);
    if (selection.prefix === null || !samePath(selection.prefix, expectedPrefix)) throw new PackageError('conflict');
}

export function describeInstallation(selection: InstallationSelection, record: InstallationRecord | null, language: Language): string {
    const evidence = reviewedInstallation(selection, record);
    return t('package.identity_review', language, {
        state: t('package.ui.identity_' + evidence.state, language), node: evidence.node,
        entry: selection.identity?.entry ?? '—', inventory: evidence.inventory_sha256 ?? '—', registry: evidence.registry ?? '—',
    });
}
