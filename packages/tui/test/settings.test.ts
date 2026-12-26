import test from 'node:test';
import assert from 'node:assert/strict';
import { globalSettings } from '@fbincon/statusline-core/editor/settings';
import { colorDraft, colorsView } from '@fbincon/statusline-core/editor/color-manager';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { fixture, plain } from './fixtures.js';

test('Settings share the same row positions and keep the surface-specific entries in their own groups', () => {
    const state = fixture(), e = state.editor;
    e.page = 'settings';
    const terminal = state.rows(), native = globalSettings(state, 'native');
    assert.equal(terminal.length, 51);
    assert.equal(native.length, 51);
    assert.equal(new Set(terminal.map(row => row.key)).size, 51);
    assert.deepEqual(terminal.filter(row => row.key !== 'task-details').map(row => [row.key, row.group, row.labelKey]),
        native.filter(row => row.id !== 'preview-background').map(row => [row.id, row.group, row.labelKey]));
    assert.deepEqual(terminal.slice(5, 10).map(row => row.key), [
        'scope-labels', 'field:scope_label_style.text', 'field:scope_label_style.foreground',
        'field:scope_label_style.background', 'field:statusline_language',
    ]);
    assert.equal(native[30]!.key, 'settings-subagent-statusline');
    assert.deepEqual([terminal[47]!.key, terminal[47]!.group], ['task-details', 'groups.inspection']);
    assert.deepEqual([native[47]!.key, native[47]!.group], ['preview-background', 'groups.preview']);
    assert.deepEqual(terminal.map(row => row.form?.spec.key).filter(Boolean).sort(),
        e.description.editor_fields.global!.map(field => field.key).sort());
    state.key({ key: 'end' });
    assert.equal(e.setting, 'keyboard-shortcuts');
    state.key({ key: 'up' });
    assert.equal(e.setting, 'ui-language');
});

test('Settings describe the effective action and save scope without changing the draft', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), e = state.editor;
        e.page = 'settings';
        const before = structuredClone(e.draft);
        for (const [field, scope, action] of [
            ['colors', 'settings.scope.display', 'ui.hints.toggle'],
            ['field:theme', 'settings.scope.display', 'settings.action.open'],
            ['field:scope_label_style.text', 'settings.scope-label-text-help', 'ui.hints.edit'],
            ['field:scope_label_style.foreground', 'settings.scope.display', 'settings.action.open'],
            ['field:scope_label_style.background', 'settings.scope-label-background-help', 'settings.action.open'],
            ['field:formatting.model_name', 'settings.scope.display', 'ui.hints.adjust'],
            ['refresh_interval', 'settings.scope.shared', 'ui.hints.edit'],
            ['import-file', 'settings.scope.import', 'ui.hints.edit'],
            ['export-file', 'settings.scope.export', 'ui.hints.edit'],
            ['preview-width', 'settings.scope.preview', 'ui.hints.adjust'],
            ['ui-language', 'settings.language_saves_now', 'ui.hints.adjust'],
            ['keyboard-shortcuts', 'settings.scope.shortcuts', 'settings.action.open'],
        ] as const) {
            e.setting = field;
            const rows = plain(state, 64, 18);
            assert.ok(rows[1]!.includes(t(scope, language)), field);
            assert.ok(rows.at(-1)!.includes('Enter ' + t(action, language)), field);
        }
        assert.deepEqual(e.draft, before);
        assert.equal(e.modified, false);
        e.setting = 'separator-style';
        for (const style of ['classic', 'compact', 'powerline'] as const) {
            assert.equal(e.draft.display.separator_style, style);
            const notice = plain(state, 120, 30)[1]!;
            assert.ok(notice.includes(t('settings.separator.' + style, language)));
            assert.ok(notice.includes(t('settings.scope.display', language)));
            state.key({ key: 'right' });
        }
    }
});

test('main session label text supports literal values, reset and undo in Settings', () => {
    const state = fixture('zh-CN'), editor = state.editor;
    editor.page = 'settings';
    editor.setting = 'field:scope_label_style.text';
    state.key({ key: 'e', ctrl: true });
    assert.equal(editor.detail, null);
    state.key({ key: 'return' });
    assert.deepEqual(state.input, { kind: 'field', key: editor.setting, buffer: '', original: '' });
    state.key({ key: '🦊'.repeat(65), paste: true });
    assert.equal(state.localized.message?.key, 'input.limit');
    state.key({ key: 'two\nlines', paste: true });
    assert.equal(state.localized.message?.key, 'input.invalid');
    state.key({ key: 'inherit', paste: true });
    state.key({ key: 'return' });
    assert.equal(editor.draft.display.scope_label_style.text, 'inherit');
    assert.ok(plain(state).some(row => row.includes('inherit')));
    assert.equal(state.input, null);
    assert.equal(editor.baseline.draft.display.scope_label_style.text, null);
    assert.equal(editor.history.undo.length, 1);
    state.key({ key: 'return' });
    state.key({ key: 'u', ctrl: true });
    state.key({ key: 'return' });
    assert.equal(editor.draft.display.scope_label_style.text, null);
    assert.equal(editor.history.undo.length, 2);
    state.key({ key: 'z', ctrl: true });
    assert.equal(editor.draft.display.scope_label_style.text, 'inherit');
    assert.equal(editor.setting, 'field:scope_label_style.text');
    state.key({ key: 'r', ctrl: true });
    assert.equal(editor.draft.display.scope_label_style.text, null);
});

test('main session label color choices preview separately and apply one undoable draft change', () => {
    const state = fixture(), editor = state.editor;
    editor.page = 'settings';
    editor.setting = 'field:scope_label_style.foreground';
    const original = structuredClone(editor.draft);
    state.key({ key: 'right' });
    assert.equal(editor.colors, null);
    state.key({ key: 'return' });
    assert.equal(colorDraft(editor).display.scope_label_style.foreground, null);
    state.key({ key: 'down' });
    state.key({ key: 'return' });
    assert.equal(colorDraft(editor).display.scope_label_style.foreground, 'default');
    assert.deepEqual(editor.draft, original);
    state.key({ key: 'escape' });
    assert.deepEqual(editor.draft, original);
    assert.equal(editor.history.undo.length, 0);
    state.key({ key: 'return' });
    state.key({ key: 'down' });
    state.key({ key: 'return' });
    state.key({ key: 's', ctrl: true });
    assert.equal(editor.colors, null);
    assert.equal(editor.draft.display.scope_label_style.foreground, 'default');
    assert.equal(editor.history.undo.length, 1);
    editor.setting = 'field:scope_label_style.background';
    state.key({ key: 'return' });
    state.key({ key: 'end' });
    state.key({ key: 'up' });
    state.key({ key: 'up' });
    const selected = colorsView(editor, 'en', 80, 8).find(row => row.selected);
    assert.ok(selected && 'spans' in selected && selected.spans.some(span => span.text === t('colors.custom', 'en')));
    state.key({ key: 'return' });
    state.key({ key: 'u', ctrl: true });
    state.key({ key: '#Ab12Cd', paste: true });
    state.key({ key: 'return' });
    assert.equal(colorDraft(editor).display.scope_label_style.background, '#ab12cd');
    assert.equal(editor.draft.display.scope_label_style.background, null);
    state.key({ key: 's', ctrl: true });
    assert.equal(editor.draft.display.scope_label_style.background, '#ab12cd');
    assert.equal(state.key({ key: 's', ctrl: true }), 'save');
    state.key({ key: 'z', ctrl: true });
    assert.equal(editor.draft.display.scope_label_style.background, null);
    assert.equal(editor.draft.display.scope_label_style.foreground, 'default');
    state.key({ key: 'r', ctrl: true });
    state.key({ key: 'return' });
    state.key({ key: 'home' });
    state.key({ key: 'return' });
    state.key({ key: 's', ctrl: true });
    assert.equal(editor.draft.display.scope_label_style.background, null);
    assert.deepEqual(editor.baseline.draft.display.scope_label_style, original.display.scope_label_style);
});

test('Settings, Layout and component forms advertise paging without replacing their controls', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language), e = state.editor;
        const help = () => plain(state, 120, 24).at(-1)!;
        const page = 'PgUp/PgDn ' + t('ui.hints.page', language);
        e.page = 'settings';
        e.setting = 'refresh_interval';
        assert.ok(help().includes('E ' + t('shortcuts.action.event-refresh', language)));
        assert.ok(help().includes(page));
        assert.ok(help().indexOf('E ' + t('shortcuts.action.event-refresh', language)) < help().indexOf(page));

        e.page = 'layout';
        e.setting = 'break:' + e.draft.display.instances[1]!.id;
        assert.ok(help().includes('Enter ' + t('ui.hints.review_layout', language)));
        assert.ok(help().includes(page));

        e.page = 'main';
        state.key({ key: 'e', ctrl: true });
        assert.ok(e.detail);
        assert.ok(help().includes('Ctrl+G ' + t('ui.hints.back', language)));
        assert.ok(help().includes(page));
    }
});
