import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { PROTOCOL_VERSION } from '@fbincon/statusline-core/contracts/runtime';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { observation as makeObservation } from './runtime-support.js';
import { promptLine } from './lifecycle-support.js';
import { activeSubagents, observeSubagents } from '../src/runtime/active-subagents.js';
import { runtimeContext } from '../src/runtime/context.js';
import { GitCollector } from '../src/runtime/git.js';
import { runtimeIO } from '../src/runtime/io.js';
import { AgentDurations } from '../src/runtime/live/durations.js';
import { RuntimeProtocol } from '../src/runtime/live/protocol.js';
import { LiveStore } from '../src/runtime/live/store.js';
import { publishSessionEffort, sessionEffortReader } from '../src/runtime/session-effort.js';
import { TaskService } from '../src/runtime/tasks/service.js';
import { SubmissionIndex } from '../src/runtime/tasks/submissions.js';
import { UsageCollector } from '../src/runtime/usage.js';
import { detailService } from '../src/tasks/service.js';

const when = 1000;
const session = 's', prompt = 'p';
const promptEvent = { session_id: session, prompt_id: prompt, hook_event_name: 'UserPromptSubmit', prompt: 'sample prompt' };
const subagentEvent = { session_id: session, prompt_id: prompt, agent_id: 'fixture', hook_event_name: 'SubagentStart' };
const effort = { session_id: session, model: { id: 'model' }, effort: { level: 'high' } };
const branch = { kind: 'branch', branch: 'main' };

function fixture(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'statusline-runtime-target-')));
    t.after(() => removeTree(root));
    const config = join(root, 'config'), external = join(root, '外置 runtime & cache'), transcript = join(root, 'transcript.jsonl');
    mkdirSync(config, { mode: 0o700 });
    mkdirSync(external, { mode: 0o700 });
    writeFileSync(join(config, FILE_RULES.collection.path), '{"schema_version":2,"native_timing":false,"live_metrics":true}\n', { mode: 0o600 });
    writeFileSync(transcript, JSON.stringify(promptLine(prompt, when / 1000, 'sample prompt')) + '\n', { mode: 0o600 });
    const forRoot = (selected: string) => ({
        ...runtimeContext(config, { CLAUDE_STATUSLINE_RUNTIME_DIR: selected }),
        nowMs: () => when, sample: () => ({ wall_ns: 1_000_000_000n, boot_ns: 1_000_000_000n, boot_id: 'fixture' }),
    });
    return { root, external, config, transcript, forRoot };
}

function snapshot(path: string): unknown {
    const info = lstatSync(path);
    return [info.mode, info.isDirectory()
        ? readdirSync(path).sort().map(name => [name, snapshot(join(path, name))])
        : readFileSync(path).toString('base64')];
}

test('an external runtime and cache root supports reads and publication using the current paths', t => {
    const f = fixture(t), context = f.forRoot(f.external), task = new TaskService(context);
    if (process.platform !== 'win32') chmodSync(f.external, 0o755);
    const mode = statSync(f.external).mode;
    task.handle(promptEvent);
    task.handle(subagentEvent);
    const durations = new AgentDurations(context);
    durations.observe(subagentEvent);
    assert.ok(Object.hasOwn(durations.load(session), 'fixture'));
    const submissions = new SubmissionIndex(context, runtimeIO());
    assert.equal(submissions.time(f.transcript, prompt), 1_000_000_000n);
    observeSubagents(context, subagentEvent);
    assert.equal(activeSubagents(context, session), true);
    publishSessionEffort(context, effort, when);
    assert.equal(sessionEffortReader(context)(session).status, 'observed');
    const live = new LiveStore(context);
    assert.equal(live.observe([makeObservation('heartbeat')]).accepted, 1);
    assert.equal(live.load(session)?.session_id, session);
    const git = new GitCollector(context);
    git.writeCache(session, f.root, branch, true);
    assert.deepEqual(git.readCache(session, f.root, true), branch);
    const collector = new UsageCollector(context);
    assert.match(collector.path(), /statusline_usage_v2[/\\]state\.json$/u);
    collector.collectLifecycle({ session_id: session, transcript_path: f.transcript });
    assert.ok(existsSync(collector.path()));
    const details = detailService({ session_id: session, prompt_id: prompt }, context);
    assert.equal(details.prompt_id, prompt);
    assert.equal(details.evidence[0]?.status, 'partial');
    assert.equal(existsSync(join(f.config, 'statusline_runtime')), false);
    assert.equal(statSync(f.external).mode, mode);
});

test('[runtime-link-refusal] a linked runtime root or store cannot supply state or create locks in its destination', async t => {
    const f = fixture(t), actual = f.forRoot(f.external), task = new TaskService(actual);
    task.handle(promptEvent);
    new LiveStore(actual).observe([makeObservation('heartbeat')]);
    const git = new GitCollector(actual);
    git.writeCache(session, f.root, branch, true);
    publishSessionEffort(actual, effort, when);
    const before = snapshot(f.external);
    const link = (from: string, to: string) => symlinkSync(to, from, process.platform === 'win32' ? 'junction' : 'dir');
    const rootLink = join(f.root, 'linked runtime'), internal = join(f.root, 'selected runtime');
    link(rootLink, f.external);
    mkdirSync(internal);
    for (const role of [FILE_RULES.turns, FILE_RULES.live, FILE_RULES['git-cache'], FILE_RULES['session-effort']])
        link(join(internal, role.path), join(f.external, role.path));

    for (const selected of [rootLink, internal]) {
        const context = f.forRoot(selected), rejected = new TaskService(context), collector = new GitCollector(context);
        assert.equal(rejected.store.load(session), null);
        assert.throws(() => rejected.handle({ ...promptEvent, session_id: 'new-session' }), /symbolic link or reparse/u);
        const runtime = new RuntimeProtocol(context);
        const observe = await runtime.handle(JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation: 'observe',
            payload: { observations: [makeObservation('heartbeat', 0, when, { session: 'new-session' })] } }));
        assert.equal(observe.status, 2);
        assert.equal((observe.response.error as { code: string }).code, 'source_unavailable');
        assert.equal(collector.readCache(session, f.root, true), null);
        collector.writeCache('new-session', f.root, branch, true);
        publishSessionEffort(context, { ...effort, session_id: 'new-session' }, when);
        assert.equal(sessionEffortReader(context)(session).status, 'source_unavailable');
        const details = detailService({ session_id: session, prompt_id: prompt }, context);
        assert.equal(details.evidence[0]?.status, 'source_unavailable');
        assert.equal(details.evidence[1]?.status, 'source_unavailable');
        assert.deepEqual(snapshot(f.external), before);
    }
    const selected = f.forRoot(rootLink);
    observeSubagents(selected, subagentEvent);
    assert.equal(new SubmissionIndex(selected, runtimeIO()).time(f.transcript, prompt), null);
    assert.equal(new UsageCollector(selected).collectLifecycle({ session_id: session, transcript_path: f.transcript }), null);
    assert.deepEqual(snapshot(f.external), before);
});

test('an external directory owned by another POSIX user is rejected before creating state or locks', { skip: process.platform === 'win32' }, t => {
    const f = fixture(t), context = f.forRoot(f.external);
    chmodSync(f.external, 0o775);
    const before = snapshot(f.external), owner = statSync(f.external).uid;
    const effectiveUser = t.mock.method(process as NodeJS.Process & { geteuid(): number }, 'geteuid', () => owner ^ 1);
    try {
        assert.throws(() => new LiveStore(context).observe([makeObservation('heartbeat')]), { name: 'OwnedFileError', reason: 'owner' });
        assert.throws(() => new AgentDurations(context).observe(subagentEvent), { name: 'OwnedFileError', reason: 'owner' });
        assert.throws(() => new TaskService(context).handle(promptEvent), { name: 'OwnedFileError', reason: 'owner' });
        assert.equal(new SubmissionIndex(context, runtimeIO()).time(f.transcript, prompt), null);
        assert.equal(new UsageCollector(context).collectLifecycle({ session_id: session, transcript_path: f.transcript }), null);
        new GitCollector(context).writeCache(session, f.root, branch, true);
        observeSubagents(context, subagentEvent);
        publishSessionEffort(context, effort, when);
    } finally { effectiveUser.mock.restore(); }
    assert.deepEqual(snapshot(f.external), before);
});

function withForeignDirectory(t: TestContext, directory: string, run: () => void): void {
    const readStat = fs.lstatSync, owner = statSync(directory).uid ^ 1;
    const stat = t.mock.method(fs, 'lstatSync', ((...args: Parameters<typeof readStat>) => {
        const info = readStat(...args);
        if (args[0] === directory && info?.isDirectory())
            Object.defineProperty(info, 'uid', { value: typeof info.uid === 'bigint' ? BigInt(owner) : owner });
        return info;
    }) as typeof readStat);
    syncBuiltinESMExports();
    try { run(); }
    finally { stat.mock.restore(); syncBuiltinESMExports(); }
}

test('foreign product subdirectories cannot supply state or be written under an owned external root', { skip: process.platform === 'win32' }, t => {
    const f = fixture(t), context = f.forRoot(f.external), live = new LiveStore(context);
    live.observe([makeObservation('heartbeat')]);
    const before = snapshot(f.external);
    withForeignDirectory(t, live.directory(), () => {
        assert.equal(live.load(session), null);
        assert.equal(detailService({ session_id: session }, context).evidence[1]?.status, 'source_unavailable');
        assert.throws(() => live.observe([makeObservation('heartbeat', 0, when, { session: 'new-session' })]),
            { name: 'OwnedFileError', reason: 'owner' });
        assert.deepEqual(snapshot(f.external), before);
    });
    assert.equal(live.load(session)?.session_id, session);
});

test('an ordinary shared Claude configuration root does not need product directory ownership', { skip: process.platform === 'win32' }, t => {
    const f = fixture(t), context = f.forRoot(f.config), mode = statSync(f.config).mode;
    withForeignDirectory(t, f.config, () => {
        const tasks = new TaskService(context);
        tasks.handle(promptEvent);
        assert.equal(tasks.store.state(session, prompt)?.prompt_id, prompt);
        const live = new LiveStore(context);
        assert.equal(live.observe([makeObservation('heartbeat')]).accepted, 1);
        const git = new GitCollector(context);
        git.writeCache(session, f.root, branch, true);
        assert.deepEqual(git.readCache(session, f.root, true), branch);
    });
    assert.equal(statSync(f.config).mode, mode);
});

test('[runtime-size-and-legacy] oversized existing task state is preserved and legacy usage remains readable', t => {
    const f = fixture(t), context = f.forRoot(f.external), task = new TaskService(context);
    task.handle(promptEvent);
    const target = task.store.path(session), maximum = FILE_RULES.turns.maxBytes, mode = statSync(target).mode;
    truncateSync(target, maximum + 1);
    const before = statSync(target);
    assert.equal(task.store.load(session), null);
    assert.throws(() => task.handle({ ...promptEvent, prompt_id: 'later' }), /Unsafe owned file or directory \(size\)/u);
    assert.equal(statSync(target).size, before.size);
    assert.equal(statSync(target).mtimeMs, before.mtimeMs);
    assert.equal(statSync(target).mode, mode);
    const legacy = join(f.external, 'statusline_state.json');
    writeFileSync(legacy, '{"sessions":{"s":{"files":{},"ids":{},"base":{"i":1}}}}\n', { mode: 0o644 });
    const bytes = readFileSync(legacy), legacyMode = statSync(legacy).mode;
    const usage = new UsageCollector(context).load();
    assert.equal(usage.dropped, true);
    assert.ok(usage.state.sessions.s?.usage_incomplete);
    assert.deepEqual(readFileSync(legacy), bytes);
    assert.equal(statSync(legacy).mode, legacyMode);
});
