import { expect, test } from 'claude-code/testing';
import type { ProcessRunResult } from 'claude-code';
import { START, RUN, PANE, setup, keys, reply, sample, selectedSetting, selectSetting, visibleText, presentation } from '../fixtures.ts';
import { copyDraft } from '../../lib/editor/draft.ts';
import { GRADIENT_PRESETS } from '../../lib/editor/gradients.ts';
import { t } from '../../lib/i18n/index.ts';
import { QUICK_GROUPS } from '../../lib/editor/quick-setup.ts';

const browse = { key: 'p', ctrl: true } as const;
const cancel = { key: 'g', ctrl: true } as const;
const quickTitle = (step: 'appearance' | 'review') => t('quick.title', 'en') + ' · ' + t('quick.' + step, 'en');

async function waitForText(ui: { redraw(): Promise<unknown> }, fragment: string): Promise<string> {
  let screen = '';
  for (let index = 0; index < 12; index++) {
    await ui.redraw();
    screen = await visibleText(ui);
    if (screen.includes(fragment)) return screen;
  }
  throw new Error('No ' + fragment + ' in the projected frame. ' + screen);
}

function deferredResponse() {
  let ready!: () => void;
  let finish!: (value: ProcessRunResult) => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  const pending = new Promise<ProcessRunResult>(resolve => { finish = resolve; });
  return { started, finish, async respond() { ready(); return { value: await pending }; } };
}

test('native editor adds and saves the optional cache cause component and retains it on reopening', {timeoutMs:20000}, async ($,on) => {
  const f=setup(on);
  await $.session.start(START);await $.command.run(RUN);const ui=await $.ui.mount(PANE);
  await keys(ui,{key:'a',ctrl:true},'/', 'cache-miss-reason','return','return','s');
  expect(f.store.draft.display.instances.some(i=>i.type_id==='cache-miss-reason'&&i.enabled)).toBe(true);
  expect(f.calls.some(c=>c.operation==='apply')).toBe(true);
  await ui.unmount();await $.command.run(RUN);const reopened=await $.ui.mount(PANE);
  expect(f.calls.filter(c=>c.operation==='preview').at(-1)!.payload.draft.display.instances.some((i:any)=>i.type_id==='cache-miss-reason'&&i.enabled)).toBe(true);
  await reopened.unmount();
});

test('quick setup preserves a dirty draft on cancel, previews its candidate and saves with the opening revision', {timeoutMs:20000}, async ($,on) => {
  const f=setup(on);
  f.behavior.process=(request,next)=>request.operation==='preset'
    ? {value:reply({draft:{...copyDraft(request.payload.draft), display:{...copyDraft(request.payload.draft).display,theme:'dark'}}})} : next();
  await $.session.start(START);await $.command.run(RUN);const ui=await $.ui.mount(PANE);
  await keys(ui, '4', ' ', browse, 'a');
  await waitForText(ui, quickTitle('appearance'));
  await keys(ui,'s', 'right');
  expect(f.calls.some(c=>c.operation==='apply')).toBe(false);
  expect(f.calls.filter(c=>c.operation==='preview').at(-1)!.payload.draft.display.theme).toBe('light');
  await keys(ui, cancel, 's');
  expect(f.store.draft.display.theme).toBe('classic');
  expect(f.store.draft.display.use_colors).toBe(false);
  await keys(ui, browse, 'return');
  await waitForText(ui, quickTitle('review'));
  await keys(ui, 'down', 'return');
  expect(f.store.draft.display.theme).toBe('dark');
  expect(f.calls.filter(c=>c.operation==='apply').at(-1)!.payload.expected_revision).toBe('1'.repeat(64));
  expect(f.configCalls).toEqual([]);await ui.unmount();
});

test('Native Quick Appearance previews and saves Powerline and icons through the editor protocol', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  const original = JSON.stringify(f.store.draft);
  const scheme = copyDraft(f.store.draft);
  scheme.display.theme = 'ocean';
  scheme.display.separator_style = 'powerline';
  scheme.display.formatting.icons = 'off';
  scheme.display.powerline.row_background_gradient = [...GRADIENT_PRESETS.lagoon];
  scheme.display.instances[0]!.options.background_gradient = ['#163b57', '#285646'];
  const expected = copyDraft(scheme);
  expected.display.powerline_glyph = 'powerline';
  expected.display.powerline.color_mode = 'continuous';
  expected.display.powerline.row_background_gradient = null;
  const featured = copyDraft(expected);
  featured.display.formatting.icons = 'featured';
  f.behavior.process = (request, next) => {
    if (request.operation === 'preset')
      return { value: reply({ draft: request.payload.preset === 'powerline-daily' ? scheme : request.payload.draft }) };
    if (request.operation === 'preview' && request.payload.draft.display.separator_style === 'powerline') {
      const { powerline_glyph, formatting } = request.payload.draft.display;
      const separator = powerline_glyph === 'powerline' ? '\ue0b0' : '>';
      const prefix = formatting.icons === 'featured' ? '🤖 ' : '';
      return { value: reply({
        ...sample(prefix + 'Project ' + separator + ' Model'),
        subagents: sample(prefix + 'Worker ' + separator + ' Running').main,
        scenario: request.payload.scenario,
      }) };
    }
    return next();
  };
  const preview = () => f.calls.filter(call => call.operation === 'preview').at(-1)!.payload.draft;
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, browse, 'down', 'a');
  await waitForText(ui, 'Project > Model');
  expect(preview()).toEqual(scheme);
  await keys(ui, 'down', 'down', 'down', 'down');
  const menu = await waitForText(ui, '› ' + t('quick.powerline.apply', 'en'));
  expect(menu).toContain(t('quick.powerline.disable_gradient', 'en'));
  await keys(ui, 'return');
  await waitForText(ui, 'Project \ue0b0 Model');
  expect(preview()).toEqual(expected);
  await keys(ui, 'tab');
  await waitForText(ui, 'Worker \ue0b0 Running');
  await keys(ui, 'end', 'up', 'up');
  const narrow = { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } };
  await ui.redraw(narrow);
  expect(await waitForText(ui, t('fields.global.formatting.icons.label', 'en'))).toContain('Worker \ue0b0 Running');
  await keys(ui, 'right');
  await waitForText(ui, '🤖 Worker \ue0b0 Running');
  const { displayColumns, displayRows } = await presentation(ui);
  expect([displayColumns, displayRows]).toEqual([32, 12]);
  expect(preview()).toEqual(featured);

  await ui.redraw(PANE.props);
  await keys(ui, 'backspace', 'return');
  await waitForText(ui, quickTitle('review'));
  expect(f.calls.some(call => call.operation === 'apply' || call.operation === 'profiles_apply')).toBe(false);
  expect(JSON.stringify(f.store.draft)).toBe(original);
  await keys(ui, 'down', 'return');
  expect(f.store.draft).toEqual(featured);
  expect(f.calls.filter(call => call.operation === 'apply').map(call => call.payload.draft)).toEqual([featured]);
  await ui.unmount();
  await $.command.run(RUN);
  const reopened = await $.ui.mount(PANE);
  await waitForText(reopened, '🤖 Project \ue0b0 Model');
  expect(preview()).toEqual(featured);
  await reopened.unmount();
});

test('quick setup previews the highlighted scheme and scrolls its data requirements at 32×12', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  const before = JSON.stringify(f.store.draft);
  f.behavior.process = (request, next) => {
    if (request.operation === 'preset') {
      const draft = copyDraft(request.payload.draft);
      draft.display.theme = 'dark';
      return { value: reply({ draft }) };
    }
    if (request.operation === 'preview') {
      const value = request.payload.draft.display.theme === 'dark' ? 'CANDIDATE' : 'OPENING';
      return { value: reply({ ...sample(value), scenario: request.payload.scenario }) };
    }
    return next();
  };
  const pane = { ...PANE, viewport: { columns: 160, rows: 50 }, props: { ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(pane);
  const projected = await presentation(ui);
  expect([projected.displayColumns, projected.displayRows]).toEqual([32, 12]);
  await keys(ui, { key: 'v', ctrl: true }, browse, 'down');
  const selected = await waitForText(ui, 'CANDIDATE');
  expect(selected).toContain(t('presets.powerline-daily', 'en'));
  expect(selected).toContain('Demo Preset Main Warn… 32c p0');
  expect(f.calls.filter(call => call.operation === 'preview').at(-1)!.payload.scenario).toBe('warning');
  expect(selected).toContain('PgUp/PgDn');
  expect(selected).toContain('User default');
  expect(selected).not.toContain('OPENING');
  await keys(ui, 'c');
  expect(await waitForText(ui, 'OPENING')).toContain('Demo Opening Main Warn 32c p0');
  expect(f.calls.filter(call => call.operation === 'preview').at(-1)!.payload.scenario).toBe('warning');
  await keys(ui, 'c');
  expect(await waitForText(ui, 'CANDIDATE')).toContain(t('presets.powerline-daily', 'en'));
  const requirement = t('quick.requirements.powerline-daily', 'en');
  const requirementStart = requirement.split(' ').slice(0, 3).join(' ');
  let reachedRequirement = false;
  for (let page = 0; page < 20 && !reachedRequirement; page++) {
    reachedRequirement = (await visibleText(ui)).includes(requirementStart);
    await keys(ui, 'pagedown');
  }
  expect(reachedRequirement).toBe(true);
  await keys(ui, 'return');
  expect(await visibleText(ui)).toContain(t('quick.fine_tune', 'en'));
  await keys(ui, cancel);
  await waitForText(ui, 'OPENING');
  expect(f.calls.some(call => call.operation === 'apply' || call.operation === 'profiles_apply')).toBe(false);
  expect(JSON.stringify(f.store.draft)).toBe(before);
  await ui.unmount();
});

test('a late scheme or sample cannot replace the latest choice or a reopened browser', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  const first = deferredResponse(), oldPreview = deferredResponse(), reopened = deferredResponse();
  let dailyReads = 0;
  f.behavior.process = (request, next) => {
    if (request.operation === 'preset') {
      switch (request.payload.preset) {
        case 'daily-development': return (++dailyReads === 1 ? first : reopened).respond();
        case 'powerline-daily':
        case 'light-readable': {
          const draft = copyDraft(request.payload.draft);
          draft.display.theme = request.payload.preset === 'powerline-daily' ? 'ocean' : 'light';
          return { value: reply({ draft }) };
        }
      }
    }
    if (request.operation === 'preview') {
      const { theme, palette } = request.payload.draft.display;
      if (theme === 'ocean') return oldPreview.respond();
      return { value: reply(sample(palette === 'ansi' ? 'STALE SCHEME' : theme === 'light' ? 'LATEST SAMPLE' : 'ORIGINAL SAMPLE')) };
    }
    return next();
  };
  const before = JSON.stringify(f.store.draft);
  await $.session.start(START); await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const { epoch, columns, rows, ack } = await presentation(ui);
  let seq = ack;
  const send = (event: { key: string; ctrl?: true }) => ui.post({ epoch, columns, rows, events: [{ seq: ++seq, event }] });
  const late = copyDraft(f.store.draft);
  late.display.palette = 'ansi';
  const latePreset = reply({ draft: late });
  const lateSample = reply(sample('STALE SAMPLE'));
  const powerline = '› ' + t('presets.powerline-daily', 'en');
  const light = '› ' + t('presets.light-readable', 'en');
  try {
    const opening = send(browse);
    await first.started;
    await send({ key: 'down' });
    expect(await visibleText(ui)).toContain(powerline);
    first.finish(latePreset);
    await opening;

    await oldPreview.started;
    await send({ key: 'down' });
    expect(await visibleText(ui)).toContain(light);
    oldPreview.finish(lateSample);
    const current = await waitForText(ui, 'LATEST SAMPLE');
    expect(current).toContain(light);
    expect(current).not.toContain('STALE');

    await send(cancel);
    const reopening = send(browse);
    await reopened.started;
    await send(cancel);
    reopened.finish(latePreset);
    await reopening;
    expect(await waitForText(ui, 'ORIGINAL SAMPLE')).not.toContain('STALE');
    expect(f.calls.some(call => call.operation === 'apply' || call.operation === 'profiles_apply')).toBe(false);
    expect(JSON.stringify(f.store.draft)).toBe(before);
  } finally {
    first.finish(latePreset);
    oldPreview.finish(lateSample);
    reopened.finish(latePreset);
    await ui.unmount();
  }
});

test('native text editing preserves graphemes and suffixes and bulk text cannot execute commands', {timeoutMs:20000}, async ($,on)=>{
  const f=setup(on);await $.session.start(START);await $.command.run(RUN);const ui=await $.ui.mount(PANE);
  await keys(ui,'S1Q');expect(f.calls.some(c=>c.operation==='apply')).toBe(false);
  await keys(ui,{key:'e',ctrl:true},'return',{key:'u',ctrl:true},'中文👩🏽‍💻后缀','home','right','delete','标签','return',{key:'g',ctrl:true},'s');
  expect(f.store.draft.display.instances[0]!.options.label).toBe('中标签👩🏽‍💻后缀');
  await ui.unmount();
});

test('a preset result received while the pane is hidden is read again when shown', { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on), first = deferredResponse();
  let shown = true, read = false;
  f.behavior.process = (request, next) => {
    if (request.operation === 'preset') {
      if (!read) { read = true; return first.respond(); }
      const draft = copyDraft(request.payload.draft);
      draft.display.theme = 'light';
      return { value: reply({ draft }) };
    }
    if (request.operation === 'preview')
      return { value: reply(sample(request.payload.draft.display.theme === 'light' ? 'VISIBLE SCHEME' : 'OTHER SCHEME')) };
    return next();
  };
  await $.session.start(START);
  await $.command.run(RUN);
  f.behavior.panes = () => [{ id: PANE.requestId, title: 'Editor', isPlaced: true, isShown: shown, isFocused: false }];
  const ui = await $.ui.mount(PANE);
  const { epoch, columns, rows, ack } = await presentation(ui);
  const draft = copyDraft(f.store.draft);
  draft.display.theme = 'ocean';
  const stale = reply({ draft });
  const opening = ui.post({ epoch, columns, rows, events: [{ seq: ack + 1, event: browse }] });
  const presets = () => f.calls.filter(call => call.operation === 'preset').length;
  try {
    await first.started;
    shown = false;
    first.finish(stale);
    await opening;
    for (let probe = 0; probe < 3; probe++) await ui.redraw();
    expect(presets()).toBe(1);
    expect(f.calls.some(call => call.operation === 'preview' && call.payload.draft.display.theme === 'ocean')).toBe(false);
    shown = true;
    expect(await waitForText(ui, 'VISIBLE SCHEME')).toContain(t('presets.daily-development', 'en'));
    expect(presets()).toBe(2);
  } finally {
    first.finish(stale);
    await ui.unmount();
  }
});

test('native explanation is instance-bound, scrollable and never applies the draft', {timeoutMs:20000}, async ($,on)=>{
  const f=setup(on);
  const draft = f.store.draft;
  const original = draft.display.instances[0]!;
  const selected = { ...original, id: 'copied-model', options: { ...original.options, label: 'Review model' } };
  original.enabled = false;
  draft.display.instances.push(selected);
  const before = JSON.stringify(draft);
  f.behavior.process=(request,next)=>request.operation==='explain' ? {value:reply({
    sample:true,scope:request.payload.scope,width:request.payload.width,actual_availability:'not_observed',
    preview:sample('Explained sample'),instances:request.payload.draft.display.instances.map((node:any)=>({
      id:node.id,type_id:node.type_id,enabled:node.enabled,
      reasons:[{code:node.enabled?'configured_on':'configured_off',origin:'configuration'},{code:'actual_not_observed',origin:'unknown'}],
      samples:node.enabled?[{row_id:'main',outcome:'sample_visible',truncated:false}]:[],
    })),
  })} : next();
  await $.session.start(START);await $.command.run(RUN);const ui=await $.ui.mount(PANE);
  await keys(ui,'down',{key:'e',ctrl:true});await selectSetting(ui,'item-explain');await keys(ui,'return');
  const explanation = await visibleText(ui);
  for (const label of ['Review model', t('explain.examples','en'), t('explain.reason.configured_on','en'), 'Explained sample']) {
    expect(explanation).toContain(label);
  }
  expect(explanation.includes(t('explain.reason.configured_off','en'))).toBe(false);
  await keys(ui,'end');
  const lastPage = await visibleText(ui);
  expect(lastPage).toContain(t('explain.panel_note','en'));
  expect(lastPage).toContain('main:' + selected.id);
  await keys(ui,{key:'g',ctrl:true});
  expect(await selectedSetting(ui,'item-explain')).toBe(true);
  expect(await visibleText(ui)).toContain('Review model');
  expect(f.calls.filter(c=>c.operation==='explain')).toHaveLength(1);
  expect(JSON.stringify(f.store.draft)).toBe(before);
  expect(f.calls.some(c=>c.operation==='apply')).toBe(false);await ui.unmount();
});

test('native Powerline controls save and reopen through the editor protocol', {timeoutMs:20000}, async ($,on) => {
  const f = setup(on);
  await $.session.start(START); await $.command.run(RUN); const ui = await $.ui.mount(PANE);
  await keys(ui, '4');
  for (const key of ['padding','separator','start_cap','end_cap','color_mode']) {
    await selectSetting(ui, 'field:powerline.' + key); await keys(ui, 'right');
  }
  await keys(ui, 's');
  expect(f.store.draft.display.powerline).toEqual({padding:'none',separator:'slash',start_cap:true,end_cap:false,color_mode:'continuous'});
  await ui.unmount(); await $.command.run(RUN); const reopened = await $.ui.mount(PANE);
  expect(f.calls.filter(c=>c.operation==='preview').at(-1)!.payload.draft.display.powerline).toEqual(f.store.draft.display.powerline);
  await reopened.unmount();
});

test('all eight complete schemes save copies without publishing the dirty native draft', {timeoutMs:30000}, async ($,on) => {
  const f = setup(on), original = JSON.stringify(f.store.draft);
  f.behavior.process = (request,next) => {
    if (request.operation === 'preset') {
      const candidate = copyDraft(request.payload.draft); candidate.display.theme = 'terminal';
      return {value:reply({draft:candidate})};
    }
    if (request.operation === 'profiles_read' || request.operation === 'profiles_apply')
      return {value:reply({version:1,revision:'1'.repeat(64),profiles:[],bindings:[],
        ...(request.operation === 'profiles_apply' ? {changed:true,backup_dir:'/backup'} : {})})};
    return next();
  };
  await $.session.start(START); await $.command.run(RUN); const ui = await $.ui.mount(PANE);
  await keys(ui, '4', ' ');
  for (const [group, { ids }] of QUICK_GROUPS.slice(0, 3).entries()) {
    for (const [choice, id] of ids.entries()) {
      await keys(ui, browse, 'home', ...Array<string>(group).fill('right'), ...Array<string>(choice).fill('down'), 'return');
      await waitForText(ui, quickTitle('review'));
      await keys(ui, 'down', 'down', 'return', 'Copy ' + id, 'return', 'up', 'return');
      expect(f.calls.filter(c=>c.operation==='preset').at(-1)!.payload.preset).toBe(id);
      expect(f.calls.filter(c=>c.operation==='profiles_apply').at(-1)!.payload.display.theme).toBe('terminal');
      expect(f.calls.filter(c=>c.operation==='profiles_apply').at(-1)!.payload.display.use_colors).toBe(false);
      await keys(ui, cancel);
    }
  }
  expect(f.calls.filter(c=>c.operation==='profiles_apply')).toHaveLength(8);
  expect(f.calls.some(c=>c.operation==='apply')).toBe(false);
  expect(JSON.stringify(f.store.draft)).toBe(original);
  await ui.unmount();
});
