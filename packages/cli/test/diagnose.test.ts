import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readdirSync, existsSync, readFileSync, statSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from './final-support.js';
import { setup as runtimeSetup, observation, allFiles, pythonJson } from './runtime-support.js';
import { config, agentConfig, rendered, task } from './render-support.js';
import { DEFAULT_HOST } from '@fbincon/statusline-core/config/draft';
import { DEFAULT_ITEM } from '@fbincon/statusline-core/config/defaults';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { PROTOCOL_VERSION, type Draft } from '@fbincon/statusline-core/contracts/ui';
import { parseResponse } from '@fbincon/statusline-core/editor/backend';
import { cacheMissEvidence } from '@fbincon/statusline-core/rendering/host-fields';
import { snapshotMetrics } from '@fbincon/statusline-core/runtime/live/snapshot';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { MAX_DIAGNOSTIC_BYTES } from '@fbincon/statusline-platform/diagnostic-files';
import { t as translate } from '@fbincon/statusline-core/i18n/messages';
import { ConfigurationService } from '../src/config/service.js';
import { ConfigurationProtocol } from '../src/ui/protocol.js';
import { diagnosisAdapter } from '../src/diagnostics/service.js';
import { gitDisplayLocation, gitSessionCacheFile } from '../src/runtime/git-display-snapshot.js';
import { diagnosticText } from '../src/diagnostics/command.js';
import { hook } from '../src/runtime/hook.js';
import { render } from '../src/rendering/main.js';
import { main } from '../src/main.js';
import { SourceService } from '../src/sources/service.js';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { setField } from '@fbincon/statusline-core/config/editor-fields';

const draft = (items: string[]): Draft => ({ display: config(items), host: { ...DEFAULT_HOST, padding: 0 } });
const output = (r: ReturnType<Awaited<ReturnType<typeof diagnosisAdapter>>>) => r.output.map(row => row.spans.map(s => s.text).join('')).join('\n');
const fail = () => assert.fail('Diagnosis attempted a side effect or host process');

test('main diagnostics and live rendering use session activity, not completed prompt history', async t => {
    const f = setup(t), current = draft(['model']);
    current.display.scope_labels = 'when-subagents';
    writeFileSync(f.displayPath, pythonJson(current.display));
    const { context } = runtimeSetup(t);
    let time = 1000;
    const runtime = { ...context, configDir: f.root, nowMs: () => time,
        sample: () => ({ wall_ns: BigInt(time) * 1000000n, boot_ns: BigInt(time) * 1000000n, boot_id: 'demo' }) };
    const input = { session_id: 's', prompt_id: 'current', model: { id: 'sonnet' } };
    const payload = { draft: current, scope: 'main', width: 80, input };
    const inspect = await diagnosisAdapter(f.service, { runtime });
    const step = async (event: string, extra: Record<string, unknown> = {}) => {
        time += 100;
        await hook(() => JSON.stringify({ session_id: 's', prompt_id: 'original', hook_event_name: event, ...extra }), runtime);
    };
    const check = async (condition: 'active' | 'inactive' | 'unknown') => {
        const expected = condition === 'active' ? 'Main/Session | sonnet' : 'sonnet';
        const observed = await render(() => JSON.stringify(input), { configDir: f.root, runtime }, false, '80');
        assert.equal(observed, expected + '\n');
        const before = allFiles(runtime.runtimeRoot);
        const result = inspect(payload);
        assert.equal(result.scope_label_condition, condition);
        assert.equal(output(result), expected);
        assert.deepEqual(allFiles(runtime.runtimeRoot), before);
        assert(diagnosticText(result, 'en').includes(translate('diagnose.scope.' + condition, 'en')));
        const response = { exitCode: 0, stdout: JSON.stringify({ protocol_version: PROTOCOL_VERSION, result }), stderr: '' };
        assert.equal(parseResponse('diagnose', response).scope_label_condition, condition);
    };
    await step('UserPromptSubmit', { prompt: 'begin' });
    await check('unknown');
    await step('SubagentStart', { agent_id: 'a' });
    await step('SubagentStart', { agent_id: 'b' });
    await check('active');
    await step('SubagentStop', { agent_id: 'a' });
    await step('UserPromptSubmit', { prompt_id: input.prompt_id, prompt: 'continue' });
    await check('active');
    assert.equal(inspect({ ...payload, observed_at: new Date(1000).toISOString() }).scope_label_condition, 'unknown');
    const isolated = await diagnosisAdapter(f.service, { runtime, files: { read: fail } });
    const offline = isolated({ ...payload, include_local: false });
    assert.equal(offline.scope_label_condition, 'unknown');
    assert.equal(output(offline), 'sonnet');
    await step('SubagentStop', { agent_id: 'b', background_tasks: [{ type: 'subagent', id: 'b', status: 'running' }] });
    await check('inactive');
    current.display.scope_labels = 'off';
    assert.equal(isolated(payload).scope_label_condition, undefined);
});

test('adaptive item width limits retain semantic fitting evidence in diagnosis and sample explanations', async t => {
    const f = setup(t), adapter = await diagnosisAdapter(f.service, { files: { read: fail } });
    const before = allFiles(f.root);
    const input = { context_window: { remaining_percentage: 50 }, tasks: [task({ tokenCount: 100000 })] };
    for (const scope of ['main','subagent'] as const) for (const separator_style of ['compact','powerline'] as const) {
        let display = scope === 'main' ? config(['context-remaining']) : agentConfig(['context-remaining']);
        display.separator_style = separator_style;
        display.subagents.hide_completed = false;
        display = setField(display,'presentation','adaptive',scope,'context-remaining');
        for (const maximum of [4,14,40]) {
            const bounded = setField(display,'max_width',maximum,scope,'context-remaining');
            const current = { display: bounded, host: { ...DEFAULT_HOST, padding: 0 } };
            const actual = adapter({ draft: current, scope, width: 80, input, include_local: false });
            const actualNode = actual.instances.find(node=>node.id==='context-remaining')!;
            const sample = f.call('explain',{draft:current,scope,width:80}).response.result;
            const sampleNode = sample.instances.find((node:any)=>node.id==='context-remaining');
            assert(actualNode.evidence.some(row=>row.status==='observed'));
            assert(actualNode.reasons.some(reason=>reason.code==='indicator_bar'));
            assert(sampleNode.reasons.some((reason:any)=>reason.code==='indicator_bar'));
            for (const rows of [actualNode.rows,sampleNode.samples]) {
                assert(rows.length>0);
                const visible = rows.filter((row:any)=>row.outcome.endsWith('visible'));
                if (maximum===4) { assert(rows.some((row:any)=>row.outcome.endsWith('width_omitted')&&!row.truncated)); assert.equal(visible.length,0); }
                else {
                    assert(visible.length>0);
                    if (maximum===14) assert(visible.every((row:any)=>row.style_reasons.some((reason:any)=>reason.code==='adaptive_numeric')));
                }
            }
            if (maximum===4) assert.equal(output(actual),'');
            else assert(output(actual).includes('50%'));
        }
    }
    assert.deepEqual(allFiles(f.root),before);
});

test('extension diagnosis uses input time and preserves evidence for each instance and agent without writes', async t => {
    const f=setup(t),path=join(f.root,'extension.json'),sources=new SourceService(f.service);
    const change=(action:string,fields={})=>sources.mutate({action,id:'local',expected_revision:sources.read().revision,...fields});
    change('add',{source:{name:'Local',kind:'json',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{path}}});
    change('enable',{review_revision:sources.review('local').review_revision});
    const binding=change('bind').binding!,display=agentConfig([]);
    const first=newInstance('external-value',[]);first.source=binding;
    const second={...newInstance('external-value',[first]),source:binding};display.subagents.instances=[first,second];
    const adapter=await diagnosisAdapter(f.service,{now:()=>Date.parse('2026-10-28T12:00:00Z')});
    for(const [observed_at,status,freshness] of [['2026-10-28T10:59:00Z','observed','current'],['2026-10-28T11:00:00Z','observed','current'],['2026-10-28T10:54:59Z','stale','stale'],['2026-10-28T12:00:00Z','newer_than_input','newer_than_input'],[null,'association_unavailable','unknown']] as const) {
        writeFileSync(path,JSON.stringify({value:0,observed_at}));
        const before=allFiles(f.root);
        const result=adapter({draft:{display,host:DEFAULT_HOST},scope:'subagent',width:120,input:{session_id:'session',tasks:[task({id:'a'}),task({id:'b'})]},observed_at:'2026-10-28T11:00:00Z'});
        assert.equal(result.observed_at,'2026-10-28T11:00:00.000Z');assert.equal(result.diagnosed_at,'2026-10-28T12:00:00.000Z');
        for(const node of result.instances) {
            assert.deepEqual(node.evidence.map(e=>e.scope),['subagent:a','subagent:b']);
            assert(node.evidence.every(e=>e.status===status && e.freshness===freshness));
        }
        if(status==='newer_than_input'||status==='association_unavailable')assert(!output(result).includes('Local: 0'));
        else assert(output(result).includes('Local: 0'));
        assert.deepEqual(allFiles(f.root),before);
        const isolated=adapter({draft:{display,host:DEFAULT_HOST},scope:'subagent',width:120,input:{tasks:[task({id:'a'}),task({id:'b'})]},include_local:false});
        assert(isolated.instances.every(node=>node.evidence.every(e=>e.status==='input_only')));
        assert.deepEqual(allFiles(f.root),before);
    }
});

test('official-source synthetic payload fixtures retain their provenance and reproduce both added fields', async t => {
    const f=setup(t), adapter=await diagnosisAdapter(f.service);
    const fixture=JSON.parse(readFileSync(join(process.cwd(),'tests/fixtures/diagnostics/host-input.json'),'utf8'));
    assert.equal(fixture.source,'https://code.claude.com/docs/en/statusline');
    for(const sample of fixture.cases) {
        const r=adapter({draft:draft(['worktree','cache-miss-reason']),scope:'main',width:120,input:sample.input,include_local:false});
        if(sample.id==='linked-worktree') assert.equal(r.host_fields.worktree.selected_source,'workspace.git_worktree');
        if(sample.id==='both-worktrees') assert.equal(r.host_fields.worktree.selected_source,'worktree.name');
        if(sample.id==='cache-tools') assert.equal(r.host_fields.cache_miss.tools_added,2);
        if(sample.id==='older-host') assert.equal(output(r),'');
    }
});

test('supplied diagnosis shares real fitting, instance identity and sample isolation at 40/80/120 columns', async t => {
    const f = setup(t), adapter = await diagnosisAdapter(f.service, { now: () => 1000, files: { read: fail } });
    const current = draft(['model', 'worktree', 'cache-miss-reason', 'cache-misses']);
    current.display.instances.push({ id: 'copy', type_id: 'model', enabled: true, text: null, options: { ...DEFAULT_ITEM, formatting: {}, max_width: 5 } });
    const input = { model: { id: '中文é👩‍💻'.repeat(12) }, workspace: { git_worktree: 'linked' }, prompt_cache: { misses: 0, last_miss_cause: null } };
    for (const width of [40, 80, 120]) for (const separator_style of ['classic', 'powerline'] as const) {
        current.display.separator_style = separator_style;
        const r = adapter({ draft: current, scope: 'main', width, input, include_local: false });
        assert.equal(output(r), rendered(input, current.display, {}, width));
        assert.deepEqual(r.instances.map(i => i.id), current.display.instances.map(i => i.id));
        assert.equal(r.sample, false);
        assert.ok(r.instances.find(i => i.id === 'copy')!.rows[0]!.truncated);
        assert.ok(!JSON.stringify(r.instances).includes('sample_'));
        assert.equal(r.instances.find(i => i.type_id === 'cache-misses')!.evidence[0]!.status, 'observed');
    }
});

test('worktree fallback preserves Claude session precedence and identifies both fields', async t => {
    const f = setup(t), adapter = await diagnosisAdapter(f.service, { now: () => 1000 });
    for (const [input, expected, source] of [
        [{}, '', null], [{ workspace: { git_worktree: 'linked' } }, 'Git worktree linked', 'workspace.git_worktree'],
        [{ worktree: { name: 'claude' } }, 'Worktree claude', 'worktree.name'],
        [{ worktree: { name: 'claude' }, workspace: { git_worktree: 'linked' } }, 'Worktree claude', 'worktree.name'],
        [{ worktree: { name: 3 }, workspace: { git_worktree: 'linked' } }, 'Git worktree linked', 'workspace.git_worktree'],
    ] as const) {
        const r = adapter({ draft: draft(['worktree']), scope: 'main', width: 80, input, include_local: false });
        assert.equal(output(r), expected); assert.equal(r.host_fields.worktree.selected_source, source);
    }
});

test('cache reason handles zero, absence, null, unknown codes, invalid fields and detailed deltas', async t => {
    const f = setup(t), adapter = await diagnosisAdapter(f.service);
    assert.equal(cacheMissEvidence({}).status, 'not_observed');
    assert.equal(cacheMissEvidence({ misses: 0, last_miss_cause: null }).status, 'no_misses');
    assert.equal(cacheMissEvidence({ misses: 2, last_miss_cause: null }).status, 'unidentified');
    for (const bad of [true, [], 3, { causes: [] }, { causes: [7] }]) assert.equal(cacheMissEvidence({ last_miss_cause: bad }).status, 'invalid_field');
    const prompt_cache = { misses: 2, hit_ratio: 0.91, cache_write_tokens: 352000, last_miss_at: 100,
        last_miss_cause: { causes: ['tools_changed', 'system_prompt_changed', 'future_reason\u001b[31m'], tools_added: 0, tools_removed: 2, system_char_delta: -12 } };
    for (const language of LANGUAGES) {
        const current = draft(['cache-miss-reason', 'prompt-cache']); current.display.statusline_language = language;
        const r = adapter({ draft: current, scope: 'main', width: 500, input: { prompt_cache }, include_local: false });
        assert.ok(!output(r).includes('statusline.'));
        assert.ok(output(r).includes('future_reason')); assert.ok(!output(r).includes('\u001b'));
        assert.equal(r.host_fields.cache_miss.tools_added, 0); assert.equal(r.host_fields.cache_miss.system_char_delta, -12);
        const text = diagnosticText(r, language); assert.ok(!text.includes('diagnose.')); assert.ok(text.includes('-12'));
    }
    assert.equal(rendered({ prompt_cache }, config(['prompt-cache'])), 'cache 91% · 352K w');
});

test('diagnosis distinguishes disabled, condition-hidden, clipped and row-hidden instances', async t => {
    const f = setup(t), adapter = await diagnosisAdapter(f.service, { now: () => 1000 });
    const current = draft(['context-used', 'model']);
    current.display.instances[0]!.options = { ...DEFAULT_ITEM, formatting: {}, visibility: 'used-at-least', visibility_threshold: 90 };
    current.display.instances[1]!.enabled = false;
    const r = adapter({ draft: current, scope: 'main', width: 40, input: { context_window: { used_percentage: 10 } }, include_local: false });
    assert.equal(r.instances[0]!.rows[0]!.outcome, 'condition_hidden');
    assert.deepEqual(r.instances[1]!.rows, []); assert.ok(r.instances[1]!.reasons.some(r => r.code === 'configured_off'));
    const agent = { display: agentConfig(['status', 'name'], { hide_completed: true }), host: { ...DEFAULT_HOST } };
    const agents = adapter({ draft: agent, scope: 'subagent', width: 40, input: { tasks: [task({ status: 'completed' })] }, include_local: false });
    assert.equal(agents.instances[0]!.rows[0]!.outcome, 'row_hidden');
    assert.ok(agents.instances[0]!.evidence.some(e => e.source === 'supplied_input'));
});

test('context diagnosis distinguishes a compacted snapshot, the fallback count and missing fields', async t => {
    const f = setup(t), adapter = await diagnosisAdapter(f.service, { files: { read: fail } });
    const current = draft(['context-tokens', 'context-used', 'context-remaining']);
    const check = (context_window: Record<string, unknown>) => {
        const result = adapter({ draft: current, scope: 'main', width: 120, input: { context_window }, include_local: false });
        return { text: output(result), status: result.instances.slice(0, 3).map(node => node.evidence[0]!.status) };
    };
    const snapshot = { context_window_size: 200000, total_input_tokens: 0, remaining_percentage: 80 };
    const zero = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };
    const empty = { text: 'Context 80% left', status: ['not_observed', 'not_observed', 'observed'] };
    for (const current_usage of [null, zero]) {
        assert.deepEqual(check({ ...snapshot, current_usage }), empty);
    }
    const observed = { text: 'Context 0 / 200K · Context 80% left', status: ['observed', 'not_observed', 'observed'] };
    assert.deepEqual(check(snapshot), observed);
    assert.deepEqual(check({ ...snapshot, current_usage: { ...zero, output_tokens: 2 } }), observed);
    assert.deepEqual(check({ ...snapshot, current_usage: { ...zero, input_tokens: 1.5 } }).status,
        ['invalid_field', 'not_observed', 'observed']);
    assert.equal(check({ total_input_tokens: 50 }).status[0], 'partial');
    assert.equal(check({ ...snapshot, context_window_size: 0 }).status[0], 'invalid_field');
    assert.deepEqual(check({ used_percentage: 101, remaining_percentage: 0 }),
        { text: 'Context 0% left', status: ['not_observed', 'invalid_field', 'observed'] });
});

test('input version governs capability, invalid fields are distinct, timestamps are not inferred', async t => {
    const f = setup(t), adapter = await diagnosisAdapter(f.service, { now: () => 5000 });
    const r = adapter({ draft: draft(['cache-miss-reason', 'cache-misses']), scope: 'main', width: 80, input: { version: '2.1.200', prompt_cache: { misses: 'bad' } } });
    assert.ok(r.instances[0]!.reasons.some(r => r.code === 'unsupported_host'));
    assert.equal(r.instances[1]!.evidence[0]!.status, 'invalid_field');
    assert.equal(r.observed_at, null); assert.equal(r.instances[1]!.evidence[0]!.freshness, 'unknown');
    assert.equal(r.diagnosed_at, '1970-01-01T00:00:05.000Z');
});

test('CLI stdin/file and backend transport are read-only, localized and strict', async t => {
    const f = setup(t), root = join(f.root, 'absent'); let stdout = '', stderr = '';
    const call = async (args: string[], input = '{}') => {
        stdout = ''; stderr = '';
        return main(args, { configDir: root, hostVersion: fail, stdin: () => input, stdout: s => { stdout += s; }, stderr: s => { stderr += s; } });
    };
    assert.equal(await call(['diagnose', '--input', '-', '--json', '--input-only']), 0);
    assert.equal(JSON.parse(stdout).sample, false); assert.equal(stderr, ''); assert.ok(!existsSync(root));
    for (const input of ['{', '[]', 'null', '{"a":1,"a":2}', '{"a":NaN}']) {
        assert.equal(await call(['diagnose', '--input', '-', '--json'], input), 2); assert.ok(JSON.parse(stdout).error);
    }
    for (const flags of [[], ['--width', '0'], ['--scope', 'all'], ['--observed-at', 'yesterday'], ['--observed-at', '2026-02-30T00:00:00Z'], ['--width', '40', '--width', '80']]) {
        const args = flags.length ? ['diagnose', '--input', '-', '--json', ...flags] : ['diagnose', '--json'];
        assert.equal(await call(args), 2); assert.ok(JSON.parse(stdout).error);
    }
    const path = join(f.root, '输入 file.json'); writeFileSync(path, '\uFEFF{"model":{"id":"example"}}');
    for (const language of LANGUAGES) {
        assert.equal(await call(['--language', language, 'diagnose', '--input', path, '--input-only']), 0);
        assert.ok(!stdout.includes('diagnose.')); assert.ok(stdout.includes('example'));
    }
    assert.ok(!existsSync(root));
    const service = new ConfigurationService({ ...f.context, configDir: root, hostVersion: fail }, { ...f.io, lock: fail, write: fail, remove: fail, backup: fail });
    const protocol = new ConfigurationProtocol(service, undefined, undefined, await diagnosisAdapter(service, { files: { read: fail } }));
    const longPath = '📁'.repeat(4096);
    for (const [file, code] of [
        // A valid editor value can still exceed the operating system's path limits.
        [longPath, 'io_error'], [longPath + '📁', 'invalid_request'],
        ['📁'.repeat(2048) + 'a'.repeat(2049), 'invalid_request'], ['a\nb', 'invalid_request'],
    ] as const) {
        assert.equal(await call(['diagnose', '--input', file, '--json', '--input-only']), 2);
        const cli = JSON.parse(stdout).error;
        assert.equal(cli.code, code);
        const response = f.call('diagnose_file', { draft: draft(['model']), path: file, scope: 'main', width: 80 }, protocol);
        assert.equal(response.status, 2);
        assert.equal(response.response.error.code, code);
        assert.equal(response.response.error.localization.key, cli.localization.key);
        if (code === 'invalid_request') assert.equal(cli.localization.key, 'diagnose.error.path');
    }
    const request = { protocol_version: PROTOCOL_VERSION, operation: 'diagnose', payload: { draft: draft(['model']), scope: 'main', width: 80, input: { model: { id: 'example' } }, include_local: false } };
    const reply = protocol.handle(JSON.stringify(request), fail);
    assert.equal(reply.status, 0);
    const r = parseResponse('diagnose', { exitCode: 0, stdout: JSON.stringify(reply.response), stderr: '' }); assert.equal(output(r), 'example');
    assert.throws(() => parseResponse('diagnose', { exitCode: 0, stdout: JSON.stringify({ protocol_version: PROTOCOL_VERSION, result: { ...r, sample: true } }), stderr: '' }));
    assert.ok(!existsSync(root));
});

test('oversized diagnosis files explain the input limit without changing the file error code', async t => {
    const f = setup(t), file = join(f.root, '输入 large.json'), configDir = join(f.root, 'absent');
    writeFileSync(file, '{}', { mode: 0o640 });
    truncateSync(file, MAX_DIAGNOSTIC_BYTES + 1);
    const before = { hash: sha256(readFileSync(file)), mode: statSync(file).mode };
    const check = (error: { code: string; localization: { key: string } }, code: string) => {
        assert.equal(error.code, code);
        assert.equal(error.localization.key, 'diagnose.error.size');
    };
    let output = '', stderr = '';
    const environment = {
        configDir, hostVersion: fail, stdin: () => ' '.repeat(MAX_DIAGNOSTIC_BYTES + 1),
        stdout: (value: string) => { output += value; }, stderr: (value: string) => { stderr += value; },
    };
    assert.equal(await main(['--language', 'zh-CN', 'diagnose', '--input', file, '--json'], environment), 2);
    const fileError = JSON.parse(output).error;
    check(fileError, 'io_error');
    assert.equal(fileError.message, translate('diagnose.error.size', 'zh-CN'));
    output = '';
    assert.equal(await main(['--language', 'zh-CN', 'diagnose', '--input', '-', '--json'], environment), 2);
    const stdinError = JSON.parse(output).error;
    check(stdinError, 'invalid_request');
    assert.equal(stdinError.message, fileError.message);
    assert.equal(stderr, '');
    const protocol = new ConfigurationProtocol(f.service, undefined, undefined, fail);
    const response = f.call('diagnose_file', { draft: draft(['model']), path: file, scope: 'main', width: 80 }, protocol);
    assert.equal(response.status, 2);
    check(response.response.error, 'io_error');
    assert.deepEqual({ hash: sha256(readFileSync(file)), mode: statSync(file).mode }, before);
    assert.ok(!existsSync(configDir));
});

test('matching runtime evidence preserves zero, rejects other prompts, stale snapshots and future evidence without writes', async t => {
    const f = runtimeSetup(t); f.preferences(true); f.clock(2000000000n);
    f.apply(observation(), observation('prompt', 1, 1100, { prompt: 'p' }), observation('agents', 2, 1200, { payload: { agents: [] } }));
    const service = new ConfigurationService({ configDir: f.root, launch: { executable: process.execPath, args: [] }, hostVersion: fail });
    const adapter = await diagnosisAdapter(service, { runtime: f.context });
    const payload = { draft: draft(['active-agents', 'permission-mode', 'run-state']), scope: 'main', width: 80, input: { session_id: 's', prompt_id: 'p' } };
    const before = allFiles(f.root);
    const r = adapter(payload); assert.equal(r.instances[0]!.evidence[0]!.status, 'observed'); assert.ok(output(r).includes('0'));
    const other = adapter({ ...payload, input: { session_id: 's', prompt_id: 'other' } }); assert.equal(other.instances[0]!.evidence[0]!.status, 'prompt_mismatch');
    const absent = adapter({ ...payload, input: { session_id: 's' } }); assert.equal(absent.instances[0]!.evidence[0]!.status, 'association_unavailable');
    const future = adapter({ ...payload, observed_at: '1970-01-01T00:00:00.500Z' }); assert.equal(future.instances[0]!.evidence[0]!.status, 'newer_than_input');
    f.clock(30000000000n); const stale = adapter(payload); assert.equal(stale.instances[0]!.evidence[0]!.status, 'stale');
    assert.deepEqual(allFiles(f.root), before);
    const state = f.store.load('s')!, original = pythonJson(state); snapshotMetrics(state, null, 'p', 2000); assert.equal(pythonJson(state), original);
});

test('strict session identity, cache-only usage and missing stores never trigger collection', async t => {
    const f = setup(t), reads: string[] = [];
    const adapter = await diagnosisAdapter(f.service, { now: () => 2000, files: { read(path) {
        reads.push(path);
        if (path.includes('statusline_usage_v2')) return Buffer.from(JSON.stringify({ sessions: { s: { files: { '/example/transcript.jsonl': {} }, ids: {}, base: { i: 0, o: 0, cc: 0, cr: 0 }, token_observed: { input: true, output: true } } } }));
        if (path.includes('live')) return Buffer.from(JSON.stringify({ session_id: 'wrong' }));
        return null;
    } } });
    const payload = { draft: draft(['input-tokens', 'output-tokens']), scope: 'main', width: 80, input: { session_id: 's', transcript_path: '/example/transcript.jsonl' } };
    const r = adapter(payload); assert.ok(r.instances.filter(i => i.enabled).every(i => i.evidence[0]!.status === 'observed')); assert.ok(output(r).includes('0'));
    assert.ok(r.instances.filter(i => i.enabled).every(i => i.evidence[0]!.freshness === 'unknown'));
    assert.ok(reads.every(path => !path.endsWith('.jsonl')));
    const other = adapter({ ...payload, input: { session_id: 's', transcript_path: '/other' } }); assert.equal(other.instances[0]!.evidence[0]!.status, 'session_mismatch');
    const old = adapter({ ...payload, observed_at: '1970-01-01T00:00:01.000Z' }); assert.equal(old.instances[0]!.evidence[0]!.status, 'association_unavailable');
    assert.deepEqual(readdirSync(f.root), []);
});

test('historical run state excludes a later task snapshot and reports each source time', async t => {
    const f = runtimeSetup(t); f.preferences(true); f.clock(4000000000n);
    f.apply(observation(), observation('prompt', 1, 1100, { prompt: 'p' }));
    const directory = join(f.context.runtimeRoot, 'turns'); mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, sha256('s') + '.json'), JSON.stringify({
        schema: 1, session_id: 's', prompt_id: 'p', status: 'completed',
        started_wall_ns: 1000000000, ended_wall_ns: 3000000000,
        duration_ns: 2000000000, updated_wall_ns: 3000000000,
    }));
    const service = new ConfigurationService({ configDir: f.root, launch: { executable: process.execPath, args: [] }, hostVersion: fail });
    const adapter = await diagnosisAdapter(service, { runtime: f.context });
    const payload = { draft: draft(['run-state', 'task-timer']), scope: 'main', width: 120, input: { session_id: 's', prompt_id: 'p' } };
    const before = allFiles(f.root), historical = adapter({ ...payload, observed_at: '1970-01-01T00:00:02Z' });
    assert.ok(!output(historical).includes('completed'), output(historical));
    assert.ok(output(historical).includes('queued'), output(historical));
    assert.equal(historical.instances[1]!.evidence[0]!.status, 'newer_than_input');
    const source = historical.instances[0]!.evidence.find(e => e.source === 'task_store')!;
    assert.equal(source.status, 'newer_than_input');
    assert.equal(source.observed_at, '1970-01-01T00:00:03.000Z');
    assert.ok(output(adapter(payload)).includes('completed'));
    assert.deepEqual(allFiles(f.root), before);
});

test('task snapshot is attributable without transcript scanning, and no prompt means no latest-task fallback', async t => {
    const f = runtimeSetup(t); f.event('UserPromptSubmit', 1); f.event('Stop', 3); f.clock(4000000000n);
    const service = new ConfigurationService({ configDir: f.root, launch: { executable: process.execPath, args: [] }, hostVersion: fail });
    const adapter = await diagnosisAdapter(service, { runtime: f.context });
    const payload = { draft: draft(['task-timer']), scope: 'main', width: 80, input: { session_id: 's', prompt_id: 'p' } };
    const before = allFiles(f.root), r = adapter(payload);
    assert.ok(output(r)); assert.equal(r.instances[0]!.evidence[0]!.source, 'task_store');
    const missing = adapter({ ...payload, input: { session_id: 's' } }); assert.equal(output(missing), ''); assert.equal(missing.instances[0]!.evidence[0]!.status, 'association_unavailable');
    assert.deepEqual(allFiles(f.root), before);
});

test('task timer diagnosis explains pending reports and cached idle without writes or agent identities', async testContext => {
    const harness = runtimeSetup(testContext);
    harness.event('UserPromptSubmit', 1);
    harness.event('SubagentStart', 2, { agent_id: 'private-agent' });
    harness.event('Stop', 3, { background_tasks: [{ id: 'private-agent', type: 'subagent' }] });
    harness.event('SubagentStop', 4, { agent_id: 'private-agent' });
    harness.tasks.idle('s', 'p', 5000000000n);
    harness.clock(6000000000n);
    const service = new ConfigurationService({ configDir: harness.root, launch: { executable: process.execPath, args: [] }, hostVersion: fail });
    const adapter = await diagnosisAdapter(service, { runtime: harness.context });
    const before = allFiles(harness.root);
    const result = adapter({ draft: draft(['task-timer']), scope: 'main', width: 80, input: { session_id: 's', prompt_id: 'p' } });
    const [timer] = result.instances;
    const lifecycle = timer!.evidence.find(row => row.source === 'task_store.lifecycle')!;
    assert.equal(lifecycle.status, 'partial');
    assert.ok(lifecycle.fields.some(field => field.path === 'pending_agent_reports.count.1'));
    assert.ok(lifecycle.fields.some(field => field.path === 'waiting_for.background_reports'));
    assert.ok(lifecycle.fields.some(field => field.path === 'last_end_evidence.hook_stop'));
    assert.deepEqual(timer!.evidence.find(row => row.source === 'claude_session_registry')!.fields, [{ path: 'status.idle', status: 'observed' }]);
    assert.doesNotMatch(diagnosticText(result, 'en'), /private-agent/u);
    assert.deepEqual(allFiles(harness.root), before);
});

test('same-session Git cache is read-only, age-checked and never refreshed', async t => {
    const f = setup(t), folder = join(f.root, 'git_cache'); mkdirSync(folder);
    const value = { kind: 'ok', branch: 'topic', upstream: null, upstream_gone: false, ahead: 0, behind: 0, staged: 0, unstaged: 0, conflicts: 0, untracked: 0 };
    writeFileSync(join(folder, sha256('s') + '.json'), JSON.stringify({ version: 3, cwd: f.root, checked_ns: 1900000000, value }));
    const adapter = await diagnosisAdapter(f.service, { now: () => 2000 });
    const before = allFiles(f.root), payload = { draft: draft(['git-branch']), scope: 'main', width: 80, input: { session_id: 's', cwd: f.root } };
    assert.ok(output(adapter(payload)).includes('topic'));
    const stale = await diagnosisAdapter(f.service, { now: () => 3000 }); assert.equal(stale(payload).instances[0]!.evidence[0]!.status, 'stale');
    assert.deepEqual(allFiles(f.root), before);
});
test('read-only Git diagnosis recognizes the matching display snapshot, with age and input cutoffs', async t => {
    const f = setup(t), { context } = runtimeSetup(t);
    const query = { cwd: f.root, status: true, diff: false, base: null };
    const target = gitDisplayLocation(context, query);
    const status = { kind: 'ok', branch: 'background', upstream: null, upstream_gone: false,
        ahead: 0, behind: 0, staged: 0, unstaged: 0, conflicts: 0, untracked: 0 };
    const sample = { version: 1, key: target.key, sample: { checked: 1000, status, diff: null }, pending: null };
    mkdirSync(join(context.cacheRoot, 'git_cache'));
    writeFileSync(target.path, JSON.stringify(sample), { mode: 0o600 });
    const payload = { draft: draft(['git-branch']), scope: 'main', width: 80, input: { session_id: 's', cwd: f.root } };
    const now = await diagnosisAdapter(f.service, { runtime: context, now: () => 6000 });
    const before = allFiles(context.cacheRoot);
    assert.match(output(now(payload)), /background/u);
    assert.doesNotMatch(output(now({ ...payload, include_local: false })), /background/u);
    assert.doesNotMatch(output(now({ ...payload, input: { ...payload.input, cwd: context.cacheRoot } })), /background/u);
    const future = now({ ...payload, observed_at: new Date(999).toISOString() });
    assert.equal(future.instances[0]!.evidence[0]!.status, 'newer_than_input');
    const expired = await diagnosisAdapter(f.service, { runtime: context, now: () => 9000 });
    assert.equal(expired(payload).instances[0]!.evidence[0]!.status, 'stale');
    assert.deepEqual(allFiles(context.cacheRoot), before);
    assert.equal(existsSync(target.lock), false);
});
test('Git diagnosis matches a branch-only snapshot without supplying unobserved changes', async t => {
    const f = setup(t), { context } = runtimeSetup(t);
    const query = { cwd: f.root, status: true, diff: false, base: null, branchOnly: true as const };
    const target = gitDisplayLocation(context, query);
    const sample = { version: 1, key: target.key,
        sample: { checked: 1000, status: { kind: 'branch', branch: 'narrow-topic' }, diff: null }, pending: null };
    mkdirSync(join(context.cacheRoot, 'git_cache'));
    writeFileSync(target.path, JSON.stringify(sample), { mode: 0o600 });
    const now = await diagnosisAdapter(f.service, { runtime: context, now: () => 2000 });
    const input = { session_id: 's', cwd: f.root };
    const before = allFiles(context.cacheRoot);
    assert.match(output(now({ draft: draft(['git-branch']), scope: 'main', width: 80, input })), /narrow-topic/u);
    const result = now({ draft: draft(['git-branch', 'git-changes']), scope: 'main', width: 80, input });
    assert.doesNotMatch(output(result), /narrow-topic|clean/u);
    assert.equal(result.instances.find(item => item.type_id === 'git-changes')?.evidence[0]?.status, 'not_observed');
    assert.deepEqual(allFiles(context.cacheRoot), before);
});
test('a branch-only diagnosis takes its matching snapshot over a newer full-status error', async t => {
    const f = setup(t), { context } = runtimeSetup(t);
    const query = { cwd: f.root, status: true, diff: false, base: null };
    const branch = gitDisplayLocation(context, { ...query, branchOnly: true });
    const full = gitDisplayLocation(context, query);
    mkdirSync(join(context.cacheRoot, 'git_cache'));
    for (const [target, checked, status] of [
        [branch, 1000, { kind: 'branch', branch: 'narrow-topic' }],
        [full, 1500, { kind: 'error', reason: 'filter_blocked' }],
    ] as const) {
        writeFileSync(target.path, JSON.stringify({ version: 1, key: target.key,
            sample: { checked, status, diff: null }, pending: null }), { mode: 0o600 });
    }
    const diagnose = await diagnosisAdapter(f.service, { runtime: context, now: () => 2000 });
    const payload = { draft: draft(['git-branch']), scope: 'main', width: 80, input: { session_id: 's', cwd: f.root } };
    const before = allFiles(context.cacheRoot);
    const result = diagnose(payload);
    assert.match(output(result), /narrow-topic/u);
    const [evidence] = result.instances[0]!.evidence;
    assert.equal(evidence?.status, 'observed');
    assert.equal(evidence?.observed_at, new Date(1000).toISOString());
    assert.deepEqual(evidence?.fields, []);
    const fullResult = diagnose({ ...payload, draft: draft(['git-changes']) });
    assert.match(output(fullResult), /Git!/u);
    assert.deepEqual(fullResult.instances[0]!.evidence[0]!.fields, [{ path: 'git_policy.filter_blocked', status: 'not_observed' }]);
    const earlier = diagnose({ ...payload, observed_at: new Date(999).toISOString() });
    assert.equal(earlier.instances[0]!.evidence[0]!.status, 'newer_than_input');
    assert.equal(output(earlier), '');
    const isolated = diagnose({ ...payload, include_local: false });
    assert.equal(isolated.instances[0]!.evidence[0]!.status, 'input_only');
    assert.equal(output(isolated), '');
    assert.deepEqual(allFiles(context.cacheRoot), before);
});
test('a different branch-cache environment cannot fall back to an unbound full session value', async t => {
    const f = setup(t), folder = join(f.root, 'git_cache');
    mkdirSync(folder);
    const version = 3, cwd = f.root, checked_ns = 1900000000;
    const full = { kind: 'ok', branch: 'legacy-branch', upstream: null, upstream_gone: false,
        ahead: 0, behind: 0, staged: 0, unstaged: 0, conflicts: 0, untracked: 0 };
    writeFileSync(join(folder, gitSessionCacheFile('s')), JSON.stringify({ version, cwd, checked_ns, value: full }), { mode: 0o600 });
    writeFileSync(join(folder, gitSessionCacheFile('s', true)), JSON.stringify({ version, cwd, checked_ns,
        environment: '0'.repeat(64), value: { kind: 'branch', branch: 'other-environment' } }), { mode: 0o600 });
    const adapter = await diagnosisAdapter(f.service, { now: () => 2000 });
    const before = allFiles(f.root);
    const result = adapter({ draft: draft(['git-branch']), scope: 'main', width: 80, input: { session_id: 's', cwd } });
    assert.equal(result.instances[0]!.evidence[0]!.status, 'association_unavailable');
    assert.doesNotMatch(output(result), /legacy-branch|other-environment/u);
    assert.deepEqual(allFiles(f.root), before);
});
test('Git policy failures remain unavailable with a specific cached reason', async t => {
    const f = setup(t), folder = join(f.root, 'git_cache'); mkdirSync(folder);
    writeFileSync(join(folder, sha256('s') + '.json'), JSON.stringify({version:3,cwd:f.root,checked_ns:1900000000,value:{kind:'error',reason:'filter_blocked'}}));
    const adapter = await diagnosisAdapter(f.service, {now:()=>2000});
    const before = allFiles(f.root), r = adapter({draft:draft(['git-changes']),scope:'main',width:80,input:{session_id:'s',cwd:f.root}});
    assert(output(r).includes('Git!')); assert(!output(r).includes('clean'));
    assert.equal(r.instances[0]!.evidence[0]!.status,'source_unavailable');
    assert.deepEqual(r.instances[0]!.evidence[0]!.fields,[{path:'git_policy.filter_blocked',status:'not_observed'}]);
    assert.deepEqual(allFiles(f.root),before);
});

test('partial and corrupt usage snapshots never turn unobserved output into zero', async t => {
    const f=setup(t);
    const entry={files:{'/example':{}},ids:{},base:{i:0,o:0,cc:0,cr:0},token_observed:{input:true,output:false}};
    const adapter=await diagnosisAdapter(f.service,{files:{read:path=>path.includes('statusline_usage_v2')?Buffer.from(JSON.stringify({sessions:{s:entry}})):null}});
    const payload={draft:draft(['tokens','input-tokens','output-tokens']),scope:'main',width:80,input:{session_id:'s',transcript_path:'/example'}};
    let r=adapter(payload);
    assert.equal(r.instances.find(i=>i.type_id==='output-tokens')!.evidence[0]!.status,'not_observed');
    assert.equal(r.instances.find(i=>i.type_id==='tokens')!.evidence[0]!.status,'partial');
    assert.ok(!output(r).includes('out 0'));
    entry.base.i=-1;r=adapter(payload);
    assert.equal(r.instances.find(i=>i.type_id==='input-tokens')!.evidence[0]!.status,'invalid_field');
    assert.equal(output(r),'');
});

test('diagnosis refuses foreign stored session identity and isolates ended-agent evidence by prompt', async t => {
    const f=setup(t);writeFileSync(join(f.root,'claude-statusline-runtime.json'),JSON.stringify({schema_version:2,native_timing:true,live_metrics:true}));
    const adapter=await diagnosisAdapter(f.service,{files:{read:path=>Buffer.from(JSON.stringify(path.includes('agent-durations')?
      {session_id:'s',agents:{'task-1':{prompt_id:'other',started_at_ms:1000,ended_at_ms:2000}}}:{session_id:'foreign'}))}});
    const r=adapter({draft:draft(['run-state']),scope:'main',width:80,input:{session_id:'s',prompt_id:'p'}});
    assert.equal(r.instances[0]!.evidence[0]!.status,'session_mismatch');
    const sub=adapter({draft:{display:agentConfig(['status-elapsed']),host:DEFAULT_HOST},scope:'subagent',width:80,
      input:{session_id:'s',prompt_id:'p',tasks:[task({status:'completed',startTime:1000})]}});
    assert.ok(sub.instances[0]!.evidence.some(e=>e.status==='prompt_mismatch'));
    assert.ok(!output(sub).includes('1s'));
});

test('subagent diagnosis uses only verified turn ends before the payload capture time', async t => {
    const f = setup(t), runtime = runtimeSetup(t);
    const o = observation;
    runtime.apply(o(), o('prompt', 1, 1010, { prompt: 'p' }),
        o('agent_start', 2, 1022, { agent: 'a', prompt: 'p' }),
        o('turn_start', 3, 1022, { agent: 'a', turn_id: 'original' }),
        o('turn_end', 4, 1733, { agent: 'a', turn_id: 'original', payload: { status: 'completed' } }),
        o('turn_start', 5, 8202, { agent: 'a', turn_id: 'resumed' }),
        o('turn_end', 6, 16729, { agent: 'a', turn_id: 'resumed', payload: { status: 'completed' } }));
    let observationReads = 0;
    const adapter = await diagnosisAdapter(f.service, { runtime: runtime.context, now: () => 18000,
        files: { read(path) { observationReads++; return existsSync(path) ? readFileSync(path) : null; } } });
    const payload = { draft: { display: agentConfig(['status-elapsed']), host: DEFAULT_HOST }, scope: 'subagent', width: 80,
        input: { session_id: 's', prompt_id: 'p', tasks: [task({ id: 'a', status: 'completed', startTime: 1000 })] } };
    const before = allFiles(runtime.root);
    assert.equal(output(adapter({ ...payload, include_local: false })), '✓');
    assert.equal(observationReads, 0);
    for (const [stamp, body, status] of [[1200, '✓', 'newer_than_input'], [2000, '✓ 0m 00s', 'observed'],
        [10000, '✓', 'newer_than_input'], [17000, '✓ 0m 15s', 'observed']] as const) {
        const result = adapter({ ...payload, include_local: true, observed_at: new Date(stamp).toISOString() });
        assert.equal(output(result), body);
        const proof = result.instances[0]!.evidence.find(entry => entry.source === 'live_agent_turn');
        assert.equal(proof?.status, status);
        if (status === 'newer_than_input') assert.equal(proof?.observed_at, null);
    }
    const noPrompt = adapter({ ...payload, include_local: true, input: { ...payload.input, prompt_id: undefined } });
    assert.equal(output(noPrompt), '✓');
    assert.ok(noPrompt.instances[0]!.evidence.some(entry => entry.status === 'association_unavailable'));
    assert.deepEqual(allFiles(runtime.root), before);
});
