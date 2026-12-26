import assert from 'node:assert/strict';
import test from 'node:test';
import { BY_SCOPE, ITEMS } from '../src/config/catalog.js';
import { defaultDisplay } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import type { DescribeResult, ExplainInstance, ReadResult } from '../src/contracts/ui.js';
import { Editor } from '../src/editor/draft.js';
import { compactLayoutField, componentDetailPage, inspectItemKey, openItemInspection } from '../src/editor/component-detail.js';
import { explanationRows, openExplanation } from '../src/editor/explanation.js';
import { guidanceRows } from '../src/editor/guidance.js';
import { itemDetailBullet, itemDetailWindow, wrapItemDetailRows } from '../src/editor/item-detail.js';
import type { PreviewScenario } from '../src/editor/preview-settings.js';
import { shortcutConflict } from '../src/editor/shortcut-map.js';
import { LANGUAGES, messageOrigin, t } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';
import { compactInstanceName } from '../src/editor/instances.js';

test('detail bullets hang at grapheme boundaries and a viewport clamps to real rows', () => {
  const text = '中文 \u0301abc';
  const content = [itemDetailBullet(text)];
  const rows = wrapItemDetailRows(content, 7);
  assert.deepEqual(rows.map(row => row.text), ['• 中文 \u0301', '  abc']);
  assert.ok(wrapItemDetailRows(content, 2).every(row => displayWidth(row.text) <= 2));
  assert.deepEqual(itemDetailWindow(rows, 99, 1, 'up'), { start: 0, rows: [rows[0]], summary: '1–1/2' });
  assert.deepEqual(itemDetailWindow(rows, -99, 1, 'pagedown'), { start: 1, rows: [rows[1]], summary: '2–2/2' });
  assert.deepEqual(itemDetailWindow([], 99, 1, 'end'), { start: 0, rows: [], summary: '0–0/0' });
});

test('source guidance only includes applicable conditions, fields and setup', () => {
  const literal = guidanceRows(BY_SCOPE.main.get('text')!, 'en', 160);
  const headings = literal.filter(row => row.kind === 'heading').map(row => row.text);
  assert.deepEqual(headings, ['Static text', t('guidance.overview'), t('guidance.requirements')]);
  assert.ok(literal.some(row => row.text.includes(t('guidance.sources.configuration'))));
  assert.ok(literal.some(row => row.text.includes(t('guidance.requirements.text'))));

  const spacer = guidanceRows(BY_SCOPE.main.get('spacer')!, 'en', 160);
  assert.ok(spacer.some(row => row.text.includes(t('composition.errors.main_spacer'))));
  const agentSpacer = guidanceRows(BY_SCOPE.subagent.get('spacer')!, 'en', 160);
  assert.ok(agentSpacer.some(row => row.text.includes(t('agent_rows.reason.callback-gap'))));

  const external = guidanceRows(BY_SCOPE.subagent.get('external-value')!, 'en', 160);
  for (const copy of ['sources.json', 'sources.command', 'guidance.requirements.source_binding', 'guidance.requirements.subagent_rows']) {
    assert.ok(external.some(row => row.text.includes(t(copy))), copy);
  }
  assert.ok(external.some(row => row.kind === 'example' && row.text.trim() === 'claude-statusline source list'));

  const github = guidanceRows(BY_SCOPE.main.get('github-ci')!, 'en', 160);
  assert.ok(github.some(row => row.text.includes(t('sources.github'))));
  assert.ok(!github.some(row => row.text.includes(t('guidance.sources.local_state'))));
});

test('main context percentages explain the host window without changing compatibility or subagent guidance', () => {
  const key = 'guidance.main_context_basis';
  for (const language of LANGUAGES) {
    assert.equal(messageOrigin(key, language), language);
    const basis = t(key, language);
    assert.match(basis, /2\.1\.336/u);
    assert.match(basis, /\/context/u);
    for (const [id, field] of [
      ['context-used', 'context_window.used_percentage'],
      ['context-remaining', 'context_window.remaining_percentage'],
    ] as const) {
      const item = BY_SCOPE.main.get(id)!;
      assert.equal(item.minimum_version, null);
      assert.deepEqual(item.sources, [field]);
      const wide = guidanceRows(item, language, 600);
      assert(wide.some(row => row.kind === 'body' && row.text === basis));
      assert(guidanceRows(item, language, 30).every(row => displayWidth(row.text) <= 30));
      const agent = guidanceRows(BY_SCOPE.subagent.get(id)!, language, 600);
      assert(agent.some(row => row.text.includes(t('guidance.requirements.agent_context', language))));
      assert(!agent.some(row => row.text === basis));
    }
  }
});

test('explanation distinguishes an unavailable response and each empty sample state', () => {
  const current: ReadResult = {
    draft: { display: defaultDisplay(), host: { ...DEFAULT_HOST } },
    revision: '0'.repeat(64), installed: true, installation: {}, backend_version: 'test',
    capabilities: { host_version: null, subagent_rows: 'unknown', native_mod: 'unknown', native_mod_loaded: null, data_observation: 'not_observed' },
  };
  const editor = new Editor({ catalog: [...ITEMS] } as DescribeResult, current);
  const { id, type_id } = editor.draft.display.subagents.instances[0]!;
  const view = openExplanation('subagent', id);
  editor.explanation = view;
  const rows = () => explanationRows(editor, 'en', 160);
  const instance: ExplainInstance = { id, type_id, enabled: true, reasons: [], samples: [] };
  const setResult = (scenario: PreviewScenario, instances: ExplainInstance[]) => {
    view.result = { scope: 'subagent', sample: true, actual_availability: 'not_observed', width: 80,
      preview: { sample: true, scenario, main: [], subagents: [] }, instances };
  };
  assert.equal(rows()[2]?.kind, 'example');
  assert.ok(rows().some(row => row.kind === 'note' && row.text === t('explain.loading')));
  setResult('normal', []);
  assert.ok(rows().some(row => row.kind === 'error' && row.text === t('explain.unavailable')));
  for (const [message, scenario, entry] of [
    ['no_sample', 'normal', { ...instance, enabled: false }],
    ['no_sample_scope_disabled', 'normal', { ...instance, reasons: [{ code: 'scope_disabled', origin: 'configuration' }] }],
    ['no_sample_agents', 'no-agents', instance],
    ['no_sample_agents', 'missing', instance],
    ['no_sample_result', 'normal', instance],
  ] satisfies [string, PreviewScenario, ExplainInstance][]) {
    setResult(scenario, [entry]);
    assert.ok(rows().some(row => row.kind === 'body' && row.text === t('explain.' + message)), message);
  }
  view.error = 'Could not load the sample';
  assert.ok(rows().some(row => row.kind === 'error' && row.text === view.error));
  assert.ok(!rows().some(row => row.text === t('explain.no_sample_result')));
  assert.deepEqual(editor.draft, current.draft);
  assert.deepEqual(editor.history.undo, []);
});

test('component details keep their source, draft identity and enablement through scrolling and sample failures', () => {
  const display = defaultDisplay(), seed = display.instances[0]!;
  const name = '共享前缀 👩🏽‍💻 '.repeat(12) + 'Beta';
  display.instances = [
    { ...seed, id: 'thinking', type_id: 'model-with-effort' },
    { ...seed, id: 'i-left', type_id: 'thinking', enabled: true },
    { ...seed, id: 'i-right', type_id: 'thinking', enabled: false, options: { ...seed.options, label: name } },
  ];
  const editor = new Editor({ catalog: [...ITEMS] } as DescribeResult, { draft: { display, host: { ...DEFAULT_HOST } },
    revision: '0'.repeat(64), installed: true, installation: {}, backend_version: 'test' } as ReadResult);
  const before = structuredClone(editor.draft);
  for (const language of ['en', 'zh-CN'] as const) {
    const body = (key?: string) => componentDetailPage(editor, language, 32, 4, key).rows.map(row => row.text);
    editor.detail = { scope: 'main', id: 'i-right' };
    editor.guidanceScroll = 0;
    const guide = body();
    const off = t('values.off', language);
    assert.ok(guide[0]!.includes(t('items.main.thinking.label', language)));
    assert.ok(guide[1]!.includes('#2') && guide[1]!.includes(off));
    assert.deepEqual(body('end').slice(0, 2), guide.slice(0, 2));
    assert.ok(body('end').some(row => row.includes('main:thinking')));
    let namePages = [] as string[];
    while (true) {
      const page = componentDetailPage(editor, language, 32, 4, 'down');
      namePages.push(...page.rows.slice(2).map(row => row.text));
      if (page.start === editor.guidanceScroll) break;
      editor.guidanceScroll = page.start;
    }
    assert.ok(namePages.some(row => row.includes('Beta')));

    editor.guidanceScroll = null;
    editor.explanation = openExplanation('main', 'i-right');
    assert.ok(body()[0]!.includes('#2') && body()[0]!.includes(off));
    assert.ok(body().slice(2).some(row => row.includes(t('explain.loading', language))));
    editor.explanation.error = 'Fixture sample failed';
    assert.ok(body().slice(2).includes('Fixture sample failed'));
    assert.deepEqual(body('end').slice(0, 2), body().slice(0, 2));
    editor.explanation = null;

    editor.openPicker('main');
    editor.detail = { scope: 'main', id: 'thinking' };
    editor.guidanceScroll = 0;
    assert.ok(body()[0]!.includes(t('items.main.thinking.label', language)));
    assert.equal(body()[1], t('component_detail.catalog_status', language, { enabled: 1, count: 2 }));
    editor.detail.id = 'vim-mode';
    assert.equal(body()[1], t('component_detail.not_added', language));
    editor.closePicker();
    editor.detail = null;
    editor.guidanceScroll = null;
  }
  assert.deepEqual(editor.draft, before);
  assert.equal(editor.history.undo.length, 0);

  editor.page = 'layout';
  editor.setting = 'fit:i-right:max_width';
  assert.equal(compactLayoutField(editor, editor.setting, 'en', 16), '#2 Maximum width');
  assert.equal(inspectItemKey(editor), 'Ctrl+E');
  assert.equal(openItemInspection(editor, { key: 'e', ctrl: true }), true);
  assert.equal(editor.itemInspection?.id, 'i-right');
  assert.ok(componentDetailPage(editor, 'en', 160, 12).rows.some(row => row.text ===
    t('component_detail.draft_value', 'en', { value: t('values.inherit') })));
  assert.equal(editor.inDraftView, false);
  assert.equal(displayWidth(compactInstanceName(name, 2, 16)) <= 16, true);
  assert.ok(compactInstanceName(name, 2, 16).endsWith(' (2)'));
  editor.itemInspection = null;
  editor.colors = { kind: 'solid', key: 'item:foreground', scope: 'main', id: 'i-right', cursor: 0,
    candidate: null, generation: editor.mutationGeneration, input: null, editing: null, error: false };
  editor.shortcuts.snapshot.bindings = { 'apply-color': 'Ctrl+E', 'preview-row': '?' };
  assert.equal(inspectItemKey(editor), 'I');
  assert.equal(openItemInspection(editor, { key: 'e', ctrl: true }), false);
  assert.equal(openItemInspection(editor, { key: '?' }), false);
  assert.equal(openItemInspection(editor, { key: 'i' }), true);
  editor.itemInspection = null;
  editor.colors.key = 'item:foreground_gradient';
  editor.colors.kind = 'gradient';
  assert.equal(openItemInspection(editor, { key: 'i' }), true);
  assert.ok(componentDetailPage(editor, 'en', 160, 12).rows.some(row => row.text ===
    t('component_detail.draft_value', 'en', { value: t('values.off') })));

  const bindings = { history: 'Ctrl+E', undo: '?', redo: 'I', 'item-details': 'B' } as const;
  assert.equal(shortcutConflict(bindings), null);
  for (const surface of ['terminal', 'native'] as const) {
    const layout = new Editor(editor.description, editor.baseline, surface);
    layout.page = 'layout';
    layout.setting = editor.setting;
    layout.shortcuts.snapshot.bindings = bindings;
    assert.equal(inspectItemKey(layout), 'Ctrl+U');
    for (const event of [{ key: 'e', ctrl: true }, { key: '?' }, { key: 'i' }])
      assert.equal(openItemInspection(layout, event), false);
    assert.equal(openItemInspection(layout, { key: 'u', ctrl: true }), true);
  }
});
