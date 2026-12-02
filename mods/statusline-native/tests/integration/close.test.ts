import { expect, test } from 'claude-code/testing';
import { t } from '../../lib/i18n/index.ts';
import { keys, PANE, presentation, previewDraft, readResult, reply, RUN, selectSetting, setup, START, visibleText } from '../fixtures.ts';

const back = { key: 'g', ctrl: true } as const;
for (const [columns, rows] of [[32, 12], [72, 26]] as const) for (const language of ['en', 'zh-CN'] as const) {
  const pane = { ...PANE, viewport: { columns: 160, rows: 50 },
    props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } };
  const tr = (key: string) => t(key, language);

  test(`Native ${language} ${columns}×${rows} reports the save target and protects both draft kinds on close`, { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on);
    fixture.store.uiLanguage = language;
    fixture.store.shortcuts.bindings = { close: 'Z' };
    fixture.store.shortcuts.revision = '1'.repeat(64);
    const saved = JSON.stringify(fixture.store.draft);
    fixture.behavior.process = (request, next) => request.operation === 'read'
      ? { value: reply({ ...readResult(fixture.store.draft), configuration: {
        target: { kind: 'project', path: '/work' }, profile_id: 'field-work', profile_name: 'Field Work',
        project_root: '/work', reason: 'profile', shared_projects: ['/work'],
      } }) } : next();
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(pane);
    const initial = await presentation(ui);
    expect([initial.displayColumns, initial.displayRows]).toEqual([columns, rows]);

    await keys(ui, ' ', '4', 'h');
    await selectSetting(ui, 'host-theme');
    await keys(ui, 'right', '1');
    expect(await visibleText(ui)).toContain('Field Work');
    if (columns === 32) expect(await visibleText(ui)).toContain(tr('native.draft.unsaved'));
    expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain('Z ' + tr('ui.hints.close'));
    const working = JSON.stringify(previewDraft(fixture));

    await ui.press({ key: 'close' });
    for (const key of ['native.close.title', 'native.close.loss.display', 'native.close.loss.preferences'])
      expect(await ui.find({ type: 'Text', text: tr(key) })).toBeDefined();
    expect((await ui.find({ type: 'Button', key: 'keep-editing' }))?.props.autoFocus).toBe(true);
    expect(fixture.closes).toHaveLength(0);
    await ui.press({ key: 'keep-editing' });
    expect((await presentation(ui)).epoch).toBe(initial.epoch);
    expect(JSON.stringify(previewDraft(fixture))).toBe(working);
    expect((await presentation(ui)).frame.some(node => node[1].key === 'item-main:model-with-effort')).toBe(true);

    await keys(ui, 'z');
    expect(await ui.find({ type: 'Button', key: 'discard-and-close' })).toBeDefined();
    await ui.press({ key: 'discard-and-close' });
    expect(fixture.closes).toHaveLength(1);
    expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    expect(fixture.configCalls).toHaveLength(0);
    expect(JSON.stringify(fixture.store.draft)).toBe(saved);
    await ui.unmount();

    await $.command.run(RUN);
    const reopened = await $.ui.mount(pane);
    expect((await presentation(reopened)).epoch).toBeGreaterThan(initial.epoch);
    expect(JSON.stringify(previewDraft(fixture))).toBe(saved);
    await keys(reopened, 'z');
    expect(fixture.closes).toHaveLength(2);
    await reopened.unmount();
  });

  test(`Native ${language} ${columns}×${rows} offers direct entry only in the path field`, { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on);
    fixture.store.uiLanguage = language;
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(pane);
    const instruction = tr(columns === 32 ? 'native.path.type_here' : 'native.path.type_here_and_paste');
    await keys(ui, { key: 'l', ctrl: true });
    expect(await visibleText(ui)).not.toContain(instruction);
    await keys(ui, 'return');
    expect(await visibleText(ui)).toContain(instruction);
    await keys(ui, back, 'down', 'down', 'return');
    expect(await visibleText(ui)).not.toContain(instruction);
    await ui.unmount();
  });
}

test('Native Close protects staged shortcut changes independently of the display draft', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4');
  await selectSetting(ui, 'keyboard-shortcuts');
  await keys(ui, 'return', 'return', 'z');
  await ui.press({ key: 'close' });
  expect(await ui.find({ type: 'Text', text: t('native.close.loss.shortcuts', 'en') })).toBeDefined();
  expect(await ui.find({ type: 'Text', text: t('native.close.loss.display', 'en') })).toBeUndefined();
  await ui.press({ key: 'keep-editing' });
  expect(await visibleText(ui)).toContain('Pending Z');
  expect(fixture.closes).toHaveLength(0);
  expect(fixture.store.shortcuts.bindings).toEqual({});
  await ui.press({ key: 'close' });
  await ui.press({ key: 'discard-and-close' });
  expect(fixture.closes).toHaveLength(1);
  expect(fixture.calls.filter(call => call.operation === 'set_editor_shortcuts')).toHaveLength(0);
  await ui.unmount();
});

test('a compact Native target distinguishes a project using the default from editing the default directly', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  fixture.behavior.process = (request, next) => {
    if (request.operation === 'profiles_read') return { value: reply({ version: 1, revision: '1'.repeat(64),
      profiles: [{ id: 'field-work', name: 'Field Work', display: fixture.store.draft.display }], bindings: [],
    }) };
    if (request.operation === 'read') {
      const target = request.payload.target;
      const profile = target.kind === 'profile';
      return { value: reply({ ...readResult(fixture.store.draft), configuration: {
        target, profile_id: profile ? 'field-work' : null, profile_name: profile ? 'Field Work' : null,
        project_root: null, reason: profile ? 'profile' : 'user', shared_projects: [],
      } }) };
    }
    return next();
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } });
  expect(await visibleText(ui)).toContain('Project · User default');
  const profiles = { key: 'o', ctrl: true } as const;
  await keys(ui, profiles, 'down', 'return', 'return', profiles, 'home', 'return');
  expect(await visibleText(ui)).toContain('Target · User default');
  expect(await visibleText(ui)).not.toContain('Project · User default');
  expect(fixture.calls.filter(call => call.operation === 'read').map(call => call.payload.target)).toEqual([
    { kind: 'project', path: '/work' }, { kind: 'profile', id: 'field-work' }, { kind: 'user' },
  ]);
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
  await ui.unmount();
});
