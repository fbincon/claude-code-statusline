import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { EDITOR_FIELDS, FORMAT_CHOICES, PROTOCOL_VERSION, OPERATIONS, SCOPE_LABEL_FIELDS, type PreviewResult } from '@fbincon/statusline-core/contracts/ui';
import { iconModeDifference, regionalLanguageDifference } from '../compare.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../compare.js';
import { inventory } from '../inventory.js';
import { decode } from '@fbincon/statusline-core/json';
import { VERSION } from '@fbincon/statusline-core/release';
import { releaseMetadataDifference } from '../compare.js';
import { runtimeProtocolDifference, runtimeDefaultDifference } from '../compare.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtures } from '../common.js';
import { ITEMS } from '@fbincon/statusline-core/config/catalog';
import { appearanceBaseline } from '../appearance-compatibility.js';
import { LEGACY_DISPLAY_SCHEMA, SCHEMA_VERSION } from '@fbincon/statusline-core/config/display';
import { displayWidth, strip } from '@fbincon/statusline-core/rendering/layout';

test('the frozen display shapes gain default scope label styles only in the current draft', () => {
  const frozen = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8'));
  const draftCase = 'display-v8-read';
  const original = frozen[draftCase].value.effective;
  const draft = appearanceBaseline(draftCase, '/value/effective', original) as Record<string, unknown>;
  assert.equal(draft.schema_version, SCHEMA_VERSION);
  assert.deepEqual(draft.scope_label_style, { text: null, foreground: null, background: null });
  const wrap = (effective: unknown) => ({ [draftCase]: { value: { effective } } });
  assert.deepEqual(compare(wrap(original), wrap(draft)), []);
  assert(compare(wrap(original), wrap({ ...draft, scope_label_style: { ...draft.scope_label_style as object, text: 'different' } })).length);
  assert.equal(appearanceBaseline('unrelated-display', '/value/effective', original), original);

  const encoded = frozen['portable-roundtrip-review-no-save'].value.portable;
  const portable = JSON.parse(appearanceBaseline('portable-roundtrip-review-no-save', '/value/portable', encoded) as string);
  assert.equal(portable.draft.display.schema_version, LEGACY_DISPLAY_SCHEMA);
  assert(!Object.hasOwn(portable.draft.display, 'scope_label_style'));
});

test('the frozen describe projection adds only the ordered scope label fields', () => {
  const original = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8'))['ui-describe'].value.response.result.editor_fields.global;
  const wrap = (global: unknown) => ({ 'ui-describe': { value: { response: { result: { editor_fields: { global } } } } } });
  assert.deepEqual(compare(wrap(original), wrap(EDITOR_FIELDS.global)), []);
  const reordered = EDITOR_FIELDS.global.filter(field => !field.key.startsWith('scope_label_style.'));
  assert(compare(wrap(original), wrap([...reordered, ...SCOPE_LABEL_FIELDS])).length);
  const changed = EDITOR_FIELDS.global.map(field => field.key === 'scope_label_style.text' ? { ...field, maximum: field.maximum + 1 } : field);
  assert(compare(wrap(original), wrap(changed)).length);
});

test('the active agent preview excludes the completed sample without changing styles or other cases', () => {
  const id = 'preview-main-active-agents';
  const original = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8'))[id].value[0] as string;
  const activeOnly = original.replace('Agents 2', 'Agents 1');
  const wrap = (row: string) => ({ [id]: { value: [row] } });
  assert.notEqual(activeOnly, original);
  assert.deepEqual(compare(wrap(original), wrap(activeOnly)), []);
  assert(compare(wrap(original), wrap(activeOnly.replace('242;181;144', '242;181;145'))).length);
  assert.equal(appearanceBaseline('another-case', '/value/0', original), original);
});

test('only the exact narrow Powerline rows restore spacing and the final cap', () => {
  const frozen = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8'));
  for (const [language, effort] of [['en', 'high'], ['zh-cn', '高'], ['zh-hant', '高'], ['ja', '高'], ['ko', '높음']]) {
    for (const main of [true, false]) {
      const id = (main ? 'production-' : 'subagents-') + language + '-40';
      const path = main ? '/value/0' : '/value/0/content';
      const original = frozen[id].value[0];
      const old: string = main ? original : original.content;
      const updated = appearanceBaseline(id, path, old) as string;
      assert.equal(strip(updated), main ? ' claude-ts01 > Copy claude-ts01 \ue0b0       ' : ' ⏱ 1m 18s > 探索 é 👩🏽‍💻 \ue0b0 ts01/' + effort + ' \ue0b0');
      assert(displayWidth(updated) <= 40);
      assert.equal(appearanceBaseline(id, path, old + '!'), old + '!');
      assert.equal(appearanceBaseline(id.replace(/40$/u, '80'), path, old), old);
      assert.equal(appearanceBaseline(id, path.replace('0', '1'), old), old);
      const wrap = (value: string) => ({ [id]: { value: [main ? value : { ...original, content: value }] } });
      assert.deepEqual(compare(wrap(old), wrap(updated)), []);
      assert.ok(compare(wrap(old), wrap(updated.replace('244;245;247', '240;245;247'))).length);
      const end = updated.lastIndexOf('\ue0b0');
      assert.ok(compare(wrap(old), wrap(updated.slice(0, end) + updated.slice(end + 1))).length);
    }
  }
});

test('host coverage comparison permits only the exact catalog changes', () => {
  const old=JSON.parse(readFileSync(join(fixtures,'expected.json'),'utf8'))['ui-describe'].value.response.result.catalog;
  const wrap=(catalog:unknown)=>({'ui-describe':{value:{response:{result:{catalog}}}}});
  assert.deepEqual(compare(wrap(old),wrap(ITEMS)),[]);
  const wrongContext = structuredClone(ITEMS);
  wrongContext.find(item => item.scope === 'main' && item.id === 'context-used')!.sources.push('context_window.remaining_percentage');
  assert.ok(compare(wrap(old), wrap(wrongContext)).length);
  const wrongCost = structuredClone(ITEMS);
  wrongCost.find(item => item.scope === 'main' && item.id === 'session-cost')!.description = 'Billed cost';
  assert.ok(compare(wrap(old), wrap(wrongCost)).length);
  const changed=JSON.parse(JSON.stringify(ITEMS));changed.find((i:any)=>i.id==='worktree').sources=['workspace.wrong_field'];
  assert.ok(compare(wrap(old),wrap(changed)).length);
  changed.find((i:any)=>i.id==='cache-miss-reason').default_enabled=true;
  assert.ok(compare(wrap(old),wrap(changed)).length);
  const wrong=structuredClone(ITEMS);
  wrong.find(i=>i.scope==='subagent'&&i.id==='name')!.sources=['tasks.name','tasks.type','tasks.agentType'];
  assert.ok(compare(wrap(old),wrap(wrong)).length);
  const excluded=structuredClone(ITEMS);
  excluded.find(i=>i.scope==='subagent'&&i.id==='status')!.excludes=['elapsed'];
  assert.ok(compare(wrap(old),wrap(excluded)).length);
  const directory=structuredClone(ITEMS);
  const agentDirectory=directory.find(i=>i.scope==='subagent'&&i.id==='current-dir')!;
  agentDirectory.format_options = [...agentDirectory.format_options, 'unrelated-format'];
  assert.ok(compare(wrap(old),wrap(directory)).length);
});

test('frozen subagent preview admits the marked session effort at its original case and style', () => {
  const caseId = 'preview-subagent-effort';
  const frozen = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8'))[caseId];
  const [configured] = frozen.value as string[];
  const inherited = configured!.replace('high', '~high');
  const before = { [caseId]: frozen };
  const after = { [caseId]: { ...frozen, value: [configured, inherited] } };
  assert.deepEqual(compare(before, after), []);
  assert(compare(before, { [caseId]: { ...frozen, value: [configured, inherited.replace('~high', 'high')] } }).length > 0);
  assert(compare(before, { [caseId]: { ...frozen, value: [configured, inherited.replace('246;226;183', '255;226;183')] } }).length > 0);
  assert(compare({ other: frozen }, { other: after[caseId] }).length > 0);
});

test('frozen editor preview admits only the classic boundaries between subagent semantic groups', () => {
  const caseId = 'ui-preview';
  const original = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8'))[caseId] as { value: { response: { result: PreviewResult } } };
  const updated = structuredClone(original);
  const rows = updated.value.response.result.subagents;
  for (const row of rows) for (const index of [3, 5, 7]) {
    assert.equal(row[index]!.text, ' · ');
    row[index]!.text = ' | ';
  }
  const differences = () => compare({ [caseId]: original }, { [caseId]: updated });
  assert.deepEqual(differences(), []);
  rows[0]![1]!.text = ' | ';
  assert.deepEqual(differences(), ['ui-preview/value/response/result/subagents/0/1/text: value or type differs']);
  rows[0]![1]!.text = ' · ';
  rows[0]![3]!.bold = true;
  assert.deepEqual(differences(), ['ui-preview/value/response/result/subagents/0/3/bold: value or type differs']);
  rows[0]![3]!.bold = false;
  rows[0]![3]!.text = ' / ';
  assert.deepEqual(differences(), ['ui-preview/value/response/result/subagents/0/3/text: value or type differs']);
});

test('approved default-collection difference is bound to one frozen stdout and rejects other changes', () => {
  const before = JSON.parse(readFileSync(join(fixtures, 'expected.json'), 'utf8'))['runtime-null-prompt'].value[0].stdout as string;
  const value = JSON.parse(before);
  Object.assign(value.result, { backend_version: VERSION, native_timing: false, enabled: false, reason: 'runtime_disabled' });
  value.result.metrics['task-active-timer'].reason = 'native_timing_disabled';
  // Preserve the oracle's exact serialization; normalizing JSON would hide unrelated byte changes.
  const after = before.replace('"native_timing": true', '"native_timing": false').replace('"backend_version": "2.0.0"', '"backend_version": ' + JSON.stringify(VERSION))
    .replace('"enabled": true, "fresh": false, "reason": "not_observed"', '"enabled": false, "fresh": false, "reason": "runtime_disabled"')
    .replace('"task-active-timer": {"value": null, "reason": "not_observed"', '"task-active-timer": {"value": null, "reason": "native_timing_disabled"');
  assert.deepEqual(JSON.parse(after), value);
  assert(runtimeDefaultDifference('runtime-null-prompt', '/value/0/stdout', before, after));
  for (const changed of [after.trim(), after.replace('"observed_at_ms": null', '"observed_at_ms": 0'), after.replace('"live_metrics": false', '"live_metrics": true')])
    assert(!runtimeDefaultDifference('runtime-null-prompt', '/value/0/stdout', before, changed));
  assert(!runtimeDefaultDifference('other', '/value/0/stdout', before, after));
  assert(!runtimeDefaultDifference('runtime-null-prompt', '/value/0/stdout', before.trim(), after));
});

test('release metadata exemptions cannot hide unrelated fields, versions or stdout changes', () => {
  assert(releaseMetadataDifference('ui-read', '/value/response/result/backend_version', '2.0.0', VERSION));
  assert(!releaseMetadataDifference('ui-read', '/value/response/result/backend_version', '2.0.0', '9.0.0'));
  assert(!releaseMetadataDifference('other', '/value/response/result/backend_version', '2.0.0', VERSION));
  const before = '{"result":{"backend_version":"2.0.0","accepted":1}}\n';
  const after = before.replace('2.0.0', VERSION);
  assert(releaseMetadataDifference('runtime-v1-dedup-order', '/value/0/stdout', before, after));
  assert(!releaseMetadataDifference('runtime-v1-dedup-order', '/value/0/stdout', before, after.replace('"accepted":1', '"accepted":2')));
  assert(!releaseMetadataDifference('runtime-v1-dedup-order', '/value/0/stdout', before, after.trim()));
});

test('comparison preserves numeric kinds, missing values, order and encoded file bytes', () => {
  assert.deepEqual(compare(decode('{"a":{"x":1,"y":2}}'), decode('{"a":{"y":2,"x":1}}')), []);
  for (const [a, b] of [['1', '1.0'], ['9007199254740993', '9007199254740992'], ['null', '0'], ['[1,2]', '[2,1]'], ['{}', '{"x":null}'], ['"{ \\"x\\": 1}"', '"{\\"x\\":1}"']]) {
    assert.ok(compare({ a: decode(a!) }, { a: decode(b!) }).length);
  }
  assert.ok(compare({ a: 1 }, {}).length);
  assert.ok(compare({}, { a: 1 }).length);
});

test('coverage accounts for every frozen test while unfinished stage cannot pass', () => {
  const state = inventory(); assert.equal(state.total, 516);
  if (state.pending) assert.throws(() => inventory(true), /still pending/);
});

test('broad and stale comparison exemptions are rejected', () => {
  assert.throws(() => compare({}, {}, [{ case: 'anything', path: '/', before_sha256: '0'.repeat(64), after_sha256: '0'.repeat(64), reason: 'ignore' }]));
});
test('the frozen operation-list adaptation accepts exactly the current canonical capabilities',()=>{
  const wrap=(operations:readonly string[])=>({'ui-describe':{value:{response:{result:{operations}}}}});
  const old=['describe','read','preview','apply','import','export','preset','read_ui_preferences','set_ui_language','review_import'];
  assert.deepEqual(compare(wrap(old),wrap(OPERATIONS)),[]);
  assert(compare(wrap(old),wrap([...OPERATIONS,'future-operation'])).length>0);
  assert(compare(wrap(old),wrap(OPERATIONS.filter(operation=>operation!=='source_release'))).length>0);
});

test('regional comparison exceptions are restricted to known protocol and language-choice fields', () => {
  assert(regionalLanguageDifference('ui-read', '/value/response/protocol_version', 11, PROTOCOL_VERSION));
  assert(!regionalLanguageDifference('ui-unknown-case', '/value/response/protocol_version', 11, PROTOCOL_VERSION));
  assert(!regionalLanguageDifference('ui-read', '/value/response/protocol_version', 11, PROTOCOL_VERSION + 1));
  assert(!regionalLanguageDifference('ui-read', '/value/response/result/value', 11, 14));
  const before = ['en', 'zh-CN', 'zh-Hant', 'ja', 'ko'], after = [...LANGUAGES];
  assert(regionalLanguageDifference('ui-describe', '/value/response/result/options/statusline-language/choices', before, after));
  assert(!regionalLanguageDifference('ui-describe', '/value/response/result/options/statusline-language/choices', before, [...after, 'it']));
});

test('runtime v3 changes only the fallback envelope version for malformed frozen requests', () => {
  const before = '{"protocol_version": 2, "error": {"message": "invalid"}}\n';
  const after = before.replace(': 2,', ': 3,');
  assert(runtimeProtocolDifference('runtime-invalid', '/value/0/stdout', before, after));
  assert(!runtimeProtocolDifference('runtime-v2-dedup-order', '/value/0/stdout', before, after));
  assert(!runtimeProtocolDifference('runtime-invalid', '/value/0/stdout', before, after.replace('invalid', 'changed')));
});

test('icon modes extend only the exact frozen describe choice lists', () => {
  const before = ['legacy', 'unicode', 'ascii', 'off'], after = [...FORMAT_CHOICES.icons];
  const path = '/value/response/result/formatting_options/icons';
  assert(iconModeDifference('ui-describe', path, before, after));
  assert(!iconModeDifference('ui-describe', path, before, [...after, 'unknown']));
  assert(!iconModeDifference('ui-describe', path, before.slice(1), after));
  assert(!iconModeDifference('ui-read', path, before, after));
  assert(!iconModeDifference('ui-describe', path.replace('/icons', '/labels'), before, after));
});
