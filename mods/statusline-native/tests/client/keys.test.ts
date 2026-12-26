import { expect, test } from 'claude-code/testing';
import type { View } from '../../lib/session.ts';
import { Editor } from '../../lib/editor/draft.ts';
import { handleKey } from '../../lib/client/keys.ts';
import { editorLayout } from '../../ui/client/help.ts';
import { formWindow, pageWindow } from '../../lib/editor/navigation.ts';
import { settingRows } from '../../lib/client/settings.ts';
import { colorDraft } from '../../lib/editor/color-manager.ts';
import { BASE, component, description, readResult } from '../fixtures.ts';

function view(draft = BASE): View {
  return { editor: new Editor(description(), readResult(draft)), input: null, preview: null,
    preferences: [], preferencesError: '', error: '', previewError: '', previewBusy: false,
    message: '', busy: '', uncertain: false };
}

test('Native Settings edit and restore the main session label through the shared draft', () => {
  const state = view(), editor = state.editor!;
  const key = (value: string, ctrl?: true) => handleKey(state, ctrl ? { key: value, ctrl } : { key: value }, 80, 24);
  const type = (value: string) => handleKey(state, { key: value, text: true }, 80, 24);
  key('4');
  editor.setting = 'field:scope_label_style.text';
  key('e', true);
  expect(editor.detail).toBeNull();
  key('return');
  expect(state.input).toEqual({ kind: 'field', key: editor.setting, buffer: '', original: '' });
  type('🦊'.repeat(65));
  expect(state.localized?.message?.key).toBe('input.limit');
  type('会话 🦊');
  key('return');
  expect(editor.draft.display.scope_label_style.text).toBe('会话 🦊');
  expect(editor.history.undo).toHaveLength(1);
  key('return');
  key('u', true);
  key('return');
  expect(editor.draft.display.scope_label_style.text).toBeNull();
  key('/', true);
  expect(editor.draft.display.scope_label_style.text).toBe('会话 🦊');
  key('r', true);
  expect(editor.draft.display.scope_label_style.text).toBeNull();

  for (const field of ['foreground', 'background'] as const) {
    editor.setting = 'field:scope_label_style.' + field;
    const original = editor.history.undo.length;
    key('return');
    expect(editor.colors?.kind).toBe('solid');
    key('down');
    key('return');
    expect(colorDraft(editor).display.scope_label_style[field]).toBe('default');
    expect(editor.draft.display.scope_label_style[field]).toBeNull();
    key('g', true);
    expect(editor.colors).toBeNull();
    expect(editor.history.undo).toHaveLength(original);

    key('return');
    key('down');
    key('down');
    key('return');
    key('s', true);
    expect(editor.draft.display.scope_label_style[field]).toBe('ansi:0');
    expect(editor.history.undo).toHaveLength(original + 1);
    expect(editor.baseline.draft.display.scope_label_style[field]).toBeNull();
    expect(editor.setting).toBe('field:scope_label_style.' + field);
  }
  expect(key('s')).toBe('save');
});

test('native undo alternative and redo retain text-input and pending-save boundaries', () => {
  const state=view(),e=state.editor!,count=e.draft.display.instances.length;
  handleKey(state,{key:'r',ctrl:true},80,24);expect(state.localized?.message?.key).toBe('history.no_redo');
  e.instanceAction('main','copy');
  for (const event of [{ key: '/', ctrl: true }, { key: '_', ctrl: true }, { key: '_', ctrl: true, shift: true }] as const) {
    handleKey(state,event,80,24);expect(e.draft.display.instances.length).toBe(count);
    expect(state.localized?.message?.key).toBe('history.counts');
    handleKey(state,{key:'r',ctrl:true},80,24);expect(e.draft.display.instances.length).toBe(count+1);
  }
  handleKey(state,{key:'z',ctrl:true},80,24);expect(e.draft.display.instances.length).toBe(count+1);
  handleKey(state,{key:'t',ctrl:true},80,24);
  handleKey(state,{key:'r'},80,24);expect(e.changeReview?.message?.key).toBe('history.no_redo');
  handleKey(state,{key:'u'},80,24);handleKey(state,{key:'u'},80,24);expect(e.changeReview?.message?.key).toBe('history.no_undo');
  handleKey(state,{key:'r'},80,24);handleKey(state,{key:'q'},80,24);expect(e.changeReview).toBeNull();
  state.input={kind:'search',scope:'main',original:'',selected:e.selected.main};handleKey(state,{key:'_',ctrl:true},80,24);expect(e.draft.display.instances.length).toBe(count+1);
  state.input=null;state.uncertain=true;handleKey(state,{key:'_',ctrl:true},80,24);expect(e.draft.display.instances.length).toBe(count+1);
});

test('Native undo of an added component returns focus to an available layout field', () => {
  for (const review of [false, true]) {
    const state = view(), e = state.editor!;
    const key = (value: string, ctrl = false) => handleKey(state, ctrl ? { key: value, ctrl: true } : { key: value }, 80, 24);
    key('d');
    const id = e.selected.main;
    key('3');
    e.setting = `fit:${id}:max_width`;
    expect(settingRows(state).some(row => row.key === e.setting)).toBe(true);
    if (review) {
      key('t', true);
      key('u');
      expect(e.changeReview).not.toBeNull();
      key('q');
    } else key('/', true);
    expect(e.instance('main', id)).toBeUndefined();
    expect(e.page).toBe('layout');
    expect(e.setting).toBe('layout.mode');
  }
});

test('returning from a renamed Native component leaves no hidden selection in a filtered list', () => {
  const state = view(), e = state.editor!, id = e.selected.main;
  const key = (value: string, ctrl = false) => handleKey(state, ctrl ? { key: value, ctrl: true } : { key: value }, 80, 24);
  e.instance('main', id)!.options.label = 'Only This ZQY';
  e.filter('main', 'Only This ZQY');
  expect(e.selected.main).toBe(id);
  key('e', true);
  key('return');
  key('u', true);
  handleKey(state, { key: 'Renamed', text: true }, 80, 24);
  key('return');
  expect(e.instance('main', id)?.options.label).toBe('Renamed');
  key('g', true);
  expect(e.detail).toBeNull();
  expect(e.search.main).toBe('Only This ZQY');
  expect(e.selected.main).toBe('');
  key('space');
  expect(e.instance('main', id)?.enabled).toBe(true);
});

test('native catalog history preserves Back overrides and leaves input and save states in control', () => {
  const state = view(), e = state.editor!;
  const type = 'model-with-effort';
  const key = (value: string, ctrl = false) => handleKey(state, ctrl ? { key: value, ctrl: true } : { key: value }, 80, 24);
  e.shortcuts.snapshot.bindings = { undo: 'J', 'close-picker': 'Ctrl+R' };
  e.chooseCategory('main', 'test');
  e.filter('main', type);
  key('a');
  const context = { scope: 'main', search: type, category: 'test', selected: type };
  key('j');
  expect(state.localized?.message?.key).toBe('history.no_undo');
  key('return');
  expect(e.instance('main', type)?.enabled).toBe(false);
  key('t', true);
  expect(state.localized?.message?.key).toBe('history.no_redo');
  expect(e.picker?.notice).toBeNull();

  key('/');
  key('j');
  expect(e.picker?.search).toBe(type + 'j');
  key('g', true);
  key('f', true);
  key('j');
  key('g', true);
  key('e', true);
  key('j');
  expect(e.guidanceScroll).toBe(0);
  key('g', true);
  state.busy = 'Saving';
  key('j');
  state.busy = '';
  state.uncertain = true;
  key('j');
  state.uncertain = false;
  expect(e.history.undo.length).toBe(1);
  expect(e.picker).toMatchObject(context);
  key('j');
  expect(e.instance('main', type)?.enabled).toBe(true);
  key('t', true);
  expect(e.instance('main', type)?.enabled).toBe(false);
  key('r', true);
  expect(e.picker).toBeNull();
  key('j');
  expect(e.instance('main', type)?.enabled).toBe(true);
});

test('diagnosis path input owns keys while changes remain undoable in the editor', () => {
  const state = view(), e = state.editor!, count = e.draft.display.instances.length;
  handleKey(state,{key:'d'},80,24);
  handleKey(state,{key:'l',ctrl:true},80,24);
  handleKey(state,{key:'return'},80,24);
  handleKey(state,{key:'abc',text:true},80,24);
  for (const key of ['_', '/', 'r', 't', 'b', 'y', 'o', 'a', 'd', 'x']) {
    expect(handleKey(state,{key,ctrl:true},80,24)).toBeNull();
    expect(e.diagnosis?.input?.value).toBe('abc');
    expect(e.draft.display.instances.length).toBe(count+1);
    expect(e.history.undo.length).toBe(1); expect(e.history.redo.length).toBe(0);
    expect(e.changeReview).toBeNull();
  }
  handleKey(state,{key:'g',ctrl:true},80,24); handleKey(state,{key:'g',ctrl:true},80,24);
  handleKey(state,{key:'/',ctrl:true},80,24); expect(e.draft.display.instances.length).toBe(count);
});

test('search input uses the same 256-codepoint limit as the external editor', () => {
  const state=view(), e=state.editor!;
  e.search.main='😀'.repeat(255);
  state.input={kind:'search',scope:'main',original:'',selected:e.selected.main};
  handleKey(state,{key:'界'},80,24);
  handleKey(state,{key:'x'},80,24);
  expect([...e.search.main].length).toBe(256);
  expect(e.search.main.endsWith('界')).toBe(true);
});

test('the first vertical arrow leaves Native search and selects a filtered result', () => {
  for (const scope of ['main', 'subagent'] as const) {
    const state = view({
      ...BASE, display: { ...BASE.display, instances: [...BASE.display.instances, component('model')] },
    });
    const e = state.editor!, before = JSON.stringify(e.draft);
    e.page = scope === 'main' ? 'main' : 'subagents';
    e.shortcuts.snapshot.bindings = { 'toggle-item': 'T' };
    const press = (key: string, text?: true) => handleKey(state, { key, ...(text ? { text } : {}) }, 80, 24);
    press('/');
    press('Description of', true);
    const matches = e.visible(scope).map(item => item.id);
    expect(matches).toHaveLength(2);
    expect(e.listContext(scope).selected).toBe(matches[0]);
    press('down');
    expect(state.input).toBeNull();
    expect(e.listContext(scope).selected).toBe(matches[1]);
    expect(e.listContext(scope).search).toBe('Description of');
    expect(JSON.stringify(e.draft)).toBe(before);
    expect(e.history.undo).toHaveLength(0);

    press('t');
    expect(e.instance(scope, matches[1]!)?.enabled).toBe(false);
    expect(e.instance(scope, matches[0]!)?.enabled).toBe(true);
    expect(e.history.undo).toHaveLength(1);
    press('/');
    press('up');
    expect(state.input).toBeNull();
    expect(e.listContext(scope).selected).toBe(matches[0]);
    expect(e.history.undo).toHaveLength(1);
  }
});

test('leaving Native catalog search with a page key uses the result footer capacity', () => {
  let capacitiesDiffer = false;
  for (const [columns, rows] of [[32, 12], [36, 16], [64, 18], [80, 24], [120, 30]] as const) {
    const state = view(), e = state.editor!;
    const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, columns, rows);
    press({ key: 'a' });
    press({ key: '/' });
    press({ key: 'Description of', text: true });
    const matches = e.visible('main').map(item => item.id);
    const first = e.listContext('main').selected;
    expect(first).toBe(matches[0]);
    const capacity = editorLayout({ ...state, input: null }, columns, rows).itemCapacity;
    capacitiesDiffer ||= capacity !== editorLayout(state, columns, rows).itemCapacity;
    expect(matches.length).toBeGreaterThan(capacity);
    press({ key: 'pagedown' });
    expect(state.input).toBeNull();
    expect(e.listContext('main').selected).toBe(matches[capacity]);
    expect(e.listContext('main').search).toBe('Description of');
    expect(e.adding).toBe(true);
    press({ key: '/' });
    press({ key: 'pageup' });
    expect(state.input).toBeNull();
    expect(e.listContext('main').selected).toBe(first);
    expect(e.history.undo).toHaveLength(0);
  }
  expect(capacitiesDiffer).toBe(true);
});

test('Native search Tab keeps the current result and Enter keeps its existing accept behavior', () => {
  for (const key of ['tab', 'return']) {
    for (const query of ['model-with-effort', 'xqz-no-such-component']) {
      const state = view(), e = state.editor!, before = JSON.stringify(e.draft);
      const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, 80, 24);
      press({ key: '/' });
      press({ key: query, text: true });
      const selected = e.listContext('main').selected;
      expect(selected).toBe(query === 'model-with-effort' ? 'model-with-effort' : '');
      for (const event of [{ key: 'tab', shift: true }, { key: 'up', ctrl: true }, { key: 'down', meta: true }] as const) {
        press(event);
        expect(state.input?.kind).toBe('search');
      }
      press({ key });
      expect(state.input).toBeNull();
      expect(e.page).toBe('main');
      expect(e.listContext('main')).toEqual({ category: 'all', search: query, selected });
      expect(JSON.stringify(e.draft)).toBe(before);
      expect(e.history.undo).toHaveLength(0);
      if (key === 'tab') {
        press({ key: 'tab' });
        expect(e.page).toBe('subagents');
        expect(e.search.main).toBe(query);
      } else if (selected) {
        press({ key: 'return' });
        expect(e.instance('main', selected)?.enabled).toBe(false);
        expect(e.history.undo).toHaveLength(1);
      }
    }
  }
});

test('Native catalog search and an undersized pane do not activate a component', () => {
  const state = view(), e = state.editor!;
  const press = (key: string, columns = 32) => handleKey(state, { key }, columns, 12);
  press('a');
  press('/');
  handleKey(state, { key: 'model-with-effort', text: true }, 32, 12);
  press('space');
  expect(e.picker?.search).toBe('model-with-effort ');
  expect(state.input?.kind).toBe('search');
  press('return');
  expect(state.input).toBeNull();
  expect(e.picker?.selected).toBe('model-with-effort');
  press('return', 31);
  press('space', 31);
  expect(e.instance('main', 'model-with-effort')?.enabled).toBe(true);
  expect(e.history.undo).toHaveLength(0);
  press('return');
  expect(e.instance('main', 'model-with-effort')?.enabled).toBe(false);
  expect(e.history.undo).toHaveLength(1);
});

test('Native icon choices stay unchanged while the pane is undersized', () => {
  for (const [columns, rows, cancel] of [
    [31, 12, { key: 'escape' }],
    [32, 11, { key: 'g', ctrl: true }],
  ] as const) {
    const state = view(), e = state.editor!;
    const before = JSON.stringify(e.draft);
    handleKey(state, { key: 'e', ctrl: true }, 32, 12);
    e.setting = 'choose-icon';
    const highlight = () => {
      handleKey(state, { key: 'return' }, 32, 12);
      handleKey(state, { key: 'down' }, 32, 12);
      const { cursor, values } = e.iconPicker!;
      expect(values[cursor]).toBe('🤖');
      return cursor;
    };
    const cursor = highlight();

    for (const key of ['down', 'home', 'end', 'pagedown', 'return']) {
      expect(handleKey(state, { key }, columns, rows)).toBeNull();
      expect(e.iconPicker?.cursor).toBe(cursor);
      expect(state.input).toBeNull();
      expect(JSON.stringify(e.draft)).toBe(before);
      expect(e.history.undo).toHaveLength(0);
    }
    expect(handleKey(state, { key: 'q' }, columns, rows)).toBe('close');
    expect(handleKey(state, cancel, columns, rows)).toBeNull();
    expect(e.iconPicker).toBeNull();
    expect(e.setting).toBe('choose-icon');
    expect(JSON.stringify(e.draft)).toBe(before);

    highlight();
    handleKey(state, { key: 'return' }, columns, rows);
    handleKey(state, { key: 'return' }, 32, 12);
    expect(e.instance('main', 'model-with-effort')?.options.icon).toBe('🤖');
    expect(e.history.undo).toHaveLength(1);
  }
});

test('Native custom icons can only be edited and confirmed while the field is visible', () => {
  const state = view(), e = state.editor!, id = e.selected.main;
  const press = (event: Parameters<typeof handleKey>[1], columns = 32, rows = 12) => handleKey(state, event, columns, rows);
  press({ key: 'e', ctrl: true });
  const chooseIndex = settingRows(state).findIndex(row => row.key === 'choose-icon');
  const customIcon = '🦉';
  const enterCustom = () => {
    press({ key: 'home' });
    for (let i = 0; i < chooseIndex; i++) press({ key: 'down' });
    expect(e.setting).toBe('choose-icon');
    press({ key: 'return' });
    press({ key: 'end' });
    press({ key: 'return' });
    expect(state.input).toMatchObject({ kind: 'field', key: 'item:icon' });
    press({ key: 'u', ctrl: true });
    press({ key: customIcon, text: true });
    expect(state.input).toMatchObject({ buffer: customIcon });
  };

  enterCustom();
  press({ key: 'g', ctrl: true }, 31, 12);
  expect(state.input).toBeNull();
  expect(e.instance('main', id)?.options.icon).toBeNull();
  expect(e.history.undo).toHaveLength(0);
  expect(press({ key: 'q' }, 31, 12)).toBe('close');

  enterCustom();
  for (const [columns, rows] of [[31, 12], [32, 11]] as const) {
    press({ key: 'backspace' }, columns, rows);
    expect(press({ key: 'return' }, columns, rows)).toBeNull();
    expect(state.input).toMatchObject({ kind: 'field', key: 'item:icon', buffer: customIcon });
    expect(e.instance('main', id)?.options.icon).toBeNull();
    expect(e.history.undo).toHaveLength(0);
  }

  press({ key: 'return' });
  expect(state.input).toBeNull();
  expect(e.instance('main', id)?.options.icon).toBe(customIcon);
  expect(e.history.undo).toHaveLength(1);
  press({ key: '/', ctrl: true });
  expect(e.instance('main', id)?.options.icon).toBeNull();
  expect(e.history.redo).toHaveLength(1);
});

test('Native search cancellation restores both the query and the prior selected instance', () => {
  const state = view({
    ...BASE, display: { ...BASE.display, instances: [...BASE.display.instances, component('model')] },
  });
  const e = state.editor!;
  const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, 80, 24);
  e.chooseCategory('main', 'test');
  e.filter('main', 'Description of');
  e.selectItem('main', 'model');
  const original = e.listContext('main');
  press({ key: '/' });
  press({ key: 'u', ctrl: true });
  press({ key: 'model-with-effort', text: true });
  expect(e.selected.main).toBe('model-with-effort');
  press({ key: 'g', ctrl: true });
  expect(state.input).toBeNull();
  expect(e.listContext('main')).toEqual(original);
  press({ key: '/' });
  press({ key: 'tab' });
  press({ key: 'g', ctrl: true });
  expect(e.listContext('main')).toEqual({ search: '', category: 'all', selected: 'model' });
  expect(e.history.undo).toHaveLength(0);
});

test('Native search opens selected formats only with the active Ctrl shortcut', () => {
  for (const [binding, key] of [[{}, 'e'], [{ category: 'J', 'item-details': 'Ctrl+F' }, 'f']] as const) {
    const state = view(), e = state.editor!, before = JSON.stringify(e.draft);
    const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, 80, 24);
    e.shortcuts.snapshot.bindings = binding;
    press({ key: '/' });
    press({ key: 'xqz-no-such-component', text: true });
    for (const selected of ['', 'model-with-effort']) {
      // Removing a filtered item can leave a configured but hidden neighbor selected.
      e.selectItem('main', selected);
      press({ key, ctrl: true });
      expect(state.input?.kind).toBe('search');
      expect(e.detail).toBeNull();
    }
    press({ key: 'u', ctrl: true });
    press({ key: 'model-with-effort', text: true });
    if (key !== 'e') {
      press({ key: 'e', ctrl: true });
      expect(state.input?.kind).toBe('search');
      expect(e.detail).toBeNull();
    }
    press({ key, ctrl: true });
    expect(state.input).toBeNull();
    expect(e.detail).toEqual({ scope: 'main', id: 'model-with-effort' });
    expect(e.setting).toBe('item:label');
    expect(e.search.main).toBe('model-with-effort');
    expect(JSON.stringify(e.draft)).toBe(before);
    expect(e.history.undo).toHaveLength(0);
  }

  const state = view(), e = state.editor!;
  const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, 80, 24);
  e.page = 'subagents';
  press({ key: 'a' });
  press({ key: '/' });
  press({ key: 'name', text: true });
  press({ key: 'e', ctrl: true });
  expect(state.input).toBeNull();
  expect(e.detail).toEqual({ scope: 'subagent', id: 'name' });
  expect(e.guidanceScroll).toBe(0);
  expect(e.picker?.search).toBe('name');
  expect(e.search.subagent).toBe('');
  expect(e.history.undo).toHaveLength(0);
});

test('a printable Native format binding and a pasted key name remain query text', () => {
  const state = view(), e = state.editor!;
  e.shortcuts.snapshot.bindings = { 'item-details': 'J' };
  const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, 80, 24);
  press({ key: '/' });
  press({ key: 'j' });
  press({ key: 'down', text: true });
  press({ key: 'space', text: true });
  expect(state.input?.kind).toBe('search');
  expect(e.search.main).toBe('jdownspace');
  expect(e.detail).toBeNull();
  press({ key: 'u', ctrl: true });
  press({ key: 'model-with-effort', text: true });
  press({ key: 'tab' });
  press({ key: 'j' });
  expect(e.detail).toEqual({ scope: 'main', id: 'model-with-effort' });
  expect(e.history.undo).toHaveLength(0);
});

test('ordinary controls accept both cases and Shift without consuming Ctrl or Meta combinations', () => {
  for (const [key, effect] of [['s', 'save'], ['f', 'finish'], ['q', 'close'], ['r', 'reload'], ['v', 'retry'], ['k', 'reconcile']]) {
    for (const spelling of [key!, key!.toUpperCase()]) {
      expect(handleKey(view(), { key: spelling }, 80, 24)).toBe(effect);
      expect(handleKey(view(), { key: spelling, shift: true }, 80, 24)).toBe(effect);
      expect(handleKey(view(), { key: spelling, ctrl: true }, 80, 24)).toBeNull();
      expect(handleKey(view(), { key: spelling, meta: true }, 80, 24)).toBeNull();
    }
  }
  for (const key of ['h', 'H']) {
    const state = view();
    handleKey(state, { key: '4' }, 80, 24);
    handleKey(state, { key }, 80, 24);
    expect(state.editor!.advanced).toBe(true);
    for (const apply of ['a', 'A']) expect(handleKey(state, { key: apply }, 80, 24)).toBe('applyPreferences');
    handleKey(state, { key, shift: true }, 80, 24);
    expect(state.editor!.advanced).toBe(false);
  }
  for (const page of ['main', 'subagents', 'layout']) {
    const state = view();
    state.editor!.page = page as NonNullable<View['editor']>['page'];
    for (const key of ['h', 'H', 'a', 'A']) expect(handleKey(state, { key }, 80, 24)).toBeNull();
    expect(state.editor!.advanced).toBe(false);
  }
});

test('modified confirmation and editing keys cannot trigger their ordinary meanings', () => {
  const state = view(), editor = state.editor!;
  const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, 80, 24);

  press({ key: 't', ctrl: true, shift: true });
  expect(editor.changeReview).toBeNull();
  for (const key of ['return', 'space']) {
    press({ key, shift: true });
    expect(editor.draft.display.instances[0]?.enabled).toBe(true);
  }

  const input = { kind: 'path', action: 'export', buffer: 'draft.json' } as const;
  state.input = { ...input };
  for (const event of [
    { key: 'return', ctrl: true },
    { key: 'return', shift: true },
    { key: 'return', meta: true },
    { key: 'g', ctrl: true, shift: true },
    { key: 'u', ctrl: true, shift: true },
  ] as const) {
    expect(press(event)).toBeNull();
    expect(state.input).toEqual(input);
    expect(editor.pendingTransfer).toBeNull();
  }

  press({ key: ' 狀態', text: true, shift: true });
  expect(state.input).toMatchObject({ buffer: 'draft.json 狀態' });
  expect(press({ key: 'return' })).toBe('transfer');
  expect(editor.transferPaths.export).toBe('draft.json 狀態');
});

test('mixed-case shortcut characters stay literal in every editing mode', () => {
  for (const kind of ['search', 'field', 'path', 'numeric']) {
    const state = view(), e = state.editor!;
    if (kind === 'search') state.input = { kind, scope: 'main', original: '', selected: e.selected.main };
    if (kind === 'field') { e.detail = { scope: 'main', id: 'model-with-effort' }; state.input = { kind, key: 'item:label', buffer: '' }; }
    if (kind === 'path') state.input = { kind, action: 'export', buffer: '' };
    if (kind === 'numeric') { state.input = { kind, field: 'padding' }; e.setBuffer('padding', ''); }
    for (const key of 'sFqHaRvK 中文 é') expect(handleKey(state, { key }, 32, 12)).toBeNull();
    expect(e.advanced).toBe(false);
    const input = state.input;
    const actual = input?.kind === 'field' || input?.kind === 'path' ? input.buffer : kind === 'search' ? e.search.main : e.buffers.padding;
    expect(actual).toBe('sFqHaRvK 中文 é');
    if (kind === 'field' || kind === 'path') {
      handleKey(state, { key: 'backspace' }, 32, 12);
      expect((state.input as { buffer: string }).buffer).toBe('sFqHaRvK 中文 ');
    }
    handleKey(state, { key: 'U', ctrl: true }, 32, 12);
    const cleared = state.input;
    expect(cleared?.kind === 'field' || cleared?.kind === 'path' ? cleared.buffer : kind === 'search' ? e.search.main : e.buffers.padding).toBe('');
    handleKey(state, { key: 'G', ctrl: true }, 32, 12);
    expect(state.input).toBeNull();
    expect(e.draft.host.padding).toBe(0);
  }
});

test('uppercase controls keep busy, uncertain, Ctrl+E and Shift+Tab boundaries', () => {
  const state = view();
  state.uncertain = true;
  for (const key of ['k', 'K']) expect(handleKey(state, { key }, 80, 24)).toBe('reconcile');
  for (const key of ['q', 'Q']) expect(handleKey(state, { key }, 80, 24)).toBe('close');
  for (const key of ['K', 'k', 'Q', 'q']) {
    expect(handleKey(state, { key, ctrl: true }, 80, 24)).toBeNull();
    expect(handleKey(state, { key, meta: true }, 80, 24)).toBeNull();
  }
  for (const key of ['S', 'F', 'R', 'V', 'H', 'A', 'tab', '3']) expect(handleKey(state, { key }, 80, 24)).toBeNull();
  state.busy = 'Saving…';
  for (const key of ['S', 'F', 'Q', 'K', 'H', 'A']) expect(handleKey(state, { key }, 80, 24)).toBeNull();
  state.busy = ''; state.uncertain = false;
  handleKey(state, { key: 'E', ctrl: true }, 80, 24);
  expect(state.editor!.detail?.id).toBe('model-with-effort');
  handleKey(state, { key: 'G', ctrl: true }, 80, 24);
  expect(state.editor!.detail).toBeNull();
  handleKey(state, { key: 'tab', shift: true }, 80, 24);
  expect(state.editor!.page).toBe('settings');
  handleKey(state, { key: '2' }, 80, 24);
  expect(state.editor!.page).toBe('subagents');
});

test('paging uses the same visible capacity as wrapped footer layouts', () => {
  for (const [columns, rows] of [[32, 12], [64, 18], [64, 20], [80, 24], [120, 30], [80, 48]]) {
    const state = view(), e = state.editor!;
    const keys = e.visible('main').map((item) => item.id);
    handleKey(state, { key: 'home' }, columns!, rows!);
    const first = e.selected.main;
    const capacity = editorLayout(state, columns!, rows!).itemCapacity;
    handleKey(state, { key: 'pagedown' }, columns!, rows!);
    expect(e.selected.main).toBe(keys[Math.min(capacity, keys.length - 1)]);
    const window = pageWindow(keys, e.selected.main, editorLayout(state, columns!, rows!).itemCapacity);
    expect(keys.slice(window.start, window.end)).toContain(e.selected.main);
    handleKey(state, { key: 'pageup' }, columns!, rows!);
    expect(e.selected.main).toBe(first);
    handleKey(state, { key: '4' }, columns!, rows!);
    handleKey(state, { key: 'H' }, columns!, rows!);
    for (let step = 0; step < 10; step++) {
      handleKey(state, { key: 'pagedown' }, columns!, rows!);
      const settings = settingRows(state);
      const form = formWindow(settings, e.setting, editorLayout(state, columns!, rows!).formHeight);
      expect(form.lines.some((line) => line.index !== null && settings[line.index]!.key === e.setting)).toBe(true);
    }
  }
});
