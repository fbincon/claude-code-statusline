import test from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION, defaultDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import { edit, updateDisplay } from '@fbincon/statusline-core/config/instances';
import { itemFields, setField } from '@fbincon/statusline-core/config/editor-fields';
import { isDraft } from '@fbincon/statusline-core/editor/backend';
import { indicator } from '@fbincon/statusline-core/rendering/indicators';
import { renderTask } from '@fbincon/statusline-core/rendering/subagents';
import { displayWidth } from '@fbincon/statusline-core/rendering/layout';
import { RenderTrace } from '@fbincon/statusline-core/rendering/trace';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { Presentation } from '@fbincon/statusline-core/rendering/language';
import { config, env, rendered, agentConfig, task, NOW } from './render-support.js';
import { DEFAULT_HOST } from '@fbincon/statusline-core/config/draft';
import { setup } from './final-support.js';
import { Editor } from '@fbincon/statusline-core/editor/draft';
import { formRows, setFormValue } from '@fbincon/statusline-core/editor/forms';

test('bars preserve numbers, direction, observation validity and raw visibility thresholds', () => {
  const input = { context_window: { used_percentage: 49.6, remaining_percentage: 50.4 } };
  let cfg = config(['context-used']);
  const baseline = rendered(input, cfg);
  cfg = setField(cfg, 'presentation', 'bar', 'main', 'context-used');
  cfg = setField(cfg, 'bar_style', 'ascii', 'main', 'context-used');
  assert.equal(rendered(input, cfg), '[####----] ' + baseline);
  assert.equal(rendered({ context_window: { used_percentage: 0 } }, cfg), '[--------] Context 0% used');
  assert.equal(rendered({ context_window: { used_percentage: 100 } }, cfg), '[########] Context 100% used');
  for (const used_percentage of [null, undefined, -1, Infinity, NaN, 101, true, 'bad'])
    assert.equal(rendered({ context_window: { used_percentage } }, cfg), '');
  cfg = setField(cfg, 'visibility', 'used-at-least', 'main', 'context-used');
  cfg = setField(cfg, 'visibility_threshold', 50, 'main', 'context-used');
  assert.equal(rendered(input, cfg), '');
  let quotas = config(['five-hour-limit']);
  quotas = setField(quotas, 'presentation', 'bar', 'main', 'five-hour-limit');
  quotas = setField(quotas, 'bar_style', 'ascii', 'main', 'five-hour-limit');
  assert.match(rendered({ rate_limits: { five_hour: { used_percentage: 25 } } }, quotas), /^\[######--\].*75%/);
  assert.equal(rendered({ rate_limits: { five_hour: { used_percentage: 25, resets_at: NOW / 1000 } } }, quotas), '');
  quotas = setField(quotas, 'allowance', 'used', 'main', 'five-hour-limit');
  assert.match(rendered({ rate_limits: { five_hour: { used_percentage: 125 } } }, quotas), /^\[########\].*125%/);
});

test('indicator configuration has identical CLI/editor validation and portable identity', () => {
  let cfg = config(['context-used']);
  assert(itemFields('main', 'context-used').some(field => field.key === 'presentation'));
  assert(!itemFields('main', 'model').some(field => field.key === 'presentation'));
  cfg = edit(cfg, 'main', { action: 'set', id: 'context-used', option: 'bar-width', value: '12' }, () => 'unused').config;
  cfg = edit(cfg, 'main', { action: 'copy', id: 'context-used' }, () => 'second-context').config;
  cfg = setField(cfg, 'presentation', 'bar', 'main', 'second-context');
  const reopened = validateDisplay(JSON.parse(JSON.stringify(cfg)));
  assert.deepEqual(reopened, cfg);
  assert.equal(isDraft({ display: reopened, host: DEFAULT_HOST }), true);
  assert.match(rendered({ context_window: { used_percentage: 50 } }, cfg), /Context 50% used.*\[██████░░░░░░\]/);
  for (const width of [0, 3, 21, 4.5, Infinity, 'bad'])
    assert.throws(() => setField(cfg, 'bar_width', width, 'main', 'second-context'));
  const invalid = defaultDisplay();
  invalid.instances[0]!.options.presentation = 'bar';
  assert.throws(() => validateDisplay(invalid));
  assert.equal(isDraft({ display: invalid, host: DEFAULT_HOST }), false);
  const { scope_label_style: _scopeLabelStyle, groups, subagents, ...old } = defaultDisplay();
  const { groups: agentGroups, ...oldAgents } = subagents;
  assert.equal(validateDisplay({ ...old, subagents: oldAgents, schema_version: 10 }).schema_version, SCHEMA_VERSION);
});

test('shared editor forms preview, cancel, save and reopen indicator choices in all languages', t => {
  const f = setup(t, true);
  for (const language of LANGUAGES) {
    const current = f.read(), editor = new Editor(f.call('describe').response.result, current);
    const id = editor.draft.display.instances.find(node => node.type_id === 'context-remaining')!.id;
    editor.detail = { scope: 'main', id };
    const view = { editor, language, message: '' };
    const presentation = formRows(view).find(row => row.spec.key === 'presentation')!;
    assert(presentation);
    assert(setFormValue(view, presentation, 'bar'));
    assert(setFormValue(view, formRows(view).find(row => row.spec.key === 'bar_width')!, '12'));
    assert.equal(f.read().revision, current.revision, 'editing has no save side effect');
    const preview = f.call('preview', { draft: editor.draft, width: 80 });
    assert.equal(preview.status, 0);
    const saved = f.save({ ...current, draft: editor.draft });
    assert.equal(saved.status, 0);
    assert.equal(f.read().draft.display.instances.find((node: any) => node.id === id).options.bar_width, 12);
  }
});

test('bars fit explicit spacer rows and Powerline without exceeding cell bounds', () => {
  for (const separator_style of ['classic', 'compact', 'powerline'] as const)
    for (const use_colors of [false, true]) {
      let cfg = config(['context-used', 'spacer', 'context-remaining'], {
        separator_style, use_colors, theme: 'dark',
        layout: { mode: 'explicit', rows: [['context-used', 'spacer', 'context-remaining']] },
      });
      for (const id of ['context-used', 'context-remaining']) {
        cfg = setField(cfg, 'presentation', 'bar', 'main', id);
        cfg = setField(cfg, 'bar_width', 20, 'main', id);
        cfg = setField(cfg, 'label', '中文👩‍💻', 'main', id);
      }
      for (const width of [4, 12, 40, 80, 120]) {
        const value = rendered({ context_window: { used_percentage: 50, remaining_percentage: 50 } }, cfg, {}, width);
        assert(value.split('\n').every(row => displayWidth(row) <= width));
        assert(!value.includes('\uFFFD'));
      }
    }
});

test('bars retain semantics with labels off, ASCII/no color, narrow rows and independent agents', async () => {
  let cfg = config(['context-used'], { layout: { mode: 'explicit', rows: [['context-used']] } });
  for (const [key, value] of [['presentation', 'bar'], ['labels', 'off'], ['icons', 'ascii'], ['label', '界👩‍💻']] as const)
    cfg = setField(cfg, key, value, 'main', 'context-used');
  for (const lang of LANGUAGES) {
    const { MESSAGES } = await import('@fbincon/statusline-core/i18n/statusline/' + lang);
    const language = new Presentation(lang, MESSAGES);
    const value = indicator({ context_window: { used_percentage: 50 } }, 'context-used', 'main', cfg.instances[0]!.options, { ...cfg.formatting, icons: 'ascii' }, language, 0)!;
    assert.match(value, /^C 界👩‍💻 \[####----\]/);
    assert(value.includes('50'));
    for (const width of [40, 80, 120]) {
      const output = rendered({ context_window: { used_percentage: 50 } }, cfg, { language }, width);
      assert(output.split('\n').every(row => displayWidth(row) <= width));
    }
  }
  let agents = agentConfig(['context-used']);
  agents = setField(agents, 'presentation', 'bar', 'subagent', 'context-used');
  agents = setField(agents, 'bar_style', 'ascii', 'subagent', 'context-used');
  assert.match(renderTask(task({ tokenCount: 100000 }), agents, env, 80), /\[####----\]/);
  assert.match(renderTask(task({ tokenCount: 50000 }), agents, env, 80), /\[##------\]/);
  assert.equal(renderTask(task({ tokenCount: null }), agents, env, 80), '');
  let remaining = agentConfig(['context-remaining']);
  const half = task({ tokenCount: 1, contextWindowSize: 200 });
  const numeric = renderTask(half, remaining, env, 80);
  remaining = setField(remaining, 'presentation', 'bar', 'subagent', 'context-remaining');
  assert(renderTask(half, remaining, env, 80).endsWith(numeric));
});

test('production bars compose owned labels once in both scopes and all six languages', async () => {
  for (const lang of LANGUAGES) {
    const { MESSAGES } = await import('@fbincon/statusline-core/i18n/statusline/' + lang);
    const language = new Presentation(lang, MESSAGES);
    for (const scope of ['main', 'subagent'] as const) {
      const ids = scope === 'main' ? ['context-remaining', 'context-used', 'five-hour-limit', 'weekly-limit', 'spend-limit'] : ['context-remaining', 'context-used'];
      for (const id of ids) for (const mode of ['legacy', 'off', 'short', 'custom'] as const) {
        let cfg = scope === 'main' ? config([id]) : agentConfig([id]);
        const icons = mode === 'short' ? 'unicode' : mode === 'custom' ? 'ascii' : 'legacy';
        for (const [key, value] of [['presentation', 'bar'], ['bar_style', 'ascii'], ['labels', mode === 'custom' ? 'off' : mode], ['icons', icons]] as const)
          cfg = setField(cfg, key, value, scope, id);
        if (mode === 'custom') cfg = setField(cfg, 'label', 'CTX👩‍💻', scope, id);
        const input = { context_window: { used_percentage: 50, remaining_percentage: 50 }, rate_limits: { five_hour: { used_percentage: 50 }, seven_day: { used_percentage: 50 }, spend_limit: { used_percentage: 50 } } };
        const value = language.text(id === 'context-used' ? 'indicator.used' : 'indicator.remaining', { percentage: '50' });
        const label = mode === 'legacy' ? language.prefix(scope, id) : mode === 'short' ? language.shortLabel(scope, id) : mode === 'custom' ? 'CTX👩‍💻' : '';
        const icon = icons === 'unicode' ? id.startsWith('context') ? '◉' : '◷' : icons === 'ascii' ? id.startsWith('context') ? 'C' : 'L' : '';
        const expected = [icon, ...(mode === 'legacy' ? ['[####----]', label] : [label, '[####----]']), value].filter(Boolean).join(' ');
        for (const width of [40, 80, 120]) {
          const output = scope === 'main' ? rendered(input, cfg, { language }, width) : renderTask(task({ tokenCount: 100000 }), cfg, { ...env, language }, width);
          assert.equal(output.replaceAll('\n', ''), scope === 'subagent' && displayWidth(expected) > width ? '' : expected, `${lang}/${scope}/${id}/${mode}/${width}`);
          assert(output.split('\n').every(row => displayWidth(row) <= width));
        }
      }
    }
  }
});

test('adaptive indicators keep complete numbers and custom content at every width in both scopes', async () => {
  for (const language of LANGUAGES) for (const separator of ['compact', 'powerline'] as const) {
    let cfg = config(['context-remaining']); cfg.statusline_language = language; cfg.separator_style = separator;
    cfg = setField(cfg, 'presentation', 'adaptive', 'main', 'context-remaining');
    cfg = setField(cfg, 'label', '自定义👩🏽‍💻', 'main', 'context-remaining');
    cfg = setField(cfg, 'icon', 'I', 'main', 'context-remaining');
    const { MESSAGES } = await import('@fbincon/statusline-core/i18n/statusline/' + language);
    const e = { ...env, language: new Presentation(language, MESSAGES) };
    for (let width = 2; width <= 70; width++) {
      const value = rendered({ context_window: { remaining_percentage: 50, used_percentage: 50 } }, cfg, e, width);
      assert(displayWidth(value) <= width);
      if (value) { assert(value.includes('50%')); assert(value.includes('自定义👩🏽‍💻')); assert(value.includes('I')); assert(!value.includes('…')); }
    }
    let agents = agentConfig(['context-remaining']);
    agents.separator_style = separator;
    for (const [key, value] of [['presentation','adaptive'],['label','自定义👩🏽‍💻'],['icon','I']] as const) agents = setField(agents, key, value, 'subagent', 'context-remaining');
    for (let width=2;width<=70;width++) { const value=renderTask(task({tokenCount:100000}),agents,e,width); assert(displayWidth(value)<=width); if(value){assert(value.includes('50%'));assert(value.includes('自定义👩🏽‍💻'));assert(!value.includes('…'));} }
    cfg = setField(cfg, 'max_width', 4, 'main', 'context-remaining');
    assert.equal(rendered({ context_window: { remaining_percentage: 50 } }, cfg, e, 80), '');
  }
});

test('adaptive fixed rows degrade semantics before priority omission and auto rows retain normal wrapping', () => {
  let cfg = config(['model', 'context-remaining']); cfg.use_colors = false;
  cfg = setField(cfg, 'presentation', 'adaptive', 'main', 'context-remaining');
  cfg = setField(cfg, 'icons', 'off', 'main', 'context-remaining');
  cfg = setField(cfg, 'bar_style', 'ascii', 'main', 'context-remaining');
  cfg = updateDisplay(cfg, { layout: { mode: 'explicit', rows: [['model', 'context-remaining']] } });
  const input = { model: { display_name: 'M' }, context_window: { remaining_percentage: 50 } };
  const stages = Array.from({ length: 60 }, (_, i) => rendered(input, cfg, {}, i + 2));
  assert(stages.some(v => v.includes('M') && v.includes('[##--]') && v.includes('50%')));
  assert(stages.some(v => v.includes('M') && v.includes('50%') && !v.includes('[')));
  assert(stages.every(v => !v.includes('50') || v.includes('50%')));
  cfg = updateDisplay(cfg, { layout: { mode: 'auto', rows: [] } });
  const wide = rendered(input, cfg, {}, 120);
  assert(wide.includes('[####----]'));
  const single = updateDisplay(cfg, { instances: cfg.instances.filter(n=>n.type_id==='context-remaining') });
  const auto = rendered(input, cfg, {}, displayWidth(rendered(input,single)));
  assert(auto.includes('\n')); assert(auto.includes('50%'));
});

test('adaptive quota labels retain the window and respect explicit label overrides', () => {
  const item = 'weekly-limit', input = { rate_limits: { seven_day: { used_percentage: 36 } } };
  let display = config([item], { layout: { mode: 'explicit', rows: [[item]] } });
  display = setField(display, 'presentation', 'adaptive', 'main', item);
  display = setField(display, 'labels', 'short', 'main', item);
  const labeled = 'weekly 64% left';
  assert.match(rendered(input, display, {}, 80), /^Weekly allowance /);
  assert.equal(rendered(input, display, {}, displayWidth(labeled)), labeled);
  assert.equal(rendered(input, display, {}, displayWidth(labeled) - 1), '');

  display = setField(display, 'labels', 'off', 'main', item);
  assert.equal(rendered(input, display, {}, 8), '64% left');
  display = setField(display, 'label', 'Team week', 'main', item);
  const custom = 'Team week 64% left';
  assert.equal(rendered(input, display, {}, displayWidth(custom)), custom);
  assert.equal(rendered(input, display, {}, displayWidth(custom) - 1), '');
});

test('all main indicators join their semantic neighbors in every presentation without explicit groups', () => {
  const rows = [
    ['context-tokens', 'context-used', 'context-remaining', 'context-window-size'],
    ['five-hour-limit', 'weekly-limit', 'spend-limit', 'five-hour-reset'],
  ];
  const input = {
    context_window: { total_input_tokens: 50000, context_window_size: 200000, used_percentage: 25, remaining_percentage: 75 },
    rate_limits: { five_hour: { used_percentage: 20, resets_at: NOW / 1000 + 3600 }, seven_day: { used_percentage: 30 }, spend_limit: { used_percentage: 40 } },
  };
  const indicators = ['context-used', 'context-remaining', 'five-hour-limit', 'weekly-limit', 'spend-limit'];
  for (const presentation of ['numeric', 'bar', 'adaptive'] as const) {
    let display = config(rows.flat(), { layout: { mode: 'explicit', rows } });
    for (const id of indicators) display = setField(display, 'presentation', presentation, 'main', id);
    const result = rendered(input, display, {}, 160).split('\n');
    assert.equal(result.length, 2);
    assert.deepEqual(result.map(row => row.split(' · ').length), [4, 4], presentation);
    assert(result.every(row => !row.includes('|') && displayWidth(row) <= 160), presentation);
    assert.equal(result.join('').split('[').length - 1, presentation === 'numeric' ? 0 : indicators.length);
  }
});

test('adaptive fitting retains the inner separator at the numeric stage', () => {
  const ids = ['context-tokens', 'context-used'];
  let display = config(ids, { layout: { mode: 'explicit', rows: [ids] } });
  display = setField(display, 'presentation', 'adaptive', 'main', 'context-used');
  const input = { context_window: { total_input_tokens: 50000, context_window_size: 200000, used_percentage: 25 } };
  const expected = 'Context 50K / 200K · 25% used';
  const trace = new RenderTrace(display);
  trace.begin('main', 'main');
  assert.equal(rendered(input, display, { trace }, displayWidth(expected)), expected);
  const fit = trace.layouts('main', 'context-used')[0]!;
  assert.equal(fit.outcome, 'visible');
  assert(fit.style_reasons?.some(reason => reason.code === 'adaptive_numeric'));
});
