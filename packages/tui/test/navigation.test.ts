import test from 'node:test';
import assert from 'node:assert/strict';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { frame } from '../src/drawing.js';
import { dimensions } from '../src/layout.js';
import { fixture, plain } from './fixtures.js';

test('Settings and Layout retain independent selection and visible fields across round trips', () => {
    const state = fixture(), e = state.editor;
    const settingsField = 'field:formatting.labels';
    const size = dimensions(80, 24);
    const fields = () => plain(state, 80, 24).slice(size.content.innerY + 1, size.content.innerY + 1 + size.formHeight);
    e.page = 'settings';
    state.key({ key: 'home' });
    const fieldIndex = state.rows().findIndex(row => row.key === settingsField);
    assert.ok(fieldIndex > 0);
    for (let i = 0; i < fieldIndex; i++) state.key({ key: 'down' });
    assert.equal(e.setting, settingsField);
    const settingsFields = fields();
    assert.ok(settingsFields.some(line => /^[│ ]*› /u.test(line)));
    state.key({ key: 'tab', shift: true });
    state.key({ key: 'end' });
    const layoutField = e.setting, layoutFields = fields();
    state.key({ key: 'tab' });
    assert.equal(e.setting, settingsField);
    assert.deepEqual(fields(), settingsFields);
    state.key({ key: 'tab', shift: true });
    assert.equal(e.setting, layoutField);
    assert.deepEqual(fields(), layoutFields);
    // Traversing a transient detail must not replace either page's field.
    state.key({ key: 'tab' });
    state.key({ key: 'tab' });
    state.key({ key: 'e', ctrl: true });
    const openingFields = fields();
    state.key({ key: 'end' });
    assert.notDeepEqual(fields(), openingFields);
    state.key({ key: 'g', ctrl: true });
    state.key({ key: 'e', ctrl: true });
    assert.equal(e.setting, 'item:label');
    assert.deepEqual(fields(), openingFields);
    state.key({ key: 'g', ctrl: true });
    state.key({ key: 'tab', shift: true });
    assert.equal(e.setting, settingsField);
    state.key({ key: 'tab', shift: true });
    assert.equal(e.setting, layoutField);
});

test('Escape and Ctrl+G close one item-format layer and leave the editor open', () => {
    for (const back of [{ key: 'escape' }, { key: 'g', ctrl: true }]) {
        for (const dirty of [false, true]) {
            const state = fixture(), e = state.editor;
            if (dirty) state.key({ key: ' ' });
            const selected = e.selected.main;
            const draft = structuredClone(e.draft), history = structuredClone(e.history);
            state.key({ key: 'e', ctrl: true });
            assert.deepEqual(e.detail, { scope: 'main', id: selected });
            const footer = plain(state, 64, 18).slice(-2);
            assert.ok(footer[1]!.includes('Esc/Ctrl+G ' + t('ui.hints.back', 'en')));
            assert.ok(!footer[0]!.includes('Esc ' + t('ui.hints.close', 'en')));
            state.key({ key: 'return' });
            state.key({ key: 'x' });
            assert.equal(state.input?.kind, 'field');
            assert.equal(state.key(back), null);
            assert.equal(state.input, null);
            assert.deepEqual(e.detail, { scope: 'main', id: selected });
            assert.equal(state.key(back), null);
            assert.equal(e.detail, null);
            assert.equal(e.selected.main, selected);
            assert.equal(state.exitChoice, null);
            assert.deepEqual(e.draft, draft);
            assert.deepEqual(e.history, history);
            assert.equal(state.key({ key: 'escape' }), dirty ? null : 'cancel');
            assert.equal(state.exitChoice, dirty ? 'keep' : null);
        }
    }
});

test('a separate remapped close key remains available in the item details', () => {
    const state = fixture();
    state.editor.shortcuts.snapshot.bindings = { close: 'M' };
    state.key({ key: 'e', ctrl: true });
    const footer = plain(state, 80, 24).at(-2)!;
    assert.ok(footer.includes('M ' + t('ui.hints.close', 'en')));
    assert.ok(!footer.includes('M/Esc'));
    assert.equal(state.key({ key: 'm' }), 'cancel');
});

test('undo and redo in the item format preserve its focused field', () => {
    const state = fixture(), e = state.editor;
    const id = e.selected.main;
    state.key({ key: 'e', ctrl: true });
    assert.equal(e.setting, 'item:label');
    state.key({ key: 'return' });
    state.key({ key: 'u', ctrl: true });
    state.key({ key: 'A new label', paste: true });
    state.key({ key: 'return' });
    assert.equal(e.instance('main', id)?.options.label, 'A new label');
    assert.equal(e.history.undo.length, 1);
    for (const [key, label] of [['z', null], ['r', 'A new label']] as const) {
        state.key({ key, ctrl: true });
        assert.deepEqual(e.detail, { scope: 'main', id });
        assert.equal(e.setting, 'item:label');
        assert.equal(e.instance('main', id)?.options.label, label);
    }
    state.key({ key: 't', ctrl: true });
    state.key({ key: 'u' });
    assert.ok(e.changeReview);
    state.key({ key: 'escape' });
    assert.equal(e.changeReview, null);
    assert.deepEqual(e.detail, { scope: 'main', id });
    assert.equal(e.setting, 'item:label');
});

test('undoing a component addition selects a surviving layout field before repaint', () => {
    const state = fixture(), e = state.editor;
    state.key({ key: 'd', ctrl: true });
    const id = e.selected.main;
    state.key({ key: 'tab' });
    state.key({ key: 'tab' });
    assert.equal(e.page, 'layout');
    e.setting = `fit:${id}:max_width`;
    assert.equal(state.selectedRow().key, e.setting);
    state.key({ key: 'z', ctrl: true });
    assert.equal(e.instance('main', id), undefined);
    assert.equal(e.setting, 'layout-mode');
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
    assert.ok(plain(state, 80, 24).some(line => /^[│ ]*› .*Layout mode/u.test(line)));
});

test('Settings pages account for section headings at each visible height', () => {
    for (const [columns, rows, target] of [[64, 18, 'scope-labels'], [80, 24, 'field:scope_label_style.background'], [120, 30, 'field:powerline.separator']] as const) {
        const state = fixture();
        state.editor.page = 'settings';
        state.key({ key: 'home' }, columns, rows);
        const size = dimensions(columns, rows);
        const fields = () => plain(state, columns, rows).slice(size.content.innerY + 1, size.content.innerY + 1 + size.formHeight)
            .map(line => line.replace('›', ' '));
        const first = fields();
        state.key({ key: 'down' }, columns, rows);
        assert.deepEqual(fields(), first);
        state.key({ key: 'home' }, columns, rows);
        state.key({ key: 'pagedown' }, columns, rows);
        assert.equal(state.editor.setting, target);
        assert.notDeepEqual(fields(), first);
        state.key({ key: 'pageup' }, columns, rows);
        assert.equal(state.editor.setting, 'colors');
        assert.deepEqual(fields(), first);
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

test('configured lists and catalogs retain the same rows until selection crosses a page boundary', () => {
    const columns = 64, rows = 18;
    const { content, listHeight } = dimensions(columns, rows);
    for (const [page, scope] of [['main', 'main'], ['subagents', 'subagent']] as const) {
        for (const catalog of [false, true]) {
            const state = fixture('zh-CN'), e = state.editor;
            const key = (key: string, ctrl = false) => state.key({ key, ctrl }, columns, rows);
            e.page = page;
            if (catalog) key('a', true);
            else if (scope === 'subagent') {
                for (let copy = 0; copy < 3; copy++) assert.ok(e.instanceAction(scope, 'copy'));
            }
            const screenItems = () => plain(state, columns, rows)
                .slice(content.innerY + 1, content.innerY + 1 + listHeight)
                .map(line => line.replace('›', ' ').trim())
                .filter(Boolean);
            const ids = e.visible(scope).map(item => item.id);
            assert.ok(ids.length > listHeight + 1);
            const selected = () => e.listContext(scope).selected;

            key('home');
            const first = screenItems();
            assert.equal(first.length, listHeight);
            for (let offset = 1; offset < listHeight; offset++) {
                key('down');
                assert.equal(selected(), ids[offset]);
                assert.deepEqual(screenItems(), first);
            }
            key('down');
            assert.equal(selected(), ids[listHeight]);
            const second = screenItems();
            assert.equal(second.length, Math.min(listHeight, ids.length - listHeight));
            assert.ok(second.every(line => !first.includes(line)));
            key('down'); key('up');
            assert.deepEqual(screenItems(), second);
            key('up');
            assert.deepEqual(screenItems(), first);
            key('pagedown');
            assert.equal(selected(), ids[Math.min(listHeight * 2 - 1, ids.length - 1)]);
            assert.deepEqual(screenItems(), second);

            key('end');
            const last = screenItems();
            assert.equal(last.length, (ids.length - 1) % listHeight + 1);
            key('pagedown'); key('down');
            assert.equal(selected(), ids.at(-1));
            assert.deepEqual(screenItems(), last);
        }
    }
});

test('category choices use fixed pages and retain the accepted category across resize', () => {
    const state = fixture('zh-CN'), e = state.editor;
    const columns = 64, rows = 18;
    const { content, categoryHeight } = dimensions(columns, rows);
    const categories = e.categories('main');
    const labels = (start: number) => categories.slice(start, start + categoryHeight)
        .map(category => t('catalog.categories.' + category, state.language));
    const screenItems = () => plain(state, columns, rows).slice(content.innerY, content.innerY + categoryHeight)
        .map(line => line.replace('›', ' ').trim()).filter(Boolean);
    const key = (key: string, ctrl = false) => state.key({ key, ctrl }, columns, rows);
    const selected = () => state.input?.kind === 'category' ? state.input.selected : null;

    key('f', true);
    assert.deepEqual(screenItems(), labels(0));
    key('right');
    assert.equal(selected(), categories[1]);
    assert.deepEqual(screenItems(), labels(0));
    key('pagedown');
    assert.equal(selected(), categories[categoryHeight + 1]);
    assert.deepEqual(screenItems(), labels(categoryHeight));
    key('pageup');
    assert.equal(selected(), categories[1]);
    assert.deepEqual(screenItems(), labels(0));
    key('end');
    assert.equal(selected(), categories.at(-1));
    frame(state, 80, 34);
    assert.equal(selected(), categories.at(-1));
    key('return');
    assert.equal(state.input, null);
    assert.equal(e.listContext('main').category, categories.at(-1));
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
    for (const [initialKey, key, index] of [
        ['home', 'down', 1], ['end', 'up', last - 1],
        ['home', 'pagedown', listHeight], ['end', 'pageup', last - listHeight],
    ] as const) {
        state.key({ key: initialKey }, 64, 18);
        state.key({ key: 'y' }, 64, 18);
        assert.equal(state.input?.kind, 'search');
        state.key({ key }, 64, 18);
        assert.equal(state.input, null, key);
        assert.equal(e.listContext('main').selected, matches[index]!.id, key);
        assert.equal(e.listContext('main').search, 'e', key);
        const start = Math.floor(index / listHeight) * listHeight;
        const range = `${start + 1}–${Math.min(matches.length, start + listHeight)}/${matches.length}`;
        assert.ok(plain(state, 64, 18).some(line => line.includes(range)), key);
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
