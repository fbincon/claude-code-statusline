import test from 'node:test';
import assert from 'node:assert/strict';
import { BackendError, parseResponse } from '../src/editor/backend.js';
import { PROTOCOL_VERSION } from '../src/contracts/ui.js';
import { LANGUAGES, t, text } from '../src/i18n/messages.js';
import { editorLineSpans, hintLine, wrapEditorLine } from '../src/editor/hints.js';
import { displayWidth } from '../src/unicode/index.js';
import { SHORTCUT_GROUPS, isBindingMap, listedShortcut, readShortcutBindings, resolveShortcut, shortcutAliases, shortcutConflict, shortcutHint } from '../src/editor/shortcut-map.js';
import { EditorShortcuts, shortcutPanelView } from '../src/editor/shortcut-settings.js';

function panelText(keys: EditorShortcuts, language: 'en' | 'zh-CN' = 'en', width = 32, height = 12): string {
    const panel = shortcutPanelView(keys, language, width, height);
    return [panel.toolbar.flat().map(span => span.text).join(''), ...[...panel.body, ...panel.bottom, ...panel.footer].map(row => row.text)].join(' ');
}

test('presets are reachable and shared overrides replace context-specific aliases', () => {
    assert.equal(shortcutConflict({}), null);
    for (const action of Object.values(SHORTCUT_GROUPS).flat())
        assert.ok(listedShortcut('terminal', action, {}) || listedShortcut('native', action, {}), action);
    assert.equal(resolveShortcut('native', 'list', { key: 'A', ctrl: true }, {}), 'add-item');
    assert.equal(resolveShortcut('native', 'list', { key: '_', ctrl: true }, {}), 'undo');
    const bindings = { save: 'Z', undo: 'Ctrl+Q', 'toggle-item': 'Enter', 'move-left': 'Right', 'move-right': 'Left' } as const;
    assert.ok(isBindingMap(bindings));
    assert.equal(shortcutConflict(bindings), null);
    for (const surface of ['terminal', 'native'] as const) {
        assert.equal(resolveShortcut(surface, 'list', { key: 'z' }, bindings), 'save');
        assert.equal(resolveShortcut(surface, 'list', { key: 's', ctrl: surface === 'terminal' }, bindings), null);
        assert.equal(resolveShortcut(surface, 'list', { key: 'right' }, bindings), 'move-left');
        assert.equal(resolveShortcut(surface, 'settings', { key: 'right' }, bindings), null);
        assert.equal(resolveShortcut(surface, 'list', { key: 'return' }, bindings), 'toggle-item');
        assert.equal(resolveShortcut(surface, 'history', { key: 'q', ctrl: true }, bindings), 'undo');
        for (const flags of [{ paste: true }, { text: true }, { meta: true }, { overflow: true }])
            assert.equal(resolveShortcut(surface, 'list', { key: 'z', ...flags }, bindings), null);
    }
    assert.equal(resolveShortcut('native', 'list', { key: '/', ctrl: true }, bindings), null);
});

test('progress pause preserves previous U bindings and shares remaps only on progress pages', () => {
    const bindings = { 'reload-tasks': 'U', 'task-search': 'P', 'close-packages': 'U', save: 'U' };
    assert.deepEqual(readShortcutBindings(bindings), { bindings, warning: null });
    for (const [surface, context, pause, previous] of [
        ['terminal', 'tasks', 'T', 'reload-tasks'],
        ['native', 'packages', 'P', 'close-packages'],
        ['terminal', 'sources', 'P', null],
    ] as const) {
        assert.equal(shortcutHint(surface, context, {}, 'pause-progress'), 'U');
        assert.equal(shortcutHint(surface, context, bindings, 'pause-progress'), pause);
        assert.equal(resolveShortcut(surface, context, { key: 'u' }, bindings), previous);
        assert.equal(resolveShortcut(surface, context, { key: pause }, bindings), 'pause-progress');
        assert.equal(resolveShortcut(surface, context, { key: 'm' }, { 'pause-progress': 'M' }), 'pause-progress');
        for (const flags of [{ paste: true }, { text: true }, { meta: true }, { overflow: true }])
            assert.equal(resolveShortcut(surface, context, { key: 'u', ...flags }, {}), null);
    }
    for (const key of ['S', 'Ctrl+S', 'R', 'Q', 'E']) assert(shortcutConflict({ 'pause-progress': key }), key);
    assert(!isBindingMap({ 'pause-progress': 'J' }));
    assert.equal(resolveShortcut('terminal', 'history', { key: 'u' }, {}), 'undo');
    assert.equal(resolveShortcut('native', 'list', { key: 'u' }, {}), null);
});

test('configured lists share toggle keys and keep their own save bindings', () => {
    for (const surface of ['terminal', 'native'] as const) {
        const saveKey = { key: 's', ctrl: surface === 'terminal' };
        const saveLabel = surface === 'terminal' ? 'Ctrl+S' : 'S';
        assert.equal(resolveShortcut(surface, 'list', { key: 'return' }, {}), 'toggle-item');
        assert.equal(resolveShortcut(surface, 'list', { key: ' ' }, {}), 'toggle-item');
        assert.equal(resolveShortcut(surface, 'list', saveKey, {}), 'save');
        assert.equal(shortcutAliases(surface, 'list', {}, 'toggle-item'), 'Enter/Space');
        assert.equal(shortcutHint(surface, 'list', {}, 'save'), saveLabel);
        assert.equal(shortcutAliases(surface, 'list', {}, 'save'), saveLabel);
        for (const context of ['picker', 'settings', 'detail', 'layout'] as const)
            assert.equal(resolveShortcut(surface, context, { key: 'return' }, {}), null);
    }
});

test('catalogs use the editor history shortcuts and respect remaps and text input flags', () => {
    for (const surface of ['terminal', 'native'] as const) {
        const undo = surface === 'terminal' ? 'z' : '/';
        assert.equal(resolveShortcut(surface, 'picker', { key: undo, ctrl: true }, {}), 'undo');
        assert.equal(resolveShortcut(surface, 'picker', { key: 'r', ctrl: true }, {}), 'redo');
        const bindings = { undo: 'J', redo: 'M' };
        assert.equal(shortcutConflict(bindings), null);
        assert.equal(resolveShortcut(surface, 'picker', { key: undo, ctrl: true }, bindings), null);
        assert.equal(resolveShortcut(surface, 'picker', { key: 'j' }, bindings), 'undo');
        assert.equal(resolveShortcut(surface, 'picker', { key: 'm' }, bindings), 'redo');
        for (const flags of [{ paste: true }, { text: true }, { meta: true }, { overflow: true }])
            assert.equal(resolveShortcut(surface, 'picker', { key: 'j', ...flags }, bindings), null);
    }
    assert.equal(resolveShortcut('native', 'picker', { key: '_', ctrl: true }, {}), 'undo');
});

test('Native catalog Back keeps saved shortcuts and only the conflicting catalog history key falls back', () => {
    for (const [bindings, history, back, alternate] of [
        [{ 'close-picker': 'Ctrl+R' }, 'redo', 'Ctrl+R', 'Ctrl+T'],
        [{ undo: 'J', 'close-picker': 'J' }, 'undo', 'J', 'Ctrl+/'],
        [{ undo: 'Q', close: 'M', 'close-history': 'H' }, 'undo', 'Q', 'Ctrl+/'],
        [{ redo: 'J', 'close-picker': 'J', 'item-details': 'Ctrl+R', save: 'Ctrl+N', 'preview-row': 'Ctrl+Q', history: 'W', category: 'Ctrl+T' }, 'redo', 'J', 'Ctrl+W'],
    ] as const) {
        const key = (binding: string) => ({ key: binding.at(-1)!.toLowerCase(), ctrl: binding.startsWith('Ctrl+') });
        assert.deepEqual(readShortcutBindings(bindings), { bindings, warning: null });
        assert.equal(shortcutHint('native', 'picker', bindings, history), alternate);
        assert.equal(shortcutHint('native', 'picker', bindings, 'close-picker'), back);
        assert.equal(resolveShortcut('native', 'picker', key(back), bindings), 'close-picker');
        assert.equal(resolveShortcut('native', 'picker', key(alternate), bindings), history);
        for (const surface of ['terminal', 'native'] as const)
            assert.equal(resolveShortcut(surface, 'list', key(back), bindings), history);
        assert.equal(resolveShortcut('terminal', 'picker', key(back), bindings), history);
    }
    assert.ok(shortcutConflict({ undo: 'J', redo: 'J' }));
    assert.deepEqual(readShortcutBindings({ undo: 'Ctrl+Z', 'close-picker': 'Ctrl+R' }),
        { bindings: { 'close-picker': 'Ctrl+R' }, warning: text('shortcuts.ignored-bindings', { keys: 'Ctrl+Z' }) });
});

test('group and color paging preserve existing color apply bindings even when both actions use the same key', () => {
    for (const surface of ['terminal', 'native'] as const) {
        for (const [bindings, group, color, apply] of [
            [{}, 'Ctrl+N', 'Ctrl+N', 'Ctrl+S'],
            [{ 'preview-row': 'J', 'apply-color': 'M' }, 'J', 'J', 'M'],
            [{ 'preview-row': 'J', 'apply-color': 'J' }, 'J', 'Ctrl+N', 'J'],
            [{ 'apply-color': 'Ctrl+N' }, 'Ctrl+N', 'Ctrl+P', 'Ctrl+N'],
        ] as const) {
            assert.equal(shortcutConflict(bindings), null);
            assert.deepEqual(readShortcutBindings(bindings), { bindings, warning: null });
            for (const [context, action, label] of [
                ['groups', 'preview-row', group], ['colors', 'preview-row', color], ['colors', 'apply-color', apply],
            ] as const) {
                assert.equal(shortcutHint(surface, context, bindings, action), label);
                const event = { key: label.at(-1)!.toLowerCase(), ctrl: label.startsWith('Ctrl+') };
                assert.equal(resolveShortcut(surface, context, event, bindings), action);
                assert.equal(resolveShortcut(surface, context, { ...event, text: true }, bindings), null);
            }
        }
    }
});

test('shortcut settings expose the active and pending color paging keys on both surfaces', () => {
    for (const surface of ['terminal', 'native'] as const) for (const language of ['en', 'zh-CN'] as const) {
        const keys = new EditorShortcuts(surface);
        keys.snapshot.bindings = { 'apply-color': 'Ctrl+N' };
        keys.open();
        keys.key({ key: '/' }, language, 32, 12);
        keys.key({ key: 'Ctrl+P', paste: true }, language, 32, 12);
        keys.key({ key: 'return' }, language, 32, 12);
        keys.key({ key: 'end' }, language, 32, 12);
        assert.equal(keys.panel!.selected, 'preview-row');
        const active = { general: 'Ctrl+N', colors: 'Ctrl+P' };
        assert(panelText(keys, language).includes(t('shortcuts.preview-row-context', language, active)));
        keys.panel!.draft['apply-color'] = 'J';
        assert(panelText(keys, language).includes(t('shortcuts.preview-row-context-active', language, active)));
        assert(panelText(keys, language).includes(t('shortcuts.preview-row-context-pending', language, { ...active, colors: 'Ctrl+N' })));
        assert.equal(keys.action('colors', { key: 'p', ctrl: true }), 'preview-row');
        assert.equal(keys.action('colors', { key: 'n', ctrl: true }), 'apply-color');
    }
});

test('terminal Settings reserve Enter and use the active save binding', () => {
    const remapped = { save: 'Z' };
    for (const context of ['settings', 'numeric-settings', 'refresh-settings'] as const) {
        assert.equal(resolveShortcut('terminal', context, { key: 'return' }, {}), null);
        assert.equal(resolveShortcut('terminal', context, { key: 'return' }, remapped), null);
        assert.equal(resolveShortcut('terminal', context, { key: 's', ctrl: true }, {}), 'save');
        assert.equal(resolveShortcut('terminal', context, { key: 's', ctrl: true }, remapped), null);
        assert.equal(resolveShortcut('terminal', context, { key: 'z' }, remapped), 'save');
        assert.equal(shortcutAliases('terminal', context, {}, 'save'), 'Ctrl+S');
        assert.equal(shortcutAliases('terminal', context, remapped, 'save'), 'Z');
    }
});

test('refresh event mode retains its preset and accepts remaps that leave field keys free', () => {
    for (const key of ['Space', 'Left', 'Right', '0', '9']) {
        const bindings = { save: 'Z', 'event-refresh': key };
        assert.equal(isBindingMap(bindings), false, key);
        assert.equal(readShortcutBindings(bindings), null, key);
    }
    assert.equal(isBindingMap({ save: 'Z', 'event-refresh': 'Enter' }), false);
    assert.equal(readShortcutBindings({ 'event-refresh': 'Enter' }), null, 'Enter already belonged to the old Save preset');
    assert.equal(resolveShortcut('terminal', 'refresh-settings', { key: 'e' }, {}), 'event-refresh');
    assert.equal(resolveShortcut('terminal', 'numeric-settings', { key: 'e' }, {}), null);
    assert.equal(resolveShortcut('native', 'settings', { key: 'e' }, {}), null);
    const remapped = { save: 'Z', 'event-refresh': 'J' };
    assert.deepEqual(readShortcutBindings(remapped), { bindings: remapped, warning: null });
    assert.equal(resolveShortcut('terminal', 'refresh-settings', { key: 'e' }, remapped), null);
    assert.equal(resolveShortcut('terminal', 'refresh-settings', { key: 'j' }, remapped), 'event-refresh');
});

test('existing shared remaps keep precedence over the configured list presets', () => {
    const remapped = { save: 'Z', 'toggle-item': 'T', 'add-item': 'Enter' };
    const spaceOnly = { 'toggle-item': 'Space' };
    for (const bindings of [remapped, spaceOnly])
        assert.deepEqual(readShortcutBindings(bindings), { bindings, warning: null });
    for (const surface of ['terminal', 'native'] as const) {
        assert.equal(resolveShortcut(surface, 'list', { key: 'return' }, remapped), 'add-item');
        assert.equal(resolveShortcut(surface, 'list', { key: 't' }, remapped), 'toggle-item');
        assert.equal(shortcutAliases(surface, 'list', remapped, 'save'), 'Z');
        assert.equal(resolveShortcut(surface, 'list', { key: 'return' }, spaceOnly), null);
        assert.equal(shortcutAliases(surface, 'list', spaceOnly, 'toggle-item'), 'Space');
    }
    const enterOnly = { 'toggle-item': 'Enter' };
    assert.deepEqual(readShortcutBindings(enterOnly), { bindings: enterOnly, warning: null });
    assert.equal(shortcutAliases('terminal', 'list', enterOnly, 'toggle-item'), 'Enter');
});

test('conflicts include defaults and the other editor while disjoint contexts can reuse keys', () => {
    assert.deepEqual(shortcutConflict({ save: 'Ctrl+A' }), { surface: 'terminal', context: 'list', key: 'Ctrl+A', first: 'save', second: 'add-item' });
    assert.equal(shortcutConflict({ save: 'Z', 'reload-profiles': 'Z' }), null);
    for (const bindings of [{ save: 'Tab' }, { save: 'Ctrl+G' }, { save: 'Ctrl+H' }, { save: '1' }, { save: 'Enter' },
        { 'save-source': 'Z' }, { 'task-search': 'K' }, { 'open-unknown': 'Q' }, { save: 'Z\n' }, { save: 'Ctrl+Z\n' }])
        assert.equal(isBindingMap(bindings), false, JSON.stringify(bindings));
});

test('host-owned keys are available for terminal-only actions and terminal presets', () => {
    const entries = [
        { key: 'd', action: 'copy-item', terminalOnly: 'task-identity' },
        { key: 'x', action: 'remove-item', terminalOnly: 'task-filter' },
        { key: 'z', action: 'undo', terminalOnly: 'task-evidence' },
    ] as const;
    for (const { key, action, terminalOnly } of entries) {
        const token = 'Ctrl+' + key.toUpperCase();
        const bindings = { [terminalOnly]: token };
        assert.ok(isBindingMap(bindings));
        assert.equal(shortcutConflict(bindings), null);
        assert.equal(isBindingMap({ [action]: token }), false);
        assert.equal(isBindingMap({ 'reload-profiles': token }), false);
        assert.equal(resolveShortcut('terminal', 'list', { key, ctrl: true }, {}), action);
        assert.equal(resolveShortcut('terminal', 'tasks', { key, ctrl: true }, bindings), terminalOnly);
        assert.equal(resolveShortcut('native', 'list', { key, ctrl: true }, {}), null);
        assert.ok(!listedShortcut('native', action, {}).includes(token));
    }
    assert.equal(resolveShortcut('native', 'list', { key: 'd' }, {}), 'copy-item');
    assert.equal(resolveShortcut('native', 'list', { key: 'x' }, {}), 'remove-item');
    assert.equal(resolveShortcut('native', 'list', { key: '_', ctrl: true }, {}), 'undo');
});

test('terminal Esc remains a fallback for remapped close in ordinary editor contexts', () => {
    const bindings = { close: 'Z' };
    assert.equal(shortcutConflict(bindings), null);
    for (const context of ['list', 'detail', 'settings', 'layout'] as const) {
        assert.equal(shortcutAliases('terminal', context, bindings, 'close'), 'Z/Esc');
        assert.equal(resolveShortcut('terminal', context, { key: 'escape' }, bindings), 'close');
        assert.equal(resolveShortcut('terminal', context, { key: 'Z' }, bindings), 'close');
        assert.equal(resolveShortcut('native', context, { key: 'escape' }, bindings), null);
        assert.equal(resolveShortcut('native', context, { key: 'Q' }, bindings), null);
    }
    assert.equal(resolveShortcut('terminal', 'picker', { key: 'escape' }, bindings), null);
});

test('legacy reads preserve valid overrides while restoring presets and strict saves reject host keys', () => {
    const bindings = { save: 'Z', undo: 'Ctrl+Z', redo: 'U', 'reload-profiles': 'Ctrl+D', 'reload-sources': 'Ctrl+X', 'task-identity': 'Ctrl+D' };
    const compatible = readShortcutBindings(bindings);
    assert.deepEqual(compatible?.bindings, { save: 'Z', 'task-identity': 'Ctrl+D' });
    assert.equal(compatible?.warning?.key, 'shortcuts.ignored-bindings');
    assert.deepEqual(compatible?.warning?.params, { keys: 'Ctrl+Z, Ctrl+D, Ctrl+X, U' });
    assert.equal(readShortcutBindings({ save: 'Ctrl+D' }), null, 'The old terminal preset also conflicted');
    assert.equal(readShortcutBindings({ finish: 'Ctrl+X' }), null, 'The old Client preset also conflicted');
    assert.equal(readShortcutBindings({ save: '1' }), null);
    assert.equal(readShortcutBindings({ undo: 'Ctrl+Z', redo: 'U', 'open-unknown': 'O' }), null);
    assert.equal(readShortcutBindings({ 'toggle-item': 'Enter', 'reload-profiles': 'Ctrl+D' }), null, 'The old terminal Enter save also conflicted');
    const result = { schema_version: 1, bindings, revision: '1'.repeat(64), warning: null };
    const response = { exitCode: 0, stdout: JSON.stringify({ protocol_version: PROTOCOL_VERSION, result }), stderr: '' };
    assert.deepEqual(parseResponse('read_editor_shortcuts', response), { ...result, ...compatible });
    assert.throws(() => parseResponse('set_editor_shortcuts', response), BackendError);
});

test('retired source arrows and refresh Enter preserve bindings valid in their editor generation', () => {
    for (const arrow of ['Left', 'Right']) {
        const previous = { 'toggle-item': 'Enter', search: 'T', 'reload-sources': arrow };
        assert.equal(isBindingMap(previous), false);
        const projected = readShortcutBindings(previous);
        assert.deepEqual(projected, { bindings: { 'toggle-item': 'Enter', search: 'T' },
            warning: text('shortcuts.ignored-bindings', { keys: arrow }) });
        for (const surface of ['native', 'terminal'] as const) {
            assert.equal(resolveShortcut(surface, 'sources', { key: arrow.toLowerCase() }, projected!.bindings), null);
            assert.equal(resolveShortcut(surface, 'sources', { key: 'r' }, projected!.bindings), 'reload-sources');
        }
    }
    const previous = { save: 'Z', search: 'T', history: 'E', sources: 'Ctrl+T', 'event-refresh': 'Enter', 'reload-sources': 'Left' };
    const projected = readShortcutBindings(previous);
    assert.deepEqual(projected, { bindings: { save: 'Z', search: 'T' },
        warning: text('shortcuts.ignored-bindings', { keys: 'Enter, Left, E, Ctrl+T' }) });
    assert.equal(resolveShortcut('terminal', 'refresh-settings', { key: 'return' }, projected!.bindings), null);
    assert.equal(resolveShortcut('terminal', 'refresh-settings', { key: 'e' }, projected!.bindings), 'event-refresh');

    const oldest = { save: 'Z', search: 'T', undo: 'Ctrl+Z', redo: 'U', 'event-refresh': 'Enter', 'reload-sources': 'Right' };
    assert.deepEqual(readShortcutBindings(oldest), { bindings: { save: 'Z', search: 'T' },
        warning: text('shortcuts.ignored-bindings', { keys: 'Ctrl+Z, Enter, Right, U' }) });
    for (const invalid of [
        { 'event-refresh': 'Enter', 'reload-sources': 'Right' },
        { ...previous, history: 'B', sources: 'B' },
        { ...oldest, unknown: 'M' },
        { 'toggle-item': 'Enter', undo: 'Ctrl+Z', 'reload-sources': 'Left' },
    ]) assert.equal(readShortcutBindings(invalid), null);
});

test('protocol 33 reads combine prior and current compatibility warnings while writes remain strict', () => {
    const reply = (bindings: unknown, warning: unknown) => ({ exitCode: 0, stderr: '', stdout: JSON.stringify({
        protocol_version: PROTOCOL_VERSION, result: { schema_version: 1, bindings, revision: 'a'.repeat(64), warning },
    }) });
    const previous = { save: 'Z', search: 'T', 'event-refresh': 'Enter', 'reload-sources': 'Right' };
    const skipped = text('shortcuts.ignored-bindings', { keys: 'Ctrl+Z, U' });
    const merged = parseResponse('read_editor_shortcuts', reply(previous, skipped));
    assert.deepEqual(merged, { schema_version: 1, revision: 'a'.repeat(64), bindings: { save: 'Z', search: 'T' },
        warning: text('shortcuts.ignored-bindings', { keys: 'Ctrl+Z, U, Enter, Right' }) });
    assert.deepEqual(parseResponse('read_editor_shortcuts', reply(merged.bindings, merged.warning)), merged);
    assert.throws(() => parseResponse('read_editor_shortcuts', reply({ 'event-refresh': 'Enter' }, skipped)), BackendError);
    assert.throws(() => parseResponse('read_editor_shortcuts', reply({ ...previous, undo: 'Ctrl+Z' }, skipped)), BackendError);
    assert.throws(() => parseResponse('set_editor_shortcuts', reply(previous, null)), BackendError);
});

test('shortcut settings keep staging, conflict advice and reset separate from active keys', async () => {
    const keys = new EditorShortcuts('native');
    keys.open();
    const press = (key: string, ctrl = false) => keys.key({ key, ctrl }, 'en', 32, 12);
    press('return');
    assert.match(panelText(keys), /Claude reserves Ctrl\+D, Ctrl\+X, Ctrl\+Z/);
    keys.key({ key: 'P', text: true }, 'en', 32, 12);
    assert.equal(keys.panel!.capture, true);
    press('d', true);
    assert.equal(keys.panel!.capture, true);
    assert.equal(keys.panel!.message?.key, 'shortcuts.host-key');
    assert.deepEqual(keys.panel!.draft, {});
    press('a', true);
    assert.match(panelText(keys), /Terminal editor.*Ctrl\+A.*Save display.*Open component catalog/);
    assert.equal(press('tab'), null);
    assert.equal(press('return'), null);
    press('tab'); press('delete');
    assert.deepEqual(keys.panel!.draft, {});
    press('return'); press('z'); press('tab');
    assert.equal(keys.action('list', { key: 's' }), 'save');
    assert.equal(press('return'), 'save-shortcuts');
    const revision = '1'.repeat(64);
    await keys.perform('save-shortcuts', async (operation, payload) => {
        assert.equal(operation, 'set_editor_shortcuts');
        assert.deepEqual(payload, { bindings: { save: 'Z' }, expected_revision: null });
        return { schema_version: 1, bindings: { save: 'Z' }, revision, warning: null };
    });
    assert.equal(keys.action('list', { key: 'z' }), 'save');
    press('down'); press('return');
    assert.deepEqual(keys.panel!.draft, {});
    assert.equal(keys.action('list', { key: 'z' }), 'save');
    press('g', true); press('return'); // Keep editing is initially selected.
    assert.ok(keys.panel);
    press('g', true); press('down'); press('return');
    assert.equal(keys.panel, null);
    assert.equal(keys.action('list', { key: 'z' }), 'save');
});

test('filter input matches labels and action IDs, preserves selection, and leaves commands available', () => {
    const keys = new EditorShortcuts('terminal');
    keys.open();
    const panel = keys.panel!;
    const press = (key: string, flags = {}) => keys.key({ key, ...flags }, 'zh-CN', 32, 12);
    press('down');
    assert.equal(panel.selected, 'finish');
    press('/');
    press('撤销', { text: true });
    assert.equal(panel.selected, 'undo');
    press('g', { ctrl: true });
    assert.equal(panel.selected, 'finish');
    assert.equal(panel.query, '');

    press('/');
    press('task-evidence', { paste: true });
    press('return');
    assert.equal(panel.selected, 'task-evidence');
    assert.equal(panel.query, 'task-evidence');
    for (const [width, height] of [[32, 12], [96, 30]] as const) {
        const view = shortcutPanelView(keys, 'zh-CN', width, height);
        assert.ok(view.body.some(row => row.selected && row.text.includes(t('shortcuts.action.task-evidence', 'zh-CN'))));
        assert.deepEqual(view.body.filter(row => row.kind === 'group').map(row => row.text.split(/ +/u)[1]), ['任务详情']);
    }
    press('return');
    press('z');
    assert.deepEqual(panel.draft, { 'task-evidence': 'Z' });

    press('/');
    press('u', { ctrl: true });
    press('此查询没有结果', { paste: true });
    press('return');
    press('return');
    press('delete');
    assert.equal(panel.selected, null);
    assert.equal(panel.capture, false);
    const empty = shortcutPanelView(keys, 'zh-CN', 32, 12);
    assert.ok(empty.body.some(row => row.text.includes('没有匹配的动作')));
    assert.ok(empty.body.every(row => row.kind !== 'group'));
    assert.deepEqual(empty.toolbar[0]?.map(span => span.text.trim()), ['[保存]', '[恢复预设]', '[读已保存]']);
    press('tab');
    assert.equal(press('return'), 'save-shortcuts');
    assert.deepEqual(panel.draft, { 'task-evidence': 'Z' });
});

test('Chinese task action names fit the minimum shortcut list without losing their labels', () => {
    for (const language of ['zh-CN', 'zh-TW', 'zh-HK'] as const) {
        for (const action of ['task-evidence', 'task-identity', 'task-filter', 'task-search'] as const) {
            const editor = new EditorShortcuts('terminal');
            editor.open();
            for (const event of [{ key: '/' }, { key: action, paste: true }, { key: 'return' }])
                editor.key(event, language, 32, 12);
            const label = t('shortcuts.action.' + action, language);
            const row = shortcutPanelView(editor, language, 32, 12).body.find(item => item.selected);
            assert.equal(editor.panel!.selected, action);
            assert.ok(row?.text.includes(label), language + ' ' + label + ' ' + row?.text);
        }
    }
});

test('shortcut filtering finds a page by its title and by active, default or staged key', () => {
    for (const surface of ['terminal', 'native'] as const) for (const language of ['en', 'zh-CN'] as const) {
        const editor = new EditorShortcuts(surface);
        editor.snapshot.bindings = { sources: 'J' };
        editor.open();
        const panel = editor.panel!;
        const press = (key: string, flags = {}) => editor.key({ key, ...flags }, language, 32, 12);
        const filter = (query: string) => {
            press('/');
            press('u', { ctrl: true });
            press(query, { paste: true });
            press('return');
        };
        filter(t('sources.title', language));
        assert.equal(panel.selected, 'sources');
        filter('Ctrl+Y');
        assert.equal(panel.selected, 'sources');
        filter('J');
        assert.equal(panel.selected, 'sources');
        press('return');
        press('q', { ctrl: true });
        filter('ctrl + q');
        assert.equal(panel.selected, 'sources');
        assert.equal(editor.action('list', { key: 'j' }), 'sources');
        assert.equal(editor.action('list', { key: 'q', ctrl: true }), null);
        press('delete');
        assert.ok(!shortcutPanelView(editor, language, 32, 12).body.some(row => row.selected));
        press('return');
        assert.equal(panel.selected, null);
        assert.equal(panel.capture, false);
    }
});

test('shortcut settings put common editor and component actions first', () => {
    const keys = new EditorShortcuts('terminal');
    keys.open();
    for (const action of [
        'save', 'finish', 'close', 'undo', 'redo', 'history', 'reload', 'retry-preview',
        'toggle-item', 'search', 'category', 'item-details', 'add-item', 'copy-item', 'remove-item',
    ]) {
        assert.equal(keys.panel!.selected, action);
        keys.key({ key: 'down' }, 'en', 32, 12);
    }
});

test('shortcut settings show each editor’s save key at narrow widths', () => {
    for (const surface of ['terminal', 'native'] as const) {
        for (const language of ['en', 'zh-CN'] as const) {
            const keys = new EditorShortcuts(surface);
            keys.open();
            const tr = (key: string) => t('shortcuts.' + key, language);
            const selected = shortcutPanelView(keys, language, 32, 12).body.find(row => row.selected);
            assert.equal(selected?.text.replace(/ +/gu, ' '), `› ${tr('action.save')} ${surface === 'terminal' ? 'Ctrl+S' : 'S'}`);
            assert.ok(panelText(keys, language).includes(`${tr('terminal-short')} Ctrl+S [Ctrl+S]`));
            assert.ok(panelText(keys, language).includes(`${tr('native-short')} S [S]`));
            keys.panel!.draft.save = 'Z';
            const live = surface === 'terminal' ? 'Ctrl+S' : 'S';
            const staged = shortcutPanelView(keys, language, 32, 12);
            assert.match(staged.body.find(row => row.selected)!.text, new RegExp('\\* ' + live.replace('+', '\\+') + '$'));
            assert.ok(panelText(keys, language).includes(t('shortcuts.active-binding', language, {keys: live})));
            assert.ok(panelText(keys, language).includes(t('shortcuts.pending-binding', language, {keys: 'Z'})));
            assert.ok(panelText(keys, language).includes(t('shortcuts.pending-save-help', language, {tab: 'Tab', enter: 'Enter'})));
            assert.ok(panelText(keys, language).includes(t('shortcuts.back-help', language, { back: 'Ctrl+G' })));
        }
    }
});

test('shortcut tables align their columns and preserve list selection across toolbar focus', () => {
    const offset = (row: string, part: string) => displayWidth(row.slice(0, row.lastIndexOf(part)));
    for (const language of LANGUAGES) for (const surface of ['terminal', 'native'] as const) {
        const editor = new EditorShortcuts(surface);
        editor.open();
        editor.panel!.draft.save = 'Z';
        for (const columns of [79, 80, 120]) {
            const view = shortcutPanelView(editor, language, columns, 24);
            const heading = view.body.find(row => row.kind === 'columns')!.text;
            const selected = view.body.find(row => row.selected)!.text;
            const current = t('shortcuts.current-key', language).trim();
            assert.equal(offset(heading, current), displayWidth(selected.slice(0, selected.indexOf('* ') + 2)), language);
            const preset = t('shortcuts.default-key', language);
            assert.equal(heading.endsWith(preset), columns >= 80, language);
            if (columns >= 80) assert.equal(offset(heading, preset), offset(selected, surface === 'terminal' ? 'Ctrl+S' : 'S'), language);
            for (const row of view.body.filter(row => row.kind === 'group')) {
                assert.match(row.text, /^─ .+ ─+$/u);
                assert.equal(displayWidth(row.text), view.innerWidth);
            }
        }
        if (surface === 'terminal') {
            const view = shortcutPanelView(editor, language, 120, 30);
            const other = t('shortcuts.native-short', language);
            assert.ok(view.body.some(row => row.text.includes('F ' + other) && row.text.endsWith('F')));
        }
        editor.key({ key: 'tab' }, language, 32, 12);
        editor.key({ key: 'right' }, language, 32, 12);
        for (const columns of [32, 120]) {
            const view = shortcutPanelView(editor, language, columns, 24);
            const suffix = columns === 32 ? '-short' : '';
            const buttons = view.toolbar[0]!.filter(span => span.kind === 'focused' || span.kind === 'button');
            assert.deepEqual(buttons.map(item => item.text.trim()), ['save', 'restore-all', 'reload'].map((command, index) =>
                (index === 1 ? '›' : '') + '[' + t('shortcuts.' + command + suffix, language) + ']'));
            assert.equal(buttons.filter(item => item.kind === 'focused').length, 1);
            assert.ok(view.toolbar.flat().map(item => item.text).join('').includes(t('shortcuts.focus-list', language, { tab: 'Tab' })));
            assert.ok(view.body.every(row => !row.selected));
            assert.ok(view.bottom.some(row => row.kind === 'detail'));
        }
        editor.key({ key: 'tab' }, language, 32, 12);
        assert.equal(editor.panel!.selected, 'save');
        editor.key({ key: 'tab' }, language, 32, 12, true);
        assert.ok(shortcutPanelView(editor, language, 32, 12).toolbar[0]!
            .some(span => span.kind === 'focused' && span.text.trimStart() === '›[' + t('shortcuts.reload-short', language) + ']'));
        editor.key({ key: 'tab' }, language, 32, 12, true);
        assert.equal(editor.panel!.selected, 'save');
        assert.equal(editor.panel!.command, null);
        assert.deepEqual(editor.snapshot.bindings, {});
    }
});

test('shortcut help keeps complete keys and shows controls for the active panel state', () => {
    for (const language of LANGUAGES) {
        const editor = new EditorShortcuts('terminal');
        editor.open();
        const press = (key: string, ctrl = false, paste = false) => editor.key({ key, ctrl, paste }, language, 32, 12);
        const bold = () => {
            const view = shortcutPanelView(editor, language, 32, 12);
            assert.ok(view.toolbar.length + view.body.length <= view.bottomOffset, language);
            assert.ok(view.toolbar.every(row => displayWidth(row.map(span => span.text).join('')) <= view.innerWidth), language);
            assert.ok([...view.body, ...view.bottom].every(row => displayWidth(row.text) <= view.innerWidth), language);
            assert.ok(view.footer.length <= 3, language);
            return new Set([...view.toolbar.flat().filter(span => span.kind === 'key').map(span => span.text),
                ...view.footer.flatMap(row => editorLineSpans(row, 32)).filter(span => span.bold).map(span => span.text)]);
        };
        const list = bold();
        list.delete('↑↓');
        list.delete('←→');
        list.delete('?');
        assert.deepEqual(list, new Set(['/', 'Enter', 'Delete', 'Tab', 'Ctrl+G']), language);
        const wide = shortcutPanelView(editor, language, 120, 30);
        assert.equal(wide.footer.length, 1, language);
        const range = wide.body.flatMap(row => row.spans ?? []);
        assert.ok(range.some(span => span.kind === 'key' && span.text === '← →'), language);
        assert.ok(range.some(span => span.kind === 'key' && span.text === '?'), language);
        press('/');
        assert.deepEqual(bold(), new Set(['Enter', 'Ctrl+G', 'Ctrl+U']), language);
        press('no-such-action', false, true);
        press('return');
        const noMatches = bold();
        noMatches.delete('←→');
        assert.deepEqual(noMatches, new Set(['/', 'Tab', 'Ctrl+G']), language);
        press('/');
        press('u', true);
        press('return');
        press('return');
        assert.deepEqual(bold(), new Set(['Ctrl+G']), language);
        press('z');
        press('tab');
        const commands = bold();
        commands.delete('?');
        assert.deepEqual(commands, new Set(['←→', 'Enter', 'Tab', 'Ctrl+G']), language);
        press('g', true);
        assert.deepEqual(bold(), new Set(['↑↓', 'Enter', 'Ctrl+G']), language);
        press('g', true);
        editor.panel!.busy = true;
        assert.deepEqual(bold(), new Set(), language);
    }
});

test('only substituted operation keys receive the shortcut style', () => {
    const state = hintLine('package.ui.state_running', 'en', { key: 'Ctrl+G' });
    const line = hintLine('package.ui.job', 'en', { state }, { id: 'Ctrl+G é 中文' });
    assert.deepEqual(editorLineSpans(line, 120).filter(span => span.bold).map(span => span.text), ['Ctrl+G']);
    const wrapped = wrapEditorLine(line, 8);
    assert.ok(wrapped.every(row => displayWidth(row.text) <= 8));
    assert.deepEqual(wrapped.flatMap(row => editorLineSpans(row, 8)).filter(span => span.bold).map(span => span.text), ['Ctrl+G']);
    const clipped = editorLineSpans(line, displayWidth(line.text.slice(0, line.text.lastIndexOf('Ctrl+G'))) + 3);
    assert.ok(clipped.every(span => !span.bold));
});

test('shortcut settings refuse Enter when capturing the refresh event action', () => {
    for (const surface of ['terminal', 'native'] as const) {
        const keys = new EditorShortcuts(surface);
        keys.snapshot.bindings = { save: 'Z' };
        keys.open();
        const press = (key: string, paste = false) => keys.key({ key, paste }, 'en', 32, 12);
        press('/');
        press('event-refresh', true);
        press('return');
        assert.equal(keys.panel!.selected, 'event-refresh');
        assert.match(panelText(keys), /Terminal E \[E\]/);

        press('return');
        press('return');
        assert.equal(keys.panel!.capture, true);
        assert.equal(keys.panel!.message?.key, 'shortcuts.unavailable-key');
        assert.deepEqual(keys.panel!.draft, { save: 'Z' });

        press('j');
        assert.equal(keys.panel!.capture, false);
        assert.equal(keys.panel!.message, null);
        assert.deepEqual(keys.panel!.draft, { save: 'Z', 'event-refresh': 'J' });
        assert.ok(panelText(keys).includes(t('shortcuts.active-binding', 'en', {keys:'E'})));
        assert.ok(panelText(keys).includes(t('shortcuts.pending-binding', 'en', {keys:'J'})));
    }
});

test('page movement uses the action rows visible with wrapped warnings', () => {
    const keys = new EditorShortcuts('terminal');
    keys.open();
    const panel = keys.panel!;
    panel.message = text('shortcuts.read-failed', { detail: 'Simulated long warning. '.repeat(15) });
    for (const [width, height] of [[32, 12], [64, 18], [80, 24]] as const) {
        keys.key({ key: 'home' }, 'en', width, height);
        const view = shortcutPanelView(keys, 'en', width, height);
        const count = view.body.filter(row => row.selected !== undefined).length;
        assert.ok(count > 0);
        assert.ok(view.body.some(row => row.kind === 'group'));
        for (let i = 0; i < count; i++) keys.key({ key: 'down' }, 'en', width, height);
        const expected = panel.selected;
        keys.key({ key: 'home' }, 'en', width, height);
        keys.key({ key: 'pagedown' }, 'en', width, height);
        assert.equal(panel.selected, expected);
        keys.key({ key: 'end' }, 'en', width, height);
        const resized = shortcutPanelView(keys, 'en', 32, 12);
        assert.ok(resized.body.some(row => row.selected));
        assert.ok(resized.body.some(row => row.kind === 'group' && row.text.includes('Task details')));
        keys.key({ key: 'home' }, 'en', width, height);
        assert.equal(panel.selected, 'save');
    }
});

test('an ignored binding warning survives readback and permits an explicit cleanup save', async () => {
    const keys = new EditorShortcuts('terminal'), revision = '1'.repeat(64);
    const warning = text('shortcuts.ignored-bindings', { keys: 'Ctrl+D' });
    const result = { schema_version: 1 as const, bindings: { save: 'Z' }, revision, warning };
    keys.open();
    const press = (key: string, ctrl = false) => keys.key({ key, ctrl }, 'en', 80, 24);
    await keys.perform('read-shortcuts', async () => result);
    assert.equal(keys.panel!.message?.key, warning.key);
    press('g', true);
    assert.equal(keys.panel, null);
    keys.open();
    press('tab');
    assert.equal(press('return'), 'save-shortcuts');
    await keys.perform('save-shortcuts', async (operation, payload) => {
        assert.equal(operation, 'set_editor_shortcuts');
        assert.deepEqual(payload, { bindings: result.bindings, expected_revision: revision });
        return { ...result, revision: '2'.repeat(64), warning: null };
    });
    assert.equal(keys.snapshot.warning, null);
    assert.equal(keys.panel!.message?.key, 'shortcuts.saved');
});

test('a lost save reply is read back without resubmitting and a conflict needs an explicit reload', async () => {
    const keys = new EditorShortcuts('terminal');
    keys.open();
    const panel = keys.panel!, calls: string[] = [], revision = '1'.repeat(64);
    panel.draft.save = 'Z';
    await keys.perform('save-shortcuts', async operation => {
        calls.push(operation);
        if (operation === 'set_editor_shortcuts') throw new BackendError('backend_timeout', 'Timed out');
        return { schema_version: 1, bindings: { save: 'Z' }, revision, warning: null };
    });
    assert.deepEqual(calls, ['set_editor_shortcuts', 'read_editor_shortcuts']);
    assert.equal(keys.snapshot.revision, revision);
    panel.draft.save = 'X'; // Already assigned to Remove in the Client. The backend must not run.
    let requested = false;
    await keys.perform('save-shortcuts', async () => { requested = true; throw new Error('Unreachable'); });
    assert.equal(requested, false);
    assert.equal(panel.needsReload, false);
    panel.draft.save = 'M';
    assert.equal(shortcutConflict(panel.draft), null);
    await keys.perform('save-shortcuts', async () => { throw new BackendError('configuration_conflict', text('shortcuts.changed')); });
    assert.equal(panel.needsReload, true);
    assert.deepEqual(panel.draft, { save: 'M' });
    assert.deepEqual(keys.snapshot.bindings, { save: 'Z' });
});
