import assert from 'node:assert/strict';
import test from 'node:test';
import type { SourceContext, SourceDefinition, SourceInspection, SourceJob, SourcesResult } from '@fbincon/statusline-core/contracts/ui';
import { BackendError } from '@fbincon/statusline-core/editor/backend';
import { Editor } from '@fbincon/statusline-core/editor/draft';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { openSources, performSourceAction, sourcesControls, sourcesKey, sourcesView, type SourceBackend } from '@fbincon/statusline-core/editor/source-manager';
import { sourceObservationLines } from '@fbincon/statusline-core/editor/source-summary';
import { t, text } from '@fbincon/statusline-core/i18n/messages';
import { fixture } from './fixtures.js';

const context: SourceContext = { project: '/project', session: null, agent: null, branch: null, head: null };
const source: SourceDefinition = { id: 'source-a', name: 'Identical', kind: 'json', enabled: true, revision: 'r1',
    scope: { project: null, session: null, agent: null }, ttl_seconds: 300,
    settings: { path: '/data.json', pointer: '/value', observed_at_pointer: '/time', unit: '' } };
const registry = { version: 4 as const, revision: 'lib', sources: [source], automatic: [], bindings: [] };

test('the binding result routes the effective display save key without changing the source form shortcut', () => {
    for (const surface of ['terminal', 'native'] as const) {
        const state = fixture();
        const editor = new Editor(state.editor.description, state.editor.baseline, surface);
        const node = newInstance('external-value', editor.draft.display.instances);
        node.source = { binding: 'registry-link', hint: source.name };
        editor.draft.display.instances.push(node);
        openSources(editor);
        const m = editor.sources!;
        Object.assign(m, { page: 'actions', selected: source.id, library: {
            ...registry, bindings: [{ id: 'registry-link', source_id: source.id }],
        }, effect: null,
            bindingChanged: { scope: 'main', id: node.id, action: 'bound' } });
        const event = { key: 's', ctrl: surface === 'terminal' };
        assert.equal(sourcesKey(editor, event), 'save');
        editor.shortcuts.snapshot.bindings = { save: 'J', 'reload-sources': 'J' };
        editor.shortcuts.open();
        editor.shortcuts.panel!.draft.save = 'P';
        assert.equal(sourcesControls(editor).saveDisplay, 'J');
        assert.equal(sourcesControls(editor).reload, null);
        assert.equal(sourcesKey(editor, event), null);
        assert.equal(sourcesKey(editor, { key: 'p' }), null);
        assert.equal(sourcesKey(editor, { key: 'j', paste: true }), null);
        assert.equal(sourcesKey(editor, { key: 'j' }), 'save');
        editor.committed({ ...editor.baseline, draft: editor.draft });
        assert.equal(sourcesControls(editor).saveDisplay, null);
        assert.equal(sourcesControls(editor).reload, 'observation');
        assert(sourcesView(editor, 'en', 64, 18).some(row => row.text.includes('Saved display binds')));
        editor.retainProfileDraft({ kind: 'deleted', name: 'Old target' });
        assert.equal(sourcesControls(editor).saveDisplay, 'J');
        assert(sourcesView(editor, 'en', 120, 18).some(row => row.text.includes('J chooses where to save the display.')));
        m.page = 'form';
        assert.equal(sourcesKey(editor, { key: 's', ctrl: true }), 'sources');
        assert.equal(m.effect, 'save');
    }
});

test('duplicate source IDs and the real type or scope restriction are readable on both source surfaces', () => {
    const state = fixture();
    for (const language of ['en', 'zh-CN'] as const) {
        for (const surface of ['terminal', 'native'] as const) {
            const editor = new Editor(state.editor.description, state.editor.baseline, surface);
            const other = { ...source, id: 'source-b', scope: { project: '/other', session: 'session-a', agent: null } };
            openSources(editor);
            const m = editor.sources!;
            Object.assign(m, { library: { ...registry, sources: [source, other] }, context, effect: null });
            const screen = () => sourcesView(editor, language, 32, 6).map(row => row.text).join(' ');
            assert(screen().includes(source.id) && screen().includes(other.id));
            sourcesKey(editor, { key: 'down' });
            sourcesKey(editor, { key: 'return' });
            assert.equal(m.selected, other.id);
            assert(screen().includes(other.id));
            m.page = 'bind';
            const compact = (text: string) => text.replace(/\s+/gu, '');
            assert(compact(screen()).includes(compact(t('sources.no_components', language))));
            editor.draft.display.instances.push(newInstance('external-value', editor.draft.display.instances));
            assert.equal(sourcesControls(editor).movement, 'scroll');
            assert.equal(sourcesControls(editor).enter, null);
            let seen = screen();
            for (let i = 0; i < 8; i++) {
                sourcesKey(editor, { key: 'down' }, language, 32, 6);
                seen += screen();
            }
            assert(seen.includes('/other') && seen.includes('/project') && seen.includes('session-a'));
            m.selected = source.id;
            assert.equal(sourcesControls(editor).enter, 'sources.bind');
        }
    }
});

test('binding choices keep the old source, candidate, scope and enabled state visible at narrow widths', () => {
    const state = fixture(), editor = state.editor;
    const oldName = 'Long resource name matching the beginning of the other resource';
    const prior = { ...source, name: oldName }, next = { ...prior, id: 'source-b', enabled: false };
    const first = newInstance('external-value', editor.draft.display.instances);
    first.options.label = 'Long component name with original instance';
    first.source = { binding: 'link-a', hint: oldName };
    editor.draft.display.instances.push(first);
    const second = newInstance('external-value', editor.draft.display.instances);
    second.options.label = 'Long component name with duplicate instance';
    second.enabled = false;
    editor.draft.display.instances.push(second);
    openSources(editor);
    const m = editor.sources!;
    Object.assign(m, { page: 'bind', library: { ...registry, sources: [prior, next], bindings: [{ id: 'link-a', source_id: prior.id }] },
        selected: next.id, context, effect: null });
    const screen = () => sourcesView(editor, 'en', 30, 8);
    const firstFrame = screen();
    assert.match(firstFrame.find(row => row.selected)!.text, /on · Main · .+ \(1\)/u);
    assert(firstFrame.some(row => /^From .+ \(1\)$/u.test(row.text)));
    assert(firstFrame.some(row => /^To .+ \(2\)$/u.test(row.text)));
    sourcesKey(editor, { key: 'tab' }, 'en', 30, 8);
    assert.equal(sourcesControls(editor).enter, null);
    const allDetails = screen().map(row => row.text).join(' ');
    let seen = allDetails;
    for (let i = 0; i < 8; i++) {
        sourcesKey(editor, { key: 'pagedown' }, 'en', 30, 8);
        seen += ' ' + screen().map(row => row.text).join(' ');
    }
    assert(seen.includes('[source-a]') && seen.includes('[source-b]'));
    assert(seen.includes('original instance'));
    sourcesKey(editor, { key: 'g', ctrl: true }, 'en', 30, 8);
    sourcesKey(editor, { key: 'down' }, 'en', 30, 8);
    assert.match(screen().find(row => row.selected)!.text, /off · Main · .+ \(2\)/u);
    assert(screen().some(row => row.text === t('sources.binding_from', 'en', { source: t('sources.binding_none', 'en') })));
    assert.equal(m.effect, null);
    assert.equal(editor.history.undo.length, 0);
});

test('source conflict review retains entered fields and requires separate save against the read revision', async () => {
    const { editor } = fixture();
    editor.shortcuts.snapshot.bindings = { 'save-source': 'Ctrl+B', 'reload-sources': 'J' };
    const latest: SourcesResult = { ...registry, revision: 'latest', sources: [{ ...source, name: 'Saved name', revision: 'r2',
        settings: { ...source.settings, path: '/new-disk.json', unit: 'ms' } }] };
    const requests: { operation: string; payload: unknown }[] = [];
    let failRead = true;
    const backend: SourceBackend = { request(operation, payload) {
        requests.push({ operation, payload });
        if (operation === 'sources_apply' && (payload as { expected_revision: string }).expected_revision === registry.revision)
            throw new BackendError('conflict', text('sources.error.conflict'));
        if (operation === 'sources_read' && failRead) throw new BackendError('read_failed', text('sources.failed'));
        return latest as never;
    } };
    openSources(editor);
    const m = editor.sources!;
    Object.assign(m, { library: registry, context, selected: source.id, action: 'edit', page: 'actions', effect: null });
    const key = async (key: string, ctrl = false) => {
        if (sourcesKey(editor, { key, ctrl }, 'en', 32, 8) === 'sources') await performSourceAction(editor, backend);
    };
    const draftBefore = JSON.stringify(editor.draft);
    await key('return');
    await key('u', true);
    sourcesKey(editor, { key: '/entered.json', paste: true });
    await key('b', true);
    assert.equal(m.page, 'form-conflict');
    assert.equal(m.fields[1]!.input.value, '/entered.json');
    assert.equal(sourcesControls(editor).reload, 'form');
    assert.equal(sourcesControls(editor).enter, null);
    await key('b', true);
    await key('r');
    assert.deepEqual(requests.map(row => row.operation), ['sources_apply']);

    await key('j');
    assert.equal(m.message?.key, 'sources.failed');
    assert.equal(m.fields[1]!.input.value, '/entered.json');
    failRead = false;
    await key('j');
    assert.equal(m.library?.revision, registry.revision);
    const review = m.formConflict?.reviewed;
    assert(review?.changed && review.disables);
    assert.deepEqual(review.changes.find(change => change.key === 'path'), { key: 'path', saved: '/new-disk.json', entered: '/entered.json' });
    assert.equal(sourcesControls(editor).enter, 'sources.form_continue');
    await key('g', true);
    assert.equal(sourcesControls(editor).enter, 'sources.form_keep');
    await key('down');
    assert.equal(sourcesControls(editor).enter, 'sources.form_discard');
    await key('up');
    await key('return');
    assert.equal(sourcesControls(editor).enter, 'sources.form_continue');
    await key('return');
    assert.equal(m.page, 'form');
    assert.equal(m.library?.revision, latest.revision);
    assert.equal(m.fields[1]!.input.value, '/entered.json');
    assert.equal(m.fields.find(field => field.key === 'unit')?.input.value, 'ms');
    assert.equal(m.fields.find(field => field.key === 'name')?.input.value, 'Saved name');
    assert.deepEqual(requests.map(row => row.operation), ['sources_apply', 'sources_read', 'sources_read']);
    await key('b', true);
    assert.deepEqual(requests.at(-1), { operation: 'sources_apply', payload: { action: 'edit', id: source.id, expected_revision: latest.revision,
        source: { name: 'Saved name', kind: source.kind, scope: source.scope, ttl_seconds: source.ttl_seconds,
            settings: { ...source.settings, path: '/entered.json', unit: 'ms' } } } });
    assert.equal(JSON.stringify(editor.draft), draftBefore);
});

test('source conflict blocks edits for a removed definition and retains inputs for a new duplicate ID', async () => {
    for (const editing of [true, false]) {
        const { editor } = fixture();
        openSources(editor);
        const m = editor.sources!;
        const initial = { ...registry, sources: editing ? [source] : [] };
        const requests: string[] = [];
        Object.assign(m, { library: initial, context, selected: editing ? source.id : null, action: 'edit',
            page: editing ? 'actions' : 'kind', effect: null });
        const backend: SourceBackend = { request(operation) {
            requests.push(operation);
            if (operation === 'sources_apply') throw new BackendError('conflict', text('sources.error.conflict'));
            return { ...initial, sources: editing ? [] : [source], revision: 'fresh' } as never;
        } };
        const send = async (key: Parameters<typeof sourcesKey>[1]) => {
            if (sourcesKey(editor, key, 'en', 32, 8) === 'sources') await performSourceAction(editor, backend);
        };
        await send({ key: 'return' });
        if (!editing) {
            await send({ key: source.id, paste: true });
            await send({ key: 'tab' });
        }
        await send({ key: 'u', ctrl: true });
        await send({ key: '/entered.json', paste: true });
        await send({ key: 's', ctrl: true });
        await send({ key: 'r' });
        assert.equal(m.fields[1]!.input.value, '/entered.json');
        assert.equal(m.formConflict?.reviewed?.duplicate, !editing);
        if (editing) {
            assert.equal(sourcesControls(editor).enter, null);
            await send({ key: 'return' });
            assert.equal(m.page, 'form-conflict');
            await send({ key: 'g', ctrl: true });
            await send({ key: 'down' });
            await send({ key: 'return' });
            assert.equal(m.page, 'list');
            assert.equal(m.fields.length, 0);
        } else {
            await send({ key: 'return' });
            assert.equal(m.page, 'form');
            assert.equal(m.cursor, 0);
            assert.equal(m.message?.key, 'sources.error.duplicate_id');
            assert.equal(m.fields[1]!.input.value, '/entered.json');
        }
        assert.deepEqual(requests, ['sources_apply', 'sources_read']);
    }
});

test('a completed refresh without a value labels the retained value and its observation time', () => {
    const observed = '2026-11-29T03:00:00Z', finished = '2026-11-29T03:01:00Z';
    const job: SourceJob = { version: 4, id: 'job', source_id: source.id, source_revision: source.revision,
        owner: 'owner', trigger: 'manual', identity: 'identity', consumers: [], context, started_at: observed, deadline_at: finished,
        state: 'completed', reason: 'missing_file', result: { finished_at: finished, duration_ms: 10, exit_code: null, reason: 'missing_file', summary: '' } };
    const report: SourceInspection = { source, jobs: [job], checks: [], checks_context: null, checks_observed_at: null,
        offset: 0, total: 0, last_success: observed,
        automatic: { state: 'off', reason: 'off', last_attempt: null, next_at: null, last_success: null, interval_seconds: 300 },
        view: { source_id: source.id, name: source.name, state: 'missing', reason: 'missing_file', observed_at: observed, freshness: 'current', value: 42, unit: null } };
    for (const language of ['en', 'zh-CN'] as const) {
        const lines = sourceObservationLines(report, job, language);
        assert.equal(lines[0], t('sources.no_new_value', language, { reason: t('sources.error.missing_file', language) }));
        assert.equal(lines[1], t('sources.retained_value', language, { value: 42, freshness: t('sources.reason.current', language) }));
        assert(lines.some(line => line.includes(observed)) && lines.some(line => line.includes(finished)));
        const noPrior = { ...report, last_success: null, view: { ...report.view, value: null, observed_at: null } };
        assert(!sourceObservationLines(noPrior, job, language).includes(lines[1]!));
        for (const value of [0, false, '']) {
            const partial = { ...report, view: { ...report.view, state: 'partial' as const, reason: 'partial', value,
                value_origin: 'current' as const } };
            const available = t('sources.observed_value', language, { value: value === '' ? '""' : String(value), freshness: t('sources.reason.current', language) });
            assert.equal(sourceObservationLines(partial, { ...job, reason: 'partial' }, language)[0], available);
            assert.equal(sourceObservationLines(partial, { ...job, state: 'cancelled', reason: 'cancelled' }, language)[1], available);
            const legacy = { ...partial, view: { ...partial.view, value_origin: undefined } };
            assert.equal(sourceObservationLines(legacy, { ...job, reason: 'partial' }, language)[0],
                t('sources.partial_value_origin_unknown', language, { value: value === '' ? '""' : String(value), freshness: t('sources.reason.current', language) }));
        }
    }
});
