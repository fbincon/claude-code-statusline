import { expect, test } from 'claude-code/testing';
import type { ClientElements } from 'claude-code';
import { Editor } from '../../lib/editor/draft.ts';
import type { View } from '../../lib/session.ts';
import { draw } from '../../ui/client/draw.ts';
import { handleKey } from '../../lib/client/keys.ts';
import { openColors } from '../../lib/editor/color-manager.ts';
import { settingRows } from '../../lib/client/settings.ts';
import { t } from '../../lib/i18n/index.ts';
import { description, readResult } from '../fixtures.ts';

interface Node { type: string; props: any; children: (Node | string)[] }
const elements = Object.fromEntries(['Box', 'Text'].map((type) => [type, (props: any) => ({ type, props, children: props.children ?? [] })])) as unknown as ClientElements;
function view(): View {
  return { editor: new Editor(description(), readResult()), input: null, preview: null,
    preferences: [], preferencesError: '', error: '', previewError: '', previewBusy: false,
    message: '', busy: '', uncertain: false };
}
function nodes(node: Node): Node[] {
  return [node, ...node.children.flatMap((child) => typeof child === 'string' ? [] : nodes(child))];
}
function text(node: Node): string {
  return node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
}
function region(tree: Node, key: string): Node {
  const result = nodes(tree).find(node => node.props.key === key);
  expect(result).toBeDefined();
  return result!;
}

test('themes show colors-off status without colored chips and still apply only to the draft', () => {
  for (const language of ['en', 'zh-CN'] as const) for (const [columns, rows] of [[32, 12], [72, 26]] as const) {
    const state = view(), current = readResult();
    state.language = language;
    current.draft.display.use_colors = false;
    const e = state.editor = new Editor(description(), current);
    e.page = 'settings'; e.setting = 'field:theme';
    const key = (key: string, ctrl?: true) => handleKey(state, { key, ctrl }, columns, rows);
    key('return');
    const screen = text(draw(elements, state, columns, rows) as unknown as Node);
    expect(screen).toContain(t('ui.drawing.colors_off', language));
    expect(screen.includes('██')).toBe(false);
    key('down'); key('return'); key('s', true);
    expect(e.colors).toBe(null);
    expect(e.draft.display.use_colors).toBe(false);
    expect(e.draft.display.theme === current.draft.display.theme).toBe(false);
    expect(e.baseline.draft.display.theme).toBe(current.draft.display.theme);
    expect(e.history.undo.length).toBe(1);
  }
});

test('all pages explicitly pair selected colors and keep chrome on host tokens', () => {
  for (const [columns, rows] of [[32, 12], [80, 24], [120, 30]]) {
    for (const page of ['main', 'subagents', 'settings', 'layout', 'detail']) {
      const state = view(), e = state.editor!;
      if (page === 'detail') e.detail = { scope: 'main', id: 'model-with-effort' };
      else e.page = page as typeof e.page;
      if (e.page === 'settings' || e.page === 'layout' || e.detail) e.setting = settingRows(state)[0]!.key;
      const tree = draw(elements, state, columns!, rows!) as unknown as Node;
      const content = region(tree, 'content-region');
      const selected = nodes(content).find((n) => n.type === 'Text' && text(n).startsWith('›'))!;
      expect(selected.props.color).toBe('inverseText');
      expect(selected.props.backgroundColor).toBe('text');
      expect(selected.props.dimColor).toBe(false);
      const chrome = tree.children.filter((child): child is Node => typeof child !== 'string' && child.props.key !== 'preview-region');
      const colors = chrome.flatMap(nodes).flatMap((n) => [n.props.color, n.props.backgroundColor].filter(Boolean));
      expect(colors.every((c) => ['text', 'inverseText', 'inactive', 'suggestion', 'error'].includes(c))).toBe(true);
      expect(chrome.flatMap(nodes).some((n) => n.props.dimColor === true)).toBe(false);
    }
  }
});

test('shortcut scopes highlight only the active label while the list receives keys', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = view();
    state.language = language;
    state.editor!.shortcuts.open();
    const render = () => region(draw(elements, state, 120, 30) as unknown as Node, 'content-region');
    const label = t('shortcuts.shared-short', language);
    const selected = nodes(render()).find(node => node.type === 'Text' && text(node) === '[› ' + label + ']')!;
    expect(selected.props.bold).toBe(true);
    expect(selected.props.color).toBe('inverseText');
    expect(selected.props.backgroundColor).toBe('text');
    const scope = nodes(render()).find(node => node.type === 'Text' && text(node).startsWith('[› ' + label + ']') && text(node).includes('← →'))!;
    const selectedRuns = scope.children.filter((child): child is Node => typeof child !== 'string' && child.props.backgroundColor === 'text');
    expect(selectedRuns.map(text)).toEqual(['[› ' + label + ']']);
    const arrows = nodes(scope).find(node => node.type === 'Text' && text(node) === '← →')!;
    expect(arrows.props.bold).toBe(true);

    handleKey(state, { key: 'tab' }, 120, 30);
    expect(text(render())).not.toContain('[› ' + label + ']');
    expect(text(render())).not.toContain(t('shortcuts.switch-scope', language, { arrows: '← →' }));
  }
});

test('compact Native color options keep all three values and the focused candidate visible', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = view(), e = state.editor!;
    state.language = language;
    e.page = 'settings';
    e.setting = 'field:theme';
    e.draft.display.theme = 'terminal';
    openColors(e, 'field:theme');
    const screen = () => text(draw(elements, state, 32, 12) as unknown as Node);
    const label = (name: string, theme: string) => t('colors.' + name, language, { value: t('values.' + theme, language) });
    handleKey(state, { key: 'down' }, 32, 12);
    expect(screen()).toContain('› ' + t('values.ocean', language));
    expect(screen()).toContain(label('saved', 'classic'));
    expect(screen()).toContain(label('draft', 'terminal'));
    expect(screen()).toContain(label('candidate', 'terminal'));
    handleKey(state, { key: 'return' }, 32, 12);
    expect(screen()).toContain(label('candidate', 'ocean'));
    expect(e.draft.display.theme).toBe('terminal');
    handleKey(state, { key: 's', ctrl: true }, 32, 12);
    expect(e.draft.display.theme).toBe('ocean');
    expect(e.baseline.draft.display.theme).toBe('classic');
    expect(screen()).toContain(t('colors.staged', language, { save: 'S' }));
  }
});

test('editing highlights complete original graphemes and keeps the selected field label', () => {
  const state = view(), e = state.editor!;
  const before = JSON.stringify(e.draft);
  e.detail = { scope: 'main', id: 'model-with-effort' };
  e.setting = 'item:label';
  const key = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, 80, 24);
  const expectCaret = (value: string, caret: string) => {
    for (const [columns, rows] of [[80, 24], [32, 12]]) {
      const tree = draw(elements, state, columns!, rows!) as unknown as Node;
      const field = region(region(tree, 'content-region'), 'setting-item:label');
      const row = field.children[0] as Node;
      const [label, ...runs] = row.children as Node[];
      expect(text(label!).startsWith('› ')).toBe(true);
      expect(row.props.backgroundColor).toBe('text');
      expect(runs.map(text).join('')).toBe(' ' + value);
      expect(text(runs[0]!).startsWith(' ')).toBe(true);
      expect(runs[0]!.props.backgroundColor).toBe('inverseText');
      const highlighted = runs.filter(run => run.props.backgroundColor === 'text');
      expect(highlighted.map(text)).toEqual([caret]);
      expect(highlighted[0]!.props.color).toBe('inverseText');
      expect(runs.filter(run => run !== highlighted[0]).every(run =>
        run.props.color === 'text' && run.props.backgroundColor === 'inverseText')).toBe(true);
    }
  };
  key({ key: 'return' });
  key({ key: 'u', ctrl: true });
  expectCaret(' ', ' ');
  const value = 'A中é👩🏽‍💻B';
  key({ key: value, text: true });
  expectCaret(value + ' ', ' ');
  for (const cluster of ['B', '👩🏽‍💻', 'é', '中']) {
    key({ key: 'left' });
    expectCaret(value, cluster);
  }
  key({ key: 'x' });
  expectCaret('Ax中é👩🏽‍💻B', '中');
  key({ key: 'g', ctrl: true });
  expect(state.input).toBe(null);
  expect(JSON.stringify(e.draft)).toBe(before);
});

test('catalog search preserves its translated field and caret, then exposes the active catalog key', () => {
  const language = 'zh-CN';
  const label = t('native.ui.client.draw.filter', language);
  const search = '/ ' + t('native.ui.client.draw.search', language);
  for (const [columns, rows, catalogKey] of [[80, 24, 'M'], [32, 12, 'Ctrl+B']] as const) {
    const state = view(), editor = state.editor!;
    state.language = language;
    editor.shortcuts.snapshot.bindings = catalogKey === 'M' ? { 'add-item': 'M' } : { 'add-item': 'Ctrl+B', groups: 'J' };
    const press = (event: Parameters<typeof handleKey>[1]) => handleKey(state, event, columns, rows);
    const catalog = catalogKey === 'M' ? { key: 'm' } as const : { key: 'b', ctrl: true } as const;
    const region = (key: string) => nodes(draw(elements, state, columns, rows) as unknown as Node).find(node => node.props.key === key)!;
    const body = () => region('content-region');
    const filterRow = () => nodes(body()).find(node => node.type === 'Text' && text(node).startsWith(label))!;
    expect(text(filterRow())).toContain(search);
    press({ key: '/' });
    press({ key: '中文', text: true });
    press({ key: 'left' });
    const filter = filterRow();
    expect(text(filter)).toBe(label + '中文');
    expect(filter.children.some(child => typeof child !== 'string' && text(child) === '文' &&
      child.props.color === 'inverseText' && child.props.backgroundColor === 'text')).toBe(true);
    if (columns === 80) expect(text(body())).toContain(t('catalog.search.confirm_catalog', language, { enter: 'Tab', key: catalogKey }));
    else {
      expect(text(body())).toContain('Tab');
      expect(text(body())).toContain(catalogKey);
    }
    press({ key: 'm' });
    if (catalogKey !== 'M') press(catalog);
    expect(editor.listContext('main').search).toBe('中m文');
    expect(editor.adding).toBe(false);
    press({ key: 'tab' });
    expect(state.input).toBeNull();
    expect(editor.page).toBe('main');
    expect(text(filterRow())).toContain(label + '中m文');
    expect(text(filterRow())).toContain('Ctrl+F');
    if (columns === 80) expect(text(filterRow())).toContain(search);
    expect(text(region('shortcut-region'))).toContain(search);
    press({ key: '/' });
    expect(state.input?.kind).toBe('search');
    press({ key: 'g', ctrl: true });
    expect(text(body())).toContain(t('catalog.search.open_catalog', language, { key: catalogKey }));
    press(catalog);
    expect(editor.picker?.search).toBe('中m文');
    expect(text(body())).toContain(t('composition.picker', language));
  }
});

test('sample rows use the chosen preview background independently of themed ancestors', () => {
  const state = view();
  const spans = [
    { text: 'rgb 中文', bold: true, background: null, foreground: { kind: 'rgb', value: '#8ed3d3' } },
    { text: ' ansi', bold: false, background: null, foreground: { kind: 'ansi', value: 3 } },
    { text: ' plain', bold: false, background: null, foreground: null },
  ];
  state.preview = { sample: true, main: [spans, spans, spans, spans], subagents: [] } as View['preview'];
  const before = JSON.stringify(state.preview);
  for (const background of ['dark', 'light'] as const) for (const width of [32, 64, 80, 120]) {
    state.previewBackground = background;
    const tree = draw(elements, state, width, 30) as unknown as Node;
    const preview = region(tree, 'preview-region');
    expect(tree.props.backgroundColor).toBe(undefined);
    expect(preview.props.backgroundColor).toBe(undefined);
    const framed = width >= 64;
    const sectionBody = preview.children[1] as Node;
    expect(sectionBody.props.backgroundColor).toBe(undefined);
    const center = sectionBody.children[framed ? 1 : 0] as Node;
    expect(center.props.backgroundColor).toBe(undefined);
    const bodies = center.children as Node[];
    expect(bodies.every((n) => n.props.width === width - (framed ? 2 : 0) && n.props.height === 1 && n.props.backgroundColor === (background === 'light' ? '#ffffff' : '#17191e'))).toBe(true);
    const texts = bodies.flatMap(nodes).filter((n) => n.type === 'Text');
    expect(texts.every((n) => n.props.backgroundColor === undefined)).toBe(true);
    expect(texts.some((n) => n.props.color === '#8ed3d3' && text(n) === 'rgb 中文')).toBe(true);
    expect(texts.some((n) => n.props.color === 'ansi256(3)' && text(n) === ' ansi')).toBe(true);
    expect(texts.some((n) => n.props.color === undefined && text(n) === ' plain')).toBe(true);
    expect(texts.every((n) => !['text', 'inverseText', '#dedee7'].includes(n.props.color))).toBe(true);
  }
  expect(JSON.stringify(state.preview)).toBe(before);
  state.preview = { sample: true, main: [], subagents: [] };
  const empty = draw(elements, state, 80, 24) as unknown as Node;
  const placeholder = nodes(region(empty, 'preview-region')).find((n) => n.type === 'Text' && text(n) === t('preview.empty_no_values', 'en'))!;
  expect(placeholder.props.color).toBe(undefined);
  expect(placeholder.props.backgroundColor).toBe(undefined);
});

test('error, search and loading styles preserve the draft and never require terminal white', () => {
  const state = view(), e = state.editor!;
  state.error = 'Save refused';
  state.input = { kind: 'search', scope: 'main', original: '', selected: e.selected.main };
  const input = state.input, before = JSON.stringify(e.draft);
  const tree = draw(elements, state, 80, 24) as unknown as Node;
  expect(nodes(tree).find(node => node.type === 'Text' && text(node) === 'Save refused')?.props.color).toBe('error');
  expect(state.input).toBe(input);
  expect(JSON.stringify(e.draft)).toBe(before);
  for (const size of [[20, 8], [80, 24]]) {
    state.editor = null;
    const loading = draw(elements, state, size[0]!, size[1]!) as unknown as Node;
    const caption = size[0]! < 32 ? t('native.ui.client.draw.body_size', 'en', { columns: size[0], rows: size[1] })
      : t('native.ui.client.draw.loading_configuration', 'en');
    const label = nodes(loading).find((n) => n.type === 'Text' && text(n) === caption)!;
    expect(label.props.color).toBe('text');
    expect(label.props.backgroundColor).toBe('inverseText');
  }
});
