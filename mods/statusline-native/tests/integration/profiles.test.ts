import {expect,test} from 'claude-code/testing';
import {setup,START,RUN,PANE,BASE,readResult,reply,keys,selectSetting,visibleText,previewDraft,presentation} from '../fixtures.ts';
import { SHARED_HOST_SETTING_FIELDS } from '../../lib/generated-contracts.ts';
import type {ProfilesResult,ResolvedConfiguration} from '../../lib/generated-contracts.ts';
import {LANGUAGES,t} from '../../lib/i18n/index.ts';
import { semantic } from '../../lib/editor/history.ts';

test('native scheme manager previews, changes target and saves the shared scheme without changing user defaults',async($,on)=>{
  const f=setup(on),original=JSON.stringify(f.store.draft);
  const library:ProfilesResult={version:1,revision:'1'.repeat(64),profiles:[{id:'scheme',name:'Scheme 中文',display:JSON.parse(JSON.stringify(BASE.display))}],bindings:[]};
  const configuration:ResolvedConfiguration={target:{kind:'profile',id:'scheme'},profile_id:'scheme',profile_name:'Scheme 中文',project_root:null,reason:'profile',shared_projects:[]};
  let profileRevision='1'.repeat(64);
  const current=()=>({...readResult({...BASE,display:library.profiles[0]!.display},profileRevision),configuration});
  f.behavior.process=(request,next)=>{
    if(request.operation==='profiles_read')return {value:reply(library)};
    if(request.operation==='read' && request.payload.target?.kind==='profile')return {value:reply(current())};
    if(request.operation==='apply' && request.payload.target?.kind==='profile'){
      expect(request.payload.expected_revision).toBe(profileRevision);
      const changed = semantic(request.payload.draft.display) !== semantic(library.profiles[0]!.display);
      if (changed) {
        library.profiles[0]!.display=JSON.parse(JSON.stringify(request.payload.draft.display));profileRevision='2'.repeat(64);
      }
      return {value:reply({...current(),changed,backup_dir:changed ? '/backup' : null})};
    }
    return next();
  };
  await $.session.start(START);await $.command.run(RUN);
  const ui=await $.ui.mount(PANE);
  await keys(ui,{key:'o',ctrl:true},'down','return');
  expect(f.calls.some(c=>c.operation==='apply')).toBe(false);
  await keys(ui, 'return', '4');
  await selectSetting(ui, 'colors');
  await keys(ui, ' ', 's');
  expect(library.profiles[0]!.display.use_colors).toBe(false);
  expect(JSON.stringify(f.store.draft)).toBe(original);
  expect(f.calls.find(c=>c.operation==='apply')!.payload.target).toEqual({kind:'profile',id:'scheme'});
  const name = configuration.profile_name!;
  expect(await visibleText(ui)).toContain(t('native.save.display_saved_to', 'en', { name }));
  await keys(ui, 's');
  expect(await visibleText(ui)).toContain(t('native.save.display_already_current', 'en', { name }));
  await ui.unmount();
});

test('native target summary distinguishes user-default editing from the active project scheme', async ($, on) => {
  const f = setup(on), name = 'Bound project scheme';
  const library: ProfilesResult = { version: 1, revision: '2'.repeat(64),
    profiles: [{ id: 'scheme', name, display: BASE.display }], bindings: [{ root: START.cwd, profile_id: 'scheme' }] };
  f.behavior.process = (request, next) => {
    if (request.operation === 'profiles_read') return { value: reply(library) };
    if (request.operation !== 'read') return next();
    expect(request.payload.active_project).toBe(START.cwd);
    const target = request.payload.target, user = target.kind === 'user';
    const selection = user ? { profile_id: null, profile_name: null, project_root: null }
      : { profile_id: 'scheme', profile_name: name, project_root: START.cwd };
    return { value: reply({ ...readResult(BASE), configuration: { target, ...selection,
      reason: user ? 'user_default' : 'profile', shared_projects: user ? [] : [START.cwd] },
      target_summary: { config_dir: '/fixture/claude', user_default_path: '/fixture/claude/claude-statusline.json',
        editing: { target, ...selection }, project: { path: START.cwd, profile_id: 'scheme', profile_name: name,
          project_root: START.cwd, reason: 'profile' }, shared_host_fields: SHARED_HOST_SETTING_FIELDS, display_effect: 'next_refresh' },
    }) };
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE), profiles = { key: 'o', ctrl: true } as const;
  await keys(ui, profiles, 'home', 'return');
  await keys(ui, 'd');
  const before = JSON.stringify(previewDraft(f));
  await keys(ui, profiles, 'home', 'down', 'return');
  const shown = await visibleText(ui);
  expect(shown).toContain(t('configuration_target.title', 'en'));
  expect(shown).toContain(t('configuration_target.editing', 'en', { name: t('profiles.user', 'en') }));
  expect(shown).toContain(t('configuration_target.project_profile', 'en', { name }));
  await keys(ui, { key: 'g', ctrl: true }, { key: 'g', ctrl: true });
  expect(JSON.stringify(previewDraft(f))).toBe(before);
  expect(f.calls.some(call => call.operation === 'apply' || call.operation === 'profiles_apply')).toBe(false);
  await ui.unmount();
});

test('a native 32×12 dirty switch shows the next scheme and cancels on Enter', async ($, on) => {
  const f = setup(on);
  f.store.uiLanguage = 'zh-CN';
  const name = '试用方案';
  const library: ProfilesResult = { version: 1, revision: '1'.repeat(64),
    profiles: [{ id: 'scheme', name, display: BASE.display }],
    bindings: [{ root: '/fixture/project', profile_id: 'scheme' }] };
  f.behavior.process = (request, next) => request.operation === 'profiles_read' ? { value: reply(library) } : next();
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, 'd');
  const dirty = JSON.stringify(previewDraft(f));
  await ui.resize({ columns: 32, rows: 12 });
  await keys(ui, { key: 'o', ctrl: true }, 'down', 'return', 'return');
  const screen = await visibleText(ui);
  expect(screen).toContain(t('profiles.switch_title', 'zh-CN'));
  expect(screen).toContain(t('profiles.switch_to', 'zh-CN', { name, count: 1 }));
  expect(screen).toContain(t('profiles.cancel', 'zh-CN'));
  await keys(ui, 'return');
  expect(await visibleText(ui)).toContain(t('profiles.title', 'zh-CN'));
  expect(JSON.stringify(previewDraft(f))).toBe(dirty);
  expect(f.calls.some(call => call.operation === 'apply' || call.operation === 'profiles_apply')).toBe(false);
  await ui.unmount();
});

for (const language of ['en', 'zh-CN'] as const) for (const [columns, rows] of [[32, 12], [72, 26]] as const)
test(`native ${columns}×${rows} ${language} retains a deleted editing target and chooses a new scheme on Save`, { timeoutMs: 20000 }, async ($, on) => {
  const f = setup(on);
  f.store.uiLanguage = language;
  f.store.shortcuts.bindings = { save: 'Z' };
  f.store.shortcuts.revision = 'a'.repeat(64);
  const originalName = 'Review-Me';
  const library: ProfilesResult = { version: 1, revision: '1'.repeat(64), bindings: [],
    profiles: [{ id: 'original', name: originalName, display: BASE.display }] };
  f.behavior.process = (request, next) => {
    const payload = request.payload;
    if (request.operation === 'profiles_read') return { value: reply(library) };
    if (request.operation === 'read' && payload.target?.kind === 'profile') {
      const selected = library.profiles.find(p => p.id === payload.target.id)!;
      const configuration: ResolvedConfiguration = { target: { kind: 'profile', id: selected.id }, profile_id: selected.id,
        profile_name: selected.name, reason: 'profile', project_root: null, shared_projects: [] };
      return { value: reply({ ...readResult({ ...BASE, display: selected.display }, library.revision), configuration }) };
    }
    if (request.operation === 'profiles_apply') {
      if (payload.action === 'delete') {
        expect(payload.id).toBe('original');
        library.profiles = []; library.revision = '2'.repeat(64);
      } else {
        expect(payload.action).toBe('save');
        library.profiles = [{ id: 'kept-copy', name: payload.name, display: payload.display }];
        library.revision = '3'.repeat(64);
      }
      return { value: reply({ ...library, changed: true, backup_dir: '/backup' }) };
    }
    return next();
  };
  await $.session.start(START); await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, viewport: { columns, rows: rows + 6 },
    props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } });
  const measured = await presentation(ui);
  expect([measured.columns, measured.rows, measured.displayColumns, measured.displayRows]).toEqual([columns, rows, columns, rows]);
  const select = { key: 'o', ctrl: true } as const;
  await keys(ui, select, 'down','return','return','d', select);
  expect(await visibleText(ui)).toContain('› ' + t('profiles.current_row', language) + ' · ' + originalName);
  await keys(ui, 'return','down','down','down','return');
  await keys(ui, 'return');
  expect(library.profiles.length).toBe(1);
  await keys(ui, 'home','down','return','down','down','down','return','up','return');
  expect(library.profiles.length).toBe(0);
  expect(await visibleText(ui)).toContain(t('profiles.resolve_title', language));
  await keys(ui, 'return');
  const retained = await visibleText(ui);
  expect(retained).toContain(originalName);
  expect(retained).toContain(t(columns === 32 ? 'native.draft.detached' : 'profiles.detached_target', language, { name: originalName }));
  expect(retained).toContain(t('profiles.choose_save_target', language));
  expect(retained).toContain('Z');
  const text = retained.replace(/\s/gu, '');
  expect(['native.ui.client.draw.click_body_short', 'native.ui.client.draw.click_region_for_keys'].some(key =>
    text.includes(t(key, language, { escape: 'Esc' }).replace(/\s/gu, '')))).toBe(true);
  await keys(ui, 'd','z');
  expect(await visibleText(ui)).toContain(t('profiles.resolve_title', language));
  expect(f.calls.some(c => c.operation === 'apply')).toBe(false);
  await keys(ui, 'down','return','K','e','p','t','return','up','return');
  expect(library.profiles[0]!.name).toBe('Kept');
  expect(library.profiles[0]!.display.instances.length).toBe(BASE.display.instances.length + 2);
  expect(f.calls.filter(c => c.operation === 'read').at(-1)!.payload.target).toEqual({ kind: 'profile', id: 'kept-copy' });
  await ui.unmount();
});

for(const language of LANGUAGES)test(`localized profile entry retains the draft until explicit Save in ${language}`,{timeoutMs:20000},async($,on)=>{
  const f=setup(on);f.store.uiLanguage=language;
  const library:ProfilesResult={version:1,revision:'1'.repeat(64),profiles:[],bindings:[]};
  f.behavior.process=(request,next)=>request.operation==='profiles_read'?{value:reply(library)}:next();
  await $.session.start(START);await $.command.run(RUN);
  const ui=await $.ui.mount(PANE),saved=JSON.stringify(f.store.draft);
  await keys(ui,'d');const draft=JSON.stringify(previewDraft(f));
  expect(draft===saved).toBe(false);
  await keys(ui,'4');await selectSetting(ui,'profiles');
  expect(await visibleText(ui)).toContain(t('settings.profiles',language));
  await keys(ui,'return');
  expect(await visibleText(ui)).toContain(t('profiles.title',language));
  expect(f.calls.filter(call=>call.operation==='profiles_read').length).toBe(1);
  await keys(ui,{key:'g',ctrl:true});
  expect(JSON.stringify(previewDraft(f))).toBe(draft);
  expect(JSON.stringify(f.store.draft)).toBe(saved);
  expect(f.calls.some(call=>call.operation==='apply'||call.operation==='profiles_apply'||call.operation==='set_ui_language')).toBe(false);
  expect(f.configCalls.length).toBe(0);
  await keys(ui,'s');
  expect(f.calls.filter(call=>call.operation==='apply').length).toBe(1);
  expect(JSON.stringify(f.store.draft)).toBe(draft);
  expect(f.store.uiLanguage).toBe(language);
  expect(f.configCalls.length).toBe(0);
  await keys(ui,'q');await ui.unmount();
});
