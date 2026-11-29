import assert from 'node:assert/strict';
import test from 'node:test';
import type { SourceContext, SourceDefinition, SourceInspection, SourceJob } from '@fbincon/statusline-core/contracts/ui';
import { Editor } from '@fbincon/statusline-core/editor/draft';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { openSources, sourcesControls, sourcesKey, sourcesView } from '@fbincon/statusline-core/editor/source-manager';
import { sourceObservationLines } from '@fbincon/statusline-core/editor/source-summary';
import { t } from '@fbincon/statusline-core/i18n/messages';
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
