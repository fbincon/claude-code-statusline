import test from 'node:test';
import assert from 'node:assert/strict';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { displayWidth } from '@fbincon/statusline-core/unicode/index';
import { KeyDecoder } from '@fbincon/statusline-platform/terminal/input';
import { ansiFrame, frame } from '../src/drawing.js';
import type { State } from '../src/state.js';
import { fixture, plain } from './fixtures.js';

test('typing Ctrl+C during shortcut capture preserves the staged binding and display draft', () => {
  const state = fixture(), editor = state.editor;
  const press = (key: string, ctrl = false) => state.key({ key, ctrl });
  press('return');
  assert.equal(state.modified, true);
  const draft = structuredClone(editor.draft), history = structuredClone(editor.history);
  editor.shortcuts.open();
  press('return'); press('z');
  press('down'); press('down'); press('return');
  const panel = editor.shortcuts.panel!;
  assert.equal(panel.selected, 'close');
  assert.equal(press('c', true), null);
  assert.equal(panel.capture, true);
  assert.equal(panel.message?.key, 'shortcuts.interrupt-key');
  assert.deepEqual(panel.draft, { save: 'Z' });
  assert.deepEqual(editor.shortcuts.snapshot.bindings, {});
  assert.deepEqual(editor.draft, draft);
  assert.deepEqual(editor.history, history);
  press('g', true);
  assert.equal(panel.capture, false);
  assert.equal(press('c', true), 'interrupt');
});

test('distinguishable modifier combinations preserve the draft, capture, and active text input', () => {
  const state = fixture(), editor = state.editor, decoder = new KeyDecoder();
  const press = (bytes: string) => decoder.push(bytes).map(event => state.key(event));
  press(' ');
  const dirty = structuredClone(editor.draft), history = structuredClone(editor.history);
  for (const bytes of ['\x1b[115;6u', '\x1b[99;6u', '\x1b[103;6u', '\x1b[116;6u', '\x1b[13;5u'])
    assert.deepEqual(press(bytes), [null]);
  assert.equal(editor.changeReview, null);
  assert.deepEqual(editor.draft, dirty);
  assert.deepEqual(editor.history, history);
  assert.deepEqual(press('\x13'), ['save']);

  editor.shortcuts.open();
  press('\r');
  const panel = editor.shortcuts.panel!;
  for (const bytes of ['\x1bs', '\x1b\r', '\x1b[99;6u', '\x1b[103;6u', '\x1b[115;6u', '\x1b[13;5u']) {
    assert.deepEqual(press(bytes), [null]);
    assert.equal(panel.capture, true);
    assert.equal(panel.message?.key, 'shortcuts.unsupported-modifiers');
    assert.deepEqual(panel.draft, {});
  }
  press('\x07');
  press('\x07');
  assert.equal(editor.shortcuts.panel, null);

  editor.page = 'settings';
  editor.setting = 'import-file';
  press('\r');
  press('\x15');
  press('input.json');
  for (const bytes of ['\x1b[13;5u', '\x1b[27;3;13~', '\x1b[1;2D', '\x1b[103;6u', '\x1b[99;6u'])
    assert.deepEqual(press(bytes), [null]);
  assert.equal(state.key({ key: 'return', ctrl: true }), null);
  assert.equal(editor.pendingTransfer, null);
  assert.equal(state.input?.kind === 'path' && state.input.buffer, 'input.json');
  assert.deepEqual(press('\r'), ['transfer']);

  press('\x07');
  state.key({ key: 'escape' });
  press('\x1b[B');
  assert.equal(state.exitChoice, 'discard');
  assert.deepEqual(press('\x1b[13;6u\x1b[103;6u\x1b[99;6u'), [null, null, null]);
  assert.equal(state.exitChoice, 'discard');
  assert.deepEqual(editor.draft, dirty);
  assert.deepEqual(press('\r'), ['cancel']);
});

test('terminal function keys, Delete, and Ctrl+/ run their bindings outside text input', () => {
  const state = fixture(), editor = state.editor, decoder = new KeyDecoder();
  const press = (bytes: string) => decoder.push(bytes).map(event => state.key(event));
  const baseline = structuredClone(editor.draft);
  assert.deepEqual(press('\x1b[15~\x1f'), [null, null]);
  assert.equal(editor.search.main, '');
  assert.deepEqual(editor.draft, baseline);

  editor.shortcuts.snapshot = { ...editor.shortcuts.snapshot, schema_version: 2,
    bindings: { terminal: { save: 'F5' }, undo: 'Ctrl+/', 'preview-scenario': 'Delete' } };
  press(' ');
  assert.deepEqual(press('\x1b[15~'), ['save']);
  press('\x1b[3~');
  assert.equal(editor.previewScenario, 'warning');
  press('/');
  press('query');
  assert.deepEqual(press('\x1b[15~\x1f'), [null, null]);
  assert.equal(state.input?.kind, 'search');
  assert.equal(editor.search.main, 'query');
  press('\x1b[H\x1b[3~');
  assert.equal(editor.search.main, 'uery');
  assert.equal(editor.previewScenario, 'warning');
  assert.equal(editor.modified, true);
  press('\x07');
  assert.deepEqual(press('\x1f'), [null]);
  assert.deepEqual(editor.draft, baseline);
  for (const bytes of ['\x1b[47;5u', '\x1b[27;5;47~']) {
    press(' ');
    assert.equal(editor.modified, true);
    assert.deepEqual(press(bytes), [null]);
    assert.deepEqual(editor.draft, baseline);
  }
});

test('moving the external text caret preserves suffix columns and editing preserves literal spaces', () => {
  const state = fixture(), e = state.editor;
  const press = (key: string, ctrl = false) => state.key({ key, ctrl });
  const original = '中文 é👩🏽‍💻后z';
  press('e', true);
  press('return');
  press('u', true);
  state.key({ key: original, paste: true });

  const inputRow = () => {
    const row = frame(state, 120, 30).rows.find(row => row.some(span => span.reverse && span.text.includes('Custom label:')));
    assert.ok(row);
    return row;
  };
  const endText = inputRow().map(span => span.text).join('');
  const valueStart = endText.indexOf(original);
  assert.ok(valueStart >= 0);
  assert.deepEqual(inputRow().filter(span => span.reverse).map(span => span.text), ['› Custom label:', ' ']);
  let offset = original.length;
  for (const target of ['z', '后', '👩🏽‍💻', 'é', ' ']) {
    press('left');
    offset -= target.length;
    const row = inputRow();
    assert.equal(row.map(span => span.text).join(''), endText);
    const column = displayWidth(endText.slice(0, valueStart + offset));
    const caret = row.find((_, index) => displayWidth(row.slice(0, index).map(span => span.text).join('')) === column);
    assert.ok(caret);
    assert.equal(caret.text, target);
    assert.equal(caret.reverse, true);
    assert.deepEqual(row.filter(span => span.reverse).map(span => span.text), ['› Custom label:', target]);
  }
  assert.equal(state.input?.edit?.value, original);
  assert.equal(e.history.undo.length, 0);

  press('home');
  press('right');
  press('delete');
  state.key({ key: '标记', paste: true });
  const accepted = '中标记 é👩🏽‍💻后z';
  assert.ok(inputRow().map(span => span.text).join('').includes(accepted));
  press('return');
  assert.equal(e.instance('main', e.selected.main)!.options.label, accepted);
  assert.equal(e.history.undo.length, 1);
  press('return');
  press('home');
  press('delete');
  press('escape');
  assert.equal(e.instance('main', e.selected.main)!.options.label, accepted);
  assert.equal(e.history.undo.length, 1);
});

test('external search keeps the caret visible in monochrome on the existing text', () => {
  const state = fixture();
  const query = 'ab 中é';
  state.key({ key: '/' });
  state.key({ key: query, paste: true });
  state.key({ key: 'left' });
  state.key({ key: 'left' });
  const screen = frame(state, 64, 18);
  const row = screen.rows[3]!;
  const field = t('catalog.search.field', 'en') + ' [';
  assert.ok(row.map(span => span.text).join('').startsWith(field + query));
  assert.ok(row.some(span => span.text.includes(']')));
  assert.deepEqual(row.filter(span => span.reverse).map(span => span.text), ['中']);
  assert.ok(ansiFrame(screen, 0).includes('\x1b[7m中'));
  state.key({ key: 'return' });
  assert.equal(state.editor.search.main, query);
});

test('the external search field retains its grapheme caret and closing boundary during input errors', () => {
  const state = fixture('zh-CN');
  const query = '界👩🏽‍💻é'.repeat(18);
  state.key({ key: '/' });
  state.key({ key: query, paste: true });
  state.key({ key: 'left' });
  const before = frame(state, 64, 18).rows[3]!;
  const field = before.map(span => span.text).join('');
  assert.ok(field.startsWith(t('catalog.search.field', 'zh-CN') + ' ['));
  assert.ok(field.includes(']'));
  assert.ok(!field.includes(query));
  assert.deepEqual(before.filter(span => span.reverse).map(span => span.text), ['é']);

  state.key({ key: '界'.repeat(256), paste: true });
  const lines = plain(state, 64, 18);
  assert.equal(lines[3], field);
  assert.ok(lines.some(line => line.includes(t('input.limit', 'zh-CN', { limit: 256 }))));
  assert.equal(state.editor.search.main, query);
  assert.equal(state.input?.kind, 'search');
  assert.equal(state.modified, false);
});

test('remapped printable keys, spaces and pasted control names stay in search until cancellation', () => {
  for (const cancel of [{ key: 'escape' }, { key: 'g', ctrl: true }]) {
    const state = fixture(), e = state.editor;
    e.shortcuts.snapshot.bindings = { search: 'Y', 'item-details': 'M', save: 'Z' };
    state.key({ key: 'e' });
    state.key({ key: 'down' });
    const original = e.listContext('main');
    const draft = structuredClone(e.draft), history = structuredClone(e.history);

    state.key({ key: 'y' });
    state.key({ key: 'u', ctrl: true });
    for (const key of ['m', 'z', ' ']) assert.equal(state.key({ key }), null);
    for (const key of ['up', 'down', 'pageup', 'pagedown', 'tab', 'return']) {
      assert.equal(state.key({ key, paste: true }), null);
      assert.equal(state.input?.kind, 'search', key);
    }
    state.key({ key: 'tab', shift: true });
    state.key({ key: 'x', ctrl: true });
    assert.equal(e.listContext('main').search, 'mz updownpageuppagedowntabreturn');
    assert.equal(e.listContext('main').selected, '');
    assert.equal(e.detail, null);
    assert.equal(state.input?.kind, 'search');

    assert.equal(state.key(cancel), null);
    assert.equal(state.input, null);
    assert.deepEqual(e.listContext('main'), original);
    assert.deepEqual(e.draft, draft);
    assert.deepEqual(e.history, history);
  }
});

function assertEndCaret(state: State, value: string): void {
  const line = state.inputDisplay(32);
  assert.equal(line.text, value + ' ');
  assert.deepEqual(line.caret, { start: value.length, end: value.length + 1 });
}

test('Enter adjusts each original boolean or choice setting and records one undo step', () => {
  for (const setting of ['colors', 'palette', 'directory-style', 'separator-style', 'scope-labels', 'vim-indicator', 'custom-subagent-rows']) {
    const state = fixture(), e = state.editor;
    e.page = 'settings';
    e.setting = setting;
    const original = structuredClone(e.draft);
    assert.equal(state.key({ key: 'return' }), null, setting);
    assert.equal(state.input, null, setting);
    const adjusted = structuredClone(e.draft);
    assert.notDeepEqual(adjusted, original, setting);
    assert.equal(e.history.undo.length, 1, setting);
    state.key({ key: 'z', ctrl: true });
    assert.deepEqual(e.draft, original, setting);
    state.key({ key: ' ' });
    assert.deepEqual(e.draft, adjusted, setting);
  }
});

test('Enter opens prefilled numeric Settings, with draft-only acceptance and cancel', () => {
  const state = fixture(), e = state.editor;
  const key = (key: string, ctrl = false) => state.key({ key, ctrl });
  e.page = 'settings';
  e.setting = 'padding';
  const original = structuredClone(e.draft), generation = e.mutationGeneration;
  assert.equal(key('return'), null);
  assertEndCaret(state, '0');
  assert.equal(state.modified, false);
  assert.deepEqual(e.draft, original);
  assert.equal(e.mutationGeneration, generation);
  assert.equal(e.history.undo.length, 0);
  assert.equal(key('s', true), null);
  key('u', true);
  key('1');
  key('2');
  assert.equal(e.draft.host.padding, 12);
  assert.equal(e.history.undo.length, 0);
  assert.equal(key('return'), null);
  assert.equal(state.input, null);
  assert.equal(e.history.undo.length, 1);
  assert.deepEqual(e.baseline.draft, original);

  for (const [cancel, ctrl] of [['g', true], ['escape', false]] as const) {
    key('return');
    assertEndCaret(state, '12');
    key('backspace');
    assert.equal(e.draft.host.padding, 1);
    key(cancel, ctrl);
    assert.equal(state.input, null);
    assert.equal(e.draft.host.padding, 12);
    assert.equal(e.history.undo.length, 1);
  }
  key('return');
  key('return');
  assert.equal(e.history.undo.length, 1);
  key('z', true);
  assert.equal(e.draft.host.padding, 0);
  key('r', true);
  assert.equal(e.draft.host.padding, 12);
  assert.equal(key('s', true), 'save');
});

test('refresh numeric editing accepts seconds and event, while event and save remaps act outside input', () => {
  const state = fixture(), e = state.editor;
  const key = (key: string, ctrl = false) => state.key({ key, ctrl });
  e.page = 'settings';
  e.setting = 'refresh_interval';
  key('e');
  assert.equal(e.draft.host.refresh_interval, 'event');
  assert.equal(e.history.undo.length, 1);
  key('return');
  assertEndCaret(state, 'event');
  key('u', true);
  state.key({ key: '3601', paste: true });
  assert.equal(key('return'), null);
  assertEndCaret(state, '3601');
  assert.equal(e.draft.host.refresh_interval, 'event');
  assert.equal(e.history.undo.length, 1);
  key('g', true);

  key('4');
  key('5');
  assertEndCaret(state, '45');
  assert.equal(key('return'), null);
  assert.equal(e.draft.host.refresh_interval, 45);
  assert.equal(e.history.undo.length, 2);

  e.shortcuts.snapshot.bindings = { save: 'Ctrl+Q', 'event-refresh': 'J' };
  key('return');
  assertEndCaret(state, '45');
  assert.equal(key('q', true), null);
  key('u', true);
  state.key({ key: 'event', paste: true });
  assert.equal(key('return'), null);
  assert.equal(state.input, null);
  assert.equal(e.draft.host.refresh_interval, 'event');
  assert.equal(e.history.undo.length, 3);
  key('left');
  assert.equal(e.draft.host.refresh_interval, 3600);
  key('e');
  assert.equal(e.draft.host.refresh_interval, 3600);
  key('j');
  assert.equal(e.draft.host.refresh_interval, 'event');
  assert.equal(e.baseline.draft.host.refresh_interval, 1);
  assert.equal(key('q', true), 'save');
});

test('paste cannot save, navigate, accept import or cancel; over-limit text is explained', () => {
  const state=fixture();
  for(const key of ['s','1','return','escape','a']) assert.equal(state.key({key,paste:true}),null);
  state.key({key:'/'}); state.key({key:'escape',paste:true});
  assert.equal(state.editor.search.main,'escape');
  state.key({key:'界'.repeat(256),paste:true});
  assert.equal(state.editor.search.main,'escape');
  assert.equal(state.localized.message?.key,'input.limit');
  state.key({key:'A\nS',paste:true});
  assert.equal(state.localized.message?.key,'input.invalid');
});

test('dirty quit defaults to the draft, including after resize; only a real choice discards', () => {
  const state=fixture(),e=state.editor;
  assert.equal(state.key({key:'escape'}),'cancel');
  state.key({key:' '}); const draft=structuredClone(e.draft), history=structuredClone(e.history);
  for (const size of [[80,24],[32,12],[12,2]] as const) {
    const key=(value: string, modifiers = {})=>state.key({key:value,...modifiers},size[0],size[1]);
    assert.equal(key('escape'),null); assert.equal(state.exitChoice,'keep');
    assert(plain(state,size[0],size[1]).some(line=>line.includes('› Continue')));
    for (const type of ['text','paste','meta']) for(const value of ['down','return','escape','d']) key(value,{[type]:true});
    assert.equal(state.exitChoice,'keep'); key('return'); assert.equal(state.exitChoice,null);
    key('escape'); key('down'); assert.equal(state.exitChoice,'discard'); key('escape'); assert.equal(state.exitChoice,null);
    assert.deepEqual(e.draft,draft); assert.deepEqual(e.history,history);
    key('escape'); key('down'); assert.equal(key('return'),'cancel');
  }
});
