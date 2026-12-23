import assert from 'node:assert/strict';
import test from 'node:test';
import {
    SHORTCUT_GROUPS, canAssignKey, isShortcutAction, isShortcutDocument, resolveShortcut, sameShortcutBindings,
    setShortcutBinding, shortcutAliases, shortcutConflict, shortcutContexts, shortcutHint, shortcutKeyLabel, shortcutKeys,
    shortcutSchema, type EditorSurface, type ShortcutAction, type ShortcutBindings,
} from '../src/editor/shortcut-map.js';
import type { TextKey } from '../src/editor/text-input.js';

const surfaces = ['terminal', 'native'] as const;
const scopes = ['shared', ...surfaces] as const;

function eventForKey(key: string): TextKey {
    if (key.startsWith('Ctrl+')) return { key: key.slice(5).toLowerCase(), ctrl: true };
    if (key === 'Space') return { key: ' ' };
    if (key === 'Enter') return { key: 'return' };
    if (key === 'Esc') return { key: 'escape' };
    return { key: key.toLowerCase() };
}

test('scoped editing preserves the shared key and distinguishes presets from inheritance', () => {
    const start: ShortcutBindings = Object.freeze({ save: 'J', native: Object.freeze({ close: 'Z' }) });
    const terminal = setShortcutBinding(start, 'terminal', 'save', 'F10');
    const both = setShortcutBinding(terminal, 'native', 'save', null);
    assert.deepEqual(both, { save: 'J', terminal: { save: 'F10' }, native: { close: 'Z', save: null } });
    assert.deepEqual(start, { save: 'J', native: { close: 'Z' } });
    assert.deepEqual(terminal, { save: 'J', terminal: { save: 'F10' }, native: { close: 'Z' } });

    assert.deepEqual(shortcutKeys('terminal', 'list', both, 'save'), ['F10']);
    assert.deepEqual(shortcutKeys('native', 'list', both, 'save'), ['S']);
    for (const surface of surfaces) assert.equal(resolveShortcut(surface, 'list', { key: 'j' }, both), null);

    const inherited = setShortcutBinding(both, 'terminal', 'save', undefined);
    assert.deepEqual(inherited, { save: 'J', native: { close: 'Z', save: null } });
    assert.deepEqual(shortcutKeys('terminal', 'list', inherited, 'save'), ['J']);
    assert.deepEqual(shortcutKeys('native', 'list', inherited, 'save'), ['S']);
    assert.deepEqual(setShortcutBinding(inherited, 'native', 'save', undefined), start);

    const noShared = setShortcutBinding(inherited, 'shared', 'save', undefined);
    assert.deepEqual(noShared, { native: { close: 'Z', save: null } });
    assert.deepEqual(shortcutKeys('terminal', 'list', noShared, 'save'), ['Ctrl+S']);
    assert.deepEqual(shortcutKeys('native', 'list', noShared, 'save'), ['S']);
    assert.deepEqual(setShortcutBinding({}, 'native', 'close', undefined), {});
    const sharedAgain = setShortcutBinding({ save: 'J', native: { save: null } }, 'native', 'save', undefined);
    assert.deepEqual(sharedAgain, { save: 'J' });
    assert.equal(shortcutSchema(sharedAgain), 1);
});

test('key eligibility follows the chosen scope and the fixed keys of its contexts', () => {
    const cases: readonly [ShortcutAction, string, readonly boolean[]][] = [
        ['copy-item', 'Ctrl+D', [false, true, false]],
        ['remove-item', 'Ctrl+X', [false, true, false]],
        ['undo', 'Ctrl+Z', [false, true, false]],
        ['task-identity', 'Ctrl+Z', [true, true, false]],
        ['finish', 'J', [true, false, true]],
        ['preview-width', '5', [false, false, true]],
        ['preview-width', '1', [false, false, false]],
        ['reload-sources', 'Left', [false, false, false]],
        ['save-source', 'Ctrl+/', [false, false, false]],
        ['save-source', 'Ctrl+P', [true, true, true]],
        ['remove-item', 'Delete', [true, true, true]],
        ['reload-profiles', 'Ctrl+/', [true, true, true]],
        ['save', 'Ctrl+G', [false, false, false]],
    ];
    for (const [action, key, expected] of cases) {
        assert.deepEqual(scopes.map(scope => canAssignKey(action, key, scope)), expected, `${action}: ${key}`);
        assert.equal(canAssignKey(action, key), expected[0], `${action}: ${key} defaults to shared`);
    }
    for (let number = 1; number <= 12; number++) {
        const key = `F${number}`;
        assert.deepEqual(scopes.map(scope => canAssignKey('save', key, scope)), [false, true, false], key);
        assert.deepEqual(scopes.map(scope => canAssignKey('reload-tasks', key, scope)), [true, true, false], key);
    }
    for (const key of ['F0', 'F01', 'F13', 'F1\n', 'f1']) assert.equal(canAssignKey('save', key, 'terminal'), false, key);
});

test('conflicts use each surface’s effective keys even when a shared key stays stored', () => {
    const shared: ShortcutBindings = { save: 'Ctrl+A' };
    assert.equal(shortcutConflict(shared)?.surface, 'terminal');
    const terminal = setShortcutBinding(shared, 'terminal', 'save', null);
    assert.equal(shortcutConflict(terminal)?.surface, 'native');
    const both = setShortcutBinding(terminal, 'native', 'save', 'J');
    assert.deepEqual(both, { save: 'Ctrl+A', terminal: { save: null }, native: { save: 'J' } });
    assert.equal(shortcutConflict(both), null);
    assert.equal(isShortcutDocument({ schema_version: 2, bindings: both }), true);
    assert.deepEqual(shortcutKeys('terminal', 'list', both, 'save'), ['Ctrl+S']);
    assert.deepEqual(shortcutKeys('native', 'list', both, 'save'), ['J']);
    const conflict = shortcutConflict(setShortcutBinding(both, 'terminal', 'save', undefined));
    assert.deepEqual(conflict, { surface: 'terminal', context: 'list', key: 'Ctrl+A', first: 'save', second: 'add-item' });
});

test('progress fallback uses the active Save key in the source manager on each surface', () => {
    const bindings: ShortcutBindings = { 'pause-progress': 'Y', native: { save: 'U', 'pause-progress': null } };
    assert.equal(shortcutConflict(bindings), null);
    assert.deepEqual(shortcutKeys('terminal', 'sources', bindings, 'pause-progress'), ['Y']);
    assert.deepEqual(shortcutKeys('native', 'sources', bindings, 'pause-progress'), ['P']);
    assert.deepEqual(shortcutKeys('native', 'packages', bindings, 'pause-progress'), ['U']);
    assert.deepEqual(shortcutConflict(setShortcutBinding(bindings, 'native', 'pause-progress', 'U')), {
        surface: 'native', context: 'sources', key: 'U', first: 'save', second: 'pause-progress',
    });
});

test('newly assignable keys resolve only where supported and respect input events', () => {
    const bindings: ShortcutBindings = {
        'remove-item': 'Delete', 'reload-profiles': 'Ctrl+/', terminal: { 'quick-setup': 'F5' },
    };
    assert.equal(shortcutConflict(bindings), null);
    assert.equal(resolveShortcut('terminal', 'list', { key: 'f5' }, bindings), 'quick-setup');
    assert.equal(resolveShortcut('native', 'list', { key: 'f5' }, bindings), null);
    for (const surface of surfaces) {
        assert.equal(resolveShortcut(surface, 'list', { key: 'delete' }, bindings), 'remove-item');
        for (const key of ['/', '_'])
            assert.equal(resolveShortcut(surface, 'profiles', { key, ctrl: true }, bindings), 'reload-profiles');
        for (const key of ['_', '-'])
            assert.equal(resolveShortcut(surface, 'profiles', { key, ctrl: true, shift: true }, bindings), 'reload-profiles');
        assert.equal(resolveShortcut(surface, 'profiles', { key: '/', ctrl: true, shift: true }, bindings), null);
        for (const flags of [{ text: true }, { paste: true }, { meta: true }, { overflow: true }]) {
            assert.equal(resolveShortcut(surface, 'list', { key: 'delete', ...flags }, bindings), null);
            assert.equal(resolveShortcut(surface, 'profiles', { key: '/', ctrl: true, ...flags }, bindings), null);
        }
    }
});

test('both shortcut schemas accept legacy maps and new mappings use schema 2', () => {
    for (const bindings of [{}, { save: 'Z' }, { 'toggle-item': 'Enter', 'reload-profiles': 'Z' }]) {
        assert.equal(shortcutSchema(bindings), 1);
        for (const schema_version of [1, 2]) assert.equal(isShortcutDocument({ schema_version, bindings }), true);
    }
    const pause = { 'pause-progress': 'M' };
    assert.equal(shortcutSchema(pause), 2);
    assert.equal(isShortcutDocument({ schema_version: 1, bindings: pause }), true);
    assert.equal(isShortcutDocument({ schema_version: 2, bindings: pause }), true);

    for (const bindings of [
        { 'reload-profiles': 'Ctrl+/' }, { save: 'Delete' }, { 'reload-tasks': 'F12' },
        { terminal: { save: 'Ctrl+S' } }, { native: { save: null } },
    ]) {
        const document = { schema_version: shortcutSchema(bindings), bindings };
        assert.equal(document.schema_version, 2);
        assert.equal(isShortcutDocument(JSON.parse(JSON.stringify(document))), true);
        assert.equal(isShortcutDocument({ schema_version: 1, bindings }), false);
    }
});

test('shortcut documents reject malformed entries, collisions and unsupported schema versions', () => {
    const invalid = [
        { schema_version: 0, bindings: {} },
        { schema_version: 3, bindings: {} },
        { schema_version: 2, bindings: {}, extra: true },
        { schema_version: 2, bindings: [] },
        { schema_version: 2, bindings: { save: null } },
        { schema_version: 2, bindings: { terminal: null } },
        { schema_version: 2, bindings: { native: [] } },
        { schema_version: 2, bindings: { terminal: { unknown: 'Z' } } },
        { schema_version: 2, bindings: { native: { 'reload-tasks': 'Z' } } },
        { schema_version: 2, bindings: { native: { 'remove-item': 'Ctrl+X' } } },
        { schema_version: 2, bindings: { save: 'F5' } },
        { schema_version: 2, bindings: { native: { save: 'F5' } } },
        { schema_version: 1, bindings: { save: 'Ctrl+A' } },
        { schema_version: 2, bindings: { native: { save: 'Ctrl+/' } } },
    ];
    for (const document of invalid) assert.equal(isShortcutDocument(document), false, JSON.stringify(document));
});

test('shortcut equality tracks layers and reset markers independently of property order', () => {
    const bindings: ShortcutBindings = { save: 'Z', close: 'B', terminal: { close: 'V', save: null }, native: { save: 'J' } };
    const reordered: ShortcutBindings = { native: { save: 'J' }, close: 'B', terminal: { save: null, close: 'V' }, save: 'Z' };
    assert.equal(sameShortcutBindings(bindings, reordered), true);
    assert.equal(sameShortcutBindings(bindings, setShortcutBinding(bindings, 'terminal', 'save', undefined)), false);
    assert.equal(sameShortcutBindings(bindings, setShortcutBinding(bindings, 'shared', 'save', 'M')), false);
    assert.equal(sameShortcutBindings(bindings, setShortcutBinding(bindings, 'native', 'save', 'M')), false);
});

test('registered contexts, dispatch and hints agree with each surface’s flattened bindings', () => {
    const bindings: ShortcutBindings = {
        close: 'Z', save: 'W', redo: 'J',
        terminal: { save: 'M', 'remove-item': 'Delete', redo: null },
        native: { save: null, 'close-picker': 'J', 'apply-color': 'Ctrl+N' },
    };
    const flattened: Record<EditorSurface, ShortcutBindings> = {
        terminal: { close: 'Z', save: 'M', 'remove-item': 'Delete' },
        native: { close: 'Z', redo: 'J', 'close-picker': 'J', 'apply-color': 'Ctrl+N' },
    };
    assert.equal(shortcutConflict(bindings), null);
    assert.deepEqual(shortcutContexts('terminal', 'close-picker'), []);
    assert.deepEqual(shortcutContexts('native', 'close-picker'), ['picker']);
    assert.deepEqual(shortcutKeys('native', 'tasks', bindings, 'pause-progress'), []);
    assert.deepEqual(shortcutKeys('terminal', 'list', bindings, 'close'), ['Z', 'Esc']);
    assert.deepEqual(shortcutKeys('native', 'list', bindings, 'close'), ['Z']);
    assert.deepEqual(shortcutKeys('native', 'picker', bindings, 'redo'), ['Ctrl+R']);
    assert.deepEqual(shortcutKeys('native', 'list', bindings, 'redo'), ['J']);
    assert.deepEqual(shortcutKeys('native', 'colors', bindings, 'preview-row'), ['Ctrl+P']);
    assert.deepEqual(shortcutKeys('terminal', 'colors', bindings, 'preview-row'), ['Ctrl+N']);
    for (const action of Object.values(SHORTCUT_GROUPS).flat()) {
        assert.equal(isShortcutAction(action), true);
        assert.ok(surfaces.some(surface => shortcutContexts(surface, action).length), action);
        for (const surface of surfaces) for (const context of shortcutContexts(surface, action)) {
            const where = `${surface}/${context}/${action}`;
            const keys = shortcutKeys(surface, context, bindings, action);
            assert.deepEqual(keys, shortcutKeys(surface, context, flattened[surface], action), where);
            assert.ok(keys.length, where);
            assert.equal(shortcutHint(surface, context, bindings, action), shortcutKeyLabel(keys[0]!), where);
            assert.equal(shortcutAliases(surface, context, bindings, action), keys.map(shortcutKeyLabel).join('/'), where);
            for (const key of keys) assert.equal(resolveShortcut(surface, context, eventForKey(key), bindings), action, `${where} ${key}`);
        }
    }
    for (const value of ['shared', ...surfaces, 'Save', 'constructor']) assert.equal(isShortcutAction(value), false, value);
});
