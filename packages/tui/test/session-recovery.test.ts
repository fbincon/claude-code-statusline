import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { Session, type Backend } from '../src/session.js';
import { fixture, plain } from './fixtures.js';
import { BackendError } from '@fbincon/statusline-core/editor/backend';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { copyDraft } from '@fbincon/statusline-core/editor/draft';
import { formRows, setFormValue } from '@fbincon/statusline-core/editor/forms';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { openSources, sourcesKey, performSourceAction, type SourceBackend } from '@fbincon/statusline-core/editor/source-manager';
import type { Draft, SourceMutationResult } from '@fbincon/statusline-core/contracts/ui';
import { t, text } from '@fbincon/statusline-core/i18n/messages';

for (const code of ['configuration_conflict','profile_conflict']) for (const readFails of [false,true])
test(`an external ${code} retains the draft and allows cancellation when conflict inspection ${readFails?'fails':'succeeds'}`, {timeout:5000}, async t=>{
  const state=fixture(),e=state.editor,target={kind:'user'} as const;
  e.baseline.configuration={target,profile_id:null,profile_name:null,project_root:null,reason:'user',shared_projects:[]};
  const winner={...e.baseline,draft:copyDraft(e.baseline.draft),revision:'1'.repeat(64)};winner.draft.display.palette='ansi';
  e.toggle('main',e.selected.main);
  const before=JSON.stringify(e.draft),baseline=JSON.stringify(e.baseline),history=JSON.stringify(e.history),winning=JSON.stringify(winner);
  const input=Object.assign(new PassThrough(),{isTTY:true,isRaw:false,setRawMode(value:boolean){this.isRaw=value;return this;}});
  const output=Object.assign(new PassThrough(),{isTTY:true,columns:80,rows:24});
  t.after(()=>{input.end();output.resume();});
  let attempts=0, reads=0, sent=false, cancelled=false, confirmed=false;
  const backend={request(operation:string,payload:unknown){
    if(operation==='preview') return state.preview;
    if(operation==='read') {reads++;assert.deepEqual(payload,{target});if(readFails)throw new BackendError('io_error','Read unavailable');return winner;}
    if(operation==='apply') { attempts++;assert.deepEqual((payload as {target:unknown}).target,target);throw new BackendError(code,'Concurrent configuration changed'); }
    throw new Error('Unexpected operation');
  }} as Backend;
  output.on('data',(data:Buffer)=>{
    const text=data.toString();
    if(!sent && text.includes('Configure Status Line')) {sent=true;setImmediate(()=>input.write('\x13'));}
    if(!cancelled && text.includes('Changes and history')) {cancelled=true;setImmediate(()=>input.write('q\x1b'));}
    if(!confirmed && text.includes('Discard unsaved configuration changes?')) {confirmed=true;setImmediate(()=>input.write('\x1b[B\r'));}
  });
  const result=await new Session(state,backend).run({input:input as never,output:output as never,term:'xterm-256color'});
  assert.equal(result.outcome,'cancelled',result.message);assert.equal(attempts,1);assert(cancelled&&confirmed);
  assert.equal(reads,1);assert.equal(e.saveState,'idle');assert.equal(e.pendingSave,null);
  assert.equal(JSON.stringify(e.draft),before);assert.equal(JSON.stringify(e.baseline),baseline);assert.equal(JSON.stringify(e.history),history);
  assert.equal(JSON.stringify(winner),winning);assert.equal(input.isRaw,false);
});

test('external known conflict adopts a revision and advertises the remapped explicit retry', async () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = fixture(language), e = state.editor, target = { kind: 'user' } as const;
    e.baseline.configuration = { target, profile_id: null, profile_name: null, project_root: null, reason: 'user_default', shared_projects: [] };
    e.shortcuts.snapshot.bindings = { save: 'Z', history: 'J' };
    const origin = e.baseline;
    const winner = { ...origin, revision: '2'.repeat(64), draft: copyDraft(origin.draft) };
    winner.draft.host.padding = 7;
    e.toggle('main', e.selected.main);
    const draft = copyDraft(e.draft);
    let reads = 0, commits = 0;
    const attempts: { target: typeof target; expected_revision: string; draft: Draft }[] = [];
    const session = new Session(state, { request(operation: string, payload: unknown) {
      if (operation === 'preview') return state.preview;
      if (operation === 'read') { assert.deepEqual(payload, { target }); reads++; return winner; }
      assert.equal(operation, 'apply');
      const request = payload as typeof attempts[number];
      attempts.push(request);
      if (request.expected_revision !== winner.revision) throw new BackendError('configuration_conflict', 'Old conflict banner');
      commits++;
      return { ...winner, draft: request.draft, revision: '3'.repeat(64), changed: true, backup_dir: null };
    } } as Backend);
    const screen = () => plain(state, 64, 18).join('\n');
    const localized = (key: string) => t(key, language);
    const press = (key: string, ctrl = false) => session.key({ key, ctrl }, 64, 18);
    assert.equal(await press('z'), 'save');
    await assert.rejects(session.save(), error => { session.failure(error); return true; });
    assert(screen().includes(localized('history.save_refused')));
    await press('l');
    assert(e.changeReview!.confirm);
    await press('g', true);
    await press('c');
    assert.equal(reads, 2);
    await press('k');
    assert.equal(reads, 2);
    assert.equal(commits, 0);
    assert.equal(attempts.length, 1);
    assert.doesNotMatch(screen(), /Old conflict banner/u);
    assert(screen().includes(localized('history.adopted_pending')));
    assert(screen().includes('Z ' + localized('history.retry_save')));
    assert(screen().includes('J ' + localized('history.overwrite_details')));
    await press('j');
    assert(screen().includes(localized('history.comparison.2')));
    await press('q');
    assert.equal(await press('s', true), null);
    assert.equal(await press('z'), 'save');
    assert.equal((await session.save()).outcome, 'updated');
    assert.equal(commits, 1);
    assert.equal(reads, 2);
    assert.deepEqual(attempts, [origin.revision, winner.revision].map(expected_revision => ({ target, expected_revision, draft })));
    assert.equal(e.draft.host.padding, 0);
    assert(!e.modified && !e.reviewedSave);
  }
});

test('short undo feedback clears when another key arrives and an unknown receipt stays visible', () => {
  const state = fixture('zh-CN'), e = state.editor;
  state.key({ key: 'z', ctrl: true });
  assert.equal(state.localized.message?.key, 'history.no_undo');
  state.key({ key: 'return' });
  assert(!state.localized.message);
  assert(e.modified);
  e.beginSave();
  e.saveFailed('io_error');
  const failure = text('editor.still_unknown', { detail: 'Unavailable' });
  state.notice(failure);
  state.key({ key: 'down' });
  state.key({ key: 'z', ctrl: true });
  state.key({ key: 'r', ctrl: true });
  assert.deepEqual(state.localized.message, failure);
  assert.equal(e.saveState, 'unknown');
});

test('external uncertain saves freeze mutations and reconcile four outcomes without another apply in six languages', async () => {
  for(const language of LANGUAGES)for(const outcome of ['saved','not_committed','conflict','unknown'] as const) {
    const state=fixture(language),e=state.editor,baseline=e.baseline;
    e.toggle('main',e.selected.main);const submitted=copyDraft(e.draft);let attempts=0;
    const backend={request(operation:string){
      if(operation==='apply'){attempts++;throw new BackendError('io_error','Reply lost');}
      if(operation==='read'){
        if(outcome==='unknown')throw new Error('Read unavailable');
        return outcome==='saved'?{...baseline,draft:submitted,revision:'1'.repeat(64)}:outcome==='conflict'?{...baseline,revision:'2'.repeat(64)}:baseline;
      }
      if(operation==='preview')return state.preview;
      throw new Error('Unexpected operation '+operation);
    }} as Backend;
    const session=new Session(state,backend);await assert.rejects(session.save());
    assert.equal(e.saveState,'unknown');
    assert.equal(e.toggle('main',e.selected.main),false);assert.equal(e.instanceAction('main','copy'),false);assert.equal(e.move('main',1),false);
    e.replaceDraft(baseline.draft);e.page='settings';
    const form=formRows(state).find(row=>row.key==='field:theme')!;assert.equal(setFormValue(state,form,'dark'),false);
    e.setBuffer('padding','12');assert.equal(e.acceptNumeric(),false);
    assert.equal(await session.key({key:'escape'}),null);
    assert.deepEqual(e.draft,submitted);assert.equal(attempts,1);
    await session.key({key:'k',ctrl:true});
    assert.equal(e.saveState,outcome==='unknown'?'unknown':'idle');assert.equal(attempts,1);assert.deepEqual(e.draft,submitted);
    if(outcome!=='unknown')assert(e.toggle('main',e.selected.main));
  }
});

test('external editor timeout reports an unresolved save even if source cleanup fails', async (context) => {
    for (const [language, status] of [['en', 'pending'], ['zh-CN', 'unknown']] as const) {
        const state = fixture(language), editor = state.editor;
        assert(editor.toggle('main', editor.selected.main));
        const submitted = editor.beginSave();
        if (status === 'unknown') editor.saveFailed('io_error');
        editor.sourceDraftRegistered = true;
        const input = Object.assign(new PassThrough(), {
            isTTY: true, isRaw: false, setRawMode(value: boolean) { this.isRaw = value; return this; },
        });
        const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
        context.after(() => { input.end(); output.resume(); });
        const operations: string[] = [];
        let detachPayload: unknown;
        const backend = { request(operation: string, payload: unknown) {
            operations.push(operation);
            if (operation === 'source_draft') {
                detachPayload = payload;
                throw new Error('Source detach reply lost');
            }
            assert.equal(operation, 'preview');
            return state.preview;
        } } as Backend;
        const result = await new Session(state, backend).run({
            input: input as never, output: output as never, term: 'xterm-256color', deadline: 1, now: () => 1,
        });
        assert.deepEqual(result, {
            outcome: 'timed-out', exit_code: 0, save_unconfirmed: true,
            message: t('ui.session.external_editor_save_unconfirmed', language),
        });
        assert.equal(editor.saveState, status);
        assert.deepEqual(editor.pendingSave, submitted);
        assert.equal(input.isRaw, false);
        assert.deepEqual(operations, ['source_draft'], 'a terminal that timed out before opening does not start a preview');
        assert.deepEqual(detachPayload, { owner: editor.sourceDraftOwner, bindings: [], close: true });
    }
});

test('external save verification reports changed project binding even when the new scheme has the submitted content', async () => {
  const state = fixture(), editor = state.editor;
  const target = { kind: 'project', path: '/project/current' } as const;
  const configuration = { target, profile_id: 'a', profile_name: 'Scheme A', project_root: '/project',
    reason: 'profile', shared_projects: ['/project'] };
  editor.baseline.configuration = configuration;
  const revision = editor.baseline.revision;
  assert(editor.toggle('main', editor.selected.main));
  const submitted = copyDraft(editor.draft), original = editor.baseline;
  let reads = 0, applies = 0;
  const backend = { request(operation: string, payload: unknown) {
    if (operation === 'preview') return state.preview;
    if (operation === 'apply') {
      applies++;
      assert.deepEqual(payload, { draft: submitted, expected_revision: revision, target });
      throw new BackendError('io_error', 'Reply lost');
    }
    if (operation === 'profiles_read') return { version: 1, revision: '2'.repeat(64),
      profiles: [{ id: 'a', name: 'Scheme A', display: original.draft.display }, { id: 'b', name: 'Scheme B', display: submitted.display }],
      bindings: [{ root: '/project', profile_id: 'b' }],
    };
    assert.equal(operation, 'read');
    reads++;
    assert.deepEqual(payload, { target });
    return { ...original, draft: submitted, revision: '1'.repeat(64), configuration: { ...configuration, profile_id: 'b', profile_name: 'Scheme B' } };
  } } as Backend;
  const session = new Session(state, backend);
  await assert.rejects(session.save(), /Reply lost/u);
  await session.key({ key: 'k', ctrl: true });
  assert.equal(state.localized.message?.key, 'editor.readback_project_changed');
  const screen = () => plain(state, 100, 24).join('\n');
  assert(screen().includes('Ctrl+S ' + t('profiles.choose_save_target', state.language)));
  await session.key({ key: 's', ctrl: true }, 100, 24);
  assert.equal(editor.profiles?.page, 'target');
  assert(screen().includes(t('profiles.continue_original', state.language, { name: 'Scheme A' })));
  assert(screen().includes(t('profiles.open_project', state.language, { name: 'Scheme B' })));
  await session.key({ key: 'return' }, 100, 24);
  assert.equal(editor.profiles, null);
  assert.equal(editor.profileDecision?.kind, 'project-changed');
  assert.equal(editor.baseline, original);
  assert.deepEqual(editor.draft, submitted);
  assert.equal(editor.history.undo.length, 1);
  assert.equal(applies, 1);
  assert.equal(reads, 1);
});

test('a narrow source page retains its return key and shows the latest save readback result', async () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = fixture(language), e = state.editor;
    const target = { kind: 'user' } as const;
    e.baseline.configuration = { target, profile_id: null, profile_name: null, project_root: null, reason: 'user', shared_projects: [] };
    e.toggle('main', e.selected.main);
    const submitted = e.beginSave();
    e.saveFailed('io_error');
    openSources(e);
    e.sources!.effect = null;

    const screen = () => plain(state, 64, 18).join('\n');
    assert.match(screen(), /Ctrl\+K.*Esc\/Ctrl\+G/u);
    assert.ok(!screen().includes('Ctrl+Y ' + t('sources.title', language)));
    let reads = 0;
    const backend = { request(operation: string, payload: unknown) {
      assert.equal(operation, 'read');
      assert.deepEqual(payload, { target });
      if (++reads === 1) throw new Error('Read unavailable');
      return { ...e.baseline, draft: submitted.draft, revision: '2'.repeat(64) };
    } } as Backend;
    const session = new Session(state, backend);
    await session.key({ key: 'k', ctrl: true }, 64, 18);
    assert.match(screen(), /Read unavailable/u);
    assert.equal(e.saveState, 'unknown');
    await session.key({ key: 'k', ctrl: true }, 64, 18);
    assert.ok(screen().includes(t('editor.saved', language)));
    assert.doesNotMatch(screen(), /Ctrl\+K/u);
    assert.match(screen(), /Esc\/Ctrl\+G/u);
    assert.equal(reads, 2);
    assert.equal(e.saveState, 'idle');
    assert.deepEqual(e.draft, submitted.draft);
  }
});

test('open source managers block bind side effects and unbind while a save is unresolved, including late replies',{timeout:5000},async()=>{
  const state=fixture(),e=state.editor,node=newInstance('external-value',e.draft.display.instances);
  node.source={binding:'old',hint:'Local'};e.draft.display.instances.push(node);openSources(e);
  const m=e.sources!;
  const library:SourceMutationResult={version:2,revision:'0'.repeat(64),automatic:[],bindings:[{id:'old',source_id:'local'}],backup_dir:null,sources:[{id:'local',name:'Local',kind:'json',enabled:true,revision:'r1',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{path:'/value.json',pointer:'/value',observed_at_pointer:'/observed_at',unit:''}}]};
  m.library=library;m.selected='local';m.page='unbind';m.effect=null;
  const submitted=copyDraft(e.draft);e.beginSave();e.saveFailed('io_error');
  sourcesKey(e,{key:'enter'});assert.deepEqual(e.draft,submitted);
  let calls=0;const backend={request(){calls++;throw new Error('Blocked bind reached backend');}} as SourceBackend;
  m.effect='bind';m.target={scope:'main',id:node.id};await performSourceAction(e,backend);assert.equal(calls,0);
  e.reconcileSave(e.baseline);
  let release:(value:SourceMutationResult)=>void=()=>assert.fail('Bind did not begin');
  m.effect='bind';const delayed={request:(operation:string)=>operation==='source_draft'?Promise.resolve({revision:'pins'}):new Promise<SourceMutationResult>(resolve=>{release=resolve;})};const pending=performSourceAction(e,delayed as unknown as SourceBackend);await new Promise(resolve=>setImmediate(resolve));
  e.beginSave();e.saveFailed('io_error');e.reconcileSave(e.baseline);
  release({...library,binding:{binding:'late',hint:'Local'}});await pending;
  assert.deepEqual(e.draft,submitted);assert.equal(node.source.binding,'old');
});
