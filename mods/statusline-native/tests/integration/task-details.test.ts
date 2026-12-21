import { expect,test } from 'claude-code/testing';
import { setup,START,RUN,PANE,reply,output } from '../fixtures.ts';
import { PROTOCOL_VERSION, type TaskDetails } from '../../lib/generated-contracts.ts';
import { LANGUAGES,t,text } from '../../lib/i18n/index.ts';
import { withinBudget } from '../../ui/frame.ts';

const report:TaskDetails={version:1,session_id:'session-test',prompt_id:null,captured_at:'2026-10-28T00:00:00Z',status:'unknown',phase:'unknown',elapsed_seconds:null,active_seconds:null,progress:null,agents:[],evidence:[],limitations:['independent_snapshots']};
async function taskClient(ui:any):Promise<string> {
    const client=await ui.find({type:'Client'});
    return 'task-client-'+client.props.props.epoch;
}
const languagePane={...PANE,requestId:'statusline-task-details',viewport:{columns:220,rows:30},props:{...PANE.props,bodyColumns:200}};
for(const language of LANGUAGES)test(`task language initializes before opening, survives failure and reloads on retry/reopen in ${language}`,async($,on)=>{
    const f=setup(on);f.store.uiLanguage=language;let failed=true;
    f.behavior.process=(request,next)=>request.operation==='task_details'?{value:failed?output(JSON.stringify({protocol_version:PROTOCOL_VERSION,error:{code:'invalid_request',message:t('task.error.input','en'),localization:text('task.error.input')}}),2):reply({...report,session_id:request.payload.session_id})}:next();
    await $.session.start(START);
    expect(f.descriptions['statusline-task']).toBe(t('slash.task_description',language));
    await $.command.run({...RUN,command:'statusline-task'});
    expect((f.opens.at(-1) as {title:string}).title).toBe(t('task.title',language));
    let ui=await $.ui.mount(languagePane);
    expect(await ui.find({type:'Text',text:t('task.title',language)+' · '+t('task.readonly',language)})).toBeDefined();
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('task.viewer.retry_read',language)})).toBeDefined();
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('native.backend_error',language,{code:'invalid_request',detail:text('task.error.input')})})).toBeDefined();
    expect((await ui.find({type:'Button',key:'task-refresh'}))!.props.label).toBe(t('profiles.refresh',language));
    expect((await ui.find({type:'Button',key:'task-close'}))!.props.label).toBe(t('task.close',language));
    failed=false;await ui.press({key:'task-refresh'});
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('native.backend_error',language,{code:'invalid_request',detail:text('task.error.input')})})).toBeUndefined();
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('task.progress',language,{value:t('task.unknown',language)})})).toBeDefined();
    expect(await ui.find({type:'Text',text:t('task.title',language)+' · '+t('task.readonly',language)})).toBeDefined();
    await ui.press({key:'task-close'});await ui.unmount();
    const next=LANGUAGES[(LANGUAGES.indexOf(language)+1)%LANGUAGES.length]!;f.store.uiLanguage=next;
    await $.command.run({...RUN,command:'statusline-task'});
    expect(f.descriptions['statusline-task']).toBe(t('slash.task_description',next));expect((f.opens.at(-1) as {title:string}).title).toBe(t('task.title',next));
    ui=await $.ui.mount(languagePane);
    expect((await ui.find({type:'Button',key:'task-close'}))!.props.label).toBe(t('task.close',next));
    expect(f.calls.some(c=>['apply','profiles_apply','sources_apply','set_ui_language'].includes(c.operation))).toBe(false);
    await ui.unmount();
});

test('a compact Native task pane shows a missing current task before reading evidence', async ($, on) => {
    const f = setup(on);
    f.store.uiLanguage = 'zh-CN';
    f.behavior.process = (request, next) => request.operation === 'task_details' ? { value: reply({
        ...report, session_id: request.payload.session_id, limitations: ['no_current_task', 'independent_snapshots'],
        evidence: [{ source: 'task_store', scope: 'task', status: 'not_observed', observed_at: null, freshness: 'unknown' }],
    }) } : next();
    await $.session.start(START);
    await $.command.run({ ...RUN, command: 'statusline-task' });
    const ui = await $.ui.mount({ ...languagePane, props: { ...languagePane.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } });
    const body = await taskClient(ui);
    expect(await ui.find({ in: body, type: 'Text', text: t('task.limit.no_current_task', 'zh-CN') })).toBeDefined();
    expect(await ui.find({ in: body, type: 'Text', text: t('task.viewer.no_matches', 'zh-CN') })).toBeUndefined();
    await ui.press({ key: 'task-evidence' });
    expect(await ui.find({ in: body, type: 'Text', text: t('task.viewer.source', 'zh-CN', { source: 'task_store' }) })).toBeDefined();
    await ui.unmount();
});
for (const language of ['en', 'zh-CN'] as const)
    test('unreadable task records before and after a successful native read in ' + language, async ($, on) => {
        const f = setup(on);
        f.store.uiLanguage = language;
        let broken = true;
        f.behavior.process = (request, next) => request.operation === 'task_details' ? { value: reply({
            ...report, session_id: request.payload.session_id, ...(broken ? { prompt_id: null, limitations: ['no_current_task'],
                evidence: ['task_store', 'live_store'].map(source => ({ source, scope: source === 'live_store' ? 'session' : 'task',
                    status: 'source_unavailable', observed_at: null, freshness: 'unknown' })) } : {}),
        }) } : next();
        await $.session.start(START);
        await $.command.run({ ...RUN, command: 'statusline-task' });
        const ui = await $.ui.mount({ ...languagePane, props: { ...languagePane.props, bodyColumns: 32, scroll: { offset: 0, bodyRows: 12 } } });
        const body = await taskClient(ui);
        const first = { in: body, type: 'Text' as const, text: t('task.viewer.first_read_failed', language) };
        expect(await ui.find(first)).toBeDefined();
        await ui.press({ key: 'task-refresh' });
        expect(await ui.find(first)).toBeDefined();
        const retained = new RegExp(t('task.viewer.retained', language, { time: '' }).trim());
        expect(await ui.find({ in: body, type: 'Text', text: retained })).toBeUndefined();
        broken = false;
        await ui.press({ key: 'task-refresh' });
        expect(await ui.find(first)).toBeUndefined();
        broken = true;
        await ui.press({ key: 'task-refresh' });
        expect(await ui.find({ in: body, type: 'Text', text: retained })).toBeDefined();
        await ui.unmount();
    });

test('failed task preference reads use English guidance and do not prevent task reads',async($,on)=>{
    const f=setup(on);f.store.uiLanguage='ja';
    f.behavior.process=(request,next)=>request.operation==='read_ui_preferences'?{value:output('{')}:request.operation==='task_details'?{value:reply({...report,session_id:request.payload.session_id})}:next();
    await $.session.start(START);await $.command.run({...RUN,command:'statusline-task'});
    expect(f.descriptions['statusline-task']).toBe(t('slash.task_description','en'));
    expect(f.descriptions[RUN.command]).toBe(t('native.hooks.register.open_the_experimental_in_session_client_tui','en'));
    const ui=await $.ui.mount({...PANE,requestId:'statusline-task-details'});
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('task.language_unavailable','en')})).toBeDefined();
    expect((await ui.find({type:'Button',key:'task-close'}))!.props.label).toBe(t('task.close','en'));
    expect(f.calls.some(c=>c.operation==='task_details')).toBe(true);await ui.unmount();
});

test('task details retain a large report while bounding the plain Pane and keeping paging usable',async($,on)=>{
    const f=setup(on),large={...report,agents:Array.from({length:256},(_,i)=>({id:'agent-'+i,parent_id:null,name:'代理👩‍💻é'.repeat(24),status:'running',evidence:[]}))};
    f.behavior.process=(request,next)=>request.operation==='task_details'?{value:reply({...large,session_id:request.payload.session_id})}:next();
    await $.session.start(START);await $.command.run({...RUN,command:'statusline-task'});
    const pane={...PANE,requestId:'statusline-task-details',viewport:{columns:220,rows:2006},props:{...PANE.props,bodyColumns:200,scroll:{offset:0,bodyRows:2000}}};
    const ui=await $.ui.mount(pane);
    expect(Number((await ui.find({type:'Box'}))!.props.height)<2000).toBe(true);
    expect(await ui.find({type:'Button',key:'task-down'})).toBeDefined();
    await ui.press({key:'task-down'});await ui.redraw({...pane.props,bodyColumns:32,scroll:{offset:0,bodyRows:12}});
    expect(await ui.find({type:'Button',key:'task-refresh'})).toBeDefined();
    expect(f.calls.filter(call=>call.operation==='task_details').length).toBe(1);
    await ui.redraw({...pane.props,bodyColumns:76,scroll:{offset:0,bodyRows:6}});
    const current=await taskClient(ui);
    await ui.key({in:current,key:'home'});
    expect(await ui.find({in:current,type:'Text',text:/^Read at:/u})).toBeDefined();
    await ui.press({key:'task-next'});
    expect(await ui.find({in:current,type:'Text',text:/^Observed state:/u})).toBeDefined();
    const operations=['search','filter','evidence','identity','up','down','refresh','close','next','previous','fold'];
    for(const id of operations)expect(await ui.find({type:'Button',key:'task-'+id})).toBeDefined();
    expect(large.agents.length).toBe(256);await ui.unmount();
});

test('task command reads explicit session evidence into a separate pane without applying configuration',async($,on)=>{
    const f=setup(on);
    const report:TaskDetails={version:1,session_id:'session-test',prompt_id:'p',captured_at:'2026-10-20T00:00:00Z',status:'interrupted',phase:'main',
        elapsed_seconds:2,active_seconds:null,progress:{completed:3,total:5},agents:[],evidence:[],limitations:['independent_snapshots']};
    f.behavior.process=(request,next)=>request.operation==='task_details'?{value:reply({...report,session_id:request.payload.session_id})}:next();
    await $.session.start(START);
    expect(f.registrations.includes('statusline-task')).toBe(true);
    await $.command.run({...RUN,command:'statusline-task'});
    const pane={...PANE,requestId:'statusline-task-details'};
    const ui=await $.ui.mount(pane);
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:'Checklist completed / total: 3/5'})).toBeDefined();
    report.progress!.completed=4;
    await ui.press({key:'task-refresh'});
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:'Checklist completed / total: 3/5'})).toBeUndefined();
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:'Checklist completed / total: 4/5'})).toBeDefined();
    f.store.uiLanguage='ja';await ui.press({key:'task-refresh'});
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('task.progress','ja',{value:'4/5'})})).toBeDefined();
    expect(f.calls.some(c=>c.operation==='task_details' && typeof c.payload.session_id==='string')).toBe(true);
    expect(f.calls.some(c=>['apply','profiles_apply','runtime'].includes(c.operation))).toBe(false);
    expect(f.configCalls).toEqual([]);
    await ui.unmount();
});

test('native task input shares search, evidence and refresh position without rereading on navigation', {timeoutMs:20000}, async($,on)=>{
    const f=setup(on),value={...report,prompt_id:'p',agents:[{id:'parent',parent_id:null,name:'Parent',status:'running',evidence:[]},{id:'child',parent_id:'parent',name:'Child',status:'failed',evidence:[{source:'child-source',scope:'subagent:child',status:'stale',observed_at:'2026-10-27T00:00:00Z',freshness:'stale' as const}]}]};
    f.behavior.process=(request,next)=>request.operation==='task_details'?{value:reply({...value,session_id:request.payload.session_id})}:next();
    await $.session.start(START);await $.command.run({...RUN,command:'statusline-task'});
    const ui=await $.ui.mount(languagePane);
    const press=async(key:string)=>ui.key({in:await taskClient(ui),key});
    await press('/');await ui.input({key:'task-field-search',text:'child'});
    await ui.press({key:'task-evidence'});await press('end');
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:'    Child [child]: Failed'})).toBeDefined();
    expect(f.calls.filter(call=>call.operation==='task_details').length).toBe(1);
    await ui.press({key:'task-refresh'});expect(f.calls.filter(call=>call.operation==='task_details').length).toBe(2);
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('task.viewer.filter','en',{status:t('task.viewer.all','en'),query:'child'})})).toBeDefined();
    expect(f.calls.some(call=>['apply','sources_apply','set_ui_language'].includes(call.operation))).toBe(false);
    await ui.unmount();
});

test('native host fields keep ordinary spaces, validate the submitted value and cancel without a read',async($,on)=>{
    const f=setup(on);
    f.behavior.process=(request,next)=>request.operation==='task_details'?{value:reply({...report,session_id:request.payload.session_id})}:next();
    await $.session.start(START);await $.command.run({...RUN,command:'statusline-task'});
    const ui=await $.ui.mount(languagePane);
    await ui.press({key:'task-search'});await ui.input({key:'task-field-search',text:'x'.repeat(257)});
    expect(await ui.find({type:'Input',key:'task-field-search'})).toBeDefined();
    expect(await ui.find({type:'Text',text:t('input.limit','en',{limit:256})})).toBeDefined();
    await ui.input({key:'task-field-search',text:'中 文 👩‍💻'});
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:t('task.viewer.filter','en',{status:'All',query:'中 文 👩‍💻'})})).toBeDefined();
    await ui.press({key:'task-identity'});await ui.input({key:'task-field-session',kind:'change',text:'changed session'});
    await ui.press({key:'task-cancel'});
    expect(f.calls.filter(row=>row.operation==='task_details').length).toBe(1);
    expect(await ui.find({in:await taskClient(ui),type:'Text',text:'Session: session-test'})).toBeDefined();
    await ui.unmount();
});

test('large Unicode identities, backend errors and tiny recovery retain bounded task controls', {timeoutMs:20000}, async($,on)=>{
    const f=setup(on);
    const oversized='marker '+('錯👩‍💻'.repeat(2500));
    let fail=false;
    f.behavior.process=(request,next)=>request.operation==='task_details'?{value:fail?
        output(JSON.stringify({protocol_version:PROTOCOL_VERSION,error:{code:'probe',message:oversized}}),2):
        reply({...report,session_id:request.payload.session_id})}:next();
    await $.session.start(START);await $.command.run({...RUN,command:'statusline-task'});
    const wide={...languagePane,viewport:{columns:10000,rows:100},props:{...languagePane.props,bodyColumns:9990}};
    const ui=await $.ui.mount(wide);
    const session='🚀'.repeat(1024),prompt='界'.repeat(1024);
    await ui.press({key:'task-identity'});
    await ui.input({key:'task-field-session',kind:'change',text:session});
    fail=true;
    await ui.input({key:'task-field-prompt',text:prompt});
    const inClient=await taskClient(ui);
    const client=await ui.find({type:'Client'});
    expect(withinBudget(client!.props.props)).toBe(true);
    expect(withinBudget(await ui.drawn({in:inClient}))).toBe(true);
    expect(withinBudget(await ui.drawn())).toBe(true);
    expect(await ui.find({in:inClient,type:'Text',text:/probe: marker/u})).toBeDefined();
    await ui.redraw({...wide.props,bodyColumns:22,scroll:{offset:0,bodyRows:3}});
    expect(withinBudget(await ui.drawn())).toBe(true);
    expect(await ui.find({type:'Text',text:/probe: marker/u})).toBeDefined();
    expect(await ui.find({type:'Button',key:'task-close'})).toBeDefined();
    await ui.press({key:'task-identity'});
    await ui.redraw(wide.props);
    expect(withinBudget(await ui.drawn())).toBe(true);
    expect((await ui.find({type:'Input',key:'task-field-session'}))!.props.value).toBe(session);
    expect((await ui.find({type:'Input',key:'task-field-prompt'}))!.props.value).toBe(prompt);
    expect(await ui.find({type:'Text',text:/probe: marker/u})).toBeDefined();
    await ui.press({key:'task-cancel'});await ui.unmount();
});
