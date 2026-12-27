import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { lock } from '@fbincon/statusline-platform/files';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { int } from '@fbincon/statusline-core/runtime/values';
import { runtimeContext } from '../src/runtime/context.js';
import { renderRuntimeIO } from '../src/runtime/io.js';
import { UsageCollector } from '../src/runtime/usage.js';
import { FRAME_SCAN_BYTES } from '@fbincon/statusline-core/runtime/render-refresh';
import { replayPath } from '../src/runtime/usage-replay.js';
import { renderEnvironment } from '../src/rendering/environment.js';
import { assistantLine, promptLine } from './lifecycle-support.js';
import { config, rendered } from './render-support.js';
import { assert, fs, join, setup, writeLines } from './runtime-support.js';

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
