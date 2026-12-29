import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { constants, copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { PROTOCOL_VERSION, type Operation, type PackageExecution, type PackageReviewJob, type ResultFor } from '@fbincon/statusline-core/contracts/ui';
import { BackendError, parseResponse, readRetainedExecutionStatus, requestText } from '@fbincon/statusline-core/editor/backend';
import { DEFAULT_HOST } from '@fbincon/statusline-core/config/draft';
import { CONFIG_FILENAME, defaultDisplay, defaultItem } from '@fbincon/statusline-core/config/display';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { FILE_RULES, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { PACKAGE_NAME, VERSION } from '@fbincon/statusline-core/release';
import { mirrorState, newRecord } from '@fbincon/statusline-core/runtime/tasks/model';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { commandFor, detectClaudeVersion } from '@fbincon/statusline-platform/commands';
import { atomicWrite, privateDirectory } from '@fbincon/statusline-platform/files';
import { claimLayoutRoot, initialLayout } from '@fbincon/statusline-platform/layout';
import { copyPackage } from '@fbincon/statusline-platform/package-copy';
import { processAlive, processToken } from '@fbincon/statusline-platform/processes';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { EditorObservations } from '../src/integration/editor-observations.js';
import { ProfileService } from '../src/config/profiles.js';
import { ConfigurationService } from '../src/config/service.js';
import { ConfigurationProtocol } from '../src/ui/protocol.js';
import { installContext } from '../src/integration/install.js';
import { planAgentRowInstall } from '../src/integration/agent-row-route.js';
import { inspectPackage } from '../src/management/inspection.js';
import { reviewFolder, writeReviewRecord } from '../src/management/review-jobs.js';
import { packageHistoryPaths } from '../src/management/store.js';
import { executionFolder, writeExecution } from '../src/management/execution.js';
import { detailService } from '../src/tasks/service.js';
import { allFiles, setup, pythonJson } from './runtime-support.js';

const launch = { executable: process.execPath, args: [fileURLToPath(new URL('../src/entry.js', import.meta.url))] };
const signal = new AbortController().signal;

function request<O extends Operation>(protocol: ConfigurationProtocol, operation: O, payload: unknown = {}): ResultFor<O> {
    const { status, response } = protocol.handle(requestText(operation, payload), () => {});
    return parseResponse(operation, { exitCode: status, stdout: pythonJson(response), stderr: '' });
}

function profileFixture(t: TestContext, version: readonly number[], preference: 'legacy' | 'auto') {
    const { root } = setup(t);
    const installation = installContext(root, launch, version);
    const settings = { statusLine: { type: 'command', command: commandFor(launch, 'render') } };
    const display = defaultDisplay();
    display.subagents.enabled = true;
    const route = planAgentRowInstall(installation, settings, true, { preference }).change;
    assert(route?.desired);
    installation.io.write(route.path, route.desired);
    installation.io.write(join(root, 'settings.json'), Buffer.from(pythonJson(settings)));
    installation.io.write(join(root, CONFIG_FILENAME), Buffer.from(pythonJson(display)));
    return { root, display, context: { configDir: root, launch, hostVersion: () => version } };
}

test('task observation preserves the injected runtime, localized errors and reports larger than 1 MiB', async t => {
    const f = setup(t), turn = newRecord('p', f.context.sample());
    const reader = new EditorObservations({ configDir: f.root, launch, hostVersion: () => null }, f.context);
    t.after(() => reader.close());
    turn.agent_ids = Array.from({ length: 256 }, (_, index) => String(index) + '观'.repeat(850));
    const folder = join(f.context.runtimeRoot, 'turns'), path = join(folder, sha256('s') + '.json');
    mkdirSync(folder, { recursive: true });
    const bytes = pythonJson(mirrorState('s', { schema: 4, session_id: 's', current_prompt_id: 'p',
        turns: [turn], updated_wall_ns: turn.updated_wall_ns as bigint }));
    writeFileSync(path, bytes);
    f.clock(3_000_000_000n);
    const payload = { session_id: 's' };
    const expected = detailService(payload, f.context);
    assert.ok(Buffer.byteLength(JSON.stringify(expected)) > 1024 * 1024);
    const result = await reader.read('task_details', payload, signal);
    assert.deepEqual(result, expected);
    assert.equal(result.elapsed_seconds, 2);
    f.clock(5_000_000_000n);
    assert.equal((await reader.read('task_details', payload, signal)).elapsed_seconds, 4);
    assert.equal(readFileSync(path, 'utf8'), bytes);
    await assert.rejects(reader.read('task_details', { session_id: '' }, signal),
        (error: unknown) => error instanceof BackendError && error.code === 'invalid_request' && error.localization?.key === 'task.error.input');
});

test('private observer rejects writes even over its IPC channel and exits on parent disconnect', { timeout: 15_000 }, async t => {
    const f = setup(t);
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/integration/observation-worker.js', import.meta.url))],
        { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    const exited = once(child, 'exit');
    t.after(async () => { if (child.exitCode === null) child.kill(); await exited; });
    for (const operation of ['set_ui_language', 'source_refresh', 'profiles_apply', 'apply']) {
        const reply = once(child, 'message');
        child.send({ operation, configDir: f.root, launch, payload: { ui_language: 'zh-CN' } });
        assert.equal((await reply)[0].error.code, 'unsupported_operation');
    }
    assert.equal(existsSync(join(f.root, 'statusline-ui.json')), false);
    child.disconnect();
    assert.equal((await exited)[0], 0);
});

test('the worker reads samples, explanations and explicit diagnostics without changing files', async t => {
    const f = setup(t), path = join(f.root, '录入 input.json');
    const display = defaultDisplay();
    display.statusline_language = 'zh-CN';
    const draft = { display, host: DEFAULT_HOST };
    writeFileSync(path, JSON.stringify({ model: { id: 'sample-model', display_name: '固定模型' }, session_id: 'sample-session' }),
        { mode: 0o640 });
    const before = allFiles(f.root), mode = statSync(path).mode;
    let probes = 0;
    const reader = new EditorObservations({ configDir: f.root, launch, hostVersion: () => { probes++; return [2, 1, 353]; } });
    t.after(() => reader.close());
    const query = { draft, width: 73, scenario: 'warning' };
    const candidate = await reader.read('preset', { draft, preset: 'light-readable' });
    assert.equal(candidate.draft.display.theme, 'light');
    const sample = await reader.read('preview', query);
    assert.equal(sample.sample, true);
    assert.equal(sample.scenario, 'warning');
    assert.equal(probes, 0);
    const details = await reader.read('explain', { ...query, scope: 'main' });
    assert.deepEqual(details.preview, sample);
    assert.equal(details.width, 73);
    assert.equal(details.instances.length, display.instances.length);
    assert.equal(details.actual_availability, 'not_observed');
    assert.equal(probes, 1);
    const diagnosis = await reader.read('diagnose_file', { draft, width: 80, path, scope: 'main', include_local: false });
    assert.equal(diagnosis.source, path);
    assert.equal(diagnosis.session_id, 'sample-session');
    assert.equal(diagnosis.sample, false);
    assert.equal(diagnosis.include_local, false);
    assert.equal(diagnosis.width, 80);
    assert(diagnosis.output.length > 0);
    await assert.rejects(reader.read('diagnose_file', { draft, width: 80, path: path + '.missing', scope: 'main' }),
        (error: unknown) => error instanceof BackendError && error.localization?.key === 'diagnose.error.file');
    assert.equal(probes, 1);
    const abandoned = new AbortController();
    const read = reader.read('explain', { ...query, scope: 'main' }, abandoned.signal);
    abandoned.abort();
    await assert.rejects(read, { name: 'AbortError' });
    assert.deepEqual(await reader.read('preview', query), sample);
    assert.deepEqual(allFiles(f.root), before);
    assert.equal(statSync(path).mode, mode);
});

test('a large Unicode profile collection stays intact across the observation channel', async t => {
    const f = setup(t), path = join(f.root, PROFILES_FILENAME);
    const display = defaultDisplay();
    const label = '数据'.repeat(100);
    display.instances = Array.from({ length: 96 }, (_, index) => ({
        id: 'test-item-' + index, type_id: 'text', enabled: false, options: defaultItem(), text: label,
    }));
    const profiles = Array.from({ length: 24 }, (_, index) => ({ id: 'test-profile-' + index, name: '方案 ' + index, display }));
    const bytes = Buffer.from(JSON.stringify({ version: 1, profiles, bindings: [] }));
    assert(bytes.length > 1024 * 1024);
    writeFileSync(path, bytes, { mode: 0o600 });
    const mode = statSync(path).mode;
    const context = { configDir: f.root, launch, hostVersion: () => null };
    const reader = new EditorObservations(context);
    t.after(() => reader.close());
    const recorded = await reader.read('profiles_read', {});
    assert.equal(recorded.revision, new ProfileService(new ConfigurationService(context)).read().revision);
    assert.equal(recorded.profiles.length, profiles.length);
    assert.equal(recorded.profiles.at(-1)?.display.instances.at(-1)?.text, label);
    assert.deepEqual(readFileSync(path), bytes);
    assert.equal(statSync(path).mode, mode);
});

for (const [version, mode] of [[[2, 1, 332], 'legacy'], [[2, 1, 353], 'auto']] as const) {
    test('profile observations use the same writable revision with ' + version.join('.') + ' ' + mode, async t => {
        const { context, display, root } = profileFixture(t, version, mode);
        const frontend = new ConfigurationProtocol(new ConfigurationService(context));
        const original = request(frontend, 'profiles_read');
        const noHost = request(new ConfigurationProtocol(new ConfigurationService({ ...context, hostVersion: () => null })), 'profiles_read');
        assert.notEqual(noHost.revision, original.revision, 'fixture must exercise the host-dependent revision');

        let probes = 0, now = 0;
        const reader = new EditorObservations({ ...context, hostVersion: () => { probes++; return version; } }, undefined, () => now);
        t.after(() => reader.close());
        reader.remember('describe', request(frontend, 'describe'));
        const compare = () => reader.read('profiles_read', {}, signal, undefined, { automatic: true });
        const initial = await compare();
        assert.equal(initial.revision, original.revision);
        const saved = request(frontend, 'profiles_apply', { action: 'save', name: '方案名称', display, expected_revision: initial.revision });
        const refreshed = await compare();
        assert.equal(refreshed.revision, saved.revision);
        assert.equal(probes, 0, 'automatic comparisons can reuse the opening host facts');
        const id = refreshed.profiles[0]!.id;
        const renamed = request(frontend, 'profiles_apply', { action: 'rename', id, name: '新名称', expected_revision: refreshed.revision });
        const profilePath = join(root, PROFILES_FILENAME), committed = readFileSync(profilePath);
        assert.throws(() => request(frontend, 'profiles_apply', { action: 'rename', id, name: '过期', expected_revision: refreshed.revision }),
            { code: 'profile_conflict' });
        assert.deepEqual(readFileSync(profilePath), committed);
        now += 30_000;
        assert.equal((await compare()).revision, renamed.revision);
        assert.equal((await compare()).revision, renamed.revision);
        assert.equal(probes, 1, 'only the expired host snapshot requires another probe');
    });
}

test('explicit profile reads use the current host even when the automatic snapshot has not expired', async t => {
    let version = [2, 1, 332], probes = 0;
    const { context, display } = profileFixture(t, version, 'legacy');
    const frontend = new ConfigurationProtocol(new ConfigurationService({ ...context, hostVersion: () => version }));
    const reader = new EditorObservations({ ...context, hostVersion: () => { probes++; return version; } }, undefined, () => 0);
    t.after(() => reader.close());
    reader.remember('describe', request(frontend, 'describe'));
    const original = request(frontend, 'profiles_read');
    const compare = () => reader.read('profiles_read', {}, signal, undefined, { automatic: true });
    assert.equal((await compare()).revision, original.revision);
    assert.equal(probes, 0);

    version = [2, 1, 353];
    const upgraded = request(frontend, 'profiles_read');
    assert.notEqual(upgraded.revision, original.revision);
    assert.equal((await compare()).revision, original.revision, 'automatic comparisons stay cheap until a foreground read');
    const reread = await reader.read('profiles_read', {}, signal);
    assert.equal(reread.revision, upgraded.revision);
    assert.equal(probes, 1);
    assert.throws(() => request(frontend, 'profiles_apply', { action: 'save', name: '旧修订', display,
        expected_revision: original.revision }), { code: 'profile_conflict' });
    const saved = request(frontend, 'profiles_apply', { action: 'save', name: '新修订', display, expected_revision: reread.revision });
    assert.equal((await compare()).revision, saved.revision);
    assert.equal(probes, 1, 'an explicit read also updates the automatic snapshot');
    assert.equal((await reader.read('profiles_read', {})).revision, saved.revision);
    assert.equal(probes, 2, 'official list loads also probe the current host');
});

async function verifyExecutionObservation(t: TestContext, originalLayout: Layout): Promise<void> {
    const f = setup(t), reader = new EditorObservations({ configDir: f.root, launch, hostVersion: () => null });
    t.after(() => reader.close());
    if (originalLayout === 'current') claimLayoutRoot(f.root, 'current');
    const id = 'execution-1ece9046-169a-431f-93d9-b8440bd17f05';
    const folder = executionFolder(f.root, id), runner = join(folder, 'runner');
    const entry = join(runner, 'bin', 'claude-statusline.js'), trace = join(f.root, 'requests');
    const legacyRunner = join(f.root, 'use-previous-protocol'), legacyTrace = join(f.root, 'previous-protocol-requests');
    mkdirSync(dirname(entry), { recursive: true });
    const control = { executable: process.execPath, args: [entry], config_dir: f.root };
    const execution: PackageExecution = { version: 1, id, transaction_id: null,
        action: 'update', prefix: f.root, state: 'running', stage: 'queued', started_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        finished_at: null, error: null, running: null, results: { package: false, integration: false, configuration: null }, control };
    const snapshot = join(f.root, 'fixture-execution.json'), reviewSnapshot = join(f.root, 'fixture-review.json'), marker = join(f.root, 'unsafe-marker');
    writeFileSync(snapshot, JSON.stringify(execution));
    writeFileSync(entry, [
        "const { appendFileSync, existsSync, writeFileSync, readFileSync } = require('node:fs');",
        'const request = JSON.parse(readFileSync(0, "utf8"));',
        'writeFileSync(' + JSON.stringify(trace) + ', JSON.stringify({request, node:process.execPath, args:process.argv.slice(2)}));',
        'const legacy = existsSync(' + JSON.stringify(legacyRunner) + ');',
        'const protocol_version = legacy ? 36 : ' + PROTOCOL_VERSION + ';',
        'if (legacy) appendFileSync(' + JSON.stringify(legacyTrace) + ', JSON.stringify(request) + "\\n");',
        'if (request.protocol_version !== protocol_version) {',
        '  console.log(JSON.stringify({ protocol_version, error: { code: "unsupported_protocol", message: "Expected " + protocol_version } }));',
        '  process.exitCode = 2;',
        '} else {',
        '  const file = request.operation.startsWith("package_review_") ? ' + JSON.stringify(reviewSnapshot) + ' : ' + JSON.stringify(snapshot) + ';',
        '  const result = JSON.parse(readFileSync(file, "utf8"));',
        '  console.log(JSON.stringify({ protocol_version, result }));',
        '}',
    ].join('\n'));
    writeFileSync(join(runner, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version: VERSION, bin: { 'claude-statusline': 'bin/claude-statusline.js' } }));
    const files: Record<string, string> = { 'bin/claude-statusline.js': sha256(readFileSync(entry)) };
    for (const file of ['node_modules/@fbincon/statusline-cli/dist/src/entry.js', 'node_modules/@fbincon/statusline-core/dist/src/release.js']) {
        mkdirSync(dirname(join(runner, file)), { recursive: true });
        writeFileSync(join(runner, file), '// test');
        files[file] = sha256('// test');
    }
    writeFileSync(join(runner, 'candidate.json'), JSON.stringify({ name: PACKAGE_NAME, version: VERSION, application_version: VERSION, files }));
    const persist = (value: PackageExecution) => writeExecution({
        schema_version: 1, owner: 'viewer-observation-test', configDir: f.root, origin: launch.args[0]!,
        pid: null, token: null, value,
        request: { action: 'update', prefix: f.root, expected_revision: 'a'.repeat(64), target: VERSION,
            channel: null, backup_id: null, expected_integrity: null },
        review: { action: 'update', current: VERSION, target: VERSION, prefix: f.root, entry, config_dir: f.root,
            channel: null, registry: null, integrity: null, node_engine: null, host: null, artifact_verified: true,
            compatible: true, reasons: [], configuration_conflicts: [], backup_id: null, files: [] },
    });
    const payload = { id: execution.id };
    await assert.rejects(reader.read('package_execute_status', payload, signal, control), { code: 'identity' });
    const redirected = { ...control, args: [join(f.root, 'other.js')] };
    reader.remember('package_execute_start', { ...execution, control: redirected });
    await assert.rejects(reader.read('package_execute_status', payload, signal, redirected), { code: 'identity' });
    reader.remember('package_execute_start', execution);
    await assert.rejects(reader.read('package_execute_status', payload, signal, control), { code: 'identity' });
    persist(execution);
    if (originalLayout === 'legacy') claimLayoutRoot(f.root, 'current');
    else atomicWrite(join(f.root, FILE_RULES.layout.path), JSON.stringify(initialLayout('legacy')) + '\n');
    assert.equal(executionFolder(f.root, id), folder);
    const opposite = packageHistoryPaths(f.root, 'executions', id).find(path => path !== folder)!;
    const copied = { ...control, args: [join(opposite, 'runner', 'bin', 'claude-statusline.js')] };
    reader.remember('package_execute_start', { ...execution, control: copied });
    await assert.rejects(reader.read('package_execute_status', payload, signal, copied), { code: 'identity' });
    reader.remember('package_execute_start', execution);
    privateDirectory(dirname(opposite));
    copyPackage(folder, opposite);
    await assert.rejects(reader.read('package_execute_status', payload, signal, control), { code: 'identity' });
    removeTree(opposite);
    assert.equal(existsSync(opposite), false);
    await assert.rejects(reader.read('package_execute_status', { id: 'other' }, signal, control), { code: 'identity' });
    await assert.rejects(reader.read('package_execute_status', payload, signal, { ...control, args: ['other'] }), { code: 'identity' });
    await assert.rejects(reader.read('sources_read', {}, signal, control), { code: 'unsupported_operation' });
    assert.equal(existsSync(trace), false);
    const state = await reader.read('package_execute_status', payload, signal, control);
    assert.deepEqual(state, execution);
    assert.deepEqual(JSON.parse(readFileSync(trace, 'utf8')), {
        request: { protocol_version: PROTOCOL_VERSION, operation: 'package_execute_status', payload },
        node: process.execPath,
        args: ['ui', '--config-dir', f.root],
    });
    const reviewRequest = { action: 'check', prefix: f.root, expected_revision: 'a'.repeat(64), target: null,
        channel: 'latest', backup_id: null, expected_integrity: null } as const;
    const job: PackageReviewJob = { version: 1, id: 'review-' + randomUUID(), owner: 'viewer-observation-test',
        request: reviewRequest, state: 'running', started_at: new Date().toISOString(), finished_at: null, review: null, error: null };
    const original = { ...job, id: 'review-' + randomUUID() };
    const originalFolder = reviewFolder(original.id);
    privateDirectory(originalFolder);
    t.after(() => removeTree(originalFolder));
    writeReviewRecord({ configDir: f.root, origin: launch.args[0]!, pid: null, token: null, job: original });
    reader.remember('package_review_start', original);
    const beforeReview = readFileSync(trace, 'utf8');
    assert.deepEqual(await reader.read('package_review_status', { id: original.id, owner: original.owner }, signal, control), original);
    assert.equal(readFileSync(trace, 'utf8'), beforeReview, 'a review from before handoff stays on the original backend');

    const reviewPayload = { id: job.id, owner: job.owner };
    await assert.rejects(reader.read('package_review_status', reviewPayload, signal, control), { code: 'identity' });
    const completed: PackageExecution = { ...execution, state: 'complete', stage: 'complete', running: false,
        results: { package: true, integration: true, configuration: null }, finished_at: new Date().toISOString() };
    writeFileSync(snapshot, JSON.stringify({ ...completed, control: copied }));
    await assert.rejects(reader.read('package_execute_status', payload, signal, control), { code: 'identity' });
    persist(completed);
    writeFileSync(snapshot, JSON.stringify(completed));
    assert.deepEqual(await reader.read('package_execute_status', payload, signal, control), completed);
    writeFileSync(reviewSnapshot, JSON.stringify(job));
    assert.deepEqual(await reader.control(control, 'package_review_start', { request: reviewRequest, owner: job.owner }), job);
    const started = readFileSync(trace, 'utf8');
    await assert.rejects(reader.read('package_review_status', { ...reviewPayload, owner: 'viewer-wrong' }, signal, control), { code: 'identity' });
    assert.equal(readFileSync(trace, 'utf8'), started);
    assert.deepEqual(await reader.read('package_review_status', reviewPayload, signal, control), job);
    assert.deepEqual(JSON.parse(readFileSync(trace, 'utf8')).request,
        { protocol_version: PROTOCOL_VERSION, operation: 'package_review_status', payload: reviewPayload });
    writeFileSync(reviewSnapshot, JSON.stringify({ ...job, request: { ...reviewRequest, channel: 'beta' } }));
    await assert.rejects(reader.read('package_review_status', reviewPayload, signal, control), { code: 'identity' });

    const copy = join(f.root, 'previous-node' + (process.platform === 'win32' ? '.exe' : ''));
    copyFileSync(process.execPath, copy, constants.COPYFILE_FICLONE);
    const unknown = join(f.root, 'unverified-node');
    writeFileSync(unknown, '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "executed");', { mode: 0o700 });
    for (const executable of [copy, unknown]) {
        const previous = { ...control, executable };
        const stored = { ...execution, control: previous };
        writeFileSync(snapshot, JSON.stringify(stored));
        reader.remember('package_execute_start', stored);
        await assert.rejects(reader.read('package_execute_status', payload, signal, previous), { code: 'identity' });
        persist(stored);
        assert.deepEqual(await reader.read('package_execute_status', payload, signal, previous), stored);
        assert.deepEqual(await reader.control(previous, 'package_execute_detach', { ...payload, owner: 'test' }), stored);
        assert.equal(JSON.parse(readFileSync(trace, 'utf8')).node, process.execPath);
        assert.equal(existsSync(marker), false);
    }
    persist(execution);
    writeFileSync(snapshot, JSON.stringify(execution));
    reader.remember('package_execute_start', execution);
    writeFileSync(legacyRunner, '');
    assert.deepEqual(await reader.read('package_execute_status', payload, signal, control), execution);
    await assert.rejects(reader.control(control, 'package_execute_detach', { ...payload, owner: 'test' }), { code: 'protocol_mismatch' });
    assert.deepEqual(readFileSync(legacyTrace, 'utf8').trim().split('\n').map(line => JSON.parse(line)), [
        { protocol_version: PROTOCOL_VERSION, operation: 'package_execute_status', payload },
        { protocol_version: 36, operation: 'package_execute_status', payload },
        { protocol_version: PROTOCOL_VERSION, operation: 'package_execute_detach', payload: { ...payload, owner: 'test' } },
    ]);
    const ordinary = new ConfigurationProtocol(new ConfigurationService({ configDir: f.root, launch, hostVersion: () => null }));
    const rejected = ordinary.handle(JSON.stringify({ protocol_version: 36, operation: 'package_execute_status', payload }));
    assert.equal(rejected.status, 2);
    assert.equal((rejected.response as { error: { code: string } }).error.code, 'unsupported_protocol');
    writeFileSync(entry, 'throw new Error("mismatched retained bytes")');
    reader.remember('package_execute_start', execution);
    await assert.rejects(reader.read('package_execute_status', payload, signal, control), { code: 'identity' });
}

for (const layout of ['legacy', 'current'] as const)
    test('execution observation keeps the acquired ' + layout + ' control and only negotiates a progress read',
        t => verifyExecutionObservation(t, layout));

test('a retained progress read only negotiates after an explicit previous protocol refusal', async () => {
    const refusal = { protocol_version: 36, error: { code: 'unsupported_protocol', message: 'Expected 36' } };
    let verified = 0, requested = 0;
    for (const output of [
        { exitCode: 0, stdout: JSON.stringify({ protocol_version: 36, result: {} }) },
        { exitCode: 1, stdout: JSON.stringify(refusal) },
        { exitCode: 2, stdout: JSON.stringify({ ...refusal, protocol_version: 35 }) },
        { exitCode: 2, stdout: JSON.stringify({ ...refusal, result: {} }) },
        { exitCode: 2, stdout: JSON.stringify(refusal), isStdoutTruncated: true },
    ]) {
        await assert.rejects(readRetainedExecutionStatus({ id: 'unused' }, async () => {
            requested++;
            return { ...output, stderr: '' };
        }, async () => { verified++; }), BackendError);
    }
    assert.equal(requested, 5);
    assert.equal(verified, 0);
    await assert.rejects(readRetainedExecutionStatus({ id: 'unused' }, async () => {
        requested++;
        return { exitCode: 2, stdout: JSON.stringify(refusal), stderr: '' };
    }, async () => { verified++; throw new BackendError('identity', 'The retained entry changed'); }), { code: 'identity' });
    assert.equal(requested, 6);
    assert.equal(verified, 1);
});

test('unrelated reads need no host process and closing a completed-review observation reaps its version probe', { timeout: 30_000 }, async t => {
    const f = setup(t);
    const bin = join(f.root, 'bin'), marker = join(f.root, 'probe-pid');
    const closingMarker = join(f.root, 'closing'), survived = join(f.root, 'probe-still-running');
    mkdirSync(bin);
    const windows = process.platform === 'win32';
    // Match the supported npm layout for Windows shims, and an ordinary executable on POSIX.
    const packageRoot = join(bin, 'node_modules', '@anthropic-ai', 'claude-code');
    const cli = windows ? join(packageRoot, 'cli.cjs') : join(bin, 'claude');
    if (windows) {
        mkdirSync(packageRoot, { recursive: true });
        writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ bin: { claude: 'cli.cjs' } }));
        writeFileSync(join(bin, 'claude.cmd'), '@echo off\r\n');
    }
    writeFileSync(cli, [
        '#!/usr/bin/env node',
        'const fs = require("node:fs");',
        'const marker = ' + JSON.stringify(marker) + ';',
        'fs.writeFileSync(marker + ".tmp", String(process.pid));',
        'fs.renameSync(marker + ".tmp", marker);',
        'const check = setInterval(() => {',
        '  if (!fs.existsSync(' + JSON.stringify(closingMarker) + ')) return;',
        '  clearInterval(check);',
        '  setTimeout(() => fs.writeFileSync(' + JSON.stringify(survived) + ', "still running"), 1000);',
        '}, 20);',
        'setTimeout(() => clearInterval(check), 20000);',
    ].join('\n'), { mode: 0o755 });
    const oldPath = process.env.PATH;
    process.env.PATH = [bin, dirname(process.execPath), oldPath].join(delimiter);
    t.after(() => { if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath; });

    const id = 'review-' + randomUUID(), owner = 'viewer-observation-test', folder = reviewFolder(id);
    const context = { configDir: f.root, origin: launch.args[0]!, hostVersion: () => [2, 1, 330] };
    const revision = inspectPackage(context, f.root).revision;
    privateDirectory(folder);
    t.after(() => removeTree(folder));
    writeReviewRecord({ configDir: f.root, origin: context.origin, pid: null, token: null, job: {
        version: 1, id, owner, state: 'complete', started_at: new Date().toISOString(), finished_at: new Date().toISOString(),
        request: { action: 'check', prefix: f.root, expected_revision: revision, target: null, channel: 'latest', backup_id: null, expected_integrity: null },
        review: null, error: null,
    } });
    const configuration = { configDir: f.root, launch, hostVersion: detectClaudeVersion };
    const reader = new EditorObservations(configuration);
    t.after(() => reader.close());
    assert.equal((await reader.read('read_ui_preferences', {}, signal)).ui_language, 'en');
    assert.equal(existsSync(marker), false);
    const read = reader.read('package_review_status', { id, owner }, signal);
    const cancelled = assert.rejects(read, { name: 'AbortError' });
    const deadline = Date.now() + 9000;
    while (!existsSync(marker) && Date.now() < deadline) await delay(10);
    const pid = Number(readFileSync(marker, 'utf8')), token = processToken(pid);
    assert.ok(token);
    writeFileSync(closingMarker, 'close');
    // A Windows Job terminates its members asynchronously when the supervisor
    // closes. Confirm the original process exits before the normal 5-second
    // probe timeout, even if close() itself accidentally waits for that timeout.
    const exitDeadline = performance.now() + 2500;
    const closing = reader.close();
    let alive = processAlive(pid, token);
    while (alive !== false && performance.now() < exitDeadline) {
        await delay(20);
        alive = processAlive(pid, token);
    }
    await Promise.all([closing, cancelled]);
    assert.equal(alive, false, 'the cancelled host probe must exit within 2.5 seconds');
    assert.equal(existsSync(survived), false, 'the host probe kept running after cancellation');
    writeFileSync(cli, '#!/usr/bin/env node\nconsole.log("2.1.330");');
    const next = new EditorObservations(configuration);
    t.after(() => next.close());
    assert.equal((await next.read('package_review_status', { id, owner }, signal)).state, 'complete');
});
