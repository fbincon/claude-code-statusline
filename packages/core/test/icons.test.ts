import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS } from '../src/config/catalog.js';
import { defaultDisplay, storageDisplay } from '../src/config/display.js';
import { editItem, setField } from '../src/config/editor-fields.js';
import { EDITOR_FIELDS, FORMAT_CHOICES } from '../src/contracts/ui.js';
import { displayWidth, graphemes } from '../src/unicode/index.js';
import { LANGUAGES, t } from '../src/i18n/messages.js';
import { autoIcon, iconChoices, iconNameKey, isAutoIconMode } from '../src/icons.js';

test('all scoped icon candidates have a name, a single grapheme and the intended cell width', () => {
  const names = new Map<string, string>();
  const dynamic = new Set(['task-timer', 'status', 'status-elapsed']);
  for (const { scope, id } of ITEMS) {
    const choices = iconChoices(scope, id);
    const key = scope + '/' + id;
    if (id === 'text' || id === 'spacer' || dynamic.has(id)) {
      assert.deepEqual(choices, [], key);
      for (const mode of FORMAT_CHOICES.icons) assert.equal(autoIcon(scope, id, mode), null, key);
      continue;
    }
    assert.equal(new Set(choices).size, 3, key);
    assert.deepEqual(choices.map(displayWidth), [2, 2, 1], key);
    for (const glyph of choices) {
      assert.deepEqual(graphemes(glyph), [glyph]);
      const name = iconNameKey(glyph);
      assert(!names.has(name) || names.get(name) === glyph);
      names.set(name, glyph);
    }
    assert.equal(autoIcon(scope, id, 'rich'), choices[0], key);
    assert.equal(autoIcon(scope, id, 'compact'), choices[2], key);
    for (const old of ['legacy', 'unicode', 'ascii', 'off']) assert.equal(autoIcon(scope, id, old), null);
  }
  for (const key of names.keys()) for (const language of LANGUAGES) {
    assert.notEqual(t(key, language), key);
    assert(t(key, language).trim().length > 0);
  }
  for (const id of ['git', 'constructor', '__proto__', '']) assert.deepEqual(iconChoices('subagent', id), []);
});

test('featured choices apply only to the model, directory and branch in each scope', () => {
  for (const scope of ['main', 'subagent'] as const) {
    const chosen = ITEMS.filter(item => item.scope === scope)
      .flatMap(({ id }) => autoIcon(scope, id, 'featured') ? [[id, autoIcon(scope, id, 'featured')]] : []);
    assert.deepEqual(Object.fromEntries(chosen), {
      'model-with-effort': '🤖', model: '🤖', 'current-dir': '📂',
      ...(scope === 'main' ? { git: '🌿', 'git-branch': '🌿' } : {}),
    });
  }
});

test('editor choices and both configuration entry points use the same icon modes', () => {
  const modes = FORMAT_CHOICES.icons;
  assert.deepEqual(EDITOR_FIELDS.global.find(field => field.key === 'formatting.icons')!.choices, modes);
  assert.deepEqual(EDITOR_FIELDS.item.find(field => field.key === 'icons')!.choices, ['inherit', ...modes]);
  assert.deepEqual(modes.filter(isAutoIconMode), ['featured', 'rich', 'compact']);
  for (const mode of modes) {
    const d = setField(defaultDisplay(), 'formatting.icons', mode);
    assert.equal(d.formatting.icons, mode);
    assert(d.instances.every(node => node.options.icon === null));
    const scoped = editItem(defaultDisplay(), 'subagent', 'model-with-effort', 'icons', mode);
    const expected = isAutoIconMode(mode) ? 18 : 17;
    assert.equal(storageDisplay(d).schema_version, expected);
    assert.equal(storageDisplay(scoped).schema_version, expected);
  }
});
