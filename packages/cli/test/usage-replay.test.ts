import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { lock } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { int, type Data } from '@fbincon/statusline-core/runtime/values';
import { runtimeContext } from '../src/runtime/context.js';
import { renderRuntimeIO } from '../src/runtime/io.js';
import { UsageCollector } from '../src/runtime/usage.js';
import { collectTask } from '../src/runtime/tasks/collect.js';
import { FRAME_SCAN_BYTES } from '@fbincon/statusline-core/runtime/render-refresh';
import { replayPath } from '../src/runtime/usage-replay.js';
import { renderEnvironment } from '../src/rendering/environment.js';
import { assistantLine, promptLine } from './lifecycle-support.js';
import { config, rendered } from './render-support.js';
import { assert, fs, join, pythonJson, setup, writeLines } from './runtime-support.js';

const padding = (JSON.stringify({ type: 'system', data: 'x'.repeat(4096) }) + '\n').repeat(256);
const assistant = (id: string, tokens: number) => ({ ...assistantLine(2), message: {
    role: 'assistant', model: 'demo', id, usage: { input_tokens: tokens, output_tokens: 10 },
} });

test('a cold resume hands off one replay, keeps the verified clock, and resumes incremental accounting', async t => {
    const f = setup(t), path = join(f.root, 'a long transcript 中文 & $.jsonl');
    f.event('UserPromptSubmit', 1);
    f.clock(3000000000n);
    writeLines(path, [promptLine('p', 1, 'private text')]);
    fs.appendFileSync(path, padding);
    writeLines(path, [assistant('a', 23)], true);
    const full = fs.statSync(path, { bigint: true }).size;
    assert(full > FRAME_SCAN_BYTES);
    const jobs: Array<() => void> = [];
    const input = { session_id: 's', transcript_path: path, prompt_id: 'p', model: { id: 'demo' } };
    const display = config(['model', 'tokens', 'task-timer']);
    const frame = async () => {
        const env = await renderEnvironment(display, input, { runtime: f.context }, false, job => jobs.push(job));
        return rendered(input, display, env);
    };
    assert.match(await frame(), /demo.*⏱ 0m 02s/u);
    const pending = replayPath(f.context), raw = fs.readFileSync(pending);
    assert(!raw.includes('private text'));
    const collector = new UsageCollector(f.context, renderRuntimeIO());
    assert(!fs.existsSync(collector.path()));
    assert.equal(collector.replay('0'.repeat(64)), false);
    f.clock(4000000000n);
    assert.match(await frame(), /demo.*⏱ 0m 03s/u);
    assert.equal(jobs.length, 1);
    assert.deepEqual(fs.readFileSync(pending), raw);
    assert(collector.replay(sha256(raw)));
    assert(!fs.existsSync(pending));
    assert.equal(collector.replay(sha256(raw)), false);
    assert.equal(int(collector.load().state.sessions.s?.files[path]?.size), full);
    assert.match(await frame(), /miss 23.*⏱ 0m 03s/u);
    writeLines(path, [assistant('b', 2)], true);
    assert.match(await frame(), /miss 25.*⏱ 0m 03s/u);
    assert.equal(jobs.length, 1, 'a small append to a large file stays on the incremental path');
});

test('lifecycle replay expires abandoned and altered requests, and never collects agent tokens', t => {
    const f = setup(t), path = join(f.root, 't.jsonl'), io = renderRuntimeIO(), entries: string[] = [];
    const collector = new UsageCollector(f.context, { ...io, entries(target) {
        entries.push(target);
        return io.entries(target);
    } }, { defer: () => {} });
    const input = { session_id: 's', transcript_path: path };
    fs.writeFileSync(path, padding);
    writeLines(path, [promptLine('p', 1), assistant('a', 20)], true);
    writeLines(join(f.root, 't', 'subagents', 'agent-a.jsonl'), [assistant('agent', 300)]);
    const pending = replayPath(f.context);
    assert.equal(collector.collectLifecycle(input), null);
    const first = fs.readFileSync(pending);
    f.clock(4000000000n);
    assert.equal(collector.replay(sha256(first)), false);
    assert.equal(collector.collectLifecycle(input), null);
    const next = fs.readFileSync(pending);
    assert.notDeepEqual(next, first);
    assert.equal(collector.replay(sha256(first)), false);
    fs.appendFileSync(pending, ' ');
    assert.equal(collector.replay(sha256(next)), false);
    assert.equal(fs.existsSync(collector.path()), false);
    fs.writeFileSync(pending, next);
    assert.equal(collector.replay(sha256(next)), true);
    assert.equal(collector.load().state.sessions.s?.last_prompt_id, 'p');
    assert.deepEqual(Object.keys(collector.load().state.sessions.s!.files), []);
    assert(!entries.some(name => name.includes('subagents')));
});

test('long resumes take turns across sessions without giving the queue a transcript path', t => {
    const f = setup(t), callbacks: Array<() => void> = [];
    const io = renderRuntimeIO();
    const scanner = new UsageCollector(f.context, io, { defer: start => callbacks.push(start) });
    const input = (session: string, count: number) => {
        const path = join(f.root, session + ' version 1.jsonl');
        writeLines(path, [promptLine('p', 1)]);
        fs.appendFileSync(path, padding);
        writeLines(path, [assistant(session, count)], true);
        return { session_id: session, transcript_path: path };
    };
    const first = input('session-one', 2), second = input('session-two', 5), third = input('session-three', 11);
    const pending = replayPath(f.context);
    const claim = () => scanner.replay(sha256(fs.readFileSync(pending)));
    assert.equal(scanner.collect(first), null);
    // Contention with the scanner does not launch another process.
    const release = lock(scanner.path() + '.lock');
    try { assert.equal(scanner.collectLifecycle(second), null); }
    finally { release(); }
    assert.equal(scanner.collectLifecycle(second), null);
    assert.equal(scanner.collect(third), null);
    const queue = fs.readFileSync(join(f.context.cacheRoot, 'statusline_usage_v2', 'pending-render-queue.json'), 'utf8');
    assert(!queue.includes(first.session_id) && !queue.includes(second.session_id) && !queue.includes(third.session_id));
    assert.equal(callbacks.length, 1);
    assert(claim());
    assert.equal(scanner.collect(first)?.[1], '2');

    // The first or third session can poll sooner without jumping the queue.
    fs.appendFileSync(first.transcript_path, padding);
    writeLines(first.transcript_path, [assistant('append', 3)], true);
    assert.equal(scanner.collect(first), null);
    assert.equal(scanner.collect(third), null);
    assert.equal(fs.existsSync(pending), false);
    assert.equal(callbacks.length, 1);
    assert.equal(scanner.collectLifecycle(second), null);
    assert.equal(callbacks.length, 2);
    assert(claim());
    assert.equal(scanner.load().state.sessions[second.session_id]?.last_prompt_id, 'p');
    assert.deepEqual(Object.keys(scanner.load().state.sessions[second.session_id]!.files), []);
    assert.equal(scanner.collect(third), null);
    assert.equal(callbacks.length, 3);
    assert(claim());
    assert.equal(scanner.collect(third)?.[1], '11');
    assert.equal(scanner.collect(first), null);
    assert.equal(callbacks.length, 4);
    assert(claim());
    assert.equal(scanner.collect(first)?.[1], '5');
});

for (const changed of ['always short', 'shorter on retry', 'has a valid view'] as const) {
    test('synchronous evidence avoids or releases a replay slot (' + changed + ')', async t => {
        const f = setup(t), callbacks: Array<() => void> = [], io = renderRuntimeIO();
        const scanner = new UsageCollector(f.context, io, { defer: start => callbacks.push(start) });
        const input = (session: string, long: boolean) => {
            const transcript_path = join(f.root, session + '.jsonl');
            fs.writeFileSync(transcript_path, long ? padding : '');
            writeLines(transcript_path, [assistant(session, 2)], true);
            return { session_id: session, transcript_path };
        };
        const first = input('first', true), short = input('short', changed !== 'always short'), next = input('next', true);
        const pending = replayPath(f.context), claim = () => scanner.replay(sha256(fs.readFileSync(pending)));
        assert.equal(scanner.collect(first), null);
        const release = lock(scanner.path() + '.lock');
        try { assert.equal(scanner.collect(short), null); }
        finally { release(); }
        assert.equal(fs.existsSync(join(f.context.cacheRoot, 'statusline_usage_v2', 'pending-render-queue.json')), false);
        if (changed !== 'always short') assert.equal(scanner.collect(short), null);
        assert.equal(scanner.collect(next), null);
        assert.equal(callbacks.length, 1);
        assert(claim());

        if (changed !== 'always short') writeLines(short.transcript_path, [assistant('short', 2)]);
        if (changed === 'has a valid view') {
            assert.equal(new UsageCollector(f.context, io, { display: true }).collect(short)?.[1], '2');
            const env = await renderEnvironment(config(['tokens']), short, { runtime: f.context },
                false, start => callbacks.push(start));
            assert.equal(env.usage(short)?.miss, '2');
        } else assert.equal(scanner.collect(short)?.[1], '2');
        assert.equal(scanner.collect(next), null);
        assert.equal(callbacks.length, 2);
        assert(claim());
        assert.equal(scanner.collect(next)?.[1], '2');
    });
}

test('different configuration roots sharing one usage directory respect the existing launch ticket', t => {
    const f = setup(t), callbacks: Array<() => void> = [], io = renderRuntimeIO();
    const secondScope = { ...f.context, configDir: join(f.root, 'other configuration') };
    fs.mkdirSync(secondScope.configDir);
    const first = new UsageCollector(f.context, io, { defer: start => callbacks.push(start) });
    const second = new UsageCollector(secondScope, io, { defer: start => callbacks.push(start) });
    const a = { session_id: 'a', transcript_path: join(f.root, 'a.jsonl') };
    const b = { session_id: 'b', transcript_path: join(f.root, 'b.jsonl') };
    for (const input of [a, b]) {
        fs.writeFileSync(input.transcript_path, padding);
        writeLines(input.transcript_path, [assistant(input.session_id, 5)], true);
    }
    assert.equal(first.collect(a), null);
    const pending = replayPath(f.context), ticket = fs.readFileSync(pending);
    assert.equal(second.collect(b), null);
    assert.equal(callbacks.length, 1);
    assert.deepEqual(fs.readFileSync(pending), ticket);
    assert.equal(second.replay(sha256(ticket)), false);
    assert(first.replay(sha256(ticket)));
    assert.equal(first.collect(a)?.[1], '5');
    assert.equal(second.collect(b), null);
    assert.equal(callbacks.length, 2);
    assert(second.replay(sha256(fs.readFileSync(pending))));
    assert.equal(second.collect(b)?.[1], '5');
});

test('a lifecycle-only sample does not dismiss another frame waiting for full accounting', t => {
    const f = setup(t), jobs: Array<() => void> = [];
    const scanner = new UsageCollector(f.context, renderRuntimeIO(), { defer: start => jobs.push(start) });
    const input = (session: string) => {
        const transcript_path = join(f.root, session + '.jsonl');
        fs.writeFileSync(transcript_path, padding);
        return { session_id: session, transcript_path };
    };
    const first = input('one'), second = input('two'), third = input('three');
    const pending = replayPath(f.context), claim = () => scanner.replay(sha256(fs.readFileSync(pending)));
    assert.equal(scanner.collect(first), null);
    assert.equal(scanner.collect(second), null);
    assert(claim());
    writeLines(second.transcript_path, [promptLine('p', 1), assistant('after-truncate', 9)]);
    assert.equal(scanner.collectLifecycle(second)?.last_prompt_id, 'p');
    assert.equal(scanner.collect(third), null);
    assert.equal(jobs.length, 1);
    assert.equal(scanner.collect(second)?.[1], '9');
    assert.equal(scanner.collect(third), null);
    assert.equal(jobs.length, 2);
    assert(claim());
});

test('an idle session does not keep its turn after the queue deadline', t => {
    const f = setup(t), jobs: Array<() => void> = [];
    const scanner = new UsageCollector(f.context, renderRuntimeIO(), { defer: start => jobs.push(start) });
    const path = join(f.root, 'long.jsonl'), one = { session_id: 's', transcript_path: path }, other = { session_id: 'other', transcript_path: path };
    fs.writeFileSync(path, padding);
    assert.equal(scanner.collect(one), null);
    assert.equal(scanner.collect(other), null);
    assert.equal(jobs.length, 1);
    f.clock(20_000_000_000n);
    assert.equal(scanner.collect(one), null);
    assert.equal(jobs.length, 2);
    assert(scanner.replay(sha256(fs.readFileSync(replayPath(f.context)))));
    assert(Object.hasOwn(scanner.load().state.sessions, 's'));
    assert(!Object.hasOwn(scanner.load().state.sessions, 'other'));
});

test('a warm display view retires a fully expired queue once', async t => {
    const f = setup(t), jobs: Array<() => void> = [];
    const scanner = new UsageCollector(f.context, renderRuntimeIO(), { display: true, defer: start => jobs.push(start) });
    const path = join(f.root, 'long.jsonl'), data = { session_id: 's', transcript_path: path };
    fs.writeFileSync(path, padding);
    writeLines(path, [assistant('a', 21)], true);
    assert.equal(scanner.collect(data), null);
    assert.equal(scanner.collect({ ...data, session_id: 'other' }), null);
    assert(scanner.replay(sha256(fs.readFileSync(replayPath(f.context)))));
    const queue = join(f.context.cacheRoot, 'statusline_usage_v2', 'pending-render-queue.json');
    assert(fs.statSync(queue).size > 0);
    f.clock(20_000_000_000n);
    const env = await renderEnvironment(config(['tokens']), data, { runtime: f.context }, false, start => jobs.push(start));
    assert.equal(env.usage(data)?.miss, '21');
    assert.equal(fs.statSync(queue).size, 0);
    assert.equal(jobs.length, 1);
});

test('an expired launcher leaves the next waiting session first in line', t => {
    const f = setup(t), jobs: Array<() => void> = [];
    const scanner = new UsageCollector(f.context, renderRuntimeIO(), { defer: start => jobs.push(start) });
    const path = join(f.root, 'long.jsonl'), first = { session_id: 's', transcript_path: path }, second = { session_id: 'other', transcript_path: path };
    fs.writeFileSync(path, padding);
    assert.equal(scanner.collect(first), null);
    assert.equal(scanner.collect(second), null);
    const pending = replayPath(f.context), expired = fs.readFileSync(pending);
    f.clock(5_000_000_000n);
    assert.equal(scanner.replay(sha256(expired)), false);
    assert.equal(scanner.collect(first), null);
    assert.equal(jobs.length, 1);
    assert.deepEqual(fs.readFileSync(pending), expired);
    assert.equal(scanner.collect(second), null);
    assert.equal(jobs.length, 2);
    assert(scanner.replay(sha256(fs.readFileSync(pending))));
    assert(Object.hasOwn(scanner.load().state.sessions, 'other'));
    assert(!Object.hasOwn(scanner.load().state.sessions, 's'));
});

test('a real worker uses the same usage lock and commits large agent tails exactly once', t => {
    const f = setup(t), path = join(f.root, 'main.jsonl'), sub = join(f.root, 'main', 'subagents', 'agent-1.jsonl');
    const env = { ...process.env, CLAUDE_CONFIG_DIR: f.root, CLAUDE_STATUSLINE_RUNTIME_DIR: join(f.root, 'cache') };
    const context = runtimeContext(f.root, env);
    const input = { session_id: 's', transcript_path: path };
    writeLines(path, [assistant('a', 20)]);
    writeLines(sub, [assistant('agent', 300)]);
    const source = new UsageCollector(context, renderRuntimeIO(), { defer: () => {} });
    assert.equal(source.collect(input)?.[1], '320');
    const before = fs.readFileSync(source.path());
    fs.appendFileSync(sub, padding);
    writeLines(sub, [assistant('agent2', 7)], true);
    assert.equal(source.collect(input), null);
    assert.deepEqual(fs.readFileSync(source.path()), before);
    const pending = replayPath(context), id = sha256(fs.readFileSync(pending));
    const replay = () => {
        const entry = fileURLToPath(new URL('../src/runtime/usage-replay-worker.js', import.meta.url));
        const result = spawnSync(process.execPath, [entry, f.root, id], { encoding: 'utf8', timeout: 15000, env, windowsHide: true });
        assert.ifError(result.error);
        assert.deepEqual([result.status, result.stderr, result.stdout], [0, '', '']);
    };
    const release = lock(source.path() + '.lock');
    try { replay(); } finally { release(); }
    assert.deepEqual(fs.readFileSync(source.path()), before);
    assert(fs.existsSync(pending));
    replay();
    assert(!fs.existsSync(pending));
    assert.equal(source.collect(input)?.[1], '327');
    replay();
    assert.equal(source.collect(input)?.[1], '327');
});

test('a large incomplete line is inspected once and consumed only when its newline arrives', t => {
    const f = setup(t), path = join(f.root, 'large.jsonl');
    const input = { session_id: 's', transcript_path: path }, queued: Array<() => void> = [];
    const collector = new UsageCollector(f.context, renderRuntimeIO(), { defer: job => queued.push(job) });
    const pending = replayPath(f.context);
    const replay = () => assert(collector.replay(sha256(fs.readFileSync(pending))));
    const text = JSON.stringify({ ...assistant('a', 13), data: 'x'.repeat(Number(FRAME_SCAN_BYTES)) });
    fs.writeFileSync(path, text);
    assert.equal(collector.collect(input), null);
    replay();
    const file = collector.load().state.sessions.s!.files[path]!;
    assert.equal(int(file.size), 0n);
    assert.equal(int(file.partial_end), BigInt(Buffer.byteLength(text)));
    assert(collector.collect(input)?.[4].turn_file);
    assert.equal(queued.length, 1);
    fs.appendFileSync(path, '\n');
    assert.equal(collector.collect(input), null);
    replay();
    assert.equal(queued.length, 2);
    assert.equal(collector.collect(input)?.[1], '13');
    const updated = collector.load().state.sessions.s!.files[path]!;
    assert.equal(int(updated.size), BigInt(Buffer.byteLength(text) + 1));
    assert.equal(updated.partial_end, undefined);
});

test('a read stops at the measured EOF and the next frame accounts for a racing append', t => {
    const f = setup(t), path = join(f.root, 'growing.jsonl');
    const input = { session_id: 's', transcript_path: path }, io = renderRuntimeIO();
    writeLines(path, [assistant('a', 10)]);
    const collector = new UsageCollector(f.context, io, { defer: () => assert.fail('small append deferred') });
    assert.equal(collector.collect(input)?.[1], '10');
    writeLines(path, [assistant('b', 2)], true);
    const before = fs.statSync(path, { bigint: true }).size;
    const read = io.lines;
    let appended = false;
    io.lines = (file, start, visit, end) => {
        if (!appended) {
            appended = true;
            assert.equal(end, before);
            writeLines(path, [assistant('c', 3)], true);
        }
        return read(file, start, visit, end);
    };
    assert.equal(collector.collect(input)?.[1], '12');
    assert.equal(int(collector.load().state.sessions.s!.files[path]!.size), before);
    assert.equal(collector.collect(input)?.[1], '15');
});

for (const [transcript, upgrade] of [
    ['main', false], ['subagent', false], ['main', true], ['subagent', true],
] as const) {
    test((upgrade ? 'upgraded' : 'cold') + ' accounting and snapshot recovery use one measured ' + transcript + ' prefix', t => {
        const f = setup(t), path = join(f.root, 'main.jsonl'), sub = join(f.root, 'main', 'subagents', 'agent-a.jsonl');
        const target = transcript === 'main' ? path : sub;
        const input = { session_id: 's', transcript_path: path };
        const timedAssistant = (id: string, tokens: number, second: number) =>
            ({ ...assistant(id, tokens), timestamp: new Date(second * 1000).toISOString() });
        const snapshot = { type: 'cost-state', timestamp: new Date(2000).toISOString(), modelUsage: { demo: { inputTokens: 100 } } };
        const prefix = timedAssistant('before', 20, 1), first = timedAssistant('first', 10, 3), later = timedAssistant('later', 5, 4);
        if (transcript === 'main')
            writeLines(path, [prefix, snapshot]);
        else {
            writeLines(path, [snapshot]);
            writeLines(sub, [prefix]);
        }
        if (upgrade) {
            const previous = new UsageCollector(f.context, renderRuntimeIO());
            assert.equal(previous.collect(input)?.[1], '100');
            const { state } = previous.load();
            state.sessions.s!.usage_scan_version = 2;
            fs.writeFileSync(previous.path(), pythonJson(state, { allowNan: true }));
        }
        writeLines(target, [first], true);
        const measuredEnd = fs.statSync(target, { bigint: true }).size;
        const io = renderRuntimeIO(), lines = io.lines, ends: Array<bigint | undefined> = [];
        io.lines = (file, start, visit, end) => {
            if (file === target) {
                if (!ends.length) writeLines(target, [later], true);
                ends.push(end);
            }
            return lines(file, start, visit, end);
        };
        const collector = new UsageCollector(f.context, io, { defer: () => assert.fail('small transcript deferred') });
        assert.equal(collector.collect(input)?.[1], '110');
        assert.deepEqual(ends, upgrade ? [measuredEnd, measuredEnd] : [measuredEnd]);
        assert.equal(int(collector.load().state.sessions.s!.files[target]!.size), measuredEnd);
        assert.equal(collector.collect(input)?.[1], '115');
        assert.equal(collector.collect(input)?.[1], '115');
    });
}

for (const withTokens of [false, true]) {
    test('an append after measuring EOF withholds idle registry evidence' + (withTokens ? ' during token collection' : ''), t => {
        const f = setup(t), path = join(f.root, 'main.jsonl'), io = renderRuntimeIO();
        const input = { session_id: 's', transcript_path: path, prompt_id: 'p' };
        f.event('UserPromptSubmit', 1);
        f.clock(5000000000n);
        f.context.processToken = pid => pid === 123 ? 'start' : null;
        writeLines(join(f.context.sessionsDir, '123.json'), [
            { pid: 123, procStart: 'start', sessionId: 's', status: 'idle', statusUpdatedAt: 3000 },
        ]);
        writeLines(path, [promptLine('p', 1)]);
        const measuredEnd = fs.statSync(path, { bigint: true }).size;
        const lines = io.lines;
        let appended = false;
        io.lines = (file, start, visit, end) => {
            if (!appended) {
                assert.equal(end, measuredEnd);
                writeLines(path, [assistantLine(4)], true);
                appended = true;
            }
            return lines(file, start, visit, end);
        };
        const collector = new UsageCollector(f.context, io, { defer: () => assert.fail('small transcript deferred') });
        const lifecycle = (): Data | null => {
            if (!withTokens) return collector.collectLifecycle(input);
            let evidence: Data | null = null;
            assert(collector.collect(input, value => { evidence = value; }));
            return evidence;
        };
        const first = lifecycle();
        assert.equal(first, null);
        assert.equal(collectTask(collector.tasks, 's', 'p', null, first)?.status, 'running');
        assert.equal(f.tasks.store.state('s', 'p')?.registry_observation ?? null, null);
        const second = lifecycle();
        assert(second);
        const task = collectTask(collector.tasks, 's', 'p', second.last_pt, second);
        assert.equal(task?.status, 'running');
        assert.equal(int(task?.last_assistant_wall_ns), 4000000000n);
    });
}

for (const change of ['replaced', 'shortened'] as const) {
    test('a transcript ' + change + ' during the read leaves committed accounting intact', t => {
        const f = setup(t), path = join(f.root, 'main.jsonl'), io = renderRuntimeIO();
        const collector = new UsageCollector(f.context, io, { defer: () => assert.fail('small transcript deferred') });
        const input = { session_id: 's', transcript_path: path };
        const first = assistant('first', 10), next = assistant('next', 20);
        writeLines(path, [first]);
        const committedEnd = fs.statSync(path).size;
        assert.equal(collector.collect(input)?.[1], '10');
        const before = fs.readFileSync(collector.path());
        writeLines(path, [assistant('lost', 30)], true);
        const lines = io.lines;
        let changed = false;
        io.lines = (file, start, visit, end) => {
            if (!changed) {
                changed = true;
                if (change === 'replaced') {
                    const replacement = join(f.root, 'replacement.jsonl');
                    writeLines(replacement, [first, next]);
                    fs.renameSync(replacement, path);
                } else {
                    fs.truncateSync(path, committedEnd);
                }
            }
            return lines(file, start, visit, end);
        };
        const result = collector.collect(input, () => assert.fail('a changed input cannot attest lifecycle'));
        assert.equal(result?.[1], '10');
        assert.deepEqual(fs.readFileSync(collector.path()), before);
        if (change === 'shortened') writeLines(path, [next], true);
        assert.equal(collector.collect(input)?.[1], '30');
    });
}
