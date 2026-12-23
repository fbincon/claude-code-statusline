import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { defaultItem } from '@fbincon/statusline-core/config/display';
import { applyPreset } from '@fbincon/statusline-core/config/presets';
import type { AlignmentRef, DisplayDraft, InstanceDraft } from '@fbincon/statusline-core/contracts/ui';
import { editAlignment } from '@fbincon/statusline-core/editor/alignments';
import { iconChoices } from '@fbincon/statusline-core/icons';
import { sampleSource } from '@fbincon/statusline-core/rendering/extensions';
import { configuredRows } from '@fbincon/statusline-core/rendering/items';
import { displayWidth, strip, styledUnits } from '@fbincon/statusline-core/rendering/layout';
import { rowSpans } from '@fbincon/statusline-core/rendering/spans';
import { RenderTrace } from '@fbincon/statusline-core/rendering/trace';
import { renderTask } from '@fbincon/statusline-core/rendering/subagents';
import { agentConfig, config, env } from './render-support.js';
import { setup } from './final-support.js';

type Icons = DisplayDraft['formatting']['icons'];
const data = {
    model: { id: 'opus' },
    effort: { level: 'high' },
    workspace: { current_dir: '/project' },
    context_window: { used_percentage: 95, remaining_percentage: 5 },
};
const sources = { ...env, git: () => ({ kind: 'ok', branch: 'main' }) };
const chooseMode = (draft: DisplayDraft, icons: Icons): DisplayDraft => ({ ...draft, formatting: { ...draft.formatting, icons } });
const modelIcon = iconChoices('main', 'model')[0]!;
const directoryIcon = iconChoices('main', 'current-dir')[0]!;
const gitIcon = iconChoices('main', 'git')[0]!;
const widths = [2, 8, 15, 27, 40, 80, 120];

function draft(types: readonly string[], icons: Icons = 'featured'): DisplayDraft {
    const d = config(types);
    d.instances = d.instances.filter(item => item.enabled);
    d.formatting.icons = icons;
    return d;
}
function literal(id: string, value: string | null): InstanceDraft {
    return { id, type_id: value === null ? 'spacer' : 'text', enabled: true, text: value, options: defaultItem() };
}
function removeIcons(row: string, icons = [modelIcon, directoryIcon, gitIcon]): string {
    return icons.reduce((text, icon) => text.replaceAll(icon + ' ', ''), strip(row));
}
const content = (d: DisplayDraft, columns: number) => configuredRows(data, d, columns, sources).map(strip);

test('live Claude gutters and symmetric padding limit only inherited icons', t => {
    const f = setup(t, true), d = draft(['model']);
    const run = (columns: number, insideHost = true) => {
        const result = spawnSync(f.launch.executable, [...f.launch.args, 'render'], {
            env: { ...process.env, CLAUDE_CONFIG_DIR: f.root, CLAUDECODE: insideHost ? '1' : '', COLUMNS: String(columns) },
            input: JSON.stringify({ model: { id: 'opus' }, version: '2.1.353' }), encoding: 'utf8',
        });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    };
    writeFileSync(f.displayPath, JSON.stringify(d));
    assert.equal(run(10, false), '🤖 opus');
    assert.equal(run(10), 'opus');
    assert.equal(run(11), '🤖 opus');
    writeFileSync(f.settingsPath, JSON.stringify({ statusLine: { padding: 4 } }));
    assert.equal(run(18), 'opus');
    assert.equal(run(19), '🤖 opus');
    d.instances[0]!.options.icon = '🧠';
    writeFileSync(f.displayPath, JSON.stringify(d));
    assert.equal(run(18), '🧠 opus');
});

test('host margins never change wrapping or shorten a baseline row to admit a graphic', () => {
    for (const separator_style of ['classic', 'compact', 'powerline'] as const) {
        const d = draft(['model', 'current-dir', 'git']);
        d.separator_style = separator_style;
        for (const mode of ['auto', 'explicit'] as const) {
            d.layout = { mode, rows: mode === 'auto' ? [] : [['model', 'current-dir', 'git']] };
            const expected = content(chooseMode(d, 'legacy'), 120);
            const width = displayWidth(expected[0]!) + 3;
            assert.deepEqual(configuredRows(data, d, width, { ...sources, mainIconColumns: width - 2 }).map(strip), expected);
            assert(content(d, width)[0]!.includes('🤖'));
        }
    }
});

test('Daily development keeps the branch and timer in the 58 cells available on a 60-column terminal', () => {
    const daily = applyPreset(config(), 'daily-development', () => 'unused');
    const input = { ...data, model: { id: 'claude-opus' }, workspace: { current_dir: '/work/app', project_dir: '/work' },
        context_window: { remaining_percentage: 73, used_percentage: 27, context_window_size: 200000 } };
    const context = { ...sources, taskSnapshot: { state: { status: 'completed', duration_ns: 102_000_000_000n },
        sample: { wall_ns: 102_000_000_000n, boot_ns: null, boot_id: null } } };
    const original = 'Opus high · app · Git main · Context 73% left · ✓ 1m 42s';
    const render = (mode: Icons, width: number) => configuredRows(input, chooseMode(daily, mode), width, context).map(strip);
    assert.deepEqual(render('legacy', 58), [original]);
    for (const mode of ['featured', 'rich', 'compact'] as const) {
        const icons = daily.instances.map(item => iconChoices('main', item.type_id)[mode === 'compact' ? 2 : 0]).filter(i => i !== undefined);
        for (const width of [57, 58, 59, 118, 58]) {
            const rows = render(mode, width);
            assert.deepEqual(rows.map(row => removeIcons(row, icons)), [original]);
            assert(displayWidth(rows[0]!) <= width);
            if (width === 118) assert(rows[0]!.includes(icons[0]!));
        }
    }
});

test('fixed rows keep visible values at the existing width and give spare cells to the higher priority icon', () => {
    const d = draft(['model', 'current-dir', 'git']);
    d.layout = { mode: 'explicit', rows: [['model', 'current-dir', 'git']] };
    d.instances.find(node => node.id === 'current-dir')!.options.priority = 80;
    const original = content(chooseMode(d, 'legacy'), 120)[0]!;
    const boundary = displayWidth(original);
    assert.deepEqual(content(d, boundary), [original]);
    assert.deepEqual(content(d, boundary + 2), [original]);
    assert.deepEqual(content(d, boundary + 3), [original.replace('/project', directoryIcon + ' /project')]);
    assert.deepEqual(content(d, boundary + 6), [
        original.replace('opus', modelIcon + ' opus').replace('/project', directoryIcon + ' /project'),
    ]);
    const compact = content(chooseMode(d, 'compact'), boundary + 2)[0]!;
    assert.equal(compact, original.replace('/project', '⌂ /project'));
});

test('automatic rows preserve wrapping, intact graphemes and component styles across separators', () => {
    for (const separator_style of ['classic', 'compact', 'powerline'] as const) {
        const d = draft(['model', 'current-dir', 'git']);
        d.separator_style = separator_style;
        d.use_colors = true;
        d.powerline.color_mode = 'continuous';
        d.powerline.row_background_gradient = ['#102030', '#304050'];
        d.instances[0]!.options.foreground_gradient = ['#ece7f2', '#a8dfe9'];
        const input = { ...data, model: { id: '模型👩🏽‍💻é' }, workspace: { current_dir: '/folder/特别长的路径/another/folder' } };
        const original = chooseMode(d, 'legacy');
        for (const columns of widths) {
            const output = configuredRows(input, d, columns, sources);
            const baseline = configuredRows(input, original, columns, sources);
            assert.deepEqual(output.map(row => removeIcons(row)), baseline.map(strip), separator_style + ' ' + columns);
            assert(output.every(row => displayWidth(row) <= columns));
            assert(output.every(row => row.endsWith('\x1b[0m')));
            if (columns === 120) {
                const units = output.flatMap(styledUnits);
                assert(units.some(unit => unit.text === '👩🏽‍💻'));
                assert(units.some(unit => unit.text === modelIcon && unit.style.includes('38;2;')));
            }
        }
    }
});

test('explicit groups and spacers reserve their layout before adding inherited icons', () => {
    for (const separator_style of ['classic', 'powerline'] as const) {
        for (const grouped of [false, true]) {
            const d = draft(['model', 'current-dir', 'git']);
            d.separator_style = separator_style;
            d.use_colors = true;
            d.powerline.start_cap = true;
            d.powerline.row_background_gradient = ['#102030', '#304050'];
            d.instances.splice(2, 0, literal('gap', null));
            d.layout = { mode: 'explicit', rows: [d.instances.map(node => node.id)] };
            if (grouped) d.groups = [{
                id: 'model-location', member_ids: ['model', 'current-dir'], primary_id: 'model', link_visibility: true, shared_powerline: true,
            }];
            for (const columns of widths) {
                const output = configuredRows(data, d, columns, sources).map(strip);
                const baseline = content(chooseMode(d, 'legacy'), columns);
                assert.equal(output.length, baseline.length);
                assert(output.every(row => displayWidth(row) <= columns));
                // Optional prefixes consume spacer padding. The remaining text and boundaries stay in order.
                assert.deepEqual(output.map(row => removeIcons(row).trim().replace(/ {2,}/gu, ' ')),
                    baseline.map(row => row.trim().replace(/ {2,}/gu, ' ')));
                if (columns === 120) assert.match(output[0]!, /🌿 Git main/u);
            }
        }
    }
});

test('automatic icons do not collapse an existing alignment or collect Git twice', () => {
    for (const separator_style of ['classic', 'powerline'] as const) {
        const d = draft(['git']);
        d.separator_style = separator_style;
        d.instances = [
            d.instances[0]!, literal('one', 'first'), { ...d.instances[0]!, id: 'copy' }, literal('two', 'other'),
        ];
        d.layout = { mode: 'explicit', rows: [['git', 'one'], ['copy', 'two']] };
        const ref = (id: string): AlignmentRef => ({ kind: 'instance', id });
        const aligned = editAlignment(d, 'table', [[ref('git'), ref('copy')], [ref('one'), ref('two')]]);
        const baseline = content(chooseMode(aligned, 'legacy'), 120);
        const boundary = Math.max(...baseline.map(displayWidth));
        const trace = new RenderTrace(aligned);
        let calls = 0;
        const observe = (width: number) => {
            calls = 0;
            const result = configuredRows(data, aligned, width, { ...sources, trace, git: () => { calls++; return sources.git(); } }).map(strip);
            assert.equal(calls, 1);
            assert.equal(trace.alignmentCollapsed('git'), false);
            assert(result.every(row => displayWidth(row) <= width));
            return result;
        };
        assert.deepEqual(observe(boundary), baseline);
        assert.deepEqual(observe(boundary + 3), baseline.map(row => row.replace('Git main', gitIcon + ' Git main')));
    }
});

test('automatic icons leave separation at a tight spacer in ordinary, grouped and aligned rows', () => {
    const input = { ...data, effort: { level: 'high' } };
    const chosen = draft(['model', 'current-dir']);
    const [model, directory] = chosen.instances;
    chosen.instances = [model!, literal('gap', null), directory!];
    chosen.layout = { mode: 'explicit', rows: [['model', 'gap', 'current-dir']] };
    const spacerWidth = displayWidth('opus/project') + 6;
    assert.deepEqual(configuredRows(input, chosen, spacerWidth, sources).map(strip), ['🤖 opus   /project']);

    const withGroup = structuredClone(chosen);
    withGroup.instances.unshift({ id: 'effort', type_id: 'effort', enabled: true, text: null, options: defaultItem() });
    withGroup.layout.rows[0]!.unshift('effort');
    withGroup.groups = [{ id: 'model-group', member_ids: ['effort', 'model'], primary_id: 'model', link_visibility: true, shared_powerline: true }];
    assert.deepEqual(configuredRows(input, withGroup, spacerWidth + 5, sources).map(strip), ['high 🤖 opus   /project']);

    const second = [{ ...model!, id: 'model-copy' }, literal('gap-copy', null), { ...directory!, id: 'directory-copy' }];
    chosen.instances.push(...second);
    chosen.layout.rows.push(second.map(item => item.id));
    const ref = (id: string): AlignmentRef => ({ kind: 'instance', id });
    const aligned = editAlignment(chosen, 'table', [[ref('model'), ref('model-copy')], [ref('current-dir'), ref('directory-copy')]]);
    assert.deepEqual(configuredRows(input, aligned, spacerWidth, sources).map(strip), ['🤖 opus   /project', '🤖 opus   /project']);
});

test('Powerline icon fitting measures a grapheme shared by adjacent blocks', () => {
    const d = draft(['model']);
    d.separator_style = 'powerline';
    d.powerline.padding = 'none';
    d.powerline.separator = 'none';
    d.instances.push(literal('suffix', '\uFE0Fx'));
    const input = { model: { id: '©' } };
    const value = '©\uFE0Fx';
    assert.equal(displayWidth(value), 3);
    assert.equal(displayWidth(modelIcon + ' ' + value), 6);
    for (const mode of ['auto', 'explicit', 'grouped'] as const) {
        d.layout = mode === 'auto' ? { mode, rows: [] } : { mode: 'explicit', rows: [['model', 'suffix']] };
        d.groups = mode === 'grouped' ? [{
            id: 'shared-grapheme', member_ids: ['model', 'suffix'], primary_id: 'model', link_visibility: false, shared_powerline: false,
        }] : [];
        assert.deepEqual(configuredRows(input, d, 5, sources), [value], mode);
        assert.deepEqual(configuredRows(input, d, 6, sources), [modelIcon + ' ' + value], mode);
    }

    d.groups = [];
    d.instances.splice(1, 0, literal('gap', null));
    d.layout = { mode: 'explicit', rows: [['model', 'gap', 'suffix']] };
    assert.deepEqual(configuredRows(input, d, 5, sources), ['©   \uFE0Fx']);
    assert.deepEqual(configuredRows(input, d, 6, sources), [modelIcon + ' © \uFE0Fx']);

    const agents = agentConfig(['model', 'name'], {}, { separator_style: 'powerline', powerline: d.powerline });
    agents.formatting.icons = 'featured';
    const task = { id: 'agent', model: '©', name: '\uFE0Fx' };
    assert.equal(renderTask(task, agents, sources, 5), value);
    assert.equal(renderTask(task, agents, sources, 6), modelIcon + ' ' + value);
});

test('per-item limits keep a value and its link when an automatic prefix does not fit', () => {
    const d = draft(['current-dir']);
    d.use_colors = true;
    const item = d.instances[0]!;
    const input = { cwd: '/project/中文👩🏽‍💻é' };
    const baseline = configuredRows(input, chooseMode(d, 'legacy'), 120, sources)[0]!;
    const value = strip(baseline);
    item.options.link = 'on';
    item.options.max_width = displayWidth(value);
    const hidden = configuredRows(input, d, 120, sources)[0]!;
    assert.equal(strip(hidden), value);
    assert.equal(styledUnits(hidden).find(unit => unit.text === '👩🏽‍💻')?.link?.startsWith('file:///project/'), true);
    item.options.max_width += 3;
    const shown = configuredRows(input, d, 120, sources)[0]!;
    assert.equal(strip(shown), directoryIcon + ' ' + value);
    assert.equal(rowSpans(shown)[0]!.link, rowSpans(hidden)[0]!.link);
    item.options.icon = '👩🏽‍💻';
    assert.equal(strip(configuredRows(input, chooseMode(d, 'off'), 120, sources)[0]!), '👩🏽‍💻 ' + value);
    item.options.icon = '';
    assert.equal(strip(configuredRows(input, d, 120, sources)[0]!), value);
});

test('adaptive indicators can keep their full bar or add an icon to the numeric alternative without losing warning color', () => {
    const d = draft(['context-used'], 'rich');
    d.use_colors = true;
    d.formatting.thresholds.enabled = true;
    const item = d.instances[0]!;
    item.options.presentation = 'adaptive';
    item.options.bar_width = 10;
    const icon = iconChoices('main', 'context-used')[0]!;
    const baseline = chooseMode(d, 'legacy');
    const full = content(baseline, 120)[0]!;
    assert.match(full, /^\[[█░]{10}\]/u);
    assert.deepEqual(content(d, displayWidth(full)), [full]);
    assert.deepEqual(content(d, displayWidth(full) + 3), [icon + ' ' + full]);
    const small = configuredRows(data, d, displayWidth('95% used') + 3, sources)[0]!;
    assert.equal(strip(small), icon + ' 95% used');
    assert(rowSpans(small).every(span => span.bold && span.foreground?.value === '#f28686'));
});

test('task timer lifecycle and external freshness markers stay visible while automatic decoration fits', () => {
    const timer = draft(['task-timer'], 'rich');
    const start = { started_wall_ns: 0n, started_boot_ns: null, boot_id: null };
    const statuses = [
        [{ ...start, status: 'running' }, '⏱'],
        [{ ...start, status: 'running', phase: 'waiting_subagents', active_agents: {} }, '⏳'],
        [{ status: 'completed', duration_ns: 60_000_000_000n }, '✓'],
        [{ status: 'failed', duration_ns: 60_000_000_000n }, '✗'],
        [{ status: 'interrupted', duration_ns: 60_000_000_000n }, '■'],
        [{ status: 'unknown', duration_ns: 60_000_000_000n }, '?'],
    ] as const;
    for (const [state, marker] of statuses) {
        const context = { ...sources, taskSnapshot: { state, sample: { wall_ns: 60_000_000_000n, boot_ns: null, boot_id: null } } };
        const reference = configuredRows(data, chooseMode(timer, 'legacy'), 120, context);
        for (const mode of ['featured', 'rich', 'compact'] as const) {
            const output = configuredRows(data, chooseMode(timer, mode), 120, context);
            assert(output[0]!.startsWith(marker));
            assert.deepEqual(output, reference);
        }
    }
    const external = draft(['external-value'], 'rich');
    const icon = iconChoices('main', 'external-value')[0]!;
    let reads = 0;
    const context = { ...sources, source: (node: InstanceDraft) => {
        reads++;
        return { ...sampleSource(node), unit: 'credits', freshness: 'stale' as const };
    } };
    const rows = configuredRows(data, chooseMode(external, 'legacy'), 120, context);
    const width = displayWidth(rows[0]!);
    reads = 0;
    assert.deepEqual(configuredRows(data, external, width, context), rows);
    assert.equal(reads, 1);
    reads = 0;
    const wide = strip(configuredRows(data, external, width + 3, context)[0]!);
    assert(wide.startsWith('! ['));
    assert(wide.includes(icon + ' '));
    assert.equal(wide.replace(icon + ' ', ''), strip(rows[0]!));
    assert(wide.endsWith('42 credits'));
    assert.equal(reads, 1);
});
