import type { Draft, GroupDraft, InstanceDraft, ProfilesResult, ReuseRequest, ReuseReviewResult, Scope } from '../contracts/ui.js';
import type { Editor } from './draft.js';
import type { ShortcutContext } from './shortcut-map.js';
import type { ReviewBackend } from './change-review.js';
import { targetIdentity } from './change-review.js';
import { clipEditorLine, hintLine, prependLine, wrapEditorLine, type EditorLine } from './hints.js';
import { clone } from './history.js';
import { STYLE_FIELDS, styleFields, reuseDraft } from './reuse.js';
import { createReview, fileDisplayName, navigateReview, reviewRows, type ReviewRow, type ReviewState } from './import-review.js';
import { compactInstanceName, instanceName, newInstance } from './instances.js';
import { openSources } from './source-manager.js';
import { fileActionFailure } from './backend.js';
import { inputKey, pathInputWindow, textInput, type TextInput, type TextKey } from './text-input.js';
import { text, t, renderMessage, type Language, type LocalizedText } from '../i18n/messages.js';
import { itemDetailWindow } from './item-detail.js';

type ReuseOrigin = { kind: 'current' } | { kind: 'scheme'; name: string } |
  { kind: 'portable' | 'profile_file'; path: string; name?: string };

export interface ReuseManager {
  kind: 'style' | 'groups'; page: 'source' | 'path' | 'profiles' | 'select' | 'fields' | 'review' | 'complete';
  generation: number; target: string; scope: Scope; fromScope: Scope; destination: string; incoming: Draft; local: boolean;
  from: string; groups: string[]; fields: string[]; references: 'review' | 'expand' | 'exclude'; explicit: boolean;
  cursor: number; scroll: number; details: boolean; input: TextInput; profileFile: boolean; library: ProfilesResult | null;
  result: ReuseReviewResult | null; review: ReviewState | null; message: LocalizedText | null; effect: 'file' | 'profiles' | null;
  origin: ReuseOrigin; changed?: boolean;
}
export function openReuse(e: Editor, kind: ReuseManager['kind']): void {
  const scope = e.detail?.scope ?? (e.page === 'subagents' ? 'subagent' : 'main');
  e.reuse = { kind, page: 'source', generation: e.mutationGeneration, target: targetIdentity(e.baseline), scope, fromScope: scope, destination: e.detail?.id ?? e.selected[scope],
    incoming: clone(e.draft), local: true, from: '', groups: [], fields: [], references: 'review', explicit: false, cursor: 0, scroll: 0, details: false,
    input: textInput('statusline.json'), profileFile: false, library: null, result: null, review: null, message: null, effect: null,
    origin: { kind: 'current' } };
}
function source(e: Editor) { const m=e.reuse!; return m.fromScope === 'main' ? m.incoming.display : m.incoming.display.subagents; }
function request(m: ReuseManager): ReuseRequest {
  return m.kind === 'style' ? { kind:'style',scope:m.scope,from_scope:m.fromScope,from_id:m.from,to_ids:[m.destination],fields:[...m.fields] }
    : {kind:'groups',scope:m.scope,group_ids:[...m.groups],references:m.references,explicit:m.explicit};
}
function refresh(e: Editor): void {
  const m=e.reuse!;
  try {
    m.result = reuseDraft(e.draft,m.incoming,request(m),()=>newInstance('text',[]).id,e.description.catalog,m.local);
    m.review = createReview(m.result); m.details = m.result.blocked.length > 0; m.scroll=0; m.message = m.result.blocked.length ? text(m.result.blocked[0]!) : null;
  } catch (error) { m.result=null;m.review=null;m.message=text(error instanceof Error && error.message==='reuse.incompatible'?'reuse.incompatible':'reuse.invalid'); }
}
function sourceSelection(e: Editor) {
  const selected = source(e);
  return e.reuse!.kind === 'style' ? selected.instances.filter(node => node.type_id !== 'spacer') : selected.groups;
}

function sourceInstance(e: Editor, node: InstanceDraft, language: Language, width?: number): string {
  const name = instanceName(e.reuse!.fromScope, node, language);
  const peers = source(e).instances.filter(peer => peer.type_id === node.type_id);
  const ordinal = peers.length > 1 ? peers.indexOf(node) + 1 : undefined;
  return width === undefined ? name + (ordinal ? ` (${ordinal})` : '') : compactInstanceName(name, ordinal, width);
}

function sourceGroup(e: Editor, group: GroupDraft, language: Language, width?: number): string {
  const nodes = source(e).instances;
  const primary = nodes.find(node => node.id === group.primary_id);
  const primaryName = primary ? sourceInstance(e, primary, language, width) : group.id;
  return t('reuse.group_name', language, { name: primaryName, count: group.member_ids.length });
}

function reuseContext(e: Editor, language: Language, includeDetails = false): EditorLine[] {
  const m = e.reuse!;
  const sourceScope = t('preview.scope.' + m.fromScope, language);
  const destinationScope = t('preview.scope.' + m.scope, language);
  const origin = m.origin.kind === 'current' ? t('reuse.current', language)
    : m.origin.kind === 'scheme' ? t('reuse.scheme', language, { name: m.origin.name })
    : t(m.origin.name ? 'reuse.profile_from_file' : 'reuse.file_source', language, { name: m.origin.name, file: fileDisplayName(m.origin.path) });
  const selected = source(e).instances.find(node => node.id === m.from);
  const originName = m.kind === 'style' && selected ? sourceInstance(e, selected, language) + ' · ' + origin : origin;
  const target = m.kind === 'style' ? e.instanceLabel(m.scope, m.destination, language)
    : e.baseline.configuration?.profile_name ?? t('profiles.user', language);
  const lines = [
    { text: t('reuse.target_label', language, { scope: destinationScope, name: target }) },
    ...(m.page !== 'source' && m.page !== 'profiles' ? [{ text: t('reuse.source_label', language, { scope: sourceScope, name: originName }) }] : []),
  ];
  if (!includeDetails) return lines;
  if ('path' in m.origin) lines.push({ text: t('review.file_path', language, { path: m.origin.path }) });
  if (m.kind === 'style' && m.from) lines.push({ text: t('reuse.instance_ids', language, { source: m.from, target: m.destination }) });
  if (m.kind === 'groups') for (const group of source(e).groups.filter(group => m.groups.includes(group.id))) {
    lines.push({ text: sourceGroup(e, group, language) });
    for (const id of group.member_ids) {
      const member = source(e).instances.find(node => node.id === id);
      if (member) lines.push({ text: sourceInstance(e, member, language) });
    }
  }
  return lines;
}

function rows(e: Editor, language: Language, width: number): (string | EditorLine)[] {
  const m=e.reuse!,tr=(key:string)=>t('reuse.'+key,language);
  if(m.page==='source')return ['current','portable','profile_file','profiles'].map(tr);
  if(m.page==='profiles')return m.library?.profiles.map(p=>p.name)??[];
  if(m.page==='select'){
    const values = m.kind === 'style' ? source(e).instances.filter(node => node.type_id !== 'spacer')
      .map(node => sourceInstance(e, node, language, width - 2))
      : source(e).groups.map(group => `[${m.groups.includes(group.id) ? 'x' : ' '}] ${sourceGroup(e, group, language, width - 16)}`);
    return [t('reuse.switch_scope', language, { scope: t('preview.scope.' + m.fromScope, language) }), ...values,
      ...(m.kind === 'groups' && m.groups.length ? [tr('review')] : [])];
  }
  if(m.page==='fields'){
    const origin=source(e).instances.find(n=>n.id===m.from),destination=e.instance(m.scope,m.destination);
    const available=origin&&destination?styleFields(origin,m.fromScope,e.description.catalog).filter(f=>styleFields(destination,m.scope,e.description.catalog).includes(f)):[];
    return [...STYLE_FIELDS.map(f=>`[${m.fields.includes(f)?'x':' '}] ${t('reuse.field.'+f,language)}${available.includes(f)?'':' · '+tr('unsupported')}`),tr('review')];
  }
  return [];
}
export function reuseShortcutContext(m: ReuseManager): ShortcutContext {
  if (m.page === 'complete') return 'reuse-complete';
  if (m.page === 'review') return m.kind === 'groups' ? 'reuse-groups' : 'reuse-review';
  return 'reuse';
}

export function reuseKey(e: Editor,event:TextKey,language:Language,width:number,height:number):'reuse'|'sources'|null {
  const m=e.reuse!,key=event.key==='enter'?'return':event.key;
  if(event.overflow)return null;
  if(!event.text&&!event.paste&&(key==='escape'||event.ctrl&&key.toLowerCase()==='g')){e.reuse=null;return null;}
  if(m.page==='path'){
    const command = !event.ctrl && !event.meta && !event.text && !event.paste;
    if (command && key === 'return') {
      if (m.input.value.trim()) { m.effect = 'file'; return 'reuse'; }
      m.message = text('ui.forms.enter_a_file_path'); m.scroll = 0;
    } else if (command && (key === 'pageup' || key === 'pagedown')) {
      m.scroll = reusePathPage(m, language, width, height, key).start;
    } else {
      const edited = inputKey(m.input.value, m.input, event, 4096);
      if (edited.state.value !== m.input.value || edited.error) {
        m.message = edited.error ? text('input.' + edited.error, { limit: 4096 }) : null;
        m.scroll = 0;
      }
      m.input = edited.state;
    }
    return null;
  }
  if(event.text||event.paste||event.meta)return null;
  const action = e.shortcuts.action(reuseShortcutContext(m), event);
  if(event.ctrl && !action)return null;
  if(action === 'close-reuse'){e.reuse=null;return null;}
  if (m.page === 'complete') {
    if (action === 'reuse-sources' && m.result?.unresolved.length) { e.reuse = null; openSources(e); return 'sources'; }
    m.scroll = reuseComplete(e, language, width, height, '', key).start;
    return null;
  }
  if(m.generation!==e.mutationGeneration||m.target!==targetIdentity(e.baseline)||!e.canMutateDraft()){m.message=text('history.stale');return null;}
  if(m.page==='review'){
    if(key==='tab'&&m.kind==='groups'){m.details=!m.details;m.scroll=0;return null;}
    const capacity = Math.max(1, height - reuseReviewHeader(e, language, height).length - 1);
    if (!event.ctrl && (['pageup','pagedown','home','end'].includes(key) || m.details && ['up','down'].includes(key))) {
      const page = itemDetailWindow(reuseReviewRows(e, language, width), m.details ? m.scroll : m.review?.scroll ?? 0, capacity, key);
      if (m.details) m.scroll = page.start;
      else if (m.review) m.review.scroll = page.start;
      return null;
    }
    if(action==='accept-reuse'){
      const before = e.mutationGeneration;
      if (m.result && !m.result.blocked.length && e.commitDraft(m.result.draft, text('reuse.action'))) {
        m.changed = e.mutationGeneration !== before;
        m.page = 'complete'; m.cursor = 0; m.scroll = 0;
      }
    }else if(action==='reuse-references'){m.references=m.references==='review'?'expand':m.references==='expand'?'exclude':'review';refresh(e);}
    else if(action==='reuse-layout'){m.explicit=!m.explicit;refresh(e);}
    else if(key==='backspace'){m.page=m.kind==='style'?'fields':'select';m.cursor=0;m.scroll=0;m.message=null;}
    else if(!event.ctrl&&m.review)navigateReview(m.review,key,language,width,capacity,null);
    return null;
  }
  if (key === 'backspace' && m.page !== 'source') {
    m.page = m.page === 'fields' ? 'select' : 'source';
    m.cursor = 0; m.scroll = 0; m.message = null;
    return null;
  }
  const values=rows(e,language,width),length=values.length;
  if(['up','down','pageup','pagedown','home','end'].includes(key))m.cursor=Math.max(0,Math.min(length-1,key==='home'?0:key==='end'?length-1:m.cursor+(key==='up'?-1:key==='down'?1:key==='pageup'?-Math.max(1,height-3):Math.max(1,height-3))));
  if(!['return',' ','space','left','right'].includes(key))return null;
  if(m.page==='source'){
    if (m.cursor === 0) {
      if (!m.local) m.incoming = clone(e.draft);
      m.local = true; m.origin = { kind: 'current' }; m.page = 'select'; m.cursor = 0; m.from = ''; m.groups = [];
    }
    else if(m.cursor===3){m.effect='profiles';return 'reuse';}
    else {m.profileFile=m.cursor===2;m.page='path';m.message=null;m.scroll=0;}
  }else if(m.page==='profiles'){
    const profile = m.library?.profiles[m.cursor];
    if (profile) {
      m.incoming = { display: clone(profile.display), host: clone(e.draft.host) };
      m.local = false; m.origin = { kind: 'scheme', name: profile.name }; m.page = 'select'; m.cursor = 0; m.from = ''; m.groups = [];
    }
  }else if(m.page==='select'){
    if(m.cursor===0){m.fromScope=m.fromScope==='main'?'subagent':'main';m.from='';if(m.kind==='groups'){m.scope=m.fromScope;m.groups=[];}return null;}
    if(m.kind==='style'){
      const node=source(e).instances.filter(n=>n.type_id!=='spacer')[m.cursor-1];
      if(node){m.from=node.id;const destination=e.instance(m.scope,m.destination);m.fields=destination?STYLE_FIELDS.slice(0,6).filter(f=>styleFields(node,m.fromScope,e.description.catalog).includes(f)&&styleFields(destination,m.scope,e.description.catalog).includes(f)):[];m.page='fields';m.cursor=0;}
    }else{
      const group=source(e).groups[m.cursor-1];
      if(group)m.groups=m.groups.includes(group.id)?m.groups.filter(id=>id!==group.id):[...m.groups,group.id];
      else if(m.groups.length){refresh(e);m.page='review';m.cursor=0;}
    }
  }else if(m.page==='fields'){
    const field=STYLE_FIELDS[m.cursor];
    if(!field){refresh(e);m.page='review';m.cursor=0;}
    else {const origin=source(e).instances.find(n=>n.id===m.from)!,destination=e.instance(m.scope,m.destination);if(destination&&styleFields(origin,m.fromScope,e.description.catalog).includes(field)&&styleFields(destination,m.scope,e.description.catalog).includes(field))m.fields=m.fields.includes(field)?m.fields.filter(f=>f!==field):[...m.fields,field];else m.message=text('reuse.incompatible');}
  }
  return null;
}
function detailRows(e: Editor, language: Language, width: number): ReviewRow[] {
  const m = e.reuse!;
  const tr=(key:string)=>t('reuse.'+key,language);
  return [
    ...(m.kind==='groups'?[
      {text:tr(m.references)+' · '+tr('reference_policy'),heading:false,section:''},
      {text:t('values.'+(m.explicit?'on':'off'),language)+': '+tr('layout'),heading:false,section:''}
    ]:[]),
    ...reuseContext(e, language, true).flatMap(row => wrapEditorLine(row, width)).map(row => ({ ...row, heading: false, section: '' })),
    ...(m.result?.dependencies.map(id=>({text:tr('dependency')+': '+id,heading:false,section:''}))??[]),
    ...Object.entries(m.result?.mappings??{}).flatMap(([kind,map])=>Object.entries(map).map(([a,b])=>({text:kind+': '+a+' → '+b,heading:false,section:''}))),
    ...(m.result?.unresolved.map(u=>({text:tr('unbound')+': '+u.id+' · '+u.hint,heading:false,section:''}))??[])
  ];
}

function reuseReviewHeader(e: Editor, language: Language, height: number): EditorLine[] {
  const m = e.reuse!;
  const status = m.message ? [{ text: renderMessage(m.message, language) }] : [];
  return [...status, ...reuseContext(e, language), { text: t('reuse.draft_only', language) }].slice(0, Math.max(0, height - 2));
}

function reuseReviewRows(e: Editor, language: Language, width: number): ReviewRow[] {
  const m = e.reuse!;
  if (m.details) return detailRows(e, language, width);
  const changes = m.review ? reviewRows(m.review, language, width) : [];
  return [...changes, ...reuseContext(e, language, true).flatMap(row => wrapEditorLine(row, width))
    .map(row => ({ ...row, heading: false, section: '' }))];
}

function reuseComplete(e: Editor, language: Language, width: number, height: number, save: string, key?: string) {
  const m = e.reuse!, close = e.shortcuts.hint('reuse-complete', 'close-reuse');
  const status = m.changed ? e.modified ? 'reuse.staged' : 'reuse.matches_saved'
    : e.modified ? 'reuse.same_pending' : 'reuse.same';
  const main = wrapEditorLine({ text: t(status, language) }, width);
  const returnPage = t(e.detail ? 'ui.hints.item_format' : 'native.tabs.' + e.page, language);
  const help = e.modified
    ? hintLine(e.profileDecision ? 'reuse.return_choose' : 'reuse.return_save', language, { close, save }, { page: returnPage })
    : hintLine('reuse.return_only', language, { close });
  const unresolved = m.result?.unresolved ?? [];
  const details = [
    ...(unresolved.length ? [hintLine('reuse.bind_help', language, { sources: e.shortcuts.hint('reuse-complete', 'reuse-sources'), close }),
      ...unresolved.map(source => ({ text: `${t('reuse.unbound', language)} · ${source.hint} (${source.id})` }))] : []),
    ...reuseContext(e, language, true),
  ].flatMap(row => wrapEditorLine(row, width));
  const top = [...main, ...wrapEditorLine(help, width)];
  const page = itemDetailWindow(details, m.scroll, Math.max(1, height - top.length), key);
  return { start: page.start, rows: [...top, ...page.rows].slice(0, height) };
}

function reusePathPage(m: ReuseManager, language: Language, width: number, height: number, key?: string) {
  return pathInputWindow(t('reuse.path', language), m.input, renderMessage(m.message ?? '', language), width, height, m.scroll, key);
}
export function reuseView(e:Editor,language:Language,width:number,height:number,save = ''):(EditorLine & {selected?:boolean})[]{
  const m=e.reuse!,tr=(key:string)=>t('reuse.'+key,language);
  const close = e.shortcuts.hint(reuseShortcutContext(m), 'close-reuse');
  const back = 'Backspace';
  if(m.page==='path') return reusePathPage(m, language, width, height).rows;
  if (m.page === 'complete') return reuseComplete(e, language, width, height, save).rows;
  if(m.page==='review'){
    const header = reuseReviewHeader(e, language, height), capacity = Math.max(1, height - header.length - 1);
    const review=m.review;
    const context = reuseShortcutContext(m), keys = e.shortcuts;
    const accept = m.result && !m.result.blocked.length ? keys.hint(context, 'accept-reuse') : '';
    const help = m.kind === 'groups' ? hintLine(accept ? 'reuse.review_groups_help' : 'reuse.review_group_blocked', language, {
      accept, close, references: keys.hint(context, 'reuse-references'), layout: keys.hint(context, 'reuse-layout'), edit: back, tab: 'Tab',
    }) : hintLine(!accept ? 'reuse.review_style_blocked' : review?.result.changes.length ? 'reuse.review_style_help' : 'reuse.review_no_changes',
      language, { accept, close, enter: 'Enter', edit: back });
    const values = reuseReviewRows(e, language, width);
    const offset=m.details?Math.max(0,Math.min(m.scroll,values.length-capacity)):Math.max(0,Math.min(review?.scroll??0,values.length-capacity));
    return [...header,
      ...values.slice(offset,offset+capacity).map(r=>({text:r.text,selected:r.heading&&r.section===review?.selected})),help].slice(0,height).map(row=>({...row,...clipEditorLine(row,width)}));
  }
  const values = rows(e, language, width);
  const empty = m.page === 'profiles' && !values.length ? 'empty_library'
    : m.page === 'select' && !sourceSelection(e).length ? m.kind === 'groups' ? 'empty_groups' : 'empty_instances' : null;
  const status = m.message ? renderMessage(m.message, language) : empty ? tr(empty) : '';
  const contexts = reuseContext(e, language);
  const headers = [...(status ? [{ text: status }] : []), ...contexts].slice(0, Math.max(0, height - 2));
  const capacity = Math.max(1, height - headers.length - 1);
  let start = Math.max(0, Math.min(m.scroll, m.cursor));
  if (m.cursor >= start + capacity) start = m.cursor - capacity + 1;
  const visible = values.slice(start,start+capacity).map((value,index) => {
    const selected = start + index === m.cursor;
    return { ...prependLine(selected ? '› ' : '  ', typeof value === 'string' ? { text: value } : value), selected };
  });
  const control = empty === 'empty_library' ? 'back_to_sources' : empty ? 'scope_help' : m.page === 'source' ? 'choose_source'
    : m.page === 'fields' || m.page === 'select' && m.kind === 'groups' ? 'browse_toggle' : 'browse_help';
  return [...headers, ...visible, hintLine('reuse.' + control, language, { enter: 'Enter', space: 'Space', back, close })]
    .slice(0, height).map(row => ({ ...row, ...clipEditorLine(row, width) }));
}
export async function performReuse(e:Editor,backend:ReviewBackend):Promise<void>{
  const m=e.reuse,effect=m?.effect;if(!m||!effect)return;m.effect=null;
  const input = m.input;
  try{
    if(!e.canMutateDraft(m.generation)||m.target!==targetIdentity(e.baseline)){m.message=text('history.stale');m.scroll=0;return;}
    if(effect==='profiles'){
      const library=await backend.request('profiles_read',{});if(e.reuse!==m||m.generation!==e.mutationGeneration)return;m.library=library;m.page='profiles';m.cursor=0;
    }else{
      const profile = m.profileFile ? await backend.request('profile_import', { path: input.value }) : null;
      const incoming = profile ? { display: profile.display, host: e.draft.host }
        : (await backend.request('review_import', { draft: e.draft, path: input.value })).draft;
      if (e.reuse !== m || m.generation !== e.mutationGeneration || m.input !== input) return;
      m.incoming = clone(incoming); m.local = false; m.page = 'select'; m.cursor = 0; m.groups = []; m.from = '';
      m.origin = { kind: profile ? 'profile_file' : 'portable', path: input.value, ...(profile ? { name: profile.name } : {}) };
    }
    m.message=null;
  }catch(error){if(e.reuse===m&&(effect!=='file'||m.input===input)){m.message=fileActionFailure(error);m.scroll=0;}}
}
