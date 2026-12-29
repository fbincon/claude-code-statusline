import { clientKey } from '../fixtures.ts';
import { PROTOCOL_VERSION, MAIN_ITEM_IDS } from '../../lib/generated-contracts.ts';
import { expect, test } from 'claude-code/testing';
import { t } from '../../lib/i18n/index.ts';
import type { ProcessRunResult } from 'claude-code';
import type { ClientProps } from '../../lib/session.ts';
import { contentColumns } from '../../ui/layout.ts';
import {
  BASE,
  START,
  RUN,
  PANE,
  readResult,
  output,
  reply,
  sample,
  setup, visibleText,
  keys,
  selectSetting,
  component,
  previewDraft,
  presentation,
  nodeText,
} from '../fixtures.ts';

const REGION = 'statusline-client';

async function waitForPreviewText(ui: { redraw(): Promise<unknown> }, expected: string): Promise<string> {
  let screen = '';
  for (let attempt = 0; attempt < 12; attempt++) {
    await ui.redraw();
    screen = await visibleText(ui);
    if (screen.includes(expected)) return screen;
  }
  throw new Error(`Expected visible preview text "${expected}". Frame: ${screen}`);
}

function expectColorSetting({frame}: ClientProps, value: 'on' | 'off') {
  const index = frame.findIndex(([, props]) => props.key === 'setting-colors');
  expect(index >= 0).toBe(true);
  const row = nodeText(frame, index).replace(/\s+/gu, ' ').trim();
  expect(row).toContain(t('settings.colors', 'en') + ': ' + t('values.' + value, 'en'));
}

test('localized recovery buttons stay available after narrowing and retry keeps the draft', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.store.uiLanguage = 'de';
  await $.session.start(START);
  await $.command.run(RUN);
  const props = {...PANE.props, bodyColumns: 72};
  const ui = await $.ui.mount({...PANE, props});
  expect((await ui.find({type: 'Button', key: 'retry-client'}))?.props.label).toBe('Erneut versuchen');
  expect((await ui.find({type: 'Button', key: 'close'}))?.props.label).toBe('Schließen');
  const before = previewDraft(fixture);
  await keys(ui, ' ');
  const modified = previewDraft(fixture);
  expect(modified).not.toEqual(before);
  const {epoch} = await presentation(ui);
  await ui.redraw({...props, bodyColumns: 32});
  expect((await ui.find({type: 'Button', key: 'retry-client'}))?.props.plain).toBe(true);
  expect((await ui.find({type: 'Button', key: 'close'}))?.props.label).toBe('Schließen');
  await ui.press({key: 'retry-client'});
  expect((await presentation(ui)).epoch).toBe(epoch + 1);
  expect(previewDraft(fixture)).toEqual(modified);
  await ui.press({key: 'close'});
  expect(fixture.closes.length).toBe(0);
  await ui.press({key: 'discard-and-close'});
  expect(fixture.closes.length).toBe(1);
  expect(fixture.calls.some(call => call.operation === 'apply')).toBe(false);
  await ui.unmount();
});

test('native editor saves and reopens independent timer components and session effort', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  fixture.store.draft.display.subagents.instances = [
    component('status-elapsed'), { ...component('status'), enabled: false },
    { ...component('elapsed'), enabled: false }, component('model-with-effort'), component('effort'),
  ];
  await $.session.start(START);
  await $.command.run(RUN);
  const pane = { ...PANE, props: { ...PANE.props, bodyColumns: 100 } };
  const ui = await $.ui.mount(pane);
  await keys(ui, '2', 'home', 'down', ' ', 'down', ' ', 'down', { key: 'e', ctrl: true });
  await selectSetting(ui, 'item:effort_fallback');
  expect(await visibleText(ui)).toContain('Session effort fallback');
  expect(await visibleText(ui)).toContain('Use session effort');
  await keys(ui, 'right', { key: 'g', ctrl: true }, 'end', { key: 'e', ctrl: true });
  await selectSetting(ui, 'item:effort_fallback');
  expect(await visibleText(ui)).toContain('Use session effort');
  await keys(ui, 'right');
  expect(fixture.calls.some(call => call.operation === 'apply')).toBe(false);
  await keys(ui, 's');
  expect(fixture.store.draft.display.subagents.instances.filter(instance => instance.enabled).map(instance => instance.type_id))
    .toEqual(['status-elapsed', 'status', 'elapsed', 'model-with-effort', 'effort']);
  expect(fixture.store.draft.display.subagents.instances.slice(3).map(instance => instance.options.effort_fallback)).toEqual(['off', 'off']);
  await keys(ui, { key: 'g', ctrl: true }, 'q');
  await ui.unmount();
  await $.command.run(RUN);
  const reopened = await $.ui.mount(pane);
  await keys(reopened, '2', 'end', { key: 'e', ctrl: true });
  await selectSetting(reopened, 'item:effort_fallback');
  expect(await visibleText(reopened)).not.toContain('Use session effort');
  await keys(reopened, 'right');
  expect(await visibleText(reopened)).toContain('Use session effort');
  await keys(reopened, { key: 'g', ctrl: true }, 'up', { key: 'e', ctrl: true });
  await selectSetting(reopened, 'item:effort_fallback');
  expect(await visibleText(reopened)).not.toContain('Use session effort');
  await keys(reopened, 'right', 's');
  expect(fixture.store.draft.display.subagents.instances.slice(3).map(instance => instance.options.effort_fallback)).toEqual(['session', 'session']);
  await reopened.unmount();
});

test('native item format saves a preset and custom text independently across reopen', { timeoutMs: 20000 }, async ($, on) => {
  const fixture = setup(on);
  fixture.store.uiLanguage = 'zh-CN';
  await $.session.start(START);
  await $.command.run(RUN);
  const pane = { ...PANE, props: { ...PANE.props, bodyColumns: 100 } };
  const ui = await $.ui.mount(pane);
  await keys(ui, { key: 'e', ctrl: true });
  await selectSetting(ui, 'item:labels');
  expect(await visibleText(ui)).toContain('标签预设');
  await keys(ui, 'right', 'down', 'return', { key: 'u', ctrl: true }, '自定义示例', 'return');
  await keys(ui, 'up');
  expect(await visibleText(ui)).toContain('自定义值优先');
  await selectSetting(ui, 'item:icon');
  await keys(ui, 'return', { key: 'u', ctrl: true }, 'return');
  expect(fixture.calls.some(call => call.operation === 'apply')).toBe(false);
  await keys(ui, 's');
  const item = () => fixture.store.draft.display.instances[0]!.options;
  expect(item()).toMatchObject({ label: '自定义示例', icon: '', formatting: { labels: 'legacy' } });
  await keys(ui, { key: 'g', ctrl: true }, 'q');
  await ui.unmount();
  await $.command.run(RUN);
  const reopened = await $.ui.mount(pane);
  await keys(reopened, { key: 'e', ctrl: true });
  await selectSetting(reopened, 'item:label');
  expect(await visibleText(reopened)).toContain('自定义示例');
  await keys(reopened, 'return', { key: 'u', ctrl: true }, 'inherit', 'return');
  expect(await visibleText(reopened)).toContain('跟随预设');
  await keys(reopened, 's');
  expect(item()).toMatchObject({ label: null, icon: '', formatting: { labels: 'legacy' } });
  await reopened.unmount();
});
test('native Layout alignment form renders through the Client and persists only after Save', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.store.draft.display.instances = ['a','b'].map(id => ({ ...component('text'), id, text: id }));
  fixture.store.draft.display.layout = { mode: 'explicit', rows: [['a'],['b']] };
  await $.session.start(START); await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '3'); await selectSetting(ui, 'row-alignment');
  await keys(ui, 'return');
  const previews = () => fixture.calls.filter(call => call.operation === 'preview').length;
  const before = previews();
  await keys(ui, 'return', 'down', 'right', 'down', 'right', 'end', 'return');
  const staged = await visibleText(ui);
  expect(previews()).toBe(before);
  expect(fixture.calls.some(call => call.operation === 'apply')).toBe(false);
  await keys(ui, {key:'g',ctrl:true}, 's');
  expect(fixture.store.draft.display.layout.alignments!.length).toBe(1);
  const alignment = fixture.store.draft.display.layout.alignments![0]!;
  expect(alignment.columns).toEqual([[{kind:'instance',id:'a'},{kind:'instance',id:'b'}]]);
  expect(staged).toContain(alignment.id);
  await ui.unmount();
});
const error = (code: string) =>
  output(
    JSON.stringify({
      protocol_version: PROTOCOL_VERSION,
      error: { code, message: 'Test save refused.' },
    }),
    2,
  );

test('search and categories use local state without preview processes or writes', async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const count = fixture.calls.length;
  await keys(ui, '/', 'model-with-effort', { key: 'e', ctrl: true });
  expect(await ui.find({ in: await clientKey(ui), key: 'setting-item:label' })).toBeDefined();
  await keys(ui, { key: 'g', ctrl: true }, '/', { key: 'u', ctrl: true }, 'git', 'tab', { key: 'f', ctrl: true }, 'end', 'return', 'left');
  expect(fixture.calls.length).toBe(count);
  expect(fixture.configCalls).toEqual([]);
  await keys(ui, 'q');
  expect(fixture.calls.some(call => call.operation === 'apply')).toBe(false);
  await ui.unmount();
});

test('Client owns only native command, edits three pages and saves a full revision-bound draft', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  expect(fixture.registrations.toSorted()).toEqual(['statusline-configure-native', 'statusline-task']);
  expect(
    (await $.command.run({ ...RUN, command: 'statusline-configure' })).text,
  ).toBe('foreign command');
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Client', })).toBeDefined();
  expect(fixture.calls[0]!.argv).toEqual([
    '/tmp/bin with spaces/claude-statusline',
    'ui',
    '--config-dir',
    '/tmp/config 中文 $`',
  ]);
  const count = fixture.calls.length;
  await ui.redraw(PANE.props);
  expect(fixture.calls.length).toBe(count);
  await keys(ui, {key:'a',ctrl:true}, '/', 'g', 'i', 't', 'return', 'return', {key:'g',ctrl:true}, 'left');
  await keys(ui, '2', 'home', ' ');
  await keys(ui, '4', ' ');
  for (const field of ['palette', 'directory-style', 'separator-style', 'scope-labels']) {
    await selectSetting(ui, field);
    await keys(ui, 'right');
  }
  await selectSetting(ui, 'padding');
  await keys(ui, 'return', { key: 'u', ctrl: true }, '2', 'return');
  await selectSetting(ui, 'refresh_interval');
  await keys(ui, 'return', { key: 'u', ctrl: true }, 'e', 'v', 'e', 'n', 't', 'return');
  await selectSetting(ui, 'vim-indicator');
  await keys(ui, ' ', 's');
  const applied = fixture.calls.find((call) => call.operation === 'apply')!;
  expect(applied.payload.expected_revision).toBe('0'.repeat(64));
  expect(applied.payload.draft.display.instances.filter((i: {enabled:boolean})=>i.enabled).map((i: {type_id:string})=>i.type_id)).toContain('git');
  expect(applied.payload.draft.display.subagents.instances.filter((i: {enabled:boolean})=>i.enabled).map((i: {id:string})=>i.id)).not.toContain(
    'status-elapsed',
  );
  expect(applied.payload.draft.display).toMatchObject({
    use_colors: false,
    palette: 'ansi',
    directory_style: 'home',
    separator_style: 'compact',
    scope_labels: 'always',
  });
  expect(applied.payload.draft.host).toEqual({
    padding: 2,
    refresh_interval: 'event',
    hide_vim_mode_indicator: true,
  });
  expect(
    await ui.find({
      in: await clientKey(ui),
      type: 'Text',
      text: /Saved settings shared by all schemes/u,
    }),
  ).toBeDefined();
  expect(fixture.closes).toHaveLength(0);
  await keys(ui, 's');
  expect(
    fixture.calls.filter((call) => call.operation === 'apply')[1]!.payload
      .expected_revision,
  ).toBe('1'.repeat(64));
  expect(fixture.configCalls).toEqual([]);
  await ui.unmount();
});

test('reopening focuses the same draft; explicit discard makes the next opening read persisted state', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4', ' ');
  const reads = fixture.calls.filter((c) => c.operation === 'read').length;
  await $.command.run(RUN);
  await ui.redraw();
  expect(fixture.calls.filter((c) => c.operation === 'read')).toHaveLength(
    reads,
  );
  expectColorSetting(await presentation(ui), 'off');
  await keys(ui, 'q');
  await ui.press({ key: 'discard-and-close' });
  expect(fixture.calls.some((c) => c.operation === 'apply')).toBe(false);
  await ui.unmount();
  await $.command.run(RUN);
  const reopened = await $.ui.mount(PANE);
  await keys(reopened, '4');
  expectColorSetting(await presentation(reopened), 'on');
  await reopened.unmount();
});

test('search reserves ordinary shortcuts; Ctrl+G restores filter and numeric editing', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '/', 's', 'f', 'q', 'space', 'FQ中');
  expect(await ui.find({ in: await clientKey(ui), type: 'Text', text: 'Filter: sfq FQ中' })).toBeDefined();
  expect(fixture.calls.some((c) => c.operation === 'apply')).toBe(false);
  expect(fixture.closes).toHaveLength(0);
  await keys(ui, {key: 'g', ctrl: true}, '4');
  await selectSetting(ui, 'padding');
  await keys(ui, 'return', {key: 'u', ctrl: true}, '2', '9', 'left');
  // Focus exit (Esc) is host-owned and does not cancel Client editing.
  await $.ui.focus({
    component: 'Pane',
    requestId: 'statusline-native',
    origin: { kind: 'person' },
  });
  await ui.redraw();
  const { frame } = await presentation(ui);
  const setting = frame.findIndex(node => node[1].key === 'setting-padding');
  expect(nodeText(frame, setting).endsWith('29')).toBe(true);
  expect(frame.some(([kind, props, children]) => kind === 'Text' && props.color === 'inverseText' &&
    props.backgroundColor === 'text' && children.join('') === '9')).toBe(true);
  await keys(ui, { key: 'g', ctrl: true }, 's');
  expect(fixture.store.draft.host.padding).toBe(0);
  await ui.unmount();
});

test('invalid numeric input stays visible and cannot save; correcting it accepts only that field', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4');
  await selectSetting(ui, 'padding');
  await keys(ui, 'return', {key: 'u', ctrl: true}, '9', '9', 'return');
  expect(
    await ui.find({ in: await clientKey(ui), type: 'Text', text: 'Enter 0-32' }),
  ).toBeDefined();
  await keys(ui, 's');
  expect(fixture.calls.some((c) => c.operation === 'apply')).toBe(false);
  await keys(ui, { key: 'u', ctrl: true }, '3', '2', 'return', 's');
  expect(fixture.store.draft.host.padding).toBe(32);
  await ui.unmount();
});

test('foreign native command and foreign panes pass through without changing the external entry', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.commands.push({
    name: RUN.command,
    description: 'foreign',
    plugin: 'foreign',
  } as any);
  await $.session.start(START);
  expect((await $.command.run(RUN)).text).toBe('foreign command');
  expect(
    (await $.command.run({ ...RUN, command: 'statusline-configure' })).text,
  ).toBe('foreign command');
  const ui = await $.ui.mount({ ...PANE, requestId: 'foreign' });
  expect(await ui.find({ type: 'Text', text: 'foreign pane' })).toBeDefined();
  expect(fixture.calls.every(call=>call.operation==='read_ui_preferences')).toBe(true);
  await ui.unmount();
});

test('unknown saves require read reconciliation before retry or close', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let applies = 0;
  let failRead = false;
  fixture.behavior.process = (request, next) => {
    if (request.operation === 'sources_read') return { value: reply({
      version: 3, sources: [], bindings: [], automatic: [], revision: 'a'.repeat(64),
    }) };
    if (request.operation === 'source_context') return { value: reply({
      project: null, session: null, agent: null, branch: null, head: null,
    }) };
    if (request.operation === 'read' && failRead) return { value: output(JSON.stringify({
      protocol_version: PROTOCOL_VERSION, error: { code: 'io_error', message: 'Read unavailable', localization: null },
    }), 2) };
    if (request.operation !== 'apply') return next();
    applies++;
    fixture.store.draft = request.payload.draft;
    fixture.store.revision = '2'.repeat(64);
    return { value: output('{') };
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4', ' ', 'f', 's', 'q');
  expect(applies).toBe(1);
  expect(fixture.closes).toHaveLength(0);
  const reads = () => fixture.calls.filter(call => call.operation === 'read').length;
  const before = reads();
  await ui.redraw({ ...PANE.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } });
  await ui.resize({ columns: 32, rows: 12 });
  await keys(ui, {key:'y', ctrl:true});
  const inspection = await visibleText(ui);
  const route = (back: string) => t('editor.save_check_from_editor', 'en', { back, check: 'K' });
  expect(inspection.replace(/ +/gu, ' ')).toContain(route('Ctrl+G'));
  expect(inspection).toContain('Ctrl+G');
  expect(inspection).not.toContain('K check saved state');
  await keys(ui, 'k');
  expect(reads()).toBe(before);
  await keys(ui, {key:'g', ctrl:true});
  expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain('K check saved state');
  for (const shortcut of ['t', 'l']) {
    await keys(ui, { key: shortcut, ctrl: true });
    expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain(route('Ctrl+G'));
    await keys(ui, 'k');
    expect(reads()).toBe(before);
    if (shortcut === 'l') {
      await keys(ui, 'return');
      expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain(route('Ctrl+G ×2'));
      await keys(ui, { key: 'g', ctrl: true });
    }
    await keys(ui, { key: 'g', ctrl: true });
    expect((await visibleText(ui)).replace(/ +/gu, ' ')).toContain('K check saved state');
  }
  failRead = true;
  await keys(ui, 'k');
  expect(await visibleText(ui)).toContain('Read unavailable');
  expect(reads()).toBe(before + 1);
  failRead = false;
  await ui.redraw(PANE.props);
  await ui.resize({ columns: PANE.props.bodyColumns, rows: PANE.props.scroll.bodyRows });
  await keys(ui, 'k');
  expect(
    await ui.find({
      in: await clientKey(ui),
      type: 'Text',
      text: 'submitted tool configuration is saved',
    }),
  ).toBeDefined();
  expect(reads()).toBe(before + 2);
  expect(applies).toBe(1);
  expect(fixture.closes).toHaveLength(0);
  await ui.unmount();
});

test('Native save readback reports the changed project binding and keeps the submitted draft', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  const target = { kind: 'project', path: START.cwd } as const;
  const configuration = { target, profile_id: 'a', profile_name: 'Scheme A', project_root: START.cwd, reason: 'profile', shared_projects: [START.cwd] };
  const stored = readResult(fixture.store.draft);
  let submitted: typeof stored.draft | undefined;
  fixture.behavior.process = (request, next) => {
    if (request.operation === 'apply') {
      expect(request.payload.target).toEqual(target);
      expect(request.payload.expected_revision).toBe(stored.revision);
      submitted = request.payload.draft;
      return { value: output('{') };
    }
    if (request.operation === 'profiles_read') return { value: reply({ version: 1, revision: '2'.repeat(64),
      profiles: [{ id: 'a', name: 'Scheme A', display: stored.draft.display }, { id: 'b', name: 'Scheme B', display: submitted!.display }],
      bindings: [{ root: START.cwd, profile_id: 'b' }],
    }) };
    if (request.operation !== 'read') return next();
    if (request.payload?.target?.kind === 'profile') {
      expect(request.payload.target).toEqual({ kind: 'profile', id: 'a' });
      return { value: reply({ ...stored, configuration: { ...configuration, target: request.payload.target, project_root: null } }) };
    }
    expect(request.payload).toEqual({ target, active_project: START.cwd });
    if (!submitted) return { value: reply({ ...stored, configuration }) };
    return { value: reply({ ...stored, draft: submitted, revision: '1'.repeat(64),
      configuration: { ...configuration, profile_id: 'b', profile_name: 'Scheme B' } }) };
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 100 } });
  await keys(ui, ' ');
  const attempted = previewDraft(fixture);
  const reads = () => fixture.calls.filter(call => call.operation === 'read').length;
  const before = reads();
  await keys(ui, 's', 'k');
  const body = await visibleText(ui);
  expect(body).toContain(t('editor.readback_project_changed', 'en'));
  expect(body).toContain(t('profiles.detached_target', 'en', { name: 'Scheme A' }));
  expect(body.replace(/\s+/gu, ' ')).toContain('S/F ' + t('profiles.choose_save_target', 'en'));
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
  expect(reads()).toBe(before + 1);
  expect(previewDraft(fixture)).toEqual(attempted);
  await keys(ui, 's');
  const chooser = await visibleText(ui);
  expect(chooser).toContain(t('profiles.resolve_title', 'en'));
  expect(chooser).toContain(t('profiles.original_save_unverified', 'en', { name: 'Scheme A' }));
  expect(chooser).toContain(t('profiles.continue_original', 'en', { name: 'Scheme A' }));
  expect(chooser).toContain(t('profiles.open_project', 'en', { name: 'Scheme B' }));
  expect(reads()).toBe(before + 1);
  await keys(ui, 'return');
  expect(await visibleText(ui)).toContain(t('profiles.detached_target', 'en', { name: 'Scheme A' }));
  await keys(ui, 's', 'down', 'return');
  const returned = await visibleText(ui);
  expect(returned).toContain('Scheme A');
  expect(returned).not.toContain(t('editor.readback_project_changed', 'en'));
  expect(reads()).toBe(before + 2);
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
  expect(previewDraft(fixture)).toEqual(attempted);
  expect(fixture.store.draft).toEqual(stored.draft);
  await ui.unmount();
});

for (const code of ['configuration_conflict','profile_conflict'])
test(`${code} retains the draft; explicit reload reads external changes`, {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let reject = true;
  fixture.behavior.process = (request, next) =>
    request.operation === 'apply' && reject
      ? { value: error(code) }
      : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4', ' ', 'f');
  expect(fixture.closes).toHaveLength(0);
  expect(await visibleText(ui)).toContain('Changes and history');
  expect(fixture.calls.filter(call=>call.operation==='apply').length).toBe(1);
  await keys(ui,'tab');expect(previewDraft(fixture).display.use_colors).toBe(false);
  fixture.store.draft.display.palette = 'ansi';
  await keys(ui, 'l', 'return', '4');
  expectColorSetting(await presentation(ui), 'on');
  reject = false;
  await keys(ui, 'f');
  expect(fixture.closes).toHaveLength(1);
  await ui.unmount();
});

for (const readFails of [false,true])
test(`a scoped native profile conflict permits ordinary close when inspection ${readFails?'fails':'succeeds'}`, {timeoutMs: 20000}, async ($, on) => {
  const fixture=setup(on),target={kind:'project',path:'/work'} as const;
  let conflict=false,applies=0;
  fixture.behavior.process=(request,next)=> {
    if(request.operation==='read') {
      expect(request.payload.target).toEqual(target);
      if(conflict&&readFails)return {value:output(JSON.stringify({protocol_version:PROTOCOL_VERSION,error:{code:'io_error',message:'Conflict details unavailable'}}),2)};
      return {value:reply({...readResult(fixture.store.draft,fixture.store.revision),configuration:{target,profile_id:null,profile_name:null,project_root:null,reason:'unbound',shared_projects:[]}})};
    }
    if(request.operation==='apply') {applies++;expect(request.payload.target).toEqual(target);return {value:error('profile_conflict')};}
    return next();
  };
  await $.session.start(START);await $.command.run(RUN);const ui=await $.ui.mount(PANE);
  await keys(ui,'4',' ');const retained=JSON.stringify(previewDraft(fixture));
  fixture.store.draft.display.palette='ansi';fixture.store.revision='1'.repeat(64);
  const winner=JSON.stringify(fixture.store);conflict=true;
  await keys(ui,'f');
  expect(await visibleText(ui)).toContain('Changes and history');expect(applies).toBe(1);expect(fixture.closes).toHaveLength(0);
  if(readFails)expect(await visibleText(ui)).toContain('Conflict details unavailable');
  await keys(ui,'q');expect(JSON.stringify(previewDraft(fixture))).toBe(retained);
  await keys(ui,{key:'_',ctrl:true});expect(previewDraft(fixture).display.use_colors).toBe(true);
  await keys(ui,{key:'r',ctrl:true});expect(JSON.stringify(previewDraft(fixture))).toBe(retained);
  await keys(ui,'q');expect(fixture.closes).toHaveLength(0);
  await ui.press({key:'discard-and-close'});expect(fixture.closes).toHaveLength(1);expect(applies).toBe(1);expect(JSON.stringify(fixture.store)).toBe(winner);
  await ui.unmount();
});

test('Claude preferences are separate, checked per row and retain partial application', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.behavior.configSet = (key, value) =>
    key === 'verbose' ? { deny: 'policy' } : { value };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4', 'h', 'right', 'down', ' ', 'f');
  expect(fixture.closes).toHaveLength(0);
  expect(fixture.configCalls).toHaveLength(0);
  await keys(ui, 'a');
  expect(fixture.configCalls).toEqual([
    { key: 'theme', value: 'light' },
    { key: 'verbose', value: true },
  ]);
  expect(fixture.store.rows[0]!.value).toBe('light');
  expect(fixture.store.rows[1]!.value).toBe(false);
  await keys(ui, 'q');
  expect(fixture.closes).toHaveLength(0);
  await ui.press({ key: 'discard-and-close' });
  expect(fixture.closes).toHaveLength(1);
  await ui.unmount();
});

test('missing, locked and concurrently changed Claude rows cannot be overwritten', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4', 'h', 'right', 'down', ' ');
  fixture.store.rows[0]!.value = 'light';
  fixture.store.rows[1]!.isLocked = true;
  await keys(ui, 'a');
  expect(fixture.configCalls).toHaveLength(0);
  await ui.unmount();
});

test('full and compact layouts keep selection through paging, filtering and resize', {timeoutMs: 20000}, async ($, on) => {
  setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({
    ...PANE,
    props: { ...PANE.props, bodyColumns: 72 },
  });
  expect(
    await ui.find({ in: await clientKey(ui), type: 'Text', text: /╭─ Configured components/ }),
  ).toBeDefined();
  await keys(ui, {key:'a',ctrl:true}, 'end');
  await ui.redraw({
    ...PANE.props,
    bodyColumns: 32,
    scroll: { offset: 0, bodyRows: 12 },
  });
  await ui.resize({ columns: 32, rows: 12 });
  expect(
    await ui.find({ in: await clientKey(ui), type: 'Text', text: /╭─ Configured components/ }),
  ).toBeUndefined();
  expect(
    {step:'picker-end',found:!!await ui.find({ in: await clientKey(ui), key: 'item-main:' + MAIN_ITEM_IDS[MAIN_ITEM_IDS.length - 1] })},
  ).toEqual({step:'picker-end',found:true});
  await keys(ui, 'pageup', 'pagedown', 'home', 'down');
  await ui.redraw({
    ...PANE.props,
    bodyColumns: 31,
    scroll: { offset: 0, bodyRows: 12 },
  });
  expect(
    await ui.find({ type: 'Text', text: 'Editor body 31×12' }),
  ).toBeDefined();
  expect(await ui.find({ type: 'Text', text: 'Needs 32×12' })).toBeDefined();
  await ui.redraw({ ...PANE.props, bodyColumns: 72 });
  await ui.resize({ columns: 72, rows: 24 });
  expect(
    {step:'picker-return',found:!!await ui.find({ in: await clientKey(ui), key: 'item-main:model' })},
  ).toEqual({step:'picker-return',found:true});
  await ui.unmount();
});

test('Client fault and retry preserve received edits; old epoch and malformed posts are ignored safely', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4', ' ');
  const before = (await ui.find({ type: 'Client',  }))!.props.props as any;
  await ui.post({ epoch: before.epoch, fault: 'injected Client failure' });
  expect(
    await ui.find({ type: 'Text', text: 'Received draft kept' }),
  ).toBeDefined();
  await ui.press({ key: 'retry-client' });
  expect(
    await ui.find({ in: await clientKey(ui), type: 'Text', text: /Colors:\s+off/ }),
  ).toBeDefined();
  await ui.post({
    epoch: before.epoch,
    columns: 60,
    rows: 24,
    events: [{ seq: 1, event: { key: 's' } }],
  });
  expect(fixture.calls.some((c) => c.operation === 'apply')).toBe(false);
  await ui.post({ epoch: 'bad' });
  expect(
    await ui.find({ in: await clientKey(ui), type: 'Text', text: 'Invalid Client input' }),
  ).toBeDefined();
  await ui.unmount();
});

test('ordered cumulative batches preserve fast edits, deduplicate writes and reject sequence gaps', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const props = (await ui.find({ type: 'Client',  }))!.props.props as any;
  const batch = {
    epoch: props.epoch,
    columns: 60,
    rows: 24,
    events: [
      { seq: 1, event: { key: '4' } },
      { seq: 2, event: { key: ' ' } },
      { seq: 3, event: { key: 's' } },
    ],
  };
  await ui.post(batch);
  await ui.post(batch);
  expect(fixture.calls.filter((c) => c.operation === 'apply')).toHaveLength(1);
  expect(fixture.store.draft.display.use_colors).toBe(false);
  await ui.post({ ...batch, events: [{ seq: 5, event: { key: 'f' } }] });
  expect(fixture.closes).toHaveLength(0);
  expect(
    await ui.find({ in: await clientKey(ui), type: 'Text', text: 'sequence is incomplete' }),
  ).toBeDefined();
  await ui.unmount();
});

test('the Native catalog requires an instance selection before confirming cumulative keys', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.store.draft.display.instances.push({ ...component('model-with-effort', false), id: 'model-copy' });
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const { epoch } = await presentation(ui);
  const post = async (events: {seq: number; event: {key: string}}[]) =>
    ui.post({ epoch, columns: 60, rows: 24, events });
  const instanceRow = async (id: string) => {
    const { frame } = await presentation(ui);
    const index = frame.findIndex(node => node[1].key === 'picker-instance-main:' + id);
    return index < 0 ? '' : nodeText(frame, index);
  };
  const opening = [
    { seq: 1, event: { key: 'a' } },
    { seq: 2, event: { key: 'return' } },
    { seq: 3, event: { key: 'return' } },
  ];
  await post(opening);
  await post([...opening, { seq: 4, event: { key: 'space' } }]);
  expect((await presentation(ui)).ack).toBe(4);
  expect(await instanceRow('model-with-effort')).toBe('  [x] (1) ' + t('items.main.model-with-effort.label', 'en'));
  expect(await instanceRow('model-copy')).toBe('  [ ] (2) ' + t('items.main.model-with-effort.label', 'en'));

  const confirmation = [
    { seq: 5, event: { key: 'end' } },
    { seq: 6, event: { key: 'space' } },
  ];
  await post(confirmation);
  await post(confirmation);
  expect((await presentation(ui)).ack).toBe(6);
  expect(await instanceRow('model-copy')).toContain('› [x] (2)');
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
  expect(fixture.store.draft.display.instances[1]?.enabled).toBe(false);
  await keys(ui, 's');
  expect(fixture.store.draft.display.instances.map(instance => [instance.id, instance.enabled]))
    .toEqual([['model-with-effort', true], ['model-copy', true]]);
  expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(1);
  await ui.unmount();
});

test('opening errors can retry and preview failures do not mutate drafts', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let fail = true;
  fixture.behavior.process = (request, next) =>
    fail && request.operation === 'describe'
      ? { deny: 'process refused' }
      : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ key: 'retry-client' })).toBeDefined();
  fail = false;
  await ui.press({ key: 'retry-client' });
  expect(await ui.find({ type: 'Client', })).toBeDefined();
  await keys(ui, 'f');
  expect(fixture.closes).toHaveLength(1);
  await ui.unmount();
});

test('pending apply blocks input, close and reopening until the result arrives', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let finish!: (value: ProcessRunResult) => void;
  let started!: () => void;
  const pending = new Promise<ProcessRunResult>((resolve) => {
    finish = resolve;
  });
  const begun = new Promise<void>((resolve) => {
    started = resolve;
  });
  fixture.behavior.process = async (request, next) => {
    if (request.operation !== 'apply') return next();
    started();
    return { value: await pending };
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const saving = keys(ui, 's');
  await begun;
  await ui.redraw();
  await ui.press({ key: 'close' });
  expect(fixture.closes).toHaveLength(0);
  expect((await $.command.run(RUN)).text).toContain('pending save');
  await keys(ui, ' ', 's');
  finish(
    reply({
      ...readResult(BASE, '1'.repeat(64)),
      changed: false,
      backup_dir: null,
    }),
  );
  await saving;
  expect(fixture.calls.filter((c) => c.operation === 'apply')).toHaveLength(1);
  await ui.unmount();
});

test('preview errors can retry; height-only redraws reuse the cached sample', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let previews = 0;
  fixture.behavior.process = (request, next) => {
    if (request.operation !== 'preview' || request.payload.width !== 118) return next();
    return ++previews === 1 ? { deny: 'Preview timed out' } : { value: reply(sample('recovered sample')) };
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, viewport: { columns: 160, rows: 40 }, props: { ...PANE.props, bodyColumns: 120 } });
  await waitForPreviewText(ui, 'Preview timed out');
  await keys(ui, 'v');
  await waitForPreviewText(ui, 'recovered sample');
  const count = previews;
  expect(count).toBe(2);
  await ui.redraw({ ...PANE.props, bodyColumns: 120, scroll: { offset: 0, bodyRows: 30 } });
  expect(previews).toBe(count);
  expect(fixture.calls.some((c) => c.operation === 'apply')).toBe(false);
  await ui.unmount();
});

test('resize keeps one preview in flight and reads only the latest pending width', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let resolveOld!: (value: ProcessRunResult) => void;
  let started!: () => void;
  const begun = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pending = new Promise<ProcessRunResult>((resolve) => {
    resolveOld = resolve;
  });
  fixture.behavior.process = async (request, next) => {
    if (request.operation !== 'preview') return next();
    if (request.payload.width === 60) {
      started();
      return { value: await pending };
    }
    return { value: reply(sample('new width sample')) };
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  const widths = () => fixture.calls.filter(call => call.operation === 'preview').map(call => call.payload.width);
  const stale = reply(sample('stale sample'));
  try {
    await begun;
    await ui.redraw({ ...PANE.props, bodyColumns: 72 });
    await ui.redraw({ ...PANE.props, bodyColumns: 82 });
    expect(widths()).toEqual([60]);
    resolveOld(stale);
    expect(await waitForPreviewText(ui, 'new width sample')).not.toContain('stale sample');
    expect(widths()).toEqual([60, 80]);
  } finally {
    resolveOld(stale);
    await ui.unmount();
  }
});

test('a hidden Native pane discards a finished sample and defers its latest width', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  let shown = true, first = true;
  fixture.behavior.panes = () => [{ id: PANE.requestId, title: 'Editor', isPlaced: true, isShown: shown, isFocused: false }];
  let resolveOld!: (value: ProcessRunResult) => void;
  let started!: () => void;
  const startedOld = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<ProcessRunResult>(resolve => { resolveOld = resolve; });
  fixture.behavior.process = async (request, next) => {
    if (request.operation !== 'preview') return next();
    if (first) { first = false; started(); return { value: await pending }; }
    return { value: reply(sample(`visible width ${request.payload.width}`)) };
  };
  // No pane is open when the plugin starts.
  const panes = fixture.behavior.panes;
  fixture.behavior.panes = () => [];
  await $.session.start(START);
  await $.command.run(RUN);
  fixture.behavior.panes = panes;
  const ui = await $.ui.mount(PANE);
  const widths = () => fixture.calls.filter(call => call.operation === 'preview').map(call => call.payload.width);
  const stale = reply(sample('hidden sample'));
  try {
    await startedOld;
    await ui.redraw({ ...PANE.props, bodyColumns: 82 });
    shown = false;
    resolveOld(stale);
    for (let index = 0; index < 3; index++) await ui.redraw();
    expect(widths()).toEqual([60]);
    expect(await visibleText(ui)).not.toContain('hidden sample');
    shown = true;
    expect(await waitForPreviewText(ui, 'visible width 80')).not.toContain('hidden sample');
    expect(widths()).toEqual([60, 80]);
  } finally {
    resolveOld(stale);
    await ui.unmount();
  }
});

test('a hidden sample view does not request a preview while resized', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4');
  await selectSetting(ui, 'keyboard-shortcuts');
  await keys(ui, 'return');
  expect(await visibleText(ui)).toContain(t('shortcuts.title', 'en'));
  const widths = () => fixture.calls.filter(call => call.operation === 'preview').map(call => call.payload.width);
  const before = widths();
  await ui.redraw({ ...PANE.props, bodyColumns: 82 });
  expect(widths()).toEqual(before);
  await keys(ui, { key: 'g', ctrl: true });
  expect(widths()).toEqual([...before, 80]);
  await ui.unmount();
});

test('the sample follows the fitted width and stops refitting a settled frame', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.behavior.process = (request, next) => {
    if (request.operation !== 'preview') return next();
    const { width, scenario } = request.payload;
    const marker = `${width} fitted cells`;
    const sampleRow = [{ text: marker, bold: false, background: null, foreground: null },
      ...Array.from({ length: width - marker.length }, (_, index) => ({
        text: '*', bold: index % 2 === 0, background: { kind: 'rgb', value: '#012345' },
        foreground: { kind: 'rgb', value: index % 2 === 0 ? '#223344' : '#554433' },
      }))];
    return { value: reply({ sample: true, scenario, main: [sampleRow], subagents: [] }) };
  };
  const geometry = { ...PANE.props, bodyColumns: 640, scroll: { offset: 0, bodyRows: 40 } };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, viewport: { columns: 680, rows: 48 }, props: geometry });
  let frame = await presentation(ui);
  let shown = await visibleText(ui);
  for (let index = 0; index < 12; index++) {
    const width = contentColumns(frame.displayColumns, frame.displayRows);
    if (frame.displayColumns < geometry.bodyColumns && shown.includes(`${width} fitted cells`)) break;
    await ui.redraw();
    frame = await presentation(ui);
    shown = await visibleText(ui);
  }
  expect(frame.displayColumns < geometry.bodyColumns).toBe(true);
  const width = contentColumns(frame.displayColumns, frame.displayRows);
  expect(shown).toContain(`${width} fitted cells`);
  expect(shown).toContain(`${width}c`);
  const widths = () => fixture.calls.filter(call => call.operation === 'preview').map(call => call.payload.width);
  const settledWidths = widths();
  expect(settledWidths[0]).toBe(638);
  expect(settledWidths.at(-1)).toBe(width);
  for (let index = 0; index < 3; index++) await ui.redraw();
  await keys(ui, 'down');
  expect(widths()).toEqual(settledWidths);
  expect((await presentation(ui)).displayColumns).toBe(frame.displayColumns);
  await ui.unmount();
});

test('a fast printable terminal chunk enters search and retains all characters', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '/', 'git');
  expect(
    await ui.find({ in: await clientKey(ui), type: 'Text', text: 'Filter: git' }),
  ).toBeDefined();
  expect(fixture.calls.some((call) => call.operation === 'apply')).toBe(false);
  await keys(ui, { key: 'g', ctrl: true });
  expect(
    await ui.find({ in: await clientKey(ui), key: 'item-main:model-with-effort' }),
  ).toBeDefined();
  await ui.unmount();
});


test('preview fitting reserves the visible frame and refreshes when height changes its width', {timeoutMs: 20000}, async ($, on) => {
  const fixture = setup(on);
  fixture.behavior.process = async (request, next) => request.operation === 'preview'
    ? {value: reply(sample(`${request.payload.width} cells`))} : next();
  await $.session.start(START); await $.command.run(RUN);
  const props = {...PANE.props, bodyColumns:72, scroll:{offset:0,bodyRows:24}};
  const ui = await $.ui.mount({...PANE,props});
  expect(await ui.find({in: await clientKey(ui),type:'Text',text:'70 cells'})).toBeDefined();
  await ui.redraw({...props,scroll:{offset:0,bodyRows:16}});
  expect(await ui.find({in: await clientKey(ui),type:'Text',text:'72 cells'})).toBeDefined();
  const count = fixture.calls.filter(call => call.operation === 'preview').length;
  await ui.redraw({...props,scroll:{offset:0,bodyRows:15}});
  expect(fixture.calls.filter(call => call.operation === 'preview').length).toBe(count);
  await ui.unmount();
});
