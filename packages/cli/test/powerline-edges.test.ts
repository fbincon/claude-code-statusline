import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CONFIG_FILENAME, defaultDisplay, defaultItem, validateDisplay } from '@fbincon/statusline-core/config/display';
import type { DisplayDraft, GroupDraft, InstanceDraft, ItemOptionsDraft } from '@fbincon/statusline-core/contracts/ui';
import { configuredRows } from '@fbincon/statusline-core/rendering/items';
import { displayWidth, strip, styledUnits } from '@fbincon/statusline-core/rendering/layout';
import { parse, RESET } from '@fbincon/statusline-core/rendering/styles';
import { renderTask } from '@fbincon/statusline-core/rendering/subagents';
import { RenderTrace } from '@fbincon/statusline-core/rendering/trace';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { renderAgentRowBatch } from '../src/rendering/agent-rows.js';
import { presentation } from '../src/rendering/environment.js';
import { render } from '../src/rendering/main.js';
import { env } from './render-support.js';

function instance(type_id: string, { id = type_id, text = null, options = {} }:
    { id?: string; text?: string | null; options?: Partial<ItemOptionsDraft> } = {}): InstanceDraft {
    return { id, type_id, text, enabled: true, options: { ...defaultItem(), ...options } };
}

function literal(id: string, text: string, options?: Partial<ItemOptionsDraft>): InstanceDraft {
    return instance('text', { id, text, options });
}

function display(rows: InstanceDraft[][] = []): DisplayDraft {
    const config = defaultDisplay();
    config.scope_labels = 'off';
    config.separator_style = 'powerline';
    config.use_colors = false;
    config.powerline = { ...config.powerline, padding: 'both', start_cap: true, end_cap: true };
    config.instances = rows.flat();
    config.layout = { mode: 'explicit', rows: rows.map(row => row.map(node => node.id)) };
    return config;
}

function group(first: string, second: string): GroupDraft {
    return { id: 'annotation', member_ids: [first, second], primary_id: first, link_visibility: true, shared_powerline: true };
}

function firstColumn(row: string, icon: string): number {
    const plain = strip(row);
    const index = plain.indexOf(icon);
    assert(index >= 0, `Missing ${icon} in ${plain}`);
    return 1 + displayWidth(plain.slice(0, index));
}

test('the main scope label has a solid leading cap with groups, adaptive metrics and spacers', () => {
    for (const mode of ['regular', 'group', 'adaptive', 'spacer']) {
        const metric = instance('context-used');
        if (mode === 'adaptive') metric.options.presentation = 'adaptive';
        const row = [metric, literal('suffix', 'ok')];
        if (mode === 'spacer') row.splice(1, 0, instance('spacer'));
        const cfg = display([row]);
        if (mode === 'group') cfg.groups = [group('context-used', 'suffix')];
        cfg.use_colors = true;
        cfg.scope_labels = 'always';
        cfg.powerline_glyph = 'powerline';
        const data = { context_window: { used_percentage: 50 } };
        const [line] = configuredRows(data, validateDisplay(cfg), 100, env);
        assert.ok(line && strip(line).startsWith('\ue0b2 Main/Session '), mode);
        const units = styledUnits(line);
        const background = parse(units[2]!.style).background;
        assert.ok(background, mode);
        assert.deepEqual(parse(units[0]!.style).foreground, background, mode);
    }
});

test('scope labels fit as a single prefix after normal wrapping, adaptation, and icon fitting', () => {
    const data = { model: { id: 'Kite' }, context_window: { used_percentage: 92 } };
    for (const separator of ['classic', 'compact', 'powerline'] as const) {
        for (const path of ['auto', 'explicit', 'group', 'group-auto', 'adaptive', 'spacer'] as const) {
            const model = instance('model', { options: { priority: 100 } });
            const suffix = literal('suffix', 'ready', { priority: 1 });
            const parts = [model, suffix];
            if (path === 'spacer') parts.splice(1, 0, instance('spacer'));
            if (path === 'adaptive') parts[1] = instance('context-used', { options: { presentation: 'adaptive' } });
            const config = display([parts, [literal('last', 'End')]]);
            config.separator_style = separator;
            config.formatting.icons = 'rich';
            config.use_colors = true;
            config.powerline.color_mode = 'continuous';
            if (path === 'auto' || path === 'group-auto') config.layout = { mode: 'auto', rows: [] };
            if (path === 'group' || path === 'group-auto') config.groups = [group(model.id, suffix.id)];
            for (const width of [12, 16]) {
                const onTrace = new RenderTrace(config), offTrace = new RenderTrace(config);
                onTrace.begin('main', 'main');
                offTrace.begin('main', 'main');
                const off = configuredRows(data, config, width, { ...env, trace: offTrace });
                const on = configuredRows(data, { ...config, scope_labels: 'always' }, width, { ...env, trace: onTrace });
                assert(off.length && off.every(row => displayWidth(row) <= width), path);
                assert.deepEqual(on, off, separator + ' ' + path);
                for (const part of parts)
                    assert.deepEqual(onTrace.layouts('main', part.id), offTrace.layouts('main', part.id), part.id);
            }
        }
    }

    const icon = display([[instance('model')]]);
    icon.formatting.icons = 'rich';
    for (const mode of ['auto', 'explicit'] as const) {
        icon.layout = { mode, rows: mode === 'auto' ? [] : [['model']] };
        assert.deepEqual(configuredRows(data, { ...icon, scope_labels: 'always' }, 25, env), ['< 🤖 Kite >']);
        assert.deepEqual(configuredRows(data, { ...icon, scope_labels: 'always' }, 26, env), ['< Main/Session > 🤖 Kite >']);
        const classic = { ...icon, separator_style: 'classic' as const, scope_labels: 'always' as const };
        assert.deepEqual(configuredRows(data, classic, 22, env), ['Main/Session | 🤖 Kite']);
        assert.deepEqual(configuredRows(data, classic, 22, { ...env, mainIconColumns: 21 }), ['🤖 Kite']);
    }
});

test('automatic wrapping keeps a fitting scope label with the first complete body across wider terminals', async () => {
    const data = { model: { id: 'claude-opus' }, effort: { level: 'high' } };
    for (const language of ['en', 'zh-CN'] as const) {
        const envLanguage = { ...env, language: await presentation(language) };
        const scope = envLanguage.language.text('scope.main');
        for (const separator_style of ['classic', 'compact', 'powerline'] as const) {
            for (const grouped of [false, true]) {
                const items = [instance('model-with-effort'), literal('directory', '/fixture/project/src'),
                    literal('change', 'Git feature/statusline-tui ↑1 ~2 ?1'), literal('context', 'C'.repeat(30)),
                    literal('tail', 'T'.repeat(34))];
                if (grouped) items.splice(1, 0, literal('note', '+'));
                const config = display([items]);
                config.separator_style = separator_style;
                config.statusline_language = language;
                config.formatting.icons = 'rich';
                config.layout = { mode: 'auto', rows: [] };
                if (grouped) config.groups = [group('model-with-effort', 'note')];
                const active = { ...config, scope_labels: 'always' as const };
                const caseName = [language, separator_style, grouped].join(' ');
                for (const width of [20, 40, 120]) {
                    const rows = configuredRows(data, active, width, envLanguage);
                    assert(rows.every(row => displayWidth(row) <= width), caseName);
                    if (width === 20) {
                        assert.deepEqual(rows, configuredRows(data, config, width, envLanguage), caseName);
                        continue;
                    }
                    assert(rows[0]!.includes(scope), caseName);
                    assert(rows[0]!.includes('🤖 claude-opus'), caseName);
                    assert(!rows.slice(1).some(row => row.includes(scope)), caseName);
                }
            }
        }
    }
});

test('wrapping or trimming an oversized first unit leaves no scope label behind', () => {
    for (const separator_style of ['classic', 'compact', 'powerline'] as const) {
        for (const grouped of [false, true]) {
            const model = instance('model');
            const note = literal('note', '界👩🏽‍💻é'.repeat(16));
            const config = display([[model, note]]);
            const data = { model: { id: grouped ? 'Kite' : note.text } };
            config.separator_style = separator_style;
            config.layout = { mode: 'auto', rows: [] };
            if (grouped) config.groups = [group('model', 'note')];
            const active = { ...config, scope_labels: 'always' as const };
            assert.deepEqual(configuredRows(data, active, 40, env), configuredRows(data, config, 40, env));
        }
    }
});

test('styled scope labels apply color without consuming a Powerline sequence position', () => {
    const text = '主 é👩🏽‍💻';
    const foreground = '#ffccee', background = '#203050';
    const data = { model: { id: 'Kite' } };
    for (const path of ['regular', 'group', 'spacer'] as const) {
        const parts = [instance('model'), literal('suffix', 'ready')];
        if (path === 'spacer') parts.splice(1, 0, instance('spacer'));
        const config = display([parts, [literal('last', 'End')]]);
        if (path === 'group') config.groups = [group('model', 'suffix')];
        config.use_colors = true;
        config.powerline_glyph = 'powerline';
        config.powerline.color_mode = 'continuous';
        config.scope_label_style = { text, foreground, background };
        const on = { ...config, scope_labels: 'always' as const };
        const labelColor = (row: string, grapheme: string) => parse(styledUnits(row).find(unit => unit.text === grapheme)!.style);
        const baseline = configuredRows(data, config, 80, env);
        const rows = configuredRows(data, on, 80, env);
        assert.equal(rows[0]!.includes(text), true, path);
        assert.equal(rows[1]!.includes(text), false, path);
        assert.deepEqual(labelColor(rows[0]!, '主').foreground, ['rgb', foreground], path);
        assert.deepEqual(labelColor(rows[0]!, 'é').background, ['rgb', background], path);
        assert.deepEqual(labelColor(rows[0]!, '').foreground, ['rgb', background], path);
        assert.deepEqual(labelColor(rows[0]!, 'K'), labelColor(baseline[0]!, 'K'), path);
        assert.equal(rows[1], baseline[1], path);

        const gradients = { ...on, powerline: { ...on.powerline, row_background_gradient: ['#112233', '#445566'] } };
        const [gradient] = configuredRows(data, gradients, 80, env);
        assert.deepEqual(labelColor(gradient!, '👩🏽‍💻').background, ['rgb', background], path);
        assert.notDeepEqual(labelColor(gradient!, 'K').background, ['rgb', background], path);
        const [defaultBg] = configuredRows(data, { ...gradients, scope_label_style: { text, foreground, background: 'default' } }, 80, env);
        assert.equal(labelColor(defaultBg!, '主').background, null, path);

        const [plain] = configuredRows(data, { ...on, separator_style: 'compact' }, 80, env);
        assert.deepEqual(labelColor(plain!, '主').foreground, ['rgb', foreground], path);
        assert.equal(labelColor(plain!, '👩🏽‍💻').background, null, path);
        const [noColors] = configuredRows(data, { ...gradients, use_colors: false }, 80, env);
        assert.equal(noColors!.startsWith('< ' + text + ' >'), true, path);
        assert.equal(noColors!.includes('\x1b'), false, path);
    }
});

test('scope labels never create a row for missing components and appear only on the first visible row', () => {
    for (const separator of ['classic', 'compact', 'powerline'] as const) {
        const config = display([[instance('model')], [literal('a', 'A')], [literal('b', 'B')]]);
        config.separator_style = separator;
        config.scope_labels = 'always';
        const rows = configuredRows({}, config, 80, env);
        assert.equal(rows.length, 2, separator);
        assert.match(rows[0]!, /Main\/Session.*A/u, separator);
        assert(!rows[1]!.includes('Main/Session'), separator);
        config.instances.slice(1).forEach(node => { node.enabled = false; });
        assert.deepEqual(configuredRows({}, config, 80, env), [], separator);
    }
});

test('Powerline keeps first icons aligned and spends interior padding before dropping components', () => {
    const config = display([
        [literal('main', 'Model', { icon: '🤖' })],
        [literal('diff', 'Diff', { icon: '📝' }), literal('review', 'GitHub PR #42', { priority: 1 })],
        [literal('context', 'Context', { icon: '📚' }), literal('tokens', '50K / 200K', { priority: 1 })],
        [literal('mode', 'Mode', { icon: '🔐' })],
    ]);
    const frame = ['< 🤖 Model >', '< 📝 Diff >', '< 📚 Context >', '< 🔐 Mode >'];
    for (const width of [14, 20, 21, 22, 23, 24, 25, 26, 27, 30]) {
        const trace = new RenderTrace(config);
        trace.begin('main', 'main');
        const rows = configuredRows({}, config, width, { ...env, trace });
        const expected = [...frame];
        if (width >= 25) {
            expected[1] = width >= 27 ? '< 📝 Diff > GitHub PR #42 >' : '< 📝 Diff>GitHub PR #42 >';
            expected[2] = width >= 27 ? '< 📚 Context > 50K / 200K >' : '< 📚 Context>50K / 200K >';
        }
        assert.deepEqual(rows, expected, `${width} cells`);
        assert(rows.every(row => displayWidth(row) <= width && !row.includes(RESET)));
        assert.deepEqual(['🤖', '📝', '📚', '🔐'].map((icon, i) => firstColumn(rows[i]!, icon)), [3, 3, 3, 3]);
        for (const id of ['review', 'tokens']) {
            assert.equal(trace.layouts('main', id)[0]?.outcome, width < 25 ? 'priority_omitted' : 'visible');
        }
    }
});

test('wide graphemes and colors reach Powerline edges after cropping and omission', () => {
    const config = display([[
        literal('unicode', '界👩🏽‍💻é12345678', { priority: 100 }),
        literal('tail', 'dropped', { priority: 1, background: '#774411' }),
    ]]);
    config.use_colors = true;
    config.powerline_glyph = 'powerline';
    config.powerline.row_background_gradient = ['#112233', '#445566'];
    const trace = new RenderTrace(config);
    trace.begin('main', 'main');
    const [row] = configuredRows({}, config, 10, { ...env, trace });
    assert(row);
    assert(row.endsWith(RESET));
    assert.equal(displayWidth(row), 10);
    const units = styledUnits(row);
    assert.deepEqual(units.map(unit => unit.text), ['\ue0b2', ' ', '界', '👩🏽‍💻', 'é', '…', ' ', '\ue0b0']);
    assert.deepEqual(parse(units[1]!.style).background, ['rgb', '#112233']);
    assert.deepEqual(parse(units.at(-2)!.style).background, ['rgb', '#445566']);
    assert.deepEqual(parse(units[0]!.style).foreground, parse(units[1]!.style).background);
    assert.deepEqual(parse(units.at(-1)!.style).foreground, parse(units.at(-2)!.style).background);
    assert.equal(parse(units[0]!.style).background, null);
    assert.equal(parse(units.at(-1)!.style).background, null);
    assert.equal(trace.layouts('main', 'unicode')[0]?.truncated, true);
    assert.equal(trace.layouts('main', 'tail')[0]?.outcome, 'priority_omitted');
});

test('Powerline only draws the selected decorations after dropping a component', () => {
    const config = display([[literal('a', 'A'), literal('low', 'secondary detail', { priority: 1 })]]);
    for (const [separator, leftCap, rightCap] of [['arrow', '<', '>'], ['slash', '\\', '/'], ['bar', '|', '|'], ['none', '', '']] as const) {
        for (const [padding, left, right] of [['none', '', ''], ['left', ' ', ''], ['right', '', ' '], ['both', ' ', ' ']] as const) {
            for (const [start_cap, end_cap] of [[false, false], [true, false], [false, true], [true, true]] as const) {
                config.powerline = { ...config.powerline, separator, padding, start_cap, end_cap };
                config.powerline_glyph = 'powerline';
                const expected = (start_cap ? leftCap : '') + left + 'A' + right + (end_cap ? rightCap : '');
                assert.deepEqual(configuredRows({}, config, 8, env), [expected]);
            }
        }
    }
});

test('Powerline keeps both sides of a visible spacer decorated and omits the decoration of a hidden side', () => {
    const config = display([[
        instance('model', { options: { priority: 100 } }),
        instance('spacer'),
        literal('right', 'normal', { priority: 1 }),
    ]]);
    const payload = { model: { id: 'Kite' } };
    const [wide] = configuredRows(payload, config, 25, env);
    assert.equal(wide, '< Kite >' + ' '.repeat(7) + '< normal >');
    const [narrow] = configuredRows(payload, config, 10, env);
    assert.equal(narrow?.trimEnd(), '< Kite >');
    assert(displayWidth(narrow ?? '') <= 10);

    const right = display([[config.instances[2]!, config.instances[1]!, config.instances[0]!]]);
    const [rightAligned] = configuredRows(payload, right, 10, env);
    assert.equal(rightAligned, '  < Kite >');
});

test('Powerline keeps grouped notes and restores row edges when column alignment collapses', () => {
    const config = display([
        [instance('model', { options: { priority: 100 } }), literal('note', 'ready'), literal('extra', 'secondary detail', { priority: 1 })],
        [literal('other', 'Short')],
    ]);
    config.groups = [group('model', 'note')];
    config.layout.alignments = [{ id: 'column', columns: [[{ kind: 'group', id: 'annotation' }, { kind: 'instance', id: 'other' }]] }];
    const trace = new RenderTrace(config);
    trace.begin('main', 'main');
    const payload = { model: { id: 'Kite' } };
    const rows = configuredRows(payload, config, 14, { ...env, trace });
    assert.deepEqual(rows, ['< Kite ready >', '< Short >']);
    assert.equal(trace.alignmentCollapsed('model'), true);
    assert.equal(trace.layouts('main', 'extra')[0]?.outcome, 'priority_omitted');
});

test('Powerline wraps complete graphemes with edges on each continuation row', () => {
    const first = 'AB界👩🏽‍💻éCDEFGHIJ';
    const config = display([[literal('one', first), literal('two', 'wxyz')]]);
    config.layout = { mode: 'auto', rows: [] };
    const rows = configuredRows({}, config, 8, env);
    assert(rows.length > 2);
    assert(rows.every(row => row.startsWith('< ') && row.endsWith(' >') && displayWidth(row) <= 8));
    assert.equal(rows.map(row => row.slice(2, -2)).join(''), first + 'wxyz');
    assert.equal(rows.at(-1), '< wxyz >');
    assert(rows.some(row => styledUnits(row).some(unit => unit.text === '👩🏽‍💻')));
});

test('the last space yields before truncating a short value or moving its first cell', () => {
    const config = display([[instance('model')]]);
    config.subagents.instances = [instance('name')];
    const payload = { model: { id: 'abc' } };
    const agent = { id: 'agent', name: 'abc', status: 'running' };
    for (const [width, expected] of [[3, 'abc'], [4, 'abc'], [5, '<abc>'], [6, '< abc>'], [7, '< abc >']] as const) {
        assert.deepEqual(configuredRows(payload, config, width, env), [expected]);
        assert.equal(renderTask(agent, config, env, width), expected);
    }
});

test('Powerline leaves space for a complete adaptive percentage in narrow main and subagent rows', () => {
    const item = instance('context-used', { options: { presentation: 'adaptive' } });
    const config = display([[item]]);
    config.subagents.instances = [structuredClone(item)];
    config.formatting.labels = 'off';
    const payload = { context_window: { used_percentage: 95 } };
    const agent = { id: 'agent', status: 'running', tokenCount: 95, contextWindowSize: 100 };
    for (const [columns, expected] of [[7, ''], [8, '95% used'], [10, '<95% used>'], [12, '< 95% used >']] as const) {
        assert.equal(configuredRows(payload, config, columns, env).join(''), expected);
        assert.equal(renderTask(agent, config, env, columns), expected);
    }
    config.layout = { mode: 'auto', rows: [] };
    assert.deepEqual(configuredRows(payload, config, 8, env), ['95% used']);
});

test('Powerline leaves enough space for content in main and subagent widths from zero to five cells', () => {
    for (const path of ['ordinary', 'spacer', 'group'] as const) {
        const model = instance('model');
        const name = instance('name');
        const note = { ...literal('note', 'hidden'), enabled: false };
        const extra = path === 'spacer' ? [instance('spacer')] : path === 'group' ? [note] : [];
        const config = display([[model, ...extra]]);
        config.subagents.instances = [name, ...extra];
        if (path === 'group') {
            config.groups = [group('model', 'note')];
            config.subagents.groups = [group('name', 'note')];
        }
        const payload = { model: { id: 'A' } };
        const agent = { id: 'agent', name: 'A', status: 'running' };
        for (const [columns, expected] of [[0, ''], [1, 'A'], [2, 'A'], [3, '<A>'], [5, '< A >']] as const) {
            const main = configuredRows(payload, config, columns, env).join('');
            const subagent = renderTask(agent, config, env, columns);
            assert.equal(main.trimEnd(), expected, path);
            assert.equal(subagent.trimEnd(), expected, path);
            assert(displayWidth(main) <= columns && displayWidth(subagent) <= columns, path);
        }
    }
});

test('Powerline counts a grapheme formed across directly joined components', () => {
    const config = display([[literal('symbol', '©'), literal('selector', '\ufe0f', { priority: 1 })]]);
    config.powerline = { ...config.powerline, separator: 'none', padding: 'none' };
    assert.deepEqual(configuredRows({}, config, 2, env), ['©\ufe0f']);
    assert.deepEqual(configuredRows({}, config, 1, env), ['©']);
});

test('Powerline accounts for a grapheme formed when a spacer has no available cell', () => {
    for (const grouped of [false, true]) {
        const left = literal('symbol', '©', { priority: 100 });
        const right = literal('suffix', '\ufe0fz', { priority: 1 });
        const rows = [[left, instance('spacer'), right]];
        if (grouped) rows.push([instance('model'), literal('note', 'ready')]);
        const config = display(rows);
        if (grouped) config.groups = [group('model', 'note')];
        config.powerline = { ...config.powerline, separator: 'none', padding: 'none' };
        const checked = validateDisplay(config);
        assert.equal(strip(configuredRows({}, checked, 2, env)[0]!).trimEnd(), '©');
        assert.deepEqual(configuredRows({}, checked, 3, env), ['© \ufe0fz']);
        checked.instances.find(node => node.id === 'suffix')!.text = 'z';
        assert.deepEqual(configuredRows({}, checked, 2, env), ['©z']);
    }
});

test('Powerline alignment collapses if a zero-cell spacer joins two sides over the width limit', () => {
    const config = display([
        [literal('symbol', '©', { priority: 100 }), instance('spacer'), literal('suffix', '\ufe0fz', { priority: 1 })],
        [literal('prefix', 'a'), instance('spacer', { id: 'second-gap' }), literal('last', 'b')],
    ]);
    config.powerline = { ...config.powerline, separator: 'none', padding: 'none' };
    config.layout.alignments = [{
        id: 'right-column',
        columns: [[{ kind: 'instance', id: 'suffix' }, { kind: 'instance', id: 'last' }]],
    }];
    const checked = validateDisplay(config);
    const trace = new RenderTrace(checked);
    trace.begin('main', 'main');
    const rows = configuredRows({}, checked, 2, { ...env, trace });
    assert.deepEqual(rows.map(row => row.trimEnd()), ['©', 'ab']);
    assert(rows.every(row => displayWidth(row) === 2));
    assert.equal(trace.alignmentCollapsed('suffix'), true);
    assert.deepEqual(configuredRows({}, checked, 3, env), ['© \ufe0fz', 'a b']);
});

test('Inherited icons use the remaining budget after Powerline decoration', () => {
    const config = display([[
        instance('model', { options: { priority: 100 } }),
        literal('detail', 'detail', { priority: 1 }),
    ]]);
    config.formatting.icons = 'rich';
    const payload = { model: { id: 'Kite' } };
    assert.deepEqual(configuredRows(payload, config, 17, env), ['< Kite > detail >']);
    assert.deepEqual(configuredRows(payload, config, 19, env), ['< Kite > detail >']);
    assert.deepEqual(configuredRows(payload, config, 20, env), ['< 🤖 Kite > detail >']);
});

test('AgentRow and legacy callbacks retain Powerline edges for the same visible bodies', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'powerline-agents-'));
    t.after(() => removeTree(directory));
    const config = display();
    config.use_colors = true;
    config.powerline_glyph = 'powerline';
    const agent = { id: 'agent', name: 'Atlas', status: 'running', label: 'secondary detail', tokenCount: 95, contextWindowSize: 100 };
    const name = instance('name', { options: { icon: '👤', priority: 100 } });
    const task = instance('task', { options: { priority: 1 } });
    const cases = [
        { path: 'ordinary', instances: [name, task], groups: [], body: '👤 Atlas' },
        { path: 'repeated', instances: [name, instance('name', { id: 'second', options: { label: 'secondary detail', priority: 1 } })], groups: [], body: '👤 Atlas' },
        { path: 'spacer', instances: [name, instance('spacer'), task], groups: [], body: '👤 Atlas' },
        { path: 'group', instances: [name, literal('remark', 'ok'), task], groups: [group('name', 'remark')], body: '👤 Atlas ok' },
        { path: 'adaptive', instances: [name, instance('context-used', { options: { presentation: 'adaptive', priority: 1 } })], groups: [], body: '👤 Atlas' },
    ];
    for (const { path, instances, groups, body } of cases) {
        config.subagents.instances = instances;
        config.subagents.groups = groups;
        writeFileSync(join(directory, CONFIG_FILENAME), JSON.stringify(validateDisplay(config)));
        for (const columns of [15, 40]) {
            const input = { cwd: directory, session_id: 'test-session', columns, tasks: [agent] };
            const ndjson = await render(() => JSON.stringify(input), { configDir: directory }, true);
            const { content } = JSON.parse(ndjson) as { content: string };
            const batch = { ...input, tasks: [{ ...agent, _row_columns: columns }] };
            assert.deepEqual(await renderAgentRowBatch(batch, directory), [{ id: agent.id, body: content }], path);
            assert(displayWidth(content) <= columns, path);
            assert.equal(firstColumn(content, '👤'), 3, path);
            assert(content.endsWith(RESET), path);
            const visible = strip(content).trimEnd();
            assert(visible.startsWith('\ue0b2 '), path);
            assert(visible.endsWith(' \ue0b0'), path);
            if (columns === 15) {
                assert.equal(visible, `\ue0b2 ${body} \ue0b0`, path);
            }
        }
        if (path === 'ordinary') {
            const rows = await renderAgentRowBatch({
                cwd: directory,
                session_id: 'test-session',
                columns: 40,
                tasks: [
                    { ...agent, _row_columns: 40 },
                    { ...agent, id: 'nested', _row_columns: 15, _row_nested: true },
                ],
            }, directory);
            assert.deepEqual(rows.map(row => row.id), [agent.id, 'nested']);
            assert.equal(firstColumn(rows[0]!.body!, '👤'), 3);
            assert.equal(firstColumn(rows[1]!.body!, '👤'), 3);
            assert.match(strip(rows[0]!.body!), /secondary detail/u);
            assert.equal(strip(rows[1]!.body!), `\ue0b2 ${body} \ue0b0`);
        }
    }
});
