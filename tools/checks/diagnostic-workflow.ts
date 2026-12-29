/** Branch dispatch entry. Plan before installing dependencies or preparing artifacts. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { diagnosticPlan, freezeTargets, PERFORMANCE_BASE, type DiagnosticRequest } from './diagnostic-plan.ts';
import { readRuntimeIndex, runtimeInputs } from './runtime-inputs.ts';

interface DispatchInputs extends DiagnosticRequest {
    validation: string;
    language_input?: string;
}

export function branchInputs(env: NodeJS.ProcessEnv): DispatchInputs {
    assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
    assert.equal(env.GITHUB_REF_TYPE, 'branch');
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH!, 'utf8'));
    assert.equal(event.repository.full_name, env.GITHUB_REPOSITORY);
    assert.match(env.GITHUB_SHA!, /^[a-f0-9]{40}$/u);
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), env.GITHUB_SHA);
    return event.inputs;
}

export function validateTransfer(inputs: DispatchInputs) {
    assert.equal(inputs.validation, 'artifact-transfer-probe');
    assert(!inputs.targets && !inputs.language_input,
        'Run the transfer probe separately from targeted diagnostics');
}

export async function dispatchPlan(inputs: DispatchInputs, development: string, readIndex = readRuntimeIndex) {
    assert(!inputs.language_input, 'Use the original harness for historical language comparisons');
    const recovery = inputs.validation === 'plugin-recovery';
    assert(recovery || inputs.validation === 'targeted', 'Select targeted diagnostics or plugin recovery');
    const plan = diagnosticPlan({ ...inputs, targets: inputs.targets ?? '' });
    assert(!recovery || !plan.targets.length, 'Run plugin recovery separately from targeted diagnostics');
    const moving = plan.targets.some(target => target.selector.endsWith('.x'));
    const index = moving ? await readIndex() : null;
    const versions = index ? runtimeInputs(index.rows, development).versions : {};
    const include = freezeTargets(plan, development, versions);
    return {
        matrix: { include },
        candidate: recovery || plan.candidate,
        baseline: plan.baseline,
        history: plan.history,
        index_sha256: index?.index_sha256 ?? '',
        versions,
    };
}

async function prepare(inputs: DispatchInputs) {
    const development = readFileSync('.node-version', 'utf8').trim();
    assert.equal(development, process.versions.node);
    const plan = await dispatchPlan(inputs, development);
    const attempt = Number(process.env.GITHUB_RUN_ATTEMPT);
    assert(Number.isSafeInteger(attempt) && attempt > 0);
    const outputs = {
        ...plan, matrix: JSON.stringify(plan.matrix), versions: JSON.stringify(plan.versions),
        baseline_commit: PERFORMANCE_BASE, producer_attempt: attempt,
        count: plan.matrix.include.length,
    };
    for (const [key, value] of Object.entries(outputs))
        appendFileSync(process.env.GITHUB_OUTPUT!, key + '=' + value + '\n');

    const summary = [
        '## Manual diagnostics', '',
        'Source ' + process.env.GITHUB_SHA + ' · preparation attempt ' + attempt,
        '', 'Results apply only to these selections. They cannot promote a release.', '',
        '| Target | Node | Process / host | Package | History |',
        '| --- | --- | --- | --- | --- |',
        ...plan.matrix.include.map(row => '| ' + [row.id, row.node, row.arch + ' / ' + row.host_arch,
            row.package ? 'yes' : 'no', row.history].join(' | ') + ' |'),
    ];
    if (inputs.validation === 'plugin-recovery')
        summary.push('| plugin-recovery / windows-2025 | ' + development + ' | x64 / x64 | yes | 3.16.3 and 3.16.4 |');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY!, summary.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const inputs = branchInputs(process.env);
    if (process.argv[2] === '--transfer') validateTransfer(inputs);
    else await prepare(inputs);
}
