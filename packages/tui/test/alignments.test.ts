import test from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { defaultItem } from '@fbincon/statusline-core/config/display';
import { alignmentControls, alignmentsView } from '@fbincon/statusline-core/editor/alignment-manager';
import { formRows, setFormValue } from '@fbincon/statusline-core/editor/forms';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { fixture, plain } from './fixtures.js';

test('Layout alignment controls select stable references in six languages and apply only to the draft', () => {
  for (const language of LANGUAGES) {
    const state = fixture(language), e = state.editor;
    e.draft.display.instances = ['a', 'b'].map(id => ({ id, type_id: 'text', enabled: true, text: id, options: defaultItem() }));
    e.draft.display.layout = { mode: 'explicit', rows: [['a'], ['b']] };
    const before = structuredClone(e.draft);
    e.page = 'layout'; e.setting = 'row-alignment';
    state.key({ key: 'return' }); assert(e.alignmentManager);
    for (const key of ['return', 'down', 'right', 'down', 'right', 'end', 'return']) state.key({ key });
    const alignment = e.draft.display.layout.alignments![0]!;
    assert.deepEqual(alignment.columns, [[{ kind: 'instance', id: 'a' }, { kind: 'instance', id: 'b' }]]);
    assert.equal(e.baseline.draft.display.layout.alignments, undefined);
    assert(plain(state, 80, 24).join('\n').includes(alignment.id));
    assert(alignmentsView(e, language, 20, 4).length <= 4);
    state.key({ key: 'escape' });
    const field = formRows(state).find(row => row.key === 'layout.mode')!;
    assert.equal(setFormValue(state, field, 'auto'), true);
    assert.deepEqual(e.structureProposal?.repairs.map(r=>r.id),[alignment.id]);
    assert.equal(e.draft.display.layout.mode,'explicit');state.key({key:'q'});assert.equal(e.changeReview,null);
    e.page = 'main'; e.selected.main = 'a';
    state.key({ key: 'x', ctrl: true });
    assert.deepEqual(e.structureProposal?.repairs.map(r=>r.id),[alignment.id]);
    assert.deepEqual(e.draft.display.instances, before.display.instances);state.key({key:'q'});
    e.page = 'layout'; e.setting = 'row-alignment'; state.key({ key: 'return' });
    const removal = () => { for (const key of ['return', 'down', 'return']) state.key({ key }); };
    const history = e.history.undo.length;
    removal();
    assert.equal(e.alignmentManager!.page, 'confirm');
    const confirm = plain(state, 80, 24).join('\n');
    assert(confirm.includes(alignment.id) && confirm.includes(t('composition.structure.keep', language)));
    state.key({ key: 'return' });
    assert.equal(e.history.undo.length, history);
    assert.deepEqual(e.draft.display.layout.alignments, [alignment]);
    for (const key of ['return', 'down', 'return', 'escape']) state.key({ key });
    assert.equal(e.history.undo.length, history + 1);
    assert.deepEqual(e.draft.display.layout.alignments, []);
    assert.equal(e.alignmentManager, null);
  }
});

test('unavailable alignments stay on the layout guidance and do not open a form', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = fixture(language), e = state.editor;
    const nodes = ['alpha', 'beta'].map(id => ({ id, type_id: 'text', enabled: true, text: id, options: defaultItem() }));
    e.draft.display.instances = nodes;
    for (const layout of [{ mode: 'auto', rows: [] }, { mode: 'explicit', rows: [['alpha', 'beta']] }] as const) {
      e.draft.display.layout = { mode: layout.mode, rows: layout.rows.map(row => [...row]) };
      const baseline = JSON.stringify(e.baseline), draft = JSON.stringify(e.draft);
      e.page = 'layout'; e.setting = 'row-alignment';
      const key = (key: string) => state.key({ key }, 64, 18);
      key('return');
      assert.equal(alignmentControls(e).enter, null);
      const screen = plain(state, 64, 18).join('\n');
      assert(screen.includes(t('alignment.scope', language, { mode: t('values.' + layout.mode, language) })));
      assert(!screen.includes(t('alignment.create', language)));
      key('end'); key('return');
      assert.equal(e.alignmentManager!.page, 'list');
      assert.equal(JSON.stringify(e.baseline), baseline);
      assert.equal(JSON.stringify(e.draft), draft);
      assert.equal(e.history.undo.length, 0);
      key('escape');
    }
  }
});

test('switching explicit multirow layout to automatic reviews row and alignment losses', () => {
  for (const language of ['en', 'zh-CN'] as const) for (const withAlignment of [false, true]) {
    const state = fixture(language), e = state.editor;
    const draft = structuredClone(e.baseline.draft), ids = draft.display.instances.map(node => node.id);
    draft.display.layout = { mode: 'explicit', rows: [[ids[0]!], ids.slice(1)], ...(withAlignment && { alignments: [
      { id: 'row-pair', columns: [[{ kind: 'instance', id: ids[0]! }, { kind: 'instance', id: ids[1]! }]] },
    ] }) };
    e.committed({ ...e.baseline, draft });
    e.page = 'layout'; e.setting = 'layout-mode';
    const key = (key: string) => state.key({ key }, 64, 18);
    key('right');
    assert(plain(state, 64, 18).join('\n').includes(t('layout.review_auto_title', language)));
    assert.equal(e.structureProposal?.confirmation?.key, withAlignment ? 'layout.confirm_automatic_alignments' : 'layout.confirm_automatic');
    assert.deepEqual(e.structureProposal?.repairs.map(item => item.id), withAlignment ? ['row-pair'] : []);
    key('return');
    assert.deepEqual(e.draft, draft);
    assert.equal(e.history.undo.length, 0);
    key('escape');
    assert.equal(e.changeReview, null);
    assert.deepEqual(e.draft, draft);
    key('right'); key('a');
    assert.equal(e.draft.display.layout.mode, 'auto');
    assert.equal(e.history.undo.length, 1);
    assert.deepEqual(e.baseline.draft, draft);
    key('right');
    assert.deepEqual(e.draft.display.layout.rows, [ids]);
    assert.deepEqual(e.draft.display.layout.alignments ?? [], []);
    assert(e.undo()); assert(e.undo());
    assert.deepEqual(e.draft, draft);
  }
});

test('a row boundary in automatic layout is reviewed and accepted as one draft edit', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const state = fixture(language), e = state.editor;
    e.page = 'layout';
    const ids = e.draft.display.instances.map(node => node.id);
    e.setting = 'break:' + ids[1]!;
    const key = (key: string) => state.key({ key }, 64, 18);
    const navigate = () => {
      key('return');
      assert.equal(e.structureProposal?.confirmation?.key, 'layout.confirm_auto_boundary');
      assert.equal(e.draft.display.layout.mode, 'auto');
      assert.equal(e.history.undo.length, 0);
      const screen = plain(state, 64, 18).join('\n');
      assert(screen.includes(t('layout.review_title', language)));
      assert(screen.includes(e.instanceLabel('main', ids[1]!, language)));
    };
    navigate(); key('escape');
    assert.equal(e.changeReview, null);
    assert.equal(e.baseline.draft.display.layout.mode, 'auto');
    navigate(); key('a');
    assert.equal(e.changeReview, null);
    assert.equal(e.draft.display.layout.mode, 'explicit');
    assert.deepEqual(e.draft.display.layout.rows, [[ids[0]], ids.slice(1)]);
    assert.equal(e.history.undo.length, 1);
    assert.equal(e.baseline.draft.display.layout.mode, 'auto');
    assert(e.undo());
    assert.equal(e.draft.display.layout.mode, 'auto');
  }
});
