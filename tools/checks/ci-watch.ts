/** Deterministic Actions observation. Read only; never reruns, cancels or merges. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { isTransient, responseError, retryRead } from './ci-transfer-policy.ts';
export const CI_REPOSITORY = 'fbincon/claude-code-statusline';
const observedWorkflows = ['.github/workflows/ci.yml', '.github/workflows/ci-diagnostics.yml'];
const exec = promisify(execFile);
/** Local observation uses the caller's existing gh authentication. Keep diagnostics
 * redacted, including signed redirects, and preserve only known transfer errors. */
export async function ghReadBytes(path: string, maxBuffer: number, signal: AbortSignal): Promise<Buffer> {
    assert(path.startsWith(`repos/${CI_REPOSITORY}/`));
    try {
        const result = await exec('gh',['api','--hostname','github.com',path],{encoding:'buffer',maxBuffer,signal});
        return result.stdout;
    } catch (error) {
        if (signal.aborted) throw signal.reason;
        const diagnostic = String((error as any).stderr ?? '');
        const status = Number(/HTTP (\d{3})/u.exec(diagnostic)?.[1]) || undefined;
        const code = /certificate|\bx509:/iu.test(diagnostic) ? 'CERTIFICATE_VERIFICATION_FAILED' :
            /TLS handshake timeout|i\/o timeout|context deadline exceeded/iu.test(diagnostic) ? 'ETIMEDOUT' :
            /connection reset by peer|ECONNRESET|:\s*(?:unexpected )?EOF\s*$|stream error: stream ID \d+; INTERNAL_ERROR/imu.test(diagnostic) ? 'ECONNRESET' : undefined;
        const reason = status ? 'HTTP ' + status : code ?? 'gh exit ' + String((error as any).code);
        throw Object.assign(new Error('GitHub read failed (' + reason + ')'), { status, code });
    }
}
export async function githubRead(path: string): Promise<any> {
    assert(path.startsWith(`repos/${CI_REPOSITORY}/`), 'Unexpected repository API path');
    const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
    return retryRead(async signal => {
        if (!token) return JSON.parse((await ghReadBytes(path,32 * 1024 * 1024,signal)).toString('utf8'));
        const response = await fetch('https://api.github.com/' + path, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'statusline-ci-evidence' }, redirect:'error', signal });
        if (!response.ok) { await response.body?.cancel(); throw responseError(response); }
        return response.json();
    });
}
interface JobStep {
    name: string;
    conclusion?: string | null;
    started_at?: string | null;
    completed_at?: string | null;
}

interface ActionsJob extends JobStep {
    id: number;
    run_attempt: number;
    status?: string | null;
    created_at?: string | null;
    labels?: string[];
    runner_id?: number | null;
    runner_name?: string | null;
    steps?: JobStep[];
}

type JobState = 'executed' | 'running' | 'queued' | 'skipped' | 'retained' | 'cancelled_before_runner' | 'unassigned' | 'unknown';

const knownPlatforms = ['linux', 'macos', 'windows'] as const;
const platforms = [...knownPlatforms, 'unknown'] as const;
type Platform = typeof platforms[number];
const platformLabels = {
    linux: /^(?:ubuntu|linux)(?:-|$)/iu,
    macos: /^macos(?:-|$)/iu,
    windows: /^windows(?:-|$)/iu,
} satisfies Record<typeof knownPlatforms[number], RegExp>;
const queueStatuses = new Set(['pending', 'queued', 'requested', 'waiting']);
const failedConclusions = new Set(['action_required', 'cancelled', 'failure', 'stale', 'startup_failure', 'timed_out']);

function platformFromLabels(labels: string[]): Platform {
    const matches = knownPlatforms.filter(platform => labels.some(label => platformLabels[platform].test(label)));
    return matches.length === 1 ? matches[0]! : 'unknown';
}

function elapsedSeconds(start?: string | null, end?: string | null): number | null {
    if (!start || !end) return null;
    const elapsed = Date.parse(end) - Date.parse(start);
    return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed / 1000 : null;
}

function runnerAssigned(job: ActionsJob): boolean | null {
    const namedRunner = typeof job.runner_name === 'string' && job.runner_name.trim().length > 0;
    if (job.runner_id === undefined) return namedRunner ? true : null;
    if (job.runner_id === 0 || job.runner_id === null) return namedRunner ? null : false;
    return Number.isSafeInteger(job.runner_id) && job.runner_id > 0 ? true : null;
}

function createdAfterCompletion(job: ActionsJob): boolean {
    const elapsed = elapsedSeconds(job.completed_at, job.created_at);
    return elapsed !== null && elapsed > 0;
}

function jobState(job: ActionsJob, assigned: boolean | null): JobState {
    if (job.conclusion === 'skipped') return 'skipped';
    if (job.status && queueStatuses.has(job.status)) return 'queued';
    if (job.status === 'in_progress') return assigned === true ? 'running' : 'unknown';
    if (job.status === 'completed' || (!job.status && job.conclusion)) {
        if (assigned === true && !createdAfterCompletion(job)) return 'executed';
        // Cancelled matrix jobs can have both timestamps without ever getting a runner.
        if (assigned === false) return job.conclusion === 'cancelled' ? 'cancelled_before_runner' : 'unassigned';
    }
    return 'unknown';
}

interface OriginalJob {
    job: ActionsJob;
    state: JobState;
}

function originalExecution(job: ActionsJob, sameId: OriginalJob | undefined, matching: readonly OriginalJob[]): OriginalJob | undefined {
    if (!job.conclusion) return undefined;
    if (sameId) {
        const previous = sameId.job;
        if (previous.run_attempt < job.run_attempt && previous.name === job.name && previous.conclusion === job.conclusion) return sameId;
        return undefined;
    }
    const earlier = matching.filter(prior => prior.job.run_attempt < job.run_attempt);
    // Second-resolution timestamps can match two separate executions. An API
    // clone with a new ID must also postdate its unique original execution.
    if (earlier.length === 1 && createdAfterCompletion(job) && elapsedSeconds(job.started_at, job.completed_at) !== null) return earlier[0];
}

export function summarizeJobs(jobs: readonly ActionsJob[]) {
    const originals = new Map<number, OriginalJob>();
    const executionsByTime = new Map<string, OriginalJob[]>();
    return [...jobs].sort((a, b) => a.run_attempt - b.run_attempt || a.id - b.id).map(job => {
        const key = JSON.stringify([job.name, job.conclusion, job.started_at, job.completed_at]);
        const matching = executionsByTime.get(key) ?? [];
        const sameId = originals.get(job.id);
        const original = originalExecution(job, sameId, matching);
        const execution = original?.job ?? job;
        const assigned = runnerAssigned(execution);
        let state: JobState = original ? 'retained' : jobState(job, assigned);
        // When an earlier attempt has these same times, an incomplete record
        // cannot establish whether this ID represents another execution.
        if (state === 'executed' && matching.some(prior => prior.job.run_attempt < job.run_attempt) &&
            elapsedSeconds(job.created_at, job.started_at) === null) state = 'unknown';
        if (sameId && !original && sameId.job.run_attempt < job.run_attempt) state = 'unknown';
        if (!sameId && original) {
            originals.set(job.id, original);
        } else if (!sameId && job.conclusion && state !== 'skipped' && state !== 'queued' && state !== 'running') {
            const observation = { job, state };
            originals.set(job.id, observation);
            if (state === 'executed') executionsByTime.set(key, [...matching, observation]);
        }

        const fresh = state === 'executed' || state === 'running';
        const executionState = original?.state ?? state;
        const usesRunner = executionState === 'executed' || executionState === 'running';
        const waitEnded = executionState === 'cancelled_before_runner' ? execution.completed_at : usesRunner ? execution.started_at : null;
        const labels = Array.isArray(execution.labels) ? execution.labels : [];
        return {
            id: job.id,
            name: job.name,
            attempt: job.run_attempt,
            status: job.status,
            conclusion: job.conclusion,
            state,
            platform: platformFromLabels(labels),
            labels,
            runner_id: job.runner_id ?? null,
            runner_assigned: assigned,
            created_at: job.created_at ?? null,
            started_at: job.started_at ?? null,
            completed_at: job.completed_at ?? null,
            fresh_execution: fresh,
            reused_from_job_id: original?.job.id ?? null,
            reused_from_attempt: original?.job.run_attempt ?? null,
            queue_seconds: elapsedSeconds(execution.created_at, waitEnded),
            execution_seconds: executionState === 'executed' ? elapsedSeconds(execution.started_at, execution.completed_at) : null,
            steps: (job.steps ?? []).map(step => ({
                name: step.name,
                conclusion: step.conclusion,
                execution_seconds: elapsedSeconds(step.started_at, step.completed_at),
            })),
        };
    });
}

export async function readJobs(runId: number, filter: 'all' | 'latest', read = githubRead): Promise<ActionsJob[]> {
    assert(Number.isSafeInteger(runId) && runId > 0);
    const jobs = new Map<string, ActionsJob>();
    for (let page = 1; page <= 20; page++) {
        const result = await read(`repos/${CI_REPOSITORY}/actions/runs/${runId}/jobs?filter=${filter}&per_page=100&page=${page}`);
        assert(Array.isArray(result.jobs) && Number.isSafeInteger(result.total_count) && result.total_count >= 0);
        for (const job of result.jobs) {
            assert(Number.isSafeInteger(job?.id) && job.id > 0, 'Unidentifiable Actions job');
            jobs.set(JSON.stringify([job.run_attempt, job.id]), job);
        }
        if (jobs.size >= result.total_count) return [...jobs.values()];
    }
    throw new Error('Job pagination limit exceeded');
}

type ObservedJob = ReturnType<typeof summarizeJobs>[number];

export function failedJobs(jobs: readonly ObservedJob[]) {
    return jobs.filter(job => failedConclusions.has(job.conclusion ?? ''))
        .sort((a, b) => a.attempt - b.attempt || a.id - b.id)
        .map(job => ({
            id: job.id,
            name: job.name,
            attempt: job.attempt,
            conclusion: job.conclusion,
            state: job.state,
            runner_assigned: job.runner_assigned,
            reused_from_job_id: job.reused_from_job_id,
            reused_from_attempt: job.reused_from_attempt,
            steps: job.steps.filter(step => failedConclusions.has(step.conclusion ?? '')).map(step => step.name),
        }));
}

export function jobProgress(jobs: readonly ActionsJob[]) {
    const observed = summarizeJobs(jobs);
    return {
        total: observed.length,
        completed: observed.filter(job => job.status === 'completed').length,
        queued: observed.filter(job => job.state === 'queued').length,
        running: observed.filter(job => job.state === 'running').length,
        skipped: observed.filter(job => job.state === 'skipped').length,
        failures: failedJobs(observed),
    };
}

function executionCosts(jobs: readonly ObservedJob[]) {
    const job_states: Record<JobState, number> = {
        executed: 0, running: 0, queued: 0, skipped: 0, retained: 0, cancelled_before_runner: 0, unassigned: 0, unknown: 0,
    };
    let completed_runner_seconds = 0;
    let known_queue_seconds = 0;
    let longest_queue_seconds = 0;
    let cancelled_queue_seconds = 0;
    let cancelled_runner_jobs = 0;
    let untimed_runner_jobs = 0;
    for (const job of jobs) {
        job_states[job.state]++;
        if (job.state === 'cancelled_before_runner') cancelled_queue_seconds += job.queue_seconds ?? 0;
        if (!job.fresh_execution) continue;
        known_queue_seconds += job.queue_seconds ?? 0;
        longest_queue_seconds = Math.max(longest_queue_seconds, job.queue_seconds ?? 0);
        if (job.state !== 'executed') continue;
        if (job.conclusion === 'cancelled') cancelled_runner_jobs++;
        if (job.execution_seconds === null) untimed_runner_jobs++;
        else completed_runner_seconds += job.execution_seconds;
    }
    return {
        fresh_jobs: job_states.executed + job_states.running,
        retained_jobs: job_states.retained,
        completed_runner_seconds,
        known_queue_seconds,
        longest_queue_seconds,
        cancelled_queue_seconds,
        cancelled_runner_jobs,
        untimed_runner_jobs,
        job_states,
    };
}

function platformCosts(jobs: readonly ObservedJob[]) {
    return platforms.flatMap(platform => {
        const matching = jobs.filter(job => job.platform === platform);
        return matching.length ? [{ platform, ...executionCosts(matching) }] : [];
    });
}

export function attemptCosts(jobs: readonly ObservedJob[]) {
    const attempts = [...new Set(jobs.map(job => job.attempt))].sort((a, b) => a - b);
    return attempts.map(attempt => {
        const matching = jobs.filter(job => job.attempt === attempt);
        return { attempt, ...executionCosts(matching), platform_costs: platformCosts(matching) };
    });
}
export async function collectRun(runId: number, head: string, read = githubRead) {
    const path = `repos/${CI_REPOSITORY}/actions/runs/${runId}`;
    let before = await read(path);
    for (let sample = 0; sample < 3; sample++) {
        const jobs = summarizeJobs(await readJobs(runId, 'all',read)), run = await read(path);
        assert.equal(run.head_sha, head, 'CI run belongs to another head');
        assert.equal(run.repository?.full_name, CI_REPOSITORY, 'CI run belongs to another repository');
        assert(observedWorkflows.includes(run.path), 'Unexpected CI workflow');
        if (before.run_attempt === run.run_attempt && before.status === run.status &&
            jobs.every(job => job.attempt <= run.run_attempt)) {
            return {
                schema_version: 1, run_id: runId, head, event: run.event, attempt: run.run_attempt, status: run.status, conclusion: run.conclusion,
                created_at: run.created_at, updated_at: run.updated_at, jobs,
                attempt_costs: attemptCosts(jobs), platform_costs: platformCosts(jobs),
            };
        }
        before = run;
    }
    throw new Error('CI attempt changed repeatedly while collecting execution times');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: { run: { type: 'string' }, head: { type: 'string' }, report: { type: 'string' }, watch: { type: 'boolean' }, 'timeout-minutes': { type: 'string', default: '120' } } });
    assert(/^\d+$/u.test(values.run ?? '') && /^[a-f0-9]{40}$/u.test(values.head ?? ''), 'Require --run ID --head FULL_SHA');
    const minutes = Number(values['timeout-minutes']); assert(Number.isFinite(minutes) && minutes > 0 && minutes <= 360);
    const deadline = Date.now() + minutes * 60000; let previous = '', previousProgress = '', polls = 0, failures = 0;
    while (true) {
        try {
            // Current progress detects failures early; complete attempt history is collected once at completion.
            const run = await githubRead(`repos/${CI_REPOSITORY}/actions/runs/${values.run}`);
            assert.equal(run.head_sha, values.head, 'CI run belongs to another head');
            assert.equal(run.repository?.full_name, CI_REPOSITORY);
            assert(observedWorkflows.includes(run.path), 'Unexpected CI workflow');
            const state = JSON.stringify({ run: run.id, head: run.head_sha, attempt: run.run_attempt, status: run.status, conclusion: run.conclusion });
            if (state !== previous) { console.log(state); previous = state; }
            if (run.status === 'completed' || !values.watch) {
                const report = await collectRun(Number(values.run), values.head!);
                // A rerun can start while historical details are being read. Never exit successfully for an older observation.
                if (report.status === 'completed' || !values.watch) {
                    if (values.report) { const path = resolve(values.report); fs.mkdirSync(dirname(path), { recursive: true }); fs.writeFileSync(path, JSON.stringify(report, null, 2) + '\n'); }
                    console.log(JSON.stringify({
                        jobs: report.jobs.length, attempt_costs: report.attempt_costs, platform_costs: report.platform_costs, failed: failedJobs(report.jobs),
                    }));
                    process.exitCode = report.status !== 'completed' ? 2 : report.conclusion === 'success' ? 0 : 1; break;
                }
            } else {
                const progress = JSON.stringify({ run: run.id, attempt: run.run_attempt, progress: jobProgress(await readJobs(run.id, 'latest')) });
                if (progress !== previousProgress) { console.log(progress); previousProgress = progress; }
            }
            failures = 0;
        } catch (error) {
            // An identity/assertion failure is never transient.
            if (!isTransient(error) || ++failures >= 3) throw error;
            console.error('CI observation temporarily unavailable; retrying (' + failures + '/3)');
        }
        if (Date.now() >= deadline) { console.error('Observation deadline reached; CI was not cancelled.'); process.exitCode = 2; break; }
        await new Promise(resolve => setTimeout(resolve, Math.min(60000, 15000 * 2 ** Math.min(polls++, 2))));
    }
}
