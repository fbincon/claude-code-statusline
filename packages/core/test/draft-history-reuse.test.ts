import { openReuse, performReuse, reuseKey, reuseView } from '../src/editor/reuse-manager.js';
import { BackendError } from '../src/editor/backend.js';
import { LANGUAGES } from '../src/i18n/registry.js';
import { messageOrigin, t, text } from '../src/i18n/messages.js';
import { textInput } from '../src/editor/text-input.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor, copyDraft } from '../src/editor/draft.js';
import { boundHistory, HISTORY_BYTES, snapshot } from '../src/editor/history.js';
import { repairStructure } from '../src/editor/structure.js';
import { reuseDraft } from '../src/editor/reuse.js';
import { compatibleSource } from '../src/editor/source-compatibility.js';
import { draftBindings } from '../src/editor/source-manager.js';
import { changesView, openChanges, openSaveConflict, performChanges, changesKey, reviewedSaveNotice } from '../src/editor/change-review.js';
import { defaultDisplay, defaultItem } from '../src/config/display.js';
import { DEFAULT_HOST, validateDraft } from '../src/config/draft.js';
import { nodes } from '../src/editor/instances.js';
import { listSelection } from '../src/editor/navigation.js';
import { ITEMS } from '../src/config/catalog.js';
import type { ConfigTarget, DescribeResult, Draft, ReadResult, ResolvedConfiguration, Operation, ProfilesResult, ResultFor, SourceDefinition } from '../src/contracts/ui.js';

const draft = (): Draft => ({ display:defaultDisplay(),host:{...DEFAULT_HOST} });
const read = (d=draft(), revision='0'.repeat(64)):ReadResult => ({draft:d,revision,installed:true,installation:{},backend_version:'test',capabilities:{} as ReadResult['capabilities']});
const editor = (d=draft()) => new Editor({catalog:[...ITEMS],options:{padding:{minimum:0,maximum:32},'refresh-interval':{minimum:1,maximum:3600}}} as unknown as DescribeResult,read(d));
function grouped():Draft {
  const d=draft();d.display.instances=['a','b','c','d'].map(id=>({id,type_id:'model',enabled:true,text:null,options:defaultItem()}));
  d.display.groups=[{id:'g1',member_ids:['a','b'],primary_id:'a',link_visibility:true,shared_powerline:true},{id:'g2',member_ids:['c','d'],primary_id:'c',link_visibility:false,shared_powerline:true}];
  d.display.layout={mode:'explicit',rows:[['a','b'],['c','d']],alignments:[{id:'columns',columns:[[{kind:'group',id:'g1'},{kind:'group',id:'g2'}]]}]};return d;
}
test('history groups edits, preserves immutable snapshots and bindings, forks redo and freezes unresolved saves',()=>{
  const e=editor(),initial=copyDraft(e.draft);initial.display.instances[0]!.source={binding:'history-binding',hint:'test'};
  // Use a valid external instance for a locally bound draft.
  initial.display.instances[0]!.type_id='external-value';e.replaceDraft(initial);e.history.undo=[];
  const next=copyDraft(e.draft);next.display.instances[0]!.source={binding:null,hint:'test'};e.commitDraft(next);
  assert(draftBindings(e).includes('history-binding'));next.display.theme='light';assert.notEqual(e.draft.display.theme,'light');
  assert(e.undo());assert.equal(e.draft.display.instances[0]!.source!.binding,'history-binding');assert(e.undo(true));
  const changed=copyDraft(e.draft);changed.display.theme='light';e.commitDraft(changed);assert.equal(e.history.redo.length,0);
  const before=copyDraft(e.draft),steps=e.history.undo.length;e.beginSave();assert.equal(e.undo(),false);assert.equal(e.commitDraft(initial),false);e.saveFailed('io_error');assert.equal(e.undo(),false);assert.equal(e.history.undo.length,steps);
  assert.equal(e.reconcileSave(read(before,'1'.repeat(64))),'saved');assert.equal(e.history.undo.length,0);
});

test('undoing the addition of the inspected component returns to a valid filtered list', () => {
  const e = editor(), candidate = copyDraft(e.draft);
  const added = { ...structuredClone(candidate.display.instances[0]!), id: 'recent-copy' };
  added.options.label = 'Focus Only ZQY';
  candidate.display.instances.push(added);
  assert(e.commitDraft(candidate));
  e.filter('main', 'Focus Only ZQY');
  assert.equal(e.selected.main, added.id);
  e.detail = { scope: 'main', id: added.id };
  e.setting = 'item:label';

  assert(e.undo());
  assert.equal(e.detail, null);
  assert.deepEqual(e.listContext('main'), { search: 'Focus Only ZQY', category: 'all', selected: '' });
  assert.equal(e.visible('main').length, 0);
  assert(e.undo(true));
  assert.equal(e.detail, null);
  assert.equal(e.selected.main, added.id);
});

test('a confirmed save keeps the detail of the same instance on the same target', () => {
  const e = editor(), original = e.draft.display.instances[0]!;
  const configuration: ResolvedConfiguration = { target: { kind: 'profile', id: 'named' }, profile_id: 'named',
    profile_name: 'Named', project_root: null, reason: 'profile', shared_projects: [] };
  e.baseline.configuration = configuration;
  const detail = { scope: 'main', id: original.id } as const;
  e.detail = detail;
  e.setting = 'item:label';
  const saved = copyDraft(e.draft);
  saved.display.instances[0]!.options.label = 'Custom label';
  assert(e.commitDraft(saved));
  assert.equal(e.history.undo.length, 1);
  e.beginSave();
  e.committed({ ...read(saved, '1'.repeat(64)), configuration });
  assert.equal(e.history.undo.length, 0);
  assert.equal(e.modified, false);
  assert.deepEqual(e.detail, detail);
  assert.equal(e.setting, 'item:label');

  const replaced = copyDraft(saved);
  replaced.display.instances[0]!.type_id = 'thinking';
  e.committed({ ...read(replaced, '2'.repeat(64)), configuration });
  assert.equal(e.detail, null);

  e.detail = detail;
  e.committed(read(replaced, '3'.repeat(64)));
  assert.equal(e.detail, null);
});

test('definitive save conflicts retain scoped drafts and history without requiring reconciliation',()=>{
  const targets: (ConfigTarget | undefined)[] = [undefined,{kind:'user'},{kind:'profile',id:'shared'},{kind:'project',path:'/project'}];
  for (const code of ['configuration_conflict','profile_conflict']) for (const target of targets) {
    const e=editor(),initial=copyDraft(e.draft);
    if (target) e.baseline.configuration={target,profile_id:target.kind==='profile'?target.id:null,profile_name:null,project_root:null,reason:target.kind,shared_projects:[]};
    const candidate=copyDraft(initial);candidate.host.padding=7;e.commitDraft(candidate);
    const baseline=JSON.stringify(e.baseline),history=JSON.stringify(e.history);
    const submitted=e.beginSave();assert.deepEqual(submitted.target,target);
    e.saveFailed(code);
    assert.equal(e.saveState,'idle',code);assert.equal(e.pendingSave,null);
    assert.deepEqual(e.draft,candidate);assert.equal(JSON.stringify(e.baseline),baseline);assert.equal(JSON.stringify(e.history),history);
    assert(e.canMutateDraft());assert(e.undo());assert.deepEqual(e.draft,initial);
  }
});
test('lost catalog-save receipt compares the complete normalized draft and installation by content', () => {
  const e = editor();
  e.baseline.installation = { main: { command: 'owned', installed: true }, subagent: { installed: false } };
  e.openPicker('main');
  e.picker!.selected = 'session-cost-rate';
  e.activatePicker('main');
  e.closePicker();
  assert(e.modified);
  const submitted = e.beginSave();
  e.saveFailed('io_error');
  const persisted = validateDraft(submitted.draft, true);
  const added = persisted.display.instances.find(item => item.type_id === 'session-cost-rate');
  assert(added);
  added.options = Object.fromEntries(Object.entries(added.options).reverse()) as typeof added.options;
  assert.deepEqual(persisted, submitted.draft);
  assert.notEqual(JSON.stringify(persisted), JSON.stringify(submitted.draft));
  const current = { ...read(persisted, '1'.repeat(64)),
    installation: { subagent: { installed: false }, main: { installed: true, command: 'owned' } } };
  assert.equal(e.reconcileSave(current), 'saved');
  assert.equal(e.baseline.revision, current.revision);
  assert.equal(e.modified, false);
  assert.equal(e.pendingSave, null);
  assert.deepEqual(e.history.undo, []);
  e.draft = copyDraft(submitted.draft);
  assert.equal(e.modified, false, 'Object member order must not mark the saved draft as modified');
});
test('lost receipt retains the editable draft when a write is absent, reordered, changed or becomes foreign', () => {
  for (const scenario of ['not committed', 'reordered', 'changed', 'foreign', 'uninstalled'] as const) {
    const e = editor();
    e.baseline.installation = { main: { command: 'owned' } };
    const baseline = e.baseline;
    assert(e.instanceAction('main', 'add', 'session-cost-rate'));
    const submitted = e.beginSave();
    const history = structuredClone(e.history);
    e.saveFailed('io_error');
    const current = { ...baseline, draft: validateDraft(submitted.draft, true), revision: '1'.repeat(64) };
    if (scenario === 'reordered') current.draft.display.instances.reverse();
    if (scenario === 'changed') current.draft.display.instances[0]!.options.label = 'Changed elsewhere';
    if (scenario === 'foreign') current.installation = { main: { command: 'third party' } };
    if (scenario === 'uninstalled') current.installed = false;
    const result = e.reconcileSave(scenario === 'not committed' ? baseline : current);
    assert.equal(result, scenario === 'not committed' ? 'not_committed' : 'conflict', scenario);
    if (result === 'conflict') {
      e.shortcuts.snapshot.bindings = { history: 'J' };
      assert.deepEqual(e.saveReadbackMessage(result), text('editor.readback_conflict', { history: 'J' }));
    }
    assert.equal(e.baseline, baseline);
    assert.deepEqual(e.draft, submitted.draft);
    assert.deepEqual(e.history, history);
    assert(e.canMutateDraft());
  }
});
test('save readback keeps a project draft when the matching content came from another target', () => {
  const projectPath = '/project/sub';
  const configuration: ResolvedConfiguration = { target: { kind: 'project', path: projectPath }, profile_id: 'current',
    profile_name: 'Current scheme', project_root: '/project', reason: 'profile', shared_projects: ['/project'] };
  const cases: Partial<ResolvedConfiguration>[] = [
    { profile_id: 'other', profile_name: 'Other scheme' },
    { project_root: '/project/sub' },
    { target: { kind: 'project', path: '/elsewhere' } },
  ];
  for (const changed of cases) {
    const e = editor();
    e.baseline.configuration = configuration;
    const next = copyDraft(e.draft);
    next.host.padding = 5;
    assert(e.commitDraft(next));
    const before = JSON.stringify(e.baseline), history = JSON.stringify(e.history);
    const submitted = e.beginSave();
    e.saveFailed('io_error');
    const current = { ...read(submitted.draft, '1'.repeat(64)), configuration: { ...configuration, ...changed } };
    assert.equal(e.reconcileSave(current), 'target_changed');
    assert.equal(e.saveState, 'idle');
    assert.equal(e.pendingSave, null);
    assert.equal(JSON.stringify(e.baseline), before);
    assert.equal(JSON.stringify(e.history), history);
    assert.deepEqual(e.draft, next);
    const decision = e.profileDecision;
    assert(decision?.kind === 'project-changed');
    assert.equal(decision.name, configuration.profile_name);
    assert.equal(decision.profileId, configuration.profile_id);
    assert.equal(decision.path, projectPath);
    assert.deepEqual(decision.observed, changed.target ? null : current);
    assert.deepEqual(decision.receipt, text('profiles.original_save_unverified', { name: configuration.profile_name }));
    assert.deepEqual(e.saveReadbackMessage('target_changed'), text('editor.readback_project_changed'));
    assert.throws(() => e.beginSave(), error => error instanceof BackendError && error.code === 'profile_target_required');
  }
  const e = editor();
  e.baseline.configuration = configuration;
  const next = copyDraft(e.draft);
  next.host.padding = 5;
  assert(e.commitDraft(next));
  const submitted = e.beginSave();
  e.saveFailed('io_error');
  assert.equal(e.reconcileSave({ ...read(submitted.draft, '1'.repeat(64)), configuration: {
    ...configuration, profile_name: 'Renamed scheme', shared_projects: ['/project', '/shared'],
  } }), 'saved');
  assert.equal(e.baseline.configuration?.profile_id, 'current');
  assert.equal(e.history.undo.length, 0);
});
test('history bounds, no-op edits and numeric confirmation/cancellation retain logical action boundaries',()=>{
  const e=editor();for(let i=0;i<105;i++){const d=copyDraft(e.draft);d.host.padding=i%2;e.commitDraft(d);}
  assert.equal(e.history.undo.length,100);assert(e.history.trimmed);const count=e.history.undo.length;e.commitDraft(copyDraft(e.draft));assert.equal(e.history.undo.length,count);
  const entry=snapshot(e.draft,text('history.edit'));assert.equal(entry.bytes,new TextEncoder().encode(JSON.stringify(e.draft)).length);
  e.history={undo:[{...entry,bytes:HISTORY_BYTES+1}],redo:[],trimmed:false};boundHistory(e.history);assert.equal(e.history.undo.length,0);assert(e.history.trimmed);
  e.setBuffer('padding','12');assert(e.acceptNumeric('padding',true));assert.equal(e.draft.host.padding,12);e.cancelNumeric('padding');assert.equal(e.draft.host.padding,0);
  e.setBuffer('padding','1');e.acceptNumeric('padding',true);e.setBuffer('padding','14');e.acceptNumeric('padding',true);assert.equal(e.history.undo.length,0);e.acceptNumeric('padding');assert.equal(e.history.undo.length,1);e.undo();assert.equal(e.draft.host.padding,0);
});
test('structural proposals retain valid columns, reject stale acceptance and apply atomically as one action',()=>{
  const d=draft();d.display.instances=['a','b','c','d'].map(id=>({id,type_id:'text',text:id,enabled:true,options:defaultItem()}));
  d.display.layout={mode:'explicit',rows:[['a','b'],['c','d']],alignments:[{id:'table',columns:[[{kind:'instance',id:'a'},{kind:'instance',id:'c'}],[{kind:'instance',id:'b'},{kind:'instance',id:'d'}]]}]};
  const candidate=copyDraft(d);candidate.display.instances.splice(1,1);candidate.display.layout.rows[0]=['a'];
  const repair=repairStructure(d,candidate);assert.equal(repair.repairs.length,1);assert.equal(repair.draft.display.layout.alignments![0]!.columns.length,1);assert.equal(d.display.instances.length,4);
  const e=editor(d);assert(e.applyStructure(candidate));assert.deepEqual(e.draft,d);assert(e.changeReview);assert(e.acceptProposal());assert.equal(e.history.undo.length,1);assert(e.undo());assert.deepEqual(e.draft,d);
  e.applyStructure(candidate);const edit=copyDraft(e.draft);edit.display.theme='light';e.commitDraft(edit);assert.equal(e.acceptProposal(),false);assert.equal(e.draft.display.instances.length,4);
  assert.throws(()=>repairStructure(d,{...candidate,display:{...candidate.display,groups:[{id:'bad',member_ids:['missing','a'],primary_id:'a',link_visibility:true,shared_powerline:true}]}}));
});

test('catalog adds after a group in activation order and restores the configured-list context', () => {
  const opening = grouped(), e = editor(opening);
  e.chooseCategory('main', 'model');
  e.filter('main', 'model');
  e.openPicker('main');
  const initial = e.listContext('main');
  assert.equal(initial.category, 'model');
  assert.equal(initial.search, 'model');
  assert.equal(initial.selected, 'model');

  e.chooseCategory('main', 'all');
  e.filter('main', 'session-duration');
  e.activatePicker('main');
  const duration = e.typeStates('main').get('session-duration')!.firstId;
  e.filter('main', 'model');
  e.selectItem('main', 'model');
  assert.equal(e.pickerAction('main'), 'choose-instance');
  e.activatePicker('main');
  e.selectPickerInstance('main', 'd');
  e.activatePicker('main');
  assert.equal(e.instance('main', 'd')!.enabled, false);
  assert.equal(e.picker?.anchor, duration);
  e.closePicker();
  e.filter('main', 'text');
  e.activatePicker('main');
  const literal = e.typeStates('main').get('text')!.firstId;
  assert.match(duration, /^i-/u);
  assert.deepEqual(e.order.main, ['a', 'b', duration, literal, 'c', 'd']);
  assert.deepEqual(e.draft.display.layout.rows, [['a', 'b', duration, literal], ['c', 'd']]);
  assert.deepEqual(e.draft.display.groups, opening.display.groups);
  assert.equal(e.listContext('main').selected, 'text');
  assert.equal(e.listContext('main').search, 'text');
  assert.equal(e.selected.main, 'a');
  assert.equal(e.history.undo.length, 3);

  e.closePicker();
  assert.deepEqual(e.listContext('main'), { category: 'model', search: 'model', selected: 'a' });
  e.clearListFilters('main');
  assert.deepEqual(e.listContext('main'), { category: 'all', search: '', selected: 'a' });
  assert(e.undo());
  assert.deepEqual(e.order.main, ['a', 'b', duration, 'c', 'd']);
  assert(e.undo(true));
  assert.deepEqual(e.order.main, ['a', 'b', duration, literal, 'c', 'd']);
});

test('catalog history restores insertion and return positions through redo and a new branch', () => {
  const e = editor(grouped());
  e.openPicker('main');
  const picker = e.picker!;
  const add = (type: string) => {
    e.filter('main', type);
    assert.equal(e.pickerAction('main'), 'add');
    e.activatePicker('main');
    return e.typeStates('main').get(type)!.firstId;
  };
  const duration = add('session-duration');
  const effort = add('effort');
  assert.deepEqual(e.order.main, ['a', 'b', duration, effort, 'c', 'd']);
  assert(e.undo());
  assert.equal(e.picker, picker);
  assert.deepEqual([picker.anchor, picker.changed, picker.search, picker.selected], [duration, duration, 'effort', 'effort']);
  assert.equal(picker.notice, null);
  assert.equal(e.pickerAction('main'), 'add');
  assert(e.undo(true));
  assert.deepEqual([picker.anchor, picker.changed], [effort, effort]);
  assert.equal(e.pickerAction('main'), 'disable');
  assert(e.undo());
  const literal = add('text');
  const order = ['a', 'b', duration, literal, 'c', 'd'];
  assert.deepEqual(e.order.main, order);
  assert.deepEqual(e.draft.display.layout.rows, [['a', 'b', duration, literal], ['c', 'd']]);
  assert.equal(e.history.redo.length, 0);
  assert.equal(e.undo(true), false);
  assert.equal(picker.notice, null);
  assert.equal(e.compositionError.key, 'history.no_redo');
  assert(e.undo());
  assert(e.undo());
  assert.equal(picker.anchor, 'a');
  assert(e.undo(true));
  assert(e.undo(true));
  assert.deepEqual(e.order.main, order);
  assert.equal(picker.anchor, literal);
  e.closePicker();
  assert.equal(e.selected.main, literal);

  e.selectItem('main', 'c');
  e.openPicker('main');
  assert(e.undo());
  assert.equal(e.picker?.anchor, 'c');
  assert.equal(e.picker?.changed, '');
});

test('catalog adds an unconfigured type and toggles the same instance without duplicating it', () => {
  for (const scope of ['main', 'subagent'] as const) {
    const opening = draft(), e = editor(opening);
    e.openPicker(scope);
    e.filter(scope, 'effort');
    assert.equal(e.pickerAction(scope), 'add');
    e.activatePicker(scope);
    const added = e.typeStates(scope).get('effort')!.firstId;
    const afterAdd = copyDraft(e.draft);
    assert.equal(e.picker?.notice?.key, 'composition.picker_added');
    assert.equal(e.pickerAction(scope), 'disable');
    assert.equal(e.history.undo.length, 1);

    e.activatePicker(scope);
    const disabled = copyDraft(afterAdd);
    nodes(disabled, scope).find(instance => instance.id === added)!.enabled = false;
    assert.deepEqual(e.draft, disabled);
    assert.equal(e.picker?.notice?.key, 'composition.picker_disabled');
    assert.equal(e.pickerAction(scope), 'enable');
    assert.equal(e.history.undo.length, 2);
    e.activatePicker(scope);
    assert.deepEqual(e.draft, afterAdd);
    assert.equal(e.picker?.notice?.key, 'composition.picker_enabled');
    assert.equal(e.history.undo.length, 3);
    assert.equal(e.listContext(scope).selected, 'effort');
    assert.equal(e.listContext(scope).search, 'effort');

    e.closePicker();
    assert.equal(e.selected[scope], added);
    assert(e.undo());
    assert.deepEqual(e.draft, disabled);
    assert(e.undo());
    assert.deepEqual(e.draft, afterAdd);
    assert(e.undo());
    assert.deepEqual(e.draft, opening);
  }
});

test('catalog toggles an existing single instance while preserving structure, source references and its save target', () => {
  const opening = grouped(), original = opening.display.instances[0]!;
  original.type_id = 'external-value';
  original.enabled = false;
  original.options.label = 'Local metric';
  original.source = { binding: 'local-binding', hint: 'Local data' };
  const e = editor(opening);
  const target: ConfigTarget = { kind: 'profile', id: 'named' };
  e.baseline.configuration = { target, profile_id: target.id, profile_name: 'Named', project_root: null, reason: 'profile', shared_projects: [] };
  e.openPicker('main');
  e.filter('main', original.type_id);
  assert.equal(e.pickerAction('main'), 'enable');
  e.activatePicker('main');
  const expected = copyDraft(opening);
  expected.display.instances[0]!.enabled = true;
  assert.deepEqual(e.draft, expected);
  assert.deepEqual(draftBindings(e), ['local-binding']);
  assert.equal(e.changeReview, null);
  assert.equal(e.history.undo.length, 1);

  const submitted = e.beginSave();
  assert.deepEqual(submitted.target, target);
  assert.deepEqual(submitted.draft, expected);
  e.activatePicker('main');
  assert.equal(e.picker?.notice?.key, 'editor.save_locked');
  assert.deepEqual(e.draft, expected);
  assert.equal(e.history.undo.length, 1);
  e.saveFailed('configuration_conflict');
  e.activatePicker('main');
  assert.deepEqual(e.draft, opening);
  assert.equal(e.modified, false);
  assert.equal(e.history.undo.length, 2);
});

test('catalog requires explicit instance selection when a type has multiple copies', () => {
  for (const scope of ['main', 'subagent'] as const) {
    const other = scope === 'main' ? 'subagent' : 'main';
    const opening = draft(), instances = nodes(opening, scope);
    instances.push(
      { id: 'saved-label', type_id: 'effort', enabled: false, text: null, options: { ...defaultItem(), label: 'Keep this label' } },
      { id: 'saved-second', type_id: 'effort', enabled: false, text: null, options: defaultItem() },
    );
    nodes(opening, other).push({ ...instances.at(-1)!, enabled: true });
    const e = editor(opening);
    e.chooseCategory(scope, 'model');
    e.filter(scope, 'effort');
    const configured = e.listContext(scope);
    const instanceSelection = () => e.picker?.instances;
    e.openPicker(scope);
    assert.equal(e.pickerAction(scope), 'choose-instance');
    assert.deepEqual(e.typeStates(scope).get('effort'), { count: 2, enabled: false, enabledCount: 0, firstId: 'saved-label' });
    e.activatePicker(other);
    assert.equal(instanceSelection(), null);
    e.activatePicker(scope);
    assert.deepEqual(instanceSelection(), { typeId: 'effort', selectedId: '' });
    assert.deepEqual(e.pickerInstances(scope).map(instance => instance.id), ['saved-label', 'saved-second']);
    assert.deepEqual(e.pickerInstances(other), []);
    assert.equal(e.pickerAction(scope), null);
    e.activatePicker(scope);
    e.selectPickerInstance(other, 'saved-second');
    e.selectPickerInstance(scope, instances[0]!.id);
    e.activatePicker(scope);
    assert.deepEqual(e.draft, opening);
    assert.equal(e.history.undo.length, 0);

    e.closePicker();
    assert.equal(instanceSelection(), null);
    assert.equal(e.listContext(scope).selected, 'effort');
    assert.equal(e.listContext(scope).search, configured.search);
    assert.equal(e.listContext(scope).category, configured.category);
    assert.equal(e.pickerAction(scope), 'choose-instance');
    e.activatePicker(scope);
    e.selectPickerInstance(scope, 'saved-second');
    assert.equal(e.pickerAction(scope), 'enable');
    e.activatePicker(scope);

    const expected = copyDraft(opening);
    nodes(expected, scope).find(instance => instance.id === 'saved-second')!.enabled = true;
    assert.deepEqual(e.draft, expected);
    assert.equal(e.picker?.notice?.key, 'composition.picker_enabled');
    assert.equal(e.history.undo.length, 1);
    assert.equal(instanceSelection()?.selectedId, 'saved-second');
    assert.deepEqual(e.typeStates(scope).get('effort'), { count: 2, enabled: true, enabledCount: 1, firstId: 'saved-label' });
    assert.equal(e.pickerAction(scope), 'disable');
    assert(e.undo());
    assert.deepEqual(e.draft, opening);
    assert.equal(instanceSelection()?.selectedId, 'saved-second');
    assert.equal(e.pickerAction(scope), 'enable');
    const currentNotice = () => e.picker?.notice;
    assert.equal(currentNotice(), null);
    assert(e.undo(true));
    assert.deepEqual(e.draft, expected);
    assert.equal(instanceSelection()?.selectedId, 'saved-second');
    e.activatePicker(scope);
    assert.deepEqual(e.draft, opening);
    assert.equal(e.picker?.notice?.key, 'composition.picker_disabled');
    assert.equal(e.history.undo.length, 2);

    e.selectPickerInstance(scope, 'saved-label');
    e.activatePicker(scope);
    e.selectPickerInstance(scope, 'saved-second');
    e.activatePicker(scope);
    assert.equal(e.typeStates(scope).get('effort')!.enabledCount, 2);
    assert.equal(e.history.undo.length, 4);
    e.closePicker();
    assert.equal(e.pickerAction(scope), 'choose-instance');
    e.closePicker();
    assert.equal(e.picker, null);
    assert.deepEqual(e.listContext(scope), { ...configured, selected: 'saved-second' });
  }
});

test('catalog history returns from an instance list when undo removes a copy', () => {
  const e = editor();
  const original = e.selected.main;
  const typeId = e.instance('main', original)!.type_id;
  assert(e.instanceAction('main', 'copy'));
  const copy = e.selected.main;
  e.openPicker('main');
  e.filter('main', typeId);
  e.activatePicker('main');
  e.selectPickerInstance('main', copy);
  assert(e.undo());
  assert.equal(e.picker?.instances, null);
  assert.equal(e.picker?.selected, typeId);
  assert.equal(e.picker?.anchor, original);
  assert.equal(e.pickerAction('main'), 'disable');
  assert(e.undo(true));
  assert.equal(e.picker?.anchor, copy);
  assert.equal(e.picker?.instances, null);
  assert.equal(e.pickerAction('main'), 'choose-instance');
});

test('catalog instance navigation selects a row explicitly and pages by the visible capacity', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  for (const key of ['up', 'down', 'home', 'pageup', 'pagedown'])
    assert.equal(listSelection(ids, '', 2, key), 'a');
  assert.equal(listSelection(ids, '', 2, 'end'), 'e');
  assert.equal(listSelection(ids, '', 2, 'return'), '');
  assert.equal(listSelection(ids, 'b', 2, 'pagedown'), 'd');
  assert.equal(listSelection(ids, 'd', 2, 'pageup'), 'b');
  assert.equal(listSelection(ids, 'd', 2, 'down'), 'e');
  assert.equal(listSelection(ids, 'e', 2, 'down'), 'e');
  assert.equal(listSelection([], '', 2, 'pagedown'), '');
});

test('a catalog spacer refusal or cancelled repair preserves the draft and the insertion anchor', () => {
  const opening = draft();
  opening.display.instances = ['a', 'b', 'c', 'd'].map(id =>
    ({ id, type_id: 'model', enabled: true, text: null, options: defaultItem() }));
  const auto = editor(opening);
  auto.openPicker('main');
  auto.filter('main', 'spacer');
  auto.activatePicker('main');
  assert.equal(auto.picker?.notice?.key, 'composition.invalid');
  assert.deepEqual(auto.draft, opening);
  assert.equal(auto.history.undo.length, 0);
  assert.equal(auto.picker?.anchor, 'a');

  opening.display.layout = {
    mode: 'explicit', rows: [['a', 'b'], ['c', 'd']],
    alignments: [{ id: 'table', columns: [[{ kind: 'instance', id: 'b' }, { kind: 'instance', id: 'd' }]] }],
  };
  const e = editor(opening);
  e.openPicker('main');
  e.filter('main', 'spacer');
  e.activatePicker('main');
  assert.equal(e.changeReview?.kind, 'structure');
  const pending = e.structureProposal;
  e.activatePicker('main');
  assert.equal(e.structureProposal, pending);
  assert.deepEqual(e.draft, opening);
  changesKey(e, { key: 'g', ctrl: true }, 'en', 80, 18);
  assert.equal(e.changeReview, null);
  assert.equal(e.structureProposal, null);
  assert.equal(e.history.undo.length, 0);
  assert.equal(e.picker?.anchor, 'a');

  e.activatePicker('main');
  assert(e.acceptProposal());
  const spacer = e.picker!.anchor;
  assert.deepEqual(e.draft.display.layout.rows, [['a', spacer, 'b'], ['c', 'd']]);
  assert.deepEqual(e.draft.display.layout.alignments, []);
  assert.equal(e.picker?.notice?.key, 'composition.picker_added');
  e.filter('main', 'text');
  e.activatePicker('main');
  assert.deepEqual(e.order.main, ['a', spacer, e.picker!.anchor, 'b', 'c', 'd']);
  assert.equal(e.history.undo.length, 2);
});
test('style reuse changes only selected compatible visual fields, including inheritance and independent scope',()=>{
  const base=draft(),incoming=copyDraft(base),destination=base.display.instances[0]!,origin=incoming.display.instances[0]!;
  destination.options.priority=99;destination.options.max_width=12;destination.source={binding:'local',hint:'local'};
  origin.options.foreground='#123456';origin.options.foreground_gradient=['#123456','#abcdef'];origin.options.label='中文 👩‍💻';origin.options.formatting.model_name='short';
  let serial=0;const result=reuseDraft(base,incoming,{kind:'style',scope:'main',from_scope:'main',from_id:origin.id,to_ids:[destination.id],fields:['foreground','foreground_gradient','label','formatting.model_name']},()=>String(++serial),ITEMS);
  const expected=copyDraft(base);Object.assign(expected.display.instances[0]!.options,{foreground:origin.options.foreground,foreground_gradient:origin.options.foreground_gradient,label:origin.options.label,formatting:{...destination.options.formatting,model_name:'short'}});
  assert.deepEqual(result.draft,expected);assert.equal(base.display.instances[0]!.options.foreground,null);
  assert.throws(()=>reuseDraft(base,incoming,{kind:'style',scope:'main',from_scope:'main',from_id:origin.id,to_ids:[destination.id],fields:['priority']},()=>'',ITEMS));
});
test('group reuse resolves outside references explicitly, maps all identities and clears imported bindings',()=>{
  const incoming=grouped(),base=draft();incoming.display.instances[0]!.type_id='external-value';incoming.display.instances[0]!.source={binding:'foreign',hint:'queue'};
  const request={kind:'groups' as const,scope:'main' as const,group_ids:['g1'],references:'review' as 'review'|'expand'|'exclude',explicit:false};let serial=0;const next=()=>`new-${++serial}`;
  const blocked=reuseDraft(base,incoming,request,next,ITEMS);assert(blocked.dependencies.includes('group:g2'));assert(blocked.blocked.includes('reuse.references'));assert.deepEqual(blocked.draft,base);
  const needsRows=reuseDraft(base,incoming,{...request,references:'expand'},next,ITEMS);assert(needsRows.blocked.includes('reuse.explicit'));
  const expanded=reuseDraft(base,incoming,{...request,references:'expand',explicit:true},next,ITEMS);
  assert.deepEqual(expanded.blocked,[]);assert.equal(expanded.draft.display.groups.length,2);assert.equal(expanded.draft.display.layout.rows.length,3);assert.equal(expanded.draft.display.layout.alignments!.length,1);
  assert.deepEqual(expanded.draft.display.layout.rows[0],base.display.instances.map(n=>n.id));assert.equal(expanded.unresolved.length,1);assert.equal(expanded.draft.display.instances.find(n=>n.id===expanded.mappings.instances.a)!.source!.binding,null);
  const excluded=reuseDraft(base,incoming,{...request,references:'exclude'},next,ITEMS);assert.deepEqual(excluded.blocked,[]);assert.equal(excluded.draft.display.layout.mode,'auto');assert.equal(excluded.draft.display.groups.length,1);assert(!excluded.draft.display.layout.alignments?.length);
});
test('conflict review preserves draft, exports it and rejects changed targets or another concurrent revision',async()=>{
  const e=editor(),d=copyDraft(e.draft);d.display.theme='light';e.commitDraft(d);const current=read(draft(),'1'.repeat(64));current.draft.display.palette='ansi';
  let exported:Draft|undefined;const backend={request<O extends Operation>(operation:O,payload?:unknown):ResultFor<O>{if(operation==='read')return current as ResultFor<O>;if(operation==='export'){exported=(payload as {draft:Draft}).draft;return {path:'draft.json'} as ResultFor<O>;}throw new Error(operation);}};
  openChanges(e);e.changeReview!.effect='read';await performChanges(e,backend);assert.equal(e.baseline.revision,'0'.repeat(64));assert.deepEqual(e.draft,d);
  changesKey(e,{key:'e'},'en',80,18);e.changeReview!.effect='export';await performChanges(e,backend);assert.deepEqual(exported,d);
  changesKey(e,{key:'k'},'en',80,18);assert.equal(e.baseline.revision,current.revision);assert.deepEqual(e.draft,d);assert.equal(e.history.undo.length,1);
  openChanges(e);e.changeReview!.current={...current,installation:{main:{state:'foreign'}}};changesKey(e,{key:'k'},'en',80,18);assert(e.changeReview);assert.equal(e.baseline.revision,current.revision);
  changesKey(e,{key:'l'},'en',80,18);assert(e.changeReview!.confirm);changesKey(e,{key:'escape'},'en',80,18);assert.deepEqual(e.draft,d);
});

test('a narrow history comparison keeps its direction and active actions while showing the overwrite', async () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const e = editor();
    const current = read(copyDraft(e.draft), '2'.repeat(64));
    current.draft.host.padding = 7;
    e.shortcuts.snapshot.bindings = { 'compare-saved': 'B' };
    e.toggle('main', e.selected.main);
    const draftBefore = copyDraft(e.draft);
    let reads = 0;
    const backend = { request<O extends Operation>(operation: O): ResultFor<O> {
      assert.equal(operation, 'read');
      reads++;
      return current as ResultFor<O>;
    } };
    const press = (key: string, ctrl = false) => changesKey(e, { key, ctrl }, language, 32, 7);
    const visible = () => changesView(e, language, 32, 7).map(row => row.text).join('\n');
    openSaveConflict(e);
    await performChanges(e, backend);
    assert.equal(reads, 1);
    assert(visible().includes(t('history.comparison.1', language)));
    assert(visible().includes(t('history.action', language, { key: 'B', label: t('history.compare', language) })));
    assert(visible().includes(t('history.action', language, { key: 'K', label: t('history.adopt', language) })));
    press('l');
    assert(e.changeReview!.confirm);
    press('g', true);
    assert(!e.changeReview!.confirm);
    assert.equal(press('b'), 'changes');
    await performChanges(e, backend);
    assert.equal(reads, 2);
    press('tab');
    press('down');
    press('return');
    const details = [visible()];
    for (let step = 0; step < 8; step++) {
      press('pagedown');
      const text = visible();
      assert(text.includes(t('history.comparison.2', language)));
      details.push(text);
    }
    assert(details.join('\n').includes(t('review.before', language, { value: '7' })));
    assert(details.join('\n').includes(t('review.after', language, { value: '0' })));
    assert.equal(press('k'), 'adopted');
    assert.equal(reads, 2);
    assert.equal(e.baseline.revision, current.revision);
    assert.equal(e.history.undo.length, 1);
    assert.deepEqual(e.draft, draftBefore);
    assert.equal(reviewedSaveNotice(e, language), t('history.adopted_pending', language));
    openChanges(e);
    assert(visible().includes(t('history.comparison.2', language)));
    assert.equal(e.beginSave().revision, current.revision);
    assert.equal(reviewedSaveNotice(e, language), '');
  }
});

test('equivalent display cannot adopt a changed project target or clear an unknown write', async () => {
  const target = { kind: 'project', path: '/work/project' } as const;
  const configuration = { target, profile_id: 'a', profile_name: 'Scheme A', project_root: '/work', reason: 'profile', shared_projects: ['/work'] } as const;
  for (const unknown of [false, true]) {
    const e = editor();
    e.baseline.configuration = { ...configuration, shared_projects: ['/work'] };
    e.toggle('main', e.selected.main);
    const initial = copyDraft(e.draft);
    const current = { ...e.baseline, revision: '1'.repeat(64), configuration: { ...e.baseline.configuration, profile_id: 'b', profile_name: 'Scheme B' } };
    if (unknown) { e.beginSave(); e.saveFailed('io_error'); }
    openSaveConflict(e);
    await performChanges(e, { request<O extends Operation>(operation: O): ResultFor<O> {
      assert.equal(operation, 'read');
      return current as ResultFor<O>;
    } });
    for (const language of ['en', 'zh-CN'] as const) {
      assert.equal(messageOrigin('history.values_equal', language), language);
      const screen = () => changesView(e, language, 32, 7).map(row => row.text).join('\n');
      const compared = screen();
      assert(compared.includes(t('history.comparison.1', language)));
      assert(compared.includes(t('history.values_equal', language)));
      assert(!compared.includes(t('review.empty', language)));
      assert(!compared.includes(t('history.action', language, { key: 'K', label: t('history.adopt', language) })));
      changesKey(e, { key: 'tab' }, language, 32, 7);
      assert(screen().includes(t('history.comparison.2', language)));
      assert(!screen().includes(t('history.values_equal', language)));
      changesKey(e, { key: 'tab' }, language, 32, 7);
      changesKey(e, { key: 'tab' }, language, 32, 7);
    }
    assert.equal(changesKey(e, { key: 'k' }, 'en', 32, 7), null);
    assert.deepEqual(e.draft, initial);
    assert.equal(e.baseline.configuration?.profile_id, 'a');
    assert.equal(changesKey(e, { key: 'q' }, 'en', 32, 7), unknown ? null : 'target-changed');
    if (unknown) { assert.equal(e.saveState, 'unknown'); assert(e.pendingSave); }
    else {
      assert.equal(e.profileDecision?.kind, 'project-changed');
      assert.throws(() => e.beginSave(), BackendError);
    }
  }
});

test('adopting an already matching draft requires no save and preserves history', async () => {
  const e = editor();
  e.toggle('main', e.selected.main);
  const current = read(copyDraft(e.draft), '1'.repeat(64));
  openSaveConflict(e);
  await performChanges(e, { request<O extends Operation>(operation: O): ResultFor<O> {
    assert.equal(operation, 'read');
    return current as ResultFor<O>;
  } });
  assert.equal(changesKey(e, { key: 'k' }, 'en', 64, 12), 'adopted');
  assert.equal(reviewedSaveNotice(e, 'en'), t('history.adopted_equal', 'en'));
  assert.equal(e.baseline.revision, current.revision);
  assert.equal(e.history.undo.length, 1);
  assert.equal(e.modified, false);
});

test('a display reload finding a new project target retains the original draft', async () => {
  const e = editor(), target = { kind: 'project', path: '/work' } as const;
  e.baseline.configuration = { target, profile_id: 'a', profile_name: 'Scheme A', project_root: '/work', reason: 'profile', shared_projects: ['/work'] };
  e.toggle('main', e.selected.main);
  const draftBefore = copyDraft(e.draft);
  const current = { ...e.baseline, revision: '1'.repeat(64), configuration: { ...e.baseline.configuration, profile_id: 'b', profile_name: 'Scheme B' } };
  openChanges(e);
  assert.equal(changesKey(e, { key: 'l' }, 'en', 64, 12), null);
  assert.equal(changesKey(e, { key: 'return' }, 'en', 64, 12), 'changes');
  assert.equal(await performChanges(e, { request<O extends Operation>(operation: O, payload?: unknown): ResultFor<O> {
    assert.equal(operation, 'read');
    assert.deepEqual(payload, { target });
    return current as ResultFor<O>;
  } }), 'target-changed');
  assert.equal(e.profileDecision?.kind, 'project-changed');
  assert.deepEqual(e.draft, draftBefore);
});
test('rebinding filters source type and scope without enabling sources',()=>{
  const node={id:'x',type_id:'github-ci',enabled:true,text:null,options:defaultItem()};const source={kind:'github',scope:{project:'/p',session:null,agent:null},enabled:false} as SourceDefinition;
  assert(compatibleSource(node,source,{project:'/p',session:null,agent:null,branch:null,head:null}));assert(!source.enabled);
  assert(!compatibleSource(node,source,{project:'/other',session:null,agent:null,branch:null,head:null}));assert(!compatibleSource({...node,type_id:'external-value'},source,null));
});

test('review presentation preserves long export/path input state and scroll snapshots',()=>{
  const e=editor();openChanges(e);e.changeReview!.input=textInput('/'+('界'.repeat(512))+'/draft.json');
  const before=JSON.stringify(e.changeReview);for(const width of [32,196])changesView(e,'en',width,12);assert.equal(JSON.stringify(e.changeReview),before);
  e.changeReview=null;openReuse(e,'style');e.reuse!.page='path';e.reuse!.input=textInput('/'+('界'.repeat(512))+'/source.json');
  const snapshot=JSON.stringify(e.reuse);for(const width of [32,196])reuseView(e,'en',width,12);assert.equal(JSON.stringify(e.reuse),snapshot);
});

test('path failures stay beside the correct editable value and only a new file completes draft export', async () => {
  const e = editor();
  const dirty = copyDraft(e.draft);
  dirty.host.padding = 9;
  e.commitDraft(dirty);
  const before = JSON.stringify(e.draft), history = JSON.stringify(e.history);
  const submitted: unknown[] = [];
  const exports = { request<O extends Operation>(operation: O, payload: unknown): ResultFor<O> {
    assert.equal(operation, 'export');
    submitted.push(payload);
    if (submitted.length === 1) throw new BackendError('io_error', '[Errno 17] File exists: ./draft.json');
    return { path: './fresh.json' } as ResultFor<O>;
  } };
  openChanges(e);
  changesKey(e, { key: 'e' }, 'zh-CN', 32, 5);
  const first = { ...e.changeReview!.input! };
  assert.equal(changesKey(e, { key: 'return' }, 'zh-CN', 32, 5), 'changes');
  await performChanges(e, exports);
  assert.deepEqual(e.changeReview!.input, first);
  assert(changesView(e, 'zh-CN', 32, 5).some(row => row.text === t('history.file_exists', 'zh-CN')));
  for (const key of [{ key: 'u', ctrl: true }, { key: './fresh.json', paste: true }, { key: 'return' }]) changesKey(e, key, 'zh-CN', 32, 5);
  await performChanges(e, exports);
  assert.equal(e.changeReview!.input, null);
  assert.equal(e.changeReview!.message?.key, 'history.exported');
  assert.deepEqual(submitted.map(value => (value as { overwrite: boolean }).overwrite), [false, false]);
  e.changeReview = null;

  openReuse(e, 'style');
  for (const key of ['down', 'return', 'return']) reuseKey(e, { key }, 'en', 32, 5);
  const path = { ...e.reuse!.input }, reason = 'Long file failure ' + 'context '.repeat(16) + 'precise cause';
  await performReuse(e, { request() { throw new Error(reason); } });
  assert.deepEqual(e.reuse!.input, path);
  assert(reuseView(e, 'en', 32, 5).some(row => row.text.includes('complete the action')));
  for (let i = 0; i < 20; i++) reuseKey(e, { key: 'pagedown' }, 'en', 32, 5);
  assert(reuseView(e, 'en', 32, 5).map(row => row.text).join(' ').includes('precise cause'));
  const bottom = e.reuse!.scroll;
  reuseKey(e, { key: 'pageup' }, 'en', 32, 5);
  assert(e.reuse!.scroll < bottom);
  reuseKey(e, { key: 'g', ctrl: true }, 'en', 32, 5);
  assert.equal(e.reuse, null);
  assert.equal(JSON.stringify(e.draft), before);
  assert.equal(JSON.stringify(e.history), history);
});

test('history review undo and redo refresh the comparison and retain unresolved-save protection',()=>{
  const e=editor(),base=copyDraft(e.draft),changed=copyDraft(base);changed.host.padding=7;e.commitDraft(changed);openChanges(e);
  changesKey(e,{key:'u'},'en',32,12);assert.deepEqual(e.draft,base);assert(e.changeReview);assert.equal(e.changeReview.review.result.changes.length,0);
  changesKey(e,{key:'r'},'en',32,12);assert.deepEqual(e.draft,changed);assert(e.changeReview!.review.result.changes.length>0);
  e.beginSave();e.saveFailed('io_error');openChanges(e);const before=JSON.stringify(e.history);
  changesKey(e,{key:'u'},'en',32,12);assert.deepEqual(e.draft,changed);assert.equal(JSON.stringify(e.history),before);
});

test('style review omits group policies and retains its differences when Tab is pressed in all six languages',()=>{
  for(const language of LANGUAGES){
    const e=editor();openReuse(e,'style');e.reuse!.incoming.display.instances[0]!.options.label='Copied';
    for(const key of ['return','down','return','end','return'])reuseKey(e,{key},language,72,16);
    assert.equal(e.reuse!.page,'review');assert.equal(e.reuse!.details,false);
    const rows=reuseView(e,language,120,18).map(r=>r.text).join('\n');
    assert(!rows.includes(t('reuse.references',language)));assert(!rows.includes(t('reuse.layout',language)));
    assert(reuseView(e,language,32,4).some(row=>row.selected),'Minimum Native body must expose a difference row');
    reuseKey(e,{key:'tab'},language,72,16);assert.equal(e.reuse!.details,false);
    assert(e.reuse!.review!.result.changes.length>0);assert.equal(e.history.undo.length,0);
  }
});

test('narrow group review pages retain visible policy decisions, mappings and semantic differences',()=>{
  const e=editor(grouped());openReuse(e,'groups');
  for(const key of ['return','down',' ','end','return','x'])reuseKey(e,{key},'en',32,4);
  assert.equal(e.reuse!.page,'review');assert.deepEqual(e.reuse!.result!.blocked,[]);
  assert(reuseView(e,'en',32,4).some(row=>row.selected));
  reuseKey(e,{key:'tab'},'en',32,4);
  assert(reuseView(e,'en',32,4).some(row=>row.text.includes('Expand dependencies')));
  reuseKey(e,{key:'down'},'en',32,4);assert(reuseView(e,'en',32,4).some(row=>row.text.startsWith(t('values.off','en')+':')));
  reuseKey(e,{key:'end'},'en',32,4);assert(reuseView(e,'en',32,4).some(row=>row.text.includes('alignments:')));
});

test('self reuse retains the existing draft and gives the actual return and save sequence only when pending', () => {
  for (const language of ['en', 'zh-CN'] as const) for (const dirty of [false, true]) {
    const e = editor();
    if (dirty) {
      const change = copyDraft(e.draft); change.host.padding = 7;
      e.commitDraft(change);
    }
    const before = copyDraft(e.draft), generation = e.mutationGeneration;
    e.shortcuts.snapshot.bindings = { 'close-reuse': 'J', save: 'Z' };
    openReuse(e, 'style');
    const send = (key: string) => reuseKey(e, { key }, language, 64, 10);
    for (const key of ['return', 'down', 'return', 'end', 'return']) send(key);
    assert.equal(e.reuse!.result!.changes.length, 0);
    send('a');
    const text = reuseView(e, language, 64, 10, 'Z').map(row => row.text).join('\n');
    assert(text.includes(t(dirty ? 'reuse.same_pending' : 'reuse.same', language)));
    assert.equal(text.includes(t('reuse.return_save', language, { close: 'J', save: 'Z', page: t('native.tabs.main', language) })), dirty);
    assert.equal(e.mutationGeneration, generation);
    assert.equal(e.modified, dirty);
    assert.deepEqual(e.draft, before);
    send('z'); assert.equal(e.reuse?.page, 'complete');
    send('j'); assert.equal(e.reuse, null);
  }
});

test('empty reuse libraries and groups show a return or scope action without a false review choice', async () => {
  const e = editor();
  openReuse(e, 'groups');
  const send = (key: string) => reuseKey(e, { key }, 'en', 64, 12);
  send('end'); assert.equal(send('return'), 'reuse');
  const library: ProfilesResult = { version: 1, profiles: [], bindings: [], revision: '1'.repeat(64) };
  await performReuse(e, { request<O extends Operation>(operation: O): ResultFor<O> {
    assert.equal(operation, 'profiles_read'); return library as ResultFor<O>;
  } });
  assert(reuseView(e, 'en', 64, 12).some(row => row.text === t('reuse.empty_library', 'en')));
  send('return'); assert.equal(e.reuse!.page, 'profiles');
  send('backspace'); send('return');
  const choices = reuseView(e, 'en', 64, 12).map(row => row.text);
  assert(choices.includes(t('reuse.empty_groups', 'en')));
  assert(!choices.some(line => line.includes(t('reuse.review', 'en'))));
  send('return'); assert.equal(e.reuse!.scope, 'subagent');
});
