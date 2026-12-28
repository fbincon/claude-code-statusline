import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { SourceService } from '../src/sources/service.js';
import { AutomaticRefresh } from '../src/sources/automatic.js';
import { activeLease, readAutomatic, automaticJobActive, LEASE_MS, type Schedule } from '../src/sources/automatic-state.js';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { CommandTimeout } from '@fbincon/statusline-platform/command';
import { GitInvocation } from '@fbincon/statusline-platform/git';
import { ConfigurationService } from '../src/config/service.js';
import { createStorage } from '../src/config/storage.js';
import { contextFor } from '../src/sources/context.js';
import { SOURCE_FILENAME } from '@fbincon/statusline-core/extensions/model';
import { RuntimeProtocol } from '../src/runtime/live/protocol.js';
import { runtimeContext } from '../src/runtime/context.js';
import type { SourceJob } from '@fbincon/statusline-core/contracts/ui';
import { emptyObservation } from '@fbincon/statusline-core/extensions/model';
import { Editor } from '@fbincon/statusline-core/editor/draft';
import { openSources, closeSources, sourcesKey, sourcesView, performSourceAction, type SourceBackend } from '@fbincon/statusline-core/editor/source-manager';
import { isSourceResult } from '@fbincon/statusline-core/editor/source-validation';
import { PROTOCOL_VERSION, SOURCE_REGISTRY_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { ConfigurationProtocol } from '../src/ui/protocol.js';
import { refreshGithub } from '../src/sources/providers.js';
import { defaultDisplay } from '@fbincon/statusline-core/config/display';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { externalPresentation } from '@fbincon/statusline-core/rendering/extensions';
import { renderEnvironment } from '../src/rendering/environment.js';
import { sourceSummary } from '@fbincon/statusline-core/editor/source-summary';
import { textInput } from '@fbincon/statusline-core/editor/text-input';

function fixture(t: TestContext, onLaunch?: (job: SourceJob, directory: string) => void) {
    const root = mkdtempSync(join(tmpdir(), 'automatic refresh ')), directory = join(root, 'config');
    t.after(() => { removeTree(root); assert.equal(existsSync(root), false); });
    const git = (args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
    git(['init', '--initial-branch=main']); git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'fixture']);
    let now = Date.parse('2026-10-24T00:00:00Z');
    const launched: SourceJob[] = [];
    const configuration = new ConfigurationService({ configDir: directory, hostVersion: () => [2, 1, 294], launch: { executable: process.execPath, args: [] } }, createStorage());
    const service = new SourceService(configuration, () => now, job => {
        launched.push(job);
        onLaunch?.(job, directory);
    }), scheduler = new AutomaticRefresh(service);
    const spec = { name: 'GitHub', kind: 'github', scope: { project: root, session: null, agent: null }, ttl_seconds: 5, settings: { host: 'github.com', repository: 'owner/repo', branch: 'main', account: 'owner', pr: 12 } };
    const change = (action: string, fields: object = {}) => service.mutate({ action, id: 'github', expected_revision: service.read().revision, ...fields });
    change('add', { source: spec });
    const context = () => contextFor(root);
    const sequence: Record<string, number> = {};
    const tick = (session = 'one', event: 'tick' | 'end' = 'tick', host_version = '2.1.294') => scheduler.lifecycle({ session_id: session, epoch: 'epoch', seq: sequence[session] = (sequence[session] ?? -1) + 1, project: root, host_version, event });
    const enable = () => { change('enable', { review_revision: service.review('github').review_revision }); change('auto-on', { review_revision: service.review('github').review_revision }); };
    const finish = (state: 'completed' | 'failed', reason: string) => {
        const job = service.job(launched.at(-1)!.id);
        writeFileSync(join(service.root, 'jobs', job.id + '.json'), JSON.stringify({ ...job, state, reason }));
    };
    return { root, directory, configuration, service, scheduler, launched, spec, change, enable, context, tick, finish, git, advance: (ms: number) => now += ms, now: () => now };
}
function beforeNextLock(f: ReturnType<typeof fixture>, callback: () => void): void {
    const lock = f.configuration.io.lock;
    let pending: (() => void) | null = callback;
    f.configuration.io.lock = (directory, action) => {
        const before = pending; pending = null; before?.();
        return lock(directory, action);
    };
}
function schedule(f: ReturnType<typeof fixture>): Schedule { return readAutomatic(f.directory).schedules[0]!; }
function consumeProjectedTimeout(f: ReturnType<typeof fixture>, job: SourceJob): Schedule {
    f.advance(Date.parse(job.deadline_at) + 2001 - f.now()); f.tick();
    const result = schedule(f);
    assert.equal(f.service.job(job.id).reason, 'timeout');
    assert.equal(result.processed, job.id); assert.equal(result.failures, 1); assert.equal(result.last_success, null);
    return result;
}
test('automatic review is separate, persistent, bounded, and revoked by source edits', t => {
    const f = fixture(t);
    f.tick(); assert.equal(f.launched.length, 0);
    assert.throws(() => f.change('auto-on', { review_revision: f.service.review('github').review_revision }));
    f.change('enable', { review_revision: f.service.review('github').review_revision });
    f.tick(); assert.equal(f.launched.length, 0, 'enabling a source does not opt into recurring execution');
    assert.throws(() => f.change('auto-on', { review_revision: 'stale' }));
    for (const interval_seconds of [0, 59, 86401, 1.5]) assert.throws(() => f.change('auto-on', { review_revision: f.service.review('github').review_revision, interval_seconds }));
    f.enable(); assert.equal(f.service.read().automatic[0]!.interval_seconds, 60);
    assert.equal(new SourceService(f.configuration).read().automatic[0]!.enabled, true);
    f.tick(); assert.equal(f.launched.length, 1);
    f.change('edit', { source: { ...f.spec, settings: { ...f.spec.settings, account: 'changed' } } });
    assert.equal(f.service.read().automatic.length, 0); assert.equal(f.service.job(f.launched[0]!.id).state, 'cancelled');
    f.tick(); assert.equal(f.launched.length, 1);
});
test('sessions deduplicate, lease expiry stops automatic work, and manual refresh joins without changing origin', t => {
    const f = fixture(t); f.enable(); f.tick(); f.tick('two');
    assert.equal(f.launched.length, 1);
    const job = f.launched[0]!;
    f.tick('one', 'end'); assert.equal(f.service.job(job.id).state, 'running');
    assert(activeLease(readAutomatic(f.directory), job.identity, f.now()));
    const manual = f.service.start('github', f.context(), 'manual-user');
    assert.equal(manual.id, job.id); assert.equal(manual.trigger, 'automatic'); assert.equal(manual.owner, job.owner); assert.deepEqual(manual.consumers.map(c=>c.owner),['manual-user']);
    f.tick('two', 'end'); assert.equal(f.service.job(job.id).state, 'running');
    f.change('auto-off'); assert.equal(f.service.job(job.id).state, 'running');
    f.service.cancel(job.id);
    f.enable(); f.tick('three'); assert.equal(f.launched.length, 2);
    const auto = f.launched[1]!;
    f.advance(LEASE_MS + 1); assert.equal(automaticJobActive(f.directory, auto, f.now()), false);
    f.service.cancelInactiveAutomatic(); assert.equal(f.service.job(auto.id).state, 'cancelled');
});
test('two editors release their own consumers and retain an applicable automatic lease',async t=>{
    const f=fixture(t);f.enable();
    const protocol=new ConfigurationProtocol(f.configuration),backend={request:(operation:string,payload:unknown={})=>operation==='source_release'?f.service.release((payload as {id:string}).id,(payload as {owner:string}).owner):protocol.dispatch({protocol_version:PROTOCOL_VERSION,operation,payload})} as SourceBackend;
    const editors=['a','b'].map(owner=>{const e=new Editor(protocol.dispatch({protocol_version:PROTOCOL_VERSION,operation:'describe',payload:{}}) as never,protocol.dispatch({protocol_version:PROTOCOL_VERSION,operation:'read',payload:{}}) as never);openSources(e);e.sources!.owner=owner;return e;});
    const first=f.service.start('github',f.context(),'a'),joined=f.service.start('github',f.context(),'b');
    assert.equal(joined.id,first.id);assert.equal(joined.owner,'a');assert.equal(joined.trigger,'manual');
    assert.equal(f.service.start('github',f.context(),'b').consumers.length,2,'joining twice is idempotent');
    editors[0]!.sources!.jobs=[first];editors[1]!.sources!.jobs=[joined];
    await closeSources(editors[0]!,backend);assert.equal(f.service.job(first.id).state,'running');
    assert.deepEqual(f.service.job(first.id).consumers.map(c=>c.owner),['b']);
    f.tick();await closeSources(editors[1]!,backend);
    assert.equal(f.service.job(first.id).state,'running','an active automatic lease preserves a manually created execution');
    f.tick('one','end');assert.equal(f.service.job(first.id).state,'cancelled');
    const next=f.service.start('github',f.context(),'only');
    assert.equal(f.service.release(next.id,'foreign').state,'running');
    assert.equal(f.service.release(next.id,'only').reason,'no_consumers');
    assert.deepEqual(f.service.release(next.id,'only'),f.service.job(next.id));
});

test('closing or replacing a source manager releases late refresh consumers without cancelling other owners',async t=>{
    const f=fixture(t);f.enable();
    const protocol=new ConfigurationProtocol(f.configuration);
    const read=(operation:string)=>protocol.dispatch({protocol_version:PROTOCOL_VERSION,operation,payload:{}});
    for(const stage of ['context','response','shared-response','replaced-response']) {
        const editor=new Editor(read('describe') as never,read('read') as never);openSources(editor);
        const manager=editor.sources!;manager.library=f.service.read();manager.context=f.context();manager.selected='github';manager.effect='refresh';
        const other=stage==='shared-response'?f.service.start('github',f.context(),'other-editor'):null;
        let resume!:()=>void,entered!:()=>void;
        const waiting=new Promise<void>(resolve=>{resume=resolve;}),started=new Promise<void>(resolve=>{entered=resolve;});
        let refreshes=0;
        const backend={request:async(operation:string,payload:any)=>{
            if(operation==='source_context') {if(stage==='context'){entered();await waiting;}return f.context();}
            if(operation==='source_refresh') {refreshes++;const job=f.service.start(payload.id,payload.context,payload.owner);entered();await waiting;return job;}
            if(operation==='source_release')return f.service.release(payload.id,payload.owner);
            throw new Error('Unexpected operation '+operation);
        }} as SourceBackend;
        const action=performSourceAction(editor,backend);await started;
        if(stage==='replaced-response')openSources(editor);else await closeSources(editor,backend);
        const replacement=editor.sources;resume();await action;
        assert.equal(editor.sources,replacement,'a late reply must not reopen or replace the manager');
        assert.equal(refreshes,stage==='context'?0:1);
        for(const job of f.service.jobs())assert(!job.consumers.some(c=>c.owner===manager.owner),'closed consumer was released');
        if(other){assert.equal(f.service.job(other.id).state,'running');assert.deepEqual(f.service.job(other.id).consumers.map(c=>c.owner),['other-editor']);f.service.release(other.id,'other-editor');}
        else assert(f.service.jobs().every(job=>job.state!=='running'));
    }
});

test('legacy jobs remain read-only and cannot be joined by a new worker generation',t=>{
    const f=fixture(t);f.enable();
    for(const version of [1,2]) {
        const started=f.service.start('github',f.context(),'legacy'),{consumers,...raw}=started;
        const old:Record<string,unknown>={...raw,version};if(version===1){delete old.trigger;delete old.identity;}
        const path=join(f.service.root,'jobs',started.id+'.json'),bytes=JSON.stringify(old);writeFileSync(path,bytes);
        const result=f.service.job(started.id);assert.equal(result.version,3);assert.equal(result.consumers[0]!.owner,'legacy');
        assert.equal(readFileSync(path,'utf8'),bytes);
        assert.throws(()=>f.service.start('github',f.context(),'new'),/running|busy/i);
        assert.equal(readFileSync(path,'utf8'),bytes);
        f.service.cancel(started.id);
    }
});
test('failed refreshes back off, identity failures pause, and successful manual retry resumes scheduling', t => {
    const f = fixture(t); f.enable(); f.tick(); f.finish('failed', 'network'); f.tick();
    assert.equal(f.service.diagnose('github', f.context()).automatic.state, 'backoff');
    f.advance(60000); f.tick(); assert.equal(f.launched.length, 1);
    f.advance(60000); f.tick(); assert.equal(f.launched.length, 2);
    f.finish('failed', 'authentication'); f.tick();
    assert.equal(f.service.diagnose('github', f.context()).automatic.state, 'paused');
    f.advance(3600000); f.tick(); assert.equal(f.launched.length, 2);
    f.service.start('github', f.context(), 'manual'); f.finish('completed', 'no_pr'); f.tick();
    assert.equal(f.service.diagnose('github', f.context()).automatic.state, 'waiting');
    f.advance(60000); f.tick(); assert.equal(f.launched.length, 4);
});
test('unsupported hosts, stale epochs, changed HEAD and local-only readers cannot dispatch stale identities', t => {
    const f = fixture(t); f.enable();
    f.tick('old', 'tick', '2.1.288'); assert.equal(f.launched.length, 0);
    f.tick(); const first = f.launched[0]!;
    const binding = f.change('bind').binding!;
    f.service.view(binding, f.context()); f.service.review('github'); f.service.diagnose('github', f.context());
    assert.equal(f.launched.length, 1);
    f.git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'second']);
    f.tick(); assert.equal(f.launched.length, 2); assert.notEqual(first.identity, f.launched[1]!.identity);
    assert.equal(f.service.job(first.id).state, 'cancelled');
    f.tick('one', 'end');
    f.scheduler.lifecycle({ session_id: 'one', epoch: 'epoch', seq: 0, project: f.root, host_version: '2.1.294', event: 'tick' });
    assert.equal(f.launched.length, 2);
    f.git(['checkout', '--detach']); f.tick('detached'); assert.equal(f.launched.length, 2);
});

test('a following GitHub source uses a separate lease and observation for each checked-out branch', async t => {
    const f = fixture(t);
    f.change('edit', { source: { ...f.spec, settings: { ...f.spec.settings, branch: null, pr: null } } });
    f.enable();
    const binding = f.change('bind').binding!;
    const first = f.context();
    let release: (() => void) | undefined, wait = false;
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, context) => {
        if (wait) await new Promise<void>(resolve => { release = resolve; });
        const pr = context.branch === 'main' ? 12 : 42;
        return { ...emptyObservation(source, context, 'valid', 'valid'), value: pr, observed_at: new Date(f.now()).toISOString(),
            fields: { pr, ci: pr === 12 ? 'success' : 'pending', url: `https://github.com/owner/repo/pull/${pr}` } };
    });
    assert.equal(f.tick().scheduled, 1);
    await worker.work(f.launched[0]!.id);
    assert.equal(f.service.view(binding, first).fields?.pr, 12);
    f.tick();
    f.advance(60_001);
    assert.equal(f.tick().scheduled, 1);
    const old = f.launched[1]!;
    wait = true;
    const inflight = worker.work(old.id);
    assert(release, 'The old branch refresh reached the provider');

    f.git(['switch', '-c', 'feature/second']);
    const second = f.context();
    assert.equal(second.head, first.head);
    assert.equal(f.service.view(binding, second).reason, 'not_refreshed');
    assert.equal(f.service.view(binding, second).fields, undefined);
    // The checkout changes before the next session heartbeat sees it.
    release();
    await inflight;
    assert.equal(f.service.job(old.id).state, 'cancelled');
    assert.equal(f.service.job(old.id).reason, 'context_changed');
    wait = false;

    assert.equal(f.tick().scheduled, 1);
    const next = f.launched[2]!;
    assert.notEqual(next.identity, old.identity);
    assert.equal(next.context.branch, 'feature/second');
    await worker.work(next.id);
    assert.equal(f.service.view(binding, second).fields?.pr, 42);
    assert.equal(f.service.view(binding, second).fields?.ci, 'pending');
    assert.equal(f.service.view(binding, { ...second, project: join(f.root, 'other-worktree') }).reason, 'scope');

    f.git(['switch', 'main']);
    f.tick();
    assert.equal(f.service.diagnose('github', f.context()).automatic.state, 'waiting');
    assert.equal(f.service.view(binding, f.context()).fields?.pr, 12);
    assert.equal(f.service.view(binding, f.context()).fields?.ci, 'success');
    f.advance(60_001);
    assert.equal(f.tick().scheduled, 1, 'Context cancellation preserves the original retry time');
    f.git(['switch', '--detach']);
    assert.equal(f.tick().scheduled, 0);
    const detached = f.service.diagnose('github', f.context());
    assert.equal(detached.view.reason, 'detached');
    assert.equal(detached.automatic.reason, 'detached');
});

test('a fixed GitHub source diagnoses its branch before the first refresh on a different branch', async t => {
    const f = fixture(t);
    f.enable();
    const binding = f.change('bind').binding!;
    f.git(['switch', '-c', 'feature/other']);
    const context = f.context();
    const statePath = join(f.service.root, 'automatic.json');
    const baseline = readFileSync(statePath);
    const report = f.service.inspect('github', context);
    assert.equal(report.view.state, 'mismatch');
    assert.equal(report.view.reason, 'branch_mismatch');
    assert.equal(report.view.value, null);
    assert.equal(report.total, 0);
    assert.deepEqual(report.view.fields, { configured_branch: 'main', current_branch: 'feature/other' });
    assert.equal(report.automatic.reason, 'branch_mismatch');
    assert.match(sourceSummary(report, 'en').join('\n'), /Fixed branch main, current branch feature\/other.*edit this source/u);

    const display = defaultDisplay();
    display.instances = ['github-pr', 'github-ci'].map(type => ({ ...newInstance(type, []), source: binding }));
    for (const [language, marker, fixed] of [['en', 'branch mismatch', 'fixed to main'], ['zh-CN', '分支不匹配', '固定为 main']] as const) {
        display.statusline_language = language;
        const input = { cwd: f.root };
        const env = await renderEnvironment(display, input, { configDir: f.directory });
        for (const node of display.instances) {
            const row = externalPresentation(node, env.source!(node, input), env);
            assert(row.text.startsWith(`! [${marker}]`), row.text);
            assert(row.text.endsWith(fixed), row.text);
            assert.equal(row.target, null);
        }
    }
    assert.deepEqual(readFileSync(statePath), baseline);
    assert.equal(f.launched.length, 0);
    assert.equal(f.tick().scheduled, 0);
    const worker = new SourceService(f.configuration, f.now, undefined, (source, actual, signal) =>
        refreshGithub(source, actual, signal, async () => assert.fail('The fixed branch does not apply')));
    const job = f.service.start('github', context, 'manual');
    await worker.work(job.id);
    assert.equal(f.service.job(job.id).reason, 'branch_mismatch');
});
test('registry v1 migrates read-only and runtime lifecycle v3 is independent of both metric opt-ins', async t => {
    const f = fixture(t), path = join(f.directory, SOURCE_FILENAME), value = f.service.read();
    const legacy = JSON.stringify({ version: 1, sources: value.sources, bindings: value.bindings }); writeFileSync(path, legacy);
    assert.deepEqual(f.service.read().automatic, []); assert.equal(readFileSync(path, 'utf8'), legacy);
    const protocol = new RuntimeProtocol({ ...runtimeContext(f.directory), nowMs: f.now });
    const payload = { session_id: 'off', epoch: 'epoch', seq: 0, project: f.root, host_version: '2.1.294', event: 'tick' };
    const result = await protocol.handle(JSON.stringify({ protocol_version: 3, operation: 'source_lifecycle', payload }));
    assert.equal(result.status, 0); assert.equal((result.response.result as {enabled:boolean}).enabled, false);
    const old = await protocol.handle(JSON.stringify({ protocol_version: 2, operation: 'source_lifecycle', payload })); assert.equal(old.status, 2);
    assert(!existsSync(join(f.directory, 'claude-statusline-runtime.json')));
    assert.equal(f.launched.length, 0);
});

test('the worker refuses late automatic observations after shutdown and preserves manual access', async t => {
    const f = fixture(t); f.enable(); f.tick();
    let release: () => void = () => assert.fail('provider did not start');
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, context) => {
        await new Promise<void>(resolve => { release = resolve; });
        return { ...emptyObservation(source, context, 'valid', 'valid'), value: 42, observed_at: new Date(f.now()).toISOString() };
    });
    const pending = worker.work(f.launched[0]!.id);
    f.change('auto-off'); release(); await pending;
    assert.equal(f.service.job(f.launched[0]!.id).state, 'cancelled');
    assert.equal(f.service.diagnose('github', f.context()).view.value, null);
    const manual = f.service.start('github', f.context(), 'manual');
    const completion = worker.work(manual.id); release(); await completion;
    assert.equal(f.service.diagnose('github', f.context()).view.value, 42);
    assert.equal(f.service.job(manual.id).state, 'completed');
});

test('shared editors review and cancel automatic choices independently of display save in all languages', async t => {
    const f = fixture(t); f.change('enable', { review_revision: f.service.review('github').review_revision });
    const protocol = new ConfigurationProtocol(f.configuration);
    const request = (operation: string, payload: unknown = {}) => protocol.dispatch({ protocol_version: PROTOCOL_VERSION, operation, payload });
    const backend = { request } as SourceBackend;
    for (const language of LANGUAGES) {
        f.change('auto-off');
        const editor = new Editor(request('describe') as never, request('read') as never);
        const draft = JSON.stringify(editor.draft);
        openSources(editor); await performSourceAction(editor, backend);
        assert(isSourceResult('sources_read', editor.sources!.library));
        sourcesKey(editor, { key: 'enter' }); await performSourceAction(editor, backend);
        editor.sources!.action = 'auto-review';
        sourcesKey(editor, { key: 'enter' }); await performSourceAction(editor, backend);
        assert.equal(editor.sources!.page, 'auto-review');
        sourcesKey(editor, { key: 'right' });
        assert(!sourcesView(editor, language, 64, 12).some(r => r.text.includes('sources.automatic')));
        sourcesKey(editor, { key: 'escape' });
        assert(!f.service.read().automatic.some(p => p.enabled));
        sourcesKey(editor, { key: 'enter' }); await performSourceAction(editor, backend);
        sourcesKey(editor, { key: 'enter' }); await performSourceAction(editor, backend);
        assert.equal(f.service.read().automatic[0]!.enabled, true);
        assert.equal(JSON.stringify(editor.draft), draft);
        assert.equal(f.launched.length, 0);
        assert(!existsSync(join(f.directory, 'settings.json')), 'saving local policy cannot apply host integration');
    }
});

test('the shared GitHub editor defaults to following and reopens both branch modes faithfully', async t => {
    const f = fixture(t), protocol = new ConfigurationProtocol(f.configuration);
    f.enable();
    const binding = f.change('bind').binding!, original = f.service.read();
    const request = (operation: string, payload: unknown = {}) => protocol.dispatch({ protocol_version: PROTOCOL_VERSION, operation, payload });
    const backend = { request } as SourceBackend;
    const editor = new Editor(request('describe') as never, request('read') as never);
    openSources(editor);
    await performSourceAction(editor, backend);
    const manager = editor.sources!;
    manager.context = f.context();
    manager.cursor = manager.library!.sources.length;
    sourcesKey(editor, { key: 'enter' });
    sourcesKey(editor, { key: 'down' });
    sourcesKey(editor, { key: 'enter' });
    const field = (key: string) => manager.fields.find(field => field.key === key)!;
    assert.equal(field('branch').input.value, '');
    assert(sourcesView(editor, 'en', 40, 12).some(row => row.text === 'Blank follows the current branch.'));
    for (const [key, value] of Object.entries({ id: 'new', project: f.root, repository: 'owner/repo', account: 'owner' }))
        field(key).input = textInput(value);
    sourcesKey(editor, { key: 's', ctrl: true });
    await performSourceAction(editor, backend);
    assert(isSourceResult('sources_apply', manager.library));
    assert(isSourceResult('sources_read', request('sources_read')));
    assert.equal(manager.library?.version, SOURCE_REGISTRY_VERSION);
    assert.equal(f.service.source('new').settings.branch, null);
    assert.equal(f.service.source('github').settings.branch, 'main');
    assert.deepEqual(manager.library?.bindings, original.bindings);
    assert.deepEqual(manager.library?.automatic, original.automatic);
    assert.equal(f.service.view(binding, f.context()).reason, 'not_refreshed');

    manager.effect = 'review';
    await performSourceAction(editor, backend);
    assert(isSourceResult('source_review', manager.review));
    assert(sourcesView(editor, 'en', 80, 22).some(row => row.text === 'PR head branch: Follow the current branch'));
    sourcesKey(editor, { key: 'escape' });
    manager.action = 'edit';
    sourcesKey(editor, { key: 'enter' });
    assert.equal(field('branch').input.value, '');
    sourcesKey(editor, { key: 'escape' });
    sourcesKey(editor, { key: 'escape' }); await performSourceAction(editor, backend);
    manager.cursor = 0;
    sourcesKey(editor, { key: 'enter' }); await performSourceAction(editor, backend);
    manager.action = 'edit';
    sourcesKey(editor, { key: 'enter' });
    assert.equal(field('branch').input.value, 'main');
    assert.equal(field('pr').input.value, '12');
    await closeSources(editor, backend);
});

test('command scheduling uses separate approval, a 300s default, serial fair contexts and no Git/auth requirement', async t => {
    const f=fixture(t);
    f.change('edit',{source:{name:'Command',kind:'command',scope:{project:null,session:null,agent:null},ttl_seconds:1,settings:{executable:process.execPath,args:['-e','process.stdout.write("42")'],cwd:f.root,input:{session:'session'},output:'text',timeout_ms:5000}}});
    f.change('enable',{review_revision:f.service.review('github').review_revision});
    f.tick();assert.equal(f.launched.length,0);
    f.change('auto-on',{review_revision:f.service.review('github').review_revision});
    assert.equal(f.service.read().version,3);assert.equal(f.service.read().automatic[0]!.interval_seconds,300);
    f.tick('one');f.tick('two');assert.equal(f.launched.length,1,'one source never overlaps across contexts');
    const first=f.launched[0]!,manual=f.service.start('github',first.context,'manual');assert.equal(manual.id,first.id);
    await f.service.work(first.id);
    const done=f.service.job(first.id);assert.equal(done.state,'completed');assert.equal(done.result?.exit_code,0);assert.equal(done.result?.summary,'42');
    f.advance(300001);f.tick('one');f.tick('two');
    assert.equal(f.launched.length,2);assert.notEqual(f.launched[1]!.context.session,first.context.session,'the other due context gets its turn');
    f.change('auto-off');assert.equal(f.service.job(f.launched[1]!.id).state,'cancelled');
    f.change('edit',{source:{name:'Edited',kind:'command',scope:{project:null,session:null,agent:null},ttl_seconds:2,settings:{executable:process.execPath,args:['-e',''],cwd:f.root,input:{},output:'text'}}});
    assert.equal(f.service.read().automatic.length,0);assert.equal(f.service.source('github').enabled,false);
});

test('a first missing record waits one reviewed interval and keeps backoff independent per session', async t => {
    const registration: (string | null | undefined)[] = [];
    const f = fixture(t, (job, directory) => {
        const schedule = readAutomatic(directory).schedules.find(row => row.key === job.identity);
        registration.push(schedule?.job_id);
    });
    const scope = { project: null, session: null, agent: null };
    const settings = { executable: process.execPath, args: ['-e', 'process.stdout.write(require("node:fs").readFileSync("response.json"))'],
        cwd: f.root, input: { id: 'session' }, output: 'json', timeout_ms: 10000 };
    const spec = { name: 'Session value', kind: 'command', scope, ttl_seconds: 120, settings };
    const review = () => {
        const review_revision = f.service.review('github').review_revision;
        f.change('enable', { review_revision });
        f.change('auto-on', { review_revision, interval_seconds: 60 });
    };
    const refresh = async (session: string, value: number | null, scoped = true) => {
        const state = value === null ? 'missing' : 'valid';
        writeFileSync(join(f.root, 'response.json'), JSON.stringify({ version: 1, source_id: 'github', scope,
            observed_at: new Date(f.now()).toISOString(), state, value, unit: null }));
        assert.equal(f.tick(session).scheduled, 1);
        const job = f.launched.at(-1)!;
        assert.equal(job.context.session, scoped ? session : null);
        assert.equal(job.trigger, 'automatic');
        assert.equal(registration.at(-1), job.id, 'the worker can settle as soon as it is launched');
        await f.service.work(job.id);
        const done = f.service.job(job.id);
        assert.equal(done.state, 'completed');
        assert.equal(done.reason, state);
        assert.equal(done.result?.exit_code, 0);
        if (f.launched.length === 1) beforeNextLock(f, () => f.advance(250));
        assert.equal(f.tick(session).scheduled, 0);
        const policy = readAutomatic(f.directory).schedules.find(item => item.key === job.identity)!;
        assert.equal(policy.processed, job.id);
        return policy;
    };
    f.change('edit', { source: spec });
    review();
    const first = await refresh('one', null);
    assert.equal(first.failures, 0);
    assert.equal(first.last_success, null);
    assert.equal(first.next, f.now() + 60000);
    const second = await refresh('two', 0);
    assert.notEqual(first.key, second.key);
    assert(second.last_success);
    f.advance(59999);
    assert.equal(f.tick('one').scheduled, 0);
    f.advance(1);
    const repeated = await refresh('one', null);
    assert.equal(repeated.failures, 1);
    assert.equal(repeated.next, f.now() + 120000);
    const afterSuccess = await refresh('two', null);
    assert.equal(afterSuccess.failures, 1);
    assert.equal(afterSuccess.last_success, second.last_success);
    f.change('edit', { source: { ...spec, settings: { ...settings, input: {} } } });
    review();
    assert.equal((await refresh('one', null, false)).failures, 1, 'other commands retain the first backoff');
});

test('session-only and inapplicable automatic sources never probe checkout directories', t => {
    const f = fixture(t);
    const spec = {
        name: 'Session value', kind: 'command', scope: { project: null, session: null, agent: null }, ttl_seconds: 300,
        settings: { executable: process.execPath, args: [], cwd: f.root, input: { session: 'session' }, output: 'text' },
    };
    f.change('edit', { source: spec });
    const other = (action: string, fields: object) => f.service.mutate({ action, id: 'other-scope', expected_revision: f.service.read().revision, ...fields });
    other('add', { source: { ...spec, scope: { ...spec.scope, session: 'another-session' },
        settings: { ...spec.settings, input: { branch: 'branch' } } } });
    other('enable', { review_revision: f.service.review('other-scope').review_revision });
    other('auto-on', { review_revision: f.service.review('other-scope').review_revision });
    const probe = t.mock.method(GitInvocation.prototype, 'command', () => assert.fail('No applicable source needs the checkout'));
    const tick = (seq: number) => f.scheduler.lifecycle({
        session_id: 'one', epoch: 'epoch', seq, project: f.root, host_version: '2.1.294', event: 'tick',
        agents: [{ id: 'other-agent', project: join(f.root, 'elsewhere') }],
    });
    assert.equal(tick(0).scheduled, 0);
    f.enable();
    assert.equal(tick(1).scheduled, 1);
    assert.equal(tick(2).scheduled, 0);
    assert.equal(probe.mock.callCount(), 0);
    assert.deepEqual(f.launched[0]!.context, { project: null, session: 'one', agent: null, branch: null, head: null });
});

test('project-only automatic use checks a shared checkout once and avoids branch probes for other projects', t => {
    const f = fixture(t);
    const away = mkdtempSync(join(tmpdir(), 'other project '));
    t.after(() => { removeTree(away); assert.equal(existsSync(away), false); });
    f.change('edit', { source: { ...f.spec, scope: { ...f.spec.scope, project: away } } });
    f.enable();
    const command = (action: string, fields: object) => f.service.mutate({ action, id: 'project-value', expected_revision: f.service.read().revision, ...fields });
    command('add', { source: { name: 'Project value', kind: 'command', scope: { project: null, session: null, agent: null }, ttl_seconds: 300,
        settings: { executable: process.execPath, args: [], cwd: f.root, input: { directory: 'project' }, output: 'text' } } });
    command('enable', { review_revision: f.service.review('project-value').review_revision });
    command('auto-on', { review_revision: f.service.review('project-value').review_revision });
    const expected = f.context();
    const probe = t.mock.method(GitInvocation.prototype, 'command');
    const tick = (seq: number) => f.scheduler.lifecycle({
        session_id: 'one', epoch: 'epoch', seq, project: f.root, host_version: '2.1.294', event: 'tick',
        agents: [{ id: 'alias', project: f.root + '/.' }],
    });
    assert.equal(tick(0).scheduled, 1);
    assert.deepEqual(probe.mock.calls.map(call => call.arguments[0]), [['rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}']]);
    assert.equal(f.launched[0]!.source_id, 'project-value');
    assert.deepEqual(f.launched[0]!.context, { project: expected.project, session: null, agent: null, branch: null, head: null });
    const lease = readAutomatic(f.directory).leases[0]!;
    assert.deepEqual(lease.contexts, [], 'legacy readers cannot treat an unchecked branch as detached');
    assert.equal(lease.checked_contexts?.[0]?.checked, 'project');
    probe.mock.mockImplementation(() => { throw new CommandTimeout('checkout timed out'); });
    assert.equal(tick(1).scheduled, 0);
    assert.equal(f.service.job(f.launched[0]!.id).reason, 'lease_expired');
    assert.equal(probe.mock.callCount(), 2);
});

test('an older lease with no checkout sample cannot dispatch a newly approved branch-dependent command', t => {
    const f = fixture(t);
    f.change('edit', { source: { name: 'Branch value', kind: 'command', scope: { project: null, session: null, agent: null }, ttl_seconds: 300,
        settings: { executable: process.execPath, args: [], cwd: f.root, input: { branch: 'branch', session: 'session' }, output: 'text' } } });
    assert.equal(f.tick('old').scheduled, 0);
    f.enable();
    assert.equal(f.tick('new').scheduled, 1);
    assert.equal(f.launched[0]!.context.session, 'new');
    assert.equal(f.launched[0]!.context.branch, 'main');
    const initial = readAutomatic(f.directory).leases;
    assert.deepEqual(initial.find(lease => lease.session === 'old')!.keys, []);
    assert.equal(initial.find(lease => lease.session === 'new')!.contexts?.[0]?.branch, 'main', 'complete contexts remain visible to older readers');
    f.tick('old');
    assert.equal(readAutomatic(f.directory).leases.find(lease => lease.session === 'old')!.keys.length, 1);
});

test('temporary checkout refusals retain a verified command observation and retry without pausing', async t => {
    const f = fixture(t), path = join(f.root, 'amount.txt');
    writeFileSync(path, '42');
    f.change('edit', { source: { name: 'Project amount', kind: 'command', scope: { project: f.root, session: null, agent: null },
        ttl_seconds: 300, settings: { executable: process.execPath, args: ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1]))', path],
            cwd: f.root, input: { project: 'project' }, output: 'text', timeout_ms: 10000 } } });
    f.enable();
    const context = f.context(), binding = f.change('bind').binding!;
    const run = () => {
        const tick = f.tick();
        assert.equal(tick.scheduled, 1);
        return f.launched.at(-1)!;
    };
    const later = () => f.advance(schedule(f).next - f.now() + 1);
    await f.service.work(run().id);
    f.tick();
    assert.equal(f.service.view(binding, context).value, '42');
    writeFileSync(path, '99');

    for (const stage of ['before-execution', 'before-publication'] as const) {
        later();
        const job = run(), unavailable = () => {
            const probe = t.mock.method(GitInvocation.prototype, 'command', () => { throw new CommandTimeout('fixture timed out'); });
            return () => probe.mock.restore();
        };
        let restore: (() => void) | undefined;
        if (stage === 'before-execution') restore = unavailable();
        else beforeNextLock(f, () => { restore = unavailable(); });
        try { await f.service.work(job.id); }
        finally { restore?.(); }
        assert(restore, stage);
        const failed = f.service.job(job.id), view = f.service.view(binding, context);
        assert.equal(failed.state, 'failed');
        assert.equal(failed.reason, 'timeout');
        assert.equal(view.reason, 'timeout');
        assert.equal(view.value, '42', stage);
        f.tick();
        const policy = f.service.diagnose('github', context).automatic;
        assert.equal(policy.state, 'backoff');
        assert.equal(policy.reason, 'retry');
    }

    later();
    const recovered = run();
    await f.service.work(recovered.id);
    assert.equal(f.service.job(recovered.id).state, 'completed');
    const view = f.service.view(binding, context);
    assert.equal(view.reason, 'valid');
    assert.equal(view.value, '99');
});

test('local agent contexts expire with their session and identical command inputs coalesce', t=>{
    const f=fixture(t);
    f.change('edit',{source:{name:'Agent command',kind:'command',scope:{project:null,session:'one',agent:'agent-one'},ttl_seconds:300,settings:{executable:process.execPath,args:['-p','42'],cwd:f.root,input:{agent:'agent'},output:'text'}}});f.enable();
    const send=(seq:number,agents:{id:string;project:string}[])=>f.scheduler.lifecycle({session_id:'one',epoch:'epoch',seq,project:f.root,host_version:'2.1.294',event:'tick',agents});
    send(0,[]);assert.equal(f.launched.length,0);
    send(1,[{id:'agent-one',project:f.root}]);assert.equal(f.launched.length,1);assert.equal(f.launched[0]!.context.agent,'agent-one');
    send(2,[]);assert.equal(f.service.job(f.launched[0]!.id).state,'cancelled');
});
test('command failures retain successful observations and back off or pause by the actual result',async t=>{
    const f=fixture(t);
    const spec={name:'Command',kind:'command',scope:{project:null,session:null,agent:null},ttl_seconds:1,settings:{executable:process.execPath,args:['-e','process.stdout.write("good")'],cwd:f.root,input:{},output:'text',timeout_ms:5000}};
    f.change('edit',{source:spec});f.enable();f.tick();await f.service.work(f.launched[0]!.id);f.tick();
    assert(f.service.inspect('github',f.context()).last_success);
    f.advance(300001);f.tick();f.finish('failed','exit');f.tick();
    assert.equal(f.service.diagnose('github',f.context()).automatic.state,'backoff');
    f.advance(600001);f.tick();f.finish('failed','missing_program');f.tick();
    assert.equal(f.service.diagnose('github',f.context()).automatic.state,'paused');
    const attempts=f.launched.length;f.advance(3*86400000);f.tick();assert.equal(f.launched.length,attempts);assert.equal(f.service.diagnose('github',f.context()).automatic.state,'paused');
    const job=f.service.start('github',f.context(),'retry');await f.service.work(job.id);f.tick();
    assert.notEqual(f.service.diagnose('github',f.context()).automatic.state,'paused');
});

test('saved GitHub checks paginate locally and retain their observed identity after a failed refresh',async t=>{
    const f=fixture(t);f.change('enable',{review_revision:f.service.review('github').review_revision});let calls=0;
    const worker=new SourceService(f.configuration,f.now,undefined,async(source,context)=>{
        calls++;return calls===1?{version:1,source_id:source.id,source_revision:source.revision,context,observed_at:new Date(f.now()).toISOString(),state:'valid',reason:'valid',value:12,unit:null,fields:{ci:'pending'},checks:Array.from({length:35},(_,i)=>({name:'Check '+i,state:'pending',bucket:'pending',url:i===0?'file:///private':'https://github.com/owner/repo/actions/runs/'+i}))}:{version:1,source_id:source.id,source_revision:source.revision,context,observed_at:null,state:'error',reason:'network',value:null,unit:null};
    });
    let job=f.service.start('github',f.context(),'one');await worker.work(job.id);
    const first=f.service.inspect('github',f.context());assert.equal(first.total,35);assert.equal(first.checks.length,16);assert.equal(first.checks[0]!.url,null);
    assert.equal(f.service.inspect('github',f.context(),16).checks[0]!.name,'Check 16');assert.equal(calls,1,'reading pages never invokes the provider');
    f.advance(1);job=f.service.start('github',f.context(),'two');await worker.work(job.id);
    const failed=f.service.inspect('github',f.context(),32);assert.equal(failed.view.reason,'network');assert.equal(failed.view.state,'error');assert.equal(failed.view.freshness,'current');f.advance(301000);assert.equal(f.service.inspect('github',f.context()).view.freshness,'stale');assert.equal(failed.checks.length,3);assert.equal(failed.checks_observed_at,first.checks_observed_at);assert.equal(failed.last_success,first.last_success);
});

test('late durable automatic success repairs projected timeout feedback immediately and only once', async t => {
    const f = fixture(t); f.enable(); f.tick(); const job = f.launched[0]!;
    let provisional!: Schedule, finished = '';
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, context) => {
        f.advance(500); finished = new Date(f.now()).toISOString();
        beforeNextLock(f, () => { provisional = consumeProjectedTimeout(f, job); });
        return { ...emptyObservation(source, context, 'valid', 'valid'), observed_at: finished, value: 42,
            execution: { finished_at: finished, duration_ms: 500, exit_code: 0, reason: 'completed', summary: '42' } };
    });
    await worker.work(job.id);
    const done = f.service.job(job.id), repaired = schedule(f), diagnosis = f.service.diagnose('github', f.context());
    assert.equal(done.state, 'completed'); assert.equal(diagnosis.view.state, 'valid'); assert.equal(diagnosis.view.value, 42);
    assert.equal(repaired.processed, job.id); assert.equal(repaired.failures, 0); assert.equal(repaired.paused, null); assert.equal(repaired.last_success, finished);
    assert.equal(repaired.next, f.now() + 60000); assert(repaired.next < provisional.next);
    f.advance(1); f.tick(); f.advance(1); f.tick();
    assert.deepEqual(schedule(f), repaired, 'later lifecycle reads cannot move the already repaired retry time');
});

test('manual JSON command success keeps its observation timestamp and dispatches at the original automatic due time', async t => {
    const f = fixture(t), scope = { project: null, session: null, agent: null }, observed = new Date(f.now() - 60000).toISOString();
    const output = { version: 1, source_id: 'github', scope, observed_at: observed, state: 'valid', value: 42, unit: null };
    f.change('edit', { source: { name: 'JSON command', kind: 'command', scope, ttl_seconds: 300,
        settings: { executable: process.execPath, args: ['-e', 'process.stdout.write(' + JSON.stringify(JSON.stringify(output)) + ')'], cwd: f.root, input: {}, output: 'json', timeout_ms: 5000 } } });
    f.enable(); const job = f.service.start('github', f.context(), 'manual'); f.tick();
    await f.service.work(job.id);
    const done = f.service.job(job.id), saved = schedule(f);
    assert.equal(done.state, 'completed'); assert.equal(done.reason, 'valid'); assert.equal(done.result?.exit_code, 0);
    assert.notEqual(done.result?.finished_at, observed); assert.equal(saved.processed, job.id);
    assert.equal(saved.last_success, observed); assert.equal(saved.failures, 0); assert.equal(saved.paused, null);
    assert.equal(saved.next, f.now() + 300000); assert.equal(f.launched.length, 1);
    f.advance(saved.next - f.now());
    assert.equal(f.tick().scheduled, 1, 'a different process completion timestamp cannot postpone the due refresh');
    const dispatched = schedule(f);
    assert.equal(f.launched.length, 2); assert.notEqual(f.launched[1]!.id, job.id);
    assert.equal(dispatched.last_success, observed); assert.equal(dispatched.processed, job.id);
    assert.equal(dispatched.next, saved.next + 300000);
});

for (const reason of ['timeout', 'invalid_output', 'exit'] as const) test(`late durable automatic ${reason} retains one failure and its existing retry time`, async t => {
    const f = fixture(t); f.enable(); f.tick(); const job = f.launched[0]!;
    let provisional!: Schedule;
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, context) => {
        f.advance((reason === 'timeout' ? Date.parse(job.deadline_at) : f.now() + 500) - f.now());
        const finished = new Date(f.now()).toISOString();
        beforeNextLock(f, () => { provisional = consumeProjectedTimeout(f, job); });
        return { ...emptyObservation(source, context, reason),
            execution: { finished_at: finished, duration_ms: reason === 'timeout' ? 30000 : 500, exit_code: reason === 'timeout' ? null : reason === 'exit' ? 7 : 0, reason, summary: '' } };
    });
    await worker.work(job.id);
    const done = f.service.job(job.id), repaired = schedule(f);
    assert.equal(done.state, 'failed'); assert.equal(done.reason, reason); assert.equal(repaired.failures, 1);
    assert.equal(repaired.next, provisional.next); assert.equal(repaired.last_success, null);
    assert.equal(repaired.paused, reason === 'invalid_output' ? reason : null);
    assert.equal(f.service.diagnose('github', f.context()).automatic.state, reason === 'invalid_output' ? 'paused' : 'backoff');
    f.advance(1); f.tick(); f.advance(1); f.tick(); assert.deepEqual(schedule(f), repaired);
});

for (const ending of ['cancel', 'lease-close'] as const) test(`a durable ${ending} cannot be replaced by late worker success after provisional feedback`, async t => {
    const f = fixture(t); f.enable(); f.tick(); const job = f.launched[0]!;
    let provisional!: Schedule;
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, context) => {
        const finished = new Date(f.now()).toISOString();
        beforeNextLock(f, () => {
            provisional = consumeProjectedTimeout(f, job);
            if (ending === 'cancel') f.service.cancel(job.id); else f.tick('one', 'end');
        });
        return { ...emptyObservation(source, context, 'valid', 'valid'), observed_at: finished, value: 42,
            execution: { finished_at: finished, duration_ms: 1, exit_code: 0, reason: 'completed', summary: '42' } };
    });
    await worker.work(job.id);
    const done = f.service.job(job.id);
    assert.equal(done.state, 'cancelled'); assert.equal(done.reason, ending === 'cancel' ? 'cancelled' : 'lease_expired'); assert.equal(done.result, null);
    // Preserve the earlier provisional backoff. Cancellation cannot reconstruct
    // an old (possibly saturated) failure count and must not invent a success.
    assert.deepEqual(schedule(f), provisional);
    f.advance(1); f.tick('fresh'); assert.deepEqual(schedule(f), provisional);
});

for (const reason of ['valid', 'invalid_output'] as const) test(`lifecycle reconciles durable ${reason} after a crash between job publication and schedule repair`, t => {
    const f = fixture(t); f.enable(); f.tick(); const job = f.launched[0]!, provisional = consumeProjectedTimeout(f, job);
    const finished = new Date(Date.parse(job.deadline_at) - 1).toISOString();
    // Model the independently committed job bytes left when the worker exits
    // before writing automatic.json. No callback from that worker is needed.
    writeFileSync(join(f.service.root, 'jobs', job.id + '.json'), JSON.stringify({ ...job, state: reason === 'valid' ? 'completed' : 'failed', reason,
        result: { finished_at: finished, duration_ms: 29999, exit_code: 0, reason: reason === 'valid' ? 'completed' : reason, summary: reason === 'valid' ? '42' : '' } }));
    f.advance(500); f.tick();
    const repaired = schedule(f);
    assert.equal(repaired.processed, job.id);
    if (reason === 'valid') {
        assert.equal(repaired.failures, 0); assert.equal(repaired.paused, null); assert.equal(repaired.last_success, finished);
        assert.equal(repaired.next, f.now() + 60000);
    } else {
        assert.equal(repaired.failures, 1); assert.equal(repaired.paused, reason); assert.equal(repaired.last_success, null);
        assert.equal(repaired.next, provisional.next);
    }
    f.advance(1); f.tick(); f.advance(1); f.tick(); assert.deepEqual(schedule(f), repaired);
});

test('an orphaned worker retains bounded timeout recovery and exponential automatic backoff', t => {
    const f = fixture(t); f.enable(); f.tick(); const job = f.launched[0]!, provisional = consumeProjectedTimeout(f, job);
    assert.equal(f.service.job(job.id).state, 'failed');
    assert.equal(JSON.parse(readFileSync(join(f.service.root, 'jobs', job.id + '.json'), 'utf8')).state, 'running');
    assert.equal(provisional.next, f.now() + 120000);
    f.advance(119999); f.tick(); assert.equal(f.launched.length, 1); assert.deepEqual(schedule(f), provisional);
    f.advance(1); f.tick(); assert.equal(f.launched.length, 2); assert.notEqual(f.launched[1]!.id, job.id);
    assert.equal(schedule(f).failures, 1, 'dispatch recovery cannot erase or recount the orphan timeout');
});

for (const reason of ['valid', 'invalid_output'] as const) test(`renewed review dispatches fresh work instead of reconciling deliberately reset ${reason} history`, t => {
    const f = fixture(t); f.enable(); f.tick(); const prior = f.launched[0]!;
    f.finish(reason === 'valid' ? 'completed' : 'failed', reason); f.tick();
    f.change('auto-on', { review_revision: f.service.review('github').review_revision });
    const reset = schedule(f);
    assert.equal(reset.processed, prior.id); assert.equal(reset.failures, 0); assert.equal(reset.paused, null); assert.equal(reset.last_success, null);
    assert.equal(reset.next, f.now());
    assert.equal(f.tick().scheduled, 1); assert.equal(f.launched.length, 2); assert.notEqual(f.launched[1]!.id, prior.id);
    assert.equal(schedule(f).failures, 0); assert.equal(schedule(f).paused, null);
});

for (const reason of ['valid', 'invalid_output'] as const) test(`a still-settling ${reason} job cannot undo renewed review or delay its fresh dispatch`, async t => {
    const f = fixture(t); f.enable(); f.tick(); const job = f.launched[0]!, revision = f.service.source('github').revision;
    let reset!: Schedule;
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, context) => {
        f.advance(500); const finished = new Date(f.now()).toISOString();
        beforeNextLock(f, () => {
            consumeProjectedTimeout(f, job);
            f.change('auto-on', { review_revision: revision }); reset = schedule(f);
            assert.equal(reset.processed, job.id); assert.equal(reset.failures, 0); assert.equal(reset.paused, null); assert.equal(reset.last_success, null);
            assert.equal(reset.next, f.now());
        });
        return { ...emptyObservation(source, context, reason, reason === 'valid' ? 'valid' : 'error'), observed_at: reason === 'valid' ? finished : null, value: reason === 'valid' ? 42 : null,
            execution: { finished_at: finished, duration_ms: 500, exit_code: 0, reason: reason === 'valid' ? 'completed' : reason, summary: reason === 'valid' ? '42' : '' } };
    });
    await worker.work(job.id);
    assert.equal(f.service.source('github').revision, revision); assert.equal(f.service.job(job.id).reason, reason);
    assert.deepEqual(schedule(f), reset, 'late worker feedback cannot undo the explicit policy reset');
    assert.equal(f.tick().scheduled, 1); assert.equal(f.launched.length, 2); assert.notEqual(f.launched[1]!.id, job.id);
    assert.equal(schedule(f).failures, 0); assert.equal(schedule(f).paused, null);
});

test('a superseded late worker cannot replace newer successful automatic feedback or observations', async t => {
    const f = fixture(t); f.enable(); f.tick(); const old = f.launched[0]!;
    let winner!: Schedule, newer!: SourceJob;
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, context) => {
        f.advance(500); const finished = new Date(f.now()).toISOString();
        consumeProjectedTimeout(f, old);
        newer = f.service.start('github', f.context(), 'manual-winner');
        const replacement = new SourceService(f.configuration, f.now, undefined, async (latest, actual) => ({ ...emptyObservation(latest, actual, 'valid', 'valid'),
            observed_at: new Date(f.now()).toISOString(), value: 84, execution: { finished_at: new Date(f.now()).toISOString(), duration_ms: 1, exit_code: 0, reason: 'completed', summary: '84' } }));
        await replacement.work(newer.id); winner = schedule(f);
        return { ...emptyObservation(source, context, 'valid', 'valid'), observed_at: finished, value: 42,
            execution: { finished_at: finished, duration_ms: 500, exit_code: 0, reason: 'completed', summary: '42' } };
    });
    await worker.work(old.id);
    assert.equal(f.service.job(old.id).state, 'completed'); assert.equal(f.service.job(old.id).result?.summary, '42');
    assert.equal(f.service.diagnose('github', f.context()).view.value, 84); assert.equal(winner.processed, newer.id);
    assert.deepEqual(schedule(f), winner); f.advance(1); f.tick(); assert.deepEqual(schedule(f), winner);
});

test('invalid text and malformed consumers in history do not block dispatch, joining or settlement', async t => {
    const f = fixture(t), { mkdirSync } = await import('node:fs');
    f.enable();
    const context = f.context(), folder = join(f.service.root, 'jobs');
    mkdirSync(folder, { recursive: true });
    const bad = Buffer.from([0xff, 0xfe, 0x7b]), invalid = join(folder, 'invalid.json');
    writeFileSync(invalid, bad);
    const row = { id: 'broken', version: 4, source_id: 'github', source_revision: 'prior', owner: 'prior',
        trigger: 'automatic', consumers: [null], identity: 'a'.repeat(64), context, state: 'completed', reason: 'valid',
        started_at: new Date(f.now() - 10000).toISOString(), deadline_at: new Date(f.now() - 5000).toISOString() };
    const broken = join(folder, 'broken.json'), bytes = JSON.stringify(row);
    writeFileSync(broken, bytes);
    assert.throws(() => f.service.job('invalid'), /utf-8/u);
    assert.throws(() => f.service.job('broken'), /invalid/iu);
    assert.equal(f.tick().scheduled, 1);
    const job = f.launched[0]!;
    assert.equal(f.service.start('github', context, 'manual').id, job.id);
    const worker = new SourceService(f.configuration, f.now, undefined, async (source, current) => ({
        ...emptyObservation(source, current, 'valid', 'valid'), observed_at: new Date(f.now()).toISOString(), value: 42,
    }));
    await worker.work(job.id);
    assert.equal(f.service.job(job.id).reason, 'valid');
    assert.equal(f.service.diagnose('github', context).view.value, 42);
    assert.deepEqual(f.service.jobs().map(row => row.id), [job.id]);
    assert.deepEqual(readFileSync(invalid), bad);
    assert.equal(readFileSync(broken, 'utf8'), bytes);
});

test('an unreadable job directory cannot establish an empty set for automatic or manual work', t => {
    const f = fixture(t);
    f.enable();
    const folder = join(f.service.root, 'jobs');
    writeFileSync(folder, 'unavailable');
    assert.equal(f.tick().scheduled, 0);
    assert.throws(() => f.service.start('github', f.context(), 'manual'), /busy/u);
    assert.equal(f.launched.length, 0);
    assert.equal(readFileSync(folder, 'utf8'), 'unavailable');
    assert.equal(readAutomatic(f.directory).leases[0]?.keys.length, 1);
});

test('a partial history scan renews lease evidence but cannot start work or consume schedule feedback', async t => {
    const f = fixture(t), { mkdirSync } = await import('node:fs');
    f.enable();
    const folder = join(f.service.root, 'jobs');
    mkdirSync(folder, { recursive: true });
    const context = f.context();
    for (let i = 0; i < 40; i++) {
        const id = 'prior-' + i;
        const job: SourceJob = { id, version: 4, source_id: 'github', source_revision: 'prior', owner: 'prior',
            trigger: 'automatic', consumers: [], identity: 'a'.repeat(64), context, state: 'completed', reason: 'valid',
            started_at: new Date(f.now() - 10000).toISOString(), deadline_at: new Date(f.now() - 5000).toISOString() };
        writeFileSync(join(folder, id + '.json'), JSON.stringify(job));
    }
    const original = f.service.withAutomaticJobs.bind(f.service);
    f.service.withAutomaticJobs = update => original(update, 0);
    assert.equal(f.tick().scheduled, 0);
    const state = readAutomatic(f.directory);
    assert.equal(state.leases[0]?.keys.length, 1);
    assert.equal(state.schedules.length, 0);
    assert.equal(f.launched.length, 0);
    f.service.withAutomaticJobs = original;
    f.advance(5000);
    assert.equal(f.tick().scheduled, 1);
    assert.equal(f.launched.length, 1);
    assert.equal(f.service.jobs().length, 41);
});

test('automatic checkout sampling shares the tick budget and rotates across distinct directories', async t => {
    const f = fixture(t), { mkdirSync, realpathSync } = await import('node:fs');
    const main = realpathSync.native(f.root);
    const projects = ['agent-a', 'agent-b', 'agent-c'].map(name => {
        const path = join(f.root, name);
        mkdirSync(path);
        return realpathSync.native(path);
    });
    const [a, b, c] = projects as [string, string, string];
    f.change('edit', { source: { name: 'Project amount', kind: 'command',
        scope: { project: null, session: null, agent: null }, ttl_seconds: 300,
        settings: { executable: process.execPath, args: [], cwd: f.root, input: { project: 'project', session: 'session' }, output: 'text' } } });
    f.enable();

    let clock = 0;
    const originalNow = Object.getOwnPropertyDescriptor(performance, 'now');
    const nativeCommand = GitInvocation.prototype.command;
    const attempts: [cwd: string, budget: number][] = [];
    const run: import('@fbincon/statusline-platform/command').CommandRunner = ({ args }, { timeoutMs }) => {
        const cwd = args[1]!;
        assert.deepEqual(args.slice(-4), ['rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}']);
        attempts.push([cwd, timeoutMs]);
        const cost = cwd === main ? 1400 : 620;
        clock += Math.min(timeoutMs, cost);
        if (cost > timeoutMs) throw new CommandTimeout('fixture timed out');
        return { code: 0, stdout: Buffer.from(cwd + '\n' + 'a'.repeat(40) + '\n'), stderr: Buffer.alloc(0) };
    };
    t.mock.method(GitInvocation.prototype, 'command', function (this: GitInvocation, ...args: Parameters<GitInvocation['command']>) {
        Object.defineProperty(this, 'run', { value: run });
        return nativeCommand.call(this, ...args);
    });
    Object.defineProperty(performance, 'now', { value: () => clock, configurable: true });
    try {
        const agents = [
            { id: 'main-alias', project: main + '/.' },
            { id: 'a', project: a }, { id: 'a-alias', project: a + '/.' },
            { id: 'b', project: b }, { id: 'c', project: c },
        ];
        const expected = [
            { attempts: [[main, 1000]], project: null, agents: [] },
            { attempts: [[a, 1000], [b, 380]], project: a, agents: ['a', 'a-alias'] },
            { attempts: [[b, 1000], [c, 380]], project: b, agents: ['b'] },
            { attempts: [[c, 1000], [main, 380]], project: c, agents: ['c'] },
            { attempts: [[main, 1000]], project: null, agents: [] },
        ];
        for (const [seq, plan] of expected.entries()) {
            clock = 0;
            attempts.length = 0;
            const start = f.launched.length;
            const activity = f.scheduler.lifecycle({ session_id: 'session', epoch: 'epoch', seq, project: main,
                host_version: '2.1.294', event: 'tick', agents: seq % 2 ? [...agents].reverse() : agents });
            assert.deepEqual(attempts, plan.attempts, 'the leading distinct checkout gets the full budget');
            assert.equal(clock, 1000, 'subsequent probes share the remaining time');
            const lease = readAutomatic(f.directory).leases[0]!;
            assert.deepEqual(lease.contexts, [], 'unknown branch evidence is not a complete context');
            assert.deepEqual(lease.checked_contexts!.filter(context => context.checked === 'project').map(context => context.agent).sort(), plan.agents);
            assert(lease.checked_contexts!.filter(context => context.checked === 'none').every(context => context.project === null && context.head === null));
            assert.equal(lease.keys.length, plan.project ? 1 : 0, 'unavailable projects have no lease key');
            assert.equal(activity.scheduled, plan.project ? 1 : 0);
            assert.deepEqual(f.launched.slice(start).map(job => job.context.project), plan.project ? [plan.project] : []);
            if (plan.project) f.finish('completed', 'valid');
            f.advance(5000);
        }
    } finally {
        if (originalNow) Object.defineProperty(performance, 'now', originalNow);
        else Reflect.deleteProperty(performance, 'now');
    }
});
