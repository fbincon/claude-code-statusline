import { expect, test } from 'claude-code/testing';
import type { ProcessRunResult } from 'claude-code';
import { PROTOCOL_VERSION } from '../../lib/generated-contracts.ts';
import { t } from '../../lib/i18n/index.ts';
import { component, keys, nodeText, output, PANE, presentation, RUN, selectSetting, setup, START } from '../fixtures.ts';

const back = { key: 'g', ctrl: true } as const;
const details = { key: 'e', ctrl: true } as const;

for (const language of ['en', 'zh-CN'] as const) for (const [width, height] of [[32, 12], [72, 26]] as const) {
  const pane = { ...PANE, viewport: { columns: 160, rows: 50 },
    props: { ...PANE.props, bodyColumns: width, scroll: { offset: 0, bodyRows: height } } };

  test(`Native ${language} ${width}×${height} identifies the draft instance throughout type guidance and sample failure`, { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    f.store.uiLanguage = language;
    const prefix = 'Long shared name 👩🏽‍💻 e\u0301 '.repeat(6);
    f.store.draft.display.instances = [
      { ...component('thinking'), id: 'i-first', options: { ...component('thinking').options, label: prefix + 'Alpha' } },
      { ...component('thinking', false), id: 'i-second', options: { ...component('thinking').options, label: prefix + 'Beta' } },
    ];
    const before = JSON.stringify(f.store.draft);
    let finish!: (value: ProcessRunResult) => void, start!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    const pending = new Promise<ProcessRunResult>(resolve => { finish = resolve; });
    f.behavior.process = async (request, next) => {
      if (request.operation !== 'explain') return next();
      start();
      return { value: await pending };
    };
    await $.session.start(START); await $.command.run(RUN);
    const ui = await $.ui.mount(pane);
    const content = async () => {
      const p = await presentation(ui);
      expect([p.displayColumns, p.displayRows]).toEqual([width, height]);
      return nodeText(p.frame, p.frame.findIndex(node => node[1].key === 'content-region'));
    };
    await keys(ui, 'down', details);
    const formatHeader = await content();
    expect(formatHeader).toContain('Long');
    expect(formatHeader).toContain('(2)');
    await selectSetting(ui, 'item-guidance');
    await keys(ui, 'return');
    const visible = t('component_detail.type', language, { scope: t('component_detail.main', language), name: t('items.main.thinking.label', language) });
    expect(await content()).toContain(visible);
    expect(await content()).toContain('#2');
    expect(await content()).toContain(t('values.off', language));
    let pages = '';
    for (let i = 0; i < 20 && !pages.includes('Beta'); i++) { pages += await content(); await keys(ui, 'pagedown'); }
    expect(pages).toContain('Beta');
    expect(pages).not.toContain('Alpha');
    await keys(ui, 'end');
    expect(await content()).toContain(visible);
    await keys(ui, back);

    await selectSetting(ui, 'item-explain');
    const opening = keys(ui, 'return');
    await started;
    const identity = t('component_detail.instance', language, { ordinal: ' #2', state: t('values.off', language) });
    const waiting = (await content()).replace(/\s/gu, '');
    expect(waiting).toContain(identity.replace(/\s/gu, ''));
    expect(waiting).toContain(t('explain.loading', language).replace(/\s/gu, ''));
    finish(output(JSON.stringify({ protocol_version: PROTOCOL_VERSION,
      error: { code: 'sample_error', message: 'Fixture failure', localization: null } }), 2));
    await opening; await ui.redraw();
    const failure = (await content()).replace(/\s/gu, '');
    expect(failure).toContain(identity.replace(/\s/gu, ''));
    expect(failure).toContain('Fixturefailure');
    await keys(ui, 's', back, back);
    expect(await content()).toContain('› [ ]');
    expect(await content()).toContain('(2)');
    await keys(ui, '3');
    await selectSetting(ui, 'fit:i-second:max_width');
    const layout = await content();
    expect(layout).toContain('Long shared');
    expect(layout).toContain('(2)');
    expect(layout).toContain(t('fields.item.max_width.label', language));
    await keys(ui, details);
    expect(await content()).toContain(t('component_detail.inspect', language));
    expect(await content()).toContain(identity);
    await keys(ui, back);
    expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    expect(JSON.stringify(f.store.draft)).toBe(before);
    await ui.unmount();
  });
}

test('Native spacer opens on a real action and immediately activates it', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  f.store.draft.display.instances = [component('spacer')];
  f.store.draft.display.layout = { mode: 'explicit', rows: [['spacer']] };
  await $.session.start(START); await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } });
  await keys(ui, details);
  const frame = (await presentation(ui)).frame;
  const index = frame.findIndex(node => node[1].key === 'setting-item-explain');
  expect(index >= 0 && nodeText(frame, index).startsWith('›')).toBe(true);
  await keys(ui, 'return');
  expect(f.calls.filter(call => call.operation === 'explain')).toHaveLength(1);
  expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
  await ui.unmount();
});

test('Native undo, redo and save keep the selected component format field open', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  f.store.draft.display.instances = [
    { ...component('thinking'), id: 'slot-a', options: { ...component('thinking').options, label: 'Alpha' } },
    { ...component('thinking'), id: 'slot-b', options: { ...component('thinking').options, label: 'Beta' } },
  ];
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const selectedText = async (key: string) => {
    const { frame } = await presentation(ui);
    const row = frame.findIndex(node => node[1].key === key);
    expect(row >= 0).toBe(true);
    const value = nodeText(frame, row);
    expect(value.startsWith('›')).toBe(true);
    return value;
  };
  const field = 'item:label';
  await keys(ui, 'down', details);
  await selectSetting(ui, field);
  await keys(ui, 'return', { key: 'u', ctrl: true }, 'Beta revised', 'return');
  expect(await selectedText('setting-' + field)).toContain('Beta revised');
  await keys(ui, { key: '/', ctrl: true });
  const restored = await selectedText('setting-' + field);
  expect(restored).toContain('Beta');
  expect(restored).not.toContain('revised');
  await keys(ui, { key: 'r', ctrl: true });
  expect(await selectedText('setting-' + field)).toContain('Beta revised');
  await keys(ui, 's');
  expect(await selectedText('setting-' + field)).toContain('Beta revised');
  expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
  expect(f.store.draft.display.instances.map(instance => instance.options.label)).toEqual(['Alpha', 'Beta revised']);
  await keys(ui, back);
  expect(await selectedText('item-main:slot-b')).toContain('Beta revised');
  await ui.unmount();
});

test('Native Ctrl+U inspects a fitting target when all assignable keys are taken and still clears active input', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  f.store.draft.display.instances = [component('thinking')];
  f.store.shortcuts = { ...f.store.shortcuts, bindings: { history: 'Ctrl+E', undo: '?', redo: 'I', 'item-details': 'B' }, revision: '4'.repeat(64) };
  await $.session.start(START); await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } });
  const region = async (key: string) => {
    const { frame } = await presentation(ui);
    return nodeText(frame, frame.findIndex(node => node[1].key === key));
  };
  const clear = { key: 'u', ctrl: true } as const;
  const field = 'fit:thinking:max_width';
  await keys(ui, '3');
  await selectSetting(ui, field);
  const label = t('fields.item.max_width.label', 'en');
  const inherit = t('values.inherit', 'en');
  const footer = await region('shortcut-region');
  expect(footer).toContain('Ctrl+U ');
  expect(['component_detail.inspect_shortcut', 'ui.hints.details'].some(key => footer.includes('Ctrl+U ' + t(key, 'en')))).toBe(true);
  await keys(ui, 'return', clear);
  expect(await region('setting-' + field)).toContain(label);
  expect(await region('setting-' + field)).not.toContain(inherit);
  await keys(ui, back, details);
  expect(await region('content-region')).toContain(t('history.title', 'en'));
  await keys(ui, back, clear);
  expect(await region('content-region')).toContain(t('component_detail.inspect', 'en'));
  await keys(ui, back);
  expect(await region('setting-' + field)).toContain(inherit);
  expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
  await ui.unmount();
});
