import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { chmodSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { defaultDisplay } from '@fbincon/statusline-core/config/display';
import { lock } from '@fbincon/statusline-platform/files';
import { revision } from '@fbincon/statusline-platform/hash';
import { run } from '@fbincon/statusline-platform/launch';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { setup, jsonBytes } from './final-support.js';
import { agentRowCommand } from '../src/integration/agent-row-command.js';
import { commit } from '../src/integration/transaction.js';
import { BINDING_FILE } from '../src/integration/ownership.js';
import { AGENT_ROWS, OWNER, VERSION, type InstallContext } from '../src/integration/model.js';
import { inventory } from '../src/integration/resources.js';
import { stage } from '../src/integration/mods.js';
import { observeTransactions, pending } from '../src/recovery/journal.js';
import { AGENT_ROW_EVIDENCE_FILE, AGENT_ROW_ROUTE_FILE, agentRowAccess, agentRowLoaded, beginAgentRowBatch,
    confirmAgentRowBatch, agentRowReady, deactivateAgentRowRoute, inspectAgentRowRoute, planAgentRowInstall,
    readAgentRowRoute, type AgentRowIdentity } from '../src/integration/agent-row-route.js';
import { agentConfig } from './render-support.js';
import { managesAgentRows } from '../src/integration/agent-row-session.js';

function fixture(t: TestContext, withCommand = true) {
    const f = setup(t, true), dir = f.root;
    const context: InstallContext = { configDir: dir, version: [2, 1, 332], launch: f.launch, io: f.io,
        host() { throw new Error('The session must not run administrative plugin commands'); } };
    const settings = () => JSON.parse(readFileSync(f.settingsPath, 'utf8'));
    const before = settings();
    if (!withCommand) delete before.subagentStatusLine;
    const files = new Map([['.claude-plugin/plugin.json', jsonBytes({name: AGENT_ROWS.name, version: VERSION})],
        ['hooks/hooks.json', jsonBytes({modules: ['./row.ts']})], ['hooks/row.ts', Buffer.from('export function register(on) {}')]]);
    const manifest = inventory(files, AGENT_ROWS);
    const choice = planAgentRowInstall(context, before, true, {resourceRevision: revision(manifest)});
    assert(choice.change?.desired && choice.installationId);
    f.io.write(choice.change.path, choice.change.desired);
    files.set('resource-manifest.json', jsonBytes(manifest));
    stage(context, AGENT_ROWS, null, { files, inventory: manifest });
    f.io.write(join(dir, BINDING_FILE), jsonBytes({ schema_version: 1, owner: OWNER, launch: f.launch, backend_version: VERSION }));
    const options = { backendExecutable: f.launch.executable, backendArgs: JSON.stringify(f.launch.args), configDir: dir,
        backendVersion: VERSION, installationId: choice.installationId };
    f.io.write(f.settingsPath, jsonBytes({ ...before, enabledPlugins: { [AGENT_ROWS.plugin]: true },
        pluginConfigs: { [AGENT_ROWS.plugin]: { options } } }));
    const identity: AgentRowIdentity = { backend_version: VERSION, installation_id: choice.installationId,
        session_id: 'private-test-session', host_version: '2.1.332', cwd: dir };
    function prove(source: AgentRowIdentity = identity) {
        agentRowLoaded(dir, source);
        const result = beginAgentRowBatch(dir, source);
        assert(result.revision);
        const token = confirmAgentRowBatch(dir, source, result.revision);
        assert(token);
        return token;
    }
    return {...f, dir, context, before, settings, identity, prove};
}

test('a zero row limit depends on the current session or an owned, supported legacy callback', t => {
    const mod = fixture(t, false), legacy = fixture(t);
    const input = { version: '2.1.332', session_id: mod.identity.session_id };
    assert.equal(managesAgentRows(mod.dir, input), false);
    const token = mod.prove();
    assert.equal(managesAgentRows(mod.dir, input), false);
    assert.equal(agentRowReady(mod.dir, mod.identity, token), 'mod');
    assert.equal(managesAgentRows(mod.dir, input), true);
    assert.equal(managesAgentRows(mod.dir, input, 0), false);
    assert.equal(managesAgentRows(mod.dir, { ...input, session_id: 'different' }), false);
    assert.equal(managesAgentRows(mod.dir, { ...input, version: '2.1.333' }), false);
    assert.equal(agentRowLoaded(mod.dir, mod.identity), 'mod');
    assert.equal(managesAgentRows(mod.dir, input), false);
    assert.equal(agentRowReady(mod.dir, mod.identity, token), 'pass');
    const renewed = mod.prove();
    assert.equal(agentRowReady(mod.dir, mod.identity, renewed), 'mod');
    assert.equal(managesAgentRows(mod.dir, input), true);
    assert.equal(managesAgentRows(legacy.dir, input), true);
    assert.equal(managesAgentRows(legacy.dir, { ...input, version: '2.1.325' }), false);
    for (const f of [mod, legacy]) {
        f.io.write(f.settingsPath, jsonBytes({ ...f.settings(), subagentStatusLine: { type: 'command', command: 'other' } }));
        assert.equal(managesAgentRows(f.dir, input), false);
    }
});

test('verified AgentRow sessions can be read without loading the editor locale catalog', async t => {
    const f = fixture(t, false);
    assert.equal(agentRowReady(f.dir, f.identity, f.prove()), 'mod');
    const loader = `
        export function load(url, context, nextLoad) {
            if (url.endsWith('/i18n/generated-locales.js')) throw new Error('Loaded the editor locale catalog');
            return nextLoad(url, context);
        }
    `;
    const script = `
        import assert from 'node:assert/strict';
        import { register } from 'node:module';
        register(${JSON.stringify('data:text/javascript,' + encodeURIComponent(loader))}, import.meta.url);
        const { managesAgentRows } = await import(${JSON.stringify(new URL('../src/integration/agent-row-session.js', import.meta.url).href)});
        assert.equal(managesAgentRows(${JSON.stringify(f.dir)}, ${JSON.stringify({ version: f.identity.host_version, session_id: f.identity.session_id })}), true);
    `;
    const result = await run({ executable: process.execPath, args: [] }, ['--input-type=module', '--eval', script]);
    assert.equal(result.timedOut, false);
    assert.equal(result.code, 0, result.stderr);
});

test('agent row install plans stay read-only, stable and preserve explicit unavailable and foreign choices', t => {
    const f = fixture(t), read = () => readFileSync(join(f.dir, AGENT_ROW_ROUTE_FILE));
    const original = read(), state = readAgentRowRoute(f.dir)!;
    for (const [patch,mode,legacy] of [[204, 'preserve', 'keep'], [205, 'legacy', 'write'], [322, 'legacy', 'write'],
        [323, 'builtin', 'remove'], [324, 'builtin', 'remove'], [325, 'builtin', 'remove'],
        [326, 'standby', 'keep'], [332, 'standby', 'keep'], [333, 'standby', 'keep']] as const) {
        const result = planAgentRowInstall({...f.context, version:[2,1,patch]}, f.settings(), true);
        assert.equal(result.mode, mode); assert.equal(result.legacy, legacy);
    }
    const again = planAgentRowInstall(f.context, f.settings(), true);
    assert.equal(again.change, null); assert.equal(again.installationId, state.installationId);
    const legacy = planAgentRowInstall(f.context, f.settings(), true, {preference:'legacy'});
    assert.equal(legacy.mode, 'legacy'); assert.equal(legacy.installationId, null);
    const unknown = planAgentRowInstall({...f.context, version:null}, f.settings(), true, {preference:'mod'});
    assert.equal(unknown.unsupported, true); assert.equal(unknown.change, null);
    const future = planAgentRowInstall({...f.context,version:[2,1,333]}, f.settings(), true, {preference:'legacy'});
    assert.equal(future.unsupported, true);
    const blocked = planAgentRowInstall(f.context, f.settings(), true, {preference:'mod',modUnavailable:'failed'});
    assert.equal(blocked.unsupported, true); assert.equal(blocked.legacy, 'keep'); assert.equal(blocked.change, null);
    for (const force of [false,true]) {
        const foreign = {subagentStatusLine:{type:'command',command:'some-other-program'}};
        assert.equal(planAgentRowInstall(f.context, foreign, true, {force}).legacy, 'keep');
        assert.equal(planAgentRowInstall(f.context, foreign, true, {force,preference:'mod'}).unsupported, true);
    }
    assert.deepEqual(read(), original);
    assert.equal(existsSync(join(f.dir, AGENT_ROW_EVIDENCE_FILE)), false);
});

test('a loaded session and its actual first eligible batch publish one recoverable, idempotent handoff', t => {
    const f = fixture(t), directory = f.dir;
    assert.equal(beginAgentRowBatch(directory, f.identity).mode, 'pass');
    assert.equal(agentRowReady(directory, f.identity, randomUUID()), 'pass');
    assert.equal(agentRowLoaded(directory, f.identity), 'standby');
    assert.equal(agentRowReady(directory, f.identity, randomUUID()), 'standby');
    const token = f.prove();
    assert.equal(agentRowReady(directory, {...f.identity,session_id:'other-session'}, token), 'pass');
    assert.equal(agentRowReady(directory, {...f.identity,host_version:'2.1.330'}, token), 'pass');
    const updated = f.settings(); updated.permissions.allow.push('example');
    f.io.write(f.settingsPath,jsonBytes(updated));
    assert.equal(agentRowReady(directory, f.identity, token), 'mod');
    const expected = { ...updated }; delete expected.subagentStatusLine;
    assert.deepEqual(f.settings(), expected);
    const state = readAgentRowRoute(directory)!, file = join(directory, AGENT_ROW_EVIDENCE_FILE);
    assert.equal(state.mode,'mod'); assert.equal(state.installationId,f.identity.installation_id);
    assert.equal(state.legacyRevision,null);
    assert.equal(inspectAgentRowRoute(f.context, f.settings(), true).mode, 'mod');
    assert(inspectAgentRowRoute(f.context, f.settings(), true).verifiedAt);
    const evidence = readFileSync(file,'utf8');
    assert(!evidence.includes(f.identity.session_id)); assert(!evidence.includes(directory));
    assert(!evidence.includes(token)); assert(!evidence.includes('subagentStatusLine'));
    if(process.platform!=='win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(agentRowReady(directory, f.identity, token), 'mod');
    assert.equal(readFileSync(file,'utf8'), evidence);
    assert.deepEqual(beginAgentRowBatch(directory, f.identity), {mode:'mod'});
    const nextHost = {...f.identity,host_version:'2.1.333'};
    assert.equal(agentRowLoaded(directory,nextHost), 'mod');
    assert.equal(agentRowAccess(directory,{...f.identity,host_version:'2.1.325'}), 'pass');
    assert.equal(planAgentRowInstall(f.context, f.settings(), true).change, null);
});

test('handoff rechecks the reviewed display, project collection, legacy value, binding and current policy', t => {
    const f=fixture(t), original=f.settings();
    assert.equal(agentRowLoaded(f.dir,f.identity),'standby');
    const inFlight=beginAgentRowBatch(f.dir,f.identity);
    assert(inFlight.revision);
    f.io.write(join(f.dir,PROFILES_FILENAME),jsonBytes({example:'changed during the batch'}));
    assert.equal(confirmAgentRowBatch(f.dir,f.identity,inFlight.revision),undefined);
    const token=f.prove();
    f.io.write(f.displayPath,jsonBytes({example:'changed after the batch'}));
    assert.equal(agentRowReady(f.dir,f.identity,token),'standby');
    const retry=f.prove();
    assert.notEqual(retry,token);
    for(const settings of [{...original,subagentStatusLine:{...original.subagentStatusLine, label:'changed'}},
        {...original,subagentStatusLine:{type:'command',command:'foreign'}},
        {...original,disableAllHooks:true},
        {...original,enabledPlugins:{[AGENT_ROWS.plugin]:false}},
        {...original,enabledPlugins:{[AGENT_ROWS.plugin]:[VERSION]}},
        {...original,pluginConfigs:{[AGENT_ROWS.plugin]:{options:{...original.pluginConfigs[AGENT_ROWS.plugin].options,
            installationId:randomUUID()}}}}]) {
        f.io.write(f.settingsPath,jsonBytes(settings));
        assert.equal(agentRowReady(f.dir,f.identity,retry),'pass');
        assert.deepEqual(f.settings(),settings);
    }
    f.io.write(f.settingsPath,jsonBytes(original));
    const change=deactivateAgentRowRoute(f.dir)!;
    f.io.lock(f.dir,()=>commit(f.dir,'agent-row-test-deactivate',[change],f.io));
    assert.equal(agentRowReady(f.dir,f.identity,retry),'pass');
    assert.deepEqual(f.settings(),original);
});

test('standby proves an intentional hide even when every input row is hidden by the owned legacy command', async t => {
    const f = fixture(t);
    f.io.write(f.displayPath, jsonBytes(agentConfig(['name'], { row_limit: 0 })));
    assert.equal(agentRowLoaded(f.dir, f.identity), 'standby');
    const data = { ...f.identity, protocol: 1, columns: 80, tasks: [{ id: 'first', name: 'First', _row_columns: 80, _row_upstream: 'hidden' }] };
    const batch = async () => JSON.parse(await agentRowCommand(['--agent-row-batch'], f.dir, () => JSON.stringify(data)));
    const candidate = await batch();
    assert.equal(candidate.mode, 'standby');
    assert.deepEqual(candidate.rows, [{ id: 'first', body: '' }]);
    assert.equal(agentRowReady(f.dir, f.identity, candidate.confirmation), 'mod');
    assert.equal(f.settings().subagentStatusLine, undefined);
    assert.deepEqual(await batch(), { protocol: 1, mode: 'mod', rows: [{ id: 'first' }] });
});

test('handoff rolls back an interrupted settings write before retrying the same reviewed generation', t => {
    const f=fixture(t), token=f.prove(), settingsBefore=readFileSync(f.settingsPath), routeBefore=readFileSync(join(f.dir,AGENT_ROW_ROUTE_FILE));
    const restore=observeTransactions((step,journal)=>{
        if(journal.action==='agent-row-handoff' && step==='applied:0') throw new Error('interrupted handoff');
    });
    try { assert.throws(()=>agentRowReady(f.dir,f.identity,token),/interrupted handoff/); }
    finally { restore(); }
    assert.deepEqual(readFileSync(f.settingsPath), settingsBefore);
    assert.deepEqual(readFileSync(join(f.dir,AGENT_ROW_ROUTE_FILE)), routeBefore);
    assert.deepEqual(pending(f.dir),[]);
    assert.equal(agentRowReady(f.dir,f.identity,token),'mod');
});

test('two live sessions racing to confirm produce just one settings transaction', async t => {
    const f = fixture(t);
    const candidates = [f.identity, {...f.identity, session_id:'second-session'}].map(identity =>
        ({ ...identity, protocol:1, confirmation:f.prove(identity) }));
    const answers = await Promise.all(candidates.map(input => run(f.launch,
        ['render-subagents','--agent-row-ready','--config-dir',f.dir], JSON.stringify(input),
        15_000, {...process.env, HOME:f.dir, CLAUDE_CONFIG_DIR:f.dir}, f.dir)));
    assert(answers.every(reply => reply.code === 0 && reply.stderr === ''));
    assert(answers.some(reply => JSON.parse(reply.stdout).mode === 'mod'));
    assert.equal(f.settings().subagentStatusLine,undefined);
    assert.equal(readAgentRowRoute(f.dir)?.mode,'mod');
    assert.deepEqual(pending(f.dir),[]);
    assert.equal(readdirSync(join(f.dir,'backups/statusline')).filter(name => name.startsWith('cli-agent-row-handoff-')).length,1);
});

const proofRows = [{ id: 'a', body: 'Alpha' }, { id: 'b', body: '' }];
const proofDisplay = () => agentConfig(['name'], { row_limit: 1 });
const adminLock = (directory: string) => join(directory, 'statusline_runtime', 'admin.lock');

async function proofBatch(f: ReturnType<typeof fixture>, afterReview?: readonly [string, Buffer]) {
    const data = { ...f.identity, protocol: 1, columns: 80, tasks: [
        { id: 'a', name: 'Alpha', status: 'running', _row_columns: 80 },
        { id: 'b', name: 'Bravo', status: 'running', _row_columns: 80 },
    ] };
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: f.dir, USERPROFILE: f.dir, CLAUDE_CONFIG_DIR: f.dir };
    if (afterReview) {
        const [target, bytes] = afterReview, replacement = join(f.dir, 'replacement');
        f.io.write(replacement, bytes);
        // The first lookup of admin.lock happens after the batch's final
        // read-only access check. Replace one file at that exact boundary.
        const hook = `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
            const lstat = fs.lstatSync;
            fs.lstatSync = (path, ...args) => {
                if (path === ${JSON.stringify(adminLock(f.dir))}) {
                    fs.lstatSync = lstat; syncBuiltinESMExports();
                    fs.renameSync(${JSON.stringify(replacement)}, ${JSON.stringify(target)});
                }
                return lstat(path, ...args);
            };
            syncBuiltinESMExports();`;
        env.NODE_OPTIONS = `--import=data:text/javascript;base64,${Buffer.from(hook).toString('base64')}`;
    }
    const response = await run(f.launch, ['render-subagents', '--agent-row-batch', '--config-dir', f.dir], JSON.stringify(data), 15_000, env, f.dir);
    assert.equal(response.timedOut, false);
    assert.equal(response.code, 0, response.stderr);
    assert.equal(response.stderr, '');
    return JSON.parse(response.stdout);
}

for (const mode of ['mod', 'standby'] as const)
    for (const hasTicket of [false, true])
        test(`optional AgentRow confirmation contention preserves valid bodies and hidden rows (${mode}, ${hasTicket ? 'existing' : 'first'} ticket)`, async t => {
            const f = fixture(t, mode === 'standby'), evidence = join(f.dir, AGENT_ROW_EVIDENCE_FILE);
            f.io.write(f.displayPath, jsonBytes(proofDisplay()));
            assert.equal(agentRowLoaded(f.dir, f.identity), mode);
            if (hasTicket) {
                const drawn = await proofBatch(f);
                assert.equal(drawn.mode, mode);
                assert.deepEqual(drawn.rows, proofRows);
                assert.match(drawn.confirmation, /^[0-9a-f-]{36}$/u);
            }
            const original = { bytes: readFileSync(evidence), mode: statSync(evidence).mode };
            const settings = f.settings(), route = readAgentRowRoute(f.dir);
            const release = lock(adminLock(f.dir));
            try {
                const reply = await proofBatch(f);
                assert.deepEqual(reply, { protocol: 1, mode, rows: proofRows });
                assert.deepEqual({ bytes: readFileSync(evidence), mode: statSync(evidence).mode }, original);
                assert.deepEqual(f.settings(), settings);
                assert.deepEqual(readAgentRowRoute(f.dir), route);
            } finally { release(); }
            const retry = await proofBatch(f);
            assert.equal(retry.mode, mode);
            assert.equal(agentRowReady(f.dir, f.identity, retry.confirmation), 'mod');
            assert.equal(f.settings().subagentStatusLine, undefined);
        });

for (const held of [true, false])
    test(`ticketless AgentRow batches never reuse an invalidated review (${held ? 'held' : 'available'} lock)`, async t => {
        const f = fixture(t, false), evidence = join(f.dir, AGENT_ROW_EVIDENCE_FILE);
        const display = proofDisplay(), settings = f.settings();
        f.io.write(f.displayPath, jsonBytes(display));
        assert.equal(agentRowLoaded(f.dir, f.identity), 'mod');
        const original = readFileSync(evidence);
        const invalidations = [
            [f.displayPath, jsonBytes({ ...display, subagents: { ...display.subagents, enabled: false } })],
            [f.settingsPath, jsonBytes({ ...settings, enabledPlugins: { [AGENT_ROWS.plugin]: false } })],
            [f.settingsPath, jsonBytes({ ...settings, subagentStatusLine: { type: 'command', command: 'third-party' } })],
            [evidence, Buffer.from('{corrupt')],
            [evidence, jsonBytes({ ...JSON.parse(original.toString()), sessions: [] })],
        ] as const;
        const release = held ? lock(adminLock(f.dir)) : undefined;
        try {
            for (const [target, bytes] of invalidations) {
                const before = readFileSync(target);
                assert.deepEqual(await proofBatch(f, [target, bytes]), { protocol: 1, mode: 'pass', rows: [] });
                assert.deepEqual(readFileSync(target), bytes);
                f.io.write(target, before);
            }
            assert.deepEqual(readFileSync(evidence), original);
        } finally { release?.(); }
    });

test('an AgentRow batch still draws if the same session is verified during confirmation', async t => {
    const f = fixture(t, false), evidence = join(f.dir, AGENT_ROW_EVIDENCE_FILE);
    f.io.write(f.displayPath, jsonBytes(proofDisplay()));
    assert.equal(agentRowLoaded(f.dir, f.identity), 'mod');
    const current = JSON.parse(readFileSync(evidence, 'utf8'));
    const row = current.sessions[0];
    row.verifiedAt = row.loadedAt;
    const verified = jsonBytes(current);
    assert.deepEqual(await proofBatch(f, [evidence, verified]), { protocol: 1, mode: 'mod', rows: proofRows });
    assert.deepEqual(readFileSync(evidence), verified);
});

test('expired tickets cannot promote a row, and a resumed session rechecks the staged resources', t => {
    const f = fixture(t), time = Date.now();
    t.mock.method(Date, 'now', () => time);
    const expired = f.prove();
    t.mock.method(Date, 'now', () => time + 121_000);
    assert.equal(agentRowReady(f.dir, f.identity, expired), 'standby');
    const fresh = f.prove();
    assert.notEqual(fresh, expired);
    const hook = join(f.dir, AGENT_ROWS.name, 'plugins', AGENT_ROWS.name, 'hooks/row.ts');
    f.io.write(hook, Buffer.from('modified'));
    assert.throws(() => agentRowLoaded(f.dir, f.identity), /resource changed/);
    assert.throws(() => agentRowReady(f.dir, f.identity, fresh), /resource changed/);
    assert.deepEqual(f.settings().subagentStatusLine, f.before.subagentStatusLine);
});

test('clean Mod installs record real per-session evidence without touching settings and retain manual disable on downgrade', t=>{
    const f=fixture(t,false), settingsBefore=readFileSync(f.settingsPath), token=f.prove();
    assert.equal(readAgentRowRoute(f.dir)?.mode,'mod');
    assert.equal(agentRowReady(f.dir,f.identity,token),'mod');
    assert.deepEqual(readFileSync(f.settingsPath),settingsBefore);
    const disabled=deactivateAgentRowRoute(f.dir,true)!;
    f.io.lock(f.dir,()=>commit(f.dir,'agent-row-disable',[disabled],f.io));
    assert.equal(deactivateAgentRowRoute(f.dir),null);
    const settings={...f.settings()};delete settings.enabledPlugins;
    const retained=planAgentRowInstall(f.context,settings,true);
    assert.equal(retained.reason,'mod-disabled');assert.equal(retained.mode,'legacy');
    const explicit=planAgentRowInstall(f.context,settings,true,{preference:'mod'});
    assert.equal(explicit.mode,'mod');assert.notEqual(explicit.installationId,f.identity.installation_id);
});

test('a non-private session receipt never authorizes removal or blocks read-only editing', { skip: process.platform==='win32' }, t=>{
    const f=fixture(t), old=f.settings(), token=f.prove(), path=join(f.dir,AGENT_ROW_EVIDENCE_FILE);
    chmodSync(path,0o644);
    assert.throws(()=>agentRowReady(f.dir,f.identity,token),/private/);
    assert.equal(inspectAgentRowRoute(f.context,old,true,{evidence:false}).mode,'standby');
    assert.deepEqual(f.settings(),old);
});

test('the checked batch distinguishes a temporary render failure, an explicit opt-out and lost ownership', async t => {
    const f = fixture(t, false), token = f.prove();
    assert.equal(agentRowReady(f.dir, f.identity, token), 'mod');
    const evidencePath = join(f.dir, AGENT_ROW_EVIDENCE_FILE), evidence = readFileSync(evidencePath);
    const display = defaultDisplay();
    const row = { id: 'a', name: 'Worker', status: 'running', _row_columns: 80 };
    const batch = async (width: number) => JSON.parse(await agentRowCommand(['--agent-row-batch'], f.dir,
        () => JSON.stringify({ ...f.identity, protocol: 1, columns: 80, tasks: [{ ...row, _row_columns: width }] })));
    f.io.write(f.displayPath, jsonBytes(display));
    const valid = await batch(80);
    assert.equal(valid.mode, 'mod');
    assert.equal(typeof valid.rows[0].body, 'string');
    assert.deepEqual(await batch(-1), { protocol: 1, mode: 'mod', unavailable: true, rows: [] });
    display.subagents.enabled = false;
    f.io.write(f.displayPath, jsonBytes(display));
    assert.deepEqual(await batch(80), { protocol: 1, mode: 'mod', rows: [] });
    const settings = { ...f.settings(), subagentStatusLine: { type: 'command', command: 'foreign-renderer' } };
    f.io.write(f.settingsPath, jsonBytes(settings));
    assert.deepEqual(await batch(-1), { protocol: 1, mode: 'pass', rows: [] });
    assert.deepEqual(readFileSync(evidencePath), evidence);
    assert.deepEqual(f.settings(), settings);
});

test('retained terminal bodies are reused only for the verified request and configuration bytes', async t => {
    const f = fixture(t, false);
    const display = agentConfig(['name']);
    f.io.write(f.displayPath, jsonBytes(display));
    const session = { ...f.identity, protocol: 1, columns: 80 };
    const tasks = [
        { id: 'a', name: 'Alpha', status: 'completed', _row_columns: 80 },
        { id: 'b', name: 'Bravo', status: 'failed', _row_columns: 80 },
    ];
    const batch = async (fields: Record<string, unknown> = {}) => JSON.parse(await agentRowCommand(
        ['--agent-row-batch', '--config-dir', f.dir], undefined, () => JSON.stringify({ ...session, tasks, ...fields })));
    assert.equal(agentRowReady(f.dir, f.identity, f.prove()), 'mod');
    const initial = await batch();
    assert.match(initial.reuse, /^[a-f0-9]{64}$/u);
    assert.deepEqual(initial.rows, [{ id: 'a', body: 'Alpha' }, { id: 'b', body: 'Bravo' }]);
    const evidence = join(f.dir, AGENT_ROW_EVIDENCE_FILE), before = readFileSync(evidence);
    assert.deepEqual(await batch({ reuse: initial.reuse }),
        { protocol: 1, mode: 'mod', rows: [], reuse: initial.reuse, unchanged: true });
    assert.deepEqual(readFileSync(evidence), before);
    assert.equal((await batch({ columns: 79, tasks: tasks.map(task => ({ ...task, _row_columns: 79 })),
        reuse: initial.reuse })).unchanged, undefined);
    assert.equal((await batch({ workspace: { project_dir: f.dir }, reuse: initial.reuse })).unchanged, undefined);
    const resumed = await batch({ tasks: [{ ...tasks[0], status: 'running' }, tasks[1]], reuse: initial.reuse });
    assert.equal(resumed.reuse, undefined);
    assert.equal(resumed.rows.length, 2);

    const disabled = agentConfig(['name'], { enabled: false });
    const profiles = { version: 1, profiles: [{ id: 'disabled', name: 'Disabled', display: disabled }],
        bindings: [{ root: f.dir, profile_id: 'disabled' }] };
    const profilePath = join(f.dir, PROFILES_FILENAME);
    f.io.write(profilePath, jsonBytes(profiles));
    assert.deepEqual(await batch({ reuse: initial.reuse }), { protocol: 1, mode: 'mod', rows: [] });
    f.io.write(profilePath, jsonBytes({ ...profiles, bindings: [] }));
    assert.notEqual((await batch({ reuse: initial.reuse })).reuse, initial.reuse);

    f.io.write(f.displayPath, jsonBytes(agentConfig(['status-elapsed', 'name'])));
    assert.equal((await batch({ reuse: initial.reuse })).reuse, undefined);
    f.io.write(f.displayPath, jsonBytes(display));
    f.io.write(f.settingsPath, jsonBytes({ ...f.settings(), enabledPlugins: { [AGENT_ROWS.plugin]: false } }));
    assert.deepEqual(await batch({ reuse: initial.reuse }), { protocol: 1, mode: 'pass', rows: [] });
});

test('retained terminal rows repaint when the saved separator style changes', async t => {
    const f = fixture(t, false), columns = 20;
    const display = agentConfig(['name', 'model'], {}, { separator_style: 'classic' });
    f.io.write(f.displayPath, jsonBytes(display));
    assert.equal(agentRowReady(f.dir, f.identity, f.prove()), 'mod');
    const request = { ...f.identity, protocol: 1, columns, tasks: [
        { id: 'a', name: 'Alpha', model: 'claude-sonnet-5', status: 'completed', _row_columns: columns },
    ] };
    const batch = async (reuse?: string) => JSON.parse(await agentRowCommand(
        ['--agent-row-batch', '--config-dir', f.dir], undefined, () => JSON.stringify({ ...request, reuse })));
    const classic = await batch();
    assert.equal(classic.mode, 'mod');
    assert.deepEqual(classic.rows, [{ id: 'a', body: 'Alpha | sonnet-5' }]);
    assert.match(classic.reuse, /^[a-f0-9]{64}$/u);

    f.io.write(f.displayPath, jsonBytes({ ...display, separator_style: 'compact' }));
    const compact = await batch(classic.reuse);
    assert.equal(compact.mode, 'mod');
    assert.equal(compact.unchanged, undefined);
    assert.deepEqual(compact.rows, [{ id: 'a', body: 'Alpha · sonnet-5' }]);
    assert.match(compact.reuse, /^[a-f0-9]{64}$/u);
    assert.notEqual(compact.reuse, classic.reuse);
    assert.deepEqual(await batch(compact.reuse),
        { protocol: 1, mode: 'mod', rows: [], reuse: compact.reuse, unchanged: true });
});

test('verified batches refuse a session receipt revoked while the display snapshot is read', async t => {
    const f = fixture(t, false), evidence = join(f.dir, AGENT_ROW_EVIDENCE_FILE);
    f.io.write(f.displayPath, jsonBytes(agentConfig(['name'])));
    assert.equal(agentRowReady(f.dir, f.identity, f.prove()), 'mod');
    const batch = async (columns: number, reuse?: string) => JSON.parse(await agentRowCommand(
        ['--agent-row-batch'], f.dir, () => JSON.stringify({ ...f.identity, protocol: 1, columns, reuse,
            tasks: [{ id: 'a', name: 'Alpha', status: 'completed', _row_columns: columns }] })));
    const { reuse } = await batch(80);
    assert.match(reuse, /^[a-f0-9]{64}$/u);
    const receipt = readFileSync(evidence);
    const states = [
        () => f.io.write(evidence, jsonBytes({ ...JSON.parse(receipt.toString()), sessions: [] })),
        () => {
            const current = JSON.parse(receipt.toString());
            current.sessions[0].verifiedAt = null;
            f.io.write(evidence, jsonBytes(current));
        },
        ...(process.platform !== 'win32' ? [() => chmodSync(evidence, 0o644)] : []),
    ];
    const original = fs.openSync;
    let duringRead: (() => void) | undefined, intercepted = 0;
    let revoked: { bytes: Buffer; mode: number } | undefined;
    const open = t.mock.method(fs, 'openSync', (path: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
        if (path === f.displayPath && duringRead) {
            const replace = duringRead;
            duringRead = undefined;
            intercepted++;
            replace();
            revoked = { bytes: readFileSync(evidence), mode: statSync(evidence).mode };
        }
        return original(path, flags, mode);
    });
    syncBuiltinESMExports();
    try {
        for (const change of states) {
            for (const columns of [80, 79]) {
                const attempted = intercepted;
                f.io.write(evidence, receipt);
                duringRead = change;
                assert.deepEqual(await batch(columns, reuse), { protocol: 1, mode: 'pass', rows: [] });
                assert.equal(intercepted, attempted + 1);
                assert.deepEqual({ bytes: readFileSync(evidence), mode: statSync(evidence).mode }, revoked);
            }
        }
    } finally {
        open.mock.restore();
        syncBuiltinESMExports();
    }
});
