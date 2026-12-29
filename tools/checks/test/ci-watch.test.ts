import test from 'node:test';
import assert from 'node:assert/strict';
import { attemptCosts, collectRun, failedJobs, summarizeJobs, readJobs, jobProgress, CI_REPOSITORY } from '../ci-watch.js';
test('CI timings distinguish queue, execution, steps and original attempts', () => {
    const [failed, queued] = summarizeJobs([
        {
            id: 1, name: 'case', run_attempt: 1, status: 'completed', conclusion: 'failure', runner_id: 20, labels: ['ubuntu-24.04'],
            created_at: '2026-10-26T00:00:00Z', started_at: '2026-10-26T00:03:00Z', completed_at: '2026-10-26T00:05:00Z',
            steps: [{ name: 'test', conclusion: 'failure', started_at: '2026-10-26T00:03:10Z', completed_at: '2026-10-26T00:04:10Z' }],
        },
        { id: 2, name: 'case', run_attempt: 2, status: 'queued' },
    ]);
    assert.equal(failed!.state, 'executed');
    assert.equal(failed!.platform, 'linux');
    assert.equal(failed!.queue_seconds, 180);
    assert.equal(failed!.execution_seconds, 120);
    assert.equal(failed!.steps[0]!.execution_seconds, 60);
    assert.equal(queued!.state, 'queued');
    assert.equal(queued!.attempt, 2);
    assert.equal(queued!.queue_seconds, null);
    assert.equal(queued!.execution_seconds, null);
});

test('current progress reports failures before the entire run completes, without treating skips as tests', () => {
    const failed = { id: 3, name: 'Windows', status: 'completed', conclusion: 'failure', run_attempt: 2, steps: [{ name: 'Source tests', conclusion: 'failure' }] };
    const rows = [
        failed,
        { id: 2, name: 'Waiting job', run_attempt: 2, status: 'queued' },
        { id: 1, name: 'Skipped dependency', run_attempt: 2, status: 'completed', conclusion: 'skipped' },
        { id: 4, name: 'Active job', run_attempt: 2, status: 'in_progress', runner_id: 20 },
    ];
    const value = jobProgress(rows);
    assert.deepEqual(value, {
        total: 4, completed: 2, queued: 1, running: 1, skipped: 1,
        failures: [{
            id: 3, name: 'Windows', attempt: 2, conclusion: 'failure', state: 'unknown', runner_assigned: null,
            reused_from_job_id: null, reused_from_attempt: null, steps: ['Source tests'],
        }],
    });
    assert.deepEqual(jobProgress([...rows].reverse()), value);
});

test('failure summaries preserve real attempts and distinguish cancellation before a runner starts', () => {
    const completed = {
        run_attempt: 1, status: 'completed', created_at: '2026-10-26T00:00:00Z', started_at: '2026-10-26T00:01:00Z',
        completed_at: '2026-10-26T00:02:00Z', runner_id: 20,
    };
    const timedOut = { ...completed, id: 2, name: 'Timed out', conclusion: 'timed_out', steps: [{ name: 'Verification', conclusion: 'timed_out' }] };
    const jobs = [
        { ...completed, id: 1, name: 'Failed', conclusion: 'failure' },
        timedOut,
        { ...completed, id: 3, name: 'Cancelled on runner', conclusion: 'cancelled', steps: [{ name: 'Test', conclusion: 'cancelled' }] },
        { ...completed, id: 4, name: 'Cancelled in queue', conclusion: 'cancelled', runner_id: 0 },
        { ...completed, id: 5, name: 'Approval required', conclusion: 'action_required', runner_id: null },
        { ...completed, id: 6, name: 'Startup failed', conclusion: 'startup_failure', runner_id: null },
        { ...completed, id: 7, name: 'Stale', conclusion: 'stale', runner_id: null },
        { ...completed, id: 8, name: 'Neutral', conclusion: 'neutral' },
        { ...completed, id: 9, name: 'Skipped', conclusion: 'skipped', runner_id: null },
        { ...completed, id: 10, name: 'Passed', conclusion: 'success' },
        { ...timedOut, id: 11, run_attempt: 2, created_at: '2026-10-26T00:03:00Z' },
    ];
    const failures = failedJobs(summarizeJobs(jobs));
    assert.deepEqual(jobProgress([...jobs].reverse()).failures, failures);
    assert.deepEqual(failures.map(job => [job.conclusion, job.state, job.runner_assigned]), [
        ['failure', 'executed', true],
        ['timed_out', 'executed', true],
        ['cancelled', 'executed', true],
        ['cancelled', 'cancelled_before_runner', false],
        ['action_required', 'unassigned', false],
        ['startup_failure', 'unassigned', false],
        ['stale', 'unassigned', false],
        ['timed_out', 'retained', true],
    ]);
    assert.deepEqual(failures[1]!.steps, ['Verification']);
    assert.deepEqual(failures[2]!.steps, ['Test']);
    assert.equal(failures[7]!.attempt, 2);
    assert.equal(failures[7]!.reused_from_attempt, 1);
    assert.equal(failures[7]!.reused_from_job_id, 2);
});

test('job observation paginates the requested attempt scope and rejects malformed responses', async () => {
    const paths: string[] = [];
    const rows = await readJobs(123, 'latest', async path => { paths.push(path); return { total_count: 2, jobs: [{ id: paths.length }] }; });
    assert.deepEqual(rows, [{ id: 1 }, { id: 2 }]); assert(paths.every(path => path.includes('filter=latest'))); assert(paths[1]!.endsWith('page=2'));
    await assert.rejects(readJobs(123, 'all', async () => ({ jobs: [], total_count: 'unknown' })));
    let calls = 0; await assert.rejects(readJobs(123, 'all', async () => { calls++; return { jobs: [], total_count: 1 }; }), /pagination/u); assert.equal(calls, 20);
});

test('overlapping pages preserve each attempt and count the first queued cancellation once', async () => {
    const head = 'a'.repeat(40);
    const cancelled = {
        id: 1, run_attempt: 1, name: 'Mac cancelled in queue', status: 'completed', conclusion: 'cancelled', runner_id: 0, labels: ['macos-15'],
        created_at: '2026-10-26T00:00:00Z', started_at: '2026-10-26T00:00:00Z', completed_at: '2026-10-26T00:02:00Z',
    };
    const uncertain = { ...cancelled, id: 2, name: 'Unallocated or undisclosed', runner_id: undefined };
    const retained = { ...cancelled, run_attempt: 2, created_at: '2026-10-26T00:04:00Z', started_at: null };
    const pages = [[cancelled, uncertain], [uncertain, retained], [{ ...retained, id: 3, name: 'Skipped dependency', conclusion: 'skipped' }]];
    let reads = 0;
    const report = await collectRun(42, head, async path => path.includes('/jobs?') ? { jobs: pages[reads++], total_count: 4 } : {
        head_sha: head, repository: { full_name: CI_REPOSITORY }, path: '.github/workflows/ci-diagnostics.yml', event: 'workflow_dispatch',
        status: 'completed', run_attempt: 2, conclusion: 'cancelled',
    });
    assert.equal(reads, 3);
    assert.equal(report.jobs.length, 4);
    assert.deepEqual(report.jobs.map(job => job.state), ['cancelled_before_runner', 'unknown', 'retained', 'skipped']);
    const repeat = report.jobs[2]!;
    assert.equal(repeat.reused_from_job_id, 1);
    assert.equal(repeat.reused_from_attempt, 1);
    assert.equal(repeat.queue_seconds, 120);
    assert.equal(repeat.execution_seconds, null);
    assert.equal(report.jobs[1]!.queue_seconds, null);
    assert.deepEqual(report.attempt_costs.map(cost => [cost.fresh_jobs, cost.retained_jobs, cost.cancelled_queue_seconds]), [
        [0, 0, 120],
        [0, 1, 0],
    ]);
    assert.equal(report.platform_costs[0]!.cancelled_queue_seconds, 120);
});

test('retained successful jobs cloned into a retry are not counted as fresh execution', () => {
    const original = {
        id: 1, name: 'candidate', run_attempt: 1, conclusion: 'success', runner_id: 20, labels: ['ubuntu-24.04'],
        created_at: '2026-10-26T00:00:00Z', started_at: '2026-10-26T00:01:00Z', completed_at: '2026-10-26T00:02:00Z',
    };
    const clone = { ...original, id: 2, run_attempt: 2, created_at: '2026-10-26T01:00:00Z' };
    const rows = summarizeJobs([clone, { ...original, run_attempt: 3 }, original]);
    assert.equal(rows[0]!.fresh_execution, true);
    for (const retained of rows.slice(1)) {
        assert.equal(retained.state, 'retained');
        assert.equal(retained.fresh_execution, false);
        assert.equal(retained.reused_from_job_id, 1);
        assert.equal(retained.reused_from_attempt, 1);
        assert.equal(retained.queue_seconds, 60);
        assert.equal(retained.execution_seconds, 60);
    }
    assert.equal(rows[1]!.created_at, clone.created_at);
    assert.deepEqual(attemptCosts(rows).map(cost => [cost.attempt, cost.fresh_jobs, cost.retained_jobs, cost.completed_runner_seconds,
        cost.known_queue_seconds, cost.longest_queue_seconds]), [
        [1, 1, 0, 60, 60, 60],
        [2, 0, 1, 0, 0, 0],
        [3, 0, 1, 0, 0, 0],
    ]);

    const actualRetry = summarizeJobs([original, { ...original, id: 3, run_attempt: 2 }]);
    assert.equal(actualRetry[1]!.fresh_execution, true, 'Equal second-resolution timestamps alone cannot establish reuse');
    assert.equal(summarizeJobs([clone])[0]!.state, 'unknown');
    assert.equal(summarizeJobs([original, { ...clone, created_at: undefined }])[1]!.state, 'unknown');
    const ambiguous = summarizeJobs([original, { ...original, id: 7 }, clone]);
    assert.equal(ambiguous[2]!.state, 'unknown');
    assert.equal(ambiguous[2]!.reused_from_job_id, null);
});

test('platform costs separate actual cancellation from synthetic timing and count each retained job once', async () => {
    const head = 'a'.repeat(40);
    const completed = {
        run_attempt: 1, status: 'completed', conclusion: 'cancelled',
        created_at: '2026-10-26T00:00:00Z', started_at: '2026-10-26T00:01:00Z', completed_at: '2026-10-26T00:04:00Z',
    };
    const candidate = { ...completed, id: 1, name: 'Candidate', conclusion: 'success', labels: ['ubuntu-24.04'], runner_id: 20 };
    const jobs = [
        candidate,
        { ...completed, id: 2, name: 'Mac started', labels: ['macos-26-intel'], runner_id: 21 },
        { ...completed, id: 3, name: 'Mac zero runner', labels: ['macos-15'], runner_id: 0, started_at: completed.created_at },
        { ...completed, id: 4, name: 'Windows null runner', labels: ['windows-11-arm'], runner_id: null },
        { ...completed, id: 5, name: 'Dependency', conclusion: 'skipped', runner_id: null },
        { ...completed, id: 6, name: 'No recorded runner', labels: ['macos-15'] },
        { ...completed, id: 7, name: 'Runner without timing', conclusion: 'failure', labels: ['windows-2025'], runner_id: 22, started_at: null },
        { ...completed, id: 8, name: 'Startup failed', conclusion: 'startup_failure', runner_id: null, labels: ['windows-2025'] },
        { ...candidate, id: 9, run_attempt: 2, created_at: '2026-10-26T00:04:15Z' },
        { ...completed, id: 10, name: 'Busy Mac', run_attempt: 2, status: 'in_progress', conclusion: null,
            runner_id: 23, labels: ['macos-15'], completed_at: null },
        { id: 11, name: 'Queued Windows', run_attempt: 2, status: 'waiting', labels: ['windows-2025'], runner_id: null },
    ];
    const report = await collectRun(42, head, async path => path.includes('/jobs?') ? { jobs, total_count: jobs.length } : {
        head_sha: head, repository: { full_name: CI_REPOSITORY }, path: '.github/workflows/ci-diagnostics.yml', event: 'workflow_dispatch',
        status: 'in_progress', run_attempt: 2,
    });
    const [original, restarted] = report.attempt_costs;
    assert.deepEqual(original!.job_states, {
        executed: 3, running: 0, queued: 0, skipped: 1, retained: 0, cancelled_before_runner: 2, unassigned: 1, unknown: 1,
    });
    assert.equal(original!.completed_runner_seconds, 360);
    assert.equal(original!.known_queue_seconds, 120);
    assert.equal(original!.cancelled_queue_seconds, 480);
    assert.equal(original!.cancelled_runner_jobs, 1);
    assert.equal(original!.untimed_runner_jobs, 1);
    assert.equal(restarted!.fresh_jobs, 1);
    assert.equal(restarted!.retained_jobs, 1);
    assert.equal(restarted!.job_states.running, 1);
    assert.equal(restarted!.job_states.queued, 1);
    assert.equal(restarted!.known_queue_seconds, 60);
    assert.equal(restarted!.completed_runner_seconds, 0);
    assert.deepEqual(restarted!.platform_costs.map(cost => [cost.platform, cost.fresh_jobs, cost.retained_jobs]), [
        ['linux', 0, 1],
        ['macos', 1, 0],
        ['windows', 0, 0],
    ]);

    assert.deepEqual(report.platform_costs.map(cost => [cost.platform, cost.fresh_jobs, cost.retained_jobs,
        cost.completed_runner_seconds, cost.known_queue_seconds, cost.cancelled_queue_seconds]), [
        ['linux', 1, 1, 180, 60, 0],
        ['macos', 2, 0, 180, 120, 240],
        ['windows', 1, 0, 0, 0, 240],
        ['unknown', 0, 0, 0, 0, 0],
    ]);
    const unallocated = report.jobs[2]!;
    assert.equal(unallocated.runner_id, 0);
    assert.equal(unallocated.started_at, completed.created_at);
    assert.equal(unallocated.state, 'cancelled_before_runner');
    assert.equal(unallocated.queue_seconds, 240);
    assert.equal(unallocated.execution_seconds, null);
    assert.equal(report.jobs[5]!.runner_assigned, null);
    assert.equal(report.jobs[5]!.execution_seconds, null);
});

test('a runner name can establish assignment without an ID, and unknown labels cannot establish a platform', () => {
    const [named] = summarizeJobs([{
        id: 1, name: 'Job with no visible runner label', run_attempt: 1, status: 'completed', conclusion: 'success',
        runner_name: 'GitHub Actions 1', labels: ['self-hosted', 'X64'],
        created_at: 'invalid', started_at: '2026-10-26T00:02:00Z', completed_at: '2026-10-26T00:01:00Z',
    }]);
    assert.equal(named!.runner_assigned, true);
    assert.equal(named!.state, 'executed');
    assert.equal(named!.platform, 'unknown');
    assert.equal(named!.queue_seconds, null);
    assert.equal(named!.execution_seconds, null);
});

test('an attempt change during collection cannot publish the previous green sample', async () => {
    const head = 'a'.repeat(40), common = {head_sha:head,repository:{full_name:CI_REPOSITORY},path:'.github/workflows/ci.yml',event:'push'};
    let details = 0, pages = 0;
    const report = await collectRun(42,head,async path => {
        if (path.includes('/jobs?')) {
            pages++;
            return {jobs:[{id:pages,name:'worker',run_attempt:pages,conclusion:pages===1?'success':null}],total_count:1};
        }
        return ++details === 1 ? {...common,run_attempt:1,status:'completed',conclusion:'success'} :
            {...common,run_attempt:2,status:'in_progress',conclusion:null};
    });
    assert.equal(pages,2); assert.equal(report.attempt,2); assert.equal(report.status,'in_progress');
    assert.deepEqual(report.jobs.map(job => job.attempt),[2]);
});
