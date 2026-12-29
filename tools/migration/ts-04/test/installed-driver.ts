import * as fs from 'node:fs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import type { ChangeResult, ModSpec } from '@fbincon/statusline-cli/integration/model';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import type { installedEditorJourney } from './installed-editor-journey.js';
import type { officialRestart } from './official-restart.js';
const [modules, operation, config, receipt, choice, journeyModule] = process.argv.slice(2);
const load = (name: string, path: string) => import(pathToFileURL(join(modules!, 'statusline-' + name, 'dist/src', path + '.js')).href);
if (operation === 'appearance-scenarios') {
    const { SCENARIO_SCHEMES } = await load('core','config/scenario-presets');
    const schemes=choice?[choice]:SCENARIO_SCHEMES;
    assert(schemes.every((name:string)=>SCENARIO_SCHEMES.includes(name)),'Unknown installed appearance scenario');
    const { applyPreset } = await load('core','config/presets');
    const { LANGUAGES } = await load('core','i18n/registry');
    const { exportText, importText } = await load('core','config/transfer');
    const { ConfigurationService } = await load('cli','config/service');
    const { previewAdapter } = await load('cli','rendering/preview');
    const { displayWidth } = await load('core','rendering/layout');
    const { configuredRows } = await load('core','rendering/items');
    const { baseEnvironment, presentation } = await load('cli','rendering/environment');
    const { defaultItem } = await load('core','config/display');
    const service=new ConfigurationService({configDir:config,launch:{executable:process.execPath,args:[join(modules!,'statusline-cli/dist/src/entry.js')]},hostVersion:()=>null});
    const preview=await previewAdapter('/sample'), widths=[40,80,120];
    for(const name of schemes) for(const language of LANGUAGES) {
        const current=service.read(),display=applyPreset(current.display,name,()=>{throw new Error('Unexpected identity allocation');});
        display.statusline_language=language;
        for(const scenario of ['normal','warning','critical','missing','many-agents']) for(const width of widths) {
            const sample=preview({display,host:current.host},width,undefined,scenario);assert.equal(sample.sample,true);
            for(const row of [...sample.main,...sample.subagents])assert(displayWidth(row.map((span:any)=>span.text).join(''))<=width);
        }
        const draft={display,host:current.host};assert.deepEqual(importText(exportText(draft),draft),draft);
        service.apply(draft,current.revision);assert.deepEqual(service.read().display,display);
    }
    const current=service.read(),display=applyPreset(current.display,'narrow-terminal',()=> 'unused');
    display.scope_labels='off';display.instances=[{id:'context',type_id:'context-remaining',enabled:true,text:null,options:{...defaultItem(),presentation:'adaptive',label:'CTX中文👩🏽‍💻',icon:'I'}}];display.layout={mode:'explicit',rows:[['context']]};
    const environment=baseEnvironment(await presentation('en'),{home:'/sample'});
    for(let width=2;width<=80;width++){const rows=configuredRows({context_window:{remaining_percentage:50}},display,width,environment);for(const row of rows){assert(displayWidth(row)<=width);assert(row.includes('50%'));assert(row.includes('CTX中文👩🏽‍💻'));assert(!row.includes('…'));}}
    fs.writeFileSync(receipt!,JSON.stringify({languages:LANGUAGES,widths,schemes,semantic_fitting:true,scenario_previews:true,round_trip:true,save_reopen:true,installed_modules:true,model_calls:0}));
} else if (operation === 'joint-display') {
    const { defaultItem } = await load('core', 'config/display');
    const { LANGUAGES } = await load('core', 'i18n/registry');
    const { editAlignment } = await load('core', 'editor/alignments');
    const { previewRows, samplePreviewData } = await load('core', 'rendering/preview');
    const { configuredRows } = await load('core', 'rendering/items');
    const { displayWidth, strip, styledUnits } = await load('core', 'rendering/layout');
    const { presentation, baseEnvironment } = await load('cli', 'rendering/environment');
    const { ConfigurationService } = await load('cli', 'config/service');
    const service = new ConfigurationService({ configDir: config, launch: { executable: process.execPath, args: [join(modules!, 'statusline-cli/dist/src/entry.js')] }, hostVersion: () => null });
    const sampleHome = '/test/中文/é/👩🏽‍💻', widths = [40,80,120];
    for (const language of LANGUAGES) {
        const current = service.read(); let d = current.display;
        d.instances = ['text','context-used','current-dir','context-used'].map((type_id, index) => ({ id: 'joint-' + index, type_id, enabled: true, text: type_id === 'text' ? '中文 日本語 한글 é 👩🏽‍💻' : null,
            options: { ...defaultItem(), foreground_gradient: ['#22d3ee','#3b82f6'], background_gradient: ['#112233','#445566'], ...(type_id === 'current-dir' ? {link:'on'} : {}) } }));
        d.groups = []; d.layout = { mode: 'explicit', rows: [['joint-0','joint-1'],['joint-2','joint-3']] };
        d.use_colors = true; d.scope_labels = 'off'; d.separator_style = 'powerline'; d.directory_style = 'basename'; d.statusline_language = language;
        d = editAlignment(d, 'joint', [[{kind:'instance',id:'joint-0'},{kind:'instance',id:'joint-2'}],[{kind:'instance',id:'joint-1'},{kind:'instance',id:'joint-3'}]]);
        service.apply({display:d,host:current.host},current.revision);
        const reopened = service.read().display; assert.deepEqual(reopened,d);
        const environment = baseEnvironment(await presentation(language), {home:sampleHome}), payload = samplePreviewData(sampleHome);
        for (const width of widths) {
            const actual = configuredRows(payload,reopened,width,environment);
            assert.deepEqual(previewRows(reopened,width,environment,sampleHome),actual);
            assert(actual.length > 0 && actual.every((row:string)=>displayWidth(row)<=width));
            if (width === 120) {
                assert(actual.map(strip).join('\n').includes('中文 日本語 한글 é 👩🏽‍💻'));
                assert(actual.flatMap(styledUnits).some((unit:any)=>unit.link));
            }
        }
    }
    fs.writeFileSync(receipt!,JSON.stringify({languages:LANGUAGES,widths,cases:LANGUAGES.length*widths.length,installed_modules:true,saved_reopened:true,preview_matches:true}));
}
else if (operation === 'draft-reuse') {
    const { LANGUAGES } = await load('core','i18n/registry');
    const { defaultItem } = await load('core','config/display');
    const { Editor, copyDraft } = await load('core','editor/draft');
    const { reuseDraft } = await load('core','editor/reuse');
    const { changesKey } = await load('core','editor/change-review');
    const { parseResponse, requestText, BackendError } = await load('core','editor/backend');
    const { State } = await load('tui','state'), { Session } = await load('tui','session');
    const { ConfigurationService } = await load('cli','config/service'), { ConfigurationProtocol } = await load('cli','ui/protocol'), { previewAdapter } = await load('cli','rendering/preview');
    const { ProfileService } = await load('cli','config/profiles');
    const { exportText, importText } = await load('core','config/transfer');
    const { ITEMS } = await load('core','config/catalog');
    const service=new ConfigurationService({configDir:config,launch:{executable:process.execPath,args:[join(modules!,'statusline-cli/dist/src/entry.js')]},hostVersion:()=>null});
    const protocol=new ConfigurationProtocol(service,await previewAdapter());let loseReply=false,applyAttempts=0;
    const backend={request(operation:string,payload:unknown={}){if(operation==='apply')applyAttempts++;const r=protocol.handle(requestText(operation,payload),(error:unknown)=>{throw error;});const result=parseResponse(operation,{exitCode:r.status,stdout:JSON.stringify(r.response),stderr:''});if(operation==='apply'&&loseReply){loseReply=false;throw new BackendError('io_error','Reply lost after commit');}return result;}};
    for(const language of LANGUAGES){
        const first=service.read(),d=first.display;
        d.instances=['a','b','c','d'].map(id=>({id,type_id:'model',enabled:true,text:null,options:defaultItem()}));d.groups=[{id:'g1',member_ids:['a','b'],primary_id:'a',link_visibility:true,shared_powerline:true},{id:'g2',member_ids:['c','d'],primary_id:'c',link_visibility:false,shared_powerline:true}];
        d.layout={mode:'explicit',rows:[['a','b'],['c','d']],alignments:[{id:'table',columns:[[{kind:'group',id:'g1'},{kind:'group',id:'g2'}]]}]};d.statusline_language=language;
        service.apply({display:d,host:first.host},first.revision);
        const target={kind:'user'},state=new State(backend.request('describe'),backend.request('read',{target}),language),e=state.editor,session=new Session(state,backend),base=copyDraft(e.draft);
        e.selected.main='b';state.key({key:'x',ctrl:true});assert(e.structureProposal);assert.deepEqual(e.draft,base);state.key({key:'a'});assert.equal(e.history.undo.length,1);state.key({key:'z',ctrl:true});assert.deepEqual(e.draft,base);
        e.selected.main='a';state.key({key:'d',ctrl:true});const duplicated=copyDraft(e.draft);state.key({key:'z',ctrl:true});assert.deepEqual(e.draft,base);state.key({key:'r',ctrl:true});assert.deepEqual(e.draft,duplicated);
        const source=copyDraft(e.draft);source.display.instances[0].options.foreground='#abcdef';source.display.instances[0].options.label='中文 👩‍💻';
        const pasted=reuseDraft(e.draft,source,{kind:'style',scope:'main',from_scope:'main',from_id:'a',to_ids:['a'],fields:['foreground','label']},()=>'',ITEMS);assert.equal(pasted.blocked.length,0);e.commitDraft(pasted.draft);
        let serial=0;const reused=reuseDraft(e.draft,base,{kind:'groups',scope:'main',group_ids:['g1'],references:'expand',explicit:true},()=> 'import-'+ ++serial,ITEMS);assert.equal(reused.blocked.length,0);e.commitDraft(reused.draft);assert.equal(e.draft.display.groups.length,4);e.undo();assert.equal(e.draft.display.groups.length,2);e.undo(true);assert.equal(e.draft.display.groups.length,4);
        for(const width of [40,80,120]){const preview=backend.request('preview',{draft:e.draft,width});assert(preview.main.length);assert.deepEqual(importText(exportText(e.draft),e.draft),e.draft);}
        const outside=service.read();outside.display.palette=outside.display.palette==='ansi'?'default':'ansi';service.apply({display:outside.display,host:outside.host},outside.revision);
        const retained=copyDraft(e.draft),history=JSON.stringify(e.history),baseline=JSON.stringify(e.baseline),attempts=applyAttempts;
        await assert.rejects(session.save(),(error:any)=>error.code==='profile_conflict');assert.equal(applyAttempts,attempts+1);assert.equal(e.saveState,'idle');assert.equal(e.pendingSave,null);
        assert.deepEqual(e.draft,retained);assert.equal(JSON.stringify(e.history),history);assert.equal(JSON.stringify(e.baseline),baseline);assert.deepEqual(e.changeReview?.current?.configuration?.target,target);
        changesKey(e,{key:'k'},language,70,16);await session.save();assert.deepEqual(backend.request('read',{target}).draft,retained);assert.equal(e.history.undo.length,0);
        const unknown=copyDraft(e.draft);unknown.display.theme=unknown.display.theme==='light'?'classic':'light';e.commitDraft(unknown);loseReply=true;await assert.rejects(session.save());assert.equal(e.saveState,'unknown');assert.equal(e.undo(),false);await session.reconcile();assert.equal(e.saveState,'idle');assert.deepEqual(e.draft,unknown);assert.equal(e.history.undo.length,0);
        const portable=copyDraft(base);portable.display.instances[0].type_id='external-value';portable.display.instances[0].source={binding:'foreign',hint:'Imported queue'};serial=0;const unbound=reuseDraft(base,portable,{kind:'groups',scope:'main',group_ids:['g1'],references:'exclude',explicit:false},()=> 'unbound-'+ ++serial,ITEMS);assert.equal(unbound.unresolved.length,1);assert.equal(unbound.draft.display.instances.find((n:any)=>n.id===unbound.mappings.instances.a).source.binding,null);
        assert.equal(typeof Editor,'function');
    }
    const profiles=new ProfileService(service),library=profiles.mutate({action:'save',name:'Installed conflict profile',display:service.read().display,bind_path:config,expected_revision:profiles.read().revision});
    const profile=library.profiles.find((row:any)=>row.name==='Installed conflict profile');assert(profile);
    const { layoutPath } = await load('cli', 'config/layout');
    const files=()=>['settings.json','claude-statusline.json','claude-statusline-profiles.json'].map(name=>{
        const path=layoutPath(config!,name);return {name,bytes:fs.readFileSync(path,'hex'),mode:fs.statSync(path).mode&0o777};
    });
    for(const target of [{kind:'profile',id:profile.id},{kind:'project',path:config}]) {
        const state=new State(backend.request('describe'),backend.request('read',{target})),e=state.editor,session=new Session(state,backend);
        const candidate=copyDraft(e.draft);candidate.display.use_colors=!candidate.display.use_colors;e.commitDraft(candidate);
        const baseline=JSON.stringify(e.baseline),history=JSON.stringify(e.history),winner=profiles.readTarget(target);
        winner.display.theme=winner.display.theme==='light'?'classic':'light';profiles.applyTarget({display:winner.display,host:winner.host},winner.revision,target);
        const saved=files(),attempts=applyAttempts;
        await assert.rejects(session.save(),(error:any)=>error.code==='profile_conflict');
        assert.equal(applyAttempts,attempts+1);assert.equal(e.saveState,'idle');assert.equal(e.pendingSave,null);assert.deepEqual(e.draft,candidate);
        assert.equal(JSON.stringify(e.baseline),baseline);assert.equal(JSON.stringify(e.history),history);assert.deepEqual(e.changeReview?.current?.configuration?.target,target);assert.deepEqual(files(),saved);
        await session.key({key:'q'});assert.equal(await session.key({key:'escape'}),null);assert.equal(state.exitChoice,'keep');
        await session.key({key:'down'});assert.equal((await session.key({key:'return'})).outcome,'cancelled');assert.deepEqual(files(),saved);assert.equal(applyAttempts,attempts+1);
    }
    fs.writeFileSync(receipt!,JSON.stringify({languages:LANGUAGES,widths:[40,80,120],history:true,atomic_repairs:true,style_fields:true,group_closure:true,unbound_sources:true,conflict_retry:true,unknown_reconciliation:true,save_reopen:true,installed_modules:true,model_calls:0}));
}
else if (operation === 'modules') {
    const [core, platform, clocks, tui] = await Promise.all([load('core', 'integration/binding'), load('platform', 'launch'), load('platform', 'clocks'), load('tui', 'session')]);
    const sample = clocks.sample();
    fs.writeFileSync(receipt!, JSON.stringify({ same_binding: core.binding === platform.binding, literal_argv: core.binding({ backendExecutable: process.execPath, backendArgs: '["中文 & $`/entry.js"]' }).args, clock_available: !!sample.boot_id && typeof sample.boot_ns === 'bigint' && sample.boot_ns > 0n, tui: typeof tui.Session === 'function' }));
}
else if (operation === 'crash') {
    const { observeTransactions } = await load('cli', 'recovery/journal');
    const { ConfigurationService } = await load('cli', 'config/service');
    const service = new ConfigurationService({ configDir: config, launch: { executable: process.execPath, args: [join(modules!, 'statusline-cli/dist/src/entry.js')] }, hostVersion: () => null });
    const before = service.read();
    before.display.use_colors = !before.display.use_colors;
    before.host.padding = 3;
    observeTransactions((stage: string) => { if (stage === 'applied:0')
        process.kill(process.pid, 'SIGKILL'); });
    service.apply({ display: before.display, host: before.host }, before.revision);
}
else if (operation === 'official' || operation === 'prepare-host') {
    const { PROTOCOL_VERSION } = await load('core', 'contracts/ui');
    const { installContext, install, uninstall } = await load('cli', 'integration/install');
    const { doctor } = await load('cli', 'integration/doctor');
    const { NATIVE, RUNTIME, AGENT_ROWS } = await load('cli', 'integration/model');
    const { PluginHost } = await load('platform', 'plugin-host');
    const { pending } = await load('cli', 'recovery/journal');
    const { spawnSync } = await import('node:child_process');
    const request: { host: LaunchSpec; version: readonly number[]; launch?: LaunchSpec; restartModule?: string } =
        JSON.parse(fs.readFileSync(choice!, 'utf8'));
    const host: import('@fbincon/statusline-platform/plugin-host').PluginHost = new PluginHost(config, request.host);
    const { atomicWrite }: typeof import('@fbincon/statusline-platform/files') = await load('platform', 'files');
    const verified: string[] = [];
    // Keep progress separate from the enclosing official worker's phase stream.
    const progress = (active_step: string) => {
        if (operation === 'official') atomicWrite(receipt!, JSON.stringify({
            host_version: request.version, verified, active_step, elapsed_ms: Math.round(performance.now()), model_calls: 0,
        }));
    };
    const checkpoint = (step: string, next: string) => {
        verified.push(step);
        progress(next);
    };
    progress('initial-install');
    const entry = join(modules!, 'statusline-cli/dist/src/entry.js'), launch = request.launch ?? { executable: process.execPath, args: [entry] };
    fs.mkdirSync(config!, { recursive: true, mode: 0o700 });
    fs.writeFileSync(join(config!, 'settings.json'), '{"env":{"KEEP":"yes"}}\n', { mode: 0o600 });
    const context = installContext(config, launch, request.version, undefined, () => host);
    const firstInstall = () => install(context, { native: true, external: true, nativeTiming: request.version[2]! >= 289, liveMetrics: false });
    const first = operation === 'prepare-host' ? firstInstall()
        : (await load('cli', 'config/layout')).withLayout(config, 'legacy', firstInstall);
    if (first.failed) {
        const observed: Record<string, unknown> = {};
        try { observed.inventory = host.listing(); } catch (error) { observed.inventory_error = String(error); }
        try { observed.binding = host.run(['configure', NATIVE.plugin, '--json'], undefined, true); } catch (error) { observed.binding_error = String(error); }
        const journals = pending(config).map((path: string) => {
            const row = JSON.parse(fs.readFileSync(path, 'utf8'));
            return { action: row.action, kind: row.kind, phase: row.phase, args: row.args, values: row.values };
        });
        const failure = { messages: first.messages, journals, observed };
        if (operation === 'prepare-host') fs.writeFileSync(receipt!, JSON.stringify({ failed: true, ...failure }));
        throw new Error(JSON.stringify(failure));
    }
    if (operation === 'prepare-host') {
        fs.writeFileSync(receipt!, JSON.stringify({ installed: true }));
    }
    else {
        const root = config!;
        const specs: ModSpec[] = [NATIVE, RUNTIME, AGENT_ROWS].filter(spec => spec && request.version[2]! >= spec.minimum[2]);
        const { layoutOf, layoutPath, rolePath }: typeof import('@fbincon/statusline-cli/config/layout') = await load('cli', 'config/layout');
        const sameFile = (path: string) => ({ bytes: fs.readFileSync(path), mode: fs.statSync(path).mode & 0o777 });
        const registry = rolePath(root, 'plugin-registry');
        // Older hosts may keep a different on-disk format. The live official
        // inventory below still verifies their installations. This assertion
        // uses the v2 registry written by the real host, without rewriting it.
        if (fs.existsSync(registry) && JSON.parse(fs.readFileSync(registry, 'utf8')).version === 2) {
            progress('installed-plugin-preview');
            const evidence = rolePath(root, 'plugin-evidence');
            const read = () => [registry, rolePath(root, 'marketplace-registry'), evidence, join(root, 'settings.json')]
                .map(path => fs.existsSync(path) ? sameFile(path) : null);
            const before = read();
            const preview: ChangeResult = install(context, { dryRun: true });
            assert.deepEqual(read(), before, 'Repeat install preview changed the official registry, settings or evidence');
            assert.equal(preview.failed, false, JSON.stringify(preview.messages));
            for (const spec of specs) {
                const reviewed = preview.review.plugins.find(row => row.plugin === spec.plugin);
                assert(reviewed, 'Missing install preview for ' + spec.plugin);
                assert.equal(reviewed.registration, 'present', spec.plugin);
                assert.equal(reviewed.source, 'current', spec.plugin);
                assert.equal(reviewed.cache, 'current', spec.plugin);
                assert(!reviewed.actions.some(action => ['install', 'update', 'uninstall', 'refresh-marketplace'].includes(action)), spec.plugin);
            }
            assert(!preview.review.files.some(file => file.path === evidence), 'Repeat install preview planned to replace plugin evidence');
        }
        progress('repeat-install');
        const repeat = install(context);
        if (repeat.failed || repeat.changed)
            throw new Error('Official installed repeat is not idempotent');
        progress('doctor');
        const diagnostics = doctor(context);
        if (diagnostics.some((row: any) => row.level === 'ERROR'))
            throw new Error(JSON.stringify(diagnostics));
        const { cacheOwned, owner, registered }: typeof import('@fbincon/statusline-cli/integration/mod-ownership') = await load('cli', 'integration/mod-ownership');
        const { readPluginPreferences }: typeof import('@fbincon/statusline-cli/integration/plugin-preferences') =
            await load('cli', 'integration/plugin-preferences');
        const { resolvedPath, normalizedPath }: typeof import('@fbincon/statusline-platform/commands') =
            await load('platform', 'commands');
        const { main }: typeof import('@fbincon/statusline-cli/main') = await load('cli', 'main');
        const unrelatedPath = join(root, 'statusline', 'user-note.txt');
        fs.mkdirSync(join(root, 'statusline'), { mode: 0o700 });
        fs.writeFileSync(unrelatedPath, 'unrelated fixture data\n', { mode: 0o600 });
        const unrelated = sameFile(unrelatedPath);
        const pluginInventory = (enabled: boolean, allowDetachedRows = false) => {
            const [markets, plugins] = host.listing();
            return specs.map(spec => {
                const marker = owner(root, spec, context.io);
                const [market, installed] = registered(root, spec, markets, plugins, marker);
                if (!installed && allowDetachedRows && spec === AGENT_ROWS) {
                    assert.equal(enabled, false);
                    return { name: spec.name, registered: false };
                }
                assert(market && installed && marker, 'Missing official registration for ' + spec.name);
                assert.equal(installed.enabled, enabled, 'Unexpected official enabled state for ' + spec.name);
                const registeredPath = markets.find(row => row.name === spec.marketplace)?.path;
                assert(typeof registeredPath === 'string', 'Missing official marketplace path');
                const expectedPath = layoutOf(root) === 'legacy' ? join(root, spec.name)
                    : join(root, 'claude-statusline', 'marketplaces', spec.name);
                assert.equal(normalizedPath(resolvedPath(registeredPath)), normalizedPath(resolvedPath(expectedPath)));
                cacheOwned(root, spec, installed, marker, context.io, true);
                const { inputs } = host.run(['configure', spec.plugin, '--json'], undefined, true) as { inputs: Record<string, string> };
                assert.equal(inputs.backendExecutable, launch.executable);
                assert.deepEqual(JSON.parse(inputs.backendArgs!), launch.args);
                if (spec === AGENT_ROWS) assert(inputs.installationId, 'AgentRow Mod lacks an installation identity');
                return { name: spec.name, registered: true, cache_verified: true, enabled, inputs };
            });
        };
        async function migrateLayout(to: 'current' | 'legacy') {
            async function invoke(extra: string[]) {
                let stdout = '', stderr = '';
                const status = await main(['--language', 'en', 'migrate', '--config-dir', root,
                    ...(to === 'legacy' ? ['--to', 'legacy'] : []), ...extra], {
                    launch, hostVersion: () => request.version, installation: { host: () => host },
                    stdout: text => { stdout += text; }, stderr: text => { stderr += text; },
                });
                assert.equal(status, 0, stdout + stderr);
                return stdout;
            }
            const display = layoutPath(root, 'claude-statusline.json');
            const settingsPath = join(root, 'settings.json'), previousSettings = sameFile(settingsPath);
            const originalDisplay = sameFile(display);
            const productRoot = join(root, 'claude-statusline'), productRootPresent = fs.existsSync(productRoot);
            const { expected_revision: revision } = JSON.parse(await invoke(['--dry-run', '--json']));
            assert.match(revision, /^[a-f0-9]{64}$/u);
            assert.deepEqual(sameFile(display), originalDisplay);
            assert.deepEqual(sameFile(settingsPath), previousSettings);
            assert.equal(fs.existsSync(productRoot), productRootPresent);
            assert.notEqual(layoutOf(root), to);
            await invoke(['--expected-revision', revision, '--yes']);
            assert.equal(layoutOf(root), to);
            const expectedDisplay = to === 'legacy' ? join(root, 'claude-statusline.json')
                : join(productRoot, 'config', 'display.json');
            assert.equal(layoutPath(root, 'claude-statusline.json'), expectedDisplay);
            assert.deepEqual(sameFile(expectedDisplay), originalDisplay);
            assert.deepEqual(sameFile(unrelatedPath), unrelated);
            assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).env.KEEP, 'yes');
        }
        const ui = (operation: string, payload: unknown = {}) => {
            const result = spawnSync(process.execPath, [entry, 'ui', '--config-dir', config!], { env: process.env, input: JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation, payload }), encoding: 'utf8', timeout: 15000 });
            if (result.status !== 0)
                throw new Error(result.stderr + result.stdout);
            const value = JSON.parse(result.stdout);
            if (value.protocol_version !== PROTOCOL_VERSION || !value.result)
                throw new Error('Installed UI protocol mismatch');
            return value.result;
        };
        progress('editor-protocol');
        ui('describe');
        const current = ui('read');
        current.draft.display.use_colors = false;
        ui('preview', { draft: current.draft, width: 80 });
        const explanation = ui('explain', { draft: current.draft, scope: 'main', width: 80 });
        if (!explanation.sample || explanation.actual_availability !== 'not_observed' || !Array.isArray(explanation.instances))
            throw new Error('Installed explanation contract mismatch');
        ui('apply', { draft: current.draft, expected_revision: current.revision });
        assert.equal(layoutOf(root), 'legacy');
        const legacy = pluginInventory(true);
        checkpoint('legacy-installed', 'migrate-current');
        await migrateLayout('current');
        const migrated = pluginInventory(true);
        assert.deepEqual(migrated, legacy, 'Migration changed an enabled plugin binding');
        const migratedDisplay = ui('read');
        assert.equal(migratedDisplay.draft.display.use_colors, false);
        checkpoint('current-layout-verified', request.restartModule && specs.includes(AGENT_ROWS) ? 'start-migrated-session' : 'host-opt-outs');
        const restartModule = request.restartModule && specs.includes(AGENT_ROWS)
            ? await import(request.restartModule) as { officialRestart: typeof officialRestart } : null;
        const restart = restartModule?.officialRestart;
        const enabledSession = restart ? await restart(request.host, root, 'migrated session') : null;
        if (enabledSession) checkpoint('migrated-session-started', 'host-opt-outs');

        for (const spec of specs) host.run(['disable', spec.plugin, '--scope', 'user', '--json']);
        const disabled = install(context);
        assert.equal(disabled.failed, false, JSON.stringify(disabled));
        assert.equal(disabled.nativeState, 'plugin-disabled');
        pluginInventory(false, true);
        const intended = specs.map(spec => spec.name).sort();
        const disabledChoices = () => [...readPluginPreferences(context).disabled].sort();
        assert.deepEqual(disabledChoices(), intended);
        checkpoint('host-opt-outs-verified', 'disconnect');
        const removed = uninstall(context);
        assert.equal(removed.failed, false, JSON.stringify(removed));
        assert.deepEqual(pending(root), []);
        const [detachedMarkets, detachedPlugins] = host.listing();
        for (const spec of specs) {
            assert(!detachedMarkets.some(row => row.name === spec.marketplace), 'Owned marketplace survived disconnect');
            assert(!detachedPlugins.some(row => row.id === spec.plugin), 'Owned plugin survived disconnect');
        }
        assert.deepEqual(disabledChoices(), intended);
        checkpoint('integration-disconnected', 'reattach');
        const reattached = install(context);
        assert.equal(reattached.failed, false, JSON.stringify(reattached));
        assert.deepEqual(disabledChoices(), intended);
        if (restart) progress('start-reattached-session');
        const disabledSession = restart ? await restart(request.host, root, 'reattached session') : null;
        if (disabledSession?.reported_plugins)
            for (const spec of specs)
                assert(!disabledSession.reported_plugins.some(name => name === spec.name || name === spec.plugin),
                    'Disabled plugin appeared in restarted session: ' + spec.name);
        const reattachedPlugins = pluginInventory(false, true);
        checkpoint('reattached-opt-outs-verified', 'migrate-legacy');
        await migrateLayout('legacy');
        const downgradedPlugins = pluginInventory(false, true);
        assert.deepEqual(disabledChoices(), intended);
        assert.deepEqual(pending(root), []);
        checkpoint('legacy-layout-restored', 'uninstall');
        const cleaned = uninstall(context);
        assert.equal(cleaned.failed, false, JSON.stringify(cleaned));
        assert.deepEqual(pending(root), []);
        assert.equal(JSON.parse(fs.readFileSync(join(root, 'settings.json'), 'utf8')).env.KEEP, 'yes');
        const summarize = (plugins: ReturnType<typeof pluginInventory>) => plugins.map(({ inputs, ...plugin }) => plugin);
        atomicWrite(receipt!, JSON.stringify({
            host_version: request.version, installed_mods: specs.map(spec => spec.name),
            idempotent: true, bindings: true, native_protocol_save: true, user_disabled_preserved: true,
            removed_owned_only: true, pending: 0, model_calls: 0,
            layout_transition: { verified, migrated: summarize(migrated), reattached: summarize(reattachedPlugins), opt_outs: intended,
                downgraded: summarize(downgradedPlugins), enabled_session: enabledSession, disabled_session: disabledSession },
        }));
    }
}
else if (operation === 'setup-console') {
    const { main } = await load('cli', 'main');
    process.exitCode = await main(['--language', 'en', 'setup', '--config-dir', config!], { hostVersion: () => [2, 1, 258] });
}
else if (operation === 'windows-editor' || operation === 'windows-setup') {
    fs.writeFileSync(receipt!,JSON.stringify({stage:'loading_console_adapter',pid:process.pid}),{mode:0o600});
    const { library, nativeApi } = await load('platform', 'native'), k = library('kernel32.dll');
    const input = k.func('void *CreateFileW(const char16_t *name, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)')('CONIN$', 0xc0000000, 3, null, 3, 0, null);
    if (!input || nativeApi().address(input) === 0xffffffffffffffffn)
        throw new Error('Cannot open the new console input');
    const mode = () => { const value = [0]; if (!k.func('bool GetConsoleMode(void *handle, _Out_ uint32_t *mode)')(input, value))
        throw new Error('GetConsoleMode failed'); return value[0]; };
    const before = mode(), columns = process.stdout.columns || 80, rows = process.stdout.rows || 24, chunks: string[] = [];
    const outputMode = () => {
        const value = [0], handle = k.func('void *GetStdHandle(uint32_t kind)')(0xfffffff5);
        if (!k.func('bool GetConsoleMode(void *handle, _Out_ uint32_t *mode)')(handle, value)) throw new Error('Cannot read console output mode');
        return value[0];
    };
    if (choice === 'preview-cancel' || choice === 'color-cancel') {
        const output = k.func('void *GetStdHandle(uint32_t kind)')(0xfffffff5);
        if (!k.func('bool SetConsoleMode(void *handle, uint32_t mode)')(output, outputMode()! & ~4)) throw new Error('Cannot prepare VT-disabled fixture');
    }
    const beforeOutput = outputMode();
    const navigationKeys: Record<string, number> = { '\x1b[A': 0x26, '\x1b[B': 0x28, '\x1b[F': 0x23 };
    const sendKeys = (keys: string) => {
        const strokes = keys.match(/\x1b\[[ABF]|[\s\S]/gu) ?? [];
        const records = Buffer.alloc(strokes.length * 40);
        for (const [i, key] of strokes.entries()) {
            const navigation = navigationKeys[key], code = navigation ? 0 : key.charCodeAt(0);
            const ctrl = code === 3 || code === 7 || code === 19;
            const virtualKey = navigation ?? (ctrl ? 0x40 + code : key.toUpperCase().charCodeAt(0));
            for (let down = 0; down < 2; down++) {
                const offset = i * 40 + down * 20;
                records.writeUInt16LE(1, offset); records.writeInt32LE(down === 0 ? 1 : 0, offset + 4);
                records.writeUInt16LE(1, offset + 8); records.writeUInt16LE(virtualKey, offset + 10);
                records.writeUInt16LE(code, offset + 14); records.writeUInt32LE(ctrl ? 8 : 0, offset + 16);
            }
        }
        const count = strokes.length * 2, written = [0];
        if (!k.func('bool WriteConsoleInputW(void *handle, void *records, uint32_t count, _Out_ uint32_t *written)')(input, records, count, written) || written[0] !== count) throw new Error('WriteConsoleInputW did not send every key record');
    };
    const { t } = await load('core', 'i18n/messages');
    const draftSample = t('preview.subject.draft', 'en');
    const { layoutPath } = await load('cli', 'config/layout');
    const journey: ReturnType<typeof installedEditorJourney> | null = journeyModule
        ? (await import(pathToFileURL(journeyModule).href)).installedEditorJourney(choice, draftSample, (name: string) => layoutPath(config!, name)) : null;
    const discardEditor = operation === 'windows-editor' && !journey;
    const setupPreview = operation === 'windows-setup' && choice === 'preview-cancel';
    const setupSection = (section: string) => t('setup.quick', 'en') + ' · ' + t('quick.' + section, 'en');
    const chooseScheme = t('setup.choose', 'en');
    const setupPreviewSteps = [
        { name: 'checks', visible: [t('setup.checks', 'en')], keys: '\r' },
        { name: 'choice', visible: [t('setup.choice', 'en'), chooseScheme], keys: '\x1b[F' },
        { name: 'scheme-selected', visible: [t('setup.choice', 'en'), '> ' + chooseScheme], keys: '\r' },
        { name: 'browse', visible: [setupSection('scenario'), t('preview.subject.preset', 'en')], keys: 'a' },
        { name: 'appearance', visible: [setupSection('appearance'), t('fields.global.theme.label', 'en') + ':'], keys: '\x1b' },
    ];
    const setupPreviewFrames: string[] = [];
    let lastSetupPreviewFrame = -1, discardConfirmed = false, setupConfirmationScheduled = false;
    let scheduled = false, timer: NodeJS.Timeout | undefined;
    // The production editor can move to an independent runtime. Preserve its
    // real console handles and record its writes through a fixture-only preload,
    // rather than replacing TTY streams with pipes or observing only this parent.
    const capturedPath=join(config!,'editor-child-output.ansi'),preload=join(config!,'editor-output-preload.mjs');
    fs.writeFileSync(capturedPath,'',{mode:0o600});
    // Preserve Node's lazy TTY initialization too: accessing stdout in this
    // preload would itself change the inherited console flags before capture.
    fs.writeFileSync(preload,`import fs from 'node:fs';const seen=new WeakSet();for(const name of ['stdout','stderr']){const descriptor=Object.getOwnPropertyDescriptor(process,name);Object.defineProperty(process,name,{...descriptor,get(){const stream=descriptor.get.call(process);if(!seen.has(stream)){seen.add(stream);const write=stream.write.bind(stream);stream.write=(chunk,...args)=>{fs.appendFileSync(${JSON.stringify(capturedPath)},chunk);return write(chunk,...args);};}return stream;}});}\n`,{mode:0o600});
    const nodeOptions=process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS=[nodeOptions,'--import='+pathToFileURL(preload).href].filter(Boolean).join(' ');
    const capturedOutput=()=>chunks.join('')+fs.readFileSync(capturedPath,'utf8');
    const observeOutput=()=>{
        const output=capturedOutput();
        if (journey) {
            const keys = journey.next(output);
            if (keys !== null) sendKeys(keys);
            return;
        }
        if (setupPreview) {
            // This fixture can already have a saved display, so Continue need not select the scheme.
            // Wait for a fresh frame after each key to verify the choice before opening it.
            const step = setupPreviewSteps[setupPreviewFrames.length], frameStart = output.lastIndexOf('\x1b[H');
            if (step && frameStart > lastSetupPreviewFrame &&
                step.visible.every(label => stripVTControlCharacters(output.slice(frameStart)).includes(label))) {
                lastSetupPreviewFrame = frameStart;
                setupPreviewFrames.push(step.name);
                setTimeout(() => sendKeys(step.keys), 50);
            }
            return;
        }
        const visible = stripVTControlCharacters(output);
        if (!scheduled && visible.includes(operation === 'windows-setup' ? t('setup.checks', 'en') : draftSample)) {
            scheduled = true;
            setTimeout(() => {
                const keys = operation === 'windows-setup' ? choice === 'cancel' ? '\x1b' : '\r\r\r'
                    : ' \x1b';
                sendKeys(keys);
            }, 50);
        }
        if (operation === 'windows-setup' && (choice === 'save' || choice === 'integrate') &&
            !setupConfirmationScheduled && visible.includes(t('setup.review', 'en'))) {
            setupConfirmationScheduled = true;
            setTimeout(() => sendKeys((choice === 'save' ? '\x1b[B' : '') + '\r'), 50);
        }
        // This action fits the narrowest editor, even when the dialog title is clipped.
        if (discardEditor && !discardConfirmed && output.replace(/\x1b\[[0-9;]*m/gu, '').includes('Discard changes and close')) {
            discardConfirmed = true; setTimeout(() => sendKeys('\x1b[B\r'), 50);
        }
    };
    const write = process.stdout.write.bind(process.stdout);
    (process.stdout.write as any) = (chunk: any, ...args: any[]) => {
        const value = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
        chunks.push(value);
        observeOutput();
        return (write as any)(chunk, ...args);
    };
    const poll=setInterval(observeOutput,25);
    timer = setTimeout(() => {
        const waitingFor = setupPreview ? setupPreviewSteps[setupPreviewFrames.length]?.name : journey?.waitingFor;
        fs.writeFileSync(receipt!, JSON.stringify({ error: 'Editor console timed out', operation, choice, columns, rows, scheduled, discardConfirmed,
            waiting_for: waitingFor, ...(setupPreview && { setup_preview_frames: setupPreviewFrames }), output: capturedOutput().slice(-2000) }));
        process.exit(1);
    }, 10000);
    fs.writeFileSync(receipt!,JSON.stringify({stage:'loading_editor',pid:process.pid}),{mode:0o600});
    try {
        const { main } = await load('cli', 'main');
        const status = await main(['--language', 'en', operation === 'windows-setup' ? 'setup' : 'configure', '--config-dir', config!],
            operation === 'windows-setup' ? { hostVersion: () => [2, 1, 258] } : {});
        if (journey) {
            assert(journey.complete, 'Windows editor exited before ' + journey.waitingFor);
            discardConfirmed = choice === 'cancel';
        }
        fs.writeFileSync(receipt!, JSON.stringify({ status, input_tty: true, discard_confirmed: discardConfirmed,
            ...(setupPreview && { setup_preview_frames: setupPreviewFrames }),
            before_mode: before, after_mode: mode(), before_output_mode: beforeOutput, after_output_mode: outputMode(),
            environment:{TERM:process.env.TERM??null,COLORTERM:process.env.COLORTERM??null,NO_COLOR:process.env.NO_COLOR??null}, columns, rows, output: capturedOutput() }));
        process.exitCode = status;
    }
    finally {
        clearTimeout(timer);
        clearInterval(poll);
        if(nodeOptions===undefined)delete process.env.NODE_OPTIONS;else process.env.NODE_OPTIONS=nodeOptions;
        k.func('bool CloseHandle(void *handle)')(input);
    }
}
else
    throw new Error('Unknown installed acceptance operation');
