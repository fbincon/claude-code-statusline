import assert from 'node:assert/strict';
import test from 'node:test';
import { ITEMS } from '../src/config/catalog.js';
import { defaultDisplay } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import type {
    DescribeResult, DiagnoseResult, Operation, ProfilesResult, ReadResult, ResultFor,
    SourceContext, SourceDefinition, SourceInspection, SourceJob, SourcesResult,
} from '../src/contracts/ui.js';
import { BackendError } from '../src/editor/backend.js';
import { diagnosisControls, diagnosisKey, diagnosisPage, diagnosisRequest, openDiagnosis, receiveDiagnosis, receiveDiagnosisFailure } from '../src/editor/diagnosis-view.js';
import { Editor } from '../src/editor/draft.js';
import { openProfiles, performProfileAction, profileControls, profilesKey, profilesView } from '../src/editor/profile-manager.js';
import { openSources, performSourceAction, receiveSources, sourceCanPause, sourcesControls, sourcesKey, sourcesView, type SourceBackend } from '../src/editor/source-manager.js';
import { sourceExpiryTarget, sourceObservationJob, sourceObservationTarget } from '../src/editor/source-observation.js';
import { t, text } from '../src/i18n/messages.js';

const editor = (surface: 'terminal' | 'native' = 'terminal') => new Editor({ catalog: [...ITEMS] } as DescribeResult, {
    draft: { display: defaultDisplay(), host: { ...DEFAULT_HOST } },
    revision: 'initial', installed: true, installation: {}, backend_version: 'test', capabilities: {} as ReadResult['capabilities'],
}, surface);
function backend(request: (op: Operation, payload: unknown) => unknown): SourceBackend {
    return { request: <O extends Operation>(op: O, payload?: unknown) => request(op, payload) as ResultFor<O> | Promise<ResultFor<O>> };
}

const observedAt = '2026-12-01T08:30:00.000Z';
const context: SourceContext = { project: '/fixtures', session: null, agent: null, branch: 'main', head: null };
const source: SourceDefinition = {
    id: 'ci', name: 'CI', revision: 'rev', kind: 'github', enabled: true, ttl_seconds: 60,
    settings: { repository: 'sample/project' }, scope: { project: null, session: null, agent: null },
};
const registry: SourcesResult = { version: 4, revision: 'registry', sources: [source], bindings: [], automatic: [] };
const running: SourceJob = { version: 4, id: 'job', source_id: source.id, source_revision: source.revision,
    owner: 'owner', trigger: 'automatic', identity: 'job-identity', consumers: [], context,
    started_at: observedAt, deadline_at: '2026-12-01T08:30:30.000Z', state: 'running', reason: 'running', result: null };
const complete: SourceJob = { ...running, state: 'completed', reason: 'valid' };
const inspection = (job = running, offset = 0, total = 5): SourceInspection => ({
    source, jobs: [job], offset, total, checks_context: context, checks_observed_at: observedAt,
    checks: Array.from({ length: Math.min(16, Math.max(0, total - offset)) }, (_, i) =>
        ({ name: 'check-' + (i + offset), state: 'success', bucket: 'pass', url: null })),
    last_success: observedAt,
    view: { source_id: source.id, name: source.name, state: 'valid', reason: 'valid',
        observed_at: observedAt, freshness: 'current', value: 3, unit: null },
    automatic: { state: 'off', reason: 'off', next_at: null, last_attempt: null, last_success: null, interval_seconds: 60 },
});

function sources(surface: 'terminal' | 'native' = 'terminal') {
    const e = editor(surface);
    openSources(e);
    const view = e.sources!;
    view.page = 'actions';
    view.library = registry;
    view.selected = source.id;
    view.observation = { id: source.id, revision: source.revision, context };
    view.inspection = inspection();
    view.effect = null;
    return { e, view };
}

test('source job transitions never substitute a launch for the visible selection', async () => {
    for (const surface of ['terminal', 'native'] as const) {
        for (const job of [
            complete, { ...running, state: 'failed', reason: 'timeout' }, { ...running, state: 'cancelled', reason: 'cancelled' },
        ] satisfies SourceJob[]) {
            const { e, view } = sources(surface);
            view.action = 'cancel';
            const calls: Operation[] = [];
            const reader = backend(op => {
                calls.push(op);
                if (op === 'source_status') return job;
                if (op === 'source_inspect') return inspection(job);
                assert.fail(op);
            });
            const apply = await sourceObservationTarget(e)!.read(reader, false);
            assert.equal(apply(), true);
            assert.equal(view.action, 'cancel');
            assert.equal(sourcesControls(e).enter, null);
            assert(sourcesView(e, 'en', 80, 18).some(row => row.selected && row.text.includes(t('sources.action_unavailable'))));
            for (let i = 0; i < 2; i++) {
                assert.equal(sourcesKey(e, { key: 'return' }), null);
                await performSourceAction(e, reader);
            }
            assert(!calls.includes('source_refresh'));
            sourcesKey(e, { key: 'home' });
            assert.equal(view.action, job.reason === 'timeout' ? 'diagnose' : 'refresh');
        }
        const { e, view } = sources(surface);
        assert.equal(view.action, null);
        const reader = backend(op => {
            if (op === 'source_status') return complete;
            if (op === 'source_inspect') return inspection(complete);
            assert.fail(op);
        });
        (await sourceObservationTarget(e)!.read(reader, false))();
        assert.equal(view.action, 'diagnose', 'the initially implicit status action remains read-only');
        assert.equal(sourcesKey(e, { key: 'return' }), 'sources');
        assert.equal(view.effect, 'diagnose');
    }
});

test('source removal preserves the last observation and disables the disappeared actions and list entry', async () => {
    const { e, view } = sources();
    view.action = 'cancel';
    const reader = backend(op => {
        if (op === 'source_status') return complete;
        if (op === 'source_inspect') throw new BackendError('not_found', text('sources.error.not_found'));
        assert.fail(op);
    });
    (await sourceObservationTarget(e)!.read(reader, false))();
    assert.equal(sourceObservationJob(e), complete);
    assert.equal(sourcesControls(e).enter, null);
    assert.equal(sourcesKey(e, { key: 'return' }), null);
    assert.equal(view.inspection?.checks.length, 5);
    sourcesKey(e, { key: 'escape' });
    receiveSources(view, { ...registry, revision: 'removed', sources: [] });
    assert.equal(sourcesControls(e).enter, null);
    assert.equal(sourcesKey(e, { key: 'return' }), null);
    assert.equal(view.page, 'list');
    sourcesKey(e, { key: 'home' });
    assert.equal(sourcesControls(e).enter, 'sources.open');
});

test('check recovery rereads the surviving page at the same source identity and repaints total changes', async () => {
    const { e, view } = sources();
    view.page = 'checks'; view.offset = 16; view.scroll = 7;
    view.inspection = inspection(running, 16, 25);
    const offsets: number[] = [];
    const reader = backend((op, payload) => {
        if (op === 'source_status') return complete;
        assert.equal(op, 'source_inspect');
        const { offset, ...identity } = payload as { offset: number; id: string; context: SourceContext };
        assert.deepEqual(identity, { id: source.id, context });
        offsets.push(offset);
        return inspection(complete, offset);
    });
    assert.equal((await sourceObservationTarget(e)!.read(reader, false))(), true);
    assert.deepEqual(offsets, [16, 0]);
    assert.equal(view.offset, 0);
    assert.equal(view.scroll, 0);
    assert.equal(view.inspection?.checks.length, 5);
    assert(sourcesView(e, 'en', 100, 20).some(row => row.text.includes('1–5/5')));
    const totalOnly = { ...view.inspection!, total: 6 };
    assert.equal((await sourceObservationTarget(e)!.read(backend(op => op === 'source_status' ? complete : totalOnly), true))(), true);
    assert(sourcesView(e, 'en', 100, 20).some(row => row.text.includes('1–5/6')));
});

test('source pause blocks an in-flight automatic update and expiry while still allowing a manual read', async () => {
    const { e, view } = sources();
    view.page = 'diagnose';
    const expiry = sourceExpiryTarget(e)!;
    const reader = backend(op => {
        assert.equal(op, 'source_status');
        return { ...running, consumers: [{ owner: 'another', expires_at: running.deadline_at }] };
    });
    const automatic = await sourceObservationTarget(e)!.read(reader, false);
    assert(sourceCanPause(e));
    assert.equal(sourcesKey(e, { key: 'u' }), null);
    assert.equal(view.paused, true);
    assert.equal(view.effect, null);
    assert.equal(automatic(), false);
    assert.equal(expiry.expire(expiry.deadline), false);
    assert.equal(sourcesKey(e, { key: 'r' }), 'sources');
    await performSourceAction(e, reader);
    assert.equal(view.paused, true);
    assert.equal(sourceObservationJob(e)?.consumers.length, 1);
    assert.equal(sourcesKey(e, { key: 'u' }), null);

    const resumed = sourceExpiryTarget(e)!;
    assert.equal(resumed.expire(resumed.deadline - 1), false);
    assert.equal(resumed.expire(resumed.deadline), true);
    assert.equal(resumed.expire(resumed.deadline), false);
    assert.equal(sourceExpiryTarget(e), null);
    assert.equal(view.inspection?.view.freshness, 'current', 'the published evidence remains intact');
    const stale = t('sources.observed_value', 'en', { value: 3, freshness: t('sources.reason.stale') });
    assert(sourcesView(e, 'en', 100, 20).some(row => row.text === stale));
    sourcesKey(e, { key: 'u' });
    sourcesKey(e, { key: 'escape' });
    assert.equal(view.paused, false);
});

test('returning to the Native profile list rereads and anchors the entry through reorder and removal', async () => {
    const e = editor('native');
    const one = { id: 'one', name: 'Named 1', display: e.draft.display };
    const two = { ...one, id: 'two', name: 'Named 2' };
    let current: ProfilesResult = { version: 1, revision: 'initial', profiles: [one, two], bindings: [] };
    let reads = 0;
    const reader = backend(op => { assert.equal(op, 'profiles_read'); reads++; return current; });
    openProfiles(e);
    await performProfileAction(e, reader);
    for (const [remaining, cursor] of [[[two, one], 2], [[two], 0]] as const) {
        const view = e.profiles!;
        view.cursor = view.library!.profiles.findIndex(profile => profile.id === one.id) + 1;
        profilesKey(e, { key: 'return' });
        assert.equal(view.selected, one.id);
        assert.equal(profilesKey(e, { key: 'g', ctrl: true }), 'profiles');
        current = { ...current, profiles: [...remaining], revision: 'updated-' + cursor };
        await performProfileAction(e, reader);
        assert.equal(view.cursor, cursor);
    }
    assert.equal(profileControls(e).enter, null);
    assert(profilesView(e, 'en', 100, 20).some(row => row.selected && row.text.includes(one.name)));
    assert.equal(profilesKey(e, { key: 'return' }), null);
    assert.equal(e.profiles?.page, 'list');
    assert.equal(reads, 3);
});

const diagnosis = (source: string, observed_at: string | null): DiagnoseResult => ({
    sample: false, source, scope: 'main', observed_at, diagnosed_at: observedAt, width: 60,
    session_id: 'first-session', prompt_id: 'first-prompt', host_version: null, include_local: false, instances: [],
    output: ['row A', 'row B'].map((value, index) => ({ id: String(index), spans: [{ text: value, bold: false, foreground: null, background: null }] })),
    host_fields: { worktree: { session_name: null, git_name: null, selected_source: null },
        cache_miss: { status: 'not_observed', causes: [], last_miss_at: null, tools_added: null, tools_removed: null, system_char_delta: null } },
});

test('diagnosis rereads the viewed file and preserves the successful report until matching results arrive', () => {
    for (const captureTime of [null, observedAt]) {
        const e = editor();
        openDiagnosis(e);
        const view = e.diagnosis!;
        view.path = 'capture.json';
        view.observedAt = captureTime ?? '';
        view.cursor = 4;
        assert.equal(diagnosisKey(e, { key: 'return' }), 'diagnoseFile');
        const original = diagnosisRequest(e, 60);
        const report = diagnosis('/fixtures/capture.json', captureTime);
        receiveDiagnosis(view, report);
        diagnosisKey(e, { key: 'escape' });
        view.path = '/new.json';
        view.scope = 'subagent';
        view.observedAt = '2026-12-02T08:30:00.000Z';
        view.includeLocal = true;
        view.cursor = 5;
        diagnosisKey(e, { key: 'return' });
        diagnosisKey(e, { key: 'tab' });
        view.outputScroll = 1;
        assert(diagnosisControls(view).refresh);
        assert.equal(diagnosisKey(e, { key: 'r', paste: true }), null);
        assert.equal(diagnosisKey(e, { key: 'r' }), 'diagnoseFile');
        assert.deepEqual(diagnosisRequest(e, 80), { ...original, path: report.source, width: 80 });
        receiveDiagnosisFailure(view, text('diagnose.error.file', { value: report.source }));
        assert.equal(view.result, report);
        assert.equal(view.report, true);
        assert(diagnosisPage(e, 'en', 80, 14).summary.text.includes('Input file does not exist'));
        assert.equal(diagnosisKey(e, { key: 'R' }), 'diagnoseFile');
        diagnosisRequest(e, 80);
        receiveDiagnosis(view, { ...report, source: '/unrelated.json' });
        assert.equal(view.result, report);
        assert.equal(diagnosisKey(e, { key: 'r' }), 'diagnoseFile');
        diagnosisRequest(e, 80);
        const updated = { ...report, width: 80, session_id: 'new-session', prompt_id: 'new-prompt' };
        receiveDiagnosis(view, updated);
        assert.equal(view.result, updated);
        assert.equal(view.reportError, null);
        assert.equal(view.reportFocus, 'output');
        assert.equal(view.outputScroll, 1);
        assert.equal(view.path, '/new.json');
    }
});
