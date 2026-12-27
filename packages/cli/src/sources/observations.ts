import { randomUUID } from 'node:crypto';
import { opendirSync } from 'node:fs';
import { join } from 'node:path';
import type { SourceContext, SourceDefinition, SourceObservation, SourceRegistry, SourceView } from '@fbincon/statusline-core/contracts/ui';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { emptyObservation, githubBranch, matchesScope, observationAt, observationContext,
    parseObservation, scalar, sourceContext, sourceError, sourceView, stamp, withdrawsCommandValue } from '@fbincon/statusline-core/extensions/model';
import { withLock } from '@fbincon/statusline-platform/files';
import { revision } from '@fbincon/statusline-platform/hash';
import { readSourceFile } from '@fbincon/statusline-platform/source-files';
import { safeTarget } from '../integration/paths.js';
import { authRevision } from './context.js';
import { pruneSourceState, readSourceJson, readSourceRegistry, readSourceState, sourceRoot, writeSourceState } from './storage.js';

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
    readonly root: string;

    constructor(readonly configDir: string, readonly now: () => number = Date.now) {
        this.root = sourceRoot(configDir);
    }

    readRegistry(): SourceRegistry { return readSourceRegistry(this.configDir); }

    /** A cold command source has no value for any checkout. Inspect names only,
     * and keep the regular identity lookup on uncertainty or a large cache. */
    mayHaveObservation(id: string): boolean {
        const directory = join(this.root, 'observations');
        try {
            safeTarget(this.configDir, directory);
            const entries = opendirSync(directory);
            try {
                for (let i = 0; i < 64; i++) {
                    const entry = entries.readSync();
                    if (!entry) return false;
                    if (entry.name.startsWith(id + '-') && entry.name.endsWith('.json')) return true;
                }
            } finally { entries.closeSync(); }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        }
        return true;
    }

    private path(source: SourceDefinition, context: SourceContext): string {
        return join(this.root, 'observations', source.id + '-' + revision(context) + '.json');
    }

    private raw(source: SourceDefinition, context: SourceContext): unknown {
        if (source.kind === 'github' && 'reason' in githubBranch(source, context))
            return null;
        try { return readSourceState(this.path(source, context)); }
        catch { return null; }
    }

    private decode(source: SourceDefinition, raw: unknown): StoredObservation | null {
        try {
            if (!object(raw) || raw.version !== 1)
                return null;
            const parse = (value: unknown): SourceObservation | null => {
                if (value === null)
                    return null;
                if (!object(value) || value.version !== 1 || value.source_id !== source.id ||
                    value.source_revision !== source.revision || !['valid', 'missing', 'partial', 'error', 'unsupported'].includes(value.state as string))
                    sourceError('invalid');
                sourceContext(value.context);
                stamp(value.observed_at);
                if (value.value !== null)
                    scalar(value.value);
                if (value.fields !== undefined && (!object(value.fields) ||
                    Object.values(value.fields).some(field => field !== null && !['string', 'number', 'boolean'].includes(typeof field))))
                    sourceError('invalid');
                return value as unknown as SourceObservation;
            };
            const current = parse(raw.current);
            const publication_id = typeof raw.publication_id === 'string' ? raw.publication_id : undefined;
            return current ? { version: 1, current, good: parse(raw.good), publication_id } : null;
        }
        catch {
            return null;
        }
    }

    stored(source: SourceDefinition, context: SourceContext): StoredObservation | null {
        return this.decode(source, this.raw(source, context));
    }

    publish(source: SourceDefinition, context: SourceContext, observation: SourceObservation,
        options: PublicationOptions = {}): StoredObservation {
        const lockPath = join(this.root, 'observations.lock');
        safeTarget(this.configDir, lockPath);
        // Workers can already hold the configuration lock. Reading the
        // registry under the cache lock never acquires the configuration lock.
        return withLock(lockPath, () => {
            const raw = this.raw(source, context);
            if (object(raw) && raw.version === 1 && object(raw.current) &&
                raw.current.source_id === source.id && raw.current.source_revision !== source.revision) {
                const latest = this.readRegistry().sources.find(candidate => candidate.id === source.id);
                if (!latest)
                    sourceError('not_found');
                if (!latest.enabled || latest.revision !== source.revision)
                    return { version: 1, current: observation, good: null };
            }
            const previous = this.decode(source, raw);
            // A publisher committed after this JSON read began. Sample the
            // source again before merging, including when its time is missing.
            if (!options.clearGood && options.sampled !== undefined && options.sampled?.publication_id !== previous?.publication_id) {
                observation = options.deadline !== undefined && this.now() >= options.deadline
                    ? emptyObservation(source, context, 'timeout') : readLocal(source, context);
            }
            // An unsupported command result withdraws the previous value even
            // across a subsequent timeout. Also honor pre-upgrade snapshots.
            const clear = options.clearGood || withdrawsCommandValue(source, observation);
            const previousGood = previous && !withdrawsCommandValue(source, previous.current) ? previous.good : null;
            const good = clear ? null : observation.value !== null && ['valid', 'partial'].includes(observation.state)
                ? observation : previousGood;
            if (previous && JSON.stringify(previous.current) === JSON.stringify(observation) && JSON.stringify(previous.good) === JSON.stringify(good))
                return previous;
            const result: StoredObservation = { version: 1, publication_id: randomUUID(), current: observation, good };
            writeSourceState(this.configDir, this.path(source, context), result, !options.nonBlocking);
            pruneSourceState(join(this.root, 'observations'), () => this.now());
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
                    const unchanged = sampled && observed.value !== null && ['valid', 'partial'].includes(observed.state) &&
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
