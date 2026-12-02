import { expect, test } from 'claude-code/testing';
import { component, description, readResult, nodeText } from '../fixtures.ts';
import { Editor } from '../../lib/editor/draft.ts';
import { openAlignments, alignmentControls, alignmentsKey, alignmentsView } from '../../lib/editor/alignment-manager.ts';
import { t } from '../../lib/i18n/index.ts';
import { isDraft } from '../../lib/backend.ts';
import { LANGUAGES } from '../../lib/i18n/index.ts';
import { clientProps, type View } from '../../lib/session.ts';

test('native alignment manager survives the frozen Client port and keeps pending edits local', () => {
  for (const language of LANGUAGES) {
    const current = readResult();
    current.draft.display.instances = ['a', 'b'].map(id => ({ ...component('text'), id, text: id }));
    current.draft.display.layout = { mode: 'explicit', rows: [['a'], ['b']] };
    const e = new Editor(description(), current);
    openAlignments(e);
    for (const key of ['enter', 'down', 'right', 'down', 'right', 'end', 'enter']) alignmentsKey(e, { key });
    expect(isDraft(e.draft)).toBe(true);
    expect(e.draft.display.layout.alignments!.length).toBe(1);
    expect(current.draft.display.layout.alignments).toBeUndefined();
    const view: View = { editor: e, language, input: null, preview: null, preferences: [], preferencesError: '', error: '', previewError: '', previewBusy: false, message: '', busy: '', uncertain: false };
    const props = clientProps(view, 1, 1, 1, 80, 24);
    const snapshot = JSON.stringify(props);
    expect(nodeText(props.frame, props.frame.length - 1)).toContain(e.draft.display.layout.alignments![0]!.id);
    e.alignmentManager!.cursor = 1;
    expect(JSON.stringify(props)).toBe(snapshot);
    alignmentsKey(e, { key: 'escape' });
    expect(e.instanceAction('main', 'remove')).toBe(true);
    expect(e.structureProposal!.repairs[0]!.id).toBe(e.draft.display.layout.alignments![0]!.id);
    expect(e.draft.display.instances.length).toBe(2);
    expect(e.acceptProposal()).toBe(true);expect(e.draft.display.layout.alignments).toEqual([]);expect(e.undo()).toBe(true);expect(e.draft.display.instances.length).toBe(2);
  }
});

test('compact alignment reports unavailable rows and reviews the named relationship before removal', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const current = readResult();
    const nodes = ['member-one', 'member-two', 'member-three'].map(id => ({ ...component('text'), id, text: id }));
    current.draft.display.instances = nodes;
    const unavailable = new Editor(description(), current);
    openAlignments(unavailable);
    expect(alignmentControls(unavailable).enter).toBe(null);
    alignmentsKey(unavailable, { key: 'enter' });
    expect(unavailable.alignmentManager!.page).toBe('list');
    expect(unavailable.history.undo.length).toBe(0);

    current.draft.display.layout = { mode: 'explicit', rows: nodes.map(node => [node.id]), alignments: [
      { id: 'reviewed-relation', columns: [[{ kind: 'instance', id: nodes[0]!.id }, { kind: 'instance', id: nodes[1]!.id }]] },
    ] };
    const e = new Editor(description(), current);
    openAlignments(e);
    const key = (key: string) => alignmentsKey(e, { key }, language, 32, 7);
    const screen = () => alignmentsView(e, language, 32, 7).map(row => row.text).join('\n');
    key('end'); key('enter'); // With only one unused row the existing alignment is the last entry.
    expect(e.alignmentManager!.page).toBe('actions');
    expect(screen()).toContain('reviewed-relation');
    key('v'); key('end');
    expect(screen()).toContain('member-two');
    key('escape'); key('down'); key('enter');
    expect(e.alignmentManager!.page).toBe('confirm');
    expect(screen()).toContain(t('composition.structure.keep', language));
    expect(screen()).toContain(t('alignment.remove', language));
    key('enter');
    expect(e.history.undo.length).toBe(0);
    expect(e.draft.display.layout.alignments).toEqual(current.draft.display.layout.alignments);
    key('enter'); key('down'); key('enter');
    expect(e.history.undo.length).toBe(1);
    expect(e.draft.display.layout.alignments).toEqual([]);
    expect(e.baseline.draft.display.layout.alignments).toEqual(current.draft.display.layout.alignments);
  }
});
