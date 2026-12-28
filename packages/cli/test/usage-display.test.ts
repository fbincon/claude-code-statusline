import test from 'node:test';
import { lock } from '@fbincon/statusline-platform/files';
import { usageTokenText } from '@fbincon/statusline-core/runtime/usage';
import { DEFAULT_HOST } from '@fbincon/statusline-core/config/draft';
import { UsageCollector } from '../src/runtime/usage.js';
import { renderRuntimeIO } from '../src/runtime/io.js';
import { usageDisplayPath, readUsageDisplay } from '../src/runtime/usage-display.js';
import { renderEnvironment } from '../src/rendering/environment.js';
import { RegistryReadCache } from '../src/runtime/registry.js';
import { observations } from '../src/diagnostics/observations.js';
import { TaskStore } from '../src/runtime/tasks/store.js';
import { assistantLine, promptLine } from './lifecycle-support.js';
import { config, rendered } from './render-support.js';
import { assert, fs, join, observation, setup, writeLines } from './runtime-support.js';

const assistant = (id: string, count: number | bigint) => ({ ...assistantLine(2), message: {
    role: 'assistant', model: 'demo', id, usage: { input_tokens: count, output_tokens: 2 },
} });

test('a periodic frame reads the committed token and task view without opening the accounting ledger', async t => {
    const f = setup(t), path = join(f.root, 'chat.jsonl');
    const data = { session_id: 's', transcript_path: path, prompt_id: 'p' };
    f.preferences(true, true);
    f.event('UserPromptSubmit', 1);
    for (const row of [observation(), observation('prompt', 1, 1000, { prompt: 'p' }),
        observation('turn_start', 2, 2000, { prompt: 'p', turn_id: 'main' })]) {
        f.clock(BigInt(Number(row.observed_at_ms) * 1e6));
        f.store.observe([row], { timing: true });
    }
    // Put the active timer and live metrics before the total timer.
    const display = config(['run-state', 'task-active-timer', 'task-timer', 'tokens']);
    writeLines(path, [promptLine('p', 1), assistant('a', 7)]);
    const snapshots = t.mock.method(UsageCollector.prototype, 'load');
    const histories = t.mock.method(TaskStore.prototype, 'load');
    const frame = async (periodic = true) => rendered(data, display,
        await renderEnvironment(display, data, { runtime: f.context }, false, periodic ? () => assert.fail('unexpected replay') : undefined));
    f.clock(3000000000n);
    assert.match(await frame(), /Active 0m 01s.*⏱ 0m 02s.*miss 7/u);
    const view = usageDisplayPath(f.context, 's'), usage = new UsageCollector(f.context);
    const displayBytes = fs.readFileSync(view), usageBytes = fs.readFileSync(usage.path());
    const first = snapshots.mock.callCount();
    const previousHistories = histories.mock.callCount();
    f.clock(4000000000n);
    const release = lock(usage.path() + '.lock');
    try {
        assert.match(await frame(), /Active 0m 02s.*⏱ 0m 03s.*miss 7/u);
        assert.equal(snapshots.mock.callCount(), first);
        assert.equal(histories.mock.callCount(), previousHistories + 1);
        assert.deepEqual(fs.readFileSync(view), displayBytes);
        assert.deepEqual(fs.readFileSync(usage.path()), usageBytes);
    } finally { release(); }
    writeLines(path, [assistant('b', 4)], true);
    assert.equal(readUsageDisplay(f.context, renderRuntimeIO(), data, true), null);
    assert.match(await frame(), /miss 11/u);
    assert.equal(snapshots.mock.callCount(), first + 1);
    const afterAppend = fs.readFileSync(view);
    assert.notDeepEqual(afterAppend, displayBytes);
    const otherSession = lock(usage.path() + '.lock');
    try {
        assert.match(await frame(), /miss 11/u, 'a committed append survives contention on the very next callback');
        assert.equal(snapshots.mock.callCount(), first + 1);
        assert.deepEqual(fs.readFileSync(view), afterAppend);
    } finally { otherSession(); }
    assert.match(await frame(false), /miss 11/u);
    assert.equal(snapshots.mock.callCount(), first + 2);
});

test('the display view tracks incomplete tails, newly created directories, and changed agent transcripts', t => {
    const f = setup(t), io = renderRuntimeIO(), path = join(f.root, 'chat.jsonl');
    const data = { session_id: 's', transcript_path: path, prompt_id: 'p' };
    const large = 10_000_000_000_000_009n;
    const collector = new UsageCollector(f.context, io, { pruneHistory: 'on-create', display: true });
    writeLines(path, [promptLine('p', 1), assistant('main', large)]);
    fs.appendFileSync(path, '{"type":"assistant"');
    const first = collector.collect(data);
    assert.equal(first?.[1], usageTokenText(large));
    const view = () => readUsageDisplay(f.context, io, data, true);
    assert.equal(view()?.lifecycle, null, 'a partial line cannot authorize registry idle');
    assert.equal(view()?.usage?.[1], usageTokenText(large));
    assert.equal(readUsageDisplay(f.context, io, { ...data, session_id: 'other' }, true), null);
    assert.equal(readUsageDisplay(f.context, io, { ...data, transcript_path: join(f.root, 'other.jsonl') }, true), null);
    const sub = join(f.root, 'chat', 'subagents', 'nested', 'agent-one.jsonl');
    writeLines(sub, [assistant('agent', 4)]);
    assert.equal(view(), null);
    collector.collect(data);
    assert.equal(view()?.usage?.[4]._raw_token_counts && (view()?.usage?.[4]._raw_token_counts as Record<string, unknown>).miss, large + 4n);
    writeLines(sub, [assistant('next', 9)], true);
    assert.equal(view(), null);
    collector.collect(data);
    fs.appendFileSync(path, '}\n');
    assert.equal(view(), null);
    collector.collect(data);
    assert.equal(view()?.lifecycle?.last_prompt_id, 'p');
    const replacement = join(f.root, 'replacement');
    writeLines(replacement, [promptLine('p', 1), assistant('replacement', 5)]);
    fs.renameSync(replacement, path);
    assert.equal(view(), null);
});

for (const [label, usage] of [
    ['exact input', { input_tokens: 9_007_199_254_740_995n, cache_read_input_tokens: 2 }],
    ['observed zero output', { output_tokens: 0 }],
    ['input and output', { input_tokens: 1723, output_tokens: 851 }],
] as const) {
    test('the display view preserves ' + label + ' and local command evidence', async t => {
        const f = setup(t), path = join(f.root, 'command.jsonl');
        const data = { session_id: 's', transcript_path: path, prompt_id: 'local' };
        writeLines(path, [promptLine('local', 1, '<command-name>/cost</command-name>'), {
            ...assistantLine(2), message: { role: 'assistant', id: 'fixture', model: 'demo', usage },
        }]);
        f.clock(3000000000n);
        const read = (display: ReturnType<typeof config>, periodic: boolean) =>
            renderEnvironment(display, data, { runtime: f.context }, false, periodic ? () => assert.fail('unexpected replay') : undefined);
        const compact = config(['tokens', 'input-tokens', 'output-tokens', 'task-timer']);
        const full = config(['tokens', 'input-tokens', 'output-tokens', 'task-timer'], {
            formatting: { ...compact.formatting, number_format: 'full' },
        });
        for (const display of [compact, full]) {
            const original = await read(display, false), first = rendered(data, display, original);
            const warm = await read(display, true);
            assert.equal(rendered(data, display, warm), first);
            const cached = await read(display, true);
            assert.equal(rendered(data, display, cached), first);
            assert.deepEqual(cached.usage(data)?.counts, original.usage(data)?.counts);
            assert.equal(cached.task(data)?.state, null);
        }
        const evidence = readUsageDisplay(f.context, renderRuntimeIO(), data, true);
        assert.equal((evidence?.lifecycle?.last_local_command as Record<string, unknown>).prompt_id, 'local');
    });
}

test('a committed display view preserves local commands without a prompt ID during contention', async t => {
    const f = setup(t), path = join(f.root, 'chat.jsonl'), io = renderRuntimeIO();
    const data = { session_id: 's', transcript_path: path };
    f.event('UserPromptSubmit', 1);
    const command = promptLine('local', 2, '<command-name>/cost</command-name>');
    delete command.promptId;
    writeLines(path, [assistant('a', 12), command]);
    f.clock(3000000000n);
    const collector = new UsageCollector(f.context, io, { display: true });
    assert.equal(collector.collect(data)?.[1], '12');
    assert.equal(f.tasks.store.state('s', 'p')?.status, 'running');

    const release = lock(collector.path() + '.lock');
    try {
        const display = config(['input-tokens', 'task-timer']);
        const env = await renderEnvironment(display, data, { runtime: f.context }, false, () => assert.fail('unexpected replay'));
        assert.equal(env.usage(data)?.counts?.input_tokens, 12n);
        assert.equal(env.task(data)?.state, null);
    } finally { release(); }

    f.clock(33000000000n);
    assert.equal(readUsageDisplay(f.context, io, data, true), null);
});

test('invalid and oversized display views do not supply lifecycle or diagnostic evidence', async t => {
    const f = setup(t), path = join(f.root, 'chat.jsonl'), io = renderRuntimeIO();
    const data = { session_id: 's', transcript_path: path, prompt_id: 'p' };
    const collector = new UsageCollector(f.context, io, { display: true });
    writeLines(path, [promptLine('p', 1), assistant('a', 12)]);
    assert.equal(collector.collect(data)?.[1], '12');
    const target = usageDisplayPath(f.context, 's'), original = fs.readFileSync(target);
    const moved = join(f.root, 'old-usage.json');
    fs.renameSync(collector.path(), moved);
    assert.equal(fs.existsSync(collector.path()), false);
    assert.equal(readUsageDisplay(f.context, io, data, true), null);
    fs.renameSync(moved, collector.path());
    assert.equal(readUsageDisplay(f.context, io, data, true)?.usage?.[1], '12');
    for (const corrupt of [
        (view: Record<string, any>) => { view.usage._raw_token_counts.extra = 0; },
        (view: Record<string, any>) => { view.usage._raw_token_counts.out = false; },
        (view: Record<string, any>) => { view.lifecycle.turn_file.size = 0; },
        (view: Record<string, any>) => { view.lifecycle.last_local_command = { prompt_id: 'invalid id', ts: 1 }; },
        (view: Record<string, any>) => { view.checked = f.context.nowMs() + 1; },
        (view: Record<string, any>) => { view.scope = 'another configuration'; },
    ]) {
        const view = JSON.parse(original.toString('utf8')) as Record<string, any>;
        corrupt(view);
        fs.writeFileSync(target, JSON.stringify(view));
        assert.equal(readUsageDisplay(f.context, io, data, true), null);
    }
    const oversized = Buffer.alloc(64 * 1024 + 1, 0x78);
    fs.writeFileSync(target, oversized);
    assert.equal(readUsageDisplay(f.context, io, data, true), null);
    f.clock(4000000000n);
    const display = config(['input-tokens', 'task-timer']);
    const busy = await renderEnvironment(display, data, { runtime: f.context, snapshotsOnly: true });
    assert.equal(busy.usage(data), null);
    assert.match(rendered(data, display, busy), /⏱ 0m 03s/u);
    const reads: string[] = [];
    const facts = { installation: { main: 'owned', subagent: 'absent' } as const, host_version: null, runtime: null };
    const report = observations({ display, host: { ...DEFAULT_HOST } }, 'main', data, f.context, {
        read(file) {
            reads.push(file);
            try { return fs.readFileSync(file); }
            catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
        },
    }, facts, true, null, busy);
    assert.equal(report.get('input-tokens')?.[0]?.status, 'observed');
    assert.equal(busy.usage(data)?.counts?.input_tokens, 12n);
    assert(reads.includes(collector.path()));
    assert(!reads.includes(target));
    assert.deepEqual(fs.readFileSync(target), oversized);
});

test('the periodic registry index detects new evidence and rechecks process identity', t => {
    const f = setup(t), session = 's', io = renderRuntimeIO(), registry = new RegistryReadCache();
    const target = join(f.context.sessionsDir, '123.json'), readDirectory = io.entries, readRegistry = io.readRegistry!;
    const dirs = t.mock.fn(readDirectory), reads = t.mock.fn(readRegistry);
    // A replacement within one NTFS clock tick can preserve all stat fields.
    const frozen = new Map<string, ReturnType<typeof io.stat>>();
    const view = { ...io, entries: dirs, readRegistry: reads, stat(path: string, follow?: boolean) {
        if (!frozen.has(path)) frozen.set(path, io.stat(path, follow));
        return frozen.get(path)!;
    } };
    const put = (name: string, pid: number, at: number, status: string) =>
        writeLines(name, [{ pid, procStart: 'active', sessionId: session, status, statusUpdatedAt: at }]);
    let live = true;
    f.context.processToken = () => live ? 'active' : null;
    put(target, 123, 2000, 'busy');
    const status = () => registry.read(f.context, session, view)?.status ?? null;
    assert.equal(status(), 'busy');
    assert.equal(status(), 'busy');
    assert.equal(dirs.mock.callCount(), 1);
    assert.equal(reads.mock.callCount(), 2, 'the live row is not cached by size and timestamps');
    live = false;
    assert.equal(status(), null);
    assert.equal(reads.mock.callCount(), 4, 'a registry miss rechecks directory membership');
    live = true;
    put(target, 123, 3000, 'idle');
    assert.equal(status(), 'idle');
    put(join(f.context.sessionsDir, '456.json'), 456, 4000, 'busy');
    // Newer busy evidence wins even if the parent timestamp looks unchanged.
    assert.equal(status(), 'busy');
    assert.equal(registry.read(f.context, 'another', view), null);
    const fakeSpecial = { ...view, stat(path: string, follow?: boolean) {
        const metadata = view.stat(path, follow);
        return path === target ? { ...metadata, regular: false } : metadata;
    }, readRegistry(path: string) {
        assert.notEqual(path, target, 'an indexed entry became a special file');
        return readRegistry(path);
    } };
    assert.equal(registry.read(f.context, session, fakeSpecial)?.pid, 456n);
    assert.equal(registry.read({ ...f.context, processToken: pid => pid === 123 ? 'active' : null }, session, fakeSpecial), null);
});

for (const previous of ['missing', 'busy'] as const) {
    test('the periodic registry finds a new idle PID after a ' + previous + ' status with unchanged directory times', t => {
        const f = setup(t), io = renderRuntimeIO(), registry = new RegistryReadCache();
        const directory = f.context.sessionsDir, entries = t.mock.fn(io.entries);
        f.context.processToken = () => 'active';
        const put = (pid: number, sessionId: string, status: string, statusUpdatedAt: number) =>
            writeLines(join(directory, `${pid}.json`), [{ pid, procStart: 'active', sessionId, status, statusUpdatedAt }]);
        put(123, previous === 'busy' ? 's' : 'other', 'busy', 1000);
        const metadata = io.stat(directory);
        const view = { ...io, entries, stat: (path: string, follow?: boolean) => path === directory ? metadata : io.stat(path, follow) };
        const pid = () => registry.read(f.context, 's', view)?.pid ?? null;
        assert.equal(pid(), previous === 'busy' ? 123n : null);

        put(456, 's', 'idle', 1500);
        f.clock(2000000000n);
        if (previous === 'busy') {
            assert.equal(pid(), 123n);
            assert.equal(entries.mock.callCount(), 1, 'a stable busy frame reuses the recent index');
            f.clock(3000000000n);
        }
        assert.equal(pid(), 456n);
        assert.equal(entries.mock.callCount(), 2);
    });
}

for (const missing of ['directory', 'file'] as const) {
    test('the periodic registry reads current status without a ' + missing + ' inode', t => {
        const f = setup(t), io = renderRuntimeIO(), registry = new RegistryReadCache();
        const directory = f.context.sessionsDir, target = join(directory, '456.json');
        f.context.processToken = () => 'active';
        const put = (pid: number, sessionId: string, status: string, statusUpdatedAt: number) =>
            writeLines(join(directory, `${pid}.json`), [{ pid, procStart: 'active', sessionId, status, statusUpdatedAt }]);
        put(123, 's', 'busy', 1000);
        put(456, 't', 'busy', 1000);
        const unknown = missing === 'directory' ? directory : target;
        const metadata = { ...io.stat(unknown), ino: 0n };
        const view = { ...io, stat: (path: string, follow?: boolean) => path === unknown ? metadata : io.stat(path, follow) };
        assert.equal(registry.read(f.context, 's', view)?.pid, 123n);
        // A row without a stable identity can move to the requested session.
        put(456, 's', 'idle', 2000);
        assert.equal(registry.read(f.context, 's', view)?.pid, 456n);
    });
}
