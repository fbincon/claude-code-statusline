/** Share the local CI worker grant across independently supervised test files. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { superviseInstalled } from '../acceptance/installed-supervisor.js';
import { scopedCaseCounts } from '../acceptance/scoped-test-files.js';
import { familyAdmissionMs, familyEnvelopeMs, SCOPED_COMMAND_MS } from './impact-budget.js';
import { fileEnvironment, progressWriter, readGrant, takeTestFile } from './test-workers.js';

interface FileRun {
    name: string;
    status: 'pass' | 'fail';
    started_ms: number;
    finished_ms: number;
    report: string;
    error: string | null;
    cases?: { file: string; sha256: string; counts: ReturnType<typeof scopedCaseCounts> };
}

interface ScopedWork {
    phase: string;
    sourcesByOutput: ReadonlyMap<string, string>;
}

export async function runLocalScopedTestFiles(
    files: string[], reportPath: string, grantPath: string | undefined, env: NodeJS.ProcessEnv, work?: ScopedWork,
): Promise<void> {
    assert(files.length && new Set(files).size === files.length && (!grantPath || isAbsolute(grantPath)), 'Invalid local CI file dispatch');
    const initial = { generation: 0, workers: grantPath ? Number(env.STATUSLINE_TEST_WORKERS ?? 1) : 1 };
    assert(Number.isSafeInteger(initial.workers) && initial.workers > 0, 'Invalid initial CI worker grant');
    const output = reportPath + '.files';
    fs.mkdirSync(dirname(output), { recursive: true });
    fs.mkdirSync(output, { mode: 0o700 });
    const ordered = files.map((name, index) => ({ index, file: name, source: work?.sourcesByOutput.get(name), weight: fs.statSync(name).size }))
        .sort((a, b) => b.weight - a.weight);
    const attachment = work ? reportPath + '.file-reports.ndjson' : undefined;
    const digest = createHash('sha256');
    let reportRows = 0;
    if (attachment) fs.writeFileSync(attachment, '', { flag: 'wx', mode: 0o600 });
    const scratch = fs.mkdtempSync(join(tmpdir(), 'sc-'));
    const child = fileURLToPath(new URL('../acceptance/scoped-test-files.js', import.meta.url));
    const publish = grantPath ? progressWriter(join(dirname(grantPath), 'workers-state.json')) : undefined;
    const started = performance.now(), admission = familyAdmissionMs(files.length), budget = familyEnvelopeMs(files.length);
    const elapsed = () => Math.round(performance.now() - started);
    const controller = new AbortController();
    setMaxListeners(0, controller.signal);
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const results: (FileRun | null)[] | undefined = work ? undefined : Array(files.length).fill(null);
    let grant = initial, running = 0, peak = 0, maximumGrant = initial.workers;
    let activeFiles = 0, completedFiles = 0;
    let firstFailed: FileRun | undefined;
    let failure: unknown, status = 'fail';
    async function runFile(index: number, workers: number): Promise<void> {
        const name = files[index]!, label = (index + 1).toString().padStart(4, '0');
        const fixture = join(scratch, label), report = join(output, label);
        const began = elapsed();
        let row: FileRun;
        try {
            const childEnv = fileEnvironment(env, fixture, workers);
            if (work) childEnv.STATUSLINE_SCOPED_CASES = report + '.cases';
            await superviseInstalled([child, String(SCOPED_COMMAND_MS), String(admission), name],
                [{ name, budgetMs: SCOPED_COMMAND_MS }], childEnv, report, {
                    signal: controller.signal, processSignals: false, fixture, maxBudgetMs: budget - began,
                });
            row = { name, status: 'pass', started_ms: began, finished_ms: elapsed(), report: label + '.phases.json', error: null };
            if (work) {
                const file = label + '.cases/1.ndjson';
                const path = join(output, file);
                const caseDigest = createHash('sha256');
                for await (const chunk of fs.createReadStream(path)) caseDigest.update(chunk);
                row.cases = { file, sha256: caseDigest.digest('hex'), counts: scopedCaseCounts(path) };
            }
        } catch (error) {
            row = { name, status: 'fail', started_ms: began, finished_ms: elapsed(),
                report: label + '.phases.json', error: error instanceof Error ? error.message : String(error) };
            firstFailed ??= row;
        }
        if (results) results[index] = row;
        if (attachment) {
            const line = JSON.stringify(row) + '\n';
            fs.appendFileSync(attachment, line);
            digest.update(line);
            reportRows++;
        }
    }
    try {
        await new Promise<void>(resolve => {
            const timer = setInterval(fill, 100);
            function fill() {
                try {
                    if (!failure && !controller.signal.aborted) {
                        grant = grantPath ? readGrant(grantPath, initial) : initial;
                        maximumGrant = Math.max(maximumGrant, grant.workers);
                        while (running < grant.workers && ordered.length) {
                            if (elapsed() >= admission) {
                                failure = new Error('Scoped family admission expired before all files could start');
                                break;
                            }
                            const allocation = takeTestFile(ordered, grant.workers - running, running);
                            if (!allocation) break;
                            const { job: { index }, workers } = allocation;
                            running += workers;
                            activeFiles++;
                            peak = Math.max(peak, running);
                            void runFile(index, workers).catch(error => {
                                failure ??= error;
                                stop();
                            }).finally(() => {
                                running -= workers;
                                activeFiles--;
                                completedFiles++;
                                fill();
                            });
                        }
                    }
                    const stopped = failure || controller.signal.aborted;
                    const observed = work && !stopped ? { phase: work.phase, active: activeFiles, completed: completedFiles } : undefined;
                    const published = publish?.(grant, running, stopped ? 0 : ordered.length, observed) ?? true;
                    if (!published && !failure && !controller.signal.aborted) return;
                } catch (error) {
                    if (!failure) console.error('Cannot update scoped test workers', error);
                    failure ??= error;
                    stop();
                }
                if (!running && (failure || controller.signal.aborted || !ordered.length)) {
                    clearInterval(timer);
                    resolve();
                }
            }
            fill();
        });
        if (failure) throw failure;
        assert(!controller.signal.aborted, 'Local scoped tests cancelled');
        const failed = results ? results.find(row => row?.status === 'fail') : firstFailed;
        assert(!failed, 'Local scoped test failed: ' + (failed ? failed.name + ' — ' + failed.error : ''));
        assert(results ? results.every(row => row?.status === 'pass') : reportRows === files.length, 'Incomplete local scoped test inventory');
        status = 'pass';
    } catch (error) {
        failure ??= error;
        throw error;
    } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
        try {
            // Each supervisor removes its own fixture only after confirming its children have stopped.
            assert(fs.readdirSync(scratch).length === 0, 'Local CI retained a worker fixture');
            removeTree(scratch);
            assert(!fs.existsSync(scratch), 'Local CI scratch directory remained');
        } catch (error) {
            status = 'fail';
            failure ??= error;
            throw error;
        } finally {
            fs.writeFileSync(reportPath + '.phases.json', JSON.stringify({
                schema_version: 1, kind: 'local-scoped-file-supervision', status, budget_ms: budget, elapsed_ms: elapsed(),
                promotable: false, maximum_grant_seen: maximumGrant, max_running: peak,
                ...(attachment ? { file_reports_attachment: { file: basename(attachment), rows: reportRows, sha256: digest.digest('hex') } }
                    : { file_reports: results }),
                error: failure instanceof Error ? failure.message : null,
            }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        }
    }
}
