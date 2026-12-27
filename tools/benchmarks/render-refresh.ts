/** Native runner diagnostic for repeated callbacks to independently packaged artifacts. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { GIT_CACHE_TTL_NS } from '@fbincon/statusline-core/runtime/git';
import { RENDER_IDLE_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { sha256, sums } from '../build/files.js';
import { repoRoot } from '../migration/ts-03/common.js';
import { unpackArtifact, verifyInstalled } from './installed.js';
import { FIXTURE, observeOutput, prepareRefresh, prepareRepository,
    type GitCacheTiming, type Period, type Phase, type RenderOutput } from './refresh-fixture.js';
import { readTrace, resourceTrace } from './refresh-resources.js';

const ENTRY = 'node_modules/@fbincon/statusline-cli/dist/src/entry.js';
const PERIODS: readonly Period[] = [null, 1, 2, 3, 5];
const SIDES = ['baseline', 'candidate'] as const;
type Side = typeof SIDES[number];
type Artifact = ReturnType<typeof unpackArtifact>;
const IDLE_ALLOWANCE_MS = Math.max(5000, RENDER_IDLE_MS) + 1500;
const MAX_EXIT_WAIT_MS = IDLE_ALLOWANCE_MS + 6500;
// The pinned baseline caches synchronous status for 500 ms.
const EVENT_UPDATE_DELAY_MS = Math.max(500, Number(GIT_CACHE_TTL_NS / 1_000_000n)) + 100;

function openInput(directory: string, commit: string, target: string): Artifact {
    const manifest = JSON.parse(fs.readFileSync(join(directory, 'build-manifest.json'), 'utf8'));
    assert.match(commit, /^[a-f0-9]{40}$/u, 'Require an immutable source commit');
    assert(manifest.schema_version === 1 && manifest.commit === commit, 'Delivery manifest source differs');
    const { file, sha256: digest } = manifest.candidate ?? {};
    assert(typeof file === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tgz$/u.test(file), 'Invalid delivery filename');
    assert(typeof digest === 'string' && /^[a-f0-9]{64}$/u.test(digest), 'Invalid package digest');
    const path = join(directory, file);
    assert.equal(sums(fs.readFileSync(join(directory, 'SHA256SUMS'), 'utf8'))[file], digest, 'Package checksum inventory differs');
    assert.equal(sha256(fs.readFileSync(path)), digest, 'Delivered package digest differs');
    const artifact = unpackArtifact(path, target);
    assert.equal(artifact.commit, commit, 'Package source commit differs');
    assert.equal(artifact.sha256, digest, 'Package changed during extraction');
    assert(Object.hasOwn(artifact.files, ENTRY), 'Missing installed render entry');
    return artifact;
}

interface Sample extends RenderOutput {
    start_ms: number;
    end_ms: number;
    elapsed_ms: number;
}

interface CallbackSpan {
    start: number;
    end: number;
}

export function scheduleUpdate(period: Period, round: number, last: CallbackSpan) {
    if (period === null) return { phase: 'event', at: last.end, next: null } as const;
    const next = last.start + period * 1000;
    if (round === 0) return { phase: 'after-return', at: last.end, next } as const;
    return { phase: 'mid-idle-gap', at: last.end + Math.max(0, next - last.end) / 2, next } as const;
}

async function waitUntil(target: number) {
    const wait = target - performance.now();
    if (wait > 0) await delay(Math.ceil(wait));
}

const rounded = (value: number) => Math.round(value * 1000) / 1000;
function distribution(values: number[]) {
    const ordered = [...values].sort((a, b) => a - b), n = ordered.length;
    return {
        count: n,
        p50_ms: n ? rounded((ordered[Math.floor((n - 1) / 2)]! + ordered[Math.floor(n / 2)]!) / 2) : null,
        p95_ms: n ? ordered[Math.ceil(.95 * n) - 1]! : null,
        max_ms: ordered.at(-1) ?? null,
    };
}

export function summarizeFrames(samples: Sample[]) {
    const ready = samples.filter(sample => sample.complete);
    const git = samples.findIndex(sample => sample.git === 'current' && sample.diff === 'current');
    const usage = samples.findIndex(sample => sample.usage === 'current');
    const complete = samples.findIndex(sample => sample.complete);
    const availability = (field: 'git' | 'diff' | 'usage') => {
        const counts = { current: 0, previous: 0, transitional: 0, unavailable: 0 };
        for (const sample of samples) counts[sample[field]]++;
        return counts;
    };
    return {
        first_callback_wait_ms: samples[0]?.start_ms ?? null,
        cold_elapsed_ms: samples[0]?.elapsed_ms ?? null,
        warm_elapsed_ms: distribution(samples.slice(1).map(sample => sample.elapsed_ms)),
        complete_elapsed_ms: distribution(ready.map(sample => sample.elapsed_ms)),
        first_model_ms: samples[0]?.end_ms ?? null,
        first_git_ms: samples[git]?.end_ms ?? null,
        first_git_callback: git === -1 ? null : git + 1,
        first_usage_ms: samples[usage]?.end_ms ?? null,
        first_usage_callback: usage === -1 ? null : usage + 1,
        first_complete_ms: ready[0]?.end_ms ?? null,
        first_complete_callback: complete === -1 ? null : complete + 1,
        availability: { git: availability('git'), diff: availability('diff'), usage: availability('usage') },
        complete: ready.length,
        total: samples.length,
        last_complete: samples.at(-1)?.complete ?? false,
        complete_output_sha256: [...new Set(ready.map(sample => sample.output_sha256))],
    };
}

export function checkFrames(samples: Sample[]): string {
    const summary = summarizeFrames(samples);
    assert(summary.last_complete, 'Final callback did not show current Git, diff and token values');
    assert(summary.complete_output_sha256.length === 1, 'Complete callbacks changed their displayed output');
    let received = false;
    for (const sample of samples) {
        if (received && [sample.git, sample.diff, sample.usage].some(value => value === 'previous' || value === 'transitional'))
            throw new Error('A callback returned prior values after displaying the updated values');
        received ||= sample.complete;
    }
    return summary.complete_output_sha256[0]!;
}

async function callbacks(phase: Phase, period: Period, entry: string,
    fixture: ReturnType<typeof prepareRefresh>, env: NodeJS.ProcessEnv, epoch: number, onSample: (sample: Sample) => void) {
    // Simulate a finite number of serialized callbacks without manufacturing overlap or catch-up bursts.
    const count = period === null ? 1 : Math.max(4, Math.ceil(8000 / (period * 1000)) + 1);
    let last = { start: epoch, end: epoch };
    for (let index = 0; index < count; index++) {
        const start = performance.now();
        const result = spawnSync(process.execPath, [entry, 'render'], {
            cwd: fixture.cwd, input: fixture.input, env, encoding: 'utf8',
            timeout: 15_000, maxBuffer: 256 * 1024, windowsHide: true,
        });
        const end = performance.now(), error = result.error as NodeJS.ErrnoException | undefined;
        last = { start, end };
        assert(!error && result.status === 0 && !result.stderr, 'Render callback failed: ' +
            JSON.stringify({ code: error?.code ?? null, status: result.status, signal: result.signal, stderr_bytes: result.stderr?.length ?? 0 }));
        onSample({ start_ms: rounded(start - epoch), end_ms: rounded(end - epoch),
            elapsed_ms: rounded(end - start), ...observeOutput(result.stdout, phase) });
        if (period !== null && index + 1 < count) await waitUntil(start + period * 1000);
    }
    return last;
}

interface UpdateTiming {
    phase: ReturnType<typeof scheduleUpdate>['phase'];
    preceding_callback_start_ms: number;
    preceding_callback_end_ms: number;
    scheduled_next_start_ms: number | null;
    target_update_start_ms: number;
    actual_update_start_ms: number;
    first_updated_callback_start_ms: number | null;
    actual_start_to_start_ms: number | null;
    actual_idle_fraction: number | null;
    git_cache_after_update?: GitCacheTiming;
    git_cache_after_first_callback?: GitCacheTiming;
}

interface Run {
    side: Side;
    period: Period;
    round: number;
    instrumented: boolean;
    transcript_bytes?: number;
    initial: Sample[];
    updated: Sample[];
    update_timing?: UpdateTiming;
    summaries?: Record<Phase, ReturnType<typeof summarizeFrames>>;
    resources?: ReturnType<typeof readTrace>;
}

function pair(v1: number | null, v2: number | null) {
    return { baseline: v1, candidate: v2, change_ms: v1 === null || v2 === null ? null : rounded(v2 - v1) };
}

function compareRuns(baseline: Run, candidate: Run) {
    assert.equal(candidate.period, baseline.period);
    assert.equal(candidate.round, baseline.round);
    assert.equal(candidate.side, 'candidate');
    assert.equal(baseline.side, 'baseline');
    const update = { baseline: baseline.update_timing!, candidate: candidate.update_timing! };
    assert.equal(update.baseline.phase, update.candidate.phase);
    return {
        period_seconds: baseline.period,
        round: baseline.round,
        update_phase: update.baseline.phase,
        update_first_callback_wait_ms: pair(update.baseline.first_updated_callback_start_ms, update.candidate.first_updated_callback_start_ms),
        update_callback_interval_ms: pair(update.baseline.actual_start_to_start_ms, update.candidate.actual_start_to_start_ms),
        phases: (['initial', 'updated'] as const).map(phase => {
            const before = baseline.summaries![phase], after = candidate.summaries![phase];
            assert.equal(after.total, before.total, 'Compared phases have different numbers of callbacks');
            return {
                phase,
                first_callback_ms: pair(before.cold_elapsed_ms, after.cold_elapsed_ms),
                first_model_ms: pair(before.first_model_ms, after.first_model_ms),
                warm_p50_ms: pair(before.warm_elapsed_ms.p50_ms, after.warm_elapsed_ms.p50_ms),
                warm_p95_ms: pair(before.warm_elapsed_ms.p95_ms, after.warm_elapsed_ms.p95_ms),
                first_git_ms: pair(before.first_git_ms, after.first_git_ms),
                first_complete_ms: pair(before.first_complete_ms, after.first_complete_ms),
                complete_frames: { baseline: before.complete, candidate: after.complete, total: before.total },
            };
        }),
    };
}

async function measure(run: Run, artifact: Artifact, fixtureRoot: string, workspace: string) {
    fs.mkdirSync(workspace);
    const entry = join(artifact.root, ENTRY);
    const fixture = prepareRefresh(workspace, fixtureRoot, run.period);
    run.transcript_bytes = fixture.transcript_bytes;
    const trace = run.instrumented ? resourceTrace(workspace, fixture.env) : undefined;
    const env = trace?.env ?? fixture.env;
    try {
        const last = await callbacks('initial', run.period, entry, fixture, env, performance.now(), sample => run.initial.push(sample));
        const schedule = scheduleUpdate(run.period, run.round, last);
        if (schedule.phase === 'mid-idle-gap') await waitUntil(schedule.at);
        const changeStart = performance.now(), wallStart = Date.now();
        fixture.update();
        const updated = performance.now();
        const wallChange = { start: wallStart, end: Date.now() };
        const timing: UpdateTiming = {
            phase: schedule.phase,
            preceding_callback_start_ms: rounded(last.start - updated),
            preceding_callback_end_ms: rounded(last.end - updated),
            scheduled_next_start_ms: schedule.next === null ? null : rounded(schedule.next - updated),
            target_update_start_ms: rounded(schedule.at - updated),
            actual_update_start_ms: rounded(changeStart - updated),
            first_updated_callback_start_ms: null,
            actual_start_to_start_ms: null,
            actual_idle_fraction: null,
        };
        run.update_timing = timing;
        if (run.period !== null && !run.instrumented) timing.git_cache_after_update = fixture.gitTiming(wallChange);
        // Preserve the same cadence across the change. The event-only comparison
        // supplies just one follow-up event after the normal synchronous Git cache expires.
        await waitUntil(schedule.next ?? updated + EVENT_UPDATE_DELAY_MS);
        await callbacks('updated', run.period, entry, fixture, env, updated, sample => {
            if (!run.updated.length) {
                timing.first_updated_callback_start_ms = sample.start_ms;
                timing.actual_start_to_start_ms = rounded(updated + sample.start_ms - last.start);
                const idleGap = updated + sample.start_ms - last.end;
                if (run.period !== null && idleGap > 0) timing.actual_idle_fraction = rounded((changeStart - last.end) / idleGap);
                if (run.period !== null && !run.instrumented) timing.git_cache_after_first_callback = fixture.gitTiming(wallChange);
            }
            run.updated.push(sample);
        });
    } finally {
        // A callback can exit ahead of a detached collector or a renderer with an idle lease.
        if (run.period !== null || trace) await delay(IDLE_ALLOWANCE_MS);
        run.summaries = { initial: summarizeFrames(run.initial), updated: summarizeFrames(run.updated) };
        if (trace) {
            const deadline = performance.now() + MAX_EXIT_WAIT_MS - IDLE_ALLOWANCE_MS;
            for (;;) {
                run.resources = readTrace(trace.directory);
                if (!run.resources.observed_processes_without_exit || performance.now() >= deadline) break;
                await delay(250);
            }
        }
    }
    if (run.resources) {
        assert.equal(run.resources.node.client.started, run.initial.length + run.updated.length, 'Missing client resource samples');
        assert(run.resources.git.started > 0, 'No Git processes observed for the repository fixture');
        assert.equal(run.resources.observed_processes_without_exit, 0, 'Tracked process exits were not observed before the idle deadline');
    }
    return { initial: checkFrames(run.initial), updated: checkFrames(run.updated) };
}

async function compare(options: {
    baseline: string; baseline_commit: string; candidate: string; candidate_commit: string;
    output: string; periods: Period[]; expected_arch?: string;
}) {
    assert(['linux', 'win32', 'darwin'].includes(process.platform), 'A supported native runner is required');
    if (options.expected_arch) assert.equal(process.arch, options.expected_arch, 'Wrong Node architecture for this matrix entry');
    assert.notEqual(options.baseline_commit, options.candidate_commit, 'Two distinct source identities are required');
    const gitOptions = { cwd: repoRoot, encoding: 'utf8' as const, timeout: 5000 };
    const harness = execFileSync('git', ['rev-parse', 'HEAD'], gitOptions).trim();
    assert.match(harness, /^[a-f0-9]{40}$/u, 'Cannot identify the measurement harness');
    const cwdDirty = !!execFileSync('git', ['status', '--porcelain'], gitOptions).trim();
    if (process.env.GITHUB_ACTIONS === 'true') {
        assert.equal(harness, process.env.GITHUB_SHA, 'Harness is not the dispatch commit');
        assert.equal(harness, options.candidate_commit, 'Harness differs from the candidate source commit');
        assert(!cwdDirty, 'Hosted diagnostics require a clean checked-out harness');
    }
    const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'sl-refresh-'));
    const runs: Run[] = [];
    const report = {
        schema_version: 1,
        kind: 'native render callback comparison',
        status: 'running',
        phase: 'fixture',
        performance_gate: false,
        harness: { commit: harness, dirty: cwdDirty },
        runner: { platform: process.platform, arch: process.arch, os_release: release(), node: process.version,
            node_sha256: sha256(fs.readFileSync(process.execPath)) },
        fixture: { ...FIXTURE, git: '', initial_head: '', updated_head: '' },
        artifacts: {} as Record<Side, { commit: string; sha256: string; application_version: string }>,
        method: {
            elapsed: 'Process spawn through buffered stdout and exit. Claude Code host, hooks and PTY are outside the measurement.',
            cadence: 'Serialized starts at the configured interval or later if the preceding callback or fixture change is still running',
            phases: 'Fresh config and worktree, then a branch change, another untracked file and one appended transcript line',
            change_schedule: 'Periodic round 0 changes after the last initial callback returns. Reverse-order round 1 targets the midpoint of the available gap. Both packages use the same target phase in each round.',
            change_timing: 'Update timing uses monotonic offsets from the end of the fixture change. The actual idle fraction locates the start of the change between the preceding callback exit and the start of the first updated callback.',
            git_cache_timing: 'Optional v1 cache observations outside the timed callbacks use wall-clock offsets. Checked marks collector completion. Each peek can observe a newer sample than the one the callback used.',
            freshness: 'Times run from phase start to current output. The updated phase starts when the fixture changes finish. It includes the wait until the next callback.',
            event_update_delay_ms: EVENT_UPDATE_DELAY_MS,
            cold: 'Empty product caches. OS file caches are not cleared.',
            warm: 'All callbacks after the first in each phase. Complete frame coverage is reported separately.',
            idle_allowance_ms: IDLE_ALLOWANCE_MS,
            resources: 'Separate instrumented comparison. Node CPU sums process-local user and system times. Git Trace2 counts starts and exits. Native children outside those traces are excluded.',
        },
        runs,
        comparisons: [] as Array<ReturnType<typeof compareRuns>>,
    };
    let started = false, removed = false;
    const save = () => fs.writeFileSync(options.output, JSON.stringify(report, null, 2) + '\n', { flag: started ? 'w' : 'wx' });
    try {
        fs.mkdirSync(dirname(options.output), { recursive: true });
        save();
        started = true;
        const seedDir = join(root, 'seed');
        fs.mkdirSync(seedDir);
        const fixture = prepareRepository(seedDir);
        report.fixture.git = fixture.git;
        report.fixture.initial_head = fixture.initial_head;
        report.fixture.updated_head = fixture.updated_head;
        report.phase = 'artifact verification';
        const packages = {
            baseline: openInput(options.baseline, options.baseline_commit, join(root, 'base')),
            candidate: openInput(options.candidate, options.candidate_commit, join(root, 'head')),
        };
        for (const side of SIDES) {
            const artifact = packages[side];
            report.artifacts[side] = { commit: artifact.commit, sha256: artifact.sha256, application_version: artifact.version };
        }
        for (const period of options.periods) {
            let expected: Record<Phase, string> | undefined;
            for (const [round, order] of [[0, SIDES], [1, [...SIDES].reverse()]] as const) {
                const comparable = new Map<Side, Run>();
                for (const side of order) {
                    report.phase = (period ?? 'event') + ':' + round + ':' + side;
                    const run: Run = { side, period, round, instrumented: false, initial: [], updated: [] };
                    runs.push(run);
                    comparable.set(side, run);
                    try {
                        const complete = await measure(run, packages[side], fixture.root, join(root, 'run-' + runs.length));
                        expected ??= complete;
                        assert.deepEqual(complete, expected, 'Complete frame output differs between runs or packages');
                        console.log(JSON.stringify({ period_seconds: period, round, side, ...run.summaries }));
                    } finally { save(); }
                }
                report.comparisons.push(compareRuns(comparable.get('baseline')!, comparable.get('candidate')!));
            }
            save();
        }
        const period = options.periods.includes(1) ? 1 : options.periods[0]!;
        for (const side of SIDES) {
            report.phase = 'resources:' + (period ?? 'event') + ':' + side;
            const run: Run = { side, period, round: 0, instrumented: true, initial: [], updated: [] };
            runs.push(run);
            try { await measure(run, packages[side], fixture.root, join(root, 'trace-' + side)); }
            finally { save(); }
        }
        report.phase = 'final artifact verification';
        for (const side of SIDES) verifyInstalled(packages[side]);
        report.phase = 'cleanup';
        removeTree(root);
        assert(!fs.existsSync(root), 'Temporary diagnostic directory remains after cleanup');
        removed = true;
        report.status = 'pass';
        report.phase = 'complete';
        save();
    } catch (error) {
        report.status = 'fail';
        if (started) save();
        // Traces, command arguments and stderr can contain paths or environment data.
        const message = error instanceof Error && /^(Missing fixture|Unexpected fixture|Unexpected row count|Final callback|Complete callback|Complete frame|A callback returned|Render callback failed:|Missing client|No Git processes|Tracked process exits)/u.test(error.message)
            ? ' ' + error.message : '';
        throw new Error('Render performance diagnostic failed during ' + report.phase + '.' + message);
    } finally {
        if (!removed) {
            try { removeTree(root); }
            catch { throw new Error('Render performance diagnostic failed to clean its temporary directory'); }
        }
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: {
        baseline: { type: 'string' }, 'baseline-commit': { type: 'string' }, candidate: { type: 'string' }, 'candidate-commit': { type: 'string' },
        report: { type: 'string' }, period: { type: 'string', multiple: true }, arch: { type: 'string' },
    } });
    const { baseline, candidate, report, 'baseline-commit': baseline_commit, 'candidate-commit': candidate_commit } = values;
    assert(baseline && candidate && baseline_commit && candidate_commit && report,
        'Usage: render-refresh --baseline DELIVERY --baseline-commit SHA --candidate DELIVERY --candidate-commit SHA --report FILE [--period event|1|2|3|5]');
    const periods = values.period?.map(value => value === 'event' ? null : Number(value) as Period) ?? [...PERIODS];
    assert(periods.length > 0 && periods.every(period => PERIODS.includes(period)) && periods.length === new Set(periods).size, 'Invalid refresh periods');
    await compare({ baseline: resolve(baseline), baseline_commit, candidate: resolve(candidate), candidate_commit,
        output: resolve(report), periods, expected_arch: values.arch });
}
