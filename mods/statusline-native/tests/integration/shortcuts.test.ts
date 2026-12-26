import { expect, test } from 'claude-code/testing';
import { keys, PANE, reply, RUN, sample, selectedSetting, selectSetting, setup, START, visibleText } from '../fixtures.ts';
import { t } from '../../lib/i18n/index.ts';

test('editing shortcuts preserves the native draft and changes the visible controls', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, ' ', '4');
  await selectSetting(ui, 'keyboard-shortcuts');
  await keys(ui, 'return');
  await ui.resize({ columns: 32, rows: 12 });
  await keys(ui, '/', 'save display', 'return');
  const compact = (await visibleText(ui)).replace(/ +/gu, ' ');
  expect(compact).toContain('› Save display S');
  expect(compact).toContain('OPTION ACTIVE KEY');
  expect(compact).toContain('─ Editor and draft ─');
  await ui.resize({ columns: 100, rows: 30 });
  expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain('› Save display S');
  await keys(ui, 'return');
  expect(await visibleText(ui)).toContain('Claude reserves Ctrl+D, Ctrl+X, Ctrl+Z');
  await keys(ui, { key: 'd', ctrl: true });
  expect(await visibleText(ui)).toContain('Claude reserves Ctrl+D. Choose another key.');
  await keys(ui, 'z');
  expect(fixture.store.shortcuts.bindings).toEqual({});
  const staged = (await visibleText(ui)).replace(/ +/gu, ' ');
  expect(staged).toContain('Active Terminal Ctrl+S · Client S');
  expect(staged).toContain('Pending Z');
  expect(staged).toMatch(/Tab\s*, then Enter to save/u);
  await keys(ui, 'tab');
  const focused = (await visibleText(ui)).replace(/ +/gu, ' ');
  expect(focused).toContain('›[Save shortcuts]');
  expect(focused).toContain('Tab to list');
  await keys(ui, 'return');
  expect(fixture.store.shortcuts.bindings).toEqual({ save: 'Z' });
  expect(await visibleText(ui)).not.toContain('Pending Z');
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
  await keys(ui, { key: 'g', ctrl: true }, '1', 's');
  expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain('Z save');
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
  await keys(ui, '/', 'Z', 'return', 'z');
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
  expect(fixture.store.draft.display.instances[0]!.enabled).toBe(false);
  await ui.unmount();
});

test('finishing with pending Claude preferences keeps their apply and close controls available', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  fixture.store.shortcuts = { schema_version: 1, bindings: { 'apply-host-preferences': 'B', finish: 'J', close: 'Z' }, revision: '3'.repeat(64), warning: null };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, viewport: { columns: 170, rows: 40 }, props: { ...PANE.props, bodyColumns: 140 } });
  await keys(ui, '4', 'h');
  await selectSetting(ui, 'host-theme');
  await keys(ui, 'right', 'j');
  const screen = async () => (await visibleText(ui)).replace(/ +/gu, ' ');
  const notice = t('shortcuts.host-preferences-pending', 'en', { apply: 'B', close: 'Z' });
  expect(await screen()).toContain(notice);
  expect(await screen()).toContain('J ' + t('ui.hints.save_and_review_preferences', 'en'));
  await keys(ui, 'j');
  expect(await screen()).toContain(notice);
  expect(fixture.configCalls).toHaveLength(0);
  expect(fixture.closes).toHaveLength(0);
  await keys(ui, 'b');
  expect(fixture.configCalls).toEqual([{ key: 'theme', value: 'light' }]);
  expect(await screen()).toContain('J ' + t('ui.hints.save_and_exit', 'en'));
  await keys(ui, 'j');
  expect(fixture.closes).toHaveLength(1);
  await ui.unmount();
});

for (const instances of [false, true]) {
  const picker = instances ? 'composition.picker_instances' : 'composition.picker';
  test('finishing from the ' + (instances ? 'catalog instance list' : 'component catalog') +
    ' transfers focus to pending Claude preferences', { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on);
    fixture.store.shortcuts = { schema_version: 1, bindings: { 'apply-host-preferences': 'B', finish: 'J', close: 'Z' },
      revision: '3'.repeat(64), warning: null };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 170, rows: 40 }, props: { ...PANE.props, bodyColumns: 140 } });
    try {
      await keys(ui, '4', 'h');
      await selectSetting(ui, 'host-theme');
      await keys(ui, 'right', '1');
      if (instances) await keys(ui, 'd');
      await keys(ui, 'a');
      if (instances) await keys(ui, 'return', 'home');
      const screen = async () => (await visibleText(ui)).replace(/ +/gu, ' ');
      expect(await screen()).toContain(t(picker, 'en'));
      await keys(ui, 'return', 's');
      expect(fixture.store.draft.display.instances[0]!.enabled).toBe(false);
      expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
      expect(fixture.configCalls).toHaveLength(0);
      expect(await screen()).toContain(t(picker, 'en'));

      await keys(ui, 'j');
      expect(await screen()).not.toContain(t(picker, 'en'));
      expect(await selectedSetting(ui, 'host-theme')).toBe(true);
      expect(await screen()).toContain(t('shortcuts.host-preferences-pending', 'en', { apply: 'B', close: 'Z' }));
      expect(fixture.configCalls).toHaveLength(0);
      expect(fixture.closes).toHaveLength(0);
      await keys(ui, 'b');
      expect(fixture.configCalls).toEqual([{ key: 'theme', value: 'light' }]);
      await keys(ui, 'z');
      expect(fixture.closes).toHaveLength(1);
    } finally {
      await ui.unmount();
    }
  });
}

test('the native color panel shows its current apply key and Ctrl+G for cancelling edits', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  fixture.store.shortcuts = { schema_version: 1, bindings: { 'apply-color': 'J' }, revision: '3'.repeat(64), warning: null };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, { key: 'e', ctrl: true });
  await selectSetting(ui, 'item:foreground');
  await keys(ui, 'return');
  const help = t('shortcuts.color-help', 'en', { enter: 'Enter', apply: 'J', back: 'Ctrl+G' });
  const screen = async () => (await visibleText(ui)).replace(/ +/gu, ' ');
  expect(await screen()).toContain(help);
  await keys(ui, 'end', 'up', 'up', 'return');
  expect(await screen()).toContain(t('shortcuts.color-input-help', 'en', { enter: 'Enter', back: 'Ctrl+G', clear: 'Ctrl+U' }));
  await keys(ui, { key: 'g', ctrl: true }, { key: 's', ctrl: true });
  expect(await screen()).toContain(help);
  await keys(ui, 'j');
  expect((await screen()).includes(help)).toBe(false);
  expect(fixture.calls.filter(c => c.operation === 'apply')).toHaveLength(0);
  await ui.unmount();
});

test('native color paging and draft application use the contextual keys shown in the shortcuts list', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  fixture.store.shortcuts = { schema_version: 1, bindings: { save: 'Z', 'apply-color': 'Ctrl+N' },
    revision: '3'.repeat(64), warning: null };
  const firstSample = sample('First sample row');
  fixture.behavior.process = (request, next) => request.operation === 'preview'
    ? { value: reply({ ...firstSample, main: [...firstSample.main, ...sample('Second sample row').main] }) } : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const wide = { ...PANE.props, bodyColumns: 72, scroll: { offset: 0, bodyRows: 26 } };
  const ui = await $.ui.mount({ ...PANE, viewport: { columns: 160, rows: 50 }, props: wide });
  const back = { key: 'g', ctrl: true } as const, apply = { key: 'n', ctrl: true } as const;
  const saves = () => fixture.calls.filter(row => row.operation === 'apply').length;
  const screen = async () => (await visibleText(ui)).replace(/ +/gu, ' ');
  await keys(ui, '4');
  await selectSetting(ui, 'keyboard-shortcuts');
  await keys(ui, 'return', '/', 'preview-row', 'return');
  expect(await visibleText(ui)).toContain(t('shortcuts.preview-row-context', 'en', { general: 'Ctrl+N', colors: 'Ctrl+P' }));
  await keys(ui, back);
  await selectSetting(ui, 'field:theme');
  await keys(ui, 'return', 'down', 'return');
  await ui.redraw({ ...wide, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } });
  const narrow = await screen();
  expect(narrow).toContain('Ctrl+N to draft');
  expect(narrow).toContain('Ctrl+G back');
  expect(narrow).toContain('Enter choose');
  expect(narrow).toContain('Ctrl+P next row');
  expect(narrow).toContain('First sample row');
  await keys(ui, { key: 'p', ctrl: true });
  expect(await screen()).toContain('Second sample row');
  expect(await screen()).not.toContain('First sample row');
  expect(saves()).toBe(0);
  await ui.redraw(wide);
  expect(await visibleText(ui)).toContain(t('colors.candidate', 'en', { value: t('values.dark', 'en') }));
  await keys(ui, apply);
  const staged = t('colors.staged', 'en', { save: 'Z' });
  expect(await screen()).toContain(staged);
  expect(saves()).toBe(0);
  await keys(ui, 'return', 'z');
  expect(await screen()).not.toContain(staged);
  expect(await visibleText(ui)).toContain(t('colors.candidate', 'en', { value: t('values.dark', 'en') }));
  expect(saves()).toBe(0);
  await keys(ui, apply, 'z');
  expect(fixture.store.draft.display.theme).toBe('dark');
  expect(saves()).toBe(1);
  await ui.unmount();
});

test('scoped shortcuts preserve a shared key and review a conflict through a filtered compact panel', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const back = { key: 'g', ctrl: true } as const;
  const screen = async () => (await visibleText(ui)).replace(/\s+/gu, ' ');
  const writes = () => fixture.calls.filter(call => call.operation === 'set_editor_shortcuts');
  try {
    await keys(ui, '4');
    await selectSetting(ui, 'keyboard-shortcuts');
    await keys(ui, 'return', '/', 'save display', 'return');
    await ui.resize({ columns: 32, rows: 12 });
    await keys(ui, 'return', { key: 'a', ctrl: true });
    expect(await screen()).toContain('Open component catalog');
    await keys(ui, 'tab', 'return');
    expect(writes()).toHaveLength(0);
    expect(await screen()).toContain('Conflicts');
    await keys(ui, 'return');
    await ui.resize({ columns: 108, rows: 28 });
    expect(await screen()).toMatch(/› Open component catalog/u);
    await keys(ui, back);
    expect(await screen()).toContain('Filter save display');
    await keys(ui, 'return', 'z', 'right', 'return', 'delete', 'right', 'backspace');
    expect(await screen()).toContain('[› Client]');
    expect(await screen()).toContain('Scope binding · Preset');
    expect(await screen()).toContain('Delete inherit');
    expect(await screen()).toContain('Backspace preset');
    await keys(ui, 'tab', 'return');
    expect(writes()).toHaveLength(1);
    expect(fixture.store.shortcuts.schema_version).toBe(2);
    expect(fixture.store.shortcuts.bindings).toEqual({ save: 'Z', terminal: { save: 'Delete' }, native: { save: null } });
    await keys(ui, back, '1');
    expect(await screen()).toContain('S save');
    await keys(ui, '4');
    await selectSetting(ui, 'keyboard-shortcuts');
    await keys(ui, 'return', 'left', 'delete', 'tab', 'return');
    expect(writes()).toHaveLength(2);
    expect(fixture.store.shortcuts.bindings).toEqual({ save: 'Z', terminal: { save: 'Delete' } });
    await keys(ui, back, '1');
    expect(await screen()).toContain('Z save');
    expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
  } finally {
    await ui.unmount();
  }
});

test('shortcut details retain their title, scoped binding and read-only navigation in the Client', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const screen = async () => (await visibleText(ui)).replace(/ +/gu, ' ');
  const back = { key: 'g', ctrl: true } as const;
  try {
    await keys(ui, '4');
    await selectSetting(ui, 'keyboard-shortcuts');
    await keys(ui, 'return', 'right');
    expect(await screen()).toContain('[› Terminal]');
    expect(await screen()).toContain('switch scope');
    await keys(ui, 'return', 'j', '?');
    expect(await screen()).toContain('Effective keys by page');
    expect(await screen()).toContain('Ctrl+S → J');
    expect(await screen()).toContain('Binding sources');
    await ui.redraw({ ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } });
    expect(await screen()).toContain('Save display');
    expect(await screen()).toContain('PgUp/PgDn');
    await keys(ui, 'pagedown', 'end');
    expect(await screen()).toContain('Save display');
    await keys(ui, back);
    expect(await screen()).toContain('[› Terminal]');
    expect(fixture.calls.filter(call => call.operation === 'set_editor_shortcuts' || call.operation === 'apply')).toHaveLength(0);
    expect(fixture.store.shortcuts.bindings).toEqual({});
  } finally {
    await ui.unmount();
  }
});
