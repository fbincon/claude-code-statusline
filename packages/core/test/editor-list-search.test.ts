import assert from 'node:assert/strict';
import test from 'node:test';
import { ITEMS } from '../src/config/catalog.js';
import { defaultDisplay, defaultItem } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import type { DescribeResult, InstanceDraft, ReadResult } from '../src/contracts/ui.js';
import { Editor } from '../src/editor/draft.js';
import { bestMatch, fields } from '../src/editor/search.js';

function instance(id: string, type_id: string, label: string | null, text: string | null = null): InstanceDraft {
  return { id, type_id, enabled: true, text, options: { ...defaultItem(), label } };
}

function editor(): Editor {
  const display = defaultDisplay();
  display.instances = [
    instance('model-a', 'model', '私有🦊'),
    { ...instance('model-b', 'model', '私有🦊 Beta'), enabled: false },
    instance('note', 'text', null, 'A note'),
  ];
  display.subagents.instances = [instance('agent-name', 'name', 'Agent title')];
  const catalog = ITEMS.filter(item => ['model', 'text', 'name'].includes(item.id)).map(item => ({ ...item }));
  const current: ReadResult = {
    draft: { display, host: { ...DEFAULT_HOST } }, revision: '0'.repeat(64), installed: true,
    installation: {}, backend_version: 'test',
    capabilities: { host_version: null, subagent_rows: 'unknown', native_mod: 'unknown', native_mod_loaded: null, data_observation: 'not_observed' },
  };
  return new Editor({ catalog } as DescribeResult, current);
}

test('equivalent catalogs share prepared translations and keep custom labels local', () => {
  const item = editor().description.catalog[0]!;
  const copy = { ...item };
  const left = fields(item, 'left fixture'), right = fields(copy, 'right fixture');
  assert.notEqual(left, right);
  assert.equal(left[1], right[1]);
  assert.equal(bestMatch(left, 'left fixture')?.field, 'custom_label');
  assert.equal(bestMatch(right, 'right fixture')?.field, 'custom_label');
  fields(copy, 'changed fixture');
  assert.equal(bestMatch(left, 'left fixture')?.field, 'custom_label');
  for (const key of ['label', 'description', 'group'] as const) {
    const changed = { ...item, [key]: 'new fixture ' + key };
    const name = key === 'group' ? 'category.id' : key + '.en';
    assert.equal(fields(changed).find(([field]) => field === name)?.[1], changed[key]);
    assert.notEqual(fields({ ...item }).find(([field]) => field === name)?.[1], changed[key]);
  }
});

test('search preserves rank, instance labels and Unicode positions as the highlight moves', () => {
  const e = editor();
  e.order.main.reverse();
  e.filter('main', '私有🦊');
  const results = () => e.matches('main').map(({ item, match }) => [item.id, item.ordinal, item.custom_label, match.rank, match.positions]);
  const expected = [
    ['model-a', 1, '私有🦊', 0, [0, 1, 2]],
    ['model-b', 2, '私有🦊 Beta', 1, [0, 1, 2]],
  ];
  assert.deepEqual(results(), expected);
  e.selectItem('main', 'model-b');
  const selected = e.matches('main', 'model-b')[0]!;
  selected.item.id = 'modified';
  selected.item.custom_label = 'Different';
  selected.match.rank = 5;
  selected.match.positions.push(42);
  e.visible('main')[0]!.id = 'also modified';
  assert.deepEqual(results(), expected);
  assert.equal(e.listContext('main').selected, 'model-b');
});

test('list results follow edits to instance labels, text, identity and order on the current draft', () => {
  const e = editor();
  const [first, second] = e.draft.display.instances;
  assert(first && second);
  e.filter('main', '私有🦊');
  assert.equal(e.matches('main').length, 2);
  first.options.label = null;
  assert.deepEqual(e.visible('main').map(item => item.id), ['model-b']);
  assert.equal(e.matches('main')[0]!.item.ordinal, 2);

  second.type_id = 'text';
  second.options.label = null;
  second.text = '私有🦊 Note';
  second.id = 'new-note';
  e.order.main[1] = second.id;
  assert.equal(e.matches('main', 'model-b').length, 0);
  assert.deepEqual(e.matches('main').map(({ item }) => [item.id, item.type_id, item.ordinal]), [['new-note', 'text', 1]]);
  e.draft.display.instances.reverse();
  assert.equal(e.matches('main')[0]!.item.ordinal, 2);

  e.order.main.reverse();
  e.filter('main', '');
  assert.deepEqual(e.visible('main').map(item => item.id), ['note', 'new-note', 'model-a']);
  e.chooseCategory('main', 'model');
  assert.deepEqual(e.visible('main').map(item => item.id), ['model-a']);
  assert.deepEqual(e.visible('subagent').map(item => item.id), ['agent-name']);
});

test('picker and configured lists keep their filters and reflect edited catalogue fields', () => {
  const e = editor();
  e.filter('main', '私有🦊');
  e.openPicker('main');
  assert.deepEqual(e.visible('main'), []);
  e.filter('main', 'Unique 🐈 label');
  assert.deepEqual(e.visible('main'), []);

  const definition = e.catalog('main').find(item => item.id === 'model')!;
  definition.label = 'Unique 🐈 label';
  assert.deepEqual(e.visible('main').map(item => item.id), ['model']);
  e.chooseCategory('main', 'model');
  definition.group = 'layout';
  assert.deepEqual(e.visible('main'), []);
  e.chooseCategory('main', 'layout');
  assert.deepEqual(e.visible('main').map(item => item.id), ['model']);

  e.closePicker();
  assert.equal(e.search.main, '私有🦊');
  assert.equal(e.category.main, 'all');
  assert.deepEqual(e.visible('main').map(item => item.id), ['model-a', 'model-b']);
});
