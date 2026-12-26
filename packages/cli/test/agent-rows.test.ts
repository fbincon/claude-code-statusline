import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BY_SCOPE } from '@fbincon/statusline-core/config/catalog';
import { CONFIG_FILENAME, defaultItem } from '@fbincon/statusline-core/config/display';
import { DEFAULT_HOST } from '@fbincon/statusline-core/config/draft';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import type { DisplayDraft, InstanceDraft } from '@fbincon/statusline-core/contracts/ui';
import { decode } from '@fbincon/statusline-core/json';
import { displayWidth, strip, styledUnits } from '@fbincon/statusline-core/rendering/layout';
import { parse } from '@fbincon/statusline-core/rendering/styles';
import { rowSpans } from '@fbincon/statusline-core/rendering/spans';
import { sampleAgents } from '@fbincon/statusline-core/rendering/sample-scenarios';
import { RenderTrace } from '@fbincon/statusline-core/rendering/trace';
import { renderOrderedTasks } from '@fbincon/statusline-core/rendering/subagents';
import { SESSION_EFFORT_TTL_MS } from '@fbincon/statusline-core/rendering/subagent-effort';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { ConfigurationService } from '../src/config/service.js';
import { AGENT_ROW_PROTOCOL_BYTES, renderAgentRowBatch } from '../src/rendering/agent-rows.js';
import { render } from '../src/rendering/main.js';
import { previewAdapter } from '../src/rendering/preview.js';
import { runtimeContext } from '../src/runtime/context.js';
import { AgentDurations } from '../src/runtime/live/durations.js';
import { TaskService } from '../src/runtime/tasks/service.js';
import { contextFor } from '../src/sources/context.js';
import { SourceService } from '../src/sources/service.js';
import { agentConfig, env, task, updateDisplay } from './render-support.js';
import { observation } from './runtime-support.js';

function fixture(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'agent rows '));
    t.after(() => removeTree(root));
    const save = (display: DisplayDraft) => writeFileSync(join(root, CONFIG_FILENAME), JSON.stringify(display));
    const payload = (tasks: unknown[], columns = 80) => ({ session_id: 'session', cwd: root, columns, tasks });
    return { root, save, payload };
}

function instance(type: string, text: string | null = null): InstanceDraft {
    return { id: type, type_id: type, enabled: true, options: defaultItem(), text };
}

test('every catalog type uses the callback renderer with identical terminal styles and graphemes', async t => {
    const f = fixture(t);
    const types = [...BY_SCOPE.subagent.keys()];
    assert.equal(types.length, 17);
    for (const language of ['en', 'zh-CN'] as const) {
        const display = agentConfig([], {}, { theme: 'ocean', use_colors: true, statusline_language: language });
        for (const type of types) {
            const node = instance(type, type === 'text' ? '进度 é👩🏽‍💻' : null);
            if (type === 'current-dir') node.options.link = 'on';
            display.subagents.instances = type === 'spacer' ? [instance('name'), node, instance('text', '终')] : [node];
            f.save(display);
            // A full temporary path may exceed 80 columns on Windows. Keep
            // both fitting checks and exercise the link where the label fits.
            const wide = type === 'current-dir' ? Math.max(80, displayWidth(f.root) + 8) : 80;
            for (const columns of new Set([6, 80, wide])) {
                const agent = task({ id: '代理', name: '探👩🏽‍💻é', cwd: f.root, status: 'completed', _frozen_duration_ms: 42000 });
                const legacy = JSON.parse(await render(() => JSON.stringify(f.payload([agent], columns)), { configDir: f.root }, true));
                const result = await renderAgentRowBatch(decode(JSON.stringify(f.payload([{ ...agent, _row_columns: columns }], columns))), f.root);
                assert.deepEqual(result, [{ id: '代理', body: legacy.content }], language + ' ' + type + ' ' + columns);
                assert(displayWidth(legacy.content) <= columns);
                if (columns === wide) {
                    assert(strip(legacy.content).length > 0, type);
                    if (type === 'current-dir') assert(styledUnits(legacy.content).some(unit => unit.link?.startsWith('file:')));
                    if (type === 'text') assert.match(strip(legacy.content), /é👩🏽‍💻/u);
                }
            }
        }
    }
});

test('ordinary separator modes match the backend preview and both subagent render transports', async t => {
    const f = fixture(t), preview = await previewAdapter(f.root), columns = 100;
    const [agent] = sampleAgents('normal');
    for (const [statusline_language, level] of [['en', 'high'], ['zh-CN', '高']] as const) {
        for (const [separator_style, outer] of [['classic', ' | '], ['compact', ' · ']] as const) {
            const display = agentConfig(['status', 'name', 'model', 'effort', 'current-dir'], {},
                { use_colors: true, palette: 'ansi', directory_style: 'basename', separator_style, statusline_language });
            f.save(display);
            const callback = await render(() => JSON.stringify(f.payload([agent], columns)), { configDir: f.root }, true);
            const { id, content } = JSON.parse(callback) as { id: string; content: string };
            assert.deepEqual(await renderAgentRowBatch(f.payload([{ ...agent, _row_columns: columns }], columns), f.root), [{ id, body: content }]);
            assert.deepEqual(preview({ display, host: DEFAULT_HOST }, columns).subagents[0], rowSpans(content));
            assert.equal(strip(content), ['⏱ Explore', 'sonnet-5 · ' + level, 'src'].join(outer));
            for (const boundary of [outer, ' · ']) assert(content.includes('\x1b[90m' + boundary + '\x1b[0m'));
        }
    }
});

test('an empty body hides a row while an unavailable or disabled batch leaves host rows alone', async t => {
    const f = fixture(t), display = agentConfig(['name']);
    const first = { id: 'a', name: 'A', _row_columns: 4 };
    const valid = f.payload([first], 4);
    for (const invalid of [null, [], { ...valid, session_id: '' }, { ...valid, cwd: 'relative' }, { ...valid, columns: '4' },
        { ...valid, columns: 10_001 }, { ...valid, tasks: [first, first] }, f.payload([{ ...first, _row_nested: 'true' }], 4),
        f.payload([{ ...first, _row_upstream: 'inactive' }], 4), ...[{}, { id: '   ' }, { id: 'b', _row_columns: -1 },
            { id: 'b', _row_columns: 5 }, { id: 'b', _row_columns: 1.5 }, { id: 'b', _row_columns: '3' }].map(row => f.payload([first, row], 4))]) {
        assert.deepEqual(await renderAgentRowBatch(invalid, f.root), []);
    }
    display.subagents.enabled = false;
    f.save(display);
    assert.deepEqual(await renderAgentRowBatch(valid, f.root), []);
    display.subagents.enabled = true;
    display.subagents.instances = [];
    f.save(display);
    assert.deepEqual(await renderAgentRowBatch(valid, f.root), [{ id: 'a', body: '' }]);
    display.subagents.instances = [instance('name')];
    f.save(display);
    assert.deepEqual(await renderAgentRowBatch(f.payload([{ ...first, _row_columns: 0 }], 0), f.root), [{ id: 'a', body: '' }]);
});

test('an empty status icon consumes no subagent row quota in either ordinary mode', async t => {
    const f = fixture(t), columns = 30;
    const tasks = [
        { id: 'empty', status: 'running', _row_columns: columns },
        { id: 'visible', status: 'running', model: 'claude-sonnet-5', _row_columns: columns },
    ];
    const input = f.payload(tasks, columns);
    for (const separator_style of ['classic', 'compact'] as const) {
        const display = agentConfig(['status', 'model'], { row_limit: 1 }, { separator_style, use_colors: true, palette: 'ansi' });
        display.subagents.instances[0]!.options.formatting.icons = 'off';
        f.save(display);
        const expected = ['','\x1b[1;33msonnet-5\x1b[0m'];
        assert.deepEqual(await renderAgentRowBatch(input, f.root), tasks.map(({ id }, i) => ({ id, body: expected[i] })));
        const callback = await render(() => JSON.stringify(input), { configDir: f.root }, true);
        assert.deepEqual(callback.trimEnd().split('\n').map(line => JSON.parse(line)), tasks.map(({ id }, i) => ({ id, content: expected[i] })));
    }
});

test('each row fits its own width before it consumes quota or advances continuous Powerline colors', async t => {
    const f = fixture(t), display = agentConfig(['name', 'task'], {}, { use_colors: true, theme: 'dark', separator_style: 'powerline' });
    Object.assign(display.powerline, { color_mode: 'continuous', padding: 'none', end_cap: false });
    f.save(display);
    const rows = (firstWidth: number) => renderAgentRowBatch(f.payload([
        { id: 'first', name: 'A', label: 'X', _row_columns: firstWidth },
        { id: 'second', name: 'B', label: 'Y', _row_columns: 14 },
    ], 14), f.root);
    const narrow = await rows(1), wide = await rows(14), exhausted = await rows(0);
    assert.equal(strip(narrow[0]!.body!), 'A');
    assert.equal(strip(wide[0]!.body!), 'A>X');
    assert.equal(strip(narrow[1]!.body!), strip(wide[1]!.body!));
    const background = (body: string) => parse(styledUnits(body)[0]!.style).background;
    assert.notDeepEqual(background(narrow[1]!.body!), background(wide[1]!.body!));
    assert.deepEqual(background(exhausted[1]!.body!), background(wide[0]!.body!));
    display.subagents = { ...display.subagents, instances: [instance('context-used')], row_limit: 1, hide_completed: true };
    f.save(display);
    const taskRows = (count?: number) => renderAgentRowBatch(f.payload([
        { id: 'ended', status: 'completed', _row_columns: 20 },
        { id: 'first', tokenCount: count, contextWindowSize: 100, _row_columns: 20 },
        { id: 'second', tokenCount: 50, contextWindowSize: 100, _row_columns: 20 },
    ]), f.root);
    assert.deepEqual((await taskRows()).map(row => Boolean(row.body)), [false, false, true]);
    assert.deepEqual((await taskRows(1)).map(row => Boolean(row.body)), [false, true, false]);
});

test('Mod and legacy give active rows priority over successful completions at a finite limit', async t => {
    const f = fixture(t);
    const tasks = [
        { id: 'first', name: 'First', status: 'completed', _row_columns: 80 },
        { id: 'second', name: 'Second', status: 'running', _row_columns: 80 },
    ];
    const input = f.payload(tasks);
    const cases = [
        [1, false, ['', 'Second']],
        [2, false, ['First', 'Second']],
        [null, false, ['First', 'Second']],
        [2, true, ['', 'Second']],
        [0, false, ['', '']],
    ] as const;
    for (const [limit, hideCompleted, expected] of cases) {
        f.save(agentConfig(['name'], { row_limit: limit, hide_completed: hideCompleted }));
        const settings = `row_limit=${limit}, hide_completed=${hideCompleted}`;
        const mod = await renderAgentRowBatch(input, f.root);
        assert.deepEqual(mod, tasks.map(({ id }, i) => ({ id, body: expected[i] })), `Mod with ${settings}`);
        const legacy = await render(() => JSON.stringify(input), { configDir: f.root }, true);
        assert.deepEqual(legacy.trim().split('\n').map(line => JSON.parse(line)),
            tasks.map(({ id }, i) => ({ id, content: expected[i] })), `legacy with ${settings}`);
    }
    f.save(agentConfig(['name'], { row_limit: 1 }));
    for (const status of ['running', 'failed', 'killed']) {
        const both = f.payload([{ ...tasks[0], status }, tasks[1]]);
        assert.deepEqual((await renderAgentRowBatch(both, f.root)).map(row => row.body), ['First', '']);
    }
});

test('nested Mod rows fill spare quota while top-level rows keep their place and final color order', async t => {
    const f = fixture(t);
    const parent = { id: 'parent', name: 'Parent', status: 'running', _row_columns: 80 };
    const child = { id: 'child', name: 'Child', status: 'running', _row_columns: 78, _row_nested: true };
    const sibling = { id: 'sibling', name: 'Sibling', status: 'running', _row_columns: 80 };
    const display = agentConfig(['name'], {}, { use_colors: true, theme: 'dark', separator_style: 'powerline' });
    Object.assign(display.powerline, { color_mode: 'continuous', padding: 'none', end_cap: false });
    f.save(display);
    const expected = await renderAgentRowBatch(f.payload([parent, sibling]), f.root);
    display.subagents.row_limit = 2;
    f.save(display);
    assert.deepEqual(await renderAgentRowBatch(f.payload([parent, child, sibling]), f.root), [...expected.slice(0, 1), { id: 'child', body: '' }, expected[1]]);
    const withSpare = await renderAgentRowBatch(f.payload([parent, child]), f.root);
    assert.deepEqual(withSpare.map(row => strip(row.body!)), ['Parent', 'Child']);
    const nestedBeforeTop = await renderAgentRowBatch(f.payload([child, sibling]), f.root);
    display.subagents.row_limit = null;
    f.save(display);
    assert.deepEqual(nestedBeforeTop, await renderAgentRowBatch(f.payload([child, sibling]), f.root));
    assert.deepEqual((await renderAgentRowBatch(f.payload([parent, child, sibling]), f.root)).map(row => strip(row.body!)),
        ['Parent', 'Child', 'Sibling']);
});

test('Mod row quota excludes upstream hides and reserves observable third-party bodies', async t => {
    const f = fixture(t);
    const display = agentConfig(['name'], { row_limit: 1 });
    const alpha = { id: 'alpha', name: 'Alpha', status: 'running', _row_columns: 80 };
    const beta = { id: 'beta', name: 'Beta', status: 'running', _row_columns: 80 };
    f.save(display);
    const hidden = { ...alpha, _row_upstream: 'hidden' };
    const provided = { ...alpha, _row_upstream: 'body' };
    assert.deepEqual(await renderAgentRowBatch(f.payload([hidden, beta]), f.root), [{ id: 'alpha' }, { id: 'beta', body: 'Beta' }]);
    assert.deepEqual(await renderAgentRowBatch(f.payload([beta, provided]), f.root), [{ id: 'beta', body: '' }, { id: 'alpha' }]);
    assert.deepEqual(await renderAgentRowBatch(f.payload([{ ...provided, _row_nested: true }, beta]), f.root),
        [{ id: 'alpha' }, { id: 'beta', body: 'Beta' }]);
    assert.deepEqual(await renderAgentRowBatch(f.payload([{ ...provided, status: 'completed' }, beta]), f.root),
        [{ id: 'alpha' }, { id: 'beta', body: 'Beta' }]);
    display.subagents.row_limit = 2;
    f.save(display);
    const gamma = { ...beta, id: 'gamma', name: 'Gamma' };
    for (const lowerTier of [{ _row_nested: true }, { status: 'completed' }]) {
        const input = f.payload([beta, { ...gamma, ...lowerTier }, { ...provided, ...lowerTier }]);
        assert.deepEqual(await renderAgentRowBatch(input, f.root),
            [{ id: 'beta', body: 'Beta' }, { id: 'gamma', body: '' }, { id: 'alpha' }]);
    }
    display.subagents.row_limit = 0;
    f.save(display);
    assert.deepEqual(await renderAgentRowBatch(f.payload([provided, beta]), f.root), [{ id: 'alpha' }, { id: 'beta', body: '' }]);
    display.subagents.row_limit = null;
    f.save(display);
    assert.deepEqual(await renderAgentRowBatch(f.payload([provided, beta]), f.root), [{ id: 'alpha' }, { id: 'beta', body: 'Beta' }]);
});

test('reordered Powerline samples observations once and traces the final host order', () => {
    const display = agentConfig(['name', 'current-dir'], { row_limit: 2 }, { use_colors: true, theme: 'dark', separator_style: 'powerline' });
    display.powerline.color_mode = 'continuous';
    const parent = task({ id: 'parent', name: 'Parent', cwd: '/test/parent' });
    const child = task({ id: 'child', name: 'Child', cwd: '/test/child' });
    const trace = new RenderTrace(display), visited: string[] = [];
    const presentation = new Map([['child', { nested: true }]]);
    const batch = { tasks: [child, parent], columns: 80, sessionId: null, presentation };
    const result = renderOrderedTasks(batch, display, { ...env, trace, directory(cwd, style) {
        visited.push(cwd);
        return env.directory(cwd, style);
    } });
    assert.deepEqual(visited, ['/test/parent', '/test/child']);
    assert.deepEqual(trace.layouts('subagent', 'current-dir').map(({ row_id, outcome }) => [row_id, outcome]),
        [['child', 'visible'], ['parent', 'visible']]);
    assert.deepEqual(result, renderOrderedTasks({ ...batch, presentation: undefined }, display, env));
});

test('a batch that expands beyond its output budget publishes no partial row decisions', async t => {
    const f = fixture(t), display = agentConfig([]);
    display.subagents.instances = [instance('name'), instance('spacer'), instance('text', '.')];
    f.save(display);
    const columns = 10_000, tasks = Array.from({ length: Math.ceil(AGENT_ROW_PROTOCOL_BYTES / columns) }, (_, i) => ({
        id: String(i), name: 'A', _row_columns: columns,
    }));
    assert.deepEqual(await renderAgentRowBatch(f.payload(tasks, columns), f.root), []);
    const [single] = await renderAgentRowBatch(f.payload(tasks.slice(0, 1), columns), f.root);
    assert.equal(single!.body!.length, columns);
});

test('one-cell grouped subagent rows fit without splitting a grapheme or using a sibling’s width', async t => {
    const f = fixture(t), display = agentConfig(['name', 'task']);
    display.subagents.groups = [{ id: 'words', member_ids: ['name', 'task'], primary_id: 'name', link_visibility: false, shared_powerline: false }];
    f.save(display);
    const rows = await renderAgentRowBatch(f.payload([
        { id: 'a', name: '👩🏽‍💻', label: '描述', _row_columns: 1 },
        { id: 'b', name: '探👩🏽‍💻é', label: '描述', _row_columns: 20 },
    ], 20), f.root);
    assert(displayWidth(rows[0]!.body!) <= 1);
    assert(!rows[0]!.body!.includes('👩'));
    assert.equal(rows[1]!.body, '探👩🏽‍💻é 描述');
});

test('grouped gradients, adaptive indicators, spacers and repeated types match legacy ANSI bytes', async t => {
    const f = fixture(t), display = agentConfig([], {}, { theme: 'ocean', separator_style: 'powerline', use_colors: true });
    const name = instance('name'), context = instance('context-remaining'), copy = { ...instance('name'), id: 'again' };
    name.options.foreground_gradient = ['#456789', '#fedcba'];
    name.options.background_gradient = ['#234567', '#345678'];
    context.options.presentation = 'adaptive';
    copy.options.label = '↳';
    display.powerline.row_background_gradient = ['#001122', '#8899aa'];
    display.subagents.instances = [name, instance('text', '测试'), context, instance('spacer'), copy];
    display.subagents.groups = [{ id: 'title', member_ids: ['name', 'text'], primary_id: 'name', link_visibility: true, shared_powerline: true }];
    const agent = task({ name: '探 é👩🏽‍💻', status: 'running' });
    for (const palette of ['default', 'ansi'] as const) {
        display.palette = palette;
        f.save(display);
        for (const columns of [1, 16, 64]) {
            const expected = JSON.parse(await render(() => JSON.stringify(f.payload([agent], columns)), { configDir: f.root }, true));
            const [row] = await renderAgentRowBatch(f.payload([{ ...agent, _row_columns: columns }], columns), f.root);
            assert.equal(row!.body, expected.content);
            assert(displayWidth(row!.body!) <= columns);
            if (columns === 64) {
                const units = styledUnits(row!.body!);
                assert(units.some(unit => parse(unit.style).background !== null));
                assert(units.some(unit => unit.text === ' ' && parse(unit.style).background === null));
                assert(strip(row!.body!).includes('↳'));
            }
        }
    }
});

test('a new batch observes arriving end evidence and changes or expiration of matching session effort', async t => {
    const f = fixture(t);
    const oldRuntime = process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
    process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = join(f.root, 'runtime');
    t.after(() => {
        if (oldRuntime === undefined) delete process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
        else process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = oldRuntime;
    });
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    f.save(agentConfig(['status-elapsed', 'model-with-effort']));
    const model = 'claude-sonnet-5';
    const payload = f.payload([{ id: 'ended', model, status: 'completed', startTime: 1000, _row_columns: 80 }]);
    const row = async () => (await renderAgentRowBatch(payload, f.root))[0]!.body;
    assert.equal(await row(), '✓ | sonnet-5');
    const runtime = runtimeContext(f.root), tasks = new TaskService(runtime), durations = new AgentDurations(runtime);
    const event = { session_id: 'session', prompt_id: 'prompt', agent_id: 'ended', hook_event_name: 'SubagentStart' };
    tasks.handle({ session_id: 'session', prompt_id: 'prompt', hook_event_name: 'UserPromptSubmit' });
    tasks.handle(event);
    durations.observe(event, 1000);
    durations.observe({ ...event, hook_event_name: 'SubagentStop' }, 43000);
    for (const level of ['high', 'low']) {
        now++;
        await render(() => JSON.stringify({ session_id: 'session', model: { id: model }, effort: { level } }), { configDir: f.root });
        assert.equal(await row(), '✓ 0m 42s | sonnet-5/~' + level);
    }
    now += SESSION_EFFORT_TTL_MS + 1;
    assert.equal(await row(), '✓ 0m 42s | sonnet-5');
});

test('replayed agent resumption uses the latest verified turn end in both render routes', async t => {
    const f = fixture(t);
    const runtime = { ...runtimeContext(f.root), runtimeRoot: join(f.root, 'runtime'), nowMs: () => Date.now() };
    const previousRuntime = process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
    process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = runtime.runtimeRoot;
    t.after(() => {
        if (previousRuntime === undefined) delete process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
        else process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = previousRuntime;
    });
    let now = 2_000;
    t.mock.method(Date, 'now', () => now);
    f.save(agentConfig(['status-elapsed']));

    // Relative timestamps and synthetic identities from a host session.send lifecycle.
    const { live } = new AgentDurations(runtime);
    const send = (kind: string, seq: number, at: number, agent: string | null, turn_id: string | null, payload?: unknown) =>
        observation(kind, seq, at, { session: 'session', agent, turn_id, payload });
    live.observe([
        send('heartbeat', 0, 1000, null, null),
        send('agent_start', 1, 1022, 'a', null),
        send('turn_start', 2, 1022, 'a', 'original'),
        send('turn_end', 3, 1733, 'a', 'original', { status: 'completed' }),
        send('agent_end', 4, 1733, 'a', 'original'),
    ]);
    const both = async (status: string, expected: string, startTime = 1000) => {
        const payload = f.payload([{ id: 'a', startTime, status, _row_columns: 80 }]);
        const input = JSON.stringify(payload);
        const evidence = live.path('session'), saved = readFileSync(evidence), mode = statSync(evidence).mode;
        const callback = await render(() => input, { configDir: f.root, runtime }, true);
        assert.deepEqual(JSON.parse(callback), { id: 'a', content: expected });
        assert.deepEqual(await renderAgentRowBatch(decode(input), f.root), [{ id: 'a', body: expected }]);
        assert.deepEqual(readFileSync(evidence), saved);
        assert.equal(statSync(evidence).mode, mode);
    };
    await both('completed', '✓ 0m 00s');

    now = 10_000;
    live.observe([
        send('turn_start', 5, 8202, 'a', 'resumed'),
        send('turn_start', 6, 4000, 'a', 'earlier-unsettled'),
    ]);
    await both('running', '⏱ 0m 09s');
    await both('completed', '✓');

    now = 17_000;
    const end = send('turn_end', 9, 16729, 'a', 'resumed', { status: 'completed' });
    live.observe([end, end, send('agent_end', 10, 16729, 'a', 'resumed'),
        send('turn_start', 8, 8420, 'a', 'resumed'),
        send('turn_end', 7, 16900, 'a', 'earlier-unsettled', { status: 'completed' }),
        send('turn_end', 11, 16950, 'a', 'original', { status: 'completed' })]);
    await both('completed', '✓ 0m 15s');
    await both('completed', '✓', 16700);

    now = 19_000;
    live.observe([
        observation('heartbeat', 0, 18000, { session: 'session', epoch: 'reloaded', payload: { host_version: '2.1.332', loaded_at_ms: 18000 } }),
        send('turn_end', 12, 18500, 'a', 'earlier-epoch', { status: 'completed' }),
    ]);
    await both('completed', '✓');
});

test('directory labels and original link targets agree in the main row and both subagent routes', async t => {
    const f = fixture(t), project = f.root;
    const child = join(project, 'src  api', '目录'), spaces = join(project, '  ');
    const outside = join(dirname(project), 'outside  project');
    const display = updateDisplay(agentConfig(['current-dir'], {}, { directory_style: 'project-relative' }), { items: ['current-dir'] });
    for (const node of [...display.instances, ...display.subagents.instances])
        if (node.type_id === 'current-dir') node.options.link = 'on';
    f.save(display);
    const tasks = [
        { id: 'root', cwd: project, _row_columns: 300 },
        { id: 'child', cwd: child, _row_columns: 300 },
        { id: 'spaces', cwd: spaces, _row_columns: 300 },
        { id: 'outside', cwd: outside, _row_columns: 300 },
    ];
    const local = f.payload(tasks, 300);
    const input = { ...local, workspace: { project_dir: project, current_dir: child } };
    const options = { configDir: f.root };
    // Node and the renderer can serialize a Windows short-name tilde differently.
    const assertDirectoryLinks = (body: string, target: string) => {
        const units = styledUnits(body);
        assert(units.length > 0, 'Expected visible directory text');
        for (const { link } of units) {
            assert(link && !/[?#]/u.test(link), 'Expected a file link with no query or fragment');
            assert.equal(fileURLToPath(link), target);
        }
    };
    const renderAll = async (payload: typeof local, labels: string[]) => {
        const raw = JSON.stringify(payload);
        const legacy = (await render(() => raw, options, true)).trim().split('\n').map(line => JSON.parse(line).content as string);
        const batch = (await renderAgentRowBatch(decode(raw), f.root)).map(row => row.body!);
        assert.deepEqual(legacy, batch);
        assert.deepEqual(batch.map(strip), labels);
        for (const [index, body] of batch.entries())
            assertDirectoryLinks(body, tasks[index]!.cwd);
    };
    await renderAll(input, ['.', 'src  api/目录', '  ', outside]);
    await renderAll(local, [project, child, spaces, outside]);
    const main = (await render(() => JSON.stringify(input), options, false, '302')).trimEnd();
    assert.equal(strip(main), 'src  api/目录');
    assertDirectoryLinks(main, child);
    const noRoot = (await render(() => JSON.stringify({ cwd: child }), options, false, '302')).trimEnd();
    assert.equal(strip(noRoot), child);

    const node = display.subagents.instances.find(node => node.type_id === 'current-dir')!;
    node.options.max_width = 8;
    f.save(display);
    const [row] = await renderAgentRowBatch({ ...input, tasks: [tasks[1]] }, f.root);
    assert.equal(strip(row!.body!), 'src  ap…');
    assertDirectoryLinks(row!.body!, child);
});

test('elapsed evidence is loaded once for rows that reach rendering', () => {
    const tasks = [
        { id: 'closed-a', status: 'completed', startTime: 1000 },
        { id: 'active', status: 'running', startTime: 1000 },
        { id: 'closed-b', status: 'completed', startTime: 2000 },
    ];
    let reads = 0;
    const sources = { ...env, agentEndings() { reads++; return { 'closed-a': 16000, 'closed-b': 16000 }; } };
    const batch = { tasks, sessionId: 'sample', columns: 80 };
    renderOrderedTasks(batch, agentConfig(['name']), sources);
    for (const limit of [0, 1]) renderOrderedTasks(batch, agentConfig(['status-elapsed'], { row_limit: limit }), sources);
    assert.equal(reads, 0);
    const { rows } = renderOrderedTasks(batch, agentConfig(['status-elapsed']), sources, 17000);
    assert.deepEqual([rows[0]!.content, rows[2]!.content], ['✓ 0m 15s', '✓ 0m 14s']);
    assert.equal(reads, 1);
});

test('session project selects the Profile and a bound external observation uses the task project and identity', async t => {
    const f = fixture(t), sessionProject = join(f.root, 'parent'), worktree = join(f.root, 'worktree');
    mkdirSync(sessionProject); mkdirSync(worktree);
    const sourceFile = join(f.root, 'queue.json');
    const sources = new SourceService(new ConfigurationService({ configDir: f.root, launch: { executable: process.execPath, args: [] }, hostVersion: () => null }));
    const change = (action: string, fields = {}) => sources.mutate({ action, id: 'queue', expected_revision: sources.read().revision, ...fields });
    change('add', { source: { name: 'Queue', kind: 'json', scope: { project: worktree, session: 'session', agent: 'tracked' },
        ttl_seconds: 60, settings: { path: sourceFile } } });
    change('enable', { review_revision: sources.review('queue').review_revision });
    const display = agentConfig([]);
    display.subagents.instances = [instance('external-value')];
    display.subagents.instances[0]!.source = change('bind').binding!;
    f.save(agentConfig(['name'], { enabled: false }));
    const profiles = join(f.root, PROFILES_FILENAME);
    const profile = () => writeFileSync(profiles, JSON.stringify({ version: 1, profiles: [{ id: 'p', name: 'Parent', display }],
        bindings: [{ root: sessionProject, profile_id: 'p' }] }));
    profile();
    const payload = { ...f.payload([{ id: 'tracked', cwd: worktree, _row_columns: 80 }, { id: 'other', cwd: worktree, _row_columns: 80 }]), cwd: sessionProject };
    const read = () => renderAgentRowBatch(payload, f.root);
    for (const value of [21, 42]) {
        writeFileSync(sourceFile, JSON.stringify({ value, observed_at: new Date().toISOString() }));
        const rows = await read();
        assert.equal(rows[0]!.body, 'Queue: ' + value);
        assert(!rows[1]!.body!.includes(String(value)));
    }
    const cache = join(f.root, 'statusline_runtime', 'sources', 'observations');
    const files = readdirSync(cache);
    assert.equal(files.length, 1);
    const observation = JSON.parse(readFileSync(join(cache, files[0]!), 'utf8')).current;
    assert.equal(observation.value, 42);
    assert.equal(sources.jobs().length, 0);
    t.mock.method(Date, 'now', () => Date.parse(observation.observed_at) + 60_001);
    assert.match((await read())[0]!.body!, /stale.*Queue: 42/u);
    display.subagents.enabled = false;
    profile();
    assert.deepEqual(await read(), []);
});

test('rendering a bound command reads the last published result without executing the provider', async t => {
    const f = fixture(t), executions = join(f.root, 'executions.txt');
    const config = new ConfigurationService({ configDir: f.root, launch: { executable: process.execPath, args: [] }, hostVersion: () => null });
    // Run manual refreshes below under test control, without a detached worker.
    const sources = new SourceService(config, Date.now, () => {});
    const change = (action: string, fields = {}) => sources.mutate({ action, id: 'count', expected_revision: sources.read().revision, ...fields });
    change('add', { source: { name: 'Runs', kind: 'command', scope: { project: f.root, session: null, agent: null }, ttl_seconds: 300,
        settings: { executable: process.execPath, cwd: f.root, output: 'text', timeout_ms: 10000,
            args: ['-e', "const fs=require('node:fs'); fs.appendFileSync(process.argv[1],'x'); process.stdout.write(fs.readFileSync(process.argv[1]));", executions] } } });
    change('enable', { review_revision: sources.review('count').review_revision });
    const display = agentConfig([]);
    display.subagents.instances = [instance('external-value')];
    display.subagents.instances[0]!.source = change('bind').binding!;
    f.save(display);
    const payload = f.payload([{ id: 'tracked', cwd: f.root, _row_columns: 80 }]);
    const body = async () => (await renderAgentRowBatch(payload, f.root))[0]!.body;
    assert.match((await body())!, /—/u);
    assert(!existsSync(executions));
    const context = contextFor(f.root, 'session', 'tracked');
    for (const expected of ['x', 'xx']) {
        const job = sources.start('count', context, 'test');
        await sources.work(job.id);
        assert.equal(sources.job(job.id).state, 'completed');
        assert.equal(await body(), 'Runs: ' + expected);
        assert.equal(await body(), 'Runs: ' + expected);
        assert.equal(readFileSync(executions, 'utf8'), expected);
    }
});
