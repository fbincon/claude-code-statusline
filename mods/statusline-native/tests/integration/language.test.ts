import { PROTOCOL_VERSION } from '../../lib/generated-contracts.ts';
import { clientKey } from '../fixtures.ts';
import { expect, test } from 'claude-code/testing';
import { setup, START, RUN, PANE, keys, selectSetting, output, reply, sample, previewDraft, presentation, selectedSetting, visibleText } from '../fixtures.ts';
import { LANGUAGES, t } from '../../lib/i18n/index.ts';
import type { Language } from '../../lib/i18n/index.ts';

test('registered languages cycle forwards and backwards without replacing the display draft', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const view = async () => await presentation(ui);
  const headings: Partial<Record<Language, string>> = {
    en: 'Configure Status Line', 'zh-CN': '配置状态栏', 'zh-TW': '設定狀態列',
    ja: 'ステータスライン設定', ko: '상태 표시줄 설정',
  };
  await keys(ui, '4');
  await selectSetting(ui, 'ui-language');
  const draft = JSON.stringify(previewDraft(fixture));
  for (const language of [...LANGUAGES.slice(1), 'en'] as typeof LANGUAGES[number][]) {
    await keys(ui, 'right');
    expect((await view()).language).toBe(language);
    expect(fixture.store.uiLanguage).toBe(language);
    expect(await ui.find({in: await clientKey(ui), type:'Text', text:headings[language] ?? t('native.ui.client.draw.configure_status_line', language)})).toBeDefined();
    expect(JSON.stringify(previewDraft(fixture))).toBe(draft);
  }
  await keys(ui, 'left');
  const lastLanguage = LANGUAGES[LANGUAGES.length - 1]!;
  expect(fixture.store.uiLanguage).toBe(lastLanguage);
  await selectSetting(ui, 'field:statusline_language');
  for (const language of [...LANGUAGES.slice(1), 'en'] as typeof LANGUAGES[number][]) {
    await keys(ui, 'right');
    expect(previewDraft(fixture).display.statusline_language).toBe(language);
    expect(fixture.store.draft.display.statusline_language).toBe('en');
    expect(fixture.store.uiLanguage).toBe(lastLanguage);
  }
  await keys(ui, 'q');
  await ui.unmount();
  await $.command.run(RUN);
  const reopened = await $.ui.mount(PANE);
  expect((await presentation(reopened)).language).toBe(lastLanguage);
  await reopened.unmount();
});

test('language persists immediately across cancel and reopening while display draft stays independent', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const props = async () => await presentation(ui);
  const before = JSON.stringify(fixture.store.draft);
  await keys(ui,'4',' ');
  const draft = JSON.stringify(previewDraft(fixture));
  expect(draft).not.toBe(before);
  await selectSetting(ui,'ui-language');
  await keys(ui,'right');
  expect((await props()).language).toBe('zh-CN');
  expect(await selectedSetting(ui, 'ui-language')).toBe(true);
  expect(JSON.stringify(previewDraft(fixture))).toBe(draft);
  expect(fixture.store.uiLanguage).toBe('zh-CN');
  expect(JSON.stringify(fixture.store.draft)).toBe(before);
  expect(fixture.calls.some(c=>c.operation==='apply')).toBe(false);
  expect(await ui.find({in: await clientKey(ui),type:'Text',text:'配置状态栏'})).toBeDefined();
  await keys(ui,'q');
  expect(fixture.closes).toHaveLength(0);
  await ui.press({ key: 'discard-and-close' });
  expect(fixture.closes).toHaveLength(1);
  await ui.unmount();
  await $.command.run(RUN);
  const reopened=await $.ui.mount(PANE);
  expect((await presentation(reopened)).language).toBe('zh-CN');
  expect(JSON.stringify(fixture.store.draft)).toBe(before);
  await keys(reopened,'4');
  await selectSetting(reopened,'ui-language');
  await keys(reopened,'left');
  expect(fixture.store.uiLanguage).toBe('en');
  await reopened.unmount();
});

test('rejected language write restores the last display language without replacing the draft', {timeoutMs: 20000}, async ($, on) => {
  const fixture=setup(on);
  fixture.behavior.process=(request,next)=>request.operation==='set_ui_language'
    ? {value:output(JSON.stringify({protocol_version:PROTOCOL_VERSION,error:{code:'io_error',message:'Storage refused.',localization:null}}),2)} : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui=await $.ui.mount(PANE);
  await keys(ui,'4');
  await selectSetting(ui,'ui-language');
  const before=previewDraft(fixture);
  await keys(ui,'right');
  const after=await presentation(ui);
  expect(after.language).toBe('en');
  expect(await visibleText(ui)).toContain('Could not confirm the saved interface language');
  expect(previewDraft(fixture)).toEqual(before);
  expect(fixture.store.uiLanguage).toBe('en');
  await ui.unmount();
});

test('initial shared language and bilingual search keep user text and command shortcuts intact', {timeoutMs: 20000}, async ($, on) => {
  const fixture=setup(on);
  fixture.store.uiLanguage='zh-CN';
  await $.session.start(START);
  await $.command.run(RUN);
  const ui=await $.ui.mount(PANE);
  expect(await ui.find({in: await clientKey(ui),type:'Text',text:'配置状态栏'})).toBeDefined();
  await keys(ui,{key:'a',ctrl:true},'/','剩','余','上','下','文','return');
  expect(await visibleText(ui)).toContain('剩余上下文');
  expect(await ui.find({in: await clientKey(ui),key:'item-main:context-remaining'})).toBeDefined();
  expect(previewDraft(fixture)).toEqual(fixture.store.draft);
  await ui.unmount();
});

test('both Native commands use the saved menu language and answer help or invalid arguments without opening a pane', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  for (const language of ['en', 'zh-CN'] as const) {
    fixture.store.uiLanguage = language;
    await $.session.start(START);
    const requests = fixture.calls.length;
    for (const [command, description, usage] of [
      [RUN.command, 'native.hooks.register.open_the_experimental_in_session_client_tui', 'slash.native_usage'],
      ['statusline-task', 'slash.task_description', 'slash.task_usage'],
    ] as const) {
      expect(fixture.descriptions[command]).toBe(t(description, language));
      const help = t(usage, language);
      expect(help).toContain('/' + command);
      for (const args of ['help', '-h', '  --help  '])
        expect((await $.command.run({ ...RUN, command, args })).text).toBe(help);
      expect((await $.command.run({ ...RUN, command, args: 'extra --help' })).text)
        .toBe(t('slash.no_arguments', language, { usage: help }));
    }
    expect(fixture.calls).toHaveLength(requests);
    expect(fixture.opens).toHaveLength(0);
    expect(fixture.configCalls).toHaveLength(0);
  }
});

test('Native command collisions, reloads and unplaced panes use the saved interface language', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on), language = 'zh-CN';
  fixture.store.uiLanguage = language;
  fixture.behavior.editorPaneStillOpen = true;
  fixture.commands.push({ name: RUN.command, description: 'Other editor', source: 'plugin', plugin: 'other' });
  await $.session.start(START);
  expect(fixture.toasts).toContain(t('slash.native_reloaded', language));
  expect(fixture.logs).toContain(t('slash.command_conflict', language, { command: '/' + RUN.command }));
  expect(fixture.descriptions[RUN.command]).toBeUndefined();
  expect((await $.command.run({ ...RUN, args: '--help' })).text).toBe('foreign command');
  expect(fixture.opens).toHaveLength(0);

  fixture.commands.pop();
  fixture.behavior.editorPaneStillOpen = false;
  const detail = 'No terminal surface';
  fixture.behavior.paneUnavailableReason = detail;
  await $.session.start(START);
  expect((await $.command.run(RUN)).text).toBe(t('slash.native_open_failed', language, { detail }));
  expect((await $.command.run({ ...RUN, command: 'statusline-task' })).text).toBe(t('task.fallback', language));
  expect(fixture.opens).toHaveLength(2);
  expect(fixture.configCalls).toHaveLength(0);
});

test('statusline language previews a display draft and cancel discards it in either interface language', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.store.uiLanguage = 'zh-CN';
  fixture.behavior.process = (request, next) => request.operation === 'preview'
    ? {value: reply(sample(request.payload.draft.display.statusline_language === 'zh-CN' ? '上下文 剩余 73%' : 'Context 73% left'))} : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const view = async () => await presentation(ui);
  await keys(ui, '4');
  await selectSetting(ui, 'field:statusline_language');
  await keys(ui, 'right');
  const current = await view();
  expect(current.language).toBe('zh-CN');
  expect(previewDraft(fixture).display.statusline_language).toBe('zh-CN');
  expect(await selectedSetting(ui, 'field:statusline_language')).toBe(true);
  expect(fixture.store.draft.display.statusline_language).toBe('en');
  expect(fixture.calls.some(c => c.operation === 'apply' || c.operation === 'set_ui_language')).toBe(false);
  expect(await ui.find({in: await clientKey(ui), type:'Text', text:'上下文 剩余 73%'})).toBeDefined();
  await selectSetting(ui, 'ui-language');
  await keys(ui, 'left');
  expect((await view()).language).toBe('en');
  expect(previewDraft(fixture).display.statusline_language).toBe('zh-CN');
  await keys(ui, 'q');
  expect(fixture.closes).toHaveLength(0);
  await ui.press({ key: 'discard-and-close' });
  expect(fixture.closes).toHaveLength(1);
  await ui.unmount();
  expect(fixture.store.draft.display.statusline_language).toBe('en');
  await $.command.run(RUN);
  const reopened = await $.ui.mount(PANE);
  expect(previewDraft(fixture).display.statusline_language).toBe('en');
  await reopened.unmount();
});

test('saving statusline language persists the complete draft while a refusal retains edits', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let refused = true;
  fixture.behavior.process = (request, next) => request.operation === 'apply' && refused
    ? {value: output(JSON.stringify({protocol_version:PROTOCOL_VERSION,error:{code:'io_error',message:'Write refused.',localization:null}}),2)} : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const view = async () => await presentation(ui);
  await keys(ui, '4', 'right');
  await selectSetting(ui, 'field:statusline_language');
  await keys(ui, 'right');
  expect(previewDraft(fixture).display.statusline_language).toBe('zh-CN');
  await keys(ui, 'S');
  expect(fixture.store.draft.display.statusline_language).toBe('en');
  expect(previewDraft(fixture).display.statusline_language).toBe('zh-CN');
  expect(previewDraft(fixture).display.use_colors).toBe(false);
  expect(await visibleText(ui)).toContain('Write refused');
  expect(await visibleText(ui)).toContain('check');
  await keys(ui, 'k');
  expect(await visibleText(ui)).toContain('No tool changes');
  expect(previewDraft(fixture).display.statusline_language).toBe('zh-CN');
  refused = false;
  await keys(ui, 'S');
  expect(fixture.store.draft.display.statusline_language).toBe('zh-CN');
  expect(fixture.store.draft.display.use_colors).toBe(false);
  expect(fixture.store.uiLanguage).toBe('en');
  expect(fixture.calls.filter(c => c.operation === 'apply')).toHaveLength(2);
  await keys(ui, 'q');
  await ui.unmount();
  await $.command.run(RUN);
  const reopened = await $.ui.mount(PANE);
  expect(previewDraft(fixture).display.statusline_language).toBe('zh-CN');
  await reopened.unmount();
});
