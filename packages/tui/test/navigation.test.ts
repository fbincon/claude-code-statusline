import test from 'node:test';
import assert from 'node:assert/strict';
import { frame } from '../src/drawing.js';
import { dimensions } from '../src/layout.js';
import { fixture, plain } from './fixtures.js';

test('Settings and Layout retain independent selection and scroll across round trips', () => {
    const state = fixture(), e = state.editor;
    const settingsField = 'field:formatting.labels';
    const selectedRow = () => plain(state, 80, 24).findIndex(line => /^[│ ]*› /u.test(line));
    e.page = 'settings';
    state.key({ key: 'home' });
    const fieldIndex = state.rows().findIndex(row => row.key === settingsField);
    assert.ok(fieldIndex > 0);
    for (let i = 0; i < fieldIndex; i++) state.key({ key: 'down' });
    assert.equal(e.setting, settingsField);
    const settingsScroll = state.scroll.settings, settingsRow = selectedRow();
    assert.ok(settingsScroll! > 0);
    assert.ok(settingsRow >= dimensions(80, 24).content.innerY);
    state.key({ key: 'tab', shift: true });
    state.key({ key: 'end' });
    const layoutField = e.setting, layoutScroll = state.scroll.layout;
    state.key({ key: 'tab' });
    assert.equal(e.setting, settingsField);
    assert.equal(state.scroll.settings, settingsScroll);
    assert.equal(selectedRow(), settingsRow);
    state.key({ key: 'tab', shift: true });
    assert.equal(e.setting, layoutField);
    assert.equal(state.scroll.layout, layoutScroll);
    // Traversing a transient detail must not replace either page's field.
    state.key({ key: 'tab' });
    state.key({ key: 'tab' });
    state.key({ key: 'e', ctrl: true });
    state.key({ key: 'end' });
    assert.ok(state.scroll.detail! > 0);
    state.key({ key: 'g', ctrl: true });
    state.key({ key: 'e', ctrl: true });
    frame(state, 80, 24);
    assert.equal(e.setting, 'item:label');
    assert.equal(state.scroll.detail, 0);
    state.key({ key: 'g', ctrl: true });
    state.key({ key: 'tab', shift: true });
    assert.equal(e.setting, settingsField);
    state.key({ key: 'tab', shift: true });
    assert.equal(e.setting, layoutField);
});

test('resizing preserves focus and pending input; removed layout fields safely fall back', () => {
    const state = fixture(), e = state.editor;
    e.page = 'settings';
    e.setting = 'field:metrics.branch_diff_base_ref';
    state.key({ key: 'return' });
    state.key({ key: 'x' });
    const input = structuredClone(state.input);
    for (const [columns, rows] of [[32, 12], [64, 18], [80, 48], [80, 24]] as const) frame(state, columns, rows);
    assert.equal(e.setting, 'field:metrics.branch_diff_base_ref');
    assert.deepEqual(state.input, input);
    state.key({ key: 'escape' });
    state.key({ key: 'tab', shift: true });
    state.key({ key: 'end' });
    assert.ok(e.setting.startsWith('fit:'));
    state.key({ key: 'tab' });
    const replacement = structuredClone(e.draft);
    replacement.display.instances = [];
    replacement.display.layout = { mode: 'auto', rows: [] };
    e.replaceDraft(replacement);
    state.key({ key: 'tab', shift: true });
    assert.equal(e.setting, 'layout-mode');
    assert.equal(state.scroll.layout, 0);
});

test('Settings page-down accounts for appearance controls and group headings', () => {
    for (const [columns, rows, target] of [[64, 18, 'field:theme'], [80, 24, 'field:powerline.padding'], [120, 30, 'field:powerline.color_mode']] as const) {
        const state = fixture();
        state.editor.page = 'settings';
        state.key({ key: 'home' }, columns, rows);
        state.key({ key: 'pagedown' }, columns, rows);
        assert.equal(state.editor.setting, target);
        state.key({ key: 'pageup' }, columns, rows);
        assert.equal(state.editor.setting, 'colors');
    }
});

test('form paging counts fields in Layout and item details while list paging counts items', () => {
    const state = fixture(), e = state.editor;
    e.page = 'layout';
    state.key({ key: 'home' }, 64, 18);
    state.key({ key: 'pagedown' }, 64, 18);
    assert.equal(e.setting, state.rows()[4]!.key); // Two headings occupy this six-line window.
    state.key({ key: 'pageup' }, 64, 18);
    assert.equal(e.setting, 'layout-mode');
    e.page = 'main';
    state.key({ key: 'e', ctrl: true }, 64, 18);
    state.key({ key: 'home' }, 64, 18);
    state.key({ key: 'pagedown' }, 64, 18);
    assert.equal(e.setting, state.rows()[5]!.key); // One heading and five fields.
    state.key({ key: 'pageup' }, 64, 18);
    assert.equal(e.setting, 'item-explain');
    state.key({ key: 'g', ctrl: true }, 64, 18);
    state.key({ key: 'home' }, 64, 18);
    state.key({ key: 'pagedown' }, 64, 18);
    assert.equal(e.selected.main, e.visible('main')[dimensions(64, 18).listHeight]!.id);
    const value = frame(state, 64, 18);
    const { content, listHeight } = dimensions(64, 18);
    assert.ok(value.rows.slice(content.innerY + 1, content.innerY + listHeight + 1).some(row => row.some(span => span.reverse)));
});

test('direct typing and the first search arrow both lead to the configured list controls', () => {
    for (const [page, scope] of [['main', 'main'], ['subagents', 'subagent']] as const) {
        for (const explicit of [false, true]) {
            const state = fixture(), e = state.editor;
            e.page = page;
            e.shortcuts.snapshot.bindings = { 'toggle-item': 'T' };
            if (explicit) state.key({ key: '/' });
            state.key({ key: 'e' });
            assert.equal(e.listContext(scope).search, 'e');
            assert.equal(state.input?.kind, explicit ? 'search' : undefined);
            const matches = e.visible(scope);
            const index = matches.findIndex(item => item.id === e.listContext(scope).selected);
            assert.ok(index >= 0 && index + 1 < matches.length);
            const next = matches[index + 1]!.id;
            const enabled = e.instance(scope, next)!.enabled;

            state.key({ key: 'down' }, 64, 18);
            assert.equal(state.input, null);
            assert.equal(e.listContext(scope).selected, next);
            const order = [...e.order[scope]];
            state.key({ key: 'right' }, 64, 18);
            assert.deepEqual(e.order[scope], order);
            assert.equal(state.localized.message?.key, 'catalog.search.order_disabled');
            assert.equal(e.history.undo.length, 0);
            state.key({ key: 't' }, 64, 18);
            assert.equal(e.instance(scope, next)!.enabled, !enabled);
            assert.equal(e.listContext(scope).search, 'e');
            assert.equal(e.history.undo.length, 1);
        }
    }
});

test('remapped catalog search hands off one arrow or page move at the result-list height', () => {
    const state = fixture(), e = state.editor;
    const { listHeight } = dimensions(64, 18);
    e.shortcuts.snapshot.bindings = { search: 'Y' };
    state.key({ key: 'a', ctrl: true }, 64, 18);
    state.key({ key: 'e' }, 64, 18);
    const matches = e.visible('main');
    const last = matches.length - 1;
    assert.ok(last > listHeight);
    const history = structuredClone(e.history);
    for (const [start, key, index] of [
        ['home', 'down', 1], ['end', 'up', last - 1],
        ['home', 'pagedown', listHeight], ['end', 'pageup', last - listHeight],
    ] as const) {
        state.key({ key: start }, 64, 18);
        state.key({ key: 'y' }, 64, 18);
        assert.equal(state.input?.kind, 'search');
        state.key({ key }, 64, 18);
        assert.equal(state.input, null, key);
        assert.equal(e.listContext('main').selected, matches[index]!.id, key);
        assert.equal(e.listContext('main').search, 'e', key);
    }
    assert.equal(e.adding, true);
    assert.deepEqual(e.history, history);
});

test('search Tab releases focus in place for zero or one result before normal page switching', () => {
    for (const [query, count] of [['no-configured-component-zxq', 0], ['model-with-effort', 1]] as const) {
        const state = fixture(), e = state.editor;
        e.chooseCategory('main', 'model');
        state.key({ key: '/' });
        state.key({ key: query, text: true });
        assert.equal(e.visible('main').length, count);
        const filter = e.listContext('main');

        state.key({ key: 'down' });
        assert.equal(state.input, null);
        assert.deepEqual(e.listContext('main'), filter);
        state.key({ key: '/' });
        state.key({ key: 'tab' });
        assert.equal(state.input, null);
        assert.equal(e.page, 'main');
        assert.deepEqual(e.listContext('main'), filter);
        state.key({ key: 'tab' });
        assert.equal(e.page, 'subagents');
        assert.deepEqual(e.listContext('main'), filter);
        assert.equal(e.listContext('subagent').search, '');
        assert.equal(e.history.undo.length, 0);
    }
});
