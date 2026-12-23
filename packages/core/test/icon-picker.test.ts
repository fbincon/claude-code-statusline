import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS } from '../src/config/catalog.js';
import { defaultDisplay } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import type { DescribeResult, ReadResult, Scope } from '../src/contracts/ui.js';
import { copyDraft, Editor } from '../src/editor/draft.js';
import { iconPickerAvailable, iconPickerKey, iconPickerView, openIconPicker } from '../src/editor/icon-picker.js';
import { editorPreview } from '../src/editor/preview-view.js';
import { iconChoices, iconNameKey } from '../src/icons.js';
import { t } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';

const TYPE = 'model-with-effort';
const COPY = 'model-copy';

function editor(scope: Scope): Editor {
  const display = defaultDisplay();
  const nodes = scope === 'main' ? display.instances : display.subagents.instances;
  const model = nodes.find(node => node.type_id === TYPE)!;
  nodes.push({ ...model, id: COPY, options: { ...model.options }, enabled: false });
  const current: ReadResult = {
    draft: { display, host: { ...DEFAULT_HOST } }, revision: '0'.repeat(64), installed: true, installation: {}, backend_version: 'test',
    capabilities: { host_version: null, subagent_rows: 'unknown', native_mod: 'unknown', native_mod_loaded: null, data_observation: 'not_observed' },
  };
  const state = new Editor({ catalog: [...ITEMS] } as DescribeResult, current, scope === 'main' ? 'terminal' : 'native');
  state.detail = { scope, id: COPY };
  return state;
}

for (const scope of ['main', 'subagent'] as const) {
  test(`browsing ${scope} icons previews the selected instance without adding history`, () => {
    const state = editor(scope), opening = state.draft;
    const glyph = iconChoices(scope, TYPE)[0]!;
    assert(openIconPicker(state));
    assert.equal(state.inDraftView, false);
    iconPickerKey(state, { key: 'down' }, 5, null);
    iconPickerKey(state, { key: 'w', ctrl: true }, 5, null);
    const preview = editorPreview(state, 90);
    assert.equal(preview.width, 40);
    assert.equal(preview.scope, scope);
    assert.equal(preview.subject, 'candidate');
    const previewNodes = scope === 'main' ? preview.draft.display.instances : preview.draft.display.subagents.instances;
    assert.equal(previewNodes.find(node => node.id === COPY)?.options.icon, glyph);
    assert.equal(previewNodes.find(node => node.id === TYPE)?.options.icon, null);
    assert.equal(state.draft, opening);
    assert.equal(state.modified, false);
    assert.equal(state.history.undo.length, 0);

    const compact = iconPickerView(state, 'zh-CN', 22, 2);
    assert.equal(compact.length, 2);
    assert.match(compact[0]!.text, /\[ \].*\(2\)/u);
    assert.equal(compact.filter(row => row.selected).length, 1);
    assert(compact.every(row => displayWidth(row.text) <= 22));
    assert(compact[1]!.text.includes(glyph + ' ' + t(iconNameKey(glyph), 'zh-CN')));

    iconPickerKey(state, { key: 'g', ctrl: true }, 5, null);
    assert.equal(state.iconPicker, null);
    assert.equal(state.draft, opening);
    assert.equal(state.history.undo.length, 0);

    assert(openIconPicker(state));
    iconPickerKey(state, { key: 'down' }, 5, null);
    iconPickerKey(state, { key: 'return' }, 5, null);
    assert.equal(state.instance(scope, COPY)?.options.icon, glyph);
    assert.equal(state.instance(scope, TYPE)?.options.icon, null);
    const saved = state.baseline.draft.display;
    assert.equal((scope === 'main' ? saved.instances : saved.subagents.instances).find(node => node.id === COPY)?.options.icon, null);
    assert.equal(state.history.undo.length, 1);
    assert(state.undo());
    assert.deepEqual(state.draft, opening);
  });
}

test('icon choices preserve inheritance, explicit hiding, and custom text entry', () => {
  const state = editor('main');
  assert(openIconPicker(state));
  iconPickerKey(state, { key: 'end' }, 5, null);
  assert.equal(iconPickerKey(state, { key: 'return' }, 5, null), 'custom');
  assert.equal(state.iconPicker, null);
  assert.equal(state.history.undo.length, 0);
  assert(openIconPicker(state));
  iconPickerKey(state, { key: 'end' }, 5, null);
  iconPickerKey(state, { key: 'up' }, 5, null);
  iconPickerKey(state, { key: 'return' }, 5, null);
  assert.equal(state.instance('main', COPY)?.options.icon, '');
  assert(openIconPicker(state));
  assert.equal(iconPickerView(state, 'en', 50, 10).find(row => row.selected)?.text, '› ' + t('values.hidden', 'en') + ' ✓');
  iconPickerKey(state, { key: 'home' }, 5, null);
  iconPickerKey(state, { key: 'return' }, 5, null);
  assert.equal(state.instance('main', COPY)?.options.icon, null);
  assert.equal(state.history.undo.length, 2);
  assert(state.undo());
  assert.equal(state.instance('main', COPY)?.options.icon, '');
});

test('icon choices reject an obsolete target revision and skip dynamic status glyphs', () => {
  const state = editor('subagent'), opening = state.draft;
  assert(openIconPicker(state));
  iconPickerKey(state, { key: 'down' }, 5, null);
  state.baseline.revision = 'f'.repeat(64);
  assert.strictEqual(editorPreview(state, 80).draft, opening);
  const result = iconPickerKey(state, { key: 'return' }, 5, null);
  assert(result && result !== 'custom');
  assert.equal(result.key, 'history.stale');
  assert.equal(state.history.undo.length, 0);
  iconPickerKey(state, { key: 'g', ctrl: true }, 5, null);
  state.detail = { scope: 'subagent', id: 'status-elapsed' };
  assert(state.instance('subagent', 'status-elapsed'));
  assert.equal(iconPickerAvailable(state), false);
  assert.equal(openIconPicker(state), false);
});

test('a draft edit makes the open icon candidate stale while saving remains available', () => {
  const state = editor('main');
  assert(openIconPicker(state));
  iconPickerKey(state, { key: 'down' }, 5, null);
  const revised = copyDraft(state.draft);
  revised.display.formatting.labels = 'short';
  assert(state.commitDraft(revised));
  assert.equal(state.saveState, 'idle');
  const result = iconPickerKey(state, { key: 'return' }, 5, null);
  assert(result && result !== 'custom');
  assert.equal(result.key, 'history.stale');
  assert.equal(state.instance('main', COPY)?.options.icon, null);
  assert.equal(state.history.undo.length, 1);
});
