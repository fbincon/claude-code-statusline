import test from 'node:test';
import assert from 'node:assert/strict';
import { nodes } from '@fbincon/statusline-core/editor/instances';
import { LANGUAGES, t } from '@fbincon/statusline-core/i18n/messages';
import { fixture, plain } from './fixtures.js';
import { dimensions } from '../src/layout.js';
import { State } from '../src/state.js';
import { defaultItem, validateDisplay } from '@fbincon/statusline-core/config/display';

test('terminal picker moves a new component across the Git break and saves the same boundary', () => {
    const original = fixture().editor;
    const opening = structuredClone(original.baseline);
    opening.draft.display.instances = ['model', 'git', 'tokens'].map(id => ({
        id, type_id: id, enabled: true, text: null, options: defaultItem(),
    }));
    opening.draft.display.layout = { mode: 'explicit', rows: [['model'], ['git', 'tokens']] };
    const state = new State(original.description, opening);
    const e = state.editor;
    const key = (name: string, ctrl = false) => state.key({ key: name, ctrl });
    key('a', true);
    state.search('hostname');
    key('return');
    key('g', true);
    const added = e.selected.main;
    assert.equal(e.instance('main', added)?.type_id, 'hostname');
    const addedRows = [['model', added], ['git', 'tokens']];
    assert.deepEqual(e.draft.display.layout.rows, addedRows);

    key('right');
    const expected = [['model'], ['git', added, 'tokens']];
    assert.deepEqual(e.draft.display.layout.rows, expected);
    assert.equal(e.selected.main, added);
    key('z', true);
    assert.deepEqual(e.draft.display.layout.rows, addedRows);
    key('r', true);
    assert.deepEqual(e.draft.display.layout.rows, expected);

    key('tab');
    key('tab');
    assert.equal(e.page, 'layout');
    const breaks = state.rows().filter(row => row.key.startsWith('break:') && row.form?.valueRaw).map(row => row.key);
    assert.deepEqual(breaks, ['break:git']);
    assert.equal(key('s', true), 'save');
    const { draft } = e.beginSave();
    const reopened = new State(e.description, { ...opening, draft: { ...draft, display: validateDisplay(draft.display) } });
    assert.deepEqual(reopened.editor.draft.display.layout.rows, expected);
});

test('external editor saves and reopens the timer composition and session effort setting', () => {
    const state = fixture('zh-CN'), editor = state.editor;
    editor.page = 'subagents';
    const ctrl = (key: string) => state.key({ key, ctrl: true });
    for (const type of ['status', 'elapsed', 'effort']) {
        ctrl('a'); state.search(type); state.key({ key: 'return' }); ctrl('g');
    }
    const enabled = () => nodes(editor.draft, 'subagent').filter(item => item.enabled).map(item => item.type_id);
    for (const id of ['status-elapsed', 'status', 'elapsed']) assert(enabled().includes(id));
    const ids = ['model-with-effort', editor.typeStates('subagent').get('effort')!.firstId];
    for (const id of ids) {
        editor.selectItem('subagent', id);
        ctrl('e');
        editor.setting = 'item:effort_fallback';
        assert(plain(state).some(line => line.includes('会话强度回退') && line.includes('使用会话强度')));
        state.key({ key: 'right' });
        assert.equal(editor.instance('subagent', id)!.options.effort_fallback, 'off');
        ctrl('g');
    }
    assert.equal(ctrl('s'), 'save');
    const saved = editor.beginSave();
    const reopened = new State(editor.description, { ...editor.baseline, draft: { ...saved.draft, display: validateDisplay(saved.draft.display) } });
    assert.deepEqual(nodes(reopened.editor.draft, 'subagent').filter(item => item.enabled).map(item => item.type_id), enabled());
    reopened.editor.page = 'subagents';
    for (const id of ids) {
        assert.equal(reopened.editor.instance('subagent', id)!.options.effort_fallback, 'off');
        reopened.editor.selectItem('subagent', id);
        reopened.key({ key: 'e', ctrl: true });
        reopened.editor.setting = 'item:effort_fallback';
        reopened.key({ key: 'right' });
        assert.equal(reopened.editor.instance('subagent', id)!.options.effort_fallback, 'session');
        reopened.key({ key: 'g', ctrl: true });
    }
});

test('terminal catalog adds and reversibly toggles a single scoped instance', () => {
    for (const scope of ['main', 'subagent'] as const) {
        const state = fixture(), e = state.editor;
        e.page = scope === 'main' ? 'main' : 'subagents';
        const type = scope === 'main' ? 'session-duration' : 'effort';
        const ctrl = (key: string) => state.key({ key, ctrl: true });
        const row = () => plain(state).find(line => line.includes('› ['));
        ctrl('a');
        state.search(type);
        assert.match(row()!, /› \[ \]/u);
        assert.equal(state.key({ key: 'return' }), null);
        assert.match(row()!, /› \[x\]/u);
        assert.equal(e.listContext(scope).selected, type);
        assert.equal(e.listContext(scope).search, type);
        const original = e.typeStates(scope).get(type)!.firstId;
        assert.match(original, /^i-/u);
        const history = e.history.undo.length;
        state.key({ key: 'return' });
        assert.match(row()!, /› \[–\]/u);
        assert.equal(e.instance(scope, original)!.enabled, false);
        assert.equal(e.history.undo.length, history + 1);
        assert.match(plain(state)[1]!, /Disabled in draft/u);
        ctrl('z');
        assert.equal(e.listContext(scope).selected, type);
        assert.equal(e.listContext(scope).search, type);
        assert.match(row()!, /› \[x\]/u);
        assert.equal(state.localized.message?.key, 'history.counts');
        assert.equal(e.picker?.notice, null);
        ctrl('r');
        assert.match(row()!, /› \[–\]/u);
        assert.equal(e.instance(scope, original)!.enabled, false);
        state.key({ key: 'return' });
        assert.match(row()!, /› \[x\]/u);
        assert.equal(e.instance(scope, original)!.enabled, true);
        assert.equal(e.history.undo.length, history + 2);
        assert.equal(e.typeStates(scope).get(type)!.count, 1);

        ctrl('g');
        assert.equal(e.selected[scope], original);
        ctrl('d');
        const copy = e.selected[scope];
        assert.notEqual(copy, original);
        ctrl('a');
        state.search(type);
        assert.match(row()!, /› \[x\].*\(2\/2\)/u);
        ctrl('g');
        e.selectItem(scope, original);
        ctrl('x');
        assert.equal(e.instance(scope, original), undefined);
        ctrl('a');
        state.search(type);
        assert.match(row()!, /› \[x\]/u);
        ctrl('g');
        e.selectItem(scope, copy);
        state.key({ key: ' ' });
        ctrl('a');
        state.search(type);
        assert.match(row()!, /› \[–\]/u);
        state.key({ key: ' ' });
        assert.match(row()!, /› \[x\]/u);
        assert.deepEqual(nodes(e.draft, scope).filter(item => item.type_id === type).map(item => item.id), [copy]);
        ctrl('g');
        const undoCount = e.history.undo.length;
        assert.equal(state.key({ key: 'return' }), null);
        assert.equal(e.instance(scope, copy)!.enabled, false);
        assert.equal(e.history.undo.length, undoCount + 1);
        assert.equal(ctrl('s'), 'save');
    }
});

test('terminal catalog requires explicit selection and toggles only the focused copy', () => {
    for (const scope of ['main', 'subagent'] as const) {
        const state = fixture(), e = state.editor;
        e.page = scope === 'main' ? 'main' : 'subagents';
        e.shortcuts.snapshot.bindings = { save: 'Z' };
        const key = (value: string, ctrl = false) => state.key({ key: value, ctrl }, 64, 18);
        const screen = () => plain(state, 64, 18).join('\n');
        const type = 'model-with-effort';
        const copies = () => nodes(e.draft, scope).filter(item => item.type_id === type);
        const original = copies()[0]!.id;
        e.selectItem(scope, original);
        key('d', true);
        const copy = e.selected[scope];
        key(' ');
        const named = structuredClone(e.draft);
        for (const item of nodes(named, scope).filter(item => item.type_id === type)) item.options.label = '同名👩🏽‍💻'.repeat(24);
        assert(e.commitDraft(named));
        const before = structuredClone(copies()), history = e.history.undo.length;
        assert.deepEqual(before.map(item => item.enabled), [true, false]);
        e.chooseCategory(scope, 'model');
        state.search(type);
        key('a', true);
        assert.match(screen(), /› \[x\].*\(1\/2\)/u);
        assert.match(screen(), /Enter\/Space choose instance/u);
        key('return');
        assert.equal(e.picker?.instances?.selectedId, '');
        assert.match(screen(), /Component instances/u);
        assert.match(screen(), /\[x\]  \(1\) 同名👩🏽‍💻/u);
        assert.match(screen(), /\[ \]  \(2\) 同名👩🏽‍💻/u);
        const sample = [t('preview.subject.draft', 'en'), t('preview.scope.' + scope, 'en'),
            t('preview.scenario.normal', 'en'), `${dimensions(64, 18).preview.innerWidth}c`].join(' · ');
        assert.ok(screen().includes(sample));
        assert.match(screen(), /↑↓ select/u);
        assert.match(screen(), /Ctrl\+G\/Esc back/u);
        assert.doesNotMatch(screen(), /Enter\/Space|Search \[/u);
        key('return');
        key(' ');
        assert.deepEqual(copies(), before);
        assert.equal(e.history.undo.length, history);

        key('down');
        key('down');
        assert.equal(e.picker?.instances?.selectedId, copy);
        assert.match(screen(), /› \[ \]  \(2\)/u);
        assert.match(screen(), /Enter\/Space enable/u);
        state.key({ key: ' ', paste: true }, 64, 18);
        state.key({ key: 'return', text: true }, 64, 18);
        assert.deepEqual(copies(), before);
        key(' ');
        assert.match(screen(), /› \[x\]  \(2\)/u);
        assert.match(screen(), /Enter\/Space disable/u);
        assert.deepEqual(copies(), [before[0], { ...before[1], enabled: true }]);
        key('z', true);
        assert.deepEqual(copies(), before);
        assert.equal(e.picker?.instances?.selectedId, copy);
        assert.match(screen(), /› \[ \]  \(2\)/u);
        key('r', true);
        assert.equal(e.picker?.instances?.selectedId, copy);
        assert.match(screen(), /› \[x\]  \(2\)/u);
        key(' ');
        assert.deepEqual(copies(), before);
        assert.equal(e.history.undo.length, history + 2);
        assert.equal(key('z'), 'save');
        key('escape');
        assert.equal(e.adding, true);
        assert.equal(e.picker?.instances, null);
        assert.deepEqual([e.picker?.category, e.picker?.search, e.picker?.selected], ['model', type, type]);
        key('g', true);
        assert.deepEqual(e.listContext(scope), { category: 'model', search: type, selected: copy });
        assert.equal(e.history.undo.length, history + 2);
        key('v', true);
        assert.equal(e.previewScenario, 'warning');
        assert.ok(screen().includes(t('preview.scenario.warning', 'en')));
        assert.equal(e.selected[scope], copy);
        assert.deepEqual(copies(), before);
    }
});

test('terminal instance paging and return use the visible row budget', () => {
    const state = fixture(), e = state.editor;
    const key = (value: string, ctrl = false) => state.key({ key: value, ctrl }, 64, 18);
    const scope = 'main', type = 'session-duration';
    assert(e.instanceAction(scope, 'add', type));
    for (let index = 0; index < 8; index++) key('d', true);
    const copies = nodes(e.draft, scope).filter(item => item.type_id === type);
    assert.equal(copies.length, 9);
    key('a', true);
    const { content, listHeight } = dimensions(64, 18);
    const catalogRows = () => plain(state, 64, 18).slice(content.innerY + 1, content.innerY + 1 + listHeight);
    const catalog = catalogRows(), selectedRow = catalog.findIndex(line => line.includes('›'));
    assert.ok(selectedRow >= 0);
    key('return');
    assert.equal(e.picker?.instances?.selectedId, '');
    key('pagedown');
    assert.equal(e.picker?.instances?.selectedId, copies[0]!.id);
    key('pagedown');
    const next = copies[listHeight]!;
    assert.equal(e.picker?.instances?.selectedId, next.id);
    assert.ok(plain(state, 64, 18).some(line => line.includes('› [x]  (' + (listHeight + 1) + ')')));
    assert.ok(plain(state, 80, 24).some(line => line.includes('› [x]  (' + (listHeight + 1) + ')')));
    key('pageup');
    assert.equal(e.picker?.instances?.selectedId, copies[0]!.id);
    key('end');
    assert.equal(e.picker?.instances?.selectedId, copies.at(-1)!.id);
    key('return');
    key('g', true);
    assert.equal(e.listContext(scope).selected, type);
    const returned = catalogRows();
    assert.equal(returned.findIndex(line => line.includes('›')), selectedRow);
    assert.deepEqual(returned.filter((_, index) => index !== selectedRow), catalog.filter((_, index) => index !== selectedRow));
    key('g', true);
    assert.equal(e.selected[scope], copies.at(-1)!.id);
    assert.ok(plain(state, 64, 18).some(line => line.includes('› [ ]  Session runtime (9)')));
});

test('terminal instance selection keeps complete controls at minimum size in every language', () => {
    for (const language of LANGUAGES) {
        const state = fixture(language);
        const key = (value: string, ctrl = false) => state.key({ key: value, ctrl }, 64, 18);
        key('d', true);
        key('a', true);
        key('return');
        key('home');
        const screen = plain(state, 64, 18);
        assert.match(screen.at(-1)!, /↑↓ /u);
        assert.ok(screen.at(-1)!.includes('Ctrl+Z ' + t('ui.hints.undo', language)), language);
        assert.ok(screen.at(-1)!.includes('Ctrl+R ' + t('ui.hints.redo', language)), language);
        assert.ok(screen.at(-2)!.includes('Enter/Space ' + t('ui.hints.disable_component', language)), language);
        assert.ok(screen.at(-2)!.includes('Ctrl+G/Esc ' + t('ui.hints.back', language)), language);
        assert.match(screen.join('\n'), /› \[x\]  \(1\)/u);
    }
});

test('catalog history follows remaps and yields to search, category, guidance and unresolved saves', () => {
    const state = fixture(), e = state.editor;
    const key = (value: string, ctrl = false) => state.key({ key: value, ctrl }, 64, 18);
    const screen = () => plain(state, 64, 18).join('\n');
    const type = 'model-with-effort';
    e.shortcuts.snapshot.bindings = { undo: 'J', redo: 'M' };
    e.chooseCategory('main', 'model');
    state.search(type);
    key('a', true);
    const context = { search: type, category: 'model', selected: type };
    key('j');
    assert.equal(state.localized.message?.key, 'history.no_undo');
    assert.match(screen(), /J undo · M redo/u);
    key('return');
    assert.equal(e.instance('main', type)!.enabled, false);
    key('m');
    assert.equal(state.localized.message?.key, 'history.no_redo');
    assert.equal(e.picker?.notice, null);
    assert.doesNotMatch(screen(), /Disabled in draft/u);

    key('/');
    key('j');
    assert.equal(e.picker?.search, type + 'j');
    key('g', true);
    key('f', true);
    key('j');
    key('g', true);
    key('e', true);
    key('j');
    assert.equal(e.guidanceScroll, 0);
    key('g', true);
    for (const saveState of ['pending', 'unknown'] as const) {
        e.setSaveState(saveState);
        key('j');
        assert.equal(e.instance('main', type)!.enabled, false);
    }
    e.setSaveState('idle');
    assert.equal(e.history.undo.length, 1);
    assert.deepEqual({ search: e.picker?.search, category: e.picker?.category, selected: e.picker?.selected }, context);
    key('j');
    assert.equal(e.instance('main', type)!.enabled, true);
    key('m');
    assert.equal(e.instance('main', type)!.enabled, false);
    key('g', true);
    assert.deepEqual(e.listContext('main'), context);
    key('j');
    assert.equal(e.instance('main', type)!.enabled, true);
});

test('terminal catalog inherits filters and keeps them separate during continuous adds', () => {
    const state = fixture(), e = state.editor;
    const ctrl = (key: string) => state.key({ key, ctrl: true });
    ctrl('f');
    state.key({ key: 'home' });
    for (let index = 0; index < e.categories('main').indexOf('model'); index++) state.key({ key: 'down' });
    state.key({ key: 'return' });
    const categoryCounts = t('composition.category_counts', 'en', { configured: 1, unconfigured: 4 });
    const matchCounts = (count: number, enabled: number) => t('composition.match_counts', 'en', { count, enabled });
    assert.ok(plain(state).join('\n').includes(categoryCounts));
    state.search('model-with-effort');
    const original = e.listContext('main');
    let output = plain(state).join('\n');
    assert.ok(output.includes(matchCounts(1, 1)));
    assert.ok(!output.includes(categoryCounts));
    assert.match(output, /Ctrl\+A\/D\/X add\/copy\/rm/u);
    assert.match(output, /Ctrl\+G clear/u);

    ctrl('a');
    assert.deepEqual([e.listContext('main').category, e.listContext('main').search], ['model', 'model-with-effort']);
    assert.ok(plain(state).join('\n').includes(matchCounts(1, 1)));
    ctrl('u');
    assert.equal(e.listContext('main').search, '');
    assert.match(plain(state).join('\n'), /Enabled types 1\/5/u);
    e.selectItem('main', 'effort');
    state.key({ key: 'return' });
    e.selectItem('main', 'fast-mode');
    state.key({ key: ' ' });
    assert.deepEqual(e.draft.display.instances.slice(0, 3).map(item => item.type_id), ['model-with-effort', 'effort', 'fast-mode']);
    output = plain(state, 64, 18).join('\n');
    assert.match(output, /Component catalog/u);
    assert.match(output, /Enabled types 3\/5/u);
    assert.match(output, /Enter\/Space disable/u);

    state.key({ key: '/' });
    state.key({ key: 'no-catalog-row-zxq', text: true });
    assert.equal(e.listContext('main').selected, '');
    assert.ok(plain(state).join('\n').includes(matchCounts(0, 0)));
    ctrl('g');
    assert.equal(e.adding, true);
    assert.equal(e.listContext('main').selected, 'fast-mode');

    ctrl('f');
    state.key({ key: 'home' });
    state.key({ key: 'return' });
    state.key({ key: '/' });
    state.key({ key: 'effort', text: true });
    const selected = e.listContext('main').selected;
    state.key({ key: 'tab' });
    assert.equal(state.input, null);
    assert.equal(e.adding, true);
    assert.equal(e.listContext('main').category, 'all');
    assert.equal(e.listContext('main').search, 'effort');
    assert.equal(e.listContext('main').selected, selected);
    ctrl('g');
    assert.deepEqual(e.listContext('main'), original);
    ctrl('g');
    assert.equal(e.category.main, 'all');
    assert.equal(e.search.main, '');
    assert.equal(e.history.undo.length, 2);
});

test('Enter accepts a query before it can toggle a configured component', () => {
    const state = fixture(), e = state.editor;
    state.key({ key: '/' });
    state.key({ key: 'model-with-effort', text: true });
    const id = e.selected.main;
    assert.equal(e.instance('main', id)?.type_id, 'model-with-effort');
    assert.equal(state.key({ key: 'return' }), null);
    assert.equal(state.input, null);
    assert.equal(e.history.undo.length, 0);
    assert.equal(state.key({ key: 'return' }), null);
    assert.equal(e.instance('main', id)?.enabled, false);
    assert.equal(e.history.undo.length, 1);

    state.search('no-configured-component-zxq');
    assert.equal(e.selected.main, '');
    assert.equal(state.key({ key: 'return' }), null);
    assert.equal(e.history.undo.length, 1);
});

test('Enter and Space belong to the catalog query until results have focus', () => {
    const state = fixture(), e = state.editor;
    state.key({ key: 'a', ctrl: true });
    state.key({ key: '/' });
    state.key({ key: 'model-with-effort', text: true });
    state.key({ key: ' ' });
    assert.equal(e.picker?.search, 'model-with-effort ');
    state.key({ key: 'return' });
    assert.equal(state.input, null);
    assert.equal(e.history.undo.length, 0);
    state.key({ key: ' ' });
    assert.equal(e.instance('main', 'model-with-effort')!.enabled, false);
    assert.equal(e.history.undo.length, 1);
});

test('the effective Ctrl item-format key can take the current match out of search', () => {
    for (const [page, scope, picker, key] of [
        ['main', 'main', false, 'e'], ['subagents', 'subagent', false, 'q'], ['main', 'main', true, 'q'],
    ] as const) {
        const state = fixture(), e = state.editor;
        const input = () => state.input;
        e.page = page;
        if (key === 'q') e.shortcuts.snapshot.bindings = { 'item-details': 'Ctrl+Q' };
        if (picker) state.key({ key: 'a', ctrl: true });
        const draft = structuredClone(e.draft), history = structuredClone(e.history);
        state.key({ key: '/' });
        state.key({ key: 'model-with-effort', text: true });
        const filter = { ...e.listContext(scope) };
        assert.equal(filter.selected, 'model-with-effort');
        assert.equal(state.key({ key: 's', ctrl: true }), null);
        if (key !== 'e') state.key({ key: 'e', ctrl: true });
        assert.equal(input()?.kind, 'search');

        state.key({ key, ctrl: true });
        assert.equal(input(), null);
        assert.deepEqual(e.detail, { scope, id: filter.selected });
        assert.equal(e.guidanceScroll, picker ? 0 : null);
        assert.deepEqual(e.listContext(scope), filter);
        state.key({ key: 'g', ctrl: true });
        assert.equal(e.detail, null);
        assert.equal(e.adding, picker);

        state.key({ key: '/' });
        state.key({ key: 'u', ctrl: true });
        state.key({ key: 'no-catalog-row-zxq', paste: true });
        assert.equal(e.listContext(scope).selected, '');
        state.key({ key, ctrl: true });
        assert.equal(e.detail, null);
        assert.equal(input()?.kind, 'search');
        assert.deepEqual(e.draft, draft);
        assert.deepEqual(e.history, history);
    }
});
