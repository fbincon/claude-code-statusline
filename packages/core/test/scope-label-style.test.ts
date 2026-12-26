import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultDisplay, storageDisplay, validateDisplay } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import { applyPreset, ROWS } from '../src/config/presets.js';
import { exportText, importText } from '../src/config/transfer.js';
import { isDraft } from '../src/editor/backend.js';
import { differences } from '../src/editor/import-differences.js';
import { selectImport } from '../src/editor/import-selection.js';

const inherited = { text: null, foreground: null, background: null };
const style = { text: '主会话 👩🏽‍💻', foreground: '#f6dfc7', background: 'ansi:6' };

test('saved display selects the oldest readable schema and restores inherited defaults on read', () => {
  const base = defaultDisplay();
  assert.deepEqual(base.scope_label_style, inherited);
  for (const [icons, version] of [['legacy', 17], ['featured', 18]] as const) {
    base.formatting.icons = icons;
    const stored = storageDisplay(base);
    assert.equal(stored.schema_version, version);
    assert(!Object.hasOwn(stored, 'scope_label_style'));
    assert.deepEqual(validateDisplay(stored), base);
    for (const key of ['text', 'foreground', 'background'] as const) {
      const customized = { ...base, scope_label_style: { ...inherited, [key]: style[key] } };
      const saved = storageDisplay(customized);
      assert.equal(saved.schema_version, 19);
      assert.deepEqual(validateDisplay(saved), customized);
    }
    const reset = validateDisplay({ ...base, scope_label_style: { ...inherited, text: '　 ' } });
    assert.deepEqual(storageDisplay(reset), stored);
  }
});

test('scope label style validation matches the editor wire and accepts complete Unicode text', () => {
  const host = { ...DEFAULT_HOST };
  const display = defaultDisplay();
  const valid = { ...style, text: '🧭'.repeat(64) };
  const raw = { ...display, scope_label_style: { ...valid, foreground: '#F6DFC7', background: 'ansi:006' } };
  const loaded = validateDisplay(raw);
  assert.deepEqual(loaded.scope_label_style, valid);
  assert.deepEqual(raw.scope_label_style, { ...valid, foreground: '#F6DFC7', background: 'ansi:006' });
  assert(isDraft({ display: loaded, host }));
  assert(isDraft({ display: { ...display, scope_label_style: { ...inherited, text: 'inherit' } }, host }));

  const incomplete = { text: 'Main', foreground: null };
  const extra = { ...style, divider: 'bar' };
  const missing = storageDisplay(display);
  assert.throws(() => validateDisplay({ ...missing, schema_version: 19 }));
  assert.throws(() => validateDisplay({ ...display, schema_version: 18 }), /errors\.scope_label_style\.schema/u);
  for (const scope_label_style of [null, [], incomplete, extra, { ...style, foreground: 'red' }, { ...style, background: 'ansi:256' }]) {
    const invalid = { ...display, scope_label_style };
    assert.throws(() => validateDisplay(invalid));
    assert(!isDraft({ display: invalid, host }));
  }
  for (const text of [undefined, 42, '🧭'.repeat(65), 'A\nB', 'A\u2028B', 'A\u2029B', '\x1b[31m', '\ud800']) {
    const invalid = { ...display, scope_label_style: { ...style, text } };
    assert.throws(() => validateDisplay(invalid), /errors\.scope_label_style\.text/u);
    assert(!isDraft({ display: invalid, host }));
  }
});

test('portable and selective imports preserve scope label style independently of visibility and preset layout', () => {
  const host = { ...DEFAULT_HOST };
  const base = { display: defaultDisplay(), host };
  const changed = { display: { ...base.display, scope_labels: 'off' as const, scope_label_style: style }, host };
  const exported = exportText(changed);
  assert.equal(JSON.parse(exported).draft.display.schema_version, 19);
  assert.deepEqual(importText(exported, base), changed);

  const chosen = selectImport(base, changed, ['scope_label_style']);
  assert.deepEqual(chosen.display.scope_label_style, style);
  assert.equal(chosen.display.scope_labels, base.display.scope_labels);
  assert.deepEqual(selectImport(base, changed, ['main', 'scope_labels']).display.scope_label_style, inherited);
  const changes = differences(base, chosen);
  assert.deepEqual(changes.map(change => change.path.join('.')), [
    'display.scope_label_style.background', 'display.scope_label_style.foreground', 'display.scope_label_style.text',
  ]);
  assert(changes.every(change => change.before === null));

  const fromLegacy = importText(JSON.stringify(storageDisplay(base.display)), changed);
  const restored = selectImport(chosen, fromLegacy, ['scope_label_style']);
  assert.deepEqual(restored, base);
  assert.equal(JSON.parse(exportText(restored)).draft.display.schema_version, 17);
  assert.equal(differences(chosen, restored).length, 3);

  for (const preset of Object.keys(ROWS)) {
    let serial = 0;
    const next = applyPreset(changed.display, preset, () => 'test-' + ++serial);
    assert.deepEqual(next.scope_label_style, style, preset);
  }
});
