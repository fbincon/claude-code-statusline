import test from 'node:test';
import assert from 'node:assert/strict';
import { createReview } from '@fbincon/statusline-core/editor/import-review';
import { differences } from '@fbincon/statusline-core/editor/import-differences';
import { IMPORT_FIELDS } from '@fbincon/statusline-core/editor/import-selection';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { displayWidth } from '@fbincon/statusline-core/unicode/index';
import { frame } from '../src/drawing.js';
import { defaultItem } from '@fbincon/statusline-core/config/display';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { Session, type Backend } from '../src/session.js';
import { BackendError } from '@fbincon/statusline-core/editor/backend';
import { fixture, plain } from './fixtures.js';

test('Settings file transfers retain the reason, path and caret until a retry succeeds', async () => {
  for (const action of ['import', 'export'] as const) {
    const state = fixture(), e = state.editor;
    e.toggle('main', e.selected.main);
    e.page = 'settings';
    e.setting = action + '-file';
    const original = structuredClone(e.draft), history = structuredClone(e.history);
    const operation = action === 'import' ? 'review_import' : 'export';
    const reason = action === 'import' ? 'Missing file' : 'Destination exists';
    const paths: string[] = [];
    const backend = { request(request: string, payload: { path: string; draft: typeof original; overwrite?: boolean }) {
      if (request === 'preview') return state.preview;
      assert.equal(request, operation);
      assert.deepEqual(payload.draft, original);
      if (action === 'export') assert.equal(payload.overwrite, false);
      paths.push(payload.path);
      if (paths.length === 1) throw new BackendError('io_error', reason);
      return action === 'import' ? { draft: original, changes: [] } : { path: payload.path };
    } } as Backend;
    const session = new Session(state, backend);
    state.key({ key: 'return' }, 64, 18);
    state.key({ key: 'u', ctrl: true }, 64, 18);
    state.key({ key: '/draft.json', paste: true }, 64, 18);
    state.key({ key: 'home' }, 64, 18);
    state.key({ key: 'right' }, 64, 18);
    const input = state.input;
    assert.equal(input?.kind, 'path');
    const caret = input.edit!.cursor;
    await session.key({ key: 'return' }, 64, 18);
    assert.equal(state.input, input);
    assert.equal(input.edit!.cursor, caret);
    const failed = plain(state, 64, 18).join('\n');
    assert.ok(failed.includes(reason));
    assert.ok(failed.includes('Enter ' + t(action === 'import' ? 'ui.hints.read_file' : 'ui.hints.export_new_file', 'en')));
    assert.deepEqual(e.draft, original);
    assert.deepEqual(e.history, history);
    state.key({ key: 'x' }, 64, 18);
    await session.key({ key: 'return' }, 64, 18);
    assert.deepEqual(paths, ['/draft.json', '/xdraft.json']);
    assert.equal(state.input, null);
    assert.equal(!!e.review, action === 'import');
    assert.deepEqual(e.draft, original);
    assert.deepEqual(e.history, history);
  }
});

test('external review selects, previews, cancels and accepts without invoking Save', () => {
  for (const language of LANGUAGES) {
    const state = fixture(language), base = structuredClone(state.editor.draft), incoming = structuredClone(base);
    incoming.display.theme = 'light'; incoming.host.padding = 7;
    const open = () => { state.editor.review = createReview({ draft: incoming, changes: differences(base, incoming) }, base); };
    open(); state.key({ key: 's' }, 80, 24);
    assert.deepEqual(state.editor.review!.result.draft, base);
    for (let i=0; i<IMPORT_FIELDS.indexOf('theme'); i++) state.key({ key: 'down' }, 80, 24);
    state.key({ key: 'space' }, 80, 24);
    assert.equal(state.editor.review!.result.draft.display.theme, 'light');
    assert.equal(state.key({ key: 'a' }), null); assert(state.editor.review);
    for (const [width,height] of [[32,12],[40,16],[80,24],[120,30]])
      assert(frame(state,width!,height!).rows.every(row=>displayWidth(row.map(span=>span.text).join(''))===width));
    state.key({ key: 'g', ctrl: true }); assert.deepEqual(state.editor.draft, base);
    open(); state.key({ key: 's' });
    for (let i=0; i<IMPORT_FIELDS.indexOf('theme'); i++) state.key({ key: 'down' });
    state.key({ key: 'space' }); state.key({ key: 'return' });
    assert.equal(state.key({ key: 'a' }), null);
    assert.equal(state.editor.review, null); assert.equal(state.editor.draft.display.theme, 'light');
    assert.equal(state.editor.draft.host.padding, base.host.padding);
    assert.deepEqual(state.editor.baseline.draft, base);
  }
});

test('import mode, selected fields and file stay visible while Enter reviews the selection', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = fixture(language), e = state.editor;
    e.page = 'settings'; e.setting = 'import-file';
    e.shortcuts.snapshot.bindings = { save: 'Z' };
    const base = structuredClone(e.draft), incoming = structuredClone(base);
    incoming.display.use_colors = !base.display.use_colors;
    incoming.host.padding = 7;
    const origin = '/long-directory-with-a-common-prefix/another-project/selection.json';
    e.review = createReview({ draft: incoming, changes: differences(base, incoming) }, base, origin);
    const key = (key: string) => state.key({ key }, 64, 18);
    const screen = () => plain(state, 64, 18).join('\n');
    assert(screen().includes(t('review.mode.full', language)) && screen().includes('selection.json'));
    key('s'); key('down'); key('down'); key('space');
    assert(screen().includes('Enter ' + t('ui.hints.review', language)));
    assert(!screen().includes('Enter ' + t('ui.hints.details', language)));
    assert(screen().includes('selection.json') && screen().includes(t('review.mode.selective', language, { count: 1 })));
    key('return');
    assert(screen().includes(t('review.fields.use_colors', language)));
    key('end');
    assert(screen().replace(/\s+/gu, '').includes(origin));
    key('a');
    assert.equal(e.draft.display.use_colors, incoming.display.use_colors);
    assert.equal(e.draft.host.padding, base.host.padding);
    assert.deepEqual(e.baseline.draft, base);
    assert.equal(state.localized.message?.key, 'review.accepted_file');
    assert.equal(state.localized.message?.params.save, 'Z');
    assert.equal(e.history.undo.length, 1);
  }
});

test('expanded import describes added components and an empty selection cannot change the draft', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = fixture(language), e = state.editor;
    const base = structuredClone(e.draft), incoming = structuredClone(e.draft);
    incoming.display.instances.push({ id: 'test-text', type_id: 'text', enabled: true, options: defaultItem(), text: 'Build queue' });
    e.review = createReview({ draft: incoming, changes: differences(base, incoming) }, base);
    const key = (key: string) => state.key({ key }, 64, 18);
    const screen = () => plain(state, 64, 18).join('\n');
    key('return');
    assert(screen().includes(t('review.value.absent', language)));
    assert(screen().includes('Build queue'));
    assert(!screen().includes('"type_id"'));
    key('s'); key('return'); key('a');
    assert(e.review);
    assert(screen().includes(t('review.empty_selection', language)));
    assert.deepEqual(e.draft, base);
    assert.equal(e.history.undo.length, 0);
    key('f'); key('a');
    assert.equal(e.review, null);
    assert.equal(e.history.undo.length, 1);
    assert.equal(e.draft.display.instances.at(-1)!.text, 'Build queue');
    assert.deepEqual(e.baseline.draft, base);
  }
});

test('expanded changes identify same-type and same-label instances, including removals', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = fixture(language), base = structuredClone(state.editor.draft);
    for (const [id, label] of [['slot-a', 'North'], ['slot-b', 'South'], ['slot-c', 'South']] as const)
      base.display.instances.push({ id, type_id: 'text', enabled: true, text: '', options: { ...defaultItem(), label } });
    const incoming = structuredClone(base);
    incoming.display.instances.find(node => node.id === 'slot-a')!.enabled = false;
    incoming.display.instances.find(node => node.id === 'slot-b')!.enabled = false;
    incoming.display.instances = incoming.display.instances.filter(node => node.id !== 'slot-c');
    const review = state.editor.review = createReview({ draft: incoming, changes: differences(base, incoming) }, base);
    state.key({ key: 'return' }, 64, 18);
    let screens = '';
    for (let index = 0; index < 6; index++) {
      screens += plain(state, 64, 18).join('\n');
      state.key({ key: 'pagedown' }, 64, 18);
    }
    for (const instance of ['North (slot-a)', 'South (slot-b)', 'South (slot-c)']) assert(screens.includes(instance));
    assert.equal(state.editor.review, review);
    assert.equal(state.editor.modified, false);
  }
});
