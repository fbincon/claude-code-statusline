import { expect, test } from 'claude-code/testing';
import { t } from '../../lib/i18n/index.ts';
import type { Draft } from '../../lib/generated-contracts.ts';
import { component, keys, PANE, presentation, previewDraft, reply, RUN, sample, selectSetting, selectedSetting, setup, START, visibleText } from '../fixtures.ts';

const back = { key: 'g', ctrl: true } as const;
const details = { key: 'e', ctrl: true } as const;
const undo = { key: '/', ctrl: true } as const;
const redo = { key: 'r', ctrl: true } as const;

async function whenVisible(ui: { redraw(): Promise<unknown> }, fragment: string, matches = () => true): Promise<string> {
  let screen = '';
  for (let attempt = 0; attempt < 12; attempt++) {
    await ui.redraw();
    screen = (await visibleText(ui)).replace(/\s+/gu, ' ');
    if (screen.includes(fragment) && matches()) return screen;
  }
  throw new Error('Could not find ' + fragment + ' in ' + screen);
}

test('Native icon choices preview and save the selected subagent instance at 32×12', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  const base = component('model-with-effort');
  const language = f.store.uiLanguage = 'zh-CN';
  f.store.draft.display.formatting.icons = 'off';
  f.store.draft.display.subagents.instances = [
    { ...base, id: 'primary-model', options: { ...base.options, icon: '◆', label: 'Primary' } },
    { ...base, id: 'review-model', options: { ...base.options, label: 'Review' } },
  ];
  const opening = JSON.stringify(f.store.draft);
  const icons = (draft: Draft) => draft.display.subagents.instances.map(instance => instance.options.icon);
  f.behavior.process = (request, next) => {
    if (request.operation !== 'preview') return next();
    const draft: Draft = request.payload.draft;
    const agents = draft.display.subagents.instances.map(({ options }) =>
      [options.icon, options.label].filter(Boolean).join(' ')).join(' | ');
    return { value: reply({ ...sample('Main sample'), subagents: sample(agents).main,
      scenario: request.payload.scenario }) };
  };
  const pane = { ...PANE, viewport: { columns: 160, rows: 50 },
    props: { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(pane);
  const choose = async (mounted: typeof ui) => {
    await keys(mounted, '2', 'end', details);
    await selectSetting(mounted, 'choose-icon');
    await keys(mounted, 'return');
  };
  try {
    await choose(ui);
    const { displayColumns, displayRows } = await presentation(ui);
    expect([displayColumns, displayRows]).toEqual([32, 12]);
    expect(await whenVisible(ui, '◆ Primary | Review')).toContain('› ' + t('icons.inherit', language));
    await keys(ui, 'down', 'down');
    expect(await whenVisible(ui, '◆ Primary | 🧠 Review')).toContain('› 🧠 大脑');
    expect(icons(previewDraft(f))).toEqual(['◆', '🧠']);
    expect(JSON.stringify(f.store.draft)).toBe(opening);
    expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(0);

    await keys(ui, back);
    expect(await selectedSetting(ui, 'choose-icon')).toBe(true);
    await whenVisible(ui, '◆ Primary | Review');
    expect(icons(previewDraft(f))).toEqual(['◆', null]);
    await keys(ui, 'return', 'down', 'down', 'return');
    await whenVisible(ui, '◆ Primary | 🧠 Review');
    expect(await selectedSetting(ui, 'choose-icon')).toBe(true);
    await keys(ui, undo);
    await whenVisible(ui, '◆ Primary | Review');
    expect(icons(previewDraft(f))).toEqual(['◆', null]);
    await keys(ui, redo);
    await whenVisible(ui, '◆ Primary | 🧠 Review');
    expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    await keys(ui, 's');
    expect(icons(f.store.draft)).toEqual(['◆', '🧠']);
    expect(f.store.draft.display.formatting.icons).toBe('off');
    const applies = f.calls.filter(call => call.operation === 'apply');
    expect(applies).toHaveLength(1);
    expect(applies[0]!.payload.expected_revision).toBe('0'.repeat(64));
    await keys(ui, back, 'q');
  } finally {
    await ui.unmount();
  }

  await $.command.run(RUN);
  const reopened = await $.ui.mount(pane);
  try {
    await choose(reopened);
    expect(await whenVisible(reopened, '◆ Primary | 🧠 Review')).toContain('› 🧠 大脑');
    await keys(reopened, 'end', 'up');
    await whenVisible(reopened, '◆ Primary | Review', () => icons(previewDraft(f))[1] === '');
    expect(icons(previewDraft(f))).toEqual(['◆', '']);
    await keys(reopened, 'return', 'return', 'home', 'return');
    await whenVisible(reopened, '◆ Primary | Review', () => icons(previewDraft(f))[1] === null);
    expect(icons(previewDraft(f))).toEqual(['◆', null]);
    expect(icons(f.store.draft)).toEqual(['◆', '🧠']);
    expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
  } finally {
    await reopened.unmount();
  }
});
