import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS } from '../src/config/catalog.js';
import { defaultDisplay } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import { applyPreset, COMPLETE_SCHEMES, ROWS } from '../src/config/presets.js';
import { PRESETS, THEME_VALUES, type DescribeResult, type Draft, type ReadResult } from '../src/contracts/ui.js';
import { copyDraft, Editor } from '../src/editor/draft.js';
import { GRADIENT_PRESETS } from '../src/editor/gradients.js';
import { appearanceControls, schemeGradient } from '../src/editor/quick-appearance.js';
import {
  controlQuick, failPreset, openEditorQuick, openQuick, quickAction, quickContext, quickHeading, quickKey,
  quickAdjusts, quickKeys, quickPreviewDraft, quickView, receivePreset, QUICK_GROUPS, QUICK_ORDER, type QuickSetup,
} from '../src/editor/quick-setup.js';
import { LANGUAGES, t } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';

const draft = (): Draft => ({ display: defaultDisplay(), host: { ...DEFAULT_HOST } });
function expand(q: QuickSetup): Draft {
  return { ...q.base, display: applyPreset(q.base.display, q.preset, () => 'second-instance') };
}
function editor(): Editor {
  const current: ReadResult = {
    draft: draft(), revision: '0'.repeat(64), installed: true, installation: {}, backend_version: 'test',
    capabilities: { host_version: null, subagent_rows: 'unknown', native_mod: 'unknown', native_mod_loaded: null, data_observation: 'not_observed' },
  };
  return new Editor({ catalog: [...ITEMS] } as DescribeResult, current);
}

test('the five browsing groups cover the stable preset IDs once and describe the actual layouts', () => {
  assert.equal(QUICK_GROUPS.length, 5);
  assert.equal(QUICK_ORDER.length, 14);
  assert.deepEqual([...QUICK_ORDER].sort(), Object.keys(ROWS).sort());
  assert.deepEqual(QUICK_ORDER.slice(0, 8).sort(), [...COMPLETE_SCHEMES].sort());
  for (const meta of PRESETS) {
    const d = applyPreset(defaultDisplay(), meta.id, () => 'second-instance');
    assert.equal(meta.layout_mode, d.layout.mode, meta.id);
    for (const language of LANGUAGES) {
      for (const key of ['presets.' + meta.id, meta.purpose_key, meta.requirements_key]) {
        assert.notEqual(t(key, language), key, language + ' ' + key);
      }
    }
  }
});

test('each arrow selection owns its request, pending action and preview identity', () => {
  const q = openQuick(draft());
  assert.equal(q.preset, 'daily-development');
  const opening = expand(q);
  quickKey(q, 'return');
  assert.equal(q.step, 'scenario');
  quickKey(q, 'down');
  quickKey(q, 'up');
  receivePreset(q, opening, 0);
  failPreset(q, 1);
  assert.equal(q.load, 'pending');
  assert.equal(q.intent, null);
  failPreset(q, 2);
  assert.equal(quickAction(q), 'quick.retry');
  quickKey(q, 'return');
  assert.equal(q.request, 3);
  quickKey(q, 'c');
  receivePreset(q, expand(q), 3);
  assert.equal(q.step, 'scenario');
  assert.equal(quickPreviewDraft(q), q.base);
  quickKey(q, 'return');
  assert.equal(quickPreviewDraft(q), q.candidate);
  assert.notDeepEqual(q.candidate, q.base);
  quickKey(q, 'right');
  assert.equal(q.preset, 'agent-focus');
  quickKey(q, 'return');
  receivePreset(q, expand(q));
  assert.equal(q.step, 'review');
  quickKey(q, 'backspace');
  assert.equal(q.step, 'scenario');
  assert.equal(q.preset, 'agent-focus');
  quickKey(q, 'left');
  assert.equal(q.preset, 'daily-development');
  quickKey(q, 'end');
  assert.equal(q.preset, 'repeated-metrics');
  quickKey(q, 'home');
  assert.equal(q.selected, 0);
});

test('only manual appearance choices follow an ID change, and resetting uses the new preset', () => {
  const base = draft();
  base.display.subagents.enabled = false;
  base.display.statusline_language = 'ja';
  const original = copyDraft(base), q = openQuick(base, 'powerline-daily');
  quickKey(q, 'a');
  receivePreset(q, expand(q));
  assert.equal(q.step, 'appearance');
  assert.deepEqual(q.candidate.display.powerline.row_background_gradient, GRADIENT_PRESETS.lagoon);
  const firstCandidate = q.candidate;
  quickKey(q, 'left'); quickKey(q, 'left');
  assert.equal(q.candidate.display.theme, 'light');
  assert.notEqual(q.candidate, firstCandidate);
  assert.equal(firstCandidate.display.theme, 'ocean');
  assert.deepEqual(q.candidate.display.powerline.row_background_gradient, GRADIENT_PRESETS.petal);
  quickKey(q, 'down'); quickKey(q, 'return');
  quickKey(q, 'down'); quickKey(q, 'right');
  quickKey(q, 'down'); quickKey(q, 'left');
  assert.equal(q.candidate.display.separator_style, 'compact');
  quickKey(q, 'end'); quickKey(q, 'return');
  quickKey(q, 'right'); quickKey(q, 'down');
  receivePreset(q, expand(q));
  assert.equal(q.preset, 'agent-workbench');
  const d = q.candidate.display;
  assert.deepEqual([d.theme, d.use_colors, d.palette, d.separator_style], ['light', false, 'ansi', 'compact']);
  assert.deepEqual(d.powerline.row_background_gradient, GRADIENT_PRESETS.petal);
  assert.equal(d.subagents.row_limit, 6);
  assert.equal(d.subagents.enabled, false);
  assert.equal(d.statusline_language, 'ja');
  assert.ok(d.groups.some(g => g.id === 'agent-activity'));
  quickKey(q, 'a'); quickKey(q, 'end'); quickKey(q, 'up');
  assert.equal(quickAction(q), 'quick.reset');
  quickKey(q, 'return');
  assert.deepEqual(q.adjustments, {});
  assert.deepEqual(q.candidate, expand(q));
  assert.deepEqual(q.candidate.display.powerline.row_background_gradient, GRADIENT_PRESETS.sage);
  quickKey(q, 'backspace');
  assert.equal(quickKey(q, 'cancel'), 'cancel');
  assert.deepEqual(q.base, original); assert.deepEqual(base, original);
});

test('theme changes keep inherited custom, disabled and absent backgrounds out of automatic matching', () => {
  for (const theme of THEME_VALUES) {
    const stops = schemeGradient(theme);
    assert.ok(stops.length >= 2 && stops.length <= 5);
    assert.ok(stops.every(value => /^#[0-9a-f]{6}$/.test(value)));
    assert.notEqual(schemeGradient(theme), stops);
  }
  for (const inherited of [null, undefined, ['#234567', '#abcdef'], [...GRADIENT_PRESETS.lagoon]]) {
    const base = draft();
    if (inherited !== undefined) base.display.powerline.row_background_gradient = inherited;
    const q = openQuick(base, 'quota-cost');
    receivePreset(q, expand(q));
    quickKey(q, 'a'); quickKey(q, 'left');
    assert.equal(q.candidate.display.theme, 'ocean');
    assert.deepEqual(q.candidate.display.powerline.row_background_gradient, GRADIENT_PRESETS.lagoon);
    quickKey(q, 'backspace'); quickKey(q, 'right');
    receivePreset(q, expand(q));
    assert.equal(q.preset, 'minimal');
    assert.equal(q.candidate.display.theme, 'ocean');
    assert.deepEqual(q.candidate.display.powerline.row_background_gradient, inherited);
    quickKey(q, 'home');
    receivePreset(q, expand(q));
    assert.equal(q.candidate.display.powerline.row_background_gradient, undefined);
  }
});

function openOcean(base = draft()) {
  const q = openQuick(base, 'powerline-daily');
  receivePreset(q, expand(q));
  quickKey(q, 'a');
  for (let i = 0; i < 4; i++) quickKey(q, 'down');
  return q;
}

test('the Powerline action changes only the three advertised fields and remains editable', () => {
  const q = openOcean(), original = copyDraft(q.candidate);
  assert.equal(quickAdjusts(q), false);
  quickKey(q, 'right');
  assert.deepEqual(q.candidate, original);
  quickKey(q, 'return');
  const combined = copyDraft(original);
  combined.display.powerline_glyph = 'powerline';
  combined.display.powerline.color_mode = 'continuous';
  combined.display.powerline.row_background_gradient = null;
  assert.deepEqual(q.candidate, combined);
  quickKey(q, 'return');
  assert.deepEqual(q.candidate, combined);
  assert.deepEqual(q.original, original);
  quickKey(q, 'down');
  assert(quickAdjusts(q));
  quickKey(q, 'left');
  combined.display.powerline_glyph = 'ascii';
  assert.deepEqual(q.candidate, combined);
  quickKey(q, 'down');
  for (const mode of ['restart', 'semantic', 'continuous'] as const) {
    quickKey(q, 'right');
    combined.display.powerline.color_mode = mode;
    assert.deepEqual(q.candidate, combined);
  }
  quickKey(q, 'end'); quickKey(q, 'up'); quickKey(q, 'return');
  assert.deepEqual(q.candidate, original);
});

test('the combination follows built-in schemes without clearing inherited backgrounds or changing factory defaults', () => {
  const base = draft();
  base.display.separator_style = 'powerline';
  base.display.powerline.row_background_gradient = ['#123456', '#abcdef'];
  const q = openOcean(base);
  quickKey(q, 'return');
  quickKey(q, 'home'); quickKey(q, 'right');
  assert.equal(q.candidate.display.powerline.row_background_gradient, null);
  quickKey(q, 'backspace');
  for (const id of ['light-readable', 'minimal', 'quota-cost']) {
    const delta = QUICK_ORDER.indexOf(id) - q.selected;
    for (let i = 0; i < Math.abs(delta); i++) quickKey(q, delta > 0 ? 'down' : 'up');
    assert.equal(q.preset, id);
    receivePreset(q, expand(q));
    const { powerline, powerline_glyph } = q.candidate.display;
    assert.equal(powerline_glyph, 'powerline');
    assert.equal(powerline.color_mode, 'continuous');
    assert.deepEqual(powerline.row_background_gradient, id === 'minimal' ? base.display.powerline.row_background_gradient : null);
  }
  const fresh = openOcean(q.candidate);
  assert.deepEqual(fresh.candidate, openOcean().candidate);
  assert.deepEqual(q.base, base);
});

test('Powerline controls preserve focus as rows change and explain the gradient even at narrow widths', () => {
  for (const language of LANGUAGES) {
    const q = openOcean();
    const viewport = { language, width: 30, height: 3 };
    const rows = () => quickView(q, language, viewport.width, viewport.height);
    const text: string[] = [];
    for (let i = 0; i < 40; i++) {
      const screen = rows();
      assert.equal(screen.filter(line => line.selected).length, 1);
      assert(screen.every(line => displayWidth(line.text) <= viewport.width));
      text.push(screen.at(-1)!.text);
      const before = q.detailScroll;
      quickKey(q, 'pagedown', viewport);
      if (before === q.detailScroll) break;
    }
    for (const key of ['disable_gradient', 'font', 'fallback']) {
      const hint = t('quick.powerline.' + key, language);
      assert(!hint.startsWith('quick.'));
      assert(text.join('').replaceAll(' ', '').includes(hint.replaceAll(' ', '')), language + ' ' + key);
    }
    quickKey(q, 'return');
    assert.equal(q.detailScroll, 0);
    quickKey(q, 'home'); quickKey(q, 'down'); quickKey(q, 'left');
    const menu = () => quickView(q, language, 140, 20).map(r => r.text).join('\n');
    assert(!menu().includes(t('quick.powerline.apply', language)));
    quickKey(q, 'down'); quickKey(q, 'down'); quickKey(q, 'left');
    assert(!menu().includes(t('quick.powerline.glyph', language)));
    quickKey(q, 'end'); quickKey(q, 'up'); quickKey(q, 'return');
    assert.equal(quickAction(q), 'quick.reset');
    assert(menu().includes(t('quick.powerline.apply', language)));
    assert.deepEqual(q.candidate, q.original);
  }
});

test('review consumes the displayed instance IDs, records one edit, and refuses an outdated draft or target', () => {
  const e = editor(), initial = copyDraft(e.draft);
  e.previewOffsets = { 'quick:main': 5, 'quick:subagent': 2, 'editor:main': 1 };
  const q = e.quick = openEditorQuick(e);
  assert.deepEqual(e.previewOffsets, { 'editor:main': 1 });
  controlQuick(e, 'end');
  receivePreset(q, expand(q));
  assert.equal(e.history.undo.length, 0);
  controlQuick(e, 'return');
  assert.equal(controlQuick(e, 'return'), 'accepted');
  assert.equal(e.draft.display.instances[1]?.id, 'second-instance');
  assert.equal(e.history.undo.length, 1);
  assert.ok(e.undo()); assert.deepEqual(e.draft, initial);
  for (const mode of ['stage','save','copy']) {
    const current = e.quick = openEditorQuick(e);
    receivePreset(current, expand(current)); controlQuick(e, 'return');
    if (mode !== 'stage') controlQuick(e, 'down');
    if (mode === 'copy') controlQuick(e, 'down');
    if (mode === 'stage') { assert.ok(e.commitDraft({ ...initial, host: { ...initial.host, padding: 1 } })); assert.ok(e.undo()); }
    else e.baseline.revision = mode;
    assert.equal(controlQuick(e, 'return'), null);
    assert.equal(current.stale, true);
    assert.equal(e.profiles, null);
    assert.deepEqual(e.draft, initial);
    controlQuick(e, 'cancel');
  }
});

test('comparison and appearance keys avoid active preview bindings and review shows target impact', () => {
  const e = editor();
  e.shortcuts.snapshot.bindings = { 'preview-width': 'C' };
  const q = e.quick = openEditorQuick(e);
  receivePreset(q, expand(q));
  assert.notEqual(quickKeys(e).compare, 'C');
  controlQuick(e, quickKeys(e).compare);
  assert.equal(q.compare, true);
  controlQuick(e, 'return');
  controlQuick(e, 'return');
  controlQuick(e, 'down');
  for (const surface of ['native', 'terminal'] as const) {
    const context = quickContext(e, 'en', surface);
    const screen = quickView(q, 'en', 80, 40, { ...context, sharedProjects: ['/one','/two'] }).map(r => r.text).join(' ');
    assert(screen.includes(t('quick.' + (surface === 'native' ? 'save_stay' : 'save_exit'), 'en')));
    assert(screen.includes(t('profiles.user', 'en')));
    assert(screen.includes('/one') && screen.includes('/two'));
    assert(screen.includes(t('review.sections.layout', 'en')));
  }
});

test('a detached draft stages before target choice without claiming the old target or its saved state', () => {
  const e = editor();
  e.retainProfileDraft({ kind: 'deleted', name: 'Previous' });
  const q = e.quick = openEditorQuick(e);
  receivePreset(q, expand(q));
  controlQuick(e, 'return');
  controlQuick(e, 'down');
  const context = quickContext(e, 'en', 'terminal');
  assert.equal(context.saved, null);
  assert.deepEqual(context.sharedProjects, []);
  const screen = quickView(q, 'en', 100, 30, context).map(r => r.text).join('\n');
  assert(screen.includes(t('quick.fine_tune', 'en') + ' → ' + t('quick.choose_target', 'en')));
  assert(screen.includes(t('quick.stage_note', 'en')));
  assert(!screen.includes(t('quick.saved', 'en')));
  assert.equal(controlQuick(e, 'return'), 'save');
  assert.ok(e.undo());
  assert.deepEqual(e.draft, q.base);
  assert.equal(e.profileDecision?.name, 'Previous');
});

test('all languages keep one visible focus and support paging through compact preset descriptions', () => {
  for (const language of LANGUAGES) for (const id of QUICK_ORDER) {
    const q = openQuick(draft(), id);
    receivePreset(q, expand(q));
    const wide = quickView(q, language, 150, 40).map(row => row.text).join('\n');
    assert(!/items\.|gradients\.preset\.|quick\.|presets\./u.test(wide), language + ' ' + id + '\n' + wide);
    if (id === 'light-readable') assert(wide.includes(t('gradients.preset.petal', language)));
    if (language === 'zh-CN') {
      assert(QUICK_GROUPS.every(group => wide.includes(t('quick.group.' + group.id, language))));
      assert(wide.includes(t('review.sections.main', language)));
    }
    const viewport = { language, width: 30, height: 3 };
    const seen: string[] = [];
    for (let press = 0; press < 40; press++) {
      const rows = quickView(q, language, viewport.width, viewport.height);
      assert.equal(rows.length, 3);
      assert.equal(rows.filter(r => r.selected).length, 1);
      assert(rows.every(r => displayWidth(r.text) <= viewport.width && !/quick\.|presets\./u.test(r.text)));
      seen.push(rows.at(-1)!.text);
      const last = q.detailScroll;
      quickKey(q, 'pagedown', viewport);
      if (q.detailScroll === last) break;
    }
    assert(q.detailScroll > 0);
    assert(seen.join('').replaceAll(' ', '').includes(t('quick.requirements.' + id, language).replaceAll(' ', '')));
    const last = q.detailScroll;
    quickKey(q, 'pageup', viewport);
    assert(q.detailScroll < last);
    assert(quickHeading(q, language, 30).includes(t('presets.' + id, language)));
  }
});

test('icon style is independent of separators and stays in the candidate until accepted', () => {
  const e = editor(), opening = e.draft;
  const q = e.quick = openEditorQuick(e);
  const first = expand(q);
  first.display.instances[0]!.options.icon = 'Custom';
  receivePreset(q, first);
  controlQuick(e, 'a');
  assert.deepEqual(appearanceControls(q.preset, q.candidate.display).slice(-3), ['icons', 'reset', 'back']);
  for (const key of ['end', 'up', 'up', 'left']) controlQuick(e, key);
  assert.equal(q.candidate.display.formatting.icons, 'compact');
  assert.equal(q.candidate.display.instances[0]?.options.icon, 'Custom');
  assert.equal(q.candidate.display.separator_style, first.display.separator_style);
  const menu = quickView(q, 'zh-CN', 90, 30).map(row => row.text).join('\n');
  assert(menu.includes(t('icons.mode.compact', 'zh-CN')));
  assert.equal(e.draft, opening);
  assert.equal(e.history.undo.length, 0);

  controlQuick(e, 'backspace');
  controlQuick(e, 'down');
  receivePreset(q, expand(q));
  assert.equal(q.candidate.display.formatting.icons, 'compact');
  assert.deepEqual(appearanceControls(q.preset, q.candidate.display).slice(-3), ['icons', 'reset', 'back']);
  controlQuick(e, 'a');
  for (const key of ['end', 'up', 'return']) controlQuick(e, key);
  assert.equal(q.candidate.display.formatting.icons, q.original!.display.formatting.icons);
  assert.equal(q.adjustments.icons, undefined);
  for (const key of ['up', 'left']) controlQuick(e, key);
  assert.equal(q.candidate.display.formatting.icons, 'compact');
  controlQuick(e, 'backspace');
  controlQuick(e, 'return');
  assert.equal(controlQuick(e, 'return'), 'accepted');
  assert.equal(e.draft.display.formatting.icons, 'compact');
  assert.equal(e.history.undo.length, 1);
  assert(e.undo());
  assert.deepEqual(e.draft, opening);
});
