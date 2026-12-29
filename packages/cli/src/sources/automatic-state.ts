/** Local scheduling state. Reading it never starts a process or refresh. */
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { join } from 'node:path';
import type { AutomaticStatus, SourceContext, SourceDefinition, SourceJob } from '@fbincon/statusline-core/contracts/ui';
import { observationContext, MAX_SOURCE_BYTES, githubBranch, matchesScope } from '@fbincon/statusline-core/extensions/model';
import { sourceContextFields } from '@fbincon/statusline-core/editor/source-compatibility';
import { object } from '@fbincon/statusline-core/config/validation';
import { revision } from '@fbincon/statusline-platform/hash';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { readOwnedFile } from '@fbincon/statusline-platform/file-access';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { assertSourceStateWritable, readSourceRegistry as sourceRegistry, sourceRoot } from './storage.js';
import { privateDirectory, atomicWrite } from '@fbincon/statusline-platform/files';
import { safeTarget } from '../integration/paths.js';
import { authRevision } from './context.js';

export const LEASE_MS = 15000;
export interface CheckedSourceContext extends SourceContext {
    /** Resolving a project also verifies HEAD or its absence. Branch is checked separately. */
    checked: 'none' | 'project' | 'branch';
}
export interface Lease {
    id: string; session: string; epoch: string; seq: number; expires: number; closed: boolean; keys: string[];
    /** Older writers supply complete contexts. A partial sample must never be read as one. */
    contexts?: SourceContext[];
    checked_contexts?: CheckedSourceContext[];
}
export interface Schedule { key: string; source_id: string; job_id: string | null; processed: string | null; next: number; failures: number; paused: string | null; last_attempt: string | null; last_success: string | null }
export interface AutomaticState { version: 1; leases: Lease[]; schedules: Schedule[] }
const pauseReasons = new Set(['auth', 'authentication', 'forbidden', 'permission', 'account', 'identity', 'scope', 'ambiguous', 'missing_program', 'invalid_output', 'output_limit', 'input', 'type', 'invalid']);
/** One classification for normal lifecycle feedback and delayed durable settlement. */
export function automaticOutcome(job: SourceJob): { kind: 'success'; finished_at: string } | { kind: 'cancelled' } | { kind: 'failure'; paused: string | null } {
    if (job.state === 'completed' && ['valid', 'no_pr', 'unknown_checks'].includes(job.reason))
        return { kind: 'success', finished_at: job.result?.finished_at ?? job.started_at };
    if (['lease_expired', 'cancelled', 'no_consumers', 'context_changed'].includes(job.reason))
        return { kind: 'cancelled' };
    return { kind: 'failure', paused: pauseReasons.has(job.reason) ? job.reason : null };
}
/** Correct provisional feedback once, without recounting a failure or drifting its retry time. */
export function reconcileAutomaticOutcome(schedule: Schedule, job: SourceJob, intervalMs: number, now: number): boolean {
    if (schedule.processed !== job.id) return false;
    // Renewed review seeds old jobs as processed but deliberately resets their
    // feedback before a fresh dispatch. It is not a consumed timeout projection.
    if (schedule.failures === 0 && schedule.paused === null && schedule.last_success === null) return false;
    const outcome = automaticOutcome(job);
    if (outcome.kind === 'success') {
        // Manual success records the observation timestamp, which may differ
        // from process completion. Only failed feedback needs success repair.
        if (schedule.failures === 0 && schedule.paused === null) return false;
        schedule.failures = 0; schedule.paused = null; schedule.last_success = outcome.finished_at;
        schedule.next = now + intervalMs;
        return true;
    }
    // A public expiry projection can only be failed/timeout. A different
    // terminal reason is authoritative; cancellation never rolls counters back.
    if (outcome.kind === 'failure' && job.state !== 'running' && job.reason !== 'timeout' && schedule.paused !== outcome.paused) {
        schedule.paused = outcome.paused;
        return true;
    }
    return false;
}
const path = (directory: string) => join(sourceRoot(directory), 'automatic.json');
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function contextShape(value: unknown): value is SourceContext {
    return object(value) && ['project', 'session', 'agent', 'branch', 'head'].every(key => value[key] === null || typeof value[key] === 'string');
}
function checkedContextShape(value: unknown): value is CheckedSourceContext {
    if (!object(value) || !contextShape(value)) return false;
    if (value.checked === 'none') return value.project === null && value.branch === null && value.head === null;
    return value.project !== null && (value.checked === 'branch' || value.checked === 'project' && value.branch === null);
}
function contextList(value: unknown, valid: (item: unknown) => boolean): boolean {
    return value === undefined || Array.isArray(value) && value.length <= 257 && value.every(valid);
}
export function readAutomatic(directory: string): AutomaticState {
    return readAutomaticAt(directory, path(directory));
}

/** Migration checks both layouts without changing the selected layout. */
export function readAutomaticAt(directory: string, target: string): AutomaticState {
    safeTarget(directory, target);
    const bytes = readOwnedFile(target, FILE_RULES['source-state'].maxBytes);
    if (bytes === null) return { version: 1, leases: [], schedules: [] };
    const value = decodeRecord(decodeUtf8(bytes));
    if (!object(value) || value.version !== 1 || !Array.isArray(value.leases) || !Array.isArray(value.schedules) || value.leases.length > 64 || value.schedules.length > 512 ||
        !value.leases.every(l => object(l) && hash(l.id) && typeof l.session === 'string' && typeof l.epoch === 'string' && Number.isSafeInteger(l.seq) && typeof l.expires === 'number' && Number.isFinite(l.expires) && typeof l.closed === 'boolean' && Array.isArray(l.keys) && l.keys.length <= 32768 && l.keys.every(hash) &&
            contextList(l.contexts, contextShape) && contextList(l.checked_contexts, checkedContextShape)) ||
        !value.schedules.every(s => object(s) && hash(s.key) && typeof s.source_id === 'string' && (s.job_id === null || typeof s.job_id === 'string') && (s.processed === null || typeof s.processed === 'string') && typeof s.next === 'number' && Number.isFinite(s.next) && Number.isSafeInteger(s.failures) && (s.paused === null || typeof s.paused === 'string') && [s.last_attempt, s.last_success].every(v => v === null || typeof v === 'string' && Number.isFinite(Date.parse(v))))) throw new Error('Invalid automatic refresh state');
    return value as unknown as AutomaticState;
}
export function writeAutomatic(directory: string, state: AutomaticState): void {
    const target = path(directory);
    assertSourceStateWritable(directory, target);
    safeTarget(directory, target); privateDirectory(sourceRoot(directory)); safeTarget(directory, target);
    const bytes = Buffer.from(JSON.stringify(state) + '\n');
    if (bytes.length > MAX_SOURCE_BYTES) throw new Error('Automatic refresh state exceeds its size limit');
    atomicWrite(target, bytes);
}
export { sourceRegistry };
export function automaticRequested(directory: string): boolean {
    return sourceRegistry(directory).automatic.some(p => p.enabled);
}
export function refreshIdentity(source: SourceDefinition, context: SourceContext, verifiedAuth?: string): string {
    return revision({ source: source.id, revision: source.revision, scope: source.scope, settings: source.settings, context: observationContext(source, context), auth: source.kind === 'github' ? verifiedAuth ?? authRevision() : null });
}
export function activeLease(state: AutomaticState, identity: string, now: number): boolean {
    return state.leases.some(l => !l.closed && l.expires > now && l.keys.includes(identity));
}
export function activeAutomaticState(directory: string, job: SourceJob, now: number): AutomaticState | null {
    const registry = sourceRegistry(directory), source = registry.sources.find(s => s.id === job.source_id), policy = registry.automatic.find(p => p.source_id === job.source_id);
    if (!source?.enabled || !policy?.enabled || policy.review_revision !== source.revision ||
        (source.kind === 'github' && policy.auth_revision !== authRevision()) || refreshIdentity(source, job.context) !== job.identity)
        return null;
    const state = readAutomatic(directory);
    return activeLease(state, job.identity, now) ? state : null;
}
export function automaticJobActive(directory: string, job: SourceJob, now: number): boolean {
    return activeAutomaticState(directory, job, now) !== null;
}
export function manualJobActive(job: SourceJob, now: number): boolean {
    return job.consumers.some(consumer => Date.parse(consumer.expires_at) > now);
}
/** Natural deadline expiry ends execution, not the right to retain its result. */
export function settlementTime(job: SourceJob, now: number): number {
    return Math.min(now, Date.parse(job.deadline_at) - 1);
}
export function automaticStatus(directory: string, source: SourceDefinition, context: SourceContext, now: number, jobs: SourceJob[]): AutomaticStatus {
    const policy = sourceRegistry(directory).automatic.find(p => p.source_id === source.id);
    const base: AutomaticStatus = { state: 'off', reason: 'off', next_at: null, last_attempt: null, last_success: null, interval_seconds: policy?.interval_seconds ?? (source.kind === 'command' ? 300 : Math.max(60, Math.min(86400, source.ttl_seconds))) };
    if (!policy?.enabled || !source.enabled || policy.review_revision !== source.revision) return base;
    if (source.scope.project !== null && source.scope.project !== context.project)
        return { ...base, state: 'paused', reason: 'scope' };
    // Missing session identity can be temporary. A different known session
    // or agent fails the reviewed scope check.
    const sessionMissing = context.session === null && sourceContextFields(source).session;
    if (!sessionMissing && !matchesScope(source.scope, context))
        return { ...base, state: 'paused', reason: 'scope' };
    if (source.kind === 'github') {
        const lookup = githubBranch(source, context);
        if ('reason' in lookup) return { ...base, state: 'paused', reason: lookup.reason };
        if (policy.auth_revision !== authRevision()) return { ...base, state: 'paused', reason: 'identity' };
    }
    if (sessionMissing) return { ...base, state: 'waiting', reason: 'no_session' };
    const identity = refreshIdentity(source, context), state = readAutomatic(directory), schedule = state.schedules.find(s => s.key === identity);
    const result = { ...base, last_attempt: schedule?.last_attempt ?? null, last_success: schedule?.last_success ?? null };
    if (schedule?.paused) return { ...result, state: 'paused', reason: schedule.paused };
    if (!activeLease(state, identity, now)) return { ...result, state: 'waiting', reason: 'no_session' };
    if (jobs.some(j => j.identity === identity && j.state === 'running')) return { ...result, state: 'running', reason: 'running' };
    return { ...result, state: schedule?.failures ? 'backoff' : 'waiting', reason: schedule?.failures ? 'retry' : 'scheduled', next_at: schedule ? new Date(schedule.next).toISOString() : null };
}
