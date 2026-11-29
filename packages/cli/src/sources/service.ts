import { validSourceExecution } from '@fbincon/statusline-core/editor/source-validation';
import { SourceBindings } from './bindings.js';
import { safeLink } from '@fbincon/statusline-core/terminal/links';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve, isAbsolute } from 'node:path';
import { readdirSync, statSync, unlinkSync, mkdirSync, rmdirSync } from 'node:fs';
import { SOURCE_REGISTRY_VERSION, type SourceDefinition, type SourceContext, type SourceReference, type SourceJob, type SourceObservation, type SourcesResult, type SourceMutationResult, type SourceView, type AutomaticStatus } from '@fbincon/statusline-core/contracts/ui';
import { SOURCE_FILENAME, MAX_SOURCE_BYTES, emptyRegistry, registry, definition, executionSummary, sourceError, sourceField, sourceId, sourceText, sourceContext, matchesScope, sameContext, observationContext, observationAt, sourceView, emptyObservation, stamp, scalar, githubBranch } from '@fbincon/statusline-core/extensions/model';
import { object, ConfigError, integer } from '@fbincon/statusline-core/config/validation';
import { readJson } from '@fbincon/statusline-core/json-read';
import { revision } from '@fbincon/statusline-platform/hash';
import { readSourceFile } from '@fbincon/statusline-platform/source-files';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { privateDirectory, atomicWrite, withLock } from '@fbincon/statusline-platform/files';
import { expandUser, which } from '@fbincon/statusline-platform/commands';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
import type { ConfigurationService } from '../config/service.js';
import { jsonBytes, artifact } from '../config/storage.js';
import { commit } from '../recovery/files.js';
import { safeTarget } from '../integration/paths.js';
import { contextFor, authRevision } from './context.js';
import { automaticJobActive, manualJobActive, settlementTime, automaticStatus, refreshIdentity, reconcileAutomaticOutcome, readAutomatic, writeAutomatic } from './automatic-state.js';
import { readLocal, refreshCommand, refreshGithub, failure } from './providers.js';
interface Stored {
    version: 1;
    /** Internal publication identity. Older v1 caches omit it. */
    publication_id?: string;
    current: SourceObservation;
    good: SourceObservation | null;
}
interface PublicationOptions {
    sampled?: Stored | null;
    deadline?: number;
    clearGood?: boolean;
}
export class SourceService {
    readonly root: string;
    constructor(readonly configuration: ConfigurationService, readonly now: () => number = Date.now, readonly launchWorker?: (job: SourceJob) => void, readonly githubRefresh = refreshGithub) {
        this.root = join(configuration.context.configDir, 'statusline_runtime', 'sources');
    }
    read(): SourcesResult {
        const bytes = readSourceFile(join(this.configuration.context.configDir, SOURCE_FILENAME));
        const value = bytes === null ? emptyRegistry() : registry(readJson(decodeUtf8(bytes), { duplicate: () => sourceError('invalid'), constant: () => sourceError('type') }));
        return { ...value, revision: revision(value) };
    }
    bindings() { return new SourceBindings(this); }
    review(id: unknown) { const source = this.source(id); return { source, review_revision: source.revision }; }
    source(id: unknown): SourceDefinition {
        const source = this.read().sources.find(source => source.id === sourceId(id));
        if (!source)
            sourceError('not_found');
        return source;
    }
    private canonical(source: SourceDefinition): SourceDefinition {
        const result = definition(source), s = result.settings;
        if (result.scope.project) {
            const project = projectPaths.canonical(resolve(expandUser(result.scope.project)));
            if (!project)
                return sourceField('project', () => sourceError('scope'));
            result.scope.project = contextFor(project).project;
        }
        if (s.path)
            s.path = resolve(expandUser(s.path));
        if (s.cwd) {
            const cwd = projectPaths.canonical(resolve(expandUser(s.cwd)));
            if (!cwd)
                return sourceField('cwd', () => sourceError('scope'));
            s.cwd = cwd;
        }
        if (s.executable) {
            const found = isAbsolute(s.executable) ? s.executable : which(s.executable);
            if (!found)
                return sourceField('executable', () => sourceError('missing_program'));
            s.executable = resolve(found);
        }
        return result;
    }
    mutate(value: unknown): SourceMutationResult {
        if (!object(value) || typeof value.action !== 'string')
            sourceError('invalid');
        return this.configuration.io.lock(this.configuration.context.configDir, () => {
            const current = this.read();
            if (value.expected_revision !== current.revision)
                sourceError('conflict');
            const path = join(this.configuration.context.configDir, SOURCE_FILENAME), raw = readSourceFile(path);
            const state = registry({ version: current.version, sources: current.sources, bindings: current.bindings, automatic: current.automatic });
            let binding: SourceReference | undefined;
            const id = sourceField('id', () => sourceId(value.id)), selected = state.sources.find(s => s.id === id);
            if (value.action === 'add' || value.action === 'edit') {
                if (!object(value.source) || (value.action === 'edit' && !selected))
                    sourceError('conflict');
                if (value.action === 'add' && selected)
                    throw new ConfigError('sources.error.duplicate_id', { sourceField: 'id' }, 'conflict');
                const spec = value.source, settings = spec.settings;
                const useDefaultBranch = value.action === 'add' && spec.kind === 'github' && object(settings) && !Object.hasOwn(settings, 'branch');
                const source = this.canonical(definition({ ...spec, settings: useDefaultBranch ? { ...settings, branch: null } : settings, id, enabled: false, revision: randomUUID() }));
                if (source.kind === 'github' && source.settings.branch === null)
                    state.version = SOURCE_REGISTRY_VERSION;
                state.automatic = state.automatic.filter(p => p.source_id !== id);
                if (selected) {
                    this.cancelSource(id);
                    state.sources[state.sources.indexOf(selected)] = source;
                }
                else
                    state.sources.push(source);
            }
            else {
                if (!selected)
                    sourceError('not_found');
                if (value.action === 'auto-on' || value.action === 'auto-off') {
                    if (!['github', 'command'].includes(selected.kind)) sourceError('invalid');
                    if (selected.kind === 'command' && state.version === 2) state.version = 3;
                    const prior = state.automatic.find(p => p.source_id === id);
                    if (value.action === 'auto-on') {
                        if (!selected.enabled || value.review_revision !== selected.revision) sourceError('review');
                        const interval = value.interval_seconds === undefined ? prior?.interval_seconds ?? (selected.kind === 'command' ? 300 : Math.max(60, Math.min(86400, selected.ttl_seconds))) : integer(value.interval_seconds, 60, 86400, 'interval_seconds');
                        state.automatic = state.automatic.filter(p => p.source_id !== id);
                        state.automatic.push({ source_id: id, enabled: true, review_revision: selected.revision, interval_seconds: interval, auth_revision: selected.kind === 'github' ? authRevision() : revision([selected.id, selected.revision]) });
                        const scheduling = readAutomatic(this.configuration.context.configDir);
                        scheduling.schedules = scheduling.schedules.filter(s => s.source_id !== id);
                        const priorJobs = this.jobs().filter(j => j.source_id === id).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
                        for (const job of priorJobs) if (!scheduling.schedules.some(s => s.key === job.identity))
                            scheduling.schedules.push({ key: job.identity, source_id: id, job_id: job.id, processed: job.id, next: this.now(), failures: 0, paused: null, last_attempt: job.started_at, last_success: null });
                        scheduling.schedules = scheduling.schedules.slice(-512);
                        writeAutomatic(this.configuration.context.configDir, scheduling);
                    } else {
                        if (prior) prior.enabled = false;
                        this.cancelSource(id, true);
                    }
                }
                else if (value.action === 'enable') {
                    if (value.review_revision !== selected.revision)
                        sourceError('review');
                    selected.enabled = true;
                }
                else if (value.action === 'disable') {
                    this.cancelSource(id);
                    state.automatic = state.automatic.filter(p => p.source_id !== id);
                    selected.enabled = false;
                }
                else if (value.action === 'remove') {
                    this.cancelSource(id);
                    state.sources = state.sources.filter(s => s.id !== id);
                    state.automatic = state.automatic.filter(p => p.source_id !== id);
                    state.bindings = state.bindings.filter(b => b.source_id !== id);
                }
                else if (value.action === 'bind') {
                    const existing = state.bindings.find(b => b.id === value.binding && b.source_id === id) ?? state.bindings.filter(b => b.source_id === id).sort((a,b) => a.id.localeCompare(b.id))[0];
                    const bid = existing?.id ?? randomUUID();
                    if (!existing) state.bindings.push({ id: bid, source_id: id });
                    binding = { binding: bid, hint: selected.name };
                    if(value.draft_owner!==undefined)this.bindings().reserve(sourceId(value.draft_owner),[bid]);
                }
                else if (value.action === 'unbind') {
                    const review=this.bindings().review(0,true),record=review.rows.find(row=>row.source_id===id&&row.id===value.binding);
                    if(review.uncertain||record&&!record.removable)sourceError('referenced');
                    state.bindings = state.bindings.filter(b => !(b.source_id === id && b.id === value.binding));
                }
                else
                    sourceError('invalid');
            }
            const validated = registry(state), bytes = jsonBytes(validated);
            if (bytes.length > MAX_SOURCE_BYTES)
                sourceError('output_limit');
            const backup = commit(this.configuration.context.configDir, 'source-' + value.action, [{ ...artifact(path, raw), desired: bytes }], this.configuration.io);
            return { ...validated, revision: revision(validated), ...(binding ? { binding } : {}), backup_dir: backup };
        });
    }
    private write(path: string, value: unknown): void {
        safeTarget(this.configuration.context.configDir, path);
        privateDirectory(this.root);
        privateDirectory(join(this.root, 'jobs'));
        privateDirectory(join(this.root, 'observations'));
        safeTarget(this.configuration.context.configDir, path);
        const bytes = jsonBytes(value);
        if (bytes.length > MAX_SOURCE_BYTES)
            sourceError('output_limit');
        atomicWrite(path, bytes);
    }
    private readValue(path: string): unknown {
        const bytes = readSourceFile(path);
        return bytes === null ? null : JSON.parse(decodeUtf8(bytes));
    }
    private jobPath(id: string) { return join(this.root, 'jobs', sourceId(id) + '.json'); }
    /** Mutations must distinguish durable terminal state from the public expiry view. */
    private persistedJob(id: unknown): SourceJob {
        const value = this.readValue(this.jobPath(sourceId(id)));
        if (!object(value) || ![1, 2, 3, 4].includes(value.version as number) || !['running', 'completed', 'failed', 'cancelled'].includes(value.state as string))
            sourceError('not_found');
        sourceId(value.id);
        sourceId(value.source_id);
        sourceId(value.source_revision);
        sourceId(value.owner);
        sourceContext(value.context);
        if (!stamp(value.started_at) || !stamp(value.deadline_at) || typeof value.reason !== 'string')
            sourceError('invalid');
        const legacy = value.version === 1 ? { ...value, trigger: 'manual', identity: revision([value.source_id, value.source_revision, value.context]) } : value;
        const job = { ...legacy, version: value.version === 4 ? 4 : 3, consumers: (value.version === 3 || value.version === 4) ? value.consumers : legacy.trigger === 'manual' ? [{owner:value.owner,expires_at:value.deadline_at}] : [] } as unknown as SourceJob;
        sourceText(job.reason,128,true);
        if(job.result!==undefined&&job.result!==null&&!validSourceExecution(job.result))sourceError('invalid');
        if (!['manual', 'automatic'].includes(job.trigger) || !/^[a-f0-9]{64}$/.test(job.identity)) sourceError('invalid');
        if (!Array.isArray(job.consumers) || job.consumers.length > 128 || new Set(job.consumers.map(c=>c.owner)).size !== job.consumers.length) sourceError('invalid');
        for(const consumer of job.consumers) {
            if(!object(consumer)||Object.keys(consumer).sort().join(',')!=='expires_at,owner')sourceError('invalid');
            sourceId(consumer.owner);
            if(!stamp(consumer.expires_at)||Date.parse(consumer.expires_at)>Date.parse(job.deadline_at))sourceError('invalid');
        }
        return job;
    }
    job(id: unknown): SourceJob {
        const job = this.persistedJob(id);
        if (job.state === 'running' && Date.parse(job.deadline_at) + 2000 < this.now())
            return { ...job, state: 'failed', reason: 'timeout' };
        return job;
    }
    jobs(): SourceJob[] {
        return this.listJobs(false);
    }
    private listJobs(persisted: boolean): SourceJob[] {
        try {
            return readdirSync(join(this.root, 'jobs')).filter(name => /^[A-Za-z0-9_-]+\.json$/u.test(name)).flatMap(name => { try {
                return [persisted ? this.persistedJob(name.slice(0, -5)) : this.job(name.slice(0, -5))];
            }
            catch {
                return [];
            } });
        }
        catch {
            return [];
        }
    }
    private cancelSource(id: string, automaticOnly = false): void {
        for (const job of this.listJobs(true))
            if (job.source_id === id && job.state === 'running' && (!automaticOnly || !manualJobActive(job,settlementTime(job,this.now()))))
                this.write(this.jobPath(job.id), { ...job, state: 'cancelled', reason: 'cancelled' });
    }
    private interestedInResult(job: SourceJob): boolean {
        const now = settlementTime(job,this.now());
        return manualJobActive(job,now) || automaticJobActive(this.configuration.context.configDir,job,now);
    }
    private superseded(job: SourceJob): boolean {
        // The public expiry view can permit another job while this worker waits for its final lock.
        return this.jobs().some(other => other.id !== job.id && other.identity === job.identity && Date.parse(other.started_at) > Date.parse(job.started_at));
    }
    release(id: unknown, owner: unknown): SourceJob {
        const consumer=sourceId(owner);
        return this.configuration.io.lock(this.configuration.context.configDir,()=>{
            const job=this.persistedJob(id);
            if(job.state!=='running'||!job.consumers.some(c=>c.owner===consumer))return this.job(id);
            job.consumers=job.consumers.filter(c=>c.owner!==consumer);
            if(!this.interestedInResult(job)){job.state='cancelled';job.reason='no_consumers';}
            this.write(this.jobPath(job.id),job);return this.job(id);
        });
    }
    cancel(id: unknown): SourceJob {
        return this.configuration.io.lock(this.configuration.context.configDir, () => {
            const job = this.persistedJob(id);
            if (job.state === 'running') {
                job.state = 'cancelled';
                job.reason = 'cancelled';
                this.write(this.jobPath(job.id), job);
                const source = this.source(job.source_id);
                if (source.enabled && source.revision === job.source_revision && !this.superseded(job))
                    this.publish(source, job.context, emptyObservation(source, job.context, 'cancelled'));
            }
            return job;
        });
    }
    start(id: unknown, contextValue: unknown, owner: unknown, trigger: 'manual' | 'automatic' = 'manual'): SourceJob {
        let createdNew = false;
        const actual = sourceContext(contextValue), ownerId = sourceId(owner);
        const job = this.configuration.io.lock(this.configuration.context.configDir, () => {
            const source = this.source(id);
            if (!source.enabled)
                sourceError('disabled');
            if (!matchesScope(source.scope, actual))
                sourceError('scope');
            const context = observationContext(source, actual), identity = refreshIdentity(source, context);
            const existing = this.jobs().find(job => job.source_id === source.id && job.state === 'running' && (source.kind !== 'github' || job.identity === identity || ![3,4].includes((this.readValue(this.jobPath(job.id)) as {version?:number})?.version ?? 0)));
            if (existing) {
                if (existing.identity !== identity || source.kind === 'command' && trigger === 'manual' && !automaticJobActive(this.configuration.context.configDir,existing,this.now())) sourceError('busy');
                const stored=this.readValue(this.jobPath(existing.id));
                if(!object(stored)||![3,4].includes(stored.version as number)||Date.parse(existing.deadline_at)<=this.now())sourceError('busy');
                if (trigger === 'manual' && !existing.consumers.some(c=>c.owner===ownerId)) {
                    if(existing.consumers.length>=128)sourceError('busy');
                    existing.consumers.push({owner:ownerId,expires_at:existing.deadline_at});
                    this.write(this.jobPath(existing.id), existing);
                }
                return existing;
            }
            const created: SourceJob = { version: 4, result: null, trigger, identity, id: randomUUID(), source_id: source.id, source_revision: source.revision, owner: ownerId, consumers: [], context,
                started_at: new Date(this.now()).toISOString(), deadline_at: new Date(this.now() + (source.kind === 'github' ? 30000 : source.settings.timeout_ms ?? 5000)).toISOString(), state: 'running', reason: 'running' };
            if(trigger==='manual')created.consumers.push({owner:ownerId,expires_at:created.deadline_at});
            if (trigger === 'automatic' && !automaticJobActive(this.configuration.context.configDir, created, this.now())) sourceError('disabled');
            this.write(this.jobPath(created.id), created);
            createdNew = true;
            return created;
        });
        if (!createdNew) return job;
        if (this.launchWorker) { this.launchWorker(job); return job; }
        const launch = this.configuration.context.launch;
        const worker = spawn(launch.executable, [...launch.args, 'source', '--config-dir', this.configuration.context.configDir, '_worker', job.id], { detached: true, stdio: 'ignore', windowsHide: true });
        worker.once('error', () => { try {
            this.cancel(job.id);
        }
        catch { /* Expires if the registry is unavailable. */ } });
        worker.unref();
        return job;
    }
    private observationPath(source: SourceDefinition, context: SourceContext): string { return join(this.root, 'observations', source.id + '-' + revision(context) + '.json'); }
    private rawObservation(source: SourceDefinition, context: SourceContext): unknown {
        if (source.kind === 'github' && 'reason' in githubBranch(source, context))
            return null;
        try { return this.readValue(this.observationPath(source, context)); }
        catch { return null; }
    }
    private stored(source: SourceDefinition, context: SourceContext, raw = this.rawObservation(source, context)): Stored | null {
        try {
            if (!object(raw) || raw.version !== 1)
                return null;
            const parse = (value: unknown): SourceObservation | null => {
                if (value === null)
                    return null;
                if (!object(value) || value.version !== 1 || value.source_id !== source.id || value.source_revision !== source.revision || !['valid', 'missing', 'partial', 'error', 'unsupported'].includes(value.state as string))
                    sourceError('invalid');
                sourceContext(value.context);
                stamp(value.observed_at);
                if (value.value !== null)
                    scalar(value.value);
                if (value.fields !== undefined && (!object(value.fields) || Object.values(value.fields).some(v => v !== null && !['string', 'number', 'boolean'].includes(typeof v))))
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
    private publish(source: SourceDefinition, context: SourceContext, observation: SourceObservation, options: PublicationOptions = {}): Stored {
        const lockPath = join(this.root, 'observations.lock');
        safeTarget(this.configuration.context.configDir, lockPath);
        // A worker can already hold the configuration lock. Taking the cache
        // lock never requires acquiring the configuration lock in return.
        return withLock(lockPath, () => {
            const raw = this.rawObservation(source, context);
            if (object(raw) && raw.version === 1 && object(raw.current) &&
                raw.current.source_id === source.id && raw.current.source_revision !== source.revision) {
                const latest = this.source(source.id);
                if (!latest.enabled || latest.revision !== source.revision) return { version: 1, current: observation, good: null };
            }
            const previous = this.stored(source, context, raw);
            // A publisher committed after this JSON read began. Sample the
            // source again before merging, including when its time is missing.
            if (!options.clearGood && options.sampled !== undefined && options.sampled?.publication_id !== previous?.publication_id) {
                observation = options.deadline !== undefined && this.now() >= options.deadline
                    ? emptyObservation(source, context, 'timeout') : readLocal(source, context);
            }
            const good = options.clearGood ? null : observation.value !== null && ['valid', 'partial'].includes(observation.state)
                ? observation : previous?.good ?? null;
            if (previous && JSON.stringify(previous.current) === JSON.stringify(observation) && JSON.stringify(previous.good) === JSON.stringify(good))
                return previous;
            const result: Stored = { version: 1, publication_id: randomUUID(), current: observation, good };
            this.write(this.observationPath(source, context), result);
            this.prune('observations');
            return result;
        });
    }
    sourceForBinding(ref: SourceReference | undefined, registry = this.read()): SourceDefinition | undefined {
        const binding = registry.bindings.find(b => b.id === ref?.binding);
        return registry.sources.find(s => s.id === binding?.source_id);
    }
    view(ref: SourceReference | undefined, context: SourceContext, publishLocal = true, historicalAt?: number): SourceView {
        return this.viewSource(this.sourceForBinding(ref), context, publishLocal, historicalAt);
    }
    viewSource(source: SourceDefinition | undefined, context: SourceContext, publishLocal = true, historicalAt?: number): SourceView {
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
                    const published = unchanged ? sampled : this.publish(source, context, observed, { sampled });
                    return sourceView(source, context, published.current, published.good, this.now());
                }
            }
            catch { /* Local cache is optional; report the actual read below. */ }
            const prior = this.stored(source, context);
            return sourceView(source, context, observed, prior?.good ?? null, this.now(), historicalAt);
        }
        const data = this.stored(source, context);
        const identity = historicalAt === undefined ? data?.current.identity ?? data?.good?.identity : (observationAt(data?.current ?? null, historicalAt) ?? observationAt(data?.good ?? null, historicalAt))?.identity;
        if (source.kind === 'github' && identity && (identity.auth_revision !== authRevision() || identity.host !== source.settings.host || identity.repository !== source.settings.repository || identity.account !== source.settings.account))
            return { ...sourceView(source, context, null, null, this.now()), state: 'mismatch', reason: 'identity' };
        return sourceView(source, context, data?.current ?? null, data?.good ?? null, this.now(), historicalAt);
    }
    diagnose(id: unknown, context: SourceContext): {
        source: SourceDefinition;
        view: SourceView;
        jobs: SourceJob[];
        automatic: AutomaticStatus;
    } {
        const source = this.source(id), applicable = matchesScope(source.scope, context);
        if (applicable)
            context = observationContext(source, context);
        const data = applicable ? this.stored(source, context) : null;
        let view = sourceView(source, context, data?.current ?? null, data?.good ?? null, this.now());
        const identity = data?.current.identity ?? data?.good?.identity;
        if (source.kind === 'github' && identity && identity.auth_revision !== authRevision())
            view = { ...view, state: 'mismatch', reason: 'identity', value: null, value_origin: undefined, fields: undefined };
        const jobs = this.jobs().filter(job => job.source_id === source.id);
        return { source, view, jobs, automatic: automaticStatus(this.configuration.context.configDir, source, context, this.now(), jobs) };
    }
    inspect(id:unknown,context:SourceContext,offsetValue:unknown=0): import('@fbincon/statusline-core/contracts/ui').SourceInspection {
        const offset=integer(offsetValue,0,Number.MAX_SAFE_INTEGER,'offset'),diagnosis=this.diagnose(id,context);
        const source=diagnosis.source,actual=observationContext(source,context),stored=matchesScope(source.scope,context)?this.stored(source,actual):null;
        const current=stored?.current,good=stored?.good;
        const eligible=diagnosis.view.state!=='mismatch' && diagnosis.view.state!=='unbound' && source.enabled;
        const observed=eligible?(current?.checks?current:good?.checks?good:null):null;
        const checks=(observed?.checks??[]).filter(c=>c&&typeof c.name==='string'&&typeof c.state==='string'&&typeof c.bucket==='string').map(c=>({...c,name:executionSummary(c.name),state:executionSummary(c.state),bucket:executionSummary(c.bucket),url:c.url&&/^https?:/u.test(c.url)?safeLink(c.url):null}));
        return {...diagnosis,jobs:diagnosis.jobs.filter(j=>j.source_revision===source.revision).sort((a,b)=>Date.parse(b.started_at)-Date.parse(a.started_at)).slice(0,16),last_success:eligible?good?.observed_at??null:null,checks:checks.slice(offset,offset+16),checks_observed_at:observed?.observed_at??null,checks_context:observed?.context??null,offset,total:checks.length};
    }
    cancelInactiveAutomatic(): void {
        this.configuration.io.lock(this.configuration.context.configDir, () => {
            for (const job of this.listJobs(true)) if (job.state === 'running' && !this.interestedInResult(job))
                this.write(this.jobPath(job.id), { ...job, state: 'cancelled', reason: job.trigger==='automatic'?'lease_expired':'no_consumers' });
        });
    }
    private recordSchedulingResult(source: SourceDefinition, job: SourceJob, observation: SourceObservation): void {
        const manualSuccess = job.trigger === 'manual' && ['valid','partial'].includes(observation.state) && observation.value !== null;
        if (!manualSuccess && job.trigger !== 'automatic') return;
        const state = readAutomatic(this.configuration.context.configDir), schedule = state.schedules.find(s => s.key === job.identity), policy = this.read().automatic.find(p => p.source_id === source.id);
        if (!schedule || !policy?.enabled) return;
        if (manualSuccess) {
            schedule.processed = job.id; schedule.last_attempt = job.started_at; schedule.last_success = observation.observed_at;
            schedule.failures = 0; schedule.paused = null; schedule.next = this.now() + policy.interval_seconds * 1000;
        } else {
            if (policy.review_revision !== source.revision || source.kind === 'github' && policy.auth_revision !== authRevision() || refreshIdentity(source,job.context) !== job.identity) return;
            if (!reconcileAutomaticOutcome(schedule, job, policy.interval_seconds * 1000, this.now())) return;
        }
        writeAutomatic(this.configuration.context.configDir, state);
    }
    async work(id: string): Promise<void> {
        const job = this.job(id);
        if (job.state !== 'running')
            return;
        const claim = this.jobPath(id) + '.claim';
        try {
            mkdirSync(claim, { mode: 0o700 });
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST')
                return;
            throw error;
        }
        const abort = new AbortController();
        let stopped: 'cancelled' | 'timeout' | null = null;
        const checkoutMatches = (source: SourceDefinition) => sameContext(observationContext(source, contextFor(job.context.project, job.context.session, job.context.agent)), job.context);
        const stop = (reason: 'cancelled' | 'timeout') => {
            if (abort.signal.aborted) return;
            stopped = reason;
            abort.abort();
        };
        const check = (expired = false) => {
            try {
                const source = this.source(job.source_id), current = this.persistedJob(id);
                if (current.state !== 'running' || source.revision !== job.source_revision || !source.enabled || refreshIdentity(source,job.context)!==job.identity || !this.interestedInResult(current))
                    stop('cancelled');
                else if (expired || this.now() >= Date.parse(job.deadline_at))
                    stop('timeout');
            }
            catch {
                stop('cancelled');
            }
        };
        const watcher = setInterval(check, 100);
        const deadline = setTimeout(() => check(true), Math.max(1, Date.parse(job.deadline_at) - this.now()));
        try {
            const source = this.source(job.source_id), current = this.persistedJob(id);
            if (current.state !== 'running' || !source.enabled || source.revision !== job.source_revision || refreshIdentity(source,job.context)!==job.identity || !this.interestedInResult(current)) return;
            let observation: SourceObservation;
            let sampled: Stored | null | undefined;
            let contextChanged = false;
            if (this.now() >= Date.parse(job.deadline_at))
                observation = emptyObservation(source, job.context, 'timeout');
            else if (!checkoutMatches(source)) {
                contextChanged = true;
                observation = emptyObservation(source, job.context, 'identity');
            }
            else if (this.now() >= Date.parse(job.deadline_at)) // Synchronous project discovery also consumes the remaining budget.
                observation = emptyObservation(source, job.context, 'timeout');
            else if (source.kind === 'json') {
                sampled = this.stored(source, job.context);
                observation = readLocal(source, job.context);
            } else
                observation = source.kind === 'command' ? await refreshCommand(source, job.context, abort.signal) : await this.githubRefresh(source, job.context, abort.signal);
            if (observation.reason === 'cancelled' && stopped === 'timeout')
                observation = { ...observation, state: 'error', reason: 'timeout', ...(observation.execution ? { execution: { ...observation.execution, reason: 'timeout' } } : {}) };
            this.configuration.io.lock(this.configuration.context.configDir, () => {
                const latest = this.source(job.source_id), state = this.persistedJob(id);
                if (state.state !== 'running' || !latest.enabled || latest.revision !== job.source_revision) return;
                if (stopped === 'cancelled' || !this.interestedInResult(state)) {
                    this.write(this.jobPath(id), { ...state, state: 'cancelled', reason: job.trigger==='automatic'?'lease_expired':'no_consumers' });
                    return;
                }
                if (refreshIdentity(latest,job.context)!==job.identity)
                    observation = emptyObservation(source, job.context, 'identity');
                else if (contextChanged || !checkoutMatches(latest)) {
                    if (source.kind === 'github') {
                        this.write(this.jobPath(id), { ...state, state: 'cancelled', reason: 'context_changed' });
                        return;
                    }
                    observation = emptyObservation(source, job.context, 'identity');
                }
                const superseded = this.superseded(state);
                if (!superseded)
                    observation = this.publish(source, job.context, observation, {
                        sampled, deadline: Date.parse(job.deadline_at), clearGood: observation.reason === 'identity' || observation.reason === 'account',
                    }).current;
                state.state = observation.state === 'error' ? 'failed' : 'completed';
                state.reason = observation.reason;
                state.result = observation.execution ?? (source.kind === 'command' ? null : { finished_at: new Date(this.now()).toISOString(), duration_ms: Math.max(0,this.now()-Date.parse(job.started_at)), exit_code: null, reason: observation.reason, summary: String(observation.value ?? '') });
                state.version = 4;
                this.write(this.jobPath(id), state);
                if (!superseded) this.recordSchedulingResult(source, state, observation);
            });
        }
        catch (error) {
            try {
                this.configuration.io.lock(this.configuration.context.configDir, () => {
                    const state = this.persistedJob(id);
                    if (state.state === 'running')
                        this.write(this.jobPath(id), { ...state, state: 'failed', reason: error instanceof ConfigError ? error.code : 'refresh_failed' });
                });
            }
            catch { /* Deadline remains the durable recovery marker. */ }
        }
        finally {
            clearInterval(watcher);
            clearTimeout(deadline);
            try {
                rmdirSync(claim);
            }
            catch { /* A crashed job is not resumed. */ }
            this.prune('jobs');
        }
    }
    private prune(name: 'jobs' | 'observations'): void {
        try {
            const root = join(this.root, name), paths = readdirSync(root).filter(file => /^[A-Za-z0-9_-]+\.json$/u.test(file)).map(file => ({ path: join(root, file), age: statSync(join(root, file)).mtimeMs })).sort((a, b) => b.age - a.age);
            for (const entry of paths.slice(512))
                if (entry.age < this.now() - 60000)
                    unlinkSync(entry.path);
        }
        catch { /* Best-effort cleanup. */ }
    }
}
