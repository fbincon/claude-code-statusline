import test from 'node:test';
import assert from 'node:assert/strict';
import { globalSettings } from '@fbincon/statusline-core/editor/settings';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { fixture, plain } from './fixtures.js';

test('Settings share the same row positions and keep the surface-specific entries in their own groups', () => {
    const state = fixture(), e = state.editor;
    e.page = 'settings';
    const terminal = state.rows(), native = globalSettings(state, 'native');
    assert.equal(terminal.length, 48);
    assert.equal(native.length, 48);
    assert.equal(new Set(terminal.map(row => row.key)).size, 48);
    assert.deepEqual(terminal.filter((_, index) => index !== 44).map(row => [row.key, row.group, row.labelKey]),
        native.filter((_, index) => index !== 44).map(row => [row.id, row.group, row.labelKey]));
    assert.equal(native[27]!.key, 'settings-subagent-statusline');
    assert.deepEqual([terminal[44]!.key, terminal[44]!.group], ['task-details', 'groups.inspection']);
    assert.deepEqual([native[44]!.key, native[44]!.group], ['preview-background', 'groups.preview']);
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
