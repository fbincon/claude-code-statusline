import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { installedPatterns } from '../diagnostic-worker.js';
import { HISTORY_CASE } from '../../acceptance/installed-plan.js';
import { acceptedTransfer } from '../ci-transfer-trust.js';

const transfer = './.github/actions/transfer-artifact';
const workflow = () => parse(fs.readFileSync('.github/workflows/ci-diagnostics.yml', 'utf8'));
const stepIndex = (steps: any[], match: (step: any) => boolean) => { const i = steps.findIndex(match); assert(i >= 0); return i; };

test('diagnostics plan once before building and consume only the producer’s original inputs', () => {
    const { jobs } = workflow();
    const prepare = jobs.prepare.steps;
    const plan = stepIndex(prepare, step => step.run?.includes('tools/checks/diagnostic-workflow.ts'));
    const install = stepIndex(prepare, step => step.run?.includes('npm ci'));
    const build = stepIndex(prepare, step => step.run?.includes('tools/build/candidate.js'));
    const stage = stepIndex(prepare, step => step.id === 'package');
    const publish = stepIndex(prepare, step => step.id === 'candidate');
    assert(plan < install && install < build && build < stage && stage < publish);
    for (const i of [install, build, stage, publish])
        assert(prepare[i].if.includes("steps.plan.outputs.candidate == 'true'"));
    assert.equal(prepare[0].with.ref, '${{ github.sha }}');
    assert.equal(prepare[0].with['persist-credentials'], false);
    assert.equal(prepare[publish].with.name, 'diagnostic-package-${{ github.run_attempt }}');
    assert.equal(prepare.find((step: any) => step.id === 'historical').if, "steps.plan.outputs.history != 'none'");

    for (const name of ['verify', 'plugin-recovery']) {
        const job = jobs[name];
        assert.equal(job.needs, 'prepare');
        assert.equal(job.steps[0].with.ref, '${{ github.sha }}');
        assert.equal(job.steps[0].with['persist-credentials'], false);
        const downloads = job.steps.filter((step: any) => step.uses === transfer && step.with.operation === 'download');
        const artifacts = name === 'verify' ? ['candidate', 'historical', 'baseline'] : ['candidate'];
        assert.deepEqual(downloads.map((step: any) => [
            step.with['run-id'], step.with['artifact-ids'], step.with['expected-digest'],
        ]), artifacts.map(input => [
            '${{ github.run_id }}', '${{ needs.prepare.outputs.' + input + '_id }}',
            '${{ needs.prepare.outputs.' + input + '_digest }}',
        ]));
        for (const step of downloads) assert(step.with.name.endsWith('-${{ needs.prepare.outputs.producer_attempt }}'));
    }
});

test('the standalone transfer probe preserves both worker and original bytes without dispatching a matrix', () => {
    const w = workflow();
    const producer = w.jobs['artifact-transfer-probe'];
    const reader = w.jobs['artifact-transfer-readback'];
    assert(w.on.workflow_dispatch.inputs.validation.options.includes('artifact-transfer-probe'));
    assert.match(producer.if, /github.event_name == 'workflow_dispatch' && github.ref_type == 'branch'/u);
    assert(producer.if.includes("inputs.validation == 'artifact-transfer-probe'"));
    const validate = stepIndex(producer.steps, step => step.run?.includes('diagnostic-workflow.ts --transfer'));
    assert(validate < stepIndex(producer.steps, step => step.run?.includes('npm ci')));
    assert.equal(reader.needs, 'artifact-transfer-probe');
    assert.equal(reader.if, "needs.artifact-transfer-probe.result == 'success'");
    assert.notEqual(producer['runs-on'], reader['runs-on']);
    assert(!producer.strategy && !reader.strategy && !producer.needs);
    const steps: any[] = [...producer.steps, ...reader.steps];
    const plan = stepIndex(steps, step => step.run?.includes('ci-physical-workflow.ts plan'));
    const fingerprint = stepIndex(steps, step => step.id === 'input');
    const full = stepIndex(steps, step => step.id === 'full');
    const worker = stepIndex(steps, step => step.id === 'worker');
    const light = stepIndex(steps, step => step.id === 'light');
    assert(plan < fingerprint && fingerprint < full && full < worker && worker < light);
    assert.equal(steps[worker].env.ORIGINAL_ID, '${{ steps.full.outputs.artifact-id }}');
    assert.equal(steps[worker].env.ORIGINAL_DIGEST, '${{ steps.full.outputs.artifact-digest }}');
    assert(steps.some(step => step.run?.includes('npm run release:build')));
    assert(steps.some(step => step.run?.includes('worker-input.ts restore')));
    assert.deepEqual(steps.flatMap(step => step.with?.['diagnostic-fault'] ? [step.with['diagnostic-fault']] : []),
        ['upload-lost-ack', 'upload-reset', 'download-reset', 'digest-mismatch', 'forbidden', 'ambiguous', 'persistent-503']);
    for (const step of steps.filter(step => step.with?.operation === 'upload'))
        assert(step.with.name.startsWith('ci-diagnostic-transfer-'));
});

test('a single frozen runtime executes after the development build and uploads its own attempt on failure', () => {
    const { jobs } = workflow();
    const { steps } = jobs.verify;
    const development = stepIndex(steps, step => step.with?.['node-version-file'] === '.node-version');
    const build = stepIndex(steps, step => step.run === 'npm run build');
    const history = stepIndex(steps, step => step.if === "matrix.history != 'none'");
    const runtime = stepIndex(steps, step => step.with?.['node-version'] === '${{ matrix.node }}');
    const run = stepIndex(steps, step => step.run?.includes('tools/checks/diagnostic-worker.js'));
    const upload = stepIndex(steps, step => step.with?.operation === 'upload');
    assert(development < build && build < history && history < runtime && runtime < run && run < upload);
    for (const index of [development, runtime]) assert.equal(steps[index].with.architecture, '${{ matrix.arch }}');
    assert.equal(steps[runtime].if, "matrix.selector != 'dev'");
    assert.equal(steps[run].env.FROZEN_VERSIONS, '${{ needs.prepare.outputs.versions }}');
    assert.equal(steps[run].env.DIAGNOSTIC_TARGET, '${{ toJSON(matrix) }}');
    assert.equal(steps[run].env.PACKAGE_SHA256, '${{ needs.prepare.outputs.sha256 }}');
    assert.equal(installedPatterns.history, '^' + HISTORY_CASE + '$');
    assert(steps[run].run.includes('set -o pipefail'));
    assert(steps[run].run.includes('execution.log'));
    assert.equal(steps[upload].if, 'always()');
    assert.equal(steps[upload].with.name, '${{ matrix.artifact }}-${{ github.run_attempt }}');
    assert.equal(steps[upload].with.path, '${{ runner.temp }}/diagnostic/');
});

test('the frozen transport checker rejects changed code, lock, shared inputs and untracked dependencies', t=>{
    const root=fs.mkdtempSync(join(tmpdir(),'transfer-first-parent-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
    const write=(path:string,value:string)=>{fs.mkdirSync(dirname(join(root,path)),{recursive:true});fs.writeFileSync(join(root,path),value);};
    const git=(...args:string[])=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false',...args],{cwd:root,encoding:'utf8'}).trim();
    const files=['tools/checks/ci-transfer.ts','tools/checks/ci-transfer-policy.ts',...['action.yml','entry.mjs','worker.mjs','package.json','package-lock.json'].map(n=>'.github/actions/transfer-artifact/'+n)];
    git('init','--quiet');git('config','core.autocrlf','false');for(const file of files)write(file,'original\n');git('add','.');git('commit','--quiet','-m','accepted');
    const base=git('rev-parse','HEAD');assert(acceptedTransfer(base,root));
    for(const file of files){write(file,'changed\n');assert.equal(acceptedTransfer(base,root),false);write(file,'original\n');}
    write('.github/actions/transfer-artifact/node_modules/injected/index.js','side effect');assert.equal(acceptedTransfer(base,root),false);
});

test('the actual Action and shared verification sources retain accepted Git bytes with autocrlf enabled', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'transport-autocrlf-')), repo = join(root, 'repository'), checkout = join(root, 'checkout');
    t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
    fs.mkdirSync(join(repo, '.github/actions'), { recursive: true }); fs.mkdirSync(join(repo, 'tools/checks'), { recursive: true });
    fs.cpSync('.github/actions/transfer-artifact', join(repo, '.github/actions/transfer-artifact'), { recursive: true, filter: path => basename(path) !== 'node_modules' });
    for (const file of ['.gitattributes', 'tools/checks/ci-transfer.ts', 'tools/checks/ci-transfer-policy.ts']) fs.copyFileSync(file, join(repo, file));
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '--quiet'); git('add', '.'); git('commit', '--quiet', '-m', 'accepted');
    git('-c', 'core.autocrlf=true', 'clone', '--quiet', '--no-local', repo, checkout);
    assert(acceptedTransfer(git('rev-parse', 'HEAD'), checkout));
});
