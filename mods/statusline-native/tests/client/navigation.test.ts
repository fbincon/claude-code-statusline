import { expect, test } from 'claude-code/testing';
import type { Elements } from 'claude-code';
import { handleKey } from '../../lib/client/keys.ts';
import { copyDraft, Editor } from '../../lib/editor/draft.ts';
import { differences } from '../../lib/editor/import-differences.ts';
import { createReview } from '../../lib/editor/import-review.ts';
import type { View } from '../../lib/session.ts';
import { BASE, clientKey, component, description, keys, PANE, presentation, previewDraft, readResult, reply, RUN, selectSetting, setup, START } from '../fixtures.ts';

test('direct navigation replies paint the Client and the next Pane draw has the same selection', async ($, on) => {
  const fixture = setup(on);
  fixture.store.draft.display.instances = [component('model'), component('git'), component('task-timer')];
  let mounts = 0;
  on('ui.resolve', { surface: 'terminal', component: 'Pane' }, async ($, event, next) => {
    const table = await next(event) as Elements['terminal'];
    return { ...table, Client: props => {
      mounts++;
      return table.Client(props);
    } };
  });
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await ui.redraw();
  const client = await clientKey(ui);
  const selected = async () => (await ui.findAll({ in: client, type: 'Box' }))
    .filter(row => row.key?.startsWith('item-main:') && row.text.startsWith('›')).map(row => row.key);
  const start = await presentation(ui);
  const calls = fixture.calls.length, initial = mounts;
  expect(initial > 0).toBe(true);
  for (const [key, id] of [['up', 'model'], ['down', 'git'], ['down', 'task-timer'], ['up', 'git']] as const) {
    await ui.key({ in: client, key });
    expect(await selected()).toEqual(['item-main:' + id]);
  }
  expect(mounts).toBe(initial);
  await ui.redraw();
  expect(mounts > initial).toBe(true);
  expect((await presentation(ui)).ack).toBe(start.ack + 4);
  expect(await selected()).toEqual(['item-main:git']);
  expect(fixture.calls.length).toBe(calls);
  await ui.key({ in: client, key: 'return' });
  expect(previewDraft(fixture).display.instances.map(node => node.enabled)).toEqual([true, false, true]);
  expect(fixture.store.draft.display.instances.map(node => node.enabled)).toEqual([true, true, true]);
  await ui.unmount();
});

function view(draft = BASE): View {
  return { editor: new Editor(description(), readResult(draft)), input: null, preview: null, preferences: [],
    preferencesError: '', error: '', previewError: '', previewBusy: false, message: '', busy: '', uncertain: false };
}

test('repeated arrows preserve filtered item order and the draft at the pane size limit', () => {
  const draft = copyDraft(BASE);
  draft.display.instances = ['preferred-a', 'preferred-b', 'preferred-c'].map(id => {
    const node = component('model');
    return { ...node, id, options: { ...node.options, label: `私有🦊 ${id}` } };
  });
  const state = view(draft);
  const editor = state.editor!;
  editor.filter('main', '私有🦊');
  const press = (key: string, columns = 32) => handleKey(state, { key }, columns, 12);

  press('up');
  expect(editor.selected.main).toBe('preferred-a');
  press('down');
  expect(editor.selected.main).toBe('preferred-b');
  press('down', 31);
  expect(editor.selected.main).toBe('preferred-b');
  for (let step = 0; step < 20; step++) press('down');
  expect(editor.selected.main).toBe('preferred-c');
  for (let step = 0; step < 20; step++) press('up');
  expect(editor.selected.main).toBe('preferred-a');
  editor.selectItem('main', 'missing');
  press('down');
  expect(editor.selected.main).toBe('preferred-b');
  expect(editor.draft).toEqual(draft);
  expect(editor.history.undo).toHaveLength(0);
});

test('review navigation can retry a failed import sample', () => {
  const state = view();
  const draft = copyDraft(BASE);
  draft.host.padding = 7;
  state.editor!.review = createReview({ draft, changes: differences(BASE, draft) }, BASE);
  state.previewError = 'Temporary preview failure';
  expect(handleKey(state, { key: 'down' }, 72, 24)).toBe('reviewPreview');
});

test('Native import review keeps the sample during navigation and refreshes changed candidates', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  const incoming = copyDraft(fixture.store.draft);
  incoming.display.instances = [component('model')];
  incoming.host.padding = 7;
  fixture.behavior.process = (request, next) => request.operation === 'review_import'
    ? { value: reply({ draft: incoming, changes: differences(request.payload.draft, incoming) }) }
    : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4');
  await selectSetting(ui, 'import-file');
  await keys(ui, 'return', 'return');
  expect(previewDraft(fixture)).toEqual(incoming);
  const previewCalls = () => fixture.calls.filter(call => call.operation === 'preview').length;
  const startingCalls = previewCalls();

  await keys(ui, 'down', 'up', 'return', 'pagedown', 'pageup', 'tab');
  expect(previewCalls()).toBe(startingCalls);
  await keys(ui, 's');
  expect(previewDraft(fixture)).toEqual(fixture.store.draft);
  const choosingCalls = previewCalls();
  await keys(ui, 'down', 'up');
  expect(previewCalls()).toBe(choosingCalls);
  await keys(ui, ' ', 'return');
  expect(previewDraft(fixture).display.instances).toEqual(incoming.display.instances);
  expect(previewDraft(fixture).host.padding).toBe(0);
  await keys(ui, 'q');
  expect(previewDraft(fixture)).toEqual(fixture.store.draft);
  await ui.unmount();
});
