import { expect, test } from 'claude-code/testing';
import { handleKey } from '../../lib/client/keys.ts';
import { Editor, copyDraft } from '../../lib/editor/draft.ts';
import { clientProjection, type View } from '../../lib/session.ts';
import { frameElements, frameTree, OUTPUT_CHARACTERS, OUTPUT_DEPTH, OUTPUT_VALUES, withinBudget, type Frame } from '../../ui/frame.ts';
import { BASE, component, description, readResult, sample } from '../fixtures.ts';

function listView(): View {
  const draft = copyDraft(BASE);
  draft.display.instances = Array.from({ length: 30 }, (_, index) => ({
    ...component('model', index % 2 === 0),
    id: 'entry-' + index,
    options: { ...component('model').options, label: '模型 👩🏽‍💻 ' + index },
  }));
  return {
    language: 'zh-CN', editor: new Editor(description(), readResult(draft)), input: null,
    preview: sample('a short sample'), preferences: [], preferencesError: '', error: '',
    previewError: '', previewBusy: false, message: '', busy: '', uncertain: false,
  };
}

function freezeFrame(frame: Frame) {
  for (const node of frame) {
    Object.freeze(node[1]);
    Object.freeze(node[2]);
    Object.freeze(node);
  }
  Object.freeze(frame);
}

test('preflight counts the root, serialization escapes and nested values at the exact limits', () => {
  const text = '界'.repeat(Math.floor((OUTPUT_CHARACTERS - 2) / 6));
  const atLimit = text + 'x'.repeat(OUTPUT_CHARACTERS - 2 - text.length * 6);
  expect(withinBudget(atLimit)).toBe(true);
  expect(withinBudget(atLimit + 'x')).toBe(false);
  expect(withinBudget(Array(OUTPUT_VALUES - 1).fill(0))).toBe(true);
  expect(withinBudget(Array(OUTPUT_VALUES).fill(0))).toBe(false);
  let nested: unknown = 1;
  for (let i = 0; i < OUTPUT_DEPTH; i++) nested = [nested];
  expect(withinBudget(nested)).toBe(true);
  expect(withinBudget([nested])).toBe(false);
});

test('reusing a subtree requires matching offsets and still consumes the output budget', () => {
  const paint = (target: ReturnType<typeof frameElements>) => target.part(['row'], () =>
    target.elements.Box({ children: [target.elements.Text({ children: ['x'.repeat(24000)] })] }));
  const first = frameElements();
  paint(first);
  const shifted = frameElements(first.parts);
  shifted.elements.Text({ children: ['prefix'] });
  paint(shifted);
  expect(shifted.frame.at(-1)![2]).toEqual([1]);
  const same = frameElements(first.parts);
  paint(same);
  expect(same.frame[0] === first.frame[0]).toBe(true);
  expect(() => paint(same)).toThrow('capacity budget');
});

test('navigation reuses unchanged rows without mutating earlier frozen frames', () => {
  const view = listView();
  const before = clientProjection(view, 1, 0, 1, 72, 40);
  const original = JSON.stringify(before.props);
  const first = before.props.frame;
  freezeFrame(first);
  handleKey(view, { key: 'down' }, 72, 40);
  const next = clientProjection(view, 1, 1, 2, 72, 40);
  const current = next.props.frame;
  const row = (key: string, frame: Frame) => frame.find(node => node[1].key === key);
  for (const key of ['item-main:entry-2', 'shortcut-region']) {
    expect(row(key, first)).toBeDefined();
    expect(row(key, current) === row(key, first)).toBe(true);
  }
  for (const key of ['item-main:entry-0', 'item-main:entry-1'])
    expect(row(key, current) === row(key, first)).toBe(false);
  expect(JSON.stringify(before.props)).toBe(original);
  expect(next.props.ack).toBe(1);
  expect(next.props.generation).toBe(2);
  expect(next.sample?.key).toBe(before.sample?.key);
  expect(next.props).toEqual(clientProjection({ ...view }, 1, 1, 2, 72, 40).props);
});

test('a warm projection follows every visible change and remains equivalent to a cold draw', { timeoutMs: 20000 }, () => {
  const view = listView();
  const editor = view.editor!;
  let generation = 0;
  const compare = (columns = 72, rows = 26) => {
    generation++;
    const result = clientProjection(view, 1, generation, generation, columns, rows);
    const cold = clientProjection({ ...view }, 1, generation, generation, columns, rows);
    expect(result.props).toEqual(cold.props);
    expect(withinBudget(result.props)).toBe(true);
    expect(withinBudget(frameTree(result.props.frame))).toBe(true);
    freezeFrame(result.props.frame);
  };
  compare();
  for (const key of ['up', 'down', 'pagedown', 'end', 'home', 'return', 'a', 'down']) {
    handleKey(view, { key }, 72, 26);
    compare();
  }
  editor.closePicker();
  editor.filter('main', '模型');
  compare();
  editor.draft.display.instances[1]!.options.label = '模型 e\u0301 revised';
  compare();
  view.language = 'en';
  compare();
  view.preview = sample('updated sample');
  compare();
  view.previewBackground = 'light';
  compare();
  compare(32, 12);
  compare();
  for (const key of ['3', 'down', 'pagedown', '4', 'down', 'h', 'end', 'up']) {
    handleKey(view, { key }, 72, 26);
    compare();
  }
});
