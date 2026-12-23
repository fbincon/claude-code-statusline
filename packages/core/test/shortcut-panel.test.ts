import assert from 'node:assert/strict';
import test from 'node:test';
import { PROTOCOL_VERSION } from '../src/contracts/ui.js';
import { BackendError, parseResponse } from '../src/editor/backend.js';
import { isBindingMap, resolveShortcut, setShortcutBinding, shortcutConflict,
  type EditorSurface, type ShortcutBindings } from '../src/editor/shortcut-map.js';
import { suggestedShortcutKeys } from '../src/editor/shortcut-review.js';
import { EditorShortcuts, shortcutPanelView } from '../src/editor/shortcut-settings.js';
import type { TextKey } from '../src/editor/text-input.js';
import { LANGUAGES, t, text, type Language } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';

function setup(surface: EditorSurface, bindings: ShortcutBindings = {}, language: Language = 'en') {
  const editor = new EditorShortcuts(surface);
  editor.snapshot.bindings = bindings;
  editor.open();
  const panel = editor.panel!;
  const press = (key: string, flags: Partial<TextKey> = {}) => editor.key({ key, ...flags }, language, 32, 12);
  const back = () => press('g', { ctrl: true });
  const filter = (query: string) => {
    press('/');
    press('u', { ctrl: true });
    press(query, { paste: true });
    press('return');
  };
  const rows = (width = 32, height = 12) => {
    const view = shortcutPanelView(editor, language, width, height);
    const where = [surface, language, width, height, panel.scope].join('/');
    const labels = view.toolbar.map(spans => spans.map(span => span.text).join(''));
    assert.ok(labels.length + view.body.length <= view.bottomOffset, where + ': vertical overflow');
    for (const row of [...labels, ...view.body.map(row => row.text), ...view.bottom.map(row => row.text)])
      assert.ok(displayWidth(row) <= view.innerWidth, where + ': ' + row);
    for (const row of view.footer) assert.ok(displayWidth(row.text) <= width, where + ': ' + row.text);
    return [...labels, ...[...view.body, ...view.bottom, ...view.footer].map(row => row.text)].join('\n');
  };
  return { editor, panel, press, back, filter, rows };
}

for (const surface of ['terminal', 'native'] as const) {
  test(surface + ' stages a shared key, override and explicit preset without mutating active bindings', async () => {
    const { editor, panel, press, rows, back } = setup(surface, { native: { close: 'Z' } });
    press('return');
    press('j');
    press('right');
    assert.equal(panel.scope, 'terminal');
    press('return');
    press('f5');
    press('right');
    assert.equal(panel.scope, 'native');
    press('backspace');
    const next = { save: 'J', native: { close: 'Z', save: null }, terminal: { save: 'F5' } };
    assert.deepEqual(panel.draft, next);
    assert.deepEqual({ ...editor.snapshot.bindings }, { native: { close: 'Z' } });
    assert.equal(editor.action('list', { key: 'f5' }), null);
    press('?');
    assert.match(rows(110, 34), /Ctrl\+S → F5/);
    back();
    press('tab');
    assert.equal(press('return'), 'save-shortcuts');
    await editor.perform('save-shortcuts', async (op, payload) => {
      assert.equal(op, 'set_editor_shortcuts');
      assert.deepEqual(payload, { bindings: next, expected_revision: null });
      return { schema_version: 2, bindings: next, revision: 'a'.repeat(64), warning: null };
    });
    assert.equal(editor.modified, false);
    assert.equal(editor.hint('list', 'save'), surface === 'terminal' ? 'F5' : 'S');
    press('tab');
    press('delete');
    assert.deepEqual(panel.draft.native, { close: 'Z' });
    assert.equal(editor.snapshot.bindings.native?.save, null);
    press('tab'); press('right'); press('return');
    assert.deepEqual(panel.draft, { save: 'J', terminal: { save: 'F5' } });
    assert.deepEqual(editor.snapshot.bindings, next);
    back();
    press('down'); press('return');
    assert.equal(editor.panel, null);
    assert.deepEqual(editor.snapshot.bindings, next);
  });

  test(surface + ' scopes enforce reachable keys and filter only actions that belong to the chosen editor', () => {
    const { panel, press, filter, rows } = setup(surface);
    press('return');
    press('f8');
    assert.equal(panel.message?.key, 'shortcuts.function-keys');
    press('x', { ctrl: true });
    assert.equal(panel.message?.key, 'shortcuts.host-key');
    press('g', { ctrl: true });
    filter('task-search');
    assert.equal(panel.selected, 'task-search');
    press('left');
    assert.equal(panel.scope, 'native');
    assert.equal(panel.selected, null);
    assert.match(rows(), /No matching actions/);
    press('left');
    assert.equal(panel.scope, 'terminal');
    assert.equal(panel.selected, 'task-search');
    filter('remove-item');
    press('return');
    assert.doesNotMatch(rows(), /Claude reserves/);
    press('x', { ctrl: true });
    assert.deepEqual({ ...panel.draft }, { terminal: { 'remove-item': 'Ctrl+X' } });
    press('right'); press('return'); press('delete');
    assert.deepEqual(panel.draft.native, { 'remove-item': 'Delete' });
  });

  test(surface + ' finds indirect key changes, marks affected rows, and explains the effective binding by page', () => {
    const { panel, press, filter, rows, back } = setup(surface);
    filter('close-picker');
    assert.equal(panel.selected, 'close-picker');
    press('return');
    press('r', { ctrl: true });
    filter('Ctrl+T');
    press('home');
    assert.equal(panel.selected, 'redo');
    assert.match(rows(100, 30), /Redo\s+\* Ctrl\+R/);
    press('?');
    assert.match(rows(110, 34), /Ctrl\+R → Ctrl\+T · Component catalog/);
    assert.match(rows(110, 34), /Close component catalog/);
    back();
    const saved = setup(surface, panel.draft);
    saved.filter('Ctrl+T');
    saved.press('home');
    assert.match(saved.rows(100, 30), /Client Ctrl\+R \/ Ctrl\+T \/ R/);

    const progress = setup(surface, { 'close-packages': 'U' });
    progress.filter('pause-progress');
    assert.match(progress.rows(110, 34), /U \/ P/);
    progress.press('?');
    assert.match(progress.rows(110, 34), /P · Version and installation/);
  });

  test(surface + ' retains a searchable shared key when both editors override it', () => {
    const { panel, press, filter, rows, back } = setup(surface, { save: 'Ctrl+Q', terminal: { save: 'F5' }, native: { save: null } });
    filter('ctrl + q');
    assert.equal(panel.selected, 'save');
    assert.match(rows(92, 24), /\[Shared Ctrl\+Q\]/);
    press('return'); press('m');
    press('?');
    const detail = rows(120, 25);
    assert.match(detail, /Shared · Ctrl\+Q → M/);
    assert.match(detail, /Terminal editor · F5/);
    assert.match(detail, /In-session editor · Preset/);
    back();
    filter('F5');
    assert.equal(panel.selected, 'save');
    press('right');
    assert.match(rows(92, 24), /\[Terminal F5\]/);
    press('right');
    assert.equal(panel.selected, null);
    filter('save');
    assert.match(rows(), /Client Preset/);
    press('delete');
    assert.match(rows(), /Client Inherit/);
  });

  test(surface + ' reviews conflicts, moves to the other action, and restores the filter for a swap', () => {
    const { panel, press, filter, rows, back } = setup(surface);
    filter('save display');
    press('return'); press('a', { ctrl: true });
    press('tab');
    assert.equal(press('return'), null);
    assert.ok(panel.review);
    assert.match(rows(100, 30), /Configured components/);
    assert.match(rows(100, 30), /Open component catalog/);
    press('right');
    assert.match(rows(100, 30), /In-session editor/);
    press('left'); press('return');
    assert.equal(panel.selected, 'add-item');
    assert.equal(panel.query, '');
    press('return'); press('s', { ctrl: true });
    assert.equal(shortcutConflict(panel.draft), null);
    back();
    assert.equal(panel.selected, 'save');
    assert.equal(panel.query, 'save display');
    assert.deepEqual(panel.draft, { save: 'Ctrl+A', 'add-item': 'Ctrl+S' });
    press('tab');
    assert.equal(press('return'), 'save-shortcuts');
  });
}

test('all languages can read both conflicting actions, assigned key and page at minimum size after filtering', () => {
  const compact = (s: string) => s.replace(/\s+/gu, '');
  for (const language of LANGUAGES) for (const surface of ['native', 'terminal'] as const) {
    const { rows, press, panel, filter, back } = setup(surface, {}, language);
    rows();
    filter('save');
    press('return'); press('a', { ctrl: true });
    const summary = compact(rows());
    const first = compact(t('shortcuts.action.save', language));
    const second = compact(t('shortcuts.action.add-item', language));
    const where = surface + '/' + language;
    assert.ok(summary.includes('?') && summary.includes('Ctrl+A'), where + summary);
    assert.ok(summary.includes(first) && summary.includes(second), where + summary);
    press('tab');
    assert.equal(press('return'), null);
    let page = rows();
    for (let i = 0; i < 20; i++) {
      const start = panel.review!.scroll;
      press('down');
      if (start === panel.review!.scroll) break;
      page += '\n' + rows();
    }
    press('end');
    assert.ok(panel.review);
    rows();
    for (const expected of [first, second, compact(t('composition.configured_title', language))])
      assert.ok(compact(page).includes(expected), where + page);
    back();
    assert.equal(panel.query, 'save');
    assert.deepEqual(panel.draft, { save: 'Ctrl+A' });
    press('tab'); press('delete');
    for (const _ of [0, 1]) {
      press('right');
      const controls = rows();
      assert.ok(controls.includes('Delete') && controls.includes('Backspace'), where + controls);
      rows(48, 16);
      rows(80, 24);
      press('return'); press('s', { ctrl: true, shift: true });
      assert.ok(compact(rows()).includes(compact(t('shortcuts.unsupported-modifiers', language))));
      back();
    }
  }
});

test('suggestions avoid existing commands, fixed keys and collisions on the other editor', () => {
  const draft = { save: 'Ctrl+A', native: { history: 'J' } };
  const keys = suggestedShortcutKeys(draft, 'shared', 'save');
  assert.equal(keys.length, 3);
  assert.ok(!keys.includes('J'));
  for (const key of keys) {
    const next = setShortcutBinding(draft, 'shared', 'save', key);
    assert.ok(isBindingMap(next));
    assert.equal(shortcutConflict(next), null);
    for (const surface of ['native', 'terminal'] as const)
      assert.equal(resolveShortcut(surface, 'list', { key }, next), 'save');
  }
});

test('reviewing reuse shortcuts describes the page without announcing a draft change', () => {
  for (const language of LANGUAGES) {
    const { filter, press, rows } = setup('native', {}, language);
    filter('reuse-sources');
    press('?');
    const detail = rows(120, 30);
    assert.ok(detail.includes(t('shortcuts.reuse-result', language)), language);
    assert.ok(!detail.includes(t('reuse.accepted', language)), language);
  }
});

test('a future format warning stays visible even if the temporary keys conflict', () => {
  for (const language of LANGUAGES) {
    const { editor, panel, filter, press, rows } = setup('terminal', {}, language);
    editor.snapshot.warning = text('shortcuts.future');
    editor.snapshot.revision = '3'.repeat(64);
    filter('save');
    press('return'); press('a', { ctrl: true });
    assert.ok(shortcutConflict(panel.draft));
    press('tab');
    assert.equal(press('return'), null);
    const compact = (s: string) => s.replace(/\s+/gu, '');
    assert.ok(compact(rows()).includes(compact(t('shortcuts.future', language))), language + '\n' + rows());
    assert.equal(panel.review, null);
  }
});

test('an explicit save normalizes a compatible higher schema or a stored empty document', () => {
  for (const bindings of [{ save: 'Z' }, {}]) {
    const { editor, press } = setup('native', bindings);
    editor.snapshot.schema_version = 'save' in bindings ? 2 : 1;
    editor.snapshot.revision = '1'.repeat(64);
    assert.equal(editor.modified, false);
    press('tab');
    assert.equal(press('return'), 'save-shortcuts');
  }
  const { editor } = setup('terminal', { undo: 'Ctrl+/' });
  assert.equal(editor.hint('list', 'undo', 'redo'), 'Ctrl+/ / Ctrl+R');
  editor.snapshot.bindings = { close: '/' };
  assert.equal(editor.aliases('list', 'close'), '/ / Esc');
});

test('schema 2 wire reads and writes remain strict and a legacy pause save needs an upgraded readback', async () => {
  const reply = (schema_version: number, bindings: unknown, revision: string | null = '1'.repeat(64)) => ({ exitCode: 0, stderr: '', stdout: JSON.stringify({
    protocol_version: PROTOCOL_VERSION, result: { schema_version, bindings, revision, warning: null },
  }) });
  assert.equal(parseResponse('read_editor_shortcuts', reply(2, {})).revision, '1'.repeat(64));
  assert.equal(parseResponse('set_editor_shortcuts', reply(1, {}, null)).revision, null);
  assert.throws(() => parseResponse('read_editor_shortcuts', reply(2, {}, null)), BackendError);
  assert.throws(() => parseResponse('set_editor_shortcuts', reply(1, {})), BackendError);
  const valid = { terminal: { save: 'F5' }, native: { save: null } };
  for (const op of ['set_editor_shortcuts', 'read_editor_shortcuts'] as const) {
    assert.deepEqual(parseResponse(op, reply(2, valid)).bindings, valid);
    assert.throws(() => parseResponse(op, reply(1, valid)), BackendError);
    assert.throws(() => parseResponse(op, reply(2, { 'event-refresh': 'Enter' })), BackendError);
    assert.throws(() => parseResponse(op, reply(2, { terminal: { save: 'Ctrl+A' } })), BackendError);
  }
  const legacy = { 'pause-progress': 'M' };
  const { editor, press, panel } = setup('native', legacy);
  editor.snapshot.revision = '1'.repeat(64);
  press('tab');
  assert.equal(press('return'), 'save-shortcuts');
  await editor.perform('save-shortcuts', async op => {
    if (op === 'set_editor_shortcuts') throw new BackendError('backend_timeout', text('shortcuts.unknown'));
    return editor.snapshot;
  });
  assert.notEqual(panel.message?.key, 'shortcuts.saved');
  assert.equal(editor.snapshot.schema_version, 1);
});
