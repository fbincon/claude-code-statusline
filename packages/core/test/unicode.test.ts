import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { graphemes, displayWidth, clip } from '../src/unicode/index.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
test('tests.rendering.test_graphemes.GraphemeTests.test_every_official_unicode_18_boundary', () => {
  const lines = readFileSync(join(root, 'tools/unicode/GraphemeBreakTest.txt'), 'utf8').split('\n');
  for (const line of lines) {
    const raw = line.split('#')[0]!.trim(); if (!raw) continue;
    const expected = raw.split('÷').map(group => group.trim().split(/\s+/u).filter(token => token && token !== '×').map(token => String.fromCodePoint(parseInt(token, 16))).join('')).filter(Boolean);
    assert.deepEqual(graphemes(expected.join('')), expected, line);
  }
});
test('tests.rendering.test_graphemes.GraphemeTests.test_shared_widths_and_clipping_budgets', () => {
  const cases = JSON.parse(readFileSync(join(root, 'tests/fixtures/graphemes.json'), 'utf8')).cases;
  for (const fixture of cases) {
    assert.deepEqual(graphemes(fixture.text), fixture.clusters); assert.equal(displayWidth(fixture.text), fixture.width);
    for (let width = 0; width < fixture.width + 2; width++) {
      const output = clip(fixture.text, width, '…'); assert.ok(displayWidth(output) <= width);
      const content = output.endsWith('…') && output !== fixture.text ? output.slice(0, -1) : output;
      assert.equal(fixture.clusters.slice(0, graphemes(content).length).join(''), content);
    }
  }
});
test('tests.rendering.test_graphemes.GraphemeTests.test_long_combining_cluster_is_never_sliced', () => {
  const cluster = 'e' + '\u0301'.repeat(4096);
  assert.equal(clip(cluster + 'X', 1, ''), cluster); assert.equal(displayWidth(cluster), 1);
});

test('repeated widths survive cache turnover and returned graphemes remain independent', () => {
  const label = '设置 e\u0301 👩🏽‍💻';
  const expected = ['设', '置', ' ', 'e\u0301', ' ', '👩🏽‍💻'];
  assert.equal(displayWidth(label), 9);
  const clusters = graphemes(label);
  clusters.splice(0, clusters.length, 'overwritten');
  assert.deepEqual(graphemes(label), expected);
  for (let offset = 0; offset < 700; offset++) {
    const cluster = String.fromCodePoint(0x4e00 + offset) + '\u0301';
    assert.equal(displayWidth(cluster + 'X'), 3);
  }
  assert.equal(displayWidth(label), 9);
  assert.deepEqual(graphemes(label), expected);
  const long = '文'.repeat(200);
  assert.equal(displayWidth(long + 'X'), 401);
  assert.equal(displayWidth(long + '尾'), 402);
  assert.equal(displayWidth('\u0301'), 0);
  assert.equal(displayWidth('\u0301'), 0);
});

test('clipping printable text allows suffixes with terminal widths other than one', () => {
  assert.equal(clip('abcd', 3, '界'), 'a界');
  assert.equal(clip('abcd', 1, '界'), 'a');
  assert.equal(clip('abcd', 2, '\u0301'), 'ab\u0301');
  assert.equal(clip('abcd', 2, ''), 'ab');
});

test('uncached and cached Unicode clips agree at the full width and suffix boundaries', () => {
  for (const text of ['界e\u0301🦊', '界e\u0301🦊'.repeat(100)]) {
    const width = 5 * (text.length > 128 ? 100 : 1);
    for (let run = 0; run < 2; run++) {
      assert.equal(clip(text, 4, '中文'), '中文');
      assert.equal(clip(text, 3, ''), '界e\u0301');
      assert.equal(clip(text, 2, '...'), '界');
      assert.equal(clip(text, width, '...'), text);
      assert.equal(clip(text, width - 1), text.slice(0, -2) + '…');
    }
  }
});
