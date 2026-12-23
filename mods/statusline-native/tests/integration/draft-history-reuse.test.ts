import { expect, test } from 'claude-code/testing';
import { PROTOCOL_VERSION } from '../../lib/generated-contracts.ts';
import { setup, START, RUN, PANE, keys, selectSetting, visibleText, previewDraft, component, output, presentation } from '../fixtures.ts';

test('actual native Client routes history, comparison and whole-group review without saving', {timeoutMs:20000},async($,on)=>{
  const f=setup(on);f.store.draft.display.instances=[component('model-with-effort'),{...component('text'),id:'caption',text:'中文 👩‍💻'}];
  f.store.draft.display.groups=[{id:'group',primary_id:'model-with-effort',member_ids:['model-with-effort','caption'],link_visibility:true,shared_powerline:true}];
  await $.session.start(START);await $.command.run(RUN);const ui=await $.ui.mount(PANE);
  await keys(ui,'d');expect(previewDraft(f).display.instances.length).toBe(3);
  await keys(ui,{key:'_',ctrl:true});expect(previewDraft(f).display.instances.length).toBe(2);
  await keys(ui,{key:'r',ctrl:true});expect(previewDraft(f).display.instances.length).toBe(3);
  await keys(ui,{key:'t',ctrl:true},'c');expect(await visibleText(ui)).toContain('Changes and history');expect(f.calls.filter(c=>c.operation==='read').length>1).toBe(true);
  await keys(ui,'q','4');await selectSetting(ui,'reuse-groups');await keys(ui,'return','return','down',' ','end','return');
  expect(await visibleText(ui)).toContain('Reuse complete groups');expect(previewDraft(f).display.instances.length).toBe(5);
  await keys(ui,'a');expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain('Q Settings · S save');expect(f.calls.some(c=>c.operation==='apply')).toBe(false);
  await keys(ui,'q',{key:'_',ctrl:true});expect(previewDraft(f).display.instances.length).toBe(3);
  await ui.unmount();
});

for (const [columns, rows] of [[32, 12], [72, 26]] as const)
test(`native history at ${columns}×${rows} keeps its controls and adopts a revision without writing`, { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  f.store.shortcuts = { ...f.store.shortcuts, bindings: { save: 'Z', history: 'J' }, revision: '4'.repeat(64) };
  const original = f.store.revision;
  const concurrent = '2'.repeat(64);
  f.behavior.process = (request, next) => request.operation === 'apply' && request.payload.expected_revision !== f.store.revision
    ? { value: output(JSON.stringify({ protocol_version: PROTOCOL_VERSION,
      error: { code: 'configuration_conflict', message: 'Old conflict banner' } }), 2) } : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } });
  const measured = await presentation(ui);
  expect([measured.displayColumns, measured.displayRows]).toEqual([columns, rows]);
  const reads = () => f.calls.filter(call => call.operation === 'read').length;
  const applies = () => f.calls.filter(call => call.operation === 'apply');
  const visible = async () => (await visibleText(ui)).replace(/\s+/gu, ' ');
  const opened = reads();
  await keys(ui, ' ');
  const submitted = previewDraft(f);
  f.store.draft.host.padding = 7;
  f.store.revision = concurrent;
  await keys(ui, 'z');
  let screen = await visible();
  for (const fact of ['Baseline → current file', 'Save refused · draft kept', 'C compare', 'K adopt revision', 'E export', 'L discard/reload'])
    expect(screen).toContain(fact);
  expect(reads()).toBe(opened + 1);
  await keys(ui, 'l', { key: 'g', ctrl: true }, 'c', 'tab', 'down', 'return');
  const comparison: string[] = [];
  for (let page = 0; page < 7; page++) {
    comparison.push(await visible());
    await keys(ui, 'pagedown');
  }
  expect(comparison.join('\n')).toContain('Before: 7');
  expect(comparison.join('\n')).toContain('After: 0');
  expect(reads()).toBe(opened + 2);
  await keys(ui, 'k');
  screen = await visible();
  expect(screen).not.toContain('configuration_conflict:');
  expect(screen).toContain('Revision adopted · draft unsaved');
  expect(screen).toContain('Z retry save');
  expect(screen).toContain('J overwrite details');
  expect(reads()).toBe(opened + 2);
  expect(applies()).toHaveLength(1);
  expect(f.store.draft.host.padding).toBe(7);
  await keys(ui, 'j');
  expect(await visibleText(ui)).toContain('Current file → draft');
  await keys(ui, 'q', 's');
  expect(applies()).toHaveLength(1);
  await keys(ui, 'z');
  expect(applies().map(call => call.payload.expected_revision)).toEqual([original, concurrent]);
  expect(f.store.draft).toEqual(submitted);
  expect(f.store.draft.host.padding).toBe(0);
  expect(await visibleText(ui)).not.toContain('Revision adopted');
  await ui.unmount();
});
