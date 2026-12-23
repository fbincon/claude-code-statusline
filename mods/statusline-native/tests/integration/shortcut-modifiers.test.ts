import { expect, test } from 'claude-code/testing';
import type { ClientKeyEvent } from 'claude-code';
import { t } from '../../lib/i18n/index.ts';
import { keys, PANE, RUN, selectSetting, setup, START, visibleText } from '../fixtures.ts';

test('modified save keys stay distinct during recording and draft editing', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const modifiedSave: ClientKeyEvent = { key: 's', ctrl: true, shift: true };
  const save: ClientKeyEvent = { key: 's', ctrl: true };
  const preferenceWrites = () => fixture.calls.filter(call => call.operation === 'set_editor_shortcuts');
  const displayWrites = () => fixture.calls.filter(call => call.operation === 'apply');

  try {
    await keys(ui, ' ', '4');
    await selectSetting(ui, 'keyboard-shortcuts');
    await keys(ui, 'return', 'return', modifiedSave);
    expect(await visibleText(ui)).toContain(t('shortcuts.unsupported-modifiers', 'en'));
    expect(preferenceWrites()).toHaveLength(0);
    expect(displayWrites()).toHaveLength(0);

    await keys(ui, save, 'tab', { key: 'return', ctrl: true }, { key: 'return', shift: true });
    expect(preferenceWrites()).toHaveLength(0);
    await keys(ui, 'return');
    expect(preferenceWrites()).toHaveLength(1);
    expect(fixture.store.shortcuts.bindings.save).toBe('Ctrl+S');

    await keys(ui, { key: 'g', ctrl: true }, '1', modifiedSave);
    expect(displayWrites()).toHaveLength(0);
    expect(fixture.store.draft.display.instances[0]?.enabled).toBe(true);
    await keys(ui, save);
    expect(displayWrites()).toHaveLength(1);
    expect(fixture.store.draft.display.instances[0]?.enabled).toBe(false);
  } finally {
    await ui.unmount();
  }
});
