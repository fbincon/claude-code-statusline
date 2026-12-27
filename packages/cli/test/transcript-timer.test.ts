import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { assert, fs, join, writeLines, plain, pythonJson, setup, observation } from './runtime-support.js';
import { lifecycle, promptLine, assistantLine, durationLine } from './lifecycle-support.js';
import { collectTask } from '../src/runtime/tasks/collect.js';
import { registryStatus } from '../src/runtime/registry.js';
import { processToken } from '@fbincon/statusline-platform/processes';
import { runtimeIO } from '../src/runtime/io.js';
import { SubmissionIndex } from '../src/runtime/tasks/submissions.js';
import { UsageCollector } from '../src/runtime/usage.js';
import { TaskStore } from '../src/runtime/tasks/store.js';
import { BASE, type UsageEntry } from '@fbincon/statusline-core/runtime/usage';
import { int } from '@fbincon/statusline-core/runtime/values';
import { taskElapsed } from '@fbincon/statusline-core/timing/timer';
import { TimerCadence } from '@fbincon/statusline-core/rendering/timer-cadence';
import { lock } from '@fbincon/statusline-platform/files';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { config, rendered } from './render-support.js';
import { invoke } from './final-cli-support.js';
import { renderEnvironment } from '../src/rendering/environment.js';
function registry(f: ReturnType<typeof lifecycle>, session: string, at: number) {
    fs.mkdirSync(f.context.sessionsDir, { recursive: true });
    f.context.processToken = pid => pid === 123 ? 'start' : null;
    fs.writeFileSync(join(f.context.sessionsDir, '123.json'), pythonJson({ pid: 123, procStart: 'start', sessionId: session, status: 'idle', statusUpdatedAt: Math.trunc(at * 1000) }));
}
test('tests.runtime.test_submission_index.SubmissionIndexTests.test_indexed_lookup_reads_only_the_tail_and_invalidates_on_replacement', t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl'), base = runtimeIO(), offsets: bigint[] = [];
    const io = { ...base, lines(target: string, start: bigint, visit: (raw: Buffer) => void) { offsets.push(start); return base.lines(target, start, visit); } }, index = new SubmissionIndex(f.context, io);
    fs.writeFileSync(path, '{"type":"system"}\n'.repeat(1000) + pythonJson(promptLine('p', 1)) + '\n');
    const first = index.time(path, 'p')!, offset = BigInt(fs.statSync(path).size);
    assert.equal(index.time(path, 'p'), first);
    assert.equal(offsets.length, 1);
    fs.appendFileSync(path, pythonJson(promptLine('q', 2)));
    assert.equal(index.time(path, 'q'), null);
    fs.appendFileSync(path, '\n');
    assert.ok(index.time(path, 'q')! > first);
    assert.equal(offsets.at(-1), offset);
    const replacement = join(f.root, 'replacement');
    writeLines(replacement, [promptLine('p', 3)]);
    fs.renameSync(replacement, path);
    assert.ok(index.time(path, 'p')! > first);
    assert.equal(offsets.at(-1), 0n);
});
test('tests.runtime.test_statusline_timer.QueueAndCompletionTests.test_real_queue_interrupt_sequence_freezes_at_brewed_duration', t => {
    const f = lifecycle(t), start = 1788057372.402, next = 1788058007.310, interrupted = next - .028, duration = 1824621, ended = next + duration / 1000;
    f.event('UserPromptSubmit', start, 'A', {}, 'session');
    const entry = f.feed([promptLine('A', start), { type: 'user', timestamp: new Date(interrupted * 1000).toISOString(), promptId: 'B', interruptedMessageId: 'message-being-interrupted', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }, promptLine('B', next), assistantLine(ended - .160)], {}, 'session');
    f.event('Stop', ended, 'B', {}, 'session');
    f.feed([durationLine(ended, duration)], entry, 'session');
    assert.equal(f.state('A', 'session').status, 'interrupted');
    assert.equal(f.state('B', 'session').status, 'completed');
    assert.ok(Math.abs(f.state('B', 'session').duration_ns - duration * 1e6) <= 1000);
    const result = collectTask(f.tasks, 'session', 'B', entry.last_pt, entry);
    assert.equal(f.render(result), '✓ 30m 25s');
    f.clock(BigInt(Math.trunc((ended + 600) * 1e9)), null, 'other-boot');
    assert.equal(f.render(collectTask(f.tasks, 'session', 'B', entry.last_pt, entry)), '✓ 30m 25s');
});
test('tests.runtime.test_statusline_timer.QueueAndCompletionTests.test_missing_stop_uses_verified_idle_after_assistant', t => {
    const f = lifecycle(t), entry = f.feed([promptLine('A', 1000), assistantLine(1060.5)], {}, 'missing-stop');
    registry(f, 'missing-stop', 1060.6);
    f.clock(1061000000000n);
    assert.equal(f.render(collectTask(f.tasks, 'missing-stop', 'A', entry.last_pt, entry)), '✓ 1m 01s');
    assert.equal(f.state('A', 'missing-stop').end_source, 'registry_idle');
});
test('tests.runtime.test_statusline_timer.QueueAndCompletionTests.test_idle_without_assistant_hides_withdrawn_prompt', t => {
    const f = lifecycle(t), entry = f.feed([promptLine('A', 1000)], {}, 'withdrawn');
    registry(f, 'withdrawn', 1002);
    f.clock(1003000000000n);
    assert.equal(f.render(collectTask(f.tasks, 'withdrawn', 'A', entry.last_pt, entry)), null);
    assert.equal(f.state('A', 'withdrawn').status, 'withdrawn');
});
test('verified idle after inline work can finish a task, but an idle timestamp preceding that work cannot', testContext => {
    const harness = lifecycle(testContext);
    harness.rawEvent('UserPromptSubmit', 1);
    harness.rawEvent('SubagentStart', 2, 'p', { agent_id: 'inline' });
    harness.rawEvent('SubagentStop', 3, 'p', { agent_id: 'inline' });
    const entry = harness.feed([promptLine('p', 1), assistantLine(4)]);
    registry(harness, 's', 2.5);
    harness.clock(6000000000n);
    assert.equal(collectTask(harness.tasks, 's', 'p', entry.last_pt, entry)?.status, 'running');
    registry(harness, 's', 7);
    assert.equal(collectTask(harness.tasks, 's', 'p', entry.last_pt, entry)?.status, 'running');
    registry(harness, 's', 5);
    const ended = collectTask(harness.tasks, 's', 'p', entry.last_pt, entry);
    assert.equal(ended?.end_source, 'registry_idle');
    assert.equal(harness.render(ended), '✓ 0m 04s');
});
test('a prompt-less Stop and unbound transcript ending cannot complete an unverified newer submission', testContext => {
    const harness = lifecycle(testContext);
    harness.rawEvent('UserPromptSubmit', 1, 'old');
    const entry = harness.feed([promptLine('old', 1), assistantLine(2)]);
    harness.rawEvent('UserPromptSubmit', 3, 'queued');
    harness.rawEvent('Stop', 4, null, { background_tasks: [] });
    harness.feed([durationLine(4.01, 3000)], entry);
    assert.equal(harness.state('queued').status, 'running');
    assert.equal(harness.state('queued').stop_candidate, null);
    assert.equal(harness.state('old').end_source, 'transcript_duration');
    harness.feed([promptLine('queued', 3), assistantLine(5)], entry);
    harness.rawEvent('Stop', 6, null);
    assert.equal(harness.state('queued').phase, 'stop_pending');
});
test('tests.runtime.test_statusline_timer.QueueAndCompletionTests.test_local_command_preserves_previous_completed_display', t => {
    const f = lifecycle(t), entry = f.feed([promptLine('A', 1000), assistantLine(1064.9), durationLine(1065, 65000), { type: 'user', timestamp: new Date(1066000).toISOString(), promptId: 'LOCAL', message: { role: 'user', content: '<command-name>/cost</command-name>' } }], {}, 'local');
    assert.equal(f.render(collectTask(f.tasks, 'local', 'LOCAL', entry.last_pt, entry)), '✓ 1m 05s');
    assert.equal(f.state('LOCAL', 'local').status, 'ignored');
});
test('tests.runtime.test_statusline_timer.RenderingAndFallbackTests.test_running_uses_floor_and_terminal_uses_nearest_second', t => {
    const f = lifecycle(t), running = { status: 'running', started_wall_ns: 1000000000n, started_boot_ns: null, ended_wall_ns: null, ended_boot_ns: null, duration_ns: null, boot_id: null };
    f.clock(2999999999n, null, 'boot');
    assert.equal(f.render(running), '⏱ 0m 01s');
    assert.equal(f.render({ ...running, status: 'completed', duration_ns: 1600000000n }), '✓ 0m 02s');
});
test('tests.runtime.test_statusline_timer.RenderingAndFallbackTests.test_boot_clock_used_when_valid_and_wall_clock_after_reboot', () => {
    const state = { status: 'running', started_wall_ns: 1000000000n, started_boot_ns: 10000000000n, ended_wall_ns: null, ended_boot_ns: null, duration_ns: null, boot_id: 'same' };
    assert.equal(taskElapsed(state, { wall_ns: 101000000000n, boot_ns: 12000000000n, boot_id: 'same' }), 2000000000n);
    assert.equal(taskElapsed(state, { wall_ns: 4000000000n, boot_ns: 12000000000n, boot_id: 'new' }), 3000000000n);
});
test('tests.runtime.test_statusline_timer.RenderingAndFallbackTests.test_unknown_state_is_frozen_and_marked_as_lower_bound', t => {
    const f = lifecycle(t), state = { status: 'unknown', started_wall_ns: 1000000000n, started_boot_ns: null, ended_wall_ns: 11400000000n, ended_boot_ns: null, duration_ns: null, boot_id: null };
    assert.equal(f.render(state), '? 0m 10s+');
    f.clock(999000000000n, null, null);
    assert.equal(f.render(state), '? 0m 10s+');
});
test('tests.runtime.test_statusline_timer.RenderingAndFallbackTests.test_missing_state_has_no_open_ended_time_fallback', t => {
    const f = lifecycle(t);
    f.tasks.transcript = () => null;
    assert.equal(collectTask(f.tasks, 's', 'A', 1000, { last_prompt_id: 'A', last_pt: 1000 }), null);
});
test('tests.runtime.test_statusline_timer.RenderingAndFallbackTests.test_registry_requires_live_pid_and_matching_process_start', t => {
    const f = setup(t), path = join(f.context.sessionsDir, `${process.pid}.json`);
    fs.mkdirSync(f.context.sessionsDir, { recursive: true });
    f.context.processToken = processToken;
    const value = { pid: process.pid, sessionId: 's', status: 'idle', statusUpdatedAt: 1234, procStart: 'wrong' };
    fs.writeFileSync(path, pythonJson(value));
    assert.equal(registryStatus(f.context, 's'), null);
    const token = processToken(process.pid);
    assert.ok(token);
    value.procStart = token;
    fs.writeFileSync(path, pythonJson(value));
    const accepted = plain(registryStatus(f.context, 's'));
    assert.equal(accepted.status, 'idle');
    assert.equal(accepted.status_updated_wall_ns, 1234000000);
});
test('tests.runtime.test_statusline_timer.RenderingAndFallbackTests.test_registry_filters_other_sessions_and_invalid_records_before_process_lookup', t => {
    const f = setup(t);
    fs.mkdirSync(f.context.sessionsDir, { recursive: true });
    let calls = 0;
    f.context.processToken = () => { calls++; return null; };
    for (const [pid, record] of Object.entries({ '42': { pid: 42, sessionId: 'other', statusUpdatedAt: 1234 }, '43': { pid: 43, sessionId: 's', statusUpdatedAt: true }, '44': ['invalid registry'] }))
        fs.writeFileSync(join(f.context.sessionsDir, pid + '.json'), pythonJson(record));
    assert.equal(registryStatus(f.context, 's'), null);
    assert.equal(calls, 0);
});
test('tests.runtime.test_statusline_timer.RenderingAndFallbackTests.test_unchanged_transcript_is_not_reparsed', t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl');
    writeLines(path, [promptLine('A', 1000)]);
    const collector = new UsageCollector(f.context), entry: UsageEntry = { files: {}, ids: {}, base: { ...BASE } };
    let calls = 0;
    const original = collector.tasks.transcript.bind(collector.tasks);
    collector.tasks.transcript = (...args) => { calls++; return original(...args); };
    assert.equal(collector.updateFile(entry, path, { session: 's' }), true);
    assert.equal(collector.updateFile(entry, path, { session: 's' }), false);
    assert.equal(calls, 1);
});

test('a legacy superseded timer selects the verified current task through completion and resume without rewriting history', t => {
    const f = lifecycle(t), entry = f.feed([promptLine('prompt-id', 1)]);
    f.tasks.transcript('s', [{ kind: 'prompt', prompt_id: 'message-uuid', wall_ns: 1156000000n }]);
    f.clock(6000000000n);
    const verify = (expected: string) => {
        const file = f.tasks.store.path('s'), before = fs.readFileSync(file);
        for (const prompt of ['prompt-id', 'message-uuid', null]) {
            const turn = collectTask(f.tasks, 's', prompt, entry.last_pt, entry);
            assert.equal(turn?.prompt_id, 'message-uuid');
            assert.equal(f.render(turn), expected);
        }
        assert.deepEqual(fs.readFileSync(file), before);
    };
    assert.equal(f.state('prompt-id').duration_ns, 156000000);
    verify('⏱ 0m 04s');
    f.tasks.confirm('s', 'message-uuid', 1520884000000n);
    verify('✓ 25m 20s');
    f.rawEvent('SessionStart', 1800, null, { source: 'resume' });
    verify('✓ 25m 20s');
    assert.equal(f.tasks.store.load('s')!.turns.length, 2);
});

test('the old transcript cursor backfills an explicit message pair without changing its confirmed duration', t => {
    const f = lifecycle(t), path = join(f.root, 'transcript.jsonl'), payload = { session_id: 's', transcript_path: path };
    const collector = new UsageCollector(f.context);
    f.feed([promptLine('prompt-id', 1), promptLine('message-uuid', 1.156)]);
    f.tasks.confirm('s', 'message-uuid', 1520884000000n);
    writeLines(path, [{ ...promptLine('prompt-id', 1), uuid: 'message-uuid' }]);
    const stat = fs.statSync(path, { bigint: true });
    fs.mkdirSync(join(f.root, 'statusline_usage_v2'), { recursive: true });
    fs.writeFileSync(collector.path(), pythonJson({ sessions: { s: { files: { [path]: { size: stat.size, mtime_ns: stat.mtimeNs, identity: [stat.dev, stat.ino] } },
        ids: {}, base: { ...BASE }, turn_scan_version: 7, last_pt: 1, last_prompt_id: 'prompt-id' } } }));
    collector.collectLifecycle(payload);
    const [record] = f.tasks.store.load('s')!.turns;
    assert.equal(f.tasks.store.load('s')!.turns.length, 1);
    assert.deepEqual(plain([record!.prompt_id, record!.prompt_aliases, record!.status, record!.duration_ns]), ['message-uuid', ['prompt-id'], 'completed', 1519728000000]);
    const bytes = fs.readFileSync(f.tasks.store.path('s'));
    collector.collectLifecycle(payload);
    assert.deepEqual(fs.readFileSync(f.tasks.store.path('s')), bytes);
});

test('the lifecycle cursor retries a failed task write without re-accounting tokens', t => {
    const f = lifecycle(t), path = join(f.root, 'transcript.jsonl'), input = { session_id: 's', transcript_path: path };
    const collector = new UsageCollector(f.context), transcript = collector.tasks.transcript.bind(collector.tasks);
    collector.tasks.transcript = () => { throw new Error('temporary failure'); };
    writeLines(path, [{ ...promptLine('p', 1), uuid: 'message' }, { ...assistantLine(2), message: { id: 'a', model: 'fixture', usage: { input_tokens: 12 } } }]);
    const first = collector.collect(input)!;
    assert.equal(first[4].turn_file, undefined);
    assert.equal(f.tasks.store.load('s'), null);
    collector.tasks.transcript = transcript;
    const recovered = collector.collect(input)!;
    assert.deepEqual(recovered.slice(0, 3), first.slice(0, 3));
    assert.equal(f.state('message').prompt_id, 'p');
});

test('only an unambiguous main human transcript pair adds a message alias', t => {
    const f = lifecycle(t);
    f.feed([
        { ...promptLine('original', 1), uuid: 'original-message' },
        { ...promptLine('second', 1.01), uuid: 'shared' },
        { ...promptLine('third', 1.02), uuid: 'shared' },
        { ...promptLine('side', 1.03), uuid: 'side-message', isSidechain: true },
        { ...promptLine('command', 1.04, '<command-name>/cost</command-name>'), uuid: 'command-message' },
    ]);
    assert.equal(f.state('original-message').prompt_id, 'original');
    for (const id of ['shared', 'side-message', 'command-message'])
        assert.equal(f.state(id), null);
    assert.equal(f.state('second').prompt_id, 'second');
    assert.equal(f.state('third').prompt_id, 'third');
});

async function renderTimer(f: Pick<ReturnType<typeof setup>, 'root' | 'context'>, input: unknown) {
    const result = await invoke(['render'], {
        configDir: f.root, runtime: f.context, stdin: () => JSON.stringify(input), now: () => new Date(f.context.nowMs()),
    });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    return result.stdout;
}

test('the task timer follows transcript appends without collecting token totals, inspecting agents, or repeating retention', async t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['task-timer'])));
    const assistant = { ...assistantLine(2), message: { model: 'fixture', id: 'main', usage: { input_tokens: 5 } } };
    writeLines(path, [{ ...promptLine('prompt', 1), uuid: 'message' }, assistant]);
    writeLines(join(f.root, 'transcript', 'subagents', 'agent-a.jsonl'), [{ ...assistant, message: { ...assistant.message, id: 'agent' } }]);
    const input = { session_id: 's', transcript_path: path, prompt_id: 'message' };
    const usage = new UsageCollector(f.context), full = t.mock.method(UsageCollector.prototype, 'collect');
    const subagents = t.mock.method(UsageCollector.prototype, 'subagentFiles'), prune = t.mock.method(TaskStore.prototype, 'prune');
    const offsets: bigint[] = [];
    const collect = UsageCollector.prototype.collectLifecycle;
    t.mock.method(UsageCollector.prototype, 'collectLifecycle', function (this: UsageCollector, value: unknown) {
        const lines = this.io.lines;
        this.io.lines = (file, offset, visit) => {
            assert.equal(file, path);
            offsets.push(offset);
            return lines(file, offset, visit);
        };
        try { return collect.call(this, value); }
        finally { this.io.lines = lines; }
    });
    f.clock(3000000000n);
    assert.match(await renderTimer(f, input), /⏱ 0m 02s/u);
    assert.equal(prune.mock.callCount(), 1);
    assert.match(await renderTimer(f, input), /⏱ 0m 02s/u);
    const first = fs.statSync(path, { bigint: true }).size;
    writeLines(path, [durationLine(5, 3000)], true);
    f.clock(6000000000n);
    assert.match(await renderTimer(f, input), /✓ 0m 04s/u);
    assert.deepEqual(offsets, [0n, first]);
    assert.equal(full.mock.callCount(), 0);
    assert.equal(subagents.mock.callCount(), 0);
    assert.equal(prune.mock.callCount(), 1);
    const entry = usage.load().state.sessions.s!;
    assert.equal(int((entry.turn_file as Record<string, unknown>).size), fs.statSync(path, { bigint: true }).size);
    assert.deepEqual(Object.keys(entry.files), []);
    assert.equal(entry.usage_index, undefined);
    assert.equal(f.tasks.store.state('s', 'message')?.prompt_id, 'prompt');
});

test('a transcript-only session keeps task history bounded even when classic hooks do not run', async t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl'), directory = f.tasks.store.directory();
    fs.mkdirSync(directory, { recursive: true });
    const oldest = f.tasks.store.path('past-0'), next = f.tasks.store.path('past-1');
    for (let i = 0; i < 100; i++) {
        const session = 'past-' + i, ledger = f.tasks.store.path(session), stamp = 1700000000 + i;
        fs.writeFileSync(ledger, JSON.stringify({ schema: 1, session_id: session, prompt_id: 'old', status: 'completed' }), { mode: 0o600 });
        fs.utimesSync(ledger, stamp, stamp);
    }
    const unrelated = join(directory, 'note.json');
    fs.writeFileSync(unrelated, 'unrelated data');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['task-timer'])));
    writeLines(path, [promptLine('p', 1), assistantLine(2)]);
    f.clock(4000000000n);
    assert.match(await renderTimer(f, { session_id: 's', transcript_path: path, prompt_id: 'p' }), /⏱ 0m 03s/u);
    assert.equal(f.tasks.store.state('s', 'p')?.status, 'running');
    assert.equal(fs.existsSync(oldest), false);
    assert.equal(fs.existsSync(next), true);
    assert.equal(fs.readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/u.test(name)).length, 100);
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'unrelated data');
});

test('token totals and the task timer use one accounting pass for the same transcript append', async t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['tokens', 'task-timer'])));
    const assistant = (second: number, id: string, tokens: number) => ({
        ...assistantLine(second), message: { id, usage: { input_tokens: tokens, output_tokens: 2 } },
    });
    const input = { session_id: 's', transcript_path: path, prompt_id: 'p' };
    writeLines(path, [promptLine('p', 1), assistant(2, 'a', 5)]);
    f.clock(3000000000n);
    assert.match(await renderTimer(f, input), /miss 5.*⏱ 0m 02s/u);
    const first = fs.statSync(path, { bigint: true }).size, offsets: bigint[] = [];
    const collect = UsageCollector.prototype.collect;
    t.mock.method(UsageCollector.prototype, 'collect', function (this: UsageCollector, ...args: Parameters<UsageCollector['collect']>) {
        const lines = this.io.lines;
        this.io.lines = (file, offset, visit) => {
            assert.equal(file, path);
            offsets.push(offset);
            return lines(file, offset, visit);
        };
        try { return collect.apply(this, args); }
        finally { this.io.lines = lines; }
    });
    const separate = t.mock.method(UsageCollector.prototype, 'collectLifecycle');
    writeLines(path, [assistant(3.5, 'b', 7)], true);
    f.clock(4000000000n);
    assert.match(await renderTimer(f, input), /miss 12.*⏱ 0m 03s/u);
    assert.deepEqual(offsets, [first]);
    assert.equal(separate.mock.callCount(), 0);
});

test('an attributable timer survives missing transcript input and incomplete token history', async t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['tokens', 'task-timer'])));
    fs.writeFileSync(join(f.root, 'statusline_state.json'), JSON.stringify({ sessions: { s: { files: {}, ids: {}, base: { i: 10 } } } }));
    f.event('UserPromptSubmit', 1);
    f.clock(4000000000n);
    assert.match(await renderTimer(f, { session_id: 's', prompt_id: 'p' }), /⏱ 0m 03s/u);
    assert.match(await renderTimer(f, { session_id: 's', transcript_path: path }), /⏱ 0m 03s/u);
    assert.equal(await renderTimer(f, { session_id: 's', prompt_id: 'unknown' }), '');
    assert.equal(await renderTimer(f, { session_id: 'other', prompt_id: 'p' }), '');
    writeLines(path, [promptLine('p', 1), assistantLine(2)]);
    const value = await renderTimer(f, { session_id: 's', transcript_path: path, prompt_id: 'p' });
    assert.match(value, /⏱ 0m 03s/u);
    assert.doesNotMatch(value, /hit|miss|out/u);
    const entry = new UsageCollector(f.context).load().state.sessions.s;
    assert.equal(entry?.usage_incomplete, true);
    assert.equal(f.tasks.store.state('s', 'p')?.submission_verified, true);
});

test('rendering defers repair of a damaged private ledger and keeps other fields visible', async t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['model-with-effort', 'task-timer'])));
    f.event('UserPromptSubmit', 1);
    const task = f.tasks.store.path('s'), original = fs.readFileSync(task);
    const before = Buffer.from('null');
    fs.writeFileSync(task, before);
    const mode = fs.statSync(task).mode;
    writeLines(path, [{ ...promptLine('p', 1), uuid: 'message' }, assistantLine(2)]);
    f.clock(4000000000n);
    const input = { session_id: 's', transcript_path: path, prompt_id: 'p', model: { id: 'fixture' } };
    assert.equal(await renderTimer(f, input), 'fixture\n');
    assert.deepEqual(fs.readFileSync(task), before);
    assert.equal(fs.statSync(task).mode, mode);
    assert.equal(fs.existsSync(new UsageCollector(f.context).path()), false);
    fs.writeFileSync(task, original);
    assert.match(await renderTimer(f, input), /fixture.*⏱ 0m 03s/u);
    assert.equal(f.tasks.store.state('s', 'message')?.prompt_id, 'p');
});

test('a ledger fallback does not apply a verified idle stamp while newer transcript activity is unread', async t => {
    const f = lifecycle(t), path = join(f.root, 'transcript.jsonl');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['task-timer'])));
    writeLines(path, [promptLine('p', 1), assistantLine(2)]);
    const input = { session_id: 's', prompt_id: 'p', transcript_path: path };
    f.clock(2500000000n);
    assert.match(await renderTimer(f, input), /⏱ 0m 01s/u);
    const taskPath = f.tasks.store.path('s'), ledger = fs.readFileSync(taskPath);
    writeLines(path, [assistantLine(4)], true);
    registry(f, 's', 3);
    f.clock(5000000000n);
    assert.equal(registryStatus(f.context, 's')?.status, 'idle');
    const release = lock(new UsageCollector(f.context).path() + '.lock');
    try {
        assert.match(await renderTimer(f, input), /⏱ 0m 04s/u);
        assert.match(await renderTimer(f, { session_id: 's', prompt_id: 'p' }), /⏱ 0m 04s/u);
        assert.deepEqual(fs.readFileSync(taskPath), ledger);
        assert.equal(f.tasks.store.state('s', 'p')?.phase, 'main');
    }
    finally { release(); }
    assert.match(await renderTimer(f, input), /⏱ 0m 04s/u);
    assert.equal(int(f.tasks.store.state('s', 'p')?.last_assistant_wall_ns, false), 4000000000n);
    registry(f, 's', 5);
    assert.match(await renderTimer(f, input), /✓ 0m 04s/u);
    assert.equal(f.tasks.store.state('s', 'p')?.end_source, 'registry_idle');
});

test('activity appended during registry verification keeps the task running until the next scan', async t => {
    const f = lifecycle(t), path = join(f.root, 'transcript.jsonl');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['task-timer'])));
    f.rawEvent('UserPromptSubmit', 1);
    writeLines(path, [promptLine('p', 1)]);
    const input = { session_id: 's', prompt_id: 'p', transcript_path: path };
    f.clock(2000000000n);
    assert.match(await renderTimer(f, input), /⏱ 0m 01s/u);
    const taskPath = f.tasks.store.path('s'), before = fs.readFileSync(taskPath);
    registry(f, 's', 3);
    const verify = f.context.processToken;
    f.context.processToken = pid => {
        f.context.processToken = verify;
        writeLines(path, [assistantLine(4)], true);
        return verify(pid);
    };
    f.clock(5000000000n);
    assert.match(await renderTimer(f, input), /⏱ 0m 04s/u);
    assert.equal(f.context.processToken, verify);
    assert.deepEqual(fs.readFileSync(taskPath), before);
    assert.match(await renderTimer(f, input), /⏱ 0m 04s/u);
    assert.equal(int(f.tasks.store.state('s', 'p')?.last_assistant_wall_ns), 4000000000n);
    registry(f, 's', 5);
    assert.match(await renderTimer(f, input), /✓ 0m 04s/u);
});

test('both timers keep ticking while another process holds the usage or task lock', t => {
    const f = setup(t), path = join(f.root, 'transcript.jsonl');
    fs.writeFileSync(join(f.root, CONFIG_FILENAME), JSON.stringify(config(['task-timer', 'task-active-timer'])));
    f.preferences(false, true);
    f.event('UserPromptSubmit', 1);
    for (const [at, row] of [
        [1000, observation()], [1000, observation('prompt', 1, 1000, { prompt: 'p' })],
        [2000, observation('turn_start', 2, 2000, { prompt: 'p', turn_id: 'turn' })],
    ] as const) {
        f.clock(BigInt(at) * 1000000n);
        f.store.observe([row], { timing: true });
    }
    writeLines(path, [promptLine('p', 1), assistantLine(3)]);
    const source = [
        'import { join } from "node:path";',
        'import { main } from ' + JSON.stringify(new URL('../src/main.js', import.meta.url).href) + ';',
        'const [root, input] = process.argv.slice(1);',
        'const runtime = { configDir: root, cacheRoot: root, runtimeRoot: join(root, "runtime"), sessionsDir: join(root, "sessions"),',
        '    nowMs: () => 6000, sample: () => ({ wall_ns: 6000000000n, boot_ns: 6000000000n, boot_id: "test" }), processToken: () => null };',
        'process.exitCode = await main(["render"], { configDir: root, runtime, stdin: () => input });',
    ].join('\n');
    const input = JSON.stringify({ session_id: 's', prompt_id: 'p', transcript_path: path });
    const taskPath = f.tasks.store.path('s'), ledger = fs.readFileSync(taskPath);
    const usage = new UsageCollector(f.context);
    for (const lockPath of [usage.path() + '.lock', taskPath.slice(0, -5) + '.lock']) {
        const release = lock(lockPath);
        try {
            const result = spawnSync(process.execPath, ['--input-type=module', '-e', source, f.root, input], {
                encoding: 'utf8', timeout: 10000, windowsHide: true,
            });
            assert.ifError(result.error);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stderr, '');
            assert.match(result.stdout, /⏱ 0m 05s.*Active 0m 04s/u);
            assert.deepEqual(fs.readFileSync(taskPath), ledger);
            assert.equal(fs.existsSync(usage.path()), false);
        }
        finally { release(); }
    }
});

test('a busy renderer fallback reads the clock without launching or repeating collections', async t => {
    const f = setup(t), display = config(['task-timer', 'model', 'git', 'branch-diff', 'tokens']);
    const path = join(f.root, 'transcript.jsonl'), input = {
        session_id: 's', prompt_id: 'p', transcript_path: path, model: { id: 'visible' }, cwd: f.root,
    };
    f.event('UserPromptSubmit', 1);
    f.clock(4000000000n);
    writeLines(path, [promptLine('p', 1), assistantLine(2), durationLine(3, 2000)]);
    const file = f.tasks.store.path('s'), ledger = fs.readFileSync(file);
    const env = await renderEnvironment(display, input, { runtime: f.context, snapshotsOnly: true },
        false, () => assert.fail('unexpected background collection'));
    const text = rendered(input, display, env);
    assert.match(text, /⏱ 0m 03s.*visible.*Git ….*Diff —/u);
    assert.equal(fs.existsSync(new UsageCollector(f.context).path()), false);
    assert.deepEqual(fs.readFileSync(file), ledger);
});

test('small timing corrections affect the visible clocks only and leave protocol values and evidence exact', async t => {
    const f = setup(t), display = config(['task-timer', 'task-active-timer']), input = { session_id: 's', prompt_id: 'p' };
    f.preferences(false, true);
    f.event('UserPromptSubmit', 1);
    for (const row of [observation(), observation('prompt', 1, 1000, { prompt: 'p' }),
        observation('turn_start', 2, 2000, { prompt: 'p', turn_id: 'turn' })]) {
        f.clock(BigInt(Number(row.observed_at_ms) * 1e6));
        f.store.observe([row], { timing: true });
    }
    const cadence = new TimerCadence(), file = f.tasks.store.path('s'), original = fs.readFileSync(file);
    const frame = async (ms: number) => {
        f.clock(BigInt(ms) * 1_000_000n);
        cadence.begin();
        const env = await renderEnvironment(display, input, { runtime: f.context, cadence });
        const value = rendered(input, display, env);
        cadence.delivered();
        return value;
    };
    assert.match(await frame(3980), /⏱ 0m 02s.*Active 0m 01s/u);
    assert.match(await frame(5030), /⏱ 0m 03s.*Active 0m 02s/u);
    assert.equal(plain(f.protocol.activePoint('s', 'p')).value, 3.03);
    assert.match(rendered(input, display, await renderEnvironment(display, input, { runtime: f.context })), /⏱ 0m 04s.*Active 0m 03s/u);
    assert.match(await frame(5990), /⏱ 0m 04s.*Active 0m 03s/u);
    assert.deepEqual(fs.readFileSync(file), original);
});

test('one frame samples both clocks together and shows a pending label only while awaiting a verified native ending', async t => {
    const f = setup(t), display = config(['task-timer', 'task-active-timer']), input = { session_id: 's', prompt_id: 'p' };
    f.preferences(false, true);
    f.event('UserPromptSubmit', 1);
    const observe = (row: ReturnType<typeof observation>) => {
        f.clock(BigInt(Number(row.observed_at_ms) * 1e6));
        f.store.observe([row], { timing: true });
    };
    observe(observation());
    observe(observation('prompt', 1, 1000, { prompt: 'p' }));
    observe(observation('turn_start', 2, 2000, { prompt: 'p', turn_id: 'turn' }));
    const frame = async (frequent = true) => rendered(input, display, await renderEnvironment(display, input,
        { runtime: f.context }, false, frequent ? () => assert.fail('unexpected slow work') : undefined));
    f.clock(4000000000n);
    const sample = t.mock.method(f.context, 'sample');
    assert.match(await frame(), /⏱ 0m 03s.*Active 0m 02s/u);
    assert.equal(sample.mock.callCount(), 1);
    sample.mock.restore();
    f.tasks.confirm('s', 'p', 4000000000n, 'transcript_stop');
    assert.match(await frame(), /✓ 0m 03s.*Active …/u);
    assert.equal(f.protocol.activePoint('s', 'p').value, null);
    assert.doesNotMatch(await frame(false), /Active/u);
    f.clock(6000000000n);
    assert.doesNotMatch(await frame(), /Active/u);
    observe(observation('turn_end', 3, 6000, { prompt: 'p', turn_id: 'turn',
        payload: { status: 'completed', duration_ms: 4000, wait_coverage: true } }));
    assert.match(await frame(), /✓ 0m 05s.*Active 0m 04s/u);
});
