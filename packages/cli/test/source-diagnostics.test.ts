import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_VERSION, type DescribeResult, type ReadResult, type SourceContext, type SourceDefinition,
    type SourceInspection } from '@fbincon/statusline-core/contracts/ui';
import { Editor } from '@fbincon/statusline-core/editor/draft';
import { openSources, performSourceAction, sourcesView, type SourceBackend } from '@fbincon/statusline-core/editor/source-manager';
import { sourceReason } from '@fbincon/statusline-core/editor/source-summary';
import { isSourceResult } from '@fbincon/statusline-core/editor/source-validation';
import { emptyObservation } from '@fbincon/statusline-core/extensions/model';
import { t as translate, type Language } from '@fbincon/statusline-core/i18n/messages';
import { GitInvocation } from '@fbincon/statusline-platform/git';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { rolePath } from '../src/config/layout.js';
import { ConfigurationService } from '../src/config/service.js';
import { createStorage } from '../src/config/storage.js';
import { install, installContext } from '../src/integration/install.js';
import { installationReviewMessages } from '../src/integration/install-review.js';
import { RUNTIME } from '../src/integration/model.js';
import { AutomaticRefresh } from '../src/sources/automatic.js';
import { contextFor } from '../src/sources/context.js';
import { SourceObservations } from '../src/sources/observations.js';
import { SourceService } from '../src/sources/service.js';
import { ConfigurationProtocol } from '../src/ui/protocol.js';
import { invoke } from './final-cli-support.js';

function snapshot(directory: string): unknown {
    return readdirSync(directory).sort().map(name => {
        const path = join(directory, name), stat = lstatSync(path);
        return [name, stat.mode, stat.isDirectory() ? snapshot(path) : readFileSync(path)];
    });
}

function fixture(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'source 诊断 & ')));
    t.after(() => { removeTree(root); assert.equal(existsSync(root), false); });
    const project = join(root, 'project'), otherProject = join(root, 'other project'), configDir = join(root, 'Claude');
    for (const directory of [project, otherProject]) mkdirSync(directory);
    const launch = { executable: process.execPath, args: [fileURLToPath(new URL('../src/entry.js', import.meta.url))] };
    const version = [2, 1, 332], io = createStorage();
    const configuration = new ConfigurationService({ configDir, launch, hostVersion: () => version }, io);
    let time = Date.now(), launches = 0;
    const now = () => time;
    const service = new SourceService(configuration, now, () => { launches++; });
    const change = (id: string, action: string, fields: Record<string, unknown> = {}) =>
        service.mutate({ action, id, expected_revision: service.read().revision, ...fields });
    const approve = (id: string, automatic = false) =>
        change(id, automatic ? 'auto-on' : 'enable', { review_revision: service.review(id).review_revision });
    const environment = { configDir, launch, hostVersion: () => version };
    const diagnose = (id: string, flags: string[] = [], language: Language = 'en') =>
        invoke(['--language', language, 'source', '--config-dir', configDir, 'diagnose', id, ...flags], environment);
    return { root, project, otherProject, configDir, launch, version, io, environment, now, service, change, approve, diagnose,
        launches: () => launches, advance: (milliseconds: number) => { time += milliseconds; } };
}

function commandDefinition(f: ReturnType<typeof fixture>, scope: SourceDefinition['scope']) {
    return {
        name: 'Private source name', kind: 'command', ttl_seconds: 300, scope,
        settings: { executable: process.execPath, args: ['private argument'], cwd: f.project,
            input: { session: 'session' }, output: 'text', timeout_ms: 5000 },
    };
}

test('source diagnosis resolves project scope before checking for a missing session', async t => {
    const f = fixture(t), id = 'project-meter', session = 'reviewed-session';
    f.change(id, 'add', { source: commandDefinition(f, { project: f.project, session, agent: null }) });
    f.approve(id);
    const matching = contextFor(f.project), different = contextFor(f.otherProject);
    assert.equal(f.service.inspect(id, matching).automatic.state, 'off', 'Source permission alone leaves automatic refresh off');
    f.approve(id, true);
    const before = snapshot(f.root);

    const cases: ReadonlyArray<readonly [SourceContext, string, string, string]> = [
        [different, 'paused', 'scope', 'scope'],
        [matching, 'waiting', 'no_session', 'no_session'],
        [{ ...matching, session: 'different-session' }, 'paused', 'scope', 'scope'],
        [{ ...matching, session }, 'waiting', 'no_session', 'not_refreshed'],
    ];
    for (const [context, state, reason, viewReason] of cases) {
        const flags = ['--project', context.project!, ...(context.session ? ['--session', context.session] : [])];
        const { status, stdout, stderr } = await f.diagnose(id, [...flags, '--json']);
        assert.equal(status, 0, stderr);
        assert.equal(stderr, '');
        const report = JSON.parse(stdout) as SourceInspection;
        assert(isSourceResult('source_inspect', report));
        assert.equal(report.automatic.state, state);
        assert.equal(report.automatic.reason, reason);
        assert.equal(report.automatic.last_attempt, null);
        assert.equal(report.view.value, null);
        assert.equal(report.view.reason, viewReason);
        assert.deepEqual(report.jobs, []);
    }

    const message = await f.diagnose(id, ['--project', f.otherProject], 'zh-CN');
    assert.equal(message.status, 0, message.stderr);
    assert(message.stdout.includes(sourceReason('scope', 'zh-CN')));
    for (const key of ['permission_saved', 'automatic_permission_saved', 'summary_no_attempt', 'runtime_required'])
        assert(message.stdout.includes(translate('sources.' + key, 'zh-CN')), message.stdout);

    const protocol = new ConfigurationProtocol(f.service.configuration);
    const request = (operation: string) => protocol.dispatch({ protocol_version: PROTOCOL_VERSION, operation, payload: {} });
    for (const surface of ['native', 'terminal'] as const) {
        const editor = new Editor(request('describe') as DescribeResult, request('read') as ReadResult, surface);
        openSources(editor);
        const view = editor.sources!;
        Object.assign(view, { page: 'actions', selected: id, library: f.service.read() });
        const calls: string[] = [];
        const backend = { request(operation: string, payload: unknown) {
            calls.push(operation);
            return protocol.dispatch({ protocol_version: PROTOCOL_VERSION, operation, payload });
        } } as SourceBackend;
        const screen = () => sourcesView(editor, 'en', 120, 30).map(line => line.text).join('\n');
        for (const [context, state, reason, viewReason] of cases) {
            calls.length = 0;
            view.context = context;
            view.effect = 'diagnose';
            await performSourceAction(editor, backend);
            assert.deepEqual(calls, ['source_context', 'source_inspect']);
            assert.deepEqual(view.observation?.context, context);
            assert.equal(view.inspection?.view.reason, viewReason);
            assert.equal(view.inspection?.automatic.state, state);
            assert.equal(view.inspection?.automatic.reason, reason);
            assert(screen().includes(sourceReason(reason, 'en')));
        }
        for (const key of ['permission_saved', 'automatic_permission_saved', 'runtime_required'])
            assert(screen().includes(translate('sources.' + key)), screen());
        view.page = 'auto-review';
        view.review = f.service.review(id);
        assert(screen().includes(translate('sources.runtime_required')));
    }

    const installation = installContext(f.configDir, f.launch, f.version, f.io, () => assert.fail('Dry run invoked the host'));
    const plan = install(installation, { dryRun: true, native: false, external: false, nativeTiming: false, liveMetrics: false });
    assert.equal(plan.review.plugins.find(plugin => plugin.plugin === RUNTIME.plugin)?.requested, true);
    assert(installationReviewMessages(plan, f.launch, true).some(message => message.key === 'sources.runtime_required'));
    assert.equal(f.launches(), 0);
    assert.deepEqual(snapshot(f.root), before);
});

test('both editors keep an explicit refresh in its reviewed context', async t => {
    const f = fixture(t), id = 'reviewed-meter';
    f.change(id, 'add', { source: commandDefinition(f, { project: f.project, session: null, agent: null }) });
    f.approve(id);
    const protocol = new ConfigurationProtocol(f.service.configuration);
    const request = (operation: string, payload: unknown = {}) =>
        protocol.dispatch({ protocol_version: PROTOCOL_VERSION, operation, payload });

    for (const surface of ['native', 'terminal'] as const) {
        const active = contextFor(f.otherProject, surface === 'native' ? 'host-session-in-other-project' : null);
        const editor = new Editor(request('describe') as DescribeResult, request('read') as ReadResult, surface);
        let contextReads = 0;
        const backend = { request(operation: string, payload: unknown) {
            if (operation === 'source_context') {
                contextReads++;
                const context = payload as SourceContext;
                // The native adapter supplies its host session for requests
                // that leave the session unspecified.
                return request(operation, { ...context, session: context.session ?? active.session });
            }
            if (operation === 'source_refresh') {
                const start = payload as { id: string; context: SourceContext; owner: string };
                return f.service.start(start.id, start.context, start.owner);
            }
            return request(operation, payload);
        } } as SourceBackend;
        openSources(editor);
        const view = editor.sources!;
        Object.assign(view, { page: 'actions', effect: 'refresh', selected: id, library: f.service.read(), context: active });
        await performSourceAction(editor, backend);
        const job = view.observation?.job;
        assert(job, 'The explicitly requested refresh was started');
        const reviewed = contextFor(f.project);
        assert.deepEqual(job.context, reviewed);
        assert.deepEqual(view.observation?.context, reviewed);
        assert.equal(contextReads, 1);
        view.effect = 'diagnose';
        await performSourceAction(editor, backend);
        assert.equal(view.observation?.job?.id, job.id);
        assert.deepEqual(view.observation?.context, reviewed, 'Tracking a selected job keeps its verified context');
        assert.equal(contextReads, 1, 'Tracking uses the pinned context without a new checkout probe');
        assert.equal(view.inspection?.view.reason, 'not_refreshed');
        const screen = sourcesView(editor, 'en', 120, 30).map(line => line.text).join('\n');
        assert(screen.includes(translate('sources.outside_editor_project')));
        assert.equal(f.service.release(job.id, view.owner).reason, 'no_consumers');
        f.advance(1000);
    }
    assert.equal(f.launches(), 2);
});

test('source library resolves the active checkout beneath a profile binding root', async t => {
    const f = fixture(t);
    const protocol = new ConfigurationProtocol(f.service.configuration);
    const request = (operation: string, payload: unknown = {}) =>
        protocol.dispatch({ protocol_version: PROTOCOL_VERSION, operation, payload });
    const current = request('read', { target: { kind: 'project', path: f.otherProject }, active_project: f.project }) as ReadResult;
    assert(current.configuration && current.target_summary?.project);
    const edited = { ...current.configuration, project_root: f.root };
    const active = { ...current.target_summary, project: { ...current.target_summary.project, project_root: f.root } };
    for (const [summary, expected] of [[active, f.project], [undefined, f.otherProject]] as const) {
        const editor = new Editor(request('describe') as DescribeResult,
            { ...current, configuration: edited, target_summary: summary });
        const backend = { request(operation: string, payload: unknown) {
            // Opening the library pins draft bindings. This fixture exercises
            // source context selection and leaves the pin service unmodified.
            if (operation === 'source_draft') return { revision: 'pins' };
            return request(operation, payload);
        } } as SourceBackend;
        openSources(editor);
        await performSourceAction(editor, backend);
        assert.equal(editor.sources?.context?.project, expected);
    }
});

test('source diagnosis separates an ended refresh, a missing JSON value and an observed zero', async t => {
    const f = fixture(t), id = 'local-meter', path = join(f.project, 'measurement.json');
    f.change(id, 'add', { source: { name: 'Meter', kind: 'json', ttl_seconds: 60,
        scope: { project: null, session: null, agent: null }, settings: { path, unit: 'items' } } });
    const context = contextFor(f.project);
    assert.equal(f.service.inspect(id, context).view.state, 'disabled');
    f.approve(id);
    const observed_at = new Date(f.now()).toISOString();
    for (const value of [undefined, 0] as const) {
        f.advance(1000);
        writeFileSync(path, JSON.stringify({ observed_at, value }), { mode: 0o600 });
        const job = f.service.start(id, context, 'reader');
        await f.service.work(job.id);
        const before = snapshot(f.root);
        const flags = ['--project', f.project];
        const { status, stdout, stderr } = await f.diagnose(id, [...flags, '--json']);
        assert.equal(status, 0, stderr);
        assert.equal(stderr, '');
        const report = JSON.parse(stdout) as SourceInspection;
        assert.equal(report.view.value, value ?? null);
        assert.equal(report.view.state, value === undefined ? 'missing' : 'valid');
        assert.equal(report.jobs[0]?.state, 'completed');
        const text = await f.diagnose(id, flags);
        assert.equal(text.status, 0, text.stderr);
        assert(text.stdout.includes('Refresh completed'), text.stdout);
        assert(text.stdout.includes('Refresh attempt'), text.stdout);
        assert(text.stdout.includes(value === undefined ? 'No new value' : 'Value 0 items'), text.stdout);
        assert.equal(text.stdout.includes('Saved observation from Local JSON file'), value === 0);
        assert.deepEqual(snapshot(f.root), before);
    }
});

test('shareable source diagnosis projects allowlisted evidence on success and failure', async t => {
    const f = fixture(t), id = 'private-source';
    f.change(id, 'add', { source: commandDefinition(f, { project: f.project, session: null, agent: null }) });
    f.approve(id);
    f.approve(id, true);
    const privateSession = 'private-session', context = contextFor(f.project, privateSession);
    const source = f.service.source(id), job = f.service.start(id, context, 'private-owner');
    const observed_at = new Date(f.now()).toISOString();
    const observation = { ...emptyObservation(source, job.context, 'private observation reason', 'valid'),
        observed_at, value: 'private value' };
    new SourceObservations(f.configDir, f.now).publish(source, job.context, observation);
    writeFileSync(join(rolePath(f.configDir, 'source-jobs'), job.id + '.json'), JSON.stringify({
        ...job, state: 'completed', reason: 'private job reason',
        result: { finished_at: observed_at, duration_ms: 5, exit_code: 0, reason: 'completed', summary: 'private process output' },
    }));
    // Fill the bounded history with newer records for other sessions.
    f.advance(1000);
    const unrelated = f.service.start(id, { ...context, session: 'private-other-session' }, 'another-owner');
    const cancelled = f.service.cancel(unrelated.id);
    for (let i = 0; i < 16; i++) {
        const id = 'private-other-job-' + i;
        writeFileSync(join(rolePath(f.configDir, 'source-jobs'), id + '.json'), JSON.stringify({ ...cancelled, id }), { mode: 0o600 });
    }

    const flags = ['--project', f.project, '--session', privateSession];
    const before = snapshot(f.root);
    const raw = await f.diagnose(id, [...flags, '--json']);
    assert.equal(raw.status, 0, raw.stderr);
    assert(raw.stdout.includes('private value') && raw.stdout.includes('private process output'), raw.stdout);
    const local = await f.diagnose(id, flags);
    const localSelection = local.stdout.split('Other refresh records')[0]!;
    assert(localSelection.includes(job.id));
    assert(!localSelection.includes(unrelated.id));
    for (const additional of [[], ['--json']]) {
        const result = await f.diagnose(id, [...flags, '--redact', ...additional]);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, '');
        for (const token of ['private', 'another-owner', f.root, process.execPath, job.id, unrelated.id, observed_at])
            assert(!result.stdout.includes(token), result.stdout);
        const report = JSON.parse(result.stdout);
        assert.equal(report.redacted, true);
        assert.deepEqual(report.source, { kind: 'command', authorized: true });
        assert.equal(report.automatic.runtime_required, true);
        assert.deepEqual(report.latest_refresh, { trigger: 'manual', state: 'completed', reason: 'unknown', settled: true,
            result_recorded: true });
        assert.deepEqual(report.observation, { state: 'valid', reason: 'unknown', value_available: true, value_origin: 'current', freshness: 'current' });
    }
    for (const [command, code] of [
        [['--config-dir', f.configDir, 'diagnose', 'private-missing-source', '--redact'], 'source_not_found'],
        [['--config-dir', f.configDir, 'diagnose', id, '--offset', 'private invalid', '--redact'], 'invalid_request'],
        [['--config-dir', f.configDir, 'diagnose', id, '--redact=private-invalid'], 'invalid_request'],
        [['--config-dir', ' ', 'diagnose', id, '--redact'], 'invalid_request'],
        [['--config-dir', f.configDir, 'refresh', id, '--redact'], 'invalid_request'],
    ] as const) {
        const result = await invoke(['source', ...command], f.environment);
        assert.equal(result.status, 2);
        assert.equal(result.stderr, '');
        assert(!result.stdout.includes('private'));
        const error = JSON.parse(result.stdout).error;
        assert.equal(error.code, code);
        assert.equal(error.next_action, code === 'source_not_found' ? 'check_configuration' : 'check_arguments');
        assert.equal(error.next_action_message, translate('diagnostics.action.' + error.next_action));
    }
    const invalidLanguage = await invoke(['--language', 'private-invalid', 'source', 'diagnose', id, '--redact'], f.environment);
    assert.equal(invalidLanguage.status, 2);
    assert.equal(invalidLanguage.stderr, '');
    assert.equal(JSON.parse(invalidLanguage.stdout).error.code, 'invalid_request');
    assert.equal(f.launches(), 2);
    assert.deepEqual(snapshot(f.root), before);
});

test('source diagnose validates context before local lookup and omits invalid private identifiers from shared errors', async t => {
    const f = fixture(t), id = 'reviewed-context';
    f.change(id, 'add', { source: commandDefinition(f, { project: f.project, session: null, agent: null }) });
    f.approve(id);
    const before = snapshot(f.root);
    const check = t.mock.method(GitInvocation.prototype, 'command');
    for (const flags of [
        ['--session', 'private\u0007session'],
        ['--agent', 'private-agent-without-session'],
        ['--session', 'reviewed', '--agent', 'private\r\nagent'],
        ['--project', f.project + '\u0007private-path'],
    ]) {
        const shared = await f.diagnose(id, [...flags, '--redact']);
        assert.equal(shared.status, 2);
        assert.equal(shared.stderr, '');
        assert.equal(JSON.parse(shared.stdout).error.code, 'invalid_request');
        assert(!shared.stdout.includes('private') && !shared.stdout.includes(f.root));
        const local = await f.diagnose(id, [...flags, '--json']);
        assert.equal(local.status, 2);
        assert.equal(local.stderr, '');
        assert.equal(JSON.parse(local.stdout).error.code, 'invalid');
    }
    assert.equal(check.mock.callCount(), 0);
    assert.equal(f.launches(), 0);
    assert.deepEqual(snapshot(f.root), before);

    const valid = await f.diagnose(id, ['--project', f.project, '--session', 'reviewed', '--agent', 'worker', '--json']);
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(JSON.parse(valid.stdout).view.reason, 'not_refreshed');
    assert.deepEqual(snapshot(f.root), before);
});

test('source diagnosis requires automatic job evidence beyond a seeded schedule', async t => {
    const f = fixture(t), id = 'scheduled-meter';
    f.change(id, 'add', { source: commandDefinition(f, { project: f.project, session: null, agent: null }) });
    f.approve(id);
    const session = 'reviewed-session', other = 'other-session';
    const context = contextFor(f.project, session);
    const flags = ['--project', f.project, '--session', session];
    const manual = f.service.start(id, context, 'manual-reader');
    f.service.release(manual.id, 'manual-reader');
    f.approve(id, true);
    const inspect = async () => {
        const result = await f.diagnose(id, [...flags, '--redact']);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, '');
        return JSON.parse(result.stdout);
    };
    const local = await f.diagnose(id, [...flags, '--json']);
    assert.equal(local.status, 0, local.stderr);
    assert.equal(JSON.parse(local.stdout).automatic.last_attempt, manual.started_at, 'Renewed review seeds scheduling from the manual job');
    const seeded = await inspect();
    assert.equal(seeded.latest_refresh.trigger, 'manual');
    assert.equal(seeded.automatic.authorized, true);
    assert.equal(seeded.automatic.attempt_recorded, null);

    const scheduler = new AutomaticRefresh(f.service);
    const lifecycle = (session_id: string, seq: number, event: 'tick' | 'end') => scheduler.lifecycle({
        session_id, epoch: 'epoch', seq, event, project: f.project, host_version: '2.1.332',
    });
    f.advance(1000);
    assert.equal(lifecycle(other, 0, 'tick').scheduled, 1);
    assert.equal((await inspect()).automatic.attempt_recorded, null, 'A job in another session cannot establish this attempt');
    lifecycle(other, 1, 'end');
    f.advance(1000);
    assert.equal(lifecycle(session, 0, 'tick').scheduled, 1);
    const launched = await inspect();
    assert.equal(launched.latest_refresh.trigger, 'automatic');
    assert.equal(launched.automatic.attempt_recorded, true);
    lifecycle(session, 1, 'end');
});
