import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import { autoIcon } from '@fbincon/statusline-core/icons';
import { sampleSource } from '@fbincon/statusline-core/rendering/extensions';
import { displayWidth, strip, styledUnits } from '@fbincon/statusline-core/rendering/layout';
import { parse } from '@fbincon/statusline-core/rendering/styles';
import { renderOrderedTasks, renderTask } from '@fbincon/statusline-core/rendering/subagents';
import { fileLink } from '@fbincon/statusline-core/terminal/links';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { renderAgentRowBatch } from '../src/rendering/agent-rows.js';
import { render } from '../src/rendering/main.js';
import { agentConfig, env, NOW, task } from './render-support.js';

type Icons = DisplayDraft['formatting']['icons'];
const modes = ['featured', 'rich', 'compact'] as const;

function withIcons(display: DisplayDraft, icons: Icons): DisplayDraft {
    return { ...display, formatting: { ...display.formatting, icons } };
}

function iconPrefix(item: string, icons: Icons): string {
    const value = autoIcon('subagent', item, icons);
    assert.ok(value, item + ' in ' + icons);
    return value + ' ';
}

test('new subagent icon modes preserve lifecycle markers and distinguish paused from waiting', () => {
    for (const mode of modes) {
        for (const item of ['status', 'status-elapsed']) {
            const display = withIcons(agentConfig([item]), mode);
            for (const [status, marker, duration] of [
                ['pending', '…', '1m 18s'], ['running', '⏱', '1m 18s'],
                ['waiting', '⏳', '1m 18s'], ['paused', '⏸', '1m 18s'],
                ['completed', '✓', '0m 15s'], ['failed', '✗', '0m 15s'],
                ['killed', '■', '0m 15s'], ['unknown', '?', '0m 15s'],
            ] as const) {
                const expected = item === 'status' ? marker : marker + ' ' + duration;
                const value = task({ status, _frozen_duration_ms: 15_000 });
                assert.equal(renderTask(value, display, env, displayWidth(expected), NOW), expected, mode + ' ' + status);
            }
        }
    }
});

test('a task icon preference preserves classic task fitting and respects both task width limits', () => {
    const display = withIcons(agentConfig(['name', 'task']), 'legacy');
    const item = display.subagents.instances.find(node => node.id === 'task')!;
    const label = 'Inspect 中文👩🏽‍💻 path';
    const agent = task({ name: 'A', label });
    const show = (width = 80) => renderTask(agent, display, env, width, NOW);
    const original = show(), narrow = displayWidth(original) - 2, clipped = show(narrow);
    assert.match(clipped, /…$/u);

    item.options.formatting.icons = 'rich';
    assert.equal(show(narrow), clipped);
    assert.equal(show(displayWidth(original)), original);
    const prefix = iconPrefix('task', 'rich');
    const decorated = original.replace(label, prefix + label);
    assert.equal(show(), decorated);

    display.subagents.task_max_width = displayWidth(label);
    assert.equal(show(), original);
    display.subagents.task_max_width = null;
    item.options.max_width = displayWidth(label);
    assert.equal(show(), original);
    item.options.max_width += displayWidth(prefix);
    assert.equal(show(), decorated);

    item.options.icon = '※';
    assert.equal(show(), original.replace(label, '※ ' + label));
    item.options.icon = '';
    assert.equal(show(), original);
});

test('Powerline subagent icons preserve block geometry, shared groups and directory links', () => {
    for (const grouped of [false, true]) {
        const display = withIcons(agentConfig(['model-with-effort', 'current-dir'], {}, {
            use_colors: true, theme: 'dark', separator_style: 'powerline', directory_style: 'basename',
        }), 'rich');
        display.powerline.start_cap = true;
        if (grouped) display.subagents.groups = [{
            id: 'work', member_ids: ['model-with-effort', 'current-dir'], primary_id: 'model-with-effort', link_visibility: false, shared_powerline: true,
        }];
        display.subagents.instances.find(node => node.id === 'current-dir')!.options.link = 'on';
        const filename = '目录👩🏽‍💻é', cwd = '/workspace/' + filename;
        const agent = task({ cwd });
        const baseline = renderTask(agent, withIcons(display, 'legacy'), env, 120, NOW);
        const occupied = displayWidth(baseline);
        assert.equal(renderTask(agent, display, env, occupied, NOW), baseline);

        const prefix = iconPrefix('current-dir', 'rich'), model = iconPrefix('model-with-effort', 'rich');
        const decorated = renderTask(agent, display, env, occupied + displayWidth(prefix + model), NOW);
        assert.equal(strip(decorated), strip(baseline).replace(filename, prefix + filename).replace('sonnet-5/high', model + 'sonnet-5/high'));
        const link = fileLink(cwd);
        assert.ok(link);
        const units = styledUnits(decorated), linked = units.filter(unit => unit.link === link);
        assert.equal(linked.map(unit => unit.text).join(''), prefix + filename);
        assert(linked.some(unit => unit.text === '👩🏽‍💻'));
        assert.ok(parse(linked[0]!.style).background);
    }
});

test('adaptive subagent context keeps the same fitted bar or number and its warning style', () => {
    const display = withIcons(agentConfig(['context-remaining'], {}, { use_colors: true, palette: 'ansi' }), 'rich');
    display.formatting.thresholds.enabled = true;
    const item = display.subagents.instances.find(node => node.id === 'context-remaining')!;
    Object.assign(item.options, { presentation: 'adaptive', bar_width: 8 });
    const baseline = withIcons(display, 'legacy');
    const agent = task({ tokenCount: 190_000 });
    const prefix = iconPrefix('context-remaining', 'rich');
    const full = renderTask(agent, baseline, env, 80, NOW), occupied = displayWidth(full);
    assert.match(strip(full), /\[.{8}\]/u);
    for (let columns = 2; columns <= occupied + displayWidth(prefix); columns++) {
        const value = strip(renderTask(agent, baseline, env, columns, NOW));
        const result = renderTask(agent, display, env, columns, NOW);
        const expected = value && displayWidth(prefix + value) <= columns ? prefix + value : value;
        assert.equal(strip(result), expected, String(columns));
        if (value) assert.deepEqual(parse(styledUnits(result)[0]!.style).foreground, ['ansi', 1]);
    }
    item.options.max_width = occupied;
    assert.equal(renderTask(agent, display, env, 80, NOW), full);
});

test('ordered Powerline rows read each external observation once and preserve its warning', () => {
    const display = withIcons(agentConfig(['external-value'], { row_limit: 2 }, {
        use_colors: true, theme: 'dark', separator_style: 'powerline',
    }), 'rich');
    display.powerline.color_mode = 'continuous';
    const ids: (string | undefined)[] = [];
    const { rows, failed } = renderOrderedTasks({
        tasks: [task({ id: 'child' }), task({ id: 'parent' })], sessionId: null,
        columns: 80, presentation: new Map([['child', { nested: true }]]),
    }, display, { ...env, source(node, _data, id) {
        ids.push(id);
        return { ...sampleSource(node), freshness: 'stale' };
    } }, NOW);
    assert.equal(failed, false);
    assert.deepEqual(ids, ['parent', 'child']);
    assert.deepEqual(rows.map(row => row.id), ['child', 'parent']);
    for (const row of rows) assert.ok(strip(row.content).includes('! [stale] ' + iconPrefix('external-value', 'rich') + 'Sample: 42'));
});

test('AgentRow keeps the full value in a nested budget and decorates its wider sibling', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'statusline-icon-rows-'));
    t.after(() => removeTree(directory));
    const display = withIcons(agentConfig(['model']), 'featured');
    writeFileSync(join(directory, CONFIG_FILENAME), JSON.stringify(display));
    const agent = task({ model: 'claude-sonnet' });
    const value = renderTask(agent, withIcons(display, 'legacy'), env, 80, NOW);
    const prefix = iconPrefix('model', 'featured');
    const narrow = displayWidth(value), wide = displayWidth(prefix + value);
    const child = { ...agent, id: 'child', _row_columns: narrow, _row_nested: true };
    const parent = { ...agent, id: 'parent', _row_columns: wide };
    const hidden = { ...agent, id: 'hidden', _row_columns: 0 };
    const input = { session_id: 'session', cwd: directory, columns: wide, tasks: [parent, child, hidden] };
    assert.deepEqual(await renderAgentRowBatch(input, directory), [
        { id: parent.id, body: prefix + value }, { id: child.id, body: value }, { id: hidden.id, body: '' },
    ]);
    const upstream = { ...parent, id: 'existing', _row_upstream: 'body' };
    const baseRows = [{ id: parent.id, body: value }, { id: child.id, body: value }, { id: hidden.id, body: '' }, { id: upstream.id }];
    const maxRowBytes = Buffer.byteLength(JSON.stringify(baseRows));
    assert.deepEqual(await renderAgentRowBatch({ ...input, tasks: [...input.tasks, upstream] }, directory, { maxRowBytes }), baseRows);
    const callback = await render(() => JSON.stringify({ ...input, columns: narrow, tasks: [child] }), { configDir: directory }, true);
    assert.deepEqual(JSON.parse(callback), { id: child.id, content: value });
});

test('an oversized decorated frame reuses observations for a complete plain frame', () => {
    const display = withIcons(agentConfig(['model', 'external-value', 'effort'], { row_limit: 2 }, {
        use_colors: true, theme: 'dark', separator_style: 'powerline',
    }), 'rich');
    display.powerline.color_mode = 'continuous';
    display.subagents.instances.find(node => node.id === 'effort')!.options.icon = '※';
    const batch = {
        tasks: [task({ id: '子' }), task({ id: 'parent' })], sessionId: null,
        columns: 80, presentation: new Map([['子', { nested: true }]]),
    };
    const visits: (string | undefined)[] = [];
    const observations = { ...env, source(node: Parameters<NonNullable<typeof env.source>>[0], _data: unknown, id?: string) {
        visits.push(id);
        return { ...sampleSource(node), freshness: 'stale' as const };
    } };
    const baseline = renderOrderedTasks(batch, withIcons(display, 'legacy'), observations, NOW);
    const bytes = (rows: typeof baseline.rows) => Buffer.byteLength(JSON.stringify(rows));
    const budget = bytes(baseline.rows);
    const decorated = renderOrderedTasks(batch, display, observations, NOW);
    assert(bytes(decorated.rows) > budget);
    for (const cap of [{ fitsIconOutput: (rows: readonly (typeof baseline.rows)[number][]) => bytes([...rows]) <= budget },
        { fitsIconOutput: () => true, maxOutputUnits: baseline.rows.reduce((sum, row) => sum + row.id.length + row.content.length, 0) }]) {
        visits.length = 0;
        assert.deepEqual(renderOrderedTasks({ ...batch, ...cap }, display, observations, NOW), baseline);
        assert.deepEqual(visits, ['parent', '子']);
    }
    assert(baseline.rows.every(row => strip(row.content).includes('※ high')));
});
