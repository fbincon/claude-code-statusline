import { expect, test } from 'claude-code/testing';
import { copyDraft } from '../../lib/editor/draft.ts';
import { differences } from '../../lib/editor/import-differences.ts';
import { t } from '../../lib/i18n/index.ts';
import { component, keys, nodeText, PANE, presentation, previewDraft, reply, RUN, selectSetting, setup, START, visibleText } from '../fixtures.ts';

const back = { key: 'g', ctrl: true } as const;
const previewIndex = (projected: Awaited<ReturnType<typeof presentation>>) =>
  projected.frame.findIndex(node => node[1].key === 'preview-region');
const previewRows = (labels: readonly string[]) => labels.map(text => [{ text, bold: false, foreground: null, background: null }]);

for (const language of ['en', 'zh-CN'] as const) for (const [columns, rows] of [[32, 12], [72, 26]] as const) {
  const pane = { ...PANE, viewport: { columns: 160, rows: 50 },
    props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } };

  test(`Native ${language} ${columns}×${rows} follows visible keys and identifies group and color targets`, { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on);
    fixture.store.uiLanguage = language;
    const remap = language === 'en';
    fixture.store.shortcuts = { ...fixture.store.shortcuts, bindings: {
      'add-item': 'M', ...(remap ? { 'preview-row': 'J', 'apply-color': 'J' } : {}),
    }, revision: '3'.repeat(64) };
    fixture.behavior.process = (request, next) => request.operation === 'preview'
      ? { value: reply({ sample: true, main: previewRows(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-4']), subagents: previewRows(['AGENT-1', 'AGENT-2']) }) } : next();
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(pane);
    const region = async (key: string) => {
      const projected = await presentation(ui);
      expect([projected.displayColumns, projected.displayRows]).toEqual([columns, rows]);
      const index = projected.frame.findIndex(node => node[1].key === key);
      expect(index >= 0).toBe(true);
      return nodeText(projected.frame, index);
    };
    const sample = () => region('preview-region'), content = () => region('content-region');
    const visible = async () => (await visibleText(ui)).replace(/\s+/gu, ' ');
    const next = remap ? { key: 'j' } as const : { key: 'n', ctrl: true } as const;
    const hint = t('preview.next_row_hint', language, { key: remap ? 'J' : 'Ctrl+N' });
    expect(await visible()).toContain(hint);
    await keys(ui, next);
    expect(await sample()).toContain('MAIN-2');
    expect(await sample()).not.toContain('MAIN-1');
    await keys(ui, { key: 'w', ctrl: true }, next, next);
    expect(await visible()).toContain(hint);
    expect(await sample()).toContain(columns < 40 ? '32c' : '40c');
    expect(await sample()).toContain('MAIN-4');
    await keys(ui, '/', 'zz-miss');
    expect(await content()).toContain(t('catalog.search.confirm_catalog', language, { enter: 'Tab', key: 'M' }));
    expect(await visible()).not.toContain(hint);
    await keys(ui, 'm');
    expect(await content()).toContain('zz-missm');
    await keys(ui, 'tab');
    expect(await content()).toContain(t('catalog.search.open_catalog', language, { key: 'M' }));
    await keys(ui, 'm');
    expect(await content()).toContain(t('composition.picker', language));
    await keys(ui, back, back, { key: 'b', ctrl: true });
    if (rows === 12) {
      const detail = t('composition.groups.need_items', language, {
        scope: t('composition.groups.main', language), add: 'M', groups: 'Ctrl+B',
      });
      expect((await content()).replace(/\s/gu, '')).toContain(detail.replace(/\s/gu, ''));
      expect(await content()).not.toContain(t('composition.groups.create', language));
      expect(previewIndex(await presentation(ui))).toBe(-1);
      expect(await visible()).not.toContain(hint);
      await keys(ui, next, next, next);
      await ui.redraw({ ...pane.props, bodyColumns: 72, scroll: { offset: 0, bodyRows: 26 } });
      await ui.resize({ columns: 72, rows: 26 });
      const widened = await presentation(ui);
      expect(nodeText(widened.frame, previewIndex(widened))).toContain('MAIN-1');
      await ui.redraw(pane.props);
      await ui.resize({ columns, rows });
    } else {
      expect(await visible()).toContain(hint);
      expect(await sample()).toContain('MAIN-1');
      await keys(ui, next, next, next);
    }
    await keys(ui, 'return');
    expect(await content()).toContain(t('composition.groups.subagent', language));
    expect(await sample()).toContain('AGENT-1');
    expect(await sample()).not.toContain('MAIN-1');
    expect(await visible()).toContain(hint);
    await keys(ui, next);
    expect(await sample()).toContain('AGENT-2');
    expect(await sample()).not.toContain('AGENT-1');
    await keys(ui, 'return');
    if (rows === 12) {
      expect(previewIndex(await presentation(ui))).toBe(-1);
      expect(await visible()).not.toContain(hint);
    } else {
      expect(await sample()).toContain('MAIN-4');
      expect(await sample()).not.toContain('MAIN-1');
    }
    await keys(ui, 'return');
    expect(await sample()).toContain('AGENT-2');
    await keys(ui, 'end', 'return', 'end', 'return');
    // At 32×12 the group controls can occupy the whole pane. Check the
    // accepted draft once the sample is visible again, before editing colors.
    await keys(ui, back);
    expect(await sample()).toContain('MAIN-4');
    expect(previewDraft(fixture).display.subagents.groups).toHaveLength(1);
    expect(previewDraft(fixture).display.groups).toHaveLength(0);
    expect(fixture.store.draft.display.subagents.groups).toHaveLength(0);
    await keys(ui, { key: 'e', ctrl: true });
    const colorNext = { key: 'n', ctrl: true } as const;
    const colorHint = t('preview.next_row_hint', language, { key: 'Ctrl+N' });
    const applyColor = remap ? { key: 'j' } as const : { key: 's', ctrl: true } as const;
    for (const field of ['foreground', 'background'] as const) {
      await selectSetting(ui, 'item:' + field);
      await keys(ui, 'return');
      expect(await content()).toContain(t('colors.' + field, language) + ' · ');
      expect(await content()).toContain(t('colors.inherit', language));
      expect(await visible()).toContain(colorHint);
      await keys(ui, colorNext);
      expect(await sample()).toContain('MAIN-2');
      expect(await sample()).not.toContain('MAIN-1');
      await keys(ui, 'end', 'up', 'up', 'return', { key: 'u', ctrl: true }, 'j');
      expect(await content()).toContain('j');
      expect(await visible()).not.toContain(colorHint);
      expect(await sample()).toContain('MAIN-2');
      await keys(ui, back, 'home', colorNext, colorNext, colorNext);
      await keys(ui, 'down', 'return', field === 'foreground' ? back : applyColor);
    }
    const item = previewDraft(fixture).display.instances[0]!;
    expect(item.options.background).toBe('default');
    expect(item.options.foreground).toBe(null);
    expect(fixture.store.draft.display.instances[0]!.options.background).toBe(null);
    await keys(ui, back, 's');
    expect(fixture.store.draft.display.instances[0]!.options.background).toBe('default');
    expect(fixture.store.draft.display.subagents.groups).toHaveLength(1);
    expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
    await ui.unmount();
  });

  if (rows === 12) test(`Native ${language} ${columns}×${rows} can turn the sample when main group members are available`, { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on);
    fixture.store.uiLanguage = language;
    fixture.store.draft.display.instances.push(component('current-dir'));
    const remap = language === 'en';
    if (remap) fixture.store.shortcuts = { ...fixture.store.shortcuts, bindings: { 'preview-row': 'J' }, revision: '3'.repeat(64) };
    fixture.behavior.process = (request, next) => request.operation === 'preview'
      ? { value: reply({ sample: true, main: previewRows(['MAIN-1', 'MAIN-2']), subagents: [] }) } : next();
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(pane);
    await keys(ui, { key: 'b', ctrl: true });
    const main = await presentation(ui);
    const content = (projected: typeof main) => nodeText(projected.frame, projected.frame.findIndex(node => node[1].key === 'content-region'));
    expect(content(main)).toContain(t('composition.groups.scope', language, { scope: t('composition.groups.main', language) }));
    expect(content(main)).toContain(t('composition.groups.create', language));
    expect(nodeText(main.frame, previewIndex(main))).toContain('MAIN-1');
    expect((await visibleText(ui)).replace(/\s+/gu, ' ')).toContain(t('preview.next_row_hint', language, { key: remap ? 'J' : 'Ctrl+N' }));
    await keys(ui, remap ? { key: 'j' } : { key: 'n', ctrl: true });
    const next = await presentation(ui);
    expect(nodeText(next.frame, previewIndex(next))).toContain('MAIN-2');
    expect(nodeText(next.frame, previewIndex(next))).not.toContain('MAIN-1');
    await keys(ui, 'down', 'return');
    expect(content(await presentation(ui))).toContain(t('composition.groups.first', language));
    expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    await ui.unmount();
  });

  test(`Native ${language} ${columns}×${rows} identifies same-type import changes before accepting`, { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on);
    fixture.store.uiLanguage = language;
    for (const [id, label] of [['slot-a', 'North'], ['slot-b', 'South']] as const) {
      const instance = component('text');
      instance.id = id;
      instance.options.label = label;
      fixture.store.draft.display.instances.push(instance);
    }
    fixture.behavior.process = (request, next) => {
      if (request.operation !== 'review_import') return next();
      const draft = copyDraft(request.payload.draft);
      for (const item of draft.display.instances) if (item.type_id === 'text') item.enabled = false;
      return { value: reply({ draft, changes: differences(request.payload.draft, draft) }) };
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(pane);
    await keys(ui, '4');
    await selectSetting(ui, 'import-file');
    await keys(ui, 'return', 'return', 'return');
    let seen = '';
    for (let page = 0; page < 16 && !seen.includes('South(slot-b)'); page++) {
      const { frame } = await presentation(ui);
      const content = frame.findIndex(node => node[1].key === 'content-region');
      seen += nodeText(frame, content).replace(/\s/gu, '');
      await keys(ui, 'pagedown');
    }
    expect(seen).toContain('North(slot-a)');
    expect(seen).toContain('South(slot-b)');
    expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    await keys(ui, 'a');
    expect(previewDraft(fixture).display.instances.filter(item => item.type_id === 'text').every(item => !item.enabled)).toBe(true);
    expect(fixture.store.draft.display.instances.every(item => item.enabled)).toBe(true);
    await ui.unmount();
  });
}
