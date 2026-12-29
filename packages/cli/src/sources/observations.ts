import { randomUUID } from 'node:crypto';
import { opendirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SourceContext, SourceDefinition, SourceObservation, SourceRegistry, SourceView } from '@fbincon/statusline-core/contracts/ui';
import { fileRule } from '@fbincon/statusline-core/config/file-rules';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { emptyObservation, githubBranch, matchesScope, observationAt, observationContext,
    parseObservation, sameContext, scalar, sourceContext, sourceError, sourceId, sourceText, sourceView, stamp,
    withdrawsCommandValue } from '@fbincon/statusline-core/extensions/model';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { withLock } from '@fbincon/statusline-platform/files';
import { revision } from '@fbincon/statusline-platform/hash';
import { readSourceFile } from '@fbincon/statusline-platform/source-files';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { assertLayoutWritable, rolePath } from '../config/layout.js';
import { safeTarget } from '../integration/paths.js';
import { authRevision } from './context.js';
import { pruneSourceState, readSourceJson, readSourceRegistry, sourceRoot, writeSourceState } from './storage.js';
import { sourceLockPath } from './locks.js';

const OBSERVATION_NAME = /^observation-([a-f0-9]{64})-[a-f0-9]{64}-v2\.json$/u;
const LEGACY_OBSERVATION_NAME = /^([A-Za-z0-9][A-Za-z0-9_-]{0,95})-[a-f0-9]{64}\.json$/u;
const OBSERVATION_RULE = fileRule('source-observations');

export function observationFile(name: string): boolean {
    return OBSERVATION_NAME.test(name) || LEGACY_OBSERVATION_NAME.test(name);
}

function readObservation(path: string): unknown {
    const bytes = readOwnedFile(path, OBSERVATION_RULE.maxBytes);
    return bytes === null ? undefined : decodeRecord(decodeUtf8(bytes));
}

function contextMatches(value: unknown, context: SourceContext): boolean {
    try { return sameContext(sourceContext(value), context); }
    catch { return false; }
}

export function readLocal(source: SourceDefinition, context: SourceContext): SourceObservation {
    try {
        const bytes = readSourceFile(source.settings.path!);
        return bytes === null ? emptyObservation(source, context, 'missing_file', 'missing')
            : parseObservation(readSourceJson(bytes), source, context);
    }
    catch (error) {
        return emptyObservation(source, context, error instanceof ConfigError ? error.code : 'read_error');
    }
}

interface StoredObservation {
    version: 1;
    /** Internal publication identity. Older v1 caches omit it. */
    publication_id?: string;
    current: SourceObservation;
    good: SourceObservation | null;
}

function hasObservedValue(observation: SourceObservation): boolean {
    return observation.value !== null && (observation.state === 'valid' || observation.state === 'partial');
}

function samePublication(before: StoredObservation | null, after: StoredObservation | null): boolean {
    if (before?.publication_id !== after?.publication_id) return false;
    // Older writers can replace a record without assigning a publication ID.
    return before?.publication_id !== undefined || JSON.stringify(before) === JSON.stringify(after);
}

interface PublicationOptions {
    sampled?: StoredObservation | null;
    deadline?: number;
    clearGood?: boolean;
    nonBlocking?: boolean;
}
interface ViewOptions {
    publishLocal?: boolean;
    historicalAt?: number;
    nonBlocking?: boolean;
}

/** Shared by rendering and source management. Has no provider execution dependencies. */
export class SourceObservations {
    constructor(readonly configDir: string, readonly now: () => number = Date.now) {}

    get root(): string { return sourceRoot(this.configDir); }
    private get directory(): string { return rolePath(this.configDir, 'source-observations'); }

    readRegistry(): SourceRegistry { return readSourceRegistry(this.configDir); }

    /** A cold command source has no value for any checkout. Inspect names only,
     * and keep the regular identity lookup on uncertainty or a large cache. */
    mayHaveObservation(id: string): boolean {
        const digest = revision(id), folded = id.toLowerCase();
        try {
            const directory = this.directory;
            safeTarget(this.configDir, directory);
            const entries = opendirSync(directory);
            try {
                for (let i = 0; i < 64; i++) {
                    const entry = entries.readSync();
                    if (!entry) return false;
                    if (OBSERVATION_NAME.exec(entry.name)?.[1] === digest) return true;
                    // A legacy entry can have different spelling on a case-insensitive volume.
                    // The subsequent read must verify the full stored identity.
                    if (LEGACY_OBSERVATION_NAME.exec(entry.name)?.[1]?.toLowerCase() === folded) return true;
                }
            } finally { entries.closeSync(); }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        }
        return true;
    }

    private paths(source: SourceDefinition, context: SourceContext): { current: string; legacy: string } {
        const id = sourceId(source.id), contextDigest = revision(context), directory = this.directory;
        // The version suffix keeps the new names disjoint even from legacy IDs
        // that start with "observation-" or consist entirely of hexadecimal.
        return {
            current: join(directory, `observation-${revision(id)}-${contextDigest}-v2.json`),
            legacy: join(directory, `${id}-${contextDigest}.json`),
        };
    }

    private read(source: SourceDefinition, context: SourceContext, paths: { current: string; legacy: string }):
        { raw: unknown; legacy: boolean } {
        if (source.kind === 'github' && 'reason' in githubBranch(source, context))
            return { raw: null, legacy: false };
        try {
            safeTarget(this.configDir, dirname(paths.current));
            const current = readObservation(paths.current);
            // Fall back only when the new file is absent. An unreadable or
            // invalid new file must not revive the old value.
            return current === undefined ? { raw: readObservation(paths.legacy), legacy: true } : { raw: current, legacy: false };
        }
        catch { return { raw: null, legacy: false }; }
    }

    private decode(source: SourceDefinition, context: SourceContext, raw: unknown): StoredObservation | null {
        try {
            if (!object(raw) || raw.version !== 1)
                return null;
            const parse = (value: unknown): SourceObservation | null => {
                if (value === null)
                    return null;
                if (!object(value) || value.version !== 1 || value.source_id !== source.id ||
                    value.source_revision !== source.revision || !contextMatches(value.context, context) ||
                    !['valid', 'missing', 'partial', 'error', 'unsupported'].includes(value.state as string))
                    sourceError('invalid');
                sourceText(value.reason);
                if (value.unit !== null)
                    sourceText(value.unit, 32, true);
                if (value.observed_at === undefined || value.value === null && value.state === 'valid')
                    sourceError('invalid');
                stamp(value.observed_at);
                if (value.value !== null)
                    scalar(value.value);
                if (value.fields !== undefined && (!object(value.fields) ||
                    Object.values(value.fields).some(field => field !== null && typeof field !== 'string' &&
                        typeof field !== 'boolean' && !Number.isFinite(field))))
                    sourceError('invalid');
                if (value.checks !== undefined && !Array.isArray(value.checks))
                    sourceError('invalid');
                if (value.identity !== undefined) {
                    const identity = value.identity;
                    if (!object(identity)) sourceError('invalid');
                    for (const field of ['host', 'repository', 'account', 'auth_revision'])
                        sourceText(identity[field]);
                }
                return value as unknown as SourceObservation;
            };
            const current = parse(raw.current), good = parse(raw.good);
            if (!current || good && !hasObservedValue(good))
                return null;
            const publication_id = typeof raw.publication_id === 'string' ? raw.publication_id : undefined;
            return { version: 1, current, good, publication_id };
        }
        catch {
            return null;
        }
    }

    stored(source: SourceDefinition, context: SourceContext): StoredObservation | null {
        context = observationContext(source, context);
        return this.decode(source, context, this.read(source, context, this.paths(source, context)).raw);
    }

    publish(source: SourceDefinition, context: SourceContext, observation: SourceObservation,
        options: PublicationOptions = {}): StoredObservation {
        context = observationContext(source, context);
        const observedContext = observationContext(source, observation.context);
        if (observation.source_id !== source.id || observation.source_revision !== source.revision ||
            !sameContext(observedContext, context))
            sourceError('invalid');
        if (!sameContext(observation.context, observedContext))
            observation = { ...observation, context: observedContext };
        assertLayoutWritable(this.configDir);
        const lockPath = sourceLockPath(this.configDir, 'observations');
        safeTarget(this.configDir, lockPath);
        // Workers can already hold the configuration lock. Reading the
        // registry under the cache lock never acquires the configuration lock.
        return withLock(lockPath, () => {
            if (sourceLockPath(this.configDir, 'observations') !== lockPath) sourceError('busy');
            const paths = this.paths(source, context);
            const { raw, legacy } = this.read(source, context, paths);
            if (object(raw) && raw.version === 1 && object(raw.current) &&
                raw.current.source_id === source.id && typeof raw.current.source_revision === 'string' &&
                raw.current.source_revision !== source.revision && contextMatches(raw.current.context, context)) {
                const latest = this.readRegistry().sources.find(candidate => candidate.id === source.id);
                if (!latest)
                    sourceError('not_found');
                if (!latest.enabled || latest.revision !== source.revision)
                    return { version: 1, current: observation, good: null };
            }
            const previous = this.decode(source, context, raw);
            // A publisher committed after this JSON read began. Sample the
            // source again before merging, including when its time is missing.
            if (!options.clearGood && options.sampled !== undefined && !samePublication(options.sampled, previous)) {
                observation = options.deadline !== undefined && this.now() >= options.deadline
                    ? emptyObservation(source, context, 'timeout') : readLocal(source, context);
            }
            // An unsupported command result withdraws the previous value even
            // across a subsequent timeout. Also honor pre-upgrade snapshots.
            const clear = options.clearGood || withdrawsCommandValue(source, observation);
            const previousGood = previous && !withdrawsCommandValue(source, previous.current) ? previous.good : null;
            const good = clear ? null : hasObservedValue(observation) ? observation : previousGood;
            if (!legacy && previous && JSON.stringify(previous.current) === JSON.stringify(observation) && JSON.stringify(previous.good) === JSON.stringify(good))
                return previous;
            const result: StoredObservation = { version: 1, publication_id: randomUUID(), current: observation, good };
            writeSourceState(this.configDir, paths.current, result, !options.nonBlocking);
            pruneSourceState(this.configDir, dirname(paths.current), this.now, observationFile);
            return result;
        }, options.nonBlocking);
    }

    viewSource(source: SourceDefinition | undefined, context: SourceContext,
        { publishLocal = true, historicalAt, nonBlocking = false }: ViewOptions = {}): SourceView {
        if (!source || !source.enabled || !matchesScope(source.scope, context))
            return sourceView(source, context, null, null, this.now());
        context = observationContext(source, context);
        if (source.kind === 'json') {
            const sampled = publishLocal && historicalAt === undefined ? this.stored(source, context) : undefined;
            const observed = readLocal(source, context);
            try {
                if (sampled !== undefined) {
                    // An unchanged successful sample requires no cache write.
                    const unchanged = sampled && hasObservedValue(observed) &&
                        JSON.stringify(sampled.current) === JSON.stringify(observed);
                    const published = unchanged ? sampled : this.publish(source, context, observed, { sampled, nonBlocking });
                    return sourceView(source, context, published.current, published.good, this.now());
                }
            }
            catch { /* Busy or unavailable cache. Report the actual bounded read below. */ }
            const prior = this.stored(source, context);
            return sourceView(source, context, observed, prior?.good ?? null, this.now(), historicalAt);
        }
        const data = this.stored(source, context);
        const identity = historicalAt === undefined ? data?.current.identity ?? data?.good?.identity
            : (observationAt(data?.current ?? null, historicalAt) ?? observationAt(data?.good ?? null, historicalAt))?.identity;
        if (source.kind === 'github' && identity && (identity.auth_revision !== authRevision() ||
            identity.host !== source.settings.host || identity.repository !== source.settings.repository || identity.account !== source.settings.account))
            return { ...sourceView(source, context, null, null, this.now()), state: 'mismatch', reason: 'identity' };
        return sourceView(source, context, data?.current ?? null, data?.good ?? null, this.now(), historicalAt);
    }
}
