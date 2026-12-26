import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ACTIVE_SUBAGENT_LIMIT, applySubagentActivity, emptySubagentState,
    observedSubagentActivity, subagentActivity } from '@fbincon/statusline-core/runtime/active-subagents';
import { run } from '@fbincon/statusline-platform/launch';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { activeSubagents, activeSubagentsFromState, activeSubagentsPath, observeSubagents } from '../src/runtime/active-subagents.js';
import { runtimeContext } from '../src/runtime/context.js';
import { hook } from '../src/runtime/hook.js';
import { readDataJson } from '../src/runtime/json-data.js';
import { TaskStore } from '../src/runtime/tasks/store.js';

function fixture(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'statusline-active-subagents-'));
    t.after(() => removeTree(root));
    let now = 1000, boot = 'fixture';
    const context = { ...runtimeContext(root, {}), nowMs: () => now,
        sample: () => ({ wall_ns: BigInt(now) * 1000000n, boot_ns: BigInt(now) * 1000000n + 1n, boot_id: boot }) };
    writeFileSync(join(root, 'claude-statusline-runtime.json'), '{"schema_version":2,"native_timing":false,"live_metrics":false}');
    const input = (name: string, data: Record<string, unknown> = {}) => ({ session_id: 's', hook_event_name: name, ...data });
    const emit = async (at: number, name: string, data: Record<string, unknown> = {}) => {
        now = at;
        await hook(() => JSON.stringify(input(name, data)), context);
    };
    const record = (at: number, name: string, data: Record<string, unknown> = {}) => {
        now = at;
        observeSubagents(context, input(name, data));
    };
    const active = (at: number = now, session = 's') => {
        now = at;
        return activeSubagents(context, session);
    };
    return { root, context, emit, record, active, boot(id: string) { boot = id; }, path: activeSubagentsPath(context, 's') };
}

test('classic hooks keep session activity across prompts and settle the last agent without altering timer history', async t => {
    const f = fixture(t), timing = new TaskStore(f.context);
    assert.equal(f.active(), null);
    await f.emit(1000, 'SessionStart', { source: 'startup' });
    assert.equal(f.active(), false);
    await f.emit(1100, 'UserPromptSubmit', { prompt_id: 'first', prompt: 'start two agents' });
    await f.emit(1200, 'SubagentStart', { prompt_id: 'first', agent_id: 'alpha' });
    await f.emit(1300, 'SubagentStart', { prompt_id: 'first', agent_id: 'beta' });
    assert.equal(f.active(), true);
    await f.emit(1400, 'UserPromptSubmit', { prompt_id: 'next', prompt: 'another prompt' });
    assert.deepEqual(Object.keys(timing.state('s', 'first')!.active_agents), []);
    assert.deepEqual(Object.keys(timing.state('s', 'next')!.active_agents), []);
    assert.equal(f.active(), true);
    await f.emit(1500, 'SubagentStop', { prompt_id: 'next', agent_id: 'alpha' });
    assert.equal(f.active(), true);
    await f.emit(1600, 'SubagentStop', { prompt_id: 'next', agent_id: 'beta',
        background_tasks: [{ id: 'alpha', type: 'subagent', status: 'running' }, { id: 'beta', type: 'subagent', status: 'running' }] });
    assert.equal(f.active(), false);
    assert.equal(timing.state('s', 'first')!.had_subagents, true);
    const saved = readFileSync(f.path);
    const permissions = statSync(f.path).mode;
    assert.equal(activeSubagentsFromState(readDataJson(saved.toString('utf8')), 's', 1200), null);
    assert.equal(activeSubagentsFromState(readDataJson(saved.toString('utf8')), 's', 1600), false);
    assert.equal(f.active(1600, 'different'), null);
    assert.equal(activeSubagents({ ...f.context, configDir: join(f.root, 'other configuration') }, 's'), null);
    assert.deepEqual(readFileSync(f.path), saved);
    assert.equal(statSync(f.path).mode, permissions);
});

test('main background snapshots recognize pending agents and settle only their own coverage', t => {
    const f = fixture(t);
    f.record(1000, 'SubagentStart', { agent_id: 'foreground' });
    f.record(2000, 'Stop', { background_tasks: [
        { id: 'pending', type: 'subagent', status: 'pending' }, { id: 'shell', type: 'shell', status: 'running' },
        { id: 'team', type: 'in_process_teammate', status: 'running' }] });
    const previous = readFileSync(f.path);
    f.record(2500, 'Stop');
    f.record(2800, 'Stop', { background_tasks: [{ id: 'pending', type: 'subagent' }] });
    assert.deepEqual(readFileSync(f.path), previous);
    f.record(3000, 'Stop', { background_tasks: Array.from({ length: ACTIVE_SUBAGENT_LIMIT },
        (_, index) => ({ id: 'shell-' + index, type: 'shell', status: 'running' })) });
    f.record(3100, 'SubagentStop', { agent_id: 'foreground' });
    assert.equal(f.active(), true);
    f.record(3200, 'Stop', { background_tasks: [] });
    assert.equal(f.active(), false);

    f.record(3500, 'SubagentStart', { agent_id: 'second-foreground' });
    f.record(3600, 'Stop', { background_tasks: [] });
    assert.equal(f.active(), true);
    f.record(3700, 'Stop', { background_tasks: [{ id: 'second-foreground', type: 'subagent', status: 'failed' }] });
    assert.equal(f.active(), false);
    f.record(3650, 'Stop', { background_tasks: [{ id: 'second-foreground', type: 'subagent', status: 'pending' }] });
    assert.equal(f.active(3800), false);
});

test('duplicate and older observations cannot revive a stopped agent, and compaction preserves active work', t => {
    const f = fixture(t);
    f.record(1400, 'SubagentStop', { agent_id: 'orphan' });
    assert.equal(f.active(), null);
    f.record(1200, 'SubagentStart', { agent_id: 'orphan' });
    assert.equal(f.active(1500), null);
    f.record(1600, 'SubagentStart', { agent_id: 'active' });
    const started = readFileSync(f.path);
    f.record(1700, 'SubagentStart', { agent_id: 'active' });
    f.record(1800, 'SessionStart', { source: 'compact' });
    assert.deepEqual(readFileSync(f.path), started);
    f.record(1900, 'SubagentStop', { agent_id: 'active' });
    const stopped = readFileSync(f.path);
    f.record(1850, 'SubagentStart', { agent_id: 'active' });
    f.record(2000, 'SubagentStart', { agent_id: 'active' });
    f.record(2100, 'SubagentStop', { agent_id: 'active' });
    assert.deepEqual(readFileSync(f.path), stopped);
    assert.equal(f.active(), false);
    f.record(2200, 'Stop', { background_tasks: [{ id: 'active', type: 'subagent', status: 'running' }] });
    assert.equal(f.active(), false);
});

test('verified later prompts can reuse an agent ID, and resuming a session excludes the previous run', async t => {
    const f = fixture(t);
    await f.emit(1000, 'SessionStart', { source: 'startup' });
    await f.emit(1100, 'UserPromptSubmit', { prompt_id: 'p1', prompt: 'begin' });
    await f.emit(1200, 'SubagentStart', { agent_id: 'a', prompt_id: 'p1' });
    await f.emit(1300, 'SubagentStop', { agent_id: 'a', prompt_id: 'p1' });
    await f.emit(1400, 'UserPromptSubmit', { prompt_id: 'p2', prompt: 'resume agent' });
    await f.emit(1500, 'SubagentStart', { agent_id: 'a', prompt_id: 'unknown' });
    assert.equal(f.active(), false);
    await f.emit(1600, 'SubagentStart', { agent_id: 'a', prompt_id: 'p2' });
    assert.equal(f.active(), true);
    f.record(1700, 'SubagentStop', { agent_id: 'a', prompt_id: 'p1' });
    assert.equal(f.active(), true);
    f.record(1800, 'SessionEnd');
    assert.equal(f.active(), false);
    f.record(1850, 'SubagentStart', { agent_id: 'late' });
    assert.equal(f.active(), false);
    f.record(1900, 'SessionStart', { source: 'resume' });
    f.record(1600, 'SubagentStart', { agent_id: 'old' });
    assert.equal(f.active(2000), null);
    f.record(2100, 'SubagentStart', { agent_id: 'new' });
    assert.equal(f.active(), true);
    f.boot('second-boot');
    assert.equal(f.active(), null);
});

function notification(id: string, status: string): string {
    return `<task-notification>
<task-id>${id}</task-id>
<tool-use-id>tool-${id}</tool-use-id>
<output-file>/tmp/output</output-file>
<status>${status}</status>
<summary>Example agent result</summary>
</task-notification>`;
}

test('attributed terminal notifications settle known agents even without a stop hook or a background list', async t => {
    const f = fixture(t);
    const deliver = (at: number, promptId: string, prompt: string, source?: string, sessionId = 's') =>
        f.emit(at, 'UserPromptSubmit', { session_id: sessionId, prompt_id: promptId, prompt, source });
    await f.emit(1000, 'SessionStart', { source: 'startup' });
    await deliver(1100, 'p', 'begin', 'user');
    await f.emit(1200, 'SubagentStart', { agent_id: 'alpha', prompt_id: 'p' });
    await f.emit(1250, 'SubagentStart', { agent_id: 'beta', prompt_id: 'p' });
    await deliver(1300, 'wrong-session', notification('alpha', 'completed'), 'system', 'other');
    await deliver(1350, 'unknown', notification('unknown', 'completed'), 'system');
    await deliver(1400, 'literal', notification('alpha', 'completed'), 'user');
    await deliver(1450, 'progress', notification('alpha', 'running'), 'system');
    await deliver(1500, 'ordinary', 'A quotation follows:\n' + notification('alpha', 'completed'), 'user');
    assert.equal(f.active(), true);

    await deliver(1550, 'first-terminal', notification('alpha', 'completed'), 'system');
    assert.equal(f.active(), true);
    const state = JSON.parse(readFileSync(f.path, 'utf8')) as { agents: { id: string; phase: string }[] };
    assert.deepEqual(state.agents.map(({ id, phase }) => [id, phase]), [['alpha', 'ended'], ['beta', 'active']]);
    // Hosts that omit the new source field still provide a positively attributed delivery.
    await deliver(1600, 'last-terminal', notification('beta', 'failed'));
    assert.equal(f.active(), false);
});

test('a terminal delivery from a prior use of an agent ID cannot close its resumed execution', async t => {
    const f = fixture(t);
    await f.emit(1000, 'SessionStart', { source: 'startup' });
    await f.emit(1100, 'UserPromptSubmit', { prompt_id: 'p1', prompt: 'first prompt', source: 'user' });
    await f.emit(1200, 'SubagentStart', { agent_id: 'a', prompt_id: 'p1' });
    await f.emit(1300, 'SubagentStop', { agent_id: 'a', prompt_id: 'p1' });
    const report = { prompt_id: 'old-delivery', prompt: notification('a', 'completed'), source: 'system' };
    await f.emit(1400, 'UserPromptSubmit', report);
    await f.emit(1500, 'UserPromptSubmit', { prompt_id: 'p2', prompt: 'resume agent', source: 'user' });
    await f.emit(1600, 'SubagentStart', { agent_id: 'a', prompt_id: 'p2' });
    await f.emit(1700, 'UserPromptSubmit', report);
    await f.emit(1750, 'UserPromptSubmit', { ...report, prompt_id: 'late-delivery' });
    assert.equal(f.active(), true);
    await f.emit(1800, 'SubagentStop', { agent_id: 'a', prompt_id: 'p2' });
    assert.equal(f.active(), false);
});

test('stale session barriers and snapshots cannot settle or repopulate a newer run', t => {
    const f = fixture(t), task = (id: string) => ({ id, type: 'subagent', status: 'running' });
    f.record(1000, 'SessionStart', { source: 'startup' });
    f.record(1500, 'Stop', { background_tasks: [task('old')] });
    f.record(2000, 'SessionEnd');
    f.record(2300, 'Stop', { background_tasks: [task('late')] });
    assert.equal(f.active(), false);
    f.record(3000, 'SessionStart', { source: 'resume' });
    f.record(3500, 'Stop', { background_tasks: [task('new')] });
    const current = readFileSync(f.path);
    f.record(1950, 'SessionEnd');
    f.record(2500, 'SessionStart', { source: 'resume' });
    f.record(2700, 'Stop', { background_tasks: [] });
    f.record(2750, 'Stop', { background_tasks: [task('stale')] });
    assert.deepEqual(readFileSync(f.path), current);
    assert.equal(f.active(3550), true);
    f.record(3600, 'Stop', { background_tasks: [] });
    assert.equal(f.active(), false);
});

test('rotating terminal history leaves new observations usable, while lost active work stays unknown', () => {
    const state = emptySubagentState('cap', 'fixture');
    let at = 0;
    const apply = (name: string, data: Record<string, unknown> = {}) => {
        const event = subagentActivity({ session_id: 'cap', hook_event_name: name, ...data });
        assert(event);
        const time = BigInt(++at) * 1000000n;
        applySubagentActivity(state, event, { wall_ns: time, boot_ns: time, boot_id: 'fixture' });
    };
    for (let i = 0; i <= ACTIVE_SUBAGENT_LIMIT; i++) {
        const agent_id = 'historical-' + i;
        apply('SubagentStart', { agent_id });
        apply('SubagentStop', { agent_id });
    }
    assert.equal(state.agents.length, ACTIVE_SUBAGENT_LIMIT);
    assert.equal(state.limited, false);
    assert.equal(observedSubagentActivity(state, at), false);
    const stale = subagentActivity({ session_id: 'cap', hook_event_name: 'Stop',
        background_tasks: [{ id: 'historical-0', type: 'subagent', status: 'running' }] });
    assert(stale);
    assert.equal(applySubagentActivity(state, stale, { wall_ns: 1000000n, boot_ns: 1000000n, boot_id: 'fixture' }), false);
    apply('Stop', { background_tasks: [{ id: 'today', type: 'subagent', status: 'pending' }] });
    assert.equal(observedSubagentActivity(state, at), true);
    apply('Stop', { background_tasks: [] });
    assert.equal(observedSubagentActivity(state, at), false);
    for (let i = 0; i <= ACTIVE_SUBAGENT_LIMIT; i++) apply('SubagentStart', { agent_id: 'many-' + i });
    assert.equal(state.limited, true);
    for (let i = 1; i <= ACTIVE_SUBAGENT_LIMIT; i++) apply('SubagentStop', { agent_id: 'many-' + i });
    assert.equal(observedSubagentActivity(state, at), null);
});

test('a missing, oversized or invalid activity snapshot does not become a positive observation', t => {
    const f = fixture(t);
    assert.equal(f.active(), null);
    mkdirSync(dirname(f.path), { recursive: true });
    writeFileSync(f.path, '1'.repeat(1024 * 1024 + 1), { mode: 0o600 });
    assert.equal(f.active(), null);
    writeFileSync(f.path, '{"schema":1,"session_id":"different","agents":[]}', { mode: 0o600 });
    assert.equal(f.active(), null);
    assert.equal(activeSubagentsFromState({ schema: 1, session_id: 's', agents: [] }, 's', 3000), null);
});

test('concurrent classic observations publish a complete per-session snapshot', async t => {
    const f = fixture(t);
    f.record(1000, 'SessionStart', { source: 'startup' });
    const writer = `
        const [runtimeModule, activityModule, root, rawIndex] = process.argv.slice(1);
        const { runtimeContext } = await import(runtimeModule);
        const { observeSubagents } = await import(activityModule);
        const index = Number(rawIndex), time = BigInt(index + 2) * 1000000000n;
        observeSubagents({ ...runtimeContext(root, {}), sample: () => ({ wall_ns: time, boot_ns: time, boot_id: 'fixture' }) },
            { session_id: 's', hook_event_name: 'SubagentStart', agent_id: 'agent-' + index });
    `;
    const results = await Promise.all(Array.from({ length: 5 }, (_, index) =>
        run({ executable: process.execPath, args: ['--input-type=module', '-e', writer] },
            [new URL('../src/runtime/context.js', import.meta.url).href,
                new URL('../src/runtime/active-subagents.js', import.meta.url).href, f.root, String(index)])));
    for (const result of results) assert.equal(result.code, 0, result.stderr);
    const state = JSON.parse(readFileSync(f.path, 'utf8')) as { agents: { id: string; phase: string }[] };
    const active = state.agents.filter(row => row.phase === 'active').map(row => row.id).sort();
    assert.deepEqual(active, Array.from({ length: 5 }, (_, index) => 'agent-' + index));
    assert.equal(f.active(7000), true);
});
