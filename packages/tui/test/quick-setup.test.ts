import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, plain } from './fixtures.js';
import { QUICK_ORDER, receivePreset, type QuickSetup } from '@fbincon/statusline-core/editor/quick-setup';
import { applyPreset } from '@fbincon/statusline-core/config/presets';
import { performProfileAction } from '@fbincon/statusline-core/editor/profile-manager';
import { Session, type Backend } from '../src/session.js';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { SetupState } from '@fbincon/statusline-core/editor/setup';
import { setupFrame } from '../src/setup.js';
import { editorPreview } from '@fbincon/statusline-core/editor/preview-view';
import type { Draft } from '@fbincon/statusline-core/contracts/ui';
import { ansiFrame, frame } from '../src/drawing.js';
import { dimensions } from '../src/layout.js';
import { paint } from '../src/theme.js';

function loadCandidate(quick: QuickSetup): void {
  receivePreset(quick, {
    display: applyPreset(quick.base.display, quick.preset, () => 'new'),
    host: quick.base.host,
  });
}

test('Settings and the rebound shortcut open the same browser and keep Save inactive until review', async () => {
  const state = fixture(), editor = state.editor;
  editor.shortcuts.snapshot.bindings = { save: 'Z', 'quick-setup': 'B' };
  const sample = state.preview!;
  const calls: string[] = [];
  const session = new Session(state, { request(operation: string) {
    calls.push(operation);
    if (operation === 'preset') return { draft: editor.draft };
    if (operation === 'preview') return sample;
    throw new Error('Unexpected ' + operation);
  } } as Backend);
  editor.page = 'settings';
  editor.setting = 'quick-setup';
  const settings = state.rows().map(row => row.key);
  assert.equal(settings[settings.indexOf('quick-setup') + 1], 'profiles');
  assert(!settings.some(key => key === 'preset-select' || key === 'preset-apply'));
  assert(plain(state, 64, 18).some(row => row.includes(t('settings.quick-setup', 'en')) && row.includes('Enter/B')));
  await session.key({ key: 'return' }, 64, 18);
  assert.equal(editor.quick?.step, 'scenario');
  assert.equal(editor.quick?.load, 'ready');
  assert.equal(editor.quick?.preset, QUICK_ORDER[0]);
  assert(plain(state, 64, 18).join('\n').includes(t('presets.' + QUICK_ORDER[0], 'en')));
  assert.equal(await session.key({ key: 'z' }), null);
  assert.equal(editor.quick?.step, 'scenario');
  await session.key({ key: 'escape' });
  assert.equal(editor.quick, null);
  await session.key({ key: 'b' });
  assert.equal((editor.quick as QuickSetup | null)?.preset, QUICK_ORDER[0]);
  assert.equal(calls.filter(op => op === 'preset').length, 2);
  assert(!calls.includes('apply'));
  assert.equal(editor.history.undo.length, 0);
});

test('the highlighted scheme previews immediately and compares against the frozen opening draft', () => {
  const state = fixture(), editor = state.editor;
  const base = structuredClone(editor.draft);
  state.key({ key: 'p', ctrl: true });
  state.key({ key: 'down' });
  const wizard = editor.quick!;
  assert.equal(editorPreview(editor, 72).subject, 'preset');
  assert.equal(wizard.load, 'pending');
  assert(plain(state, 64, 18).some(row => row.includes(t('quick.wait', 'en'))));
  assert(!plain(state, 64, 18).some(row => row.includes('中文')));
  state.key({ key: 'tab' });
  assert.equal(editorPreview(editor, 72).scope, 'subagent');
  loadCandidate(wizard);
  assert.equal(wizard.step, 'scenario');
  assert.equal(editorPreview(editor, 72).draft.display.theme, 'ocean');
  assert.equal(editorPreview(editor, 72).subject, 'preset');
  assert(plain(state, 64, 18).join('\n').includes(t('presets.' + wizard.preset, 'en')));
  state.key({ key: 'C' });
  assert.equal(editorPreview(editor, 72).subject, 'opening-draft');
  assert.deepEqual(editorPreview(editor, 72).draft, base);
  state.key({ key: 'return' });
  assert.equal(editorPreview(editor, 72).draft, wizard.candidate);
  assert.equal(wizard.step, 'scenario');
  state.key({ key: 'escape' });
  assert.deepEqual(editor.draft, base);
});

test('reviewing an identical candidate preserves history and points a dirty draft to its actual save key', async () => {
  const state = fixture(), editor = state.editor;
  editor.page = 'settings'; editor.setting = 'quick-setup';
  editor.shortcuts.snapshot.bindings = { save: 'Z' };
  const calls: string[] = [];
  const sample = state.preview!;
  const session = new Session(state, { request(operation: string) {
    calls.push(operation);
    return operation === 'preset' ? { draft: structuredClone(editor.draft) } : sample;
  } } as Backend);
  const accept = async () => {
    await session.key({ key: 'return' });
    await session.key({ key: 'return' });
    await session.key({ key: 'return' });
    assert.equal(editor.quick, null);
  };
  await accept();
  assert.equal(state.localized.message?.key, 'preset.same');
  assert.equal(editor.history.undo.length, 0);
  const dirty = structuredClone(editor.draft);
  dirty.host.padding = 6;
  editor.setting = 'padding';
  await session.key({ key: 'return' });
  await session.key({ key: 'u', ctrl: true });
  await session.key({ key: '6', text: true });
  await session.key({ key: 'return' });
  assert.deepEqual(editor.draft, dirty);
  editor.setting = 'quick-setup';
  await accept();
  assert.equal(state.localized.message?.key, 'preset.same_pending');
  assert.equal(state.localized.message?.params.save, 'Z');
  assert.equal(editor.history.undo.length, 1);
  assert.deepEqual(editor.draft, dirty);
  assert(!calls.includes('apply'));
});

test('quick setup cancels without changing dirty drafts and only accepts at the final step', () => {
  const state = fixture(), e = state.editor, draft = structuredClone(e.draft);
  draft.display.use_colors = false;
  e.commitDraft(draft);
  const original = structuredClone({ draft: e.draft, history: e.history });
  state.key({ key: 'p', ctrl: true });
  loadCandidate(e.quick!);
  state.key({ key: 'a' });
  state.key({ key: 'right' });
  state.key({ key: 'escape' });
  assert.equal(e.quick, null);
  assert.deepEqual({ draft: e.draft, history: e.history }, original);
  state.key({ key: 'p', ctrl: true });
  state.key({ key: 'return' });
  const wizard = e.quick as QuickSetup | null;
  assert(wizard);
  assert.equal(wizard.step, 'scenario');
  loadCandidate(wizard);
  assert.equal(wizard.step, 'review');
  assert(plain(state).some(row => row.includes(t('quick.fine_tune', 'en'))));
  assert.equal(state.key({ key: 'return' }), null);
  assert.equal(e.quick, null);
  assert.equal(e.draft.display.layout.mode, 'explicit');
  assert.equal(e.baseline.draft.display.layout.mode, 'auto');
  assert.notEqual(e.draft.display.theme, original.draft.display.theme);
  assert.equal(e.history.undo.length, original.history.undo.length + 1);
  state.key({ key: 'z', ctrl: true });
  assert.deepEqual(e.draft, original.draft);
});

test('Quick setup sends the same inspected candidate to an independent naming form', async () => {
  const state = fixture(), e = state.editor, draft = structuredClone(e.draft);
  draft.display.use_colors = false;
  e.commitDraft(draft);
  const original = structuredClone({ draft: e.draft, history: e.history });
  for (const [key, ctrl] of [['p', true], ['down', false], ['down', false]] as const) state.key({ key, ctrl });
  loadCandidate(e.quick!);
  const candidate = structuredClone(editorPreview(e, 72).draft.display);
  for (const key of ['return', 'down', 'down']) state.key({ key });
  assert.equal(state.key({ key: 'return' }), 'profiles');
  await performProfileAction(e, { request: async operation => {
    assert.equal(operation, 'profiles_read');
    return { version: 1, revision: '1'.repeat(64), profiles: [], bindings: [] } as never;
  } });
  assert.equal(e.profiles!.page, 'form');
  assert.equal(e.profiles!.candidate!.theme, 'light');
  assert.deepEqual(e.profiles!.candidate, candidate);
  state.key({ key: 'escape' });
  state.key({ key: 'escape' });
  assert.deepEqual({ draft: e.draft, history: e.history }, original);
});

test('the browse and appearance controls remain available at 64×18', () => {
  for (const language of ['en', 'zh-CN', 'de'] as const) {
    const state = fixture(language), e = state.editor;
    const key = (key: string, ctrl = false) => state.key({ key, ctrl }, 64, 18);
    assert(plain(state, 64, 18).at(-2)!.includes('Ctrl+P'));
    key('p', true);
    const quick = e.quick!;
    loadCandidate(quick);
    const screen = () => plain(state, 64, 18);
    assert(screen().some(row => row.includes(t('presets.' + quick.preset, language))));
    assert(!screen().some(row => row.includes(t('ui.drawing.main', language))));
    const footer = frame(state, 64, 18).rows.slice(-2);
    assert(footer[0]!.some(span => span.bold && span.text === 'A'));
    assert(footer[1]!.some(span => span.bold && span.text === 'C'));
    assert(screen().some(row => row.includes('PgUp/PgDn ' + t('ui.hints.scroll', language))));
    key('a');
    assert.equal(quick.step, 'appearance');
    key('end');
    assert(screen().some(row => row.includes(t('quick.back', language))));
    key('end'); key('return');
    assert.equal(quick.step, 'scenario');
    key('return');
    assert.equal(quick.step, 'review');
    key('escape'); assert.equal(e.modified, false);
    assert(screen().some(row => row.includes(t('ui.drawing.main', language))));
  }
});

test('wide previews show both ranges and use renderer colors, while a narrow preview keeps the chosen range', () => {
  const state = fixture(), e = state.editor;
  state.key({ key: 'p', ctrl: true });
  loadCandidate(e.quick!);
  const color = { kind: 'rgb' as const, value: '#164e63' };
  state.preview = { sample: true, main: [[{ ...paint('Main result'), background: color }]], subagents: [[paint('Agent result')]] };
  const wide = frame(state, 120, 24);
  assert(wide.rows.flat().some(span => span.text.includes('Main result') && span.background === color));
  assert(wide.rows.flat().some(span => span.text.includes('Agent result')));
  const palette = t('values.' + e.quick!.candidate.display.palette, 'en');
  assert(plain(state, 120, 24).some(row => row.includes(t('native.preview.palette', 'en', { palette }))));
  assert(/\x1b\[48;5;\d+m/u.test(ansiFrame(wide, 256)));
  assert(!/\x1b\[48;5;\d+m/u.test(ansiFrame(wide, 0)));
  assert(!plain(state, 64, 18).some(row => row.includes('Agent result')));
  state.key({ key: 'tab' }, 64, 18);
  assert(plain(state, 64, 18).some(row => row.includes('Agent result')));
  assert(!plain(state, 64, 18).some(row => row.includes('Main result')));
});

test('Quick Appearance previews a new icon style at 64×18 and applies it as one undoable edit', async () => {
  const state = fixture(), e = state.editor;
  const opening = structuredClone(e.draft);
  const scheme: Draft = { ...opening, display: applyPreset(opening.display, 'powerline-daily', () => 'new') };
  scheme.display.formatting.icons = 'off';
  scheme.display.instances[0]!.options.icon = '✦';
  const shown: { draft: Draft; width: number }[] = [];
  const session = new Session(state, { request(operation: string, payload: { draft: Draft; width: number; preset?: string }) {
    if (operation === 'preset') return { draft: structuredClone(payload.preset === 'powerline-daily' ? scheme : opening) };
    if (operation === 'preview') {
      shown.push(payload);
      const models = payload.draft.display.formatting.icons === 'featured' ? '✦ Model | 📂 Directory' : 'Opening model';
      return { sample: true, main: [[paint(models)]], subagents: [] };
    }
    throw new Error('Unexpected ' + operation);
  } } as Backend);
  const key = (key: string, ctrl = false) => session.key({ key, ctrl }, 64, 18);
  const screen = () => plain(state, 64, 18).join('\n');
  await key('p', true);
  for (const name of ['down', 'a', 'end', 'up', 'up']) await key(name);
  assert(screen().includes(t('fields.global.formatting.icons.label', 'en')));
  await key('right');
  const inspected = structuredClone(e.quick!.candidate);
  assert.deepEqual(inspected, { ...scheme, display: { ...scheme.display,
    formatting: { ...scheme.display.formatting, icons: 'featured' } } });
  assert.deepEqual(shown.at(-1)!.draft, inspected);
  assert.equal(shown.at(-1)!.width, dimensions(64, 18, true).preview.innerWidth);
  assert(screen().includes('✦ Model | 📂 Directory'));
  assert.deepEqual(e.draft, opening);
  assert.equal(e.history.undo.length, 0);

  await key('backspace');
  await key('c');
  assert(screen().includes('Opening model'));
  assert.deepEqual(shown.at(-1)!.draft, opening);
  await key('return');
  await key('return');
  await key('return');
  assert.equal(e.quick, null);
  assert.deepEqual(e.draft, inspected);
  assert.equal(e.history.undo.length, 1);
  await key('z', true);
  assert.deepEqual(e.draft, opening);
});

test('saving from review writes the inspected candidate to the reviewed target and reports the target on success', async () => {
  const state = fixture(), e = state.editor;
  const target = { kind: 'profile', id: 'scheme-1' } as const;
  e.baseline.configuration = {
    target, profile_id: target.id, profile_name: 'Review target', project_root: null,
    reason: 'explicit-profile', shared_projects: ['/work/alpha', '/work/beta'],
  };
  const sample = state.preview!, revision = e.baseline.revision;
  const submissions: unknown[] = [];
  const session = new Session(state, { request(operation: string, payload: { draft: Draft; expected_revision?: string }) {
    if (operation === 'preset') return { draft: { ...payload.draft, display: applyPreset(payload.draft.display, 'daily-development', () => 'new') } };
    if (operation === 'preview') return sample;
    if (operation === 'apply') {
      submissions.push(payload);
      return { ...e.baseline, draft: payload.draft, changed: true, backup_dir: null };
    }
    throw new Error('Unexpected ' + operation);
  } } as Backend);
  await session.key({ key: 'p', ctrl: true });
  const shown = structuredClone(editorPreview(e, 72).draft);
  await session.key({ key: 'return' });
  await session.key({ key: 'down' });
  assert.equal(await session.key({ key: 'return' }), 'save');
  assert.deepEqual(submissions, []);
  const result = await session.save();
  assert.deepEqual(submissions, [{ draft: shown, expected_revision: revision, target }]);
  assert.equal(result.outcome, 'updated');
  assert.match(result.message, /Review target/u);
  assert.equal(e.modified, false);
});

test('first setup review leads with the available save action and the integration blocker', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const sample = fixture(language), draft = sample.editor.draft;
    const state = new SetupState({
      checks: [{ level: 'WARN', message: 'Host detected 2.1.204' }], resources: ['/sample/settings.json'],
      notes: [], draft, hasDisplay: true, connection: 'absent', canSave: true, canIntegrate: false,
    }, language);
    const adapter = { preset: () => draft, preview: () => sample.preview!, language: () => {},
      review: () => Array.from({ length: 24 }, (_, index) => 'Change ' + (index + 1)) };
    state.key('return'); state.key('return');
    const screen = () => setupFrame(state, adapter, 64, 18, 0);
    assert(screen().includes('> ' + t('setup.save', language)));
    assert(screen().includes('Host detected 2.1.204'));
    assert(!screen().includes('/sample/settings.json'));
    assert.equal(state.key('return'), 'save');
  }
});

test('setup wraps a replacement preview at the drawable width of an oversized terminal', () => {
  const sample = fixture(), draft = sample.editor.draft;
  const preview = 'Preview ' + '/long-entry'.repeat(38) + ' install --force --dry-run --config-dir "/target/' + 'folder/'.repeat(20) + 'END-CONFIG"';
  const state = new SetupState({
    checks: [{ level: 'ERROR', message: preview }], resources: [], notes: [], draft,
    hasDisplay: true, connection: 'foreign', canSave: true, canIntegrate: false,
  }, 'en');
  state.phase = 'review';
  const adapter = { preset: () => draft, preview: () => sample.preview!, language: () => {}, review: () => [] };
  const screen = setupFrame(state, adapter, 850, 35, 0);
  assert.equal(screen, setupFrame(state, adapter, 500, 35, 0));
  assert(screen.includes('END-CONFIG"'));
});

test('setup identifies the display baseline and Claude connection with the immediate language key at 64×18', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const sample = fixture(language), draft = sample.editor.draft;
    for (const [hasDisplay, connection] of [[false, 'absent'], [true, 'absent'], [true, 'owned'], [true, 'foreign']] as const) {
      const setup = new SetupState({ checks: [], resources: [], notes: [], draft, hasDisplay, connection,
        canSave: true, canIntegrate: connection !== 'foreign' }, language);
      const adapter = { preset: () => draft, preview: () => sample.preview!, language: () => {}, review: () => [] };
      const screen = () => setupFrame(setup, adapter, 64, 18, 0);
      assert(screen().includes(t('setup.display_state.' + (hasDisplay ? 'existing' : 'default'), language)));
      assert(screen().includes(t('setup.connection.' + connection, language)));
      setup.key('return');
      assert(screen().includes(t(hasDisplay ? 'setup.keep' : 'setup.keep_defaults', language)));
      setup.key('end');
      assert.equal(setup.key('return'), 'preset');
      setup.receive(draft);
      assert(screen().includes(t('setup.change_language', language)));
      assert.equal(setup.key('l'), 'language');
    }
  }
});

test('first setup shows the highlighted scheme, recovery and opening draft as distinct samples', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const sample = fixture(language), draft = sample.editor.draft;
    const state = new SetupState({
      checks: [], resources: [], notes: [], draft, hasDisplay: false, initialIcons: 'featured', connection: 'absent', canSave: true, canIntegrate: true,
    }, language);
    const displayed: (typeof draft)[] = [];
    const adapter = {
      preset: (base: typeof draft, id: string) => ({ ...base, display: applyPreset(base.display, id, () => 'unused') }),
      preview: (value: typeof draft) => { displayed.push(value); return sample.preview!; },
      language: () => {}, review: () => [],
    };
    const screen = () => setupFrame(state, adapter, 64, 18, 0);
    const load = () => state.receive(adapter.preset(state.quick!.base, state.quick!.preset));
    state.key('return');
    assert.equal(state.key('return'), 'preset');
    assert(screen().includes(t('quick.wait', language)));
    assert.equal(displayed.length, 0);
    state.presetFailed();
    assert(screen().includes(t('quick.failed', language)));
    assert.equal(displayed.length, 0);
    assert.equal(state.key('return'), 'preset');
    load();
    assert(screen().includes(t('preview.subject.preset', language)));
    assert.equal(displayed.at(-1), state.quick!.candidate);
    assert.equal(displayed.at(-1)!.display.formatting.icons, 'featured');
    assert.equal(state.key('down'), 'preset');
    load();
    const selected = state.quick!.candidate;
    assert.equal(selected.display.formatting.icons, 'featured');
    assert(screen().includes(t('presets.powerline-daily', language)));
    assert.equal(displayed.at(-1), selected);
    state.key('c');
    assert(screen().includes(t('preview.subject.opening-draft', language)));
    assert.deepEqual(displayed.at(-1), draft);
    assert.equal(displayed.at(-1)!.display.formatting.icons, 'legacy');
    state.key('return');
    assert.equal(state.phase, 'quick');
    assert.equal(state.quick!.compare, false);
    assert.equal(state.quick!.candidate, selected);
    state.key('return');
    assert(screen().includes(t('setup.review', language)));
    assert.deepEqual(displayed.at(-1), selected);
    assert.deepEqual(state.choices, ['integrate', 'save', 'cancel']);
  }
});
