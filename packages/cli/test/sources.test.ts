import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, statSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigurationService } from '../src/config/service.js';
import { createStorage } from '../src/config/storage.js';
import { SourceService } from '../src/sources/service.js';
import { contextFor } from '../src/sources/context.js';
import { checkSummary, refreshGithub, refreshCommand } from '../src/sources/providers.js';
import { definition, SOURCE_FILENAME } from '@fbincon/statusline-core/extensions/model';
import { isSourceResult } from '@fbincon/statusline-core/editor/source-validation';
import { sourceObservationLines } from '@fbincon/statusline-core/editor/source-summary';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { CONFIG_FILENAME, defaultDisplay } from '@fbincon/statusline-core/config/display';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { fileURLToPath } from 'node:url';
import { invoke } from './final-cli-support.js';
test('manual workers publish observations, reject concurrent refreshes and cancel late commands',async t=>{
    const root=mkdtempSync(join(tmpdir(),'source worker ')), workerEntry=join(root,'worker.mjs'), workers:string[]=[];
    // Cancellation is acknowledged before the detached worker has finished its
    // cleanup. Keep the fixture alive until each actual CLI invocation returns.
    writeFileSync(workerEntry,`import { writeFileSync } from 'node:fs';\nimport { join } from 'node:path';\ntry { await import(${JSON.stringify(new URL('../src/entry.js',import.meta.url).href)}); }\nfinally { writeFileSync(join(${JSON.stringify(root)},process.argv.at(-1)+'.done'),''); }\n`);
    t.after(async()=>{
        const end=Date.now()+10000;
        while(workers.some(id=>!existsSync(join(root,id+'.done')))&&Date.now()<end)await new Promise(r=>setTimeout(r,50));
        assert(workers.every(id=>existsSync(join(root,id+'.done'))),'Every detached worker must finish before fixture removal');
        rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
    });
    const configuration=new ConfigurationService({configDir:join(root,'config'),launch:{executable:process.execPath,args:[workerEntry]},hostVersion:()=>null},createStorage());
    const service=new SourceService(configuration), context=contextFor(root);
    const start=()=>{const job=service.start('cmd',context,'test');workers.push(job.id);return job;};
    const change=(action:string,fields={})=>service.mutate({action,id:'cmd',expected_revision:service.read().revision,...fields});
    const spec=(script:string)=>({name:'Command',kind:'command',scope:{project:root,session:null,agent:null},ttl_seconds:300,settings:{executable:process.execPath,args:['-e',script],cwd:root,input:{project:'project'},output:'text',timeout_ms:15000}});
    change('add',{source:spec('process.stdout.write("zero: 0")')});change('enable',{review_revision:service.review('cmd').review_revision});
    const binding=change('bind').binding!;
    assert.equal(service.view(binding,context).reason,'not_refreshed');
    let job=start();assert.throws(()=>service.start('cmd',context,'another'));
    const end=Date.now()+20000;
    while(job.state==='running'&&Date.now()<end){await new Promise(r=>setTimeout(r,100));job=service.job(job.id);}
    assert.equal(job.state,'completed',JSON.stringify(job));assert.equal(service.view(binding,context).value,'zero: 0');
    assert.equal(service.view(binding,{...context,session:'another-session',agent:'child'}).value,'zero: 0');
    assert.equal(service.view(binding,{...context,project:join(root,'elsewhere')}).state,'mismatch');
    change('edit',{source:spec('setTimeout(()=>process.stdout.write("late"),10000)')});change('enable',{review_revision:service.review('cmd').review_revision});
    job=start();await new Promise(r=>setTimeout(r,200));service.cancel(job.id);await new Promise(r=>setTimeout(r,800));
    assert.equal(service.job(job.id).state,'cancelled');assert.notEqual(service.view(binding,context).value,'late');
    job=start();change('disable');
    assert.equal(service.job(job.id).state,'cancelled');
    assert.equal(service.view(binding,context).state,'disabled');
    change('enable',{review_revision:service.review('cmd').review_revision});
    job=start();change('remove');
    await new Promise(r=>setTimeout(r,200));
    assert.equal(service.job(job.id).state,'cancelled');
    assert.equal(service.view(binding,context).state,'unbound');
});
test('local registration, review, binding, failure retention and disabling form one isolated journey',t=>{
    const root=mkdtempSync(join(tmpdir(),'source 中文 '));t.after(()=>rmSync(root,{recursive:true,force:true}));
    const config=new ConfigurationService({configDir:join(root,'config'),launch:{executable:process.execPath,args:[fileURLToPath(new URL('../src/entry.js',import.meta.url))]},hostVersion:()=>null},createStorage());
    const service=new SourceService(config), path=join(root,'data.json');writeFileSync(path,JSON.stringify({value:0,observed_at:new Date().toISOString()}));
    const change=(action:string,fields={})=>service.mutate({action,id:'local',expected_revision:service.read().revision,...fields});
    change('add',{source:{name:'Local',kind:'json',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{path}}});
    assert.throws(()=>change('enable',{review_revision:'old'}));
    const binding=change('bind').binding!, context=contextFor(root);
    assert.equal(service.view(binding,context).state,'disabled');
    change('enable',{review_revision:service.review('local').review_revision});
    assert.equal(service.view(binding,context).value,0);
    writeFileSync(path,'{"value":');const broken=service.view(binding,context);assert.equal(broken.value,0);assert.equal(broken.state,'error');
    change('disable');assert.equal(service.view(binding,context).value,null);
    change('edit',{source:{name:'Changed',kind:'json',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{path}}});
    assert.equal(service.source('local').enabled,false);
    assert.throws(()=>service.mutate({action:'remove',id:'local',expected_revision:'old'}));
    change('remove');assert.equal(service.view(binding,context).state,'unbound');
});
test('check summaries never turn absence, cancellation or unknown states into passing',()=>{
    for(const [input,expected]of [[[],'no_checks'],[[{bucket:'skipping'}],'skipped'],[[{bucket:'pass'},{bucket:'cancel'}],'cancelled'],[[{bucket:'pending'},{bucket:'fail'}],'failure'],[[{bucket:'pass'},{bucket:'mystery'}],'unknown']] as const)assert.equal(checkSummary(input),expected);
});
test('a structured command partial result identifies a new scalar or a retained successful value through inspection', async t => {
    const root = mkdtempSync(join(tmpdir(), 'command observation '));
    t.after(() => removeTree(root));
    const configuration = new ConfigurationService({ configDir: join(root, 'config'), launch: { executable: process.execPath, args: [] },
        hostVersion: () => null }, createStorage());
    const service = new SourceService(configuration, Date.now, () => {});
    const input = join(root, 'observation.json'), context = contextFor(root);
    const id = 'partial-command', scope = { project: null, session: null, agent: null };
    service.mutate({ action: 'add', id, expected_revision: service.read().revision, source: { name: id, kind: 'command', scope,
        ttl_seconds: 3600, settings: { executable: process.execPath, args: ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1]))', input],
            cwd: root, input: {}, output: 'json', timeout_ms: 10000 } } });
    service.mutate({ action: 'enable', id, expected_revision: service.read().revision, review_revision: service.review(id).review_revision });
    const observed_at = new Date(Date.now() - 60000).toISOString();
    async function refresh(state: 'valid' | 'partial', value: string | number | boolean | null) {
        writeFileSync(input, JSON.stringify({ version: 1, source_id: id, scope, state, value, observed_at, unit: null }));
        const job = service.start(id, context, 'reader');
        await service.work(job.id);
        const completed = service.job(job.id), report = service.inspect(id, context);
        assert.equal(completed.state, 'completed');
        assert.equal(completed.reason, state);
        assert(isSourceResult('source_inspect', JSON.parse(JSON.stringify(report))));
        return { view: report.view, lines: sourceObservationLines(report, completed, 'en'), report };
    }
    const empty = await refresh('partial', null);
    assert.equal(empty.view.value, null);
    assert.equal(empty.view.value_origin, undefined);
    assert.match(empty.lines[0]!, /No new value/);
    assert.equal((await refresh('valid', 42)).view.value_origin, undefined);
    const cached = await refresh('partial', null);
    assert.equal(cached.view.value, 42);
    assert.equal(cached.view.value_origin, 'last_success');
    assert(cached.lines[0]!.includes('No new value') && cached.lines[1]!.includes('Last successful value 42'));
    assert(cached.lines.some(line => line.includes(observed_at)));
    assert(!isSourceResult('source_inspect', { ...cached.report, view: { ...cached.view, value_origin: 'invalid' } }));
    for (const value of [42, 0, false, '']) {
        const current = await refresh('partial', value);
        assert.equal(current.view.value_origin, 'current');
        assert.equal(current.view.value, value);
        assert.equal(current.view.observed_at, observed_at);
        assert(current.lines[0]!.startsWith('Value '));
    }
});
test('GitHub provider binds every query to repository, branch, account and HEAD',async()=>{
    const context={project:process.cwd(),session:null,agent:null,branch:'main',head:'a'.repeat(40)};
    const source=definition({id:'forge',name:'Forge',kind:'github',scope:{project:process.cwd(),session:null,agent:null},ttl_seconds:300,settings:{repository:'owner/repo',branch:'main',account:'owner'},enabled:true,revision:'r1'});
    const calls:string[][]=[];const replies=[{login:'owner'},[{number:2,url:'https://github.com/owner/repo/pull/2',headRefName:'main',headRefOid:context.head,reviewDecision:'APPROVED'}],[{bucket:'pending'}],{headRefOid:context.head}];
    const observation=await refreshGithub(source,context,new AbortController().signal,async options=>{calls.push([...options.args]);return {code:calls.length===3?8:0,stdout:JSON.stringify(replies.shift()),reason:calls.length===3?'exit':'completed'};});
    assert.equal(observation.state,'valid');assert.equal(observation.fields?.ci,'pending');assert(calls.slice(1).every(args=>args.includes('github.com/owner/repo')));
    const wrong=await refreshGithub(source,context,new AbortController().signal,async()=>({code:0,stdout:'{"login":"other"}',reason:'completed'}));assert.equal(wrong.reason,'account');assert.equal(wrong.value,null);
});

test('real Git discovery distinguishes branch names, object IDs and detached HEAD',async t=>{
    const {execFileSync}=await import('node:child_process');
    const root = mkdtempSync(join(tmpdir(), 'source git 中文 '));
    t.after(() => { removeTree(root); assert.equal(existsSync(root), false); });
    const git=(args:string[])=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
    git(['init','--initial-branch=main']);
    git(['-c','user.name=Source Test','-c','user.email=source@example.invalid','commit','--allow-empty','-m','fixture']);
    git(['tag', 'main']);
    const context=contextFor(root,'session');
    assert.equal(context.branch,'main');assert.equal(context.head,git(['rev-parse','HEAD']));
    git(['checkout','--detach']);
    assert.equal(contextFor(root).branch,null);assert.equal(contextFor(root).head,context.head);
});

test('GitHub follows the literal checked-out branch and refuses ambiguous or mismatched PRs', async () => {
    const branch = 'feat/界面$(literal)', head = 'a'.repeat(40);
    const context = { project: process.cwd(), session: null, agent: null, branch, head };
    const source = definition({ id: 'forge', name: 'Forge', kind: 'github', scope: { project: context.project, session: null, agent: null },
        ttl_seconds: 300, settings: { repository: 'owner/repo', branch: null, account: 'owner' }, enabled: true, revision: 'r1' });
    const match = { number: 8, url: 'https://github.com/owner/repo/pull/8', headRefName: branch, headRefOid: head };
    const cases = [
        { prs: [match], reason: 'valid', ci: 'pending' },
        { prs: [], reason: 'no_pr', ci: 'no_pr' },
        { prs: [match, { ...match, number: 9 }], reason: 'ambiguous' },
        { prs: [{ ...match, headRefName: 'other' }], reason: 'identity' },
        { prs: [{ ...match, headRefOid: 'b'.repeat(40) }], reason: 'identity' },
    ];
    for (const { prs, reason, ci } of cases) {
        const calls: (readonly string[])[] = [];
        const result = await refreshGithub(source, context, new AbortController().signal, async ({ args }) => {
            calls.push(args);
            const response = args[0] === 'api' ? { login: 'owner' } : args[1] === 'list' ? prs : args[1] === 'checks' ? [{ bucket: 'pending' }] : { headRefOid: head };
            return { code: 0, reason: 'completed', stdout: JSON.stringify(response) };
        });
        assert(calls[1]?.includes('--head=' + branch));
        assert.equal(calls.length, reason === 'valid' ? 4 : 2);
        assert.equal(result.reason, reason);
        assert.equal(result.fields?.ci, ci);
    }

    const run = async () => assert.fail('An inapplicable checkout must not run gh');
    for (const [actual, reason] of [[{ ...context, branch: null }, 'detached'], [{ ...context, branch: null, head: null }, 'not_repository']] as const) {
        const result = await refreshGithub(source, actual, new AbortController().signal, run);
        assert.equal(result.state, 'unsupported');
        assert.equal(result.reason, reason);
    }
    const fixed = { ...source, settings: { ...source.settings, branch: 'current', pr: 8 } };
    const mismatch = await refreshGithub(fixed, context, new AbortController().signal, run);
    assert.equal(mismatch.reason, 'branch_mismatch');
    const actual = { ...context, branch: 'current' };
    const pinned = await refreshGithub(fixed, actual, new AbortController().signal, async ({ args }) => {
        if (args[0] === 'api') return { code: 0, reason: 'completed', stdout: '{"login":"owner"}' };
        if (args[1] === 'checks') return { code: 0, reason: 'completed', stdout: '[]' };
        assert.deepEqual(args.slice(0, 3), ['pr', 'view', '8']);
        return { code: 0, reason: 'completed', stdout: JSON.stringify({ ...match, headRefName: 'current' }) };
    });
    assert.equal(pinned.fields?.pr, 8);
});

test('GitHub no-checks exit is distinct from authentication, permissions and transport failure',async()=>{
    const context={project:process.cwd(),session:null,agent:null,branch:'main',head:'a'.repeat(40)};
    const source=definition({id:'forge',name:'Forge',kind:'github',scope:{project:process.cwd(),session:null,agent:null},ttl_seconds:300,settings:{repository:'owner/repo',branch:'main',account:'owner'},enabled:true,revision:'r1'});
    const result=await refreshGithub(source,context,new AbortController().signal,async options=>{
        const args=options.args;
        if(args[0]==='api')return {code:0,reason:'completed',stdout:'{"login":"owner"}'};
        if(args[1]==='checks')return {code:1,reason:'exit',stdout:'',errorKind:'no_checks'};
        return {code:0,reason:'completed',stdout:JSON.stringify(args[1]==='list'?[{number:2,url:'https://github.com/owner/repo/pull/2',headRefName:'main',headRefOid:context.head}]:{headRefOid:context.head})};
    });
    assert.equal(result.state,'valid');assert.equal(result.fields?.ci,'no_checks');
    for(const errorKind of ['authentication','permission','network'] as const){
        const failed=await refreshGithub(source,context,new AbortController().signal,async()=>({code:1,reason:'exit',stdout:'',errorKind}));
        assert.equal(failed.reason,errorKind);assert.equal(failed.value,null);
    }
});

test('one frame shares a local read without a mismatched component poisoning other views', async t=>{
    const {renderEnvironment}=await import('../src/rendering/environment.js');
    const root=mkdtempSync(join(tmpdir(),'source frame '));t.after(()=>rmSync(root,{recursive:true,force:true}));
    const path=join(root,'value.json');writeFileSync(path,'{"value":0}');
    const config=new ConfigurationService({configDir:root,launch:{executable:process.execPath,args:[]},hostVersion:()=>null},createStorage()),service=new SourceService(config);
    const mutate=(action:string,extra={})=>service.mutate({action,id:'local',expected_revision:service.read().revision,...extra});
    mutate('add',{source:{name:'Local',kind:'json',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{path}}});
    mutate('enable',{review_revision:service.review('local').review_revision});
    const binding=mutate('bind').binding!,display=defaultDisplay();
    const wrong=newInstance('github-pr',[]),right=newInstance('external-value',[wrong]),duplicate=newInstance('external-value',[wrong,right]);
    for (const node of [wrong,right,duplicate]) node.source=binding;
    display.instances=[wrong,right,duplicate];
    const payload={cwd:root},env=await renderEnvironment(display,payload,{configDir:root});
    const rejected=env.source!(wrong,payload);
    assert.equal(rejected.state,'unsupported');
    assert.equal(rejected.reason,'binding');
    assert.equal(existsSync(join(config.context.configDir,'statusline_runtime','sources','observations')),false);
    writeFileSync(path,'{"value":42}');
    assert.equal(env.source!(right,payload).value,42);
    rmSync(path);
    assert.equal(env.source!(duplicate,payload).value,42);
});

test('CLI rejects incompatible source bindings before saving either registry or target', async t => {
    const root = mkdtempSync(join(tmpdir(), 'source binding kind ')), project = join(root, 'project');
    t.after(() => removeTree(root));
    mkdirSync(project);
    const launch = { executable: process.execPath, args: [fileURLToPath(new URL('../src/entry.js', import.meta.url))] };
    const hostVersion = () => [2, 1, 322];
    const config = new ConfigurationService({ configDir: root, launch, hostVersion }, createStorage());
    const service = new SourceService(config);
    const change = (id: string, action: string, fields = {}) => service.mutate({ action, id, expected_revision: service.read().revision, ...fields });
    const scope = { project: null, session: null, agent: null };
    const path = join(root, 'data.json');
    writeFileSync(path, '{"value":42}');
    change('local', 'add', { source: { name: 'Local value', kind: 'json', scope, ttl_seconds: 300, settings: { path } } });
    change('forge', 'add', { source: { name: 'Project checks', kind: 'github', scope: { ...scope, project },
        ttl_seconds: 300, settings: { repository: 'example/project', branch: null, account: 'example' } } });

    const display = defaultDisplay(), external = newInstance('external-value', display.instances);
    const github = newInstance('github-pr', [...display.instances, external]);
    const agent = newInstance('external-value', display.subagents.instances);
    display.subagents.enabled = true;
    display.instances.push(external, github);
    display.subagents.instances.push(agent);
    const settings = { statusLine: { type: 'command', command: commandFor(launch, 'render') },
        subagentStatusLine: { type: 'command', command: commandFor(launch, 'render-subagents') } };
    writeFileSync(join(root, 'settings.json'), JSON.stringify(settings));
    writeFileSync(join(root, CONFIG_FILENAME), JSON.stringify(display));
    writeFileSync(join(root, PROFILES_FILENAME), JSON.stringify({ version: 1,
        profiles: [{ id: 'project', name: 'Project', display }], bindings: [{ root: project, profile_id: 'project' }] }));

    const files = [CONFIG_FILENAME, PROFILES_FILENAME, SOURCE_FILENAME, 'settings.json'].map(name => join(root, name));
    const state = () => files.map(file => ({ bytes: readFileSync(file), mode: statSync(file).mode }));
    const prior = state(), cli = (id: string, instance: string, kind: string, ...target: string[]) =>
        invoke(['source', 'bind', id, '--instance', instance, '--scope', kind, ...target, '--json'],
            { configDir: root, hostVersion, launch });
    for (const result of [
        await cli('forge', external.id, 'main'),
        await cli('forge', agent.id, 'subagent', '--profile', 'project'),
        await cli('forge', agent.id, 'subagent', '--project', project),
        await cli('local', github.id, 'main'),
    ]) {
        assert.equal(result.status, 2);
        assert.equal(result.stderr, '');
        assert.equal(JSON.parse(result.stdout).error.code, 'binding');
        assert.deepEqual(state(), prior);
    }
    assert.deepEqual(service.jobs(), []);

    assert.equal((await cli('local', agent.id, 'subagent', '--project', project)).status, 0);
    assert.equal((await cli('forge', github.id, 'main')).status, 0);
});

test('an existing GitHub binding on external-value remains editable and reports unsupported', async t => {
    const { renderEnvironment } = await import('../src/rendering/environment.js');
    const { diagnosisAdapter } = await import('../src/diagnostics/service.js');
    const root = mkdtempSync(join(tmpdir(), 'legacy source binding '));
    t.after(() => removeTree(root));
    const config = new ConfigurationService({ configDir: root, launch: { executable: process.execPath, args: [] },
        hostVersion: () => null }, createStorage());
    const service = new SourceService(config), id = 'forge';
    const change = (action: string, fields = {}) => service.mutate({ action, id, expected_revision: service.read().revision, ...fields });
    change('add', { source: { name: 'Project checks', kind: 'github', scope: { project: root, session: null, agent: null },
        ttl_seconds: 300, settings: { repository: 'example/project', branch: null, account: 'example' } } });
    change('enable', { review_revision: service.review(id).review_revision });
    const binding = change('bind').binding!;
    const display = defaultDisplay(), node = newInstance('external-value', []);
    node.source = binding;
    display.subagents.enabled = true;
    display.subagents.instances = [node];
    const input = { cwd: root, session_id: 'source-test', tasks: [{ id: 'agent', name: 'Agent', cwd: root, status: 'running' }] };
    const env = await renderEnvironment(display, input, { configDir: root }, true);
    const view = env.source!(node, input.tasks[0]!, 'agent');
    assert.equal(view.state, 'unsupported');
    assert.equal(view.reason, 'binding');
    assert.equal(view.value, null);

    const registryPath = join(root, SOURCE_FILENAME), prior = readFileSync(registryPath), mode = statSync(registryPath).mode;
    const diagnose = await diagnosisAdapter(config);
    const draft = { display, host: config.read().host };
    const report = diagnose({ draft, scope: 'subagent', width: 100, input });
    assert.match(JSON.stringify(report), /unsupported/u);
    assert.equal(draft.display.subagents.instances[0]!.source?.binding, binding.binding);
    assert.deepEqual(readFileSync(registryPath), prior);
    assert.equal(statSync(registryPath).mode, mode);
    assert.deepEqual(service.jobs(), []);
});

test('binding reuse and reviewed cleanup protect all profiles, pending drafts and unknown references',async t=>{
    const root=mkdtempSync(join(tmpdir(),'binding inventory '));t.after(()=>rmSync(root,{recursive:true,force:true}));
    const configDir=join(root,'config'),config=new ConfigurationService({configDir,launch:{executable:process.execPath,args:[]},hostVersion:()=>null},createStorage()),service=new SourceService(config);
    const change=(action:string,fields={})=>service.mutate({action,id:'local',expected_revision:service.read().revision,...fields});
    const data=join(root,'data.json');writeFileSync(data,'{"value":42}');change('add',{source:{name:'Local',kind:'json',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{path:data}}});
    const a=change('bind').binding!;assert.equal(change('bind').binding!.binding,a.binding);
    service.bindings().pin('editor-draft',[a.binding]);let review=service.bindings().review();assert.equal(review.rows[0]!.removable,false);assert.throws(()=>change('unbind',{binding:a.binding}));
    assert.throws(()=>service.bindings().cleanup(review.revision,[a.binding]));
    service.bindings().pin('editor-draft',[],true);review=service.bindings().review();assert.equal(review.uncertain,false);assert.equal(review.rows[0]!.removable,true);
    assert.throws(()=>service.bindings().pin('editor-draft',[a.binding]),'a late response cannot resurrect a closed draft');
    const {defaultDisplay}=await import('@fbincon/statusline-core/config/display');
    const {newInstance}=await import('@fbincon/statusline-core/editor/instances');
    const display=defaultDisplay(),node=newInstance('external-value',[]);node.source=a;display.instances.push(node);
    writeFileSync(join(configDir,'claude-statusline-profiles.json'),JSON.stringify({version:1,profiles:[{id:'other',name:'Other scheme',display}],bindings:[{root,profile_id:'other'}]}));
    review=service.bindings().review();assert.equal(review.uncertain,false);assert.equal(review.rows[0]!.removable,false);assert(review.rows[0]!.references.includes('claude-statusline-profiles.json'));assert.throws(()=>change('unbind',{binding:a.binding}));
    assert.throws(()=>service.bindings().cleanup(review.revision,[a.binding]));
    writeFileSync(join(configDir,'claude-statusline-profiles.json'),'{"version":999}');
    assert.equal(service.bindings().review().uncertain,true);assert.throws(()=>service.bindings().cleanup(review.revision,[a.binding]));
    rmSync(join(configDir,'claude-statusline-profiles.json'));review=service.bindings().review();
    service.bindings().cleanup(review.revision,[a.binding]);assert.equal(service.read().bindings.length,0);assert.equal(service.read().sources.length,1);assert.equal(service.source('local').enabled,false);
});
