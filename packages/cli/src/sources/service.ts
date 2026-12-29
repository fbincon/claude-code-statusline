import { validSourceExecution } from '@fbincon/statusline-core/editor/source-validation';
import { latestSourceJob, sourceContextFields } from '@fbincon/statusline-core/editor/source-compatibility';
import { SourceBindings } from './bindings.js';
import { safeLink } from '@fbincon/statusline-core/terminal/links';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve, isAbsolute } from 'node:path';
import { readdirSync } from 'node:fs';
import { SOURCE_REGISTRY_VERSION, type SourceDefinition, type SourceContext, type SourceReference, type SourceJob, type SourceObservation, type SourcesResult, type SourceMutationResult, type SourceView, type AutomaticStatus } from '@fbincon/statusline-core/contracts/ui';
import { SOURCE_FILENAME, MAX_SOURCE_BYTES, registry, definition, executionSummary, sourceError, sourceField, sourceId, sourceText, sourceContext, matchesScope, sameContext, observationContext, sourceView, emptyObservation, stamp } from '@fbincon/statusline-core/extensions/model';
import { object, ConfigError, integer } from '@fbincon/statusline-core/config/validation';
import { revision } from '@fbincon/statusline-platform/hash';
import { expandUser, which } from '@fbincon/statusline-platform/commands';
import { projectPaths } from '@fbincon/statusline-platform/project-paths';
import type { ConfigurationService } from '../config/service.js';
import { jsonBytes, artifact } from '../config/storage.js';
import { assertLayoutWritable, layoutPath, rolePath } from '../config/layout.js';
import { runtimeCallbacksBlocked } from '../config/plugin-callbacks.js';
import { safeTarget } from '../integration/paths.js';
import { commit } from '../recovery/files.js';
import { sourceCheckout, SourceCheckouts, authRevision, type CheckoutError } from './context.js';
import { activeAutomaticState, automaticJobActive, manualJobActive, settlementTime, automaticStatus, refreshIdentity, reconcileAutomaticOutcome, readAutomatic, writeAutomatic } from './automatic-state.js';
import { readLocal, SourceObservations } from './observations.js';
import { refreshCommand, refreshGithub } from './providers.js';
import { pruneSourceState, readSourceState, writeSourceState } from './storage.js';
import { jobView, SourceJobDirectory } from './job-directory.js';
import { claimSourceJob } from './job-claim.js';
import { assertNoInactiveSourceWork } from './migration.js';
export class SourceService {
    private readonly observations: SourceObservations;
    constructor(readonly configuration: ConfigurationService, readonly now: () => number = Date.now, readonly launchWorker?: (job: SourceJob) => void, readonly githubRefresh = refreshGithub) {
        this.observations = new SourceObservations(configuration.context.configDir, () => this.now());
    }
    get root(): string { return this.observations.root; }
    private get jobsRoot(): string { return rolePath(this.configuration.context.configDir, 'source-jobs'); }
    read(): SourcesResult {
        const value = this.observations.readRegistry();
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
            result.scope.project = sourceCheckout(project).project;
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
        const directory = this.configuration.context.configDir;
        return this.configuration.io.lock(directory, () => {
            assertLayoutWritable(directory, SOURCE_FILENAME);
            const current = this.read();
            if (value.expected_revision !== current.revision)
                sourceError('conflict');
            const path = layoutPath(directory, SOURCE_FILENAME), raw = this.configuration.io.read(path);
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
            const backup = commit(directory, 'source-' + value.action, [{ ...artifact(path, raw, SOURCE_FILENAME), desired: bytes }], this.configuration.io);
            return { ...validated, revision: revision(validated), ...(binding ? { binding } : {}), backup_dir: backup };
        });
    }
    private write(path: string, value: unknown): void {
        writeSourceState(this.configuration.context.configDir, path, value);
    }
    private jobPath(id: string) { return join(this.jobsRoot, sourceId(id) + '.json'); }
    /** Mutations must distinguish durable terminal state from the public expiry view. */
    private persistedJob(id: unknown): SourceJob {
        const path = this.jobPath(sourceId(id));
        safeTarget(this.configuration.context.configDir, path);
        const value = readSourceState(path);
        if (!object(value) || ![1, 2, 3, 4].includes(value.version as number) || !['running', 'completed', 'failed', 'cancelled'].includes(value.state as string))
            sourceError('not_found');
        if (sourceId(value.id) !== id) sourceError('invalid');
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
        if (!Array.isArray(job.consumers) || job.consumers.length > 128) sourceError('invalid');
        const owners = new Set<string>();
        for(const consumer of job.consumers) {
            if(!object(consumer)||Object.keys(consumer).sort().join(',')!=='expires_at,owner')sourceError('invalid');
            const owner = sourceId(consumer.owner);
            if (owners.has(owner)) sourceError('invalid');
            owners.add(owner);
            if(!stamp(consumer.expires_at)||Date.parse(consumer.expires_at)>Date.parse(job.deadline_at))sourceError('invalid');
        }
        return job;
    }
    job(id: unknown): SourceJob {
        return jobView(this.persistedJob(id), this.now());
    }
    /** Only mutation paths holding the configuration lock may maintain the
     * terminal index. Diagnosis and full history reads remain read-only. */
    private jobDirectory(deadline?: number): SourceJobDirectory {
        return new SourceJobDirectory(this.configuration.context.configDir, id => this.persistedJob(id), this.now, deadline);
    }
    /** A background scan can propose immutable hints but never dispatch work.
     * Its caller takes the configuration lock only for the final publication. */
    prepareJobIndex(deadline: number, publish: (write: () => void) => void): void {
        new SourceJobDirectory(this.configuration.context.configDir, id => this.persistedJob(id), this.now, deadline, publish);
    }
    jobs(): SourceJob[] {
        try {
            return readdirSync(this.jobsRoot).filter(name => /^[A-Za-z0-9_-]+\.json$/u.test(name)).flatMap(name => { try {
                return [this.job(name.slice(0, -5))];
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
        for (const job of this.jobDirectory().running)
            if (job.source_id === id && (!automaticOnly || !manualJobActive(job,settlementTime(job,this.now()))))
                this.write(this.jobPath(job.id), { ...job, state: 'cancelled', reason: 'cancelled' });
    }
    private interestedInResult(job: SourceJob): boolean {
        const now = settlementTime(job,this.now());
        const directory = this.configuration.context.configDir;
        return manualJobActive(job, now) || !runtimeCallbacksBlocked(directory) && automaticJobActive(directory, job, now);
    }
    private superseded(job: SourceJob): boolean {
        // The public expiry view can permit another job while this worker waits for its final lock.
        return this.jobDirectory().superseded(job);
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
                    this.observations.publish(source, job.context, emptyObservation(source, job.context, 'cancelled'));
            }
            return job;
        });
    }
    start(id: unknown, contextValue: unknown, owner: unknown, trigger: 'manual' | 'automatic' = 'manual', expectedIdentity?: string): SourceJob {
        let createdNew = false;
        const actual = sourceContext(contextValue), ownerId = sourceId(owner);
        const directory = this.configuration.context.configDir;
        const job = this.configuration.io.lock(directory, () => {
            assertLayoutWritable(directory, SOURCE_FILENAME);
            if (trigger === 'automatic' && runtimeCallbacksBlocked(directory)) sourceError('disabled');
            const source = this.source(id);
            if (!source.enabled)
                sourceError('disabled');
            if (!matchesScope(source.scope, actual))
                sourceError('scope');
            const context = observationContext(source, actual), identity = refreshIdentity(source, context);
            if (expectedIdentity !== undefined && expectedIdentity !== identity)
                sourceError('conflict');
            const history = this.jobDirectory();
            if (!history.complete) sourceError('busy');
            const existing = history.active.find(job => job.source_id === source.id && (source.kind !== 'github' || job.identity === identity || ![3,4].includes((readSourceState(this.jobPath(job.id)) as {version?:number})?.version ?? 0)));
            if (existing) {
                if (existing.identity !== identity || source.kind === 'command' && trigger === 'manual' && !automaticJobActive(this.configuration.context.configDir,existing,this.now())) sourceError('busy');
                const stored=readSourceState(this.jobPath(existing.id));
                if(!object(stored)||![3,4].includes(stored.version as number)||Date.parse(existing.deadline_at)<=this.now())sourceError('busy');
                if (trigger === 'manual' && !existing.consumers.some(c=>c.owner===ownerId)) {
                    if(existing.consumers.length>=128)sourceError('busy');
                    existing.consumers.push({owner:ownerId,expires_at:existing.deadline_at});
                    this.write(this.jobPath(existing.id), existing);
                }
                return existing;
            }
            if (source.kind !== 'json') assertNoInactiveSourceWork(directory, this.now());
            const created: SourceJob = { version: 4, result: null, trigger, identity, id: randomUUID(), source_id: source.id, source_revision: source.revision, owner: ownerId, consumers: [], context,
                started_at: new Date(this.now()).toISOString(), deadline_at: new Date(this.now() + (source.kind === 'github' ? 30000 : source.settings.timeout_ms ?? 5000)).toISOString(), state: 'running', reason: 'running' };
            if(trigger==='manual')created.consumers.push({owner:ownerId,expires_at:created.deadline_at});
            const automatic = trigger === 'automatic' ? activeAutomaticState(directory, created, this.now()) : undefined;
            if (automatic === null) sourceError('disabled');
            this.write(this.jobPath(created.id), created);
            // Bind the attempt under the same lock before a fast worker can
            // finish and another session can consume its first observation.
            if (automatic) {
                const schedule = automatic.schedules.find(row => row.key === identity);
                if (schedule) {
                    schedule.job_id = created.id;
                    schedule.last_attempt = created.started_at;
                    try { writeAutomatic(directory, automatic); }
                    catch { /* The job is durable. An unrecorded attempt retains the conservative retry policy. */ }
                }
            }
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
    sourceForBinding(ref: SourceReference | undefined, registry = this.read()): SourceDefinition | undefined {
        const binding = registry.bindings.find(b => b.id === ref?.binding);
        return registry.sources.find(s => s.id === binding?.source_id);
    }
    view(ref: SourceReference | undefined, context: SourceContext, publishLocal = true, historicalAt?: number): SourceView {
        return this.viewSource(this.sourceForBinding(ref), context, publishLocal, historicalAt);
    }
    viewSource(source: SourceDefinition | undefined, context: SourceContext, publishLocal = true, historicalAt?: number): SourceView {
        return this.observations.viewSource(source, context, { publishLocal, historicalAt });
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
        const data = applicable ? this.observations.stored(source, context) : null;
        let view = sourceView(source, context, data?.current ?? null, data?.good ?? null, this.now());
        if (view.reason === 'scope' && source.scope.session !== null && context.session === null &&
            (source.scope.project === null || source.scope.project === context.project))
            view = { ...view, reason: 'no_session' };
        const identity = data?.current.identity ?? data?.good?.identity;
        if (source.kind === 'github' && identity && identity.auth_revision !== authRevision())
            view = { ...view, state: 'mismatch', reason: 'identity', value: null, value_origin: undefined, fields: undefined };
        const jobs = this.jobs().filter(job => job.source_id === source.id);
        return { source, view, jobs, automatic: automaticStatus(this.configuration.context.configDir, source, context, this.now(), jobs) };
    }
    inspect(id: unknown, context: SourceContext, offsetValue: unknown = 0): import('@fbincon/statusline-core/contracts/ui').SourceInspection {
        const offset = integer(offsetValue, 0, Number.MAX_SAFE_INTEGER, 'offset'), diagnosis = this.diagnose(id, context);
        const { source } = diagnosis, actual = observationContext(source, context), applicable = matchesScope(source.scope, context);
        const stored = applicable ? this.observations.stored(source, actual) : null;
        const current = stored?.current, good = stored?.good;
        const eligible = diagnosis.view.state !== 'mismatch' && diagnosis.view.state !== 'unbound' && source.enabled;
        const observed = eligible ? current?.checks ? current : good?.checks ? good : null : null;
        const checks = (observed?.checks ?? [])
            .filter(c => c && typeof c.name === 'string' && typeof c.state === 'string' && typeof c.bucket === 'string')
            .map(c => ({ ...c, name: executionSummary(c.name), state: executionSummary(c.state), bucket: executionSummary(c.bucket),
                url: c.url && /^https?:/u.test(c.url) ? safeLink(c.url) : null }));
        const history = diagnosis.jobs.filter(job => job.source_revision === source.revision)
            .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
        const jobs = history.slice(0, 16);
        const latest = applicable ? latestSourceJob(history, source, context) : null;
        if (latest && !jobs.includes(latest)) jobs.splice(15, 1, latest);
        return { ...diagnosis, jobs, last_success: eligible ? good?.observed_at ?? null : null,
            checks: checks.slice(offset, offset + 16), checks_observed_at: observed?.observed_at ?? null,
            checks_context: observed?.context ?? null, offset, total: checks.length };
    }
    withAutomaticJobs<T>(update: (jobs: SourceJobDirectory) => T, deadline?: number, whileRuntimeBlocked?: () => T): T {
        const directory = this.configuration.context.configDir;
        return this.configuration.io.lock(directory, () => {
            assertLayoutWritable(directory, SOURCE_FILENAME);
            if (whileRuntimeBlocked && runtimeCallbacksBlocked(directory)) return whileRuntimeBlocked();
            const jobs = this.jobDirectory(deadline);
            const result = update(jobs);
            // Only the leases have changed under this lock. Review the
            // durable running jobs, including any provisional timeouts.
            for (const job of jobs.running) if (!this.interestedInResult(job))
                this.write(this.jobPath(job.id), { ...job, state: 'cancelled', reason: job.trigger==='automatic'?'lease_expired':'no_consumers' });
            return result;
        });
    }
    cancelInactiveAutomatic(): void {
        this.withAutomaticJobs(() => {});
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
        const directory = this.configuration.context.configDir;
        const started = this.configuration.io.lock(directory, () => {
            assertLayoutWritable(directory, SOURCE_FILENAME);
            const job = this.job(id);
            if (job.state !== 'running') return null;
            const release = claimSourceJob(directory, this.jobPath(id), id);
            return release ? { job, release } : null;
        });
        if (!started) return;
        const { job, release } = started;
        const abort = new AbortController();
        let stopped: 'cancelled' | 'timeout' | null = null;
        const verifyCheckout = (source: SourceDefinition): 'matched' | 'changed' | CheckoutError => {
            const fields = sourceContextFields(source), { project, session, agent } = job.context;
            const context: SourceContext = { project: null, session, agent, head: null, branch: null };
            if (fields.project && project !== null) {
                const checkouts = new SourceCheckouts(1000), checkout = checkouts.checkout(project);
                if ('reason' in checkout) return checkout.reason;
                context.project = checkout.value.project;
                context.head = checkout.value.head;
                if (fields.branch) {
                    const branch = checkouts.branch(checkout.value);
                    if ('reason' in branch) return branch.reason;
                    context.branch = branch.value;
                }
            }
            return sameContext(observationContext(source, context), job.context) ? 'matched' : 'changed';
        };
        const stop = (reason: 'cancelled' | 'timeout') => {
            if (abort.signal.aborted) return;
            stopped = reason;
            abort.abort();
        };
        const check = (expired = false) => {
            try {
                assertLayoutWritable(directory, SOURCE_FILENAME);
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
            assertLayoutWritable(directory, SOURCE_FILENAME);
            const source = this.source(job.source_id), current = this.persistedJob(id);
            if (current.state !== 'running' || !source.enabled || source.revision !== job.source_revision || refreshIdentity(source,job.context)!==job.identity || !this.interestedInResult(current)) return;
            let observation: SourceObservation;
            let sampled: ReturnType<SourceObservations['stored']> | undefined;
            let checkout: ReturnType<typeof verifyCheckout> = 'matched';
            if (this.now() >= Date.parse(job.deadline_at))
                observation = emptyObservation(source, job.context, 'timeout');
            else if ((checkout = verifyCheckout(source)) !== 'matched')
                observation = emptyObservation(source, job.context, checkout === 'changed' ? 'identity' : checkout);
            else if (this.now() >= Date.parse(job.deadline_at)) // Synchronous project discovery also consumes the remaining budget.
                observation = emptyObservation(source, job.context, 'timeout');
            else if (source.kind === 'json') {
                sampled = this.observations.stored(source, job.context);
                observation = readLocal(source, job.context);
            } else {
                assertNoInactiveSourceWork(directory, this.now());
                if (this.now() >= Date.parse(job.deadline_at))
                    observation = emptyObservation(source, job.context, 'timeout');
                else
                    observation = source.kind === 'command' ? await refreshCommand(source, job.context, abort.signal) : await this.githubRefresh(source, job.context, abort.signal);
            }
            if (observation.reason === 'cancelled' && stopped === 'timeout')
                observation = { ...observation, state: 'error', reason: 'timeout', ...(observation.execution ? { execution: { ...observation.execution, reason: 'timeout' } } : {}) };
            this.configuration.io.lock(directory, () => {
                assertLayoutWritable(directory, SOURCE_FILENAME);
                const latest = this.source(job.source_id), state = this.persistedJob(id);
                if (state.state !== 'running' || !latest.enabled || latest.revision !== job.source_revision) return;
                if (stopped === 'cancelled' || !this.interestedInResult(state)) {
                    this.write(this.jobPath(id), { ...state, state: 'cancelled', reason: job.trigger==='automatic'?'lease_expired':'no_consumers' });
                    return;
                }
                if (refreshIdentity(latest,job.context)!==job.identity)
                    observation = emptyObservation(source, job.context, 'identity');
                else {
                    const checked = checkout === 'matched' ? verifyCheckout(latest) : checkout;
                    if (checked === 'changed') {
                        if (source.kind === 'github') {
                            this.write(this.jobPath(id), { ...state, state: 'cancelled', reason: 'context_changed' });
                            return;
                        }
                        observation = emptyObservation(source, job.context, 'identity');
                    } else if (checked !== 'matched') {
                        // A temporary refusal cannot publish a new value or
                        // discredit a previously verified result for this key.
                        observation = emptyObservation(source, job.context, checked);
                    }
                }
                const superseded = this.superseded(state);
                if (!superseded)
                    observation = this.observations.publish(source, job.context, observation, {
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
                this.configuration.io.lock(directory, () => {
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
            // Keep retirement of old names out of a concurrent scheduler's
            // inventory and selected-result verification.
            try {
                this.configuration.io.lock(directory, () => {
                    release();
                    pruneSourceState(directory, this.jobsRoot, () => this.now());
                });
            } catch { /* The next worker can retry bounded history cleanup. */ }
        }
    }
}
