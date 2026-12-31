/** Resolve a package-sensitive plan without coupling the local CLI to Actions. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import * as fs from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { hash } from './impact-content.ts';
import { buildComparisonPackage, comparePackages, type PackageComparison } from '../build/impact-package.ts';
import type { ImpactPlan } from './impact-plan.ts';

function buildComparisonInProcess(entry: URL, revision: string, output: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const child = fork(fileURLToPath(entry), [revision, output], {
            stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
        });
        let artifact: string | undefined;
        let failure: Error | undefined;
        child.once('message', (result: unknown) => { if (typeof result === 'string') artifact = result; });
        child.once('error', error => { failure = error; });
        child.once('close', (code, signal) => {
            if (code === 0 && artifact && !failure) resolve(artifact);
            else reject(new Error('Comparison build for ' + revision + ' exited with status ' + (code ?? signal), { cause: failure }));
        });
    });
}

function buildComparisonInWorker(revision: string, output: string): Promise<string> {
    const extension = extname(fileURLToPath(import.meta.url));
    const entry = new URL('../build/impact-package-worker' + extension, import.meta.url);
    // Synchronous Windows subprocesses launched by threads in the same
    // process can inherit each other's capture pipes and postpone EOF.
    if (process.platform === 'win32') return buildComparisonInProcess(entry, revision, output);
    return new Promise((resolve, reject) => {
        const worker = new Worker(entry, { workerData: { revision, output } });
        let artifact: string | undefined;
        let failure: Error | undefined;
        worker.once('message', (result: unknown) => { if (typeof result === 'string') artifact = result; });
        worker.once('error', (error: Error) => { failure = error; });
        worker.once('exit', code => {
            if (code === 0 && artifact && !failure) resolve(artifact);
            else reject(new Error(`Comparison build for ${revision} exited with status ${code}`, { cause: failure }));
        });
    });
}

export async function resolveComparison(
    plan: ImpactPlan, output: string, { local = false } = {},
): Promise<{ file: string; comparison_sha256: string }> {
    assert(plan.route !== 'blocked' && plan.route !== 'product');
    fs.mkdirSync(output);
    const base = join(output, 'base.tgz');
    const head = join(output, 'head.tgz');
    const workers = Number(process.env.STATUSLINE_TEST_WORKERS);
    if (local && process.env.STATUSLINE_CI_GRANT && Number.isSafeInteger(workers) && workers > 1) {
        const [baseBuild, headBuild] = await Promise.allSettled([
            buildComparisonInWorker(plan.base, join(output, 'base')),
            buildComparisonInWorker(plan.head, join(output, 'head')),
        ]);
        if (baseBuild.status === 'rejected' || headBuild.status === 'rejected') {
            const failures = [baseBuild, headBuild].flatMap(build => build.status === 'rejected' ? [build.reason] : []);
            throw new AggregateError(failures, 'Comparison package build failed');
        }
        fs.copyFileSync(baseBuild.value, base, fs.constants.COPYFILE_EXCL);
        fs.copyFileSync(headBuild.value, head, fs.constants.COPYFILE_EXCL);
    } else {
        fs.copyFileSync(buildComparisonPackage(plan.base, join(output, 'base')), base, fs.constants.COPYFILE_EXCL);
        fs.copyFileSync(buildComparisonPackage(plan.head, join(output, 'head')), head, fs.constants.COPYFILE_EXCL);
    }

    const comparison = comparePackages(plan.base, plan.head, base, head);
    const bytes = JSON.stringify(comparison, null, 2) + '\n';
    const comparison_sha256 = hash(bytes);
    fs.writeFileSync(join(output, 'comparison.json'), bytes, { flag: 'wx' });
    fs.writeFileSync(join(output, 'SHA256SUMS'), `${comparison.head_sha256}  head.tgz\n`, { flag: 'wx' });
    plan.comparison_sha256 = comparison_sha256;
    plan.route = comparison.equivalent ? 'maintenance' : 'product';
    return { file: 'head.tgz', comparison_sha256 };
}

/** Stage exactly the compared bytes in the scoped check's private directory. */
export async function stageComparedPackage(
    plan: Pick<ImpactPlan, 'base' | 'head' | 'route' | 'comparison_sha256'>,
    output: string,
    directory?: string,
    artifact?: string,
): Promise<{ file: string; sha256: string }> {
    assert(plan.comparison_sha256, 'Missing package comparison identity');
    const candidate = artifact ?? (directory && join(directory, 'head.tgz'));
    assert(candidate, 'Supply the package comparison directory or its head artifact');
    const siblingReport = join(dirname(candidate), 'comparison.json');
    let report = directory ? join(directory, 'comparison.json') : siblingReport;
    if (artifact && !fs.lstatSync(report, { throwIfNoEntry: false })) report = siblingReport;

    // This reader is only needed after the scoped task has built the workspace.
    const { readBoundedRegularFile } = await import('@fbincon/statusline-platform/regular-file');
    const evidence = readBoundedRegularFile(report, 8 * 1024 * 1024);
    assert(evidence, 'Missing comparison.json from ci:plan --compare');
    assert.equal(hash(evidence), plan.comparison_sha256, 'Package comparison digest differs from the impact plan');
    const comparison = JSON.parse(evidence.toString('utf8')) as PackageComparison;
    assert(comparison?.schema_version === 1 && comparison.kind === 'package-comparison', 'Invalid package comparison');
    assert.equal(comparison.base, plan.base, 'Package comparison base differs from the impact plan');
    assert.equal(comparison.head, plan.head, 'Package comparison head differs from the impact plan');
    assert(Array.isArray(comparison.changed_members) && comparison.changed_members.every(member => typeof member === 'string'),
        'Invalid package comparison members');
    assert.equal(comparison.equivalent, comparison.changed_members.length === 0, 'Invalid package comparison result');
    assert.equal(plan.route, comparison.equivalent ? 'maintenance' : 'product', 'Package comparison route differs from the impact plan');
    for (const digest of [comparison.base_sha256, comparison.head_sha256]) assert.match(digest, /^[a-f0-9]{64}$/u);

    const bytes = readBoundedRegularFile(candidate, 256 * 1024 * 1024);
    assert(bytes?.length, 'Missing head candidate from ci:plan --compare');
    const sha256 = hash(bytes);
    assert.equal(sha256, comparison.head_sha256, 'Candidate digest differs from the package comparison head');
    const file = join(output, 'head.tgz');
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    fs.writeFileSync(join(output, 'SHA256SUMS'), `${sha256}  head.tgz\n`, { flag: 'wx' });
    return { file, sha256 };
}
