/** Session leases are the only automatic dispatch entry; rendering never calls it. */
import type { AutomaticPolicy, SourceContext, SourceDefinition, SourceJob, SourceRegistry } from '@fbincon/statusline-core/contracts/ui';
import { exact, integer, object } from '@fbincon/statusline-core/config/validation';
import { sourceId, sourceText, matchesScope, observationContext, githubBranch } from '@fbincon/statusline-core/extensions/model';
import { sourceContextFields } from '@fbincon/statusline-core/editor/source-compatibility';
import { VERSION } from '@fbincon/statusline-core/release';
import { revision } from '@fbincon/statusline-platform/hash';
import { monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { SourceCheckouts, authRevision } from './context.js';
import { readAutomatic, writeAutomatic, sourceRegistry, refreshIdentity, automaticOutcome, reconcileAutomaticOutcome,
    LEASE_MS, type CheckedSourceContext, type Schedule } from './automatic-state.js';
import { SourceService } from './service.js';

interface ApprovedSource {
    source: SourceDefinition;
    policy: AutomaticPolicy;
    fields: ReturnType<typeof sourceContextFields>;
}

function approvedSources(registry: SourceRegistry): ApprovedSource[] {
    const sources = new Map(registry.sources.map(source => [source.id, source]));
    let auth: string | undefined;
    return registry.automatic.flatMap(policy => {
        const source = sources.get(policy.source_id);
        if (!policy.enabled || !source?.enabled || source.revision !== policy.review_revision) return [];
        if (source.kind === 'github' && policy.auth_revision !== (auth ??= authRevision())) return [];
        return [{ source, policy, fields: sourceContextFields(source) }];
    });
}

interface Target {
    project: string;
    agent: string | null;
}

// A new session can receive a heartbeat before its first record exists.
// Consume that result once, with the reviewed interval and no success stamp.
function awaitingSessionData(source: SourceDefinition, schedule: Schedule, job: SourceJob): boolean {
    return schedule.processed === null && schedule.last_success === null && schedule.failures === 0 &&
        schedule.paused === null && schedule.job_id === job.id && job.trigger === 'automatic' &&
        source.kind === 'command' && source.settings.output === 'json' &&
        Object.values(source.settings.input ?? {}).includes('session') && !!job.context.session &&
        job.state === 'completed' && job.reason === 'missing' && job.result?.exit_code === 0 && job.result.reason === 'completed';
}

function leaseTargets(project: string, agents: unknown): Target[] {
    const targets: Target[] = [{ project, agent: null }];
    if (agents === undefined) return targets;
    if (!Array.isArray(agents) || agents.length > 256) throw new Error('Invalid source agents');
    const ids = new Set<string>();
    for (const raw of agents) {
        exact(raw, ['id', 'project'], 'source agent');
        const agent = sourceId(raw.id), path = sourceText(raw.project);
        if (ids.has(agent)) throw new Error('Duplicate source agent');
        ids.add(agent);
        targets.push({ project: path, agent });
    }
    return targets;
}

function sampleTargets(targets: Target[], session: string, seq: number, approved: ApprovedSource[]): CheckedSourceContext[] {
    const projectSources = approved.filter(({ source, fields }) => fields.project &&
        (source.scope.session === null || source.scope.session === session));
    // Leave time for lease updates and dispatch within the two-second host call.
    const checkouts = new SourceCheckouts(1000);
    const groups = new Map<string, { cwd: string; targets: { context: CheckedSourceContext; possible: ApprovedSource[] }[] }>();
    let primary: string | null = null;
    const contexts = targets.map(({ project, agent }) => {
        const context: CheckedSourceContext = { project: null, session, agent, branch: null, head: null, checked: 'none' };
        const possible = projectSources.filter(({ source }) => source.scope.agent === null || source.scope.agent === agent);
        if (!possible.length) return context;
        const path = checkouts.directory(project);
        if (!path) return context;
        let group = groups.get(path);
        if (!group) groups.set(path, group = { cwd: project, targets: [] });
        group.targets.push({ context, possible });
        if (agent === null) primary = path;
        return context;
    });
    if (!groups.size) return contexts;

    // Start with the main project on the first tick, then let every distinct
    // directory lead a tick even if a slow checkout uses all remaining time.
    const order = [...groups.keys()].filter(path => path !== primary).sort();
    if (primary) order.unshift(primary);
    const first = seq % order.length;
    for (const path of [...order.slice(first), ...order.slice(0, first)]) {
        const group = groups.get(path)!;
        const checkout = checkouts.checkout(group.cwd);
        if ('reason' in checkout || !checkout.value.project) continue;
        const { value } = checkout;
        for (const { context } of group.targets) {
            context.project = value.project;
            context.head = value.head;
            context.checked = value.invocation ? 'project' : 'branch';
        }
        if (value.invocation && group.targets.some(({ possible, context }) =>
            possible.some(({ source, fields }) => fields.branch && matchesScope(source.scope, context)))) {
            const branch = checkouts.branch(value);
            if ('value' in branch) for (const { context } of group.targets) {
                context.branch = branch.value;
                context.checked = 'branch';
            }
        }
    }
    return contexts;
}

function applicable({ source, fields }: ApprovedSource, context: SourceContext | CheckedSourceContext): boolean {
    // Another session may have sampled its context before this policy was enabled.
    if ('checked' in context && (fields.project && context.checked === 'none' || fields.branch && context.checked !== 'branch'))
        return false;
    return matchesScope(source.scope, context) && (source.kind !== 'github' || 'branch' in githubBranch(source, context));
}
export class AutomaticRefresh {
    constructor(readonly sources: SourceService, private readonly prepareHistory?: () => void) {}
    lifecycle(payload: unknown): { backend_version: string; enabled: boolean; scheduled: number } {
        exact(payload, ['session_id', 'epoch', 'seq', 'project', 'host_version', 'event', ...(object(payload) && Object.hasOwn(payload, 'agents') ? ['agents'] : [])], 'source lifecycle');
        const session = sourceId(payload.session_id), epoch = sourceId(payload.epoch), seq = integer(payload.seq, 0, Number.MAX_SAFE_INTEGER, 'seq');
        const project = sourceText(payload.project), host = sourceText(payload.host_version, 64), event = payload.event;
        if (event !== 'tick' && event !== 'end') throw new Error('Invalid lifecycle event');
        const version = /^(\d+)\.(\d+)\.(\d+)$/.exec(host)?.slice(1).map(Number);
        const supported = Boolean(version && (version[0]! > 2 || version[0] === 2 && (version[1]! > 1 || version[1] === 1 && version[2]! >= 289)));
        const directory = this.sources.configuration.context.configDir, now = this.sources.now(), id = revision([session, epoch]);
        // The Mod allows two seconds including process startup, checkout
        // probes, lock acquisition and dispatch. Slice a cold history scan.
        const deadline = monotonicMilliseconds() + 1100;
        const contexts = event === 'tick' && supported
            ? sampleTargets(leaseTargets(project, payload.agents), session, seq, approvedSources(sourceRegistry(directory))) : [];
        const requests: { source: string; context: SourceContext; key: string }[] = [];
        let sliced = false;
        const enabled = this.sources.withAutomaticJobs(jobs => {
            const registry = sourceRegistry(directory), state = readAutomatic(directory);
            let lease = state.leases.find(l => l.id === id);
            if (lease && (lease.closed || seq <= lease.seq)) return registry.automatic.some(p => p.enabled);
            if (!lease) {
                lease = { id, session, epoch, seq, expires: now + LEASE_MS, closed: false, keys: [] };
                state.leases = state.leases.filter(l => l.expires > now - 86400000).slice(-63); state.leases.push(lease);
            }
            lease.seq = seq; lease.expires = now + LEASE_MS; lease.closed = event === 'end' || !supported;
            // Store complete samples in the existing field so older readers
            // can use them. Unknown fields stay separate from true absences.
            lease.contexts = contexts.filter(context => context.checked === 'branch').map(({ checked: _checked, ...actual }) => actual);
            lease.checked_contexts = contexts.filter(context => context.checked !== 'branch');
            const active = state.leases.filter(l => !l.closed && l.expires > now);
            const due: { source: SourceDefinition; schedule: Schedule; context: SourceContext; interval: number }[] = [];
            for (const l of active) l.keys = [];
            // Keep a bounded schedule index; expired contexts cannot accumulate forever.
            state.schedules = state.schedules.filter(s => s.paused || s.next > now - 86400000).slice(-512);
            for (const approved of approvedSources(registry)) {
                const { source, policy } = approved;
                const unique = new Map<string, SourceContext>();
                for (const l of active) for (const actual of [...(l.contexts ?? []), ...(l.checked_contexts ?? [])]) {
                    if (!applicable(approved, actual)) continue;
                    const context = observationContext(source, actual), key = refreshIdentity(source, context, policy.auth_revision);
                    unique.set(key, context); if (!l.keys.includes(key)) l.keys.push(key);
                }
                // Renew verified leases on every tick, even while building
                // the terminal index. Missing jobs cannot authorize a start.
                if (!jobs.complete) {
                    if (jobs.sliced && unique.size) sliced = true;
                    continue;
                }
                for (const [key, context] of unique) {
                    let schedule = state.schedules.find(s => s.key === key);
                    if (!schedule) {
                        if (state.schedules.length >= 512) continue;
                        schedule = { key, source_id: source.id, job_id: null, processed: null, next: now, failures: 0, paused: null, last_attempt: null, last_success: null };
                        state.schedules.push(schedule);
                    }
                    const latest = jobs.latest(key, schedule.processed);
                    if (latest && latest.state !== 'running' && latest.id !== schedule.processed) {
                        const waiting = awaitingSessionData(source, schedule, latest);
                        schedule.processed = latest.id; schedule.last_attempt = latest.started_at;
                        const outcome = automaticOutcome(latest);
                        if (outcome.kind === 'success') {
                            schedule.failures = 0; schedule.paused = null; schedule.last_success = outcome.finished_at;
                        } else if (outcome.kind === 'failure' && !waiting) {
                            schedule.failures = Math.min(10, schedule.failures + 1); schedule.paused = outcome.paused;
                        }
                        if (waiting) {
                            // Another session can settle the job while this
                            // heartbeat is still checking its own project.
                            const settled = Math.max(now, this.sources.now(), Date.parse(latest.started_at));
                            schedule.next = settled + policy.interval_seconds * 1000;
                        } else if (latest.reason !== 'context_changed')
                            schedule.next = now + Math.min(86400000, policy.interval_seconds * 1000 * 2 ** schedule.failures);
                    } else if (latest && latest.state !== 'running')
                        reconcileAutomaticOutcome(schedule, latest, policy.interval_seconds * 1000, now);
                    if (!schedule.paused && schedule.next <= now) due.push({source,schedule,context,interval:policy.interval_seconds*1000});
                }
            }
            due.sort((a,b) => a.schedule.next-b.schedule.next || (a.schedule.last_attempt ?? '').localeCompare(b.schedule.last_attempt ?? '') || a.schedule.key.localeCompare(b.schedule.key));
            const selected = new Set<string>();
            for (const item of due) {
                const {source,schedule,context,interval}=item;
                if (jobs.active.some(j=>source.kind==='command'?j.source_id===source.id:j.identity===schedule.key) || source.kind==='command' && selected.has(source.id)) {
                    schedule.next=now+interval; continue; // Skip this tick; never queue catch-up executions.
                }
                schedule.next=now+interval; selected.add(source.id); requests.push({source:source.id,context,key:schedule.key});
            }
            writeAutomatic(directory,state); return registry.automatic.some(p=>p.enabled);
        }, deadline);
        if (sliced && enabled && event === 'tick' && supported) {
            try { this.prepareHistory?.(); } catch { /* A later heartbeat can continue the scan. */ }
        }
        let scheduled=0;
        for (const request of requests) try {
            const job=this.sources.start(request.source,request.context,'automatic-'+id.slice(0,32),'automatic',request.key);
            this.sources.configuration.io.lock(directory,()=>{
                const state=readAutomatic(directory), schedule=state.schedules.find(s=>s.key===request.key);
                if(schedule){schedule.job_id=job.id;schedule.last_attempt=job.started_at;}writeAutomatic(directory,state);
            }); scheduled++;
        } catch { /* Revision/lease changes between reservation and dispatch remain closed. */ }
        return {backend_version:VERSION,enabled,scheduled};
    }
}
