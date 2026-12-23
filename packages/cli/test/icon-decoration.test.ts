import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FORMATTING } from '@fbincon/statusline-core/config/defaults';
import { defaultItem } from '@fbincon/statusline-core/config/display';
import type { FormattingDraft, SourceView } from '@fbincon/statusline-core/contracts/ui';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import { autoIcon } from '@fbincon/statusline-core/icons';
import { externalPresentation, sampleSource } from '@fbincon/statusline-core/rendering/extensions';
import { adaptiveIndicator, indicator } from '@fbincon/statusline-core/rendering/indicators';
import { strip, styledUnits } from '@fbincon/statusline-core/rendering/layout';
import { decorate, legacyFitting } from '@fbincon/statusline-core/rendering/preferences';
import { env, NOW } from './render-support.js';

const modes = ['featured', 'rich', 'compact'] as const;
function formatting(icons: FormattingDraft['icons']): FormattingDraft {
  return { ...DEFAULT_FORMATTING, icons };
}

test('automatic decoration preserves the styled value and yields to an explicit icon or empty override', () => {
  const item = 'model-with-effort', value = 'claude-opus high';
  const styled = '\x1b[1;31m' + value + '\x1b[0m';
  for (const mode of modes) {
    const fmt = formatting(mode), glyph = autoIcon('main', item, mode), options = defaultItem();
    assert.ok(glyph, mode);
    const inherited = decorate(styled, item, 'main', fmt, options, env.language);
    assert.equal(strip(inherited), glyph + ' ' + value);
    assert.equal(styledUnits(inherited)[0]!.style, styledUnits(styled)[0]!.style);
    assert.equal(decorate(styled, item, 'main', fmt, options, env.language, undefined, false), styled);
    options.icon = '🧠';
    for (const shown of [true, false]) {
      assert.equal(strip(decorate(styled, item, 'main', fmt, options, env.language, undefined, shown)), '🧠 ' + value);
    }
    options.icon = '';
    assert.equal(strip(decorate(styled, item, 'main', fmt, options, env.language)), value);
  }
  assert.equal(decorate('hit 1.2M', 'tokens', 'main', formatting('featured'), defaultItem(), env.language), 'hit 1.2M');
});

test('older icon modes and their state representations are unaffected by the optional decoration switch', () => {
  for (const [mode, model, timer] of [
    ['legacy', 'claude-opus', '✓ 1m 42s'],
    ['unicode', '◆ claude-opus', '∑ 1m 42s'],
    ['ascii', 'M claude-opus', 'ok 1m 42s'],
    ['off', 'claude-opus', '1m 42s'],
  ] as const) {
    const fmt = formatting(mode), options = defaultItem();
    for (const shown of [true, false]) {
      assert.equal(decorate('claude-opus', 'model', 'main', fmt, options, env.language, undefined, shown), model);
      assert.equal(decorate('✓ 1m 42s', 'task-timer', 'main', fmt, options, env.language, undefined, shown), timer);
    }
  }
});

test('the new modes retain main timer and subagent lifecycle information at either width', () => {
  for (const mode of modes) {
    const fmt = formatting(mode);
    for (const [scope, item, value] of [
      ['main', 'task-timer', '⏱ 1m 42s'],
      ['main', 'task-timer', '✓ 1m 42s'],
      ['main', 'task-timer', '■ 1m 42s'],
      ['main', 'task-timer', '✗ 1m 42s'],
      ['main', 'task-timer', '⏳ 2 agents · 1m 42s'],
      ['main', 'task-timer', '? 1m 42s+'],
      ['subagent', 'status', '⏸'],
      ['subagent', 'status', '?'],
      ['subagent', 'status-elapsed', '⏳ 1m 42s'],
    ] as const) {
      for (const shown of [true, false]) {
        assert.equal(decorate(value, item, scope, fmt, defaultItem(), env.language, undefined, shown), value);
      }
    }
    assert.equal(decorate('⏸', 'status', 'subagent', fmt, { ...defaultItem(), label: 'State' }, env.language), '⏸ State');
    assert.equal(decorate('⏸', 'status', 'subagent', fmt, { ...defaultItem(), icon: '' }, env.language), '');
    assert.equal(decorate('✓ 1m 42s', 'task-timer', 'main', fmt, { ...defaultItem(), icon: '+' }, env.language), '+ 1m 42s');
  }
});

test('graphical indicators carry the same values through corresponding adaptive representations', () => {
  const item = 'context-remaining', scope = 'main', fmt = formatting('rich');
  const options = { ...defaultItem(), bar_width: 6 };
  const data = { context_window: { remaining_percentage: 73 } };
  const icon = autoIcon(scope, item, fmt.icons);
  assert.ok(icon);
  const base = adaptiveIndicator(data, item, scope, options, fmt, env.language, NOW / 1000, false);
  const marked = adaptiveIndicator(data, item, scope, options, fmt, env.language, NOW / 1000);
  assert.ok(base && marked);
  assert.equal(marked.text, icon + ' ' + base.text);
  assert.equal(indicator(data, item, scope, options, fmt, env.language, NOW / 1000, false), base.text);
  assert.equal(indicator(data, item, scope, options, fmt, env.language, NOW / 1000), marked.text);
  assert.deepEqual(marked.adaptive, base.adaptive.map(candidate => ({ ...candidate, text: icon + ' ' + candidate.text })));
  assert.match(base.adaptive.at(-1)!.text, /73% left$/u);
});

test('source warnings and link identity survive both representations and explicit icon overrides', () => {
  const node = newInstance('github-pr', []), fmt = formatting('rich');
  const view: SourceView = { ...sampleSource(node), freshness: 'stale' };
  const icon = autoIcon('main', node.type_id, fmt.icons);
  assert.ok(icon);
  const marker = '! [stale] ', value = 'GitHub PR: #42 · APPROVED';
  const target = 'https://github.com/example/project/pull/42';
  assert.deepEqual(externalPresentation(node, view, env, fmt, false), { text: marker + value, target });
  assert.deepEqual(externalPresentation(node, view, env, fmt), { text: marker + icon + ' ' + value, target });
  node.options.icon = 'X';
  assert.deepEqual(externalPresentation(node, view, env, fmt, false), { text: marker + 'X ' + value, target });
  node.options.icon = '';
  assert.deepEqual(externalPresentation(node, view, env, fmt), { text: marker + value, target });
});

test('an instance mode override for automatic icons keeps the existing subagent fit policy', () => {
  for (const icons of modes) {
    assert.equal(legacyFitting([{ ...defaultItem(), formatting: { icons } }]), false);
  }
  assert.equal(legacyFitting([{ ...defaultItem(), formatting: { icons: 'unicode' } }]), true);
  assert.equal(legacyFitting([{ ...defaultItem(), formatting: { icons: 'rich', labels: 'short' } }]), true);
  assert.equal(legacyFitting([{ ...defaultItem(), icon: '' }]), true);
});
