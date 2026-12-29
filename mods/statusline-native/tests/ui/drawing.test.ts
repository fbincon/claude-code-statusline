import { component } from '../fixtures.ts';
import { LANGUAGES, t, text as localizedText } from '../../lib/i18n/index.ts';
import { setMessage } from '../../lib/i18n/messages.ts';
import { expect, test } from 'claude-code/testing';
import type { ClientElements } from 'claude-code';
import { Editor } from '../../lib/editor/draft.ts';
import { formWindow } from '../../lib/editor/navigation.ts';
import { formRows } from '../../lib/client/forms.ts';
import { settingRows } from '../../lib/client/settings.ts';
import { handleKey } from '../../lib/client/keys.ts';
import type { View } from '../../lib/session.ts';
import { draw } from '../../ui/client/draw.ts';
import { clip, contentColumns, displayWidth, headerColumns } from '../../ui/layout.ts';
import { editorLayout, editorShortcuts } from '../../ui/client/help.ts';
import { section } from '../../ui/components/section.ts';
import { shortcutRows, shortcutSpans } from '../../ui/components/shortcuts.ts';
import { description, readResult, sample } from '../fixtures.ts';
import { createReview } from '../../lib/editor/import-review.ts';
import { guidanceRows } from '../../lib/editor/guidance.ts';
import { componentDetailPage } from '../../lib/editor/component-detail.ts';
import { openQuick, receivePreset } from '../../lib/editor/quick-setup.ts';
import { preferences } from '../../lib/preferences.ts';
import type { CatalogItem } from '../../lib/generated-contracts.ts';
import { SEARCH_CATALOG } from '../generated-search-fixtures.ts';

interface Node { type: string; props: any; children: (Node | string)[] }
const elements = Object.fromEntries(['Box', 'Text'].map((type) => [type, (props: any) => ({ type, props, children: props.children ?? [] })])) as unknown as ClientElements;
function view(): View {
  return { editor: new Editor(description(), readResult()), input: null, preview: null,
    preferences: [], preferencesError: '', error: '', previewError: '', previewBusy: false,
    message: '', busy: '', uncertain: false };
}
function text(node: Node | string): string { return typeof node === 'string' ? node : node.children.map(text).join(''); }
function keyedRegion(tree: Node, key: string): Node {
  const region = tree.children.find((child): child is Node => typeof child !== 'string' && child.props.key === key);
  expect(region).toBeDefined();
  return region!;
}
function detailNodes(tree: Node, framed: boolean): Node[] {
  const section = tree.children.find(child => typeof child !== 'string' && child.props.key === 'content-region') as Node;
  const body = section.children[1] as Node;
  return (body.children[Number(framed)] as Node).children as Node[];
}
function render(node: Node): string[] {
  let lines: string[];
  if (node.type === 'Text') lines = text(node).split('\n');
  else if (node.props.flexDirection === 'row' || !node.props.flexDirection) {
    const children = node.children.map((child) => typeof child === 'string' ? [child] : render(child));
    lines = Array.from({ length: Math.max(1, ...children.map((c) => c.length)) }, (_, i) => children.map((c) => c[i] ?? '').join(''));
  } else lines = node.children.flatMap((child) => typeof child === 'string' ? [child] : render(child));
  if (typeof node.props.width === 'number') {
    for (const line of lines) expect(displayWidth(line) <= node.props.width).toBe(true);
    lines = lines.map((line) => line + ' '.repeat(node.props.width - displayWidth(line)));
  }
  if (typeof node.props.height === 'number') {
    expect(lines.length <= node.props.height).toBe(true);
    while (lines.length < node.props.height) lines.push(' '.repeat(node.props.width ?? 0));
  }
  return lines;
}

test('category choices use adjacent pages at the same capacity for drawing and keys', () => {
  const state = view(), data = description(), columns = 40, rows = 14;
  const language = state.language = 'zh-CN';
  const groups = ['model', 'location', 'repository', 'context', 'limits', 'usage', 'session', 'modes', 'activity', 'requests', 'layout', 'extensions'];
  data.catalog.filter(item => item.scope === 'main').forEach((item, index) => { item.group = groups[index % groups.length]!; });
  const e = state.editor = new Editor(data, readResult());
  const key = (key: string, ctrl?: true) => handleKey(state, ctrl ? { key, ctrl } : { key }, columns, rows);
  const selected = () => state.input?.kind === 'category' ? state.input.selected : null;
  key('f', true);
  const { categoryCapacity, framed } = editorLayout(state, columns, rows);
  const categories = e.categories('main');
  const labels = (start: number) => categories.slice(start, start + categoryCapacity).map(group => t('catalog.categories.' + group, language));
  const screenItems = () => detailNodes(draw(elements, state, columns, rows) as unknown as Node, framed)
    .map(text).filter(row => /^(?:› |  )/u.test(row)).map(row => row.slice(2));
  expect(categories.length).toBeGreaterThan(categoryCapacity + 1);
  expect(screenItems()).toEqual(labels(0));
  key('right');
  expect(selected()).toBe(categories[1]);
  expect(screenItems()).toEqual(labels(0));
  key('pagedown');
  expect(selected()).toBe(categories[categoryCapacity + 1]);
  expect(screenItems()).toEqual(labels(categoryCapacity));
  key('pageup');
  expect(selected()).toBe(categories[1]);
  expect(screenItems()).toEqual(labels(0));
  key('end');
  expect(selected()).toBe(categories.at(-1));
  key('return');
  expect(state.input).toBeNull();
  expect(e.listContext('main').category).toBe(categories.at(-1));
});

test('form pagination counts headings from group IDs even when their display labels match', () => {
  const state = view(), data = description(), columns = 120, rows = 34;
  const language = state.language = 'zh-CN';
  data.editor_fields.item!.find(field => field.key === 'priority')!.group = 'item format';
  const e = state.editor = new Editor(data, readResult());
  e.detail = { scope: 'main', id: e.selected.main };
  e.setting = 'item-explain';
  const layout = editorLayout(state, columns, rows);
  const settings = settingRows(state);
  const window = formWindow(settings, e.setting, layout.formHeight);
  const expectedKeys = window.lines.flatMap(row => row.index === null ? [] : ['setting-' + settings[row.index]!.key]);
  const rendered = detailNodes(draw(elements, state, columns, rows) as unknown as Node, layout.framed);
  expect(rendered.flatMap(row => row.props.key?.startsWith('setting-') ? [row.props.key] : [])).toEqual(expectedKeys);
  const heading = '─ ' + t('groups.item-format', language) + ' ';
  expect(rendered.filter(row => text(row).startsWith(heading))).toHaveLength(3);
});

test('Native compact Quick setup, groups and layout show the action for the selected object', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = view(), current = readResult();
    current.draft.display.instances.push(component('current-dir'));
    const e = state.editor = new Editor(description(), current);
    state.language = language;
    const screen = () => render(draw(elements, state, 32, 12) as unknown as Node).join('\n');
    const key = (key: string, ctrl = false) => handleKey(state, ctrl ? { key, ctrl: true } : { key }, 32, 12);
    const quick = e.quick = openQuick(e.draft, 'agent-focus');
    const candidate = structuredClone(e.draft);
    candidate.display.subagents.enabled = false;
    receivePreset(quick, candidate);
    expect(screen()).toContain(t('presets.agent-focus', language));
    expect(screen()).toContain('PgUp/PgDn');
    for (let index = 0; index < 20; index++) key('pagedown');
    const last = screen();
    key('pageup');
    expect(screen() === last).toBe(false);
    key('a');
    expect(quick.step).toBe('appearance');
    key('end'); key('return');
    expect(quick.step).toBe('scenario');
    key('return');
    expect(quick.step).toBe('review');
    key('g', true);

    key('b', true);
    expect(screen()).toContain(t('composition.groups.switch_scope', language));
    key('return');
    expect(e.groupManager!.scope).toBe('subagent');
    expect(e.modified).toBe(false);
    key('end');
    expect(screen()).toContain(t('composition.groups.create', language));
    key('g', true);

    e.page = 'layout';
    const id = e.draft.display.instances[1]!.id;
    e.setting = 'break:' + id;
    key('return');
    expect(screen()).toContain(t('layout.review_title', language));
    expect(screen()).toContain(e.instanceLabel('main', id, language));
    expect(e.draft.display.layout.mode).toBe('auto');
    key('g', true);
    expect(e.changeReview).toBe(null);
    key('return'); key('a');
    expect(e.draft.display.layout.mode).toBe('explicit');
    expect(e.baseline.draft.display.layout.mode).toBe('auto');
    expect(e.history.undo.length).toBe(1);
    e.setting = 'layout.mode';
    key('right');
    expect(screen()).toContain(t('layout.review_auto_title', language));
    key('g', true);
    expect(e.draft.display.layout.mode).toBe('explicit');
  }
});

test('only an unframed preview reuses the frame cells in a 32-column title', () => {
  const heading = t('explain.title', 'en');
  for (const region of ['content-region', 'preview-region'] as const) {
    for (const framed of [false, true]) {
      const [line] = render(section(elements, region, heading, [], 32, 4, framed) as unknown as Node);
      const budget = region === 'preview-region' && !framed ? 29 : 27;
      expect(line).toContain(clip(heading, budget));
      expect(displayWidth(line!)).toBe(32);
    }
  }
});

test('the minimum quick preview keeps scope and cell budget during comparison in every language', () => {
  for (const language of LANGUAGES) {
    const state = view(), e = state.editor = new Editor(description(), readResult());
    state.language = language;
    const quick = e.quick = openQuick(e.draft);
    receivePreset(quick, e.draft);
    handleKey(state, { key: 'c' }, 32, 12);
    expect(quick.compare).toBe(true);
    for (const scope of ['main','subagent'] as const) {
      if (scope === 'subagent') handleKey(state, { key: 'tab' }, 32, 12);
      expect(quick.previewScope).toBe(scope);
      const output = render(draw(elements, state, 32, 12) as unknown as Node);
      const header = output.find(row => row.includes('32c')) ?? '';
      expect(header).toContain(t('preview.scope.' + scope + '.short', language));
      expect(displayWidth(header) <= 32).toBe(true);
    }
  }
});

test('the wide quick preview fits a labelled sample of the other scope when there is space', () => {
  const state = view(), e = state.editor!;
  const quick = e.quick = openQuick(e.draft);
  receivePreset(quick, e.draft);
  state.preview = {
    ...sample('project sample'),
    subagents: sample('agent sample').main,
  } as View['preview'];
  const preview = (columns: number, rows: number) =>
    render(keyedRegion(draw(elements, state, columns, rows) as unknown as Node, 'preview-region')).join('\n');
  expect(preview(120, 32)).toContain(t('preview.scope.subagent', 'en'));
  expect(preview(120, 32)).toContain('project sample');
  expect(preview(120, 32)).toContain('agent sample');
  expect(preview(32, 12)).not.toContain('agent sample');
  handleKey(state, { key: 'tab' }, 32, 12);
  expect(preview(32, 12)).toContain('agent sample');
  state.language = 'zh-CN';
  expect(preview(120, 32)).toContain(t('native.preview.palette', 'zh-CN', { palette: t('values.default', 'zh-CN') }));
});

test('all editor pages fit the viewport and frame titles stay on its top edge', () => {
  for (const [columns, rows] of [[32, 12], [64, 18], [64, 20], [80, 24], [120, 30], [80, 48]]) {
    for (const page of ['main', 'subagents', 'settings', 'layout', 'detail']) {
      const state = view(), e = state.editor!;
      if (page === 'detail') { e.detail = { scope: 'main', id: 'model-with-effort' }; e.setting = 'item:label'; }
      else e.page = page as typeof e.page;
      if (e.page === 'settings' || e.page === 'layout' || e.detail) e.setting = settingRows(state)[0]!.key;
      const tree = draw(elements, state, columns!, rows!) as unknown as Node;
      const lines = render(tree);
      expect(lines).toHaveLength(rows!);
      const geometry = editorLayout(state, columns!, rows!);
      const start = 2 + Number(geometry.showTabs) + Number(!!geometry.retainedTarget);
      expect(lines[start]!.startsWith(geometry.framed ? '╭─' : '─')).toBe(true);
      expect(lines[start + geometry.bodyHeight]).toBe(render(keyedRegion(tree, 'preview-region'))[0]);
      if (geometry.framed) expect(lines[start + 1]!.includes(page === 'main' || page === 'subagents' ? 'Filter:' : 'OPTION')).toBe(true);
    }
  }
});

test('tab labels, numeric keys and both cycling directions put Layout before Settings', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = view();
    state.language = language;
    const pages = ['main', 'subagents', 'layout', 'settings'] as const;
    const expected = (page: typeof pages[number]) => pages.map((id, index) => {
      const label = t('native.tabs.' + id, language);
      return `${index + 1} ${id === page ? '[' + label + ']' : label}`;
    }).join(' · ');
    const expectTabs = (page: typeof pages[number]) => {
      const actual = render(draw(elements, state, 80, 24) as unknown as Node)[1]!.trimEnd();
      if (page === 'settings') expect(actual.startsWith(expected(page) + ' · ')).toBe(true);
      else expect(actual).toBe(expected(page));
    };
    for (const page of pages) {
      expectTabs(page);
      handleKey(state, { key: 'tab' }, 80, 24);
    }
    for (const page of [...pages].reverse()) {
      handleKey(state, { key: 'tab', shift: true }, 80, 24);
      expectTabs(page);
    }
    for (const [index, page] of pages.entries()) {
      handleKey(state, { key: String(index + 1) }, 80, 24);
      expect(state.editor!.page).toBe(page);
      expectTabs(page);
    }
  }
});

test('capacity notice survives a long page title and another notice at minimum size', () => {
  const state = view(), before = JSON.stringify(state.editor!.draft);
  state.editor!.detail = {scope: 'main', id: 'model-with-effort'};
  state.editor!.guidanceScroll = 0;
  state.error = 'Retained save result';
  state.preview = {sample: true, main: [[{text: 'Visible sample', foreground: null, background: null, bold: false}]], subagents: []};
  const lines = render(draw(elements, state, 32, 12, t('native.capacity.reduced', 'en', {columns: 32, rows: 12})) as unknown as Node);
  expect(lines.some(line => line.includes('View limited to 32×12'))).toBe(true);
  expect(lines.some(line => line.includes('Retained save result'))).toBe(true);
  expect(lines.join('\n')).toContain('Visible sample');
  expect(lines[lines.length - 1]!.trim().length > 0).toBe(true);
  expect(JSON.stringify(state.editor!.draft)).toBe(before);
});

test('layout and item forms have contiguous groups and stable field identities', () => {
  const state = view(), e = state.editor!;
  e.draft.display.instances = ['model-with-effort', 'git', 'context-used'].map(id=>component(id));
  e.page = 'layout';
  const rows = formRows(state);
  expect(rows.slice(0, 3).map((r) => r.key)).toEqual(['layout.mode', 'break:git', 'break:context-used']);
  expect(rows.slice(3).map((r) => r.key)).toEqual(e.draft.display.instances.filter(i=>i.enabled).map(i=>i.id).flatMap((id) => ['fit:' + id + ':priority', 'fit:' + id + ':max_width']));
  e.detail = { scope: 'main', id: 'git' };
  expect(formRows(state).slice(-2).map((r) => r.key)).toEqual(['item:priority', 'item:max_width']);
  for (const group of new Set(formRows(state).map((r) => r.group))) {
    const indices = formRows(state).flatMap((r, i) => r.group === group ? [i] : []);
    expect(indices[indices.length - 1]! - indices[0]! + 1).toBe(indices.length);
  }
});

test('category picker fits all registered languages and accepts or cancels without changing the draft', () => {
  for (const language of LANGUAGES) for (const [columns, rows] of [[32, 12], [64, 18], [120, 30]]) {
    const state = view(), e = state.editor!;
    state.language = language;
    const before = JSON.stringify(e.draft);
    handleKey(state, {key:'f', ctrl:true}, columns!, rows!);
    expect(state.input?.kind).toBe('category');
    handleKey(state, {key:'end'}, columns!, rows!);
    render(draw(elements, state, columns!, rows!) as unknown as Node);
    handleKey(state, {key:'g', ctrl:true}, columns!, rows!);
    expect(e.category.main).toBe('all');
    handleKey(state, {key:'f', ctrl:true}, columns!, rows!);
    handleKey(state, {key:'end'}, columns!, rows!);
    handleKey(state, {key:'return'}, columns!, rows!);
    expect(e.category.main).toBe('test');
    expect(e.modified).toBe(false);
    expect(JSON.stringify(e.draft)).toBe(before);
    expect(e.move('main', 1)).toBe(false);
  }
});

test('static guidance scrolls and returns to the item form without applying changes', () => {
  for (const language of LANGUAGES) for (const [columns, rows] of [[32, 12], [64, 18], [120, 30]] as const) {
    const state = view(), e = state.editor!;
    state.language = language;
    handleKey(state, {key:'e', ctrl:true}, columns, rows);
    expect(e.setting).toBe('item:label');
    handleKey(state, {key:'home'}, columns, rows);
    expect(e.setting).toBe('item-explain');
    handleKey(state, {key:'down'}, columns, rows);
    expect(e.setting).toBe('item-guidance');
    handleKey(state, {key:'return'}, columns, rows);
    expect(e.guidanceScroll).toBe(0);
    const layout = editorLayout(state, columns, rows);
    const capacity = Math.max(1, layout.bodyRows - 1);
    const detailRows = guidanceRows(e.detailItem!, language, contentColumns(columns, rows));
    const firstPage = draw(elements, state, columns, rows) as unknown as Node;
    render(firstPage);
    if (columns === 120) {
      const body = detailNodes(firstPage, layout.framed);
      const heading = body.find(row => text(row) === t('guidance.overview', language))!;
      const scope = body.find(row => text(row).trim() === t('guidance.scope', language, { value: t('guidance.scopes.main', language) }))!;
      expect(heading.props.bold).toBe(true);
      expect(heading.props.color).toBe('suggestion');
      expect(scope.props.bold).toBe(false);
      expect(scope.props.color).toBe('text');
      expect(heading.props.backgroundColor).toBe(scope.props.backgroundColor);
    }
    handleKey(state, {key:'end'}, columns, rows);
    const end = componentDetailPage(e, language, contentColumns(columns, rows), capacity, 'end').start;
    expect(e.guidanceScroll).toBe(end);
    const lastPage = draw(elements, state, columns, rows) as unknown as Node;
    render(lastPage);
    expect(text(lastPage)).toContain(detailRows.at(-1)!.text);
    handleKey(state, {key:'up', ctrl:true}, columns, rows);
    expect(e.guidanceScroll).toBe(end);
    handleKey(state, {key:'up'}, columns, rows);
    expect(e.guidanceScroll).toBe(Math.max(0, end - 1));
    expect(handleKey(state, {key:'s'}, columns, rows)).toBe(null);
    handleKey(state, {key:'g', ctrl:true}, columns, rows);
    expect(e.guidanceScroll).toBe(null);
    expect(e.detail?.id).toBe('model-with-effort');
    expect(e.setting).toBe('item-guidance');
    expect(e.modified).toBe(false);
  }
});

test('configuration explanation styles its rows and pages by the current pane size', () => {
  const state = view(), e = state.editor!;
  const language = state.language = 'zh-CN';
  const item = e.draft.display.instances[0]!;
  const label = item.options.label = '项目 é 👩🏽‍💻';
  const before = JSON.stringify(e.draft);
  const large = [120, 30] as const, small = [32, 12] as const;
  handleKey(state, {key:'e', ctrl:true}, ...large);
  handleKey(state, {key:'home'}, ...large);
  expect(handleKey(state, {key:'return'}, ...large)).toBe('explain');
  const explanation = e.explanation!;
  const preview = { ...sample('Fixed draft preview'), sample: true as const, scenario: 'normal' };
  state.preview = preview;
  explanation.result = { sample: true, scope: 'main', width: 118, actual_availability: 'not_observed', preview, instances: [{
    id: item.id, type_id: item.type_id, enabled: true,
    reasons: [{ code:'configured_on', origin:'configuration' }, { code:'actual_not_observed', origin:'unknown' }],
    samples: [{ row_id:'main', outcome:'sample_visible', truncated:false }],
  }] };

  const tree = draw(elements, state, ...large) as unknown as Node;
  const rendered = render(tree);
  const body = detailNodes(tree, true);
  const heading = body.find(row => text(row) === t('explain.examples', language))!;
  const example = body.find(row => text(row).trim() === e.detailItem!.examples[0])!;
  const explanationLine = body.find(row => text(row).includes(t('explain.reason.configured_on', language)))!;
  expect(heading.props.bold).toBe(true);
  expect(heading.props.color).toBe('suggestion');
  expect(example.props.bold).toBe(false);
  expect(example.props.color).toBe('suggestion');
  expect(text(example).startsWith(' ')).toBe(true);
  const divider = body[body.indexOf(example) + 1]!;
  expect(divider.type).toBe('Box');
  expect(divider.props.height).toBe(1);
  expect(divider.props.flexShrink).toBe(0);
  expect(divider.children).toHaveLength(0);
  expect(text(body[body.indexOf(divider) + 1]!)).toBe(t('explain.configuration', language));
  expect(explanationLine.props.bold).toBe(false);
  expect(explanationLine.props.color).toBe('text');
  expect(rendered.some(row => row.includes('Fixed draft preview'))).toBe(true);

  const compact = render(draw(elements, state, ...small) as unknown as Node);
  expect(compact.some(row => row.includes(label))).toBe(true);
  const end = (columns: number, rows: number) => {
    return componentDetailPage(e, language, contentColumns(columns, rows), editorLayout(state, columns, rows).bodyRows - 1, 'end').start;
  };
  handleKey(state, {key:'end'}, ...small);
  const smallEnd = end(...small);
  expect(smallEnd > 0).toBe(true);
  expect(explanation.scroll).toBe(smallEnd);
  handleKey(state, {key:'up'}, ...small);
  expect(explanation.scroll).toBe(smallEnd - 1);
  handleKey(state, {key:'pageup', meta:true}, ...small);
  expect(explanation.scroll).toBe(smallEnd - 1);
  handleKey(state, {key:'pagedown'}, ...small);
  expect(explanation.scroll).toBe(smallEnd);
  handleKey(state, {key:'up'}, ...large);
  expect(explanation.scroll).toBe(Math.max(0, Math.min(smallEnd, end(...large)) - 1));
  handleKey(state, {key:'home'}, ...small);
  handleKey(state, {key:'pagedown'}, ...small);
  expect(explanation.scroll).toBe(Math.min(smallEnd, Math.max(1, editorLayout(state, ...small).bodyRows - 3)));
  handleKey(state, {key:'pageup'}, ...small);
  expect(explanation.scroll).toBe(0);
  handleKey(state, {key:'g', ctrl:true}, ...small);
  expect(e.explanation).toBe(null);
  expect(e.setting).toBe('item-explain');
  expect(JSON.stringify(e.draft)).toBe(before);
  expect(e.history.undo).toHaveLength(0);
});

test('import review preserves a candidate preview and bounded expanded rows at every size', () => {
  for (const language of LANGUAGES) for (const [columns,rows] of [[32,12],[64,18],[64,20],[80,24],[120,30],[80,48]]) {
    const state=view(), e=state.editor!; state.language=language; e.page='settings';
    const candidate=readResult().draft;candidate.host.padding=7;
    e.review=createReview({draft:candidate,changes:[{section:'host',kind:'change',scope:null,item_id:null,path:['host','padding'],before:0,after:7,label:{key:'review.fields.padding',params:{},fallback:'Padding'}}]});
    state.preview={sample:true,main:[[{text:'candidate main',bold:false,background: null, foreground:null}]],subagents:[[{text:'candidate agent',bold:false,background: null, foreground:null}]]};
    render(draw(elements,state,columns!,rows!) as unknown as Node);
    handleKey(state,{key:'return'},columns!,rows!);
    handleKey(state,{key:'end'},columns!,rows!);
    let tree=draw(elements,state,columns!,rows!) as unknown as Node;render(tree);
    expect(text(tree)).toContain('7');
    expect(e.draft.host.padding).toBe(0);
    handleKey(state,{key:'tab'},columns!,rows!);
    tree=draw(elements,state,columns!,rows!) as unknown as Node;render(tree);
    expect(text(tree)).toContain('candidate agent');
    expect(handleKey(state,{key:'q'},columns!,rows!)).toBe('reviewPreview');
    expect(e.review).toBe(null);expect(e.draft.host.padding).toBe(0);
  }
});

test('resizing keeps field and input state; h exposes separate host application', () => {
  const state = view(), e = state.editor!;
  handleKey(state, { key: '4' }, 80, 24);
  handleKey(state, { key: 'end' }, 80, 24);
  const key = e.setting;
  state.input = { kind: 'path', action: 'export', buffer: '/中文 é.json' };
  const input = state.input;
  for (const [columns, rows] of [[32, 12], [80, 48], [64, 20]]) {
    render(draw(elements, state, columns!, rows!) as unknown as Node);
    expect(e.setting).toBe(key);
    expect(state.input).toBe(input);
    expect(formWindow(settingRows(state), e.setting, editorLayout(state, columns!, rows!).formHeight).lines.some((line) => line.index !== null && settingRows(state)[line.index]!.key === key)).toBe(true);
  }
  handleKey(state, { key: 'g', ctrl: true }, 32, 12);
  handleKey(state, { key: 'h' }, 80, 24);
  expect(e.advanced).toBe(true);
  expect(e.setting).toBe('host-theme');
  expect(text(draw(elements, state, 80, 24) as unknown as Node)).toContain('Claude preferences');
  expect(handleKey(state, { key: 'a' }, 80, 24)).toBe('applyPreferences');
  handleKey(state, { key: 'h' }, 80, 24);
  expect(e.setting).toBe(key);
  expect(settingRows(state).some((r) => r.key.startsWith('host-'))).toBe(false);
});

test('Settings keep their field positions and remember focus independently of Layout', () => {
  const state = view(), e = state.editor!;
  const key = (key: string, shift?: true) => handleKey(state, shift ? { key, shift } : { key }, 80, 24);
  key('4');
  expect(e.setting).toBe('colors');
  const rows = settingRows(state);
  expect(rows).toHaveLength(51);
  expect(rows.slice(0, 10).map(row => row.key)).toEqual([
    'colors', 'palette', 'field:theme', 'directory-style', 'separator-style', 'scope-labels',
    'field:scope_label_style.text', 'field:scope_label_style.foreground', 'field:scope_label_style.background',
    'field:statusline_language',
  ]);
  expect(rows.slice(45).map(row => row.key)).toEqual([
    'preview-scenario', 'preview-width', 'preview-background', 'package-management', 'ui-language', 'keyboard-shortcuts',
  ]);
  expect(rows[47]!.group).toBe('groups.preview');
  expect(rows[30]!.labelKey).toBe('settings.custom-subagent-rows');
  key('end');
  expect(e.setting).toBe('keyboard-shortcuts');
  key('up');
  expect(e.setting).toBe('ui-language');
  key('h');
  expect(settingRows(state).slice(51)).toHaveLength(14);
  expect(e.setting).toBe('host-theme');
  key('end');
  expect(e.setting).toBe('host-fast');
  key('tab', true);
  expect(e.setting).toBe('layout.mode');
  key('end');
  const layoutField = e.setting;
  key('tab');
  expect(e.setting).toBe('host-fast');
  key('h');
  expect(e.setting).toBe('ui-language');
  key('3');
  expect(e.setting).toBe(layoutField);
  key('4');
  expect(e.setting).toBe('ui-language');
  expect(e.modified).toBe(false);
});

test('Native narrow Settings distinguish the main session label style controls', () => {
  const state = view();
  state.editor!.page = 'settings';
  for (const language of ['en', 'zh-CN'] as const) {
    state.language = language;
    for (const field of ['text', 'foreground', 'background'] as const) {
      state.editor!.setting = 'field:scope_label_style.' + field;
      const rows = text(draw(elements, state, 32, 12) as unknown as Node);
      const full = t('fields.global.scope_label_style.' + field + '.label', language);
      const compact = t('settings.scope-label-' + field + '-short', language);
      expect([full, compact].some(label => rows.includes('› ' + label + ':'))).toBe(true);
    }
  }
});

test('Settings name the selected action and save scope even in the narrow pane', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = view(), e = state.editor!;
    state.language = language;
    e.page = 'settings';
    for (const [field, scope, action] of [
      ['colors', 'settings.scope.display', 'ui.hints.toggle'],
      ['field:theme', 'settings.scope.display', 'settings.action.open'],
      ['field:formatting.model_name', 'settings.scope.display', 'ui.hints.adjust'],
      ['refresh_interval', 'settings.scope.shared', 'ui.hints.edit'],
      ['import-file', 'settings.scope.import', 'ui.hints.edit'],
      ['preview-background', 'settings.scope.preview_background', 'ui.hints.adjust'],
      ['ui-language', 'settings.language_saves_now', 'ui.hints.adjust'],
      ['keyboard-shortcuts', 'settings.scope.shortcuts', 'settings.action.open'],
    ] as const) {
      e.setting = field;
      const lines = render(draw(elements, state, 32, 12) as unknown as Node);
      expect(lines.some(line => line.includes(t(scope, language)))).toBe(true);
      expect(editorShortcuts(state)[1]!.find(hint => hint.key === 'Enter')?.labelKey).toBe(action);
    }
    expect(e.modified).toBe(false);
    e.setting = 'separator-style';
    for (const style of ['classic', 'compact', 'powerline'] as const) {
      expect(e.draft.display.separator_style).toBe(style);
      const lines = render(draw(elements, state, 32, 12) as unknown as Node);
      expect(lines.some(line => line.includes(t('settings.separator.' + style, language)))).toBe(true);
      handleKey(state, { key: 'right' }, 32, 12);
    }
  }
});

test('the theme accent heading and footer keep page controls ordered and out of content titles', () => {
  for (const page of ['main', 'subagents', 'settings', 'layout', 'detail']) {
    const state = view(), e = state.editor!;
    if (page === 'detail') e.detail = { scope: 'main', id: 'model-with-effort' };
    else e.page = page as typeof e.page;
    const groups = editorShortcuts(state);
    const expected = page === 'main' || page === 'subagents'
      ? ['Tab', '↑↓', 'Enter/Space', '/', 'Ctrl+F', 'A', 'D/X', '←→', 'Ctrl+E']
      : page === 'settings' ? ['Tab', '↑↓', 'Enter', '←→', 'H', 'R']
      : page === 'detail' ? ['Tab', '↑↓', '←→', 'Enter', 'Ctrl+G'] : ['Tab', '↑↓', '←→', 'Enter'];
    expect(groups[1]!.map((hint) => hint.key)).toEqual(expected);
    expect(groups[0]!.some((hint) => hint.key === 'Ctrl+P')).toBe(page !== 'detail');
    expect(groups.flat().every((hint) => hint.label === hint.label.toLowerCase())).toBe(true);
    const tree = draw(elements, state, 120, 30) as unknown as Node;
    const heading = (tree.children[0] as Node).children[0] as Node;
    expect(text(heading)).toBe('Configure Status Line');
    expect(heading.props.color).toBe('suggestion');
    expect(heading.props.bold).toBe(true);
    expect(text(tree.children[1]!).replace(/[\[\]]/g, '')).toContain('2 Subagents');
    expect(text(tree.children[2]!)).toBe(page === 'settings' ? t('settings.scope.display', 'en')
      : t('native.ui.client.draw.click_region_for_keys', 'en', { escape: 'Esc' }));
    expect(text(tree.children[3]!)).not.toContain('H show');
    expect(text(tree.children[3]!)).not.toContain('Ctrl+G');
    const footer = tree.children[5] as Node;
    expect(footer.props.key).toBe('shortcut-region');
    expect(text(footer)).toContain('S save and continue');
    expect(text(footer)).toContain('F save and exit');
    expect(text(footer)).toContain('Esc focus');
  }
});

test('discoverable Quick setup leaves the Add and item format keys legible at minimum size', () => {
  for (const language of ['en','zh-CN'] as const) {
    const state = view();
    state.language = language;
    const screen = (columns: number, rows: number) =>
      render(draw(elements, state, columns, rows) as unknown as Node).join('\n');
    const home = screen(32, 12);
    expect(home).toContain('A ' + t('ui.hints.add', language));
    expect(home).toContain('Ctrl+E');
    expect(screen(120, 32)).toContain('Ctrl+P');
  }
});

test('filtered lists and the picker show their available remapped controls in order', () => {
  const state = view(), e = state.editor!;
  e.shortcuts.snapshot.bindings = { save: 'Z', 'toggle-item': 'T', search: 'Y', category: 'C', 'add-item': 'M' };
  e.chooseCategory('main', 'test');
  const hints = editorShortcuts(state)[1]!;
  expect(hints.map(({ key }) => key)).toEqual(['Tab', '↑↓', 'T', 'Ctrl+G', 'Y', 'C', 'M', 'D/X', 'Ctrl+E']);
  e.openPicker('main');
  const picker = editorLayout(state, 120, 30).footer.flat();
  expect(picker.map(({ key }) => key)).toEqual(['Enter/Space', 'Q/Ctrl+G', 'Esc', '↑↓', 'Ctrl+/', 'Ctrl+R', 'PgUp/PgDn', 'Y', 'C', 'Ctrl+U', 'Ctrl+E', 'Z', 'F']);
  expect(picker.find(({ key }) => key === 'PgUp/PgDn')!.label).toBe('page');
  expect(picker.find(({ key }) => key === 'Z')!.label).toBe('save and continue');
});

test('the header reserves the recovery control area at narrow widths', () => {
  const state = view();
  state.editor!.baseline.configuration = {
    target: { kind: 'user' },
    profile_id: null,
    profile_name: null,
    project_root: 'root',
    reason: 'user',
    shared_projects: [],
  };
  const full = t('native.ui.client.draw.configure_status_line', 'en') + ' · ' +
    t('profiles.target', 'en', { name: t('profiles.user', 'en'), root: 'root', count: 0 });
  for (const columns of [32, 72, 73, 120]) {
    const tree = draw(elements, state, columns, 24) as unknown as Node;
    const heading = (tree.children[0] as Node).children[0] as Node;
    const budget = headerColumns(columns, 24);
    expect(displayWidth(text(heading)) <= budget).toBe(true);
    expect(text(heading)).toBe(clip(full, budget));
  }
});

test('an editor notice keeps the keyboard focus instruction visible on narrow panes', () => {
  const state = view();
  state.error = 'Example warning';
  for (const columns of [32, 72, 120]) {
    const tree = draw(elements, state, columns, 24) as unknown as Node;
    expect(text(tree.children[1]!)).toContain(columns < 120 ? 'Click editor for keys' : 'Click the editor body first.');
    expect(text(tree.children[2]!)).toBe(state.error);
    expect(render(tree)).toHaveLength(24);
  }
});

test('picker details use catalog guidance even for missing or colliding instance IDs', () => {
  for (const scope of ['main','subagent'] as const) {
    const id = scope === 'main' ? 'model' : 'elapsed';
    const state = view(), e = state.editor!;
    const instances = scope === 'main' ? e.draft.display.instances : e.draft.display.subagents.instances;
    e.page = scope === 'main' ? 'main' : 'subagents';
    for (const collision of [false, true]) {
      if (collision) instances[0]!.id = id;
      const before = JSON.stringify(e.draft);
      handleKey(state,{key:'a'},80,24);
      e.selectItem(scope, id);
      handleKey(state,{key:'e',ctrl:true},80,24);
      expect(e.detailItem?.id).toBe(id);
      expect(e.guidanceScroll).toBe(0);
      for (const [width,height] of [[32,12],[80,24],[196,200]]) {
        expect(text(draw(elements,state,width!,height!) as unknown as Node)).toContain(t('guidance.title','en'));
      }
      handleKey(state,{key:'end'},80,24);
      handleKey(state,{key:'g',ctrl:true},80,24);
      expect(e.adding).toBe(true); expect(e.listContext(scope).selected).toBe(id);
      expect(e.detail).toBeNull(); expect(e.history.undo.length).toBe(0);
      expect(JSON.stringify(e.draft)).toBe(before);
      handleKey(state,{key:'g',ctrl:true},80,24);
    }
  }
});

test('catalog renders the next action and enabled counts while changing only the selected instance', () => {
  for (const scope of ['main', 'subagent'] as const) {
    const state = view(), e = state.editor!;
    e.page = scope === 'main' ? 'main' : 'subagents';
    const type = scope === 'main' ? 'session-duration' : 'effort';
    const key = (value: string, ctrl?: true) => handleKey(state, { key: value, ...(ctrl ? {ctrl} : {}) }, 96, 28);
    const rendered = () => render(draw(elements, state, 96, 28) as unknown as Node).join('\n');
    const selectedMarker = (marker: string) => expect(rendered()).toContain(`› [${marker}]`);
    key('a');
    e.filter(scope, type);
    selectedMarker(' ');
    expect(rendered()).toContain('Enter/Space ' + t('ui.hints.add', 'en'));
    key('return');
    selectedMarker('x');
    expect(rendered()).toContain('Enter/Space ' + t('ui.hints.disable_component', 'en'));
    const original = e.typeStates(scope).get(type)!.firstId;
    expect(original.startsWith('i-')).toBe(true);
    expect(e.listContext(scope).selected).toBe(type);
    key('space');
    selectedMarker('–');
    expect(rendered()).toContain(t('composition.picker_disabled', 'en'));
    expect(rendered()).toContain('Enter/Space ' + t('ui.hints.enable_component', 'en'));
    expect(e.history.undo.length).toBe(2);
    expect(e.instance(scope, original)?.enabled).toBe(false);
    key('_', true);
    selectedMarker('x');
    expect(rendered()).toContain(t('history.counts', 'en', { undo: 1, redo: 1 }));
    expect(rendered()).not.toContain(t('composition.picker_disabled', 'en'));
    expect(e.listContext(scope)).toMatchObject({ search: type, selected: type });
    key('r', true);
    selectedMarker('–');
    expect(e.instance(scope, original)?.enabled).toBe(false);
    key('return');
    selectedMarker('x');

    key('q');
    expect(e.selected[scope]).toBe(original);
    key('d');
    const copy = e.selected[scope];
    key('a');
    e.shortcuts.snapshot.bindings = { 'close-picker': 'Z' };
    e.filter(scope, type);
    e.chooseCategory(scope, 'test');
    expect(rendered().split('\n').some(line => line.includes('› [x]') && line.includes('(2/2)'))).toBe(true);
    expect(rendered()).toContain('Enter/Space ' + t('ui.hints.choose_instance', 'en'));
    const edits = e.history.undo.length;
    key('return');
    expect(rendered()).toContain(t('composition.picker_instances', 'en'));
    expect(rendered()).not.toContain('Enter/Space ');
    key('space');
    expect(e.history.undo.length).toBe(edits);
    key('end');
    expect(rendered()).toContain('› [x] (2)');
    key('space');
    expect(rendered()).toContain('› [ ] (2)');
    expect(e.history.undo.length).toBe(edits + 1);
    expect(e.instance(scope, original)?.enabled).toBe(true);
    expect(e.instance(scope, copy)?.enabled).toBe(false);
    key('/', true);
    expect(e.picker?.instances?.selectedId).toBe(copy);
    expect(rendered()).toContain('› [x] (2)');
    key('r', true);
    expect(e.picker?.instances?.selectedId).toBe(copy);
    expect(rendered()).toContain('› [ ] (2)');
    key('return');
    expect(rendered()).toContain('› [x] (2)');
    key('space');
    expect(rendered()).toContain('› [ ] (2)');
    key('z');
    expect(e.listContext(scope)).toMatchObject({ search: type, category: 'test', selected: type });
    expect(rendered().split('\n').some(line => line.includes('› [x]') && line.includes('(1/2)'))).toBe(true);
    key('g', true);
    expect(e.selected[scope]).toBe(copy);
    e.selectItem(scope, original);
    key('x');
    key('a');
    selectedMarker('–');
    key('space');
    selectedMarker('x');
    expect(e.typeStates(scope).get(type)).toEqual({ count: 1, enabled: true, enabledCount: 1, firstId: copy });

    e.filter(scope, 'text');
    key('return');
    selectedMarker('x');
  }
});

test('filtered views retain their controls, selected row and real preview at the minimum size', () => {
  for (const language of LANGUAGES) {
    const state = view();
    const e = state.editor = new Editor({ ...description(), catalog: SEARCH_CATALOG as CatalogItem[] }, readResult());
    state.language = language;
    state.preview = { sample: true, main: [[{text: 'visible sample', bold: false, foreground: null, background: null}]], subagents: [] };
    e.chooseCategory('main', 'model');
    e.filter('main', 'model-with-effort');
    const key = (value: string, ctrl?: true) => handleKey(state, { key: value, ...(ctrl ? {ctrl} : {}) }, 32, 12);
    const output = () => render(draw(elements, state, 32, 12) as unknown as Node).join('\n');
    expect(output()).toContain('Ctrl+G');
    e.shortcuts.snapshot.bindings = { category: 'J', 'item-details': 'Ctrl+F' };
    key('/');
    const searchHints = editorLayout(state, 32, 12).footer.flat().map(({ key }) => key);
    expect(searchHints).toContain('↑↓');
    expect(searchHints).toContain('Tab');
    expect(searchHints).toContain('Ctrl+F');
    expect(searchHints).toContain('Ctrl+G');
    expect(searchHints).not.toContain('Ctrl+E');
    expect(output()).toContain('› [x]');
    expect(output()).toContain('visible sample');
    key('down');
    expect(state.input).toBeNull();
    expect(e.listContext('main').selected).toBe('model-with-effort');
    key('a');
    expect(e.listContext('main').category).toBe('model');
    expect(e.listContext('main').search).toBe('model-with-effort');
    key('u', true);
    key('down');
    const type = e.listContext('main').selected;
    key('return');
    expect(e.listContext('main').selected).toBe(type);
    expect(output()).toContain('› [x]');
    expect(output()).toContain('Enter/Space');
    expect(output()).toContain('visible sample');
    const pickerHints = editorLayout(state, 32, 12).footer.flat().map(({ key }) => key);
    expect(pickerHints.filter(key => ['Enter/Space', 'Q/Ctrl+G', '↑↓'].includes(key))).toEqual(['Enter/Space', 'Q/Ctrl+G', '↑↓']);
    expect(pickerHints).toContain('Ctrl+/');
    expect(pickerHints).toContain('Ctrl+R');
    key('g', true);
    expect(e.search.main).toBe('model-with-effort');
    expect(e.category.main).toBe('model');
    key('g', true);
    expect(e.search.main).toBe('');
    expect(e.category.main).toBe('all');

    key('d');
    key('a');
    key('return');
    expect(output()).toContain('↑↓');
    expect(output()).not.toContain('Enter/Space');
    key('end');
    expect(output()).toContain('› [x] (2)');
    expect(output()).toContain('Enter/Space');
    expect(output()).toContain('Q/Ctrl+G');
    expect(output()).toContain('visible sample');
    const instanceHints = editorLayout(state, 32, 12).footer.flat().map(({ key }) => key);
    expect(instanceHints).toContain('Ctrl+/');
    expect(instanceHints).toContain('Ctrl+R');
  }
});

test('changing a catalog action does not refill the current page or alter a page-key jump', () => {
  const state = view(), e = state.editor!, columns = 44, rows = 30;
  const key = (key: string) => handleKey(state, { key }, columns, rows);
  const capacity = () => editorLayout(state, columns, rows).itemCapacity;
  const configuredCapacity = capacity();
  const id = e.selected.main;
  key('space');
  expect(e.instance('main', id)!.enabled).toBe(false);
  expect(capacity()).toBe(configuredCapacity);
  key('space');

  key('a');
  key('home');
  const catalog = e.visible('main').map(item => item.id);
  const visibleItems = () => detailNodes(draw(elements, state, columns, rows) as unknown as Node, false)
    .map(node => typeof node === 'object' ? node.props.key as string | undefined : undefined)
    .filter(key => key?.startsWith('item-main:'))
    .map(key => key!.slice('item-main:'.length));
  expect(e.pickerAction('main')).toBe('disable');
  const firstCapacity = capacity();
  const first = visibleItems();
  expect(first).toEqual(catalog.slice(0, firstCapacity));
  key('down');
  expect(e.pickerAction('main')).toBe('add');
  expect(e.picker!.selected).toBe(first[1]);
  expect(capacity()).toBe(firstCapacity);
  expect(visibleItems()).toEqual(first);
  key('pagedown');
  expect(e.picker!.selected).toBe(catalog[firstCapacity + 1]);
  expect(visibleItems()).toEqual(catalog.slice(firstCapacity, 2 * firstCapacity));
});

test('the catalog instance picker keeps its capacity between enable and disable actions', () => {
  const state = view(), e = state.editor!, columns = 46, rows = 30;
  const key = (key: string) => handleKey(state, { key }, columns, rows);
  const original = e.selected.main;
  expect(e.instanceAction('main', 'copy')).toBe(true);
  expect(e.toggle('main', original)).toBe(true);
  key('a'); key('home'); key('return'); key('home');
  expect(e.picker?.instances?.selectedId).toBe(original);
  expect(e.pickerAction('main')).toBe('enable');
  const capacity = editorLayout(state, columns, rows).bodyRows;
  key('down');
  expect(e.picker?.instances?.selectedId).not.toBe(original);
  expect(e.pickerAction('main')).toBe('disable');
  expect(editorLayout(state, columns, rows).bodyRows).toBe(capacity);
});

test('Native catalog footer shows the actual history binding alongside an existing Back key', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = view(), e = state.editor!;
    state.language = language;
    e.shortcuts.snapshot.bindings = { undo: 'J', 'close-picker': 'Ctrl+R' };
    handleKey(state, { key: 'a' }, 32, 12);
    const hints = editorLayout(state, 32, 12).footer.flat();
    expect(hints.find(({ key }) => key === 'Ctrl+R/Ctrl+G')?.label).toBe(t('ui.hints.back', language));
    expect(hints.find(({ key }) => key === 'J')?.label).toBe(t('ui.hints.undo', language));
    expect(hints.find(({ key }) => key === 'Ctrl+T')?.label).toBe(t('ui.hints.redo', language));
    expect(hints.some(({ key }) => key === 'Ctrl+R')).toBe(false);
  }
});

test('32×12 keeps save, finish, close and separate apply legible when a preset or host notice is clipped', () => {
  for (const language of LANGUAGES) {
    const state = view(), e = state.editor!;
    state.language = language;
    e.page = 'settings';
    e.toggle('main', e.selected.main);
    const bindings = { save: 'Q', close: 'Ctrl+S', finish: 'Ctrl+Q', 'close-picker': 'Z', 'apply-host-preferences': 'Ctrl+A' };
    e.shortcuts.snapshot.bindings = bindings;
    for (const advanced of [false, true]) {
      e.advanced = advanced;
      state.preferences = advanced ? preferences([{
        key: 'theme', label: 'Theme', kind: 'choice', value: 'dark', options: ['dark', 'light'],
        provider: { plugin: 'engine', tier: 'core' }, isLocked: false,
      }]).map(preference => ({ ...preference, value: 'light' })) : [];
      const message = advanced ? localizedText('shortcuts.host-preferences-pending', { apply: 'Ctrl+A', close: 'Ctrl+S' })
        : localizedText('preset.staged', { preset: localizedText('presets.daily-development'), save: 'Q' });
      setMessage(state, 'message', message);
      const screen = render(draw(elements, state, 32, 12) as unknown as Node).join('\n');
      expect(screen).toContain('Q ' + t('ui.hints.save', language));
      expect(screen).toContain('Ctrl+Q ' + t(advanced ? 'ui.hints.review' : 'ui.hints.finish', language));
      expect(screen).toContain('Ctrl+S ' + t('ui.hints.close', language));
      if (advanced) expect(screen).toContain('Ctrl+A ' + t('ui.hints.apply', language));
    }
  }
});

test('preferences, search, input, busy and uncertain states advertise their available controls', () => {
  const state = view(), e = state.editor!;
  e.page = 'settings';
  expect(editorShortcuts(state).flat().find((hint) => hint.key === 'H')!.label).toBe('show preferences');
  expect(editorShortcuts(state).flat().some((hint) => hint.key === 'A')).toBe(false);
  e.advanced = true;
  expect(editorShortcuts(state)[1]!.map((hint) => hint.key)).toEqual(['Tab', '↑↓', 'Enter', '←→', 'H', 'A', 'R']);
  expect(editorShortcuts(state).flat().find((hint) => hint.key === 'H')!.label).toBe('hide preferences');
  for (const page of ['main', 'subagents', 'layout']) {
    e.page = page as typeof e.page;
    const hints = editorShortcuts(state).flat();
    expect(hints.some((hint) => hint.key === 'H' || hint.label === 'apply separately')).toBe(false);
    expect(hints.some((hint) => hint.key === '/')).toBe(page !== 'layout');
  }
  e.page = 'main';
  const region = (key: string) => {
    const tree = draw(elements, state, 120, 30) as unknown as Node;
    const section = tree.children.find((child): child is Node => typeof child !== 'string' && child.props.key === key);
    expect(section).toBeDefined();
    return render(section!).join('\n');
  };
  const press = (key: string, ctrl = false) => handleKey(state, ctrl ? { key, ctrl: true } : { key }, 120, 30);
  expect(region('content-region')).toContain('/ search');
  press('/');
  expect(state.input?.kind).toBe('search');
  const searchKeys = editorShortcuts(state).flat().map((hint) => hint.key);
  for (const key of ['Tab', '↑↓', 'Ctrl+E', 'Enter', 'Ctrl+G', 'Ctrl+U', 'Backspace/Delete', '←→ Home/End', 'Esc']) {
    expect(searchKeys).toContain(key);
  }
  expect(region('shortcut-region')).toContain('Tab ' + t('catalog.search.results', 'en'));
  for (const letter of 'zzz') press(letter);
  press('a');
  expect(e.listContext('main').search).toBe('zzza');
  expect(e.adding).toBe(false);
  const editing = region('content-region');
  expect(editing).toContain('Filter: zzza');
  expect(editing).toContain(t('catalog.search.confirm_catalog', 'en', { enter: 'Tab', key: 'A' }));
  expect(editing).not.toContain('/ search');
  expect(editing).not.toContain('Ctrl+F');
  expect(region('shortcut-region')).toContain('Enter keep filter');
  expect(region('shortcut-region')).not.toContain('Ctrl+E');
  expect(region('shortcut-region')).not.toContain('/ search');
  press('tab');
  expect(state.input).toBe(null);
  expect(region('content-region')).toContain('/ search');
  expect(region('content-region')).toContain(t('catalog.search.open_catalog', 'en', { key: 'A' }));
  press('a');
  expect(e.picker?.search).toBe('zzza');
  expect(region('content-region')).toContain(t('composition.picker', 'en'));
  press('g', true);
  press('g', true);
  state.uncertain = true;
  expect(editorShortcuts(state).flat().map((hint) => hint.key)).toEqual(['K', 'Q', 'Esc']);
  state.busy = 'Saving…';
  expect(editorShortcuts(state).flat().map((hint) => hint.key)).toEqual(['Esc']);
  expect(text(draw(elements, state, 120, 30) as unknown as Node)).toContain('Saving…');
});

test('complete shortcut groups wrap without losing order, styles or Unicode', () => {
  const groups = [
    [{ key: 'S', label: 'save' }, { key: 'Q', label: 'close' }],
    [{ key: 'Tab', label: 'page' }, { key: 'Ctrl+E', label: 'format' }, { key: '/', label: '搜索 é中文' }],
  ];
  for (const width of [16, 25, 32, 64, 120]) {
    const rows = shortcutRows(groups, width);
    expect(rows.flat().map((hint) => hint.key)).toEqual(['S', 'Q', 'Tab', 'Ctrl+E', '/']);
    for (const row of rows) {
      const spans = shortcutSpans(row, width);
      expect(displayWidth(spans.map((span) => span.text).join('')) <= width).toBe(true);
      expect(spans.filter((span) => span.style?.bold).map((span) => span.text)).toEqual(row.map((hint) => hint.key));
    }
    expect(rows[0]!.some((hint) => hint.key === 'Tab')).toBe(false);
  }
  expect(shortcutRows([[{ key: 'Ctrl+G', label: 'cancel editing', short: 'cancel' }]], 13)[0]![0]!.label).toBe('cancel');
  expect(shortcutRows(groups, 1)).toEqual([]);
});

test('footer wrapping retains selection, input and the visible sample when the page uses a preview', () => {
  for (const [columns, rows] of [[32, 12], [32, 13], [48, 12], [64, 18], [64, 20], [80, 24], [120, 30], [80, 48]]) {
    for (const mode of ['main', 'subagents', 'settings', 'layout', 'detail', 'search', 'field', 'path', 'numeric', 'busy', 'uncertain']) {
      const state = view(), e = state.editor!;
      state.preview = { main: [[{ text: 'sample one' }], [{ text: 'sample two' }]], subagents: [[{ text: 'sample agent' }]] } as View['preview'];
      if (mode === 'detail' || mode === 'field') { e.detail = { scope: 'main', id: 'model-with-effort' }; e.setting = 'item:label'; }
      else if (['settings', 'path', 'numeric'].includes(mode)) { e.page = 'settings'; e.advanced = true; e.setting = mode === 'path' ? 'export-file' : mode === 'numeric' ? 'padding' : 'host-theme'; }
      else if (mode === 'layout') { e.page = 'layout'; e.setting = 'layout.mode'; }
      else if (mode === 'subagents') e.page = 'subagents';
      if (mode === 'search') state.input = { kind: 'search', scope: 'main', original: '', selected: e.selected.main };
      if (mode === 'field') state.input = { kind: 'field', key: 'item:label', buffer: 'SfQ 中文 é' };
      if (mode === 'path') state.input = { kind: 'path', action: 'export', buffer: '/SfQ 中文.json' };
      if (mode === 'numeric') state.input = { kind: 'numeric', field: 'padding' };
      if (mode === 'busy') state.busy = 'Saving…';
      if (mode === 'uncertain') state.uncertain = true;
      const input = state.input;
      const geometry = editorLayout(state, columns!, rows!);
      const tree = draw(elements, state, columns!, rows!) as unknown as Node;
      const lines = render(tree);
      expect(lines).toHaveLength(rows!);
      const chrome = 2 + Number(geometry.showTabs) + Number(!!geometry.retainedTarget);
      expect(chrome + geometry.bodyHeight + geometry.previewHeight + geometry.footerRows).toBe(rows);
      expect(geometry.bodyRows >= 2).toBe(true);
      expect(state.input).toBe(input);
      const content = text(keyedRegion(tree, 'content-region'));
      expect(content).toContain('›');
      if (!e.detail && (e.page === 'main' || e.page === 'subagents')) expect(content).toContain('Filter:');
      if (geometry.previewHeight) expect(text(keyedRegion(tree, 'preview-region'))).toContain(e.page === 'subagents' ? 'sample agent' : 'sample one');
      else expect(mode).toBe('settings');
      const hints = geometry.footer.flat();
      if (state.input) expect(hints.some((hint) => hint.key === 'Ctrl+G')).toBe(true);
      else if (!state.busy && !state.uncertain) {
        expect(hints.filter((hint) => ['S', 'F', 'Q'].includes(hint.key)).map((hint) => hint.key)).toEqual(['S', 'F', 'Q']);
        expect(hints.some((hint) => hint.key === 'Tab')).toBe(true);
      }
    }
  }
});

test('keys follow theme text and stay bold while action labels stay regular, including narrow groups', () => {
  const hints = [{ key: 'Ctrl+G', label: 'cancel editing', short: 'cancel' }, { key: 'Esc', label: 'focus' }];
  const spans = shortcutSpans(hints, 25);
  expect(spans.map((s) => s.text).join('')).toBe('Ctrl+G cancel · Esc focus');
  expect(spans.filter((s) => s.style?.bold).map((s) => s.text)).toEqual(['Ctrl+G', 'Esc']);
  expect(spans.filter((s) => s.style?.bold).every((s) => s.style?.color === 'text' && s.style?.dimColor === false)).toBe(true);
  expect(spans.filter((s) => s.style?.bold === false).every((s) => s.style?.color === 'inactive' && s.style?.dimColor === false)).toBe(true);
  expect(shortcutSpans(hints, 8)).toEqual([]);
  for (const width of [1, 12, 32, 64]) {
    const parts = shortcutSpans([{ key: 'Enter', label: '保存中文 é', short: '保存' }], width);
    expect(displayWidth(parts.map((s) => s.text).join('')) <= width).toBe(true);
    expect(displayWidth(clip('é中文', width)) <= width).toBe(true);
  }
});

test('native shortcuts show a top toolbar and keep selection details against the bottom edge', () => {
  const state = view();
  state.language = 'zh-CN';
  state.editor!.shortcuts.open();
  for (const [columns, rows] of [[32, 12], [64, 18], [79, 20], [80, 20], [120, 30]] as const) {
    const tree = draw(elements, state, columns, rows) as unknown as Node;
    const lines = render(tree);
    expect(lines).toHaveLength(rows);
    const title = lines.findIndex(row => row.includes('─ 快捷键 ─'));
    const bottom = lines.findIndex(row => row.startsWith('╰─'));
    const footer = lines.findIndex(row => row.includes('/ 筛选'));
    expect(title).toBe(1);
    for (const key of ['save', 'restore-all', 'reload'])
      expect(lines[title + 1]).toContain('[' + t('shortcuts.' + key + (columns === 32 ? '-short' : ''), 'zh-CN') + ']');
    const body = lines.slice(title + 2, bottom < 0 ? footer : bottom);
    expect(body.some(row => row.includes('─ 编辑器与草稿 ─'))).toBe(true);
    expect(body.some(row => row.includes('选项') && row.includes(t('shortcuts.current-key', 'zh-CN')))).toBe(true);
    expect(body.some(row => row.includes('默认键'))).toBe(columns >= 80);
    expect(body.at(-1)).toContain('内置 S [S]');
    expect(lines.slice(title + 1, title + 3).some(row => row.includes('Tab 到操作区'))).toBe(true);
    expect(rows - footer <= 2).toBe(true);
    if (rows >= 20) expect(bottom).toBe(footer - 1);
    if (columns === 120) expect(rows - footer).toBe(1);
    const section = tree.children.findIndex(node => typeof node !== 'string' && node.props.key === 'content-region');
    expect(section >= 1).toBe(true);
    const keyNodes = tree.children.slice(section + 1)
      .flatMap(row => typeof row === 'string' ? [] : row.children)
      .flatMap(child => typeof child === 'string' ? [] : child.children)
      .filter((child): child is Node => typeof child !== 'string' && child.props.bold === true);
    for (const key of ['/', 'Enter', 'Delete', 'Ctrl+G'])
      expect(keyNodes.some(node => text(node) === key && node.props.color === 'text')).toBe(true);
  }
  handleKey(state, { key: 'tab', shift: true }, 32, 12);
  const focused = render(draw(elements, state, 120, 30) as unknown as Node);
  expect(focused[2]).toContain('›[读取已保存]');
  expect(focused[2]).toContain('Tab 回列表');
  for (const event of [{ key: 'tab' }, { key: '/' }, { key: 'task-evidence', paste: true }, { key: 'return' }])
    handleKey(state, event, 120, 30);
  const filtered = render(draw(elements, state, 120, 30) as unknown as Node);
  expect(filtered.some(row => row.includes('› ' + t('shortcuts.action.task-evidence', 'zh-CN')))).toBe(true);
  const bottom = filtered.findIndex(row => row.startsWith('╰─'));
  expect(bottom).toBe(28);
  expect(filtered[bottom - 1]).toContain('外部 E [E]');
});

test('native decoration fields keep their full names and active control on a compact pane', () => {
  for (const language of LANGUAGES) {
    const state = view(), e = state.editor!;
    state.language = language;
    handleKey(state, { key: 'e', ctrl: true }, 32, 12);
    const fields = formRows(state).filter(row => /^item:(?:labels?|icons?)$/u.test(row.key));
    expect(fields.map(row => row.key)).toEqual(['item:labels', 'item:label', 'item:icons', 'item:icon']);
    for (const row of fields) {
      e.setting = row.key;
      const tree = draw(elements, state, 32, 12) as unknown as Node;
      const lines = render(tree);
      const label = t('fields.item.' + row.spec.key + '.label', language);
      expect(lines.find(line => line.includes('›') && line.includes(label))).toBeDefined();
      const key = row.spec.kind === 'choice' ? '←→/Enter' : 'Enter';
      expect(text(tree.children.at(-1)!).includes(key)).toBe(true);
    }
  }
});

test('translated list footers retain primary controls, selection and a real preview at the minimum viewport', () => {
  for (const language of LANGUAGES) for (const page of ['main', 'subagents'] as const) for (const filtered of [false, true]) {
    const state = view(), editor = state.editor!;
    state.language = language; editor.page = page;
    const scope = page === 'main' ? 'main' : 'subagent';
    if (filtered) editor.chooseCategory(scope, 'test');
    state.preview = { sample: true, main: [[{text: 'main sample'}]], subagents: [[{text: 'agent sample'}]] } as View['preview'];
    const before = JSON.stringify(editor.draft), selected = editor.selected[scope];
    const geometry = editorLayout(state, 32, 12);
    expect(geometry.footerRows <= 4).toBe(true);
    expect(geometry.bodyRows >= 2).toBe(true);
    expect(3 + geometry.bodyHeight + geometry.previewHeight + geometry.footerRows).toBe(12);
    const tree = draw(elements, state, 32, 12) as unknown as Node;
    expect(render(tree)).toHaveLength(12);
    expect(text(tree.children[3]!)).toContain('›');
    expect(text(tree.children[4]!)).toContain(page === 'main' ? 'main sample' : 'agent sample');
    const primary = ['S', 'F', 'Q', 'Tab', '↑↓', 'Enter/Space', ...(filtered ? ['Ctrl+G'] : []), '/', 'A', 'Ctrl+E'];
    const hints = geometry.footer.flat().filter(({ key }) => primary.includes(key));
    expect(hints.map(({ key }) => key)).toEqual(primary);
    expect(hints.every(({ label }) => label.length > 0)).toBe(true);
    expect(editor.selected[scope]).toBe(selected);
    expect(JSON.stringify(editor.draft)).toBe(before);
  }
});

test('a filtered Native list with no match names the usable catalog control', () => {
  for (const language of ['en', 'zh-CN'] as const) for (const scope of ['main', 'subagent'] as const) {
    const state = view(), editor = state.editor!;
    state.language = language;
    editor.page = scope === 'main' ? 'main' : 'subagents';
    editor.shortcuts.snapshot.bindings = { 'add-item': 'M' };
    editor.filter(scope, 'no-such-component');
    const screen = () => render(draw(elements, state, 32, 12) as unknown as Node);
    expect(screen().join('\n')).toContain(t('catalog.search.open_catalog', language, { key: 'M' }));
    expect(editorLayout(state, 32, 12).footer.flat().some(hint => hint.key === 'Ctrl+E')).toBe(false);
    handleKey(state, { key: 'm' }, 32, 12);
    expect(editor.picker?.search).toBe('no-such-component');
    expect(screen().join('\n')).toContain(clip(t('catalog.search.no_types', language), 32));
  }
});

// This full language/viewport matrix exceeds the default 5 s on Windows runners.
test('all registered languages keep every page, form, numeric error and footer inside the cell viewport', {timeoutMs: 20000}, () => {
  for (const language of LANGUAGES) {
    for (const [columns, rows] of [[32,12],[64,18],[64,20],[80,24],[120,30],[80,48]]) {
      for (const page of ['main','subagents','settings','layout','detail']) {
        const state=view(),e=state.editor!;
        state.language=language;
        if(page==='detail') {e.detail={scope:'main',id:'model-with-effort'};e.setting='item:label';}
        else e.page=page as typeof e.page;
        const output=render(draw(elements,state,columns!,rows!) as unknown as Node).join('\n');
        expect(output).toContain(clip(t('native.ui.client.draw.configure_status_line', language), headerColumns(columns!, rows!, language)));
        expect(output.includes('native.')).toBe(false);
        expect(output.includes('fields.')).toBe(false);
      }
    }
  }
});


test('copied instance detail uses the type description in every interface language', () => {
  for (const language of LANGUAGES) {
    const state = view(); state.language = language;
    state.editor!.instanceAction('main', 'copy');
    const body = text(draw(elements, state, 120, 30) as unknown as Node);
    expect(body).toContain(t('items.main.model-with-effort.description', language));
    expect(body).not.toContain('items.main.i-');
  }
});


test('opening a native field stays clean until text changes and cancellation restores the clean marker', () => {
  const state=view();
  handleKey(state,{key:'e',ctrl:true},80,24);handleKey(state,{key:'return'},80,24);
  expect(text(draw(elements,state,80,24) as unknown as Node)).not.toContain('Configure Status Line *');
  handleKey(state,{key:'字'},80,24);
  expect(text(draw(elements,state,80,24) as unknown as Node)).toContain('Configure Status Line *');
  handleKey(state,{key:'g',ctrl:true},80,24);
  expect(text(draw(elements,state,80,24) as unknown as Node)).not.toContain('Configure Status Line *');
});
