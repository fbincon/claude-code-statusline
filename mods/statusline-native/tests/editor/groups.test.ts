import { expect, test } from 'claude-code/testing';
import { component, description, readResult } from '../fixtures.ts';
import { Editor } from '../../lib/editor/draft.ts';
import { openGroups, groupControls, groupsKey, groupsView } from '../../lib/editor/group-manager.ts';
import { isDraft } from '../../lib/backend.ts';
import { LANGUAGES, t } from '../../lib/i18n/index.ts';

test('native grouping uses the same draft-only create, cancel and copy operations', () => {
  for (const language of LANGUAGES) {
    const current = readResult(), decoration = component('text'); decoration.text = 'DECOR';
    current.draft.display.instances = [decoration, component('context-used')];
    const e = new Editor(description(), current);
    openGroups(e); e.groupManager!.cursor = 1; groupsKey(e, { key: 'enter' });
    e.groupManager!.cursor = 5; groupsKey(e, { key: 'enter' });
    expect(e.draft.display.groups.length).toBe(1);
    expect(isDraft(e.draft)).toBe(true);
    expect(current.draft.display.groups.length).toBe(0);
    expect(groupsView(e, language, 30, 5).length <= 5).toBe(true);
    e.groupManager!.cursor = 1; groupsKey(e, { key: 'enter' });
    e.groupManager!.cursor = 3; groupsKey(e, { key: 'enter' });
    expect(e.draft.display.groups.length).toBe(2);
    expect(e.draft.display.groups[1]!.primary_id !== e.draft.display.groups[0]!.primary_id).toBe(true);
    expect(isDraft(e.draft)).toBe(true);
    groupsKey(e, { key: 'escape' }); expect(e.groupManager).toBe(null);
  }
});

test('group controls account for explicit rows and preserve primary and members through ungroup review', () => {
  for (const language of ['en', 'zh-CN'] as const) {
    const current = readResult();
    const decoration = component('text'); decoration.text = 'DECOR';
    current.draft.display.instances = [decoration, component('context-used')];
    current.draft.display.layout = { mode: 'explicit', rows: [['text'], ['context-used']] };
    const unavailable = new Editor(description(), current);
    openGroups(unavailable);
    groupsKey(unavailable, { key: 'end' });
    expect(unavailable.groupManager!.cursor).toBe(0);
    expect(groupControls(unavailable).enter).toBe('composition.groups.switch_scope');
    expect(groupsView(unavailable, language, 32, 8).some(row => row.text.includes('Ctrl+B'))).toBe(true);
    groupsKey(unavailable, { key: 'enter' });
    expect(unavailable.groupManager!.scope).toBe('subagent');
    expect(unavailable.history.undo.length).toBe(0);

    current.draft.display.layout.rows = [['text', 'context-used']];
    current.draft.display.groups = [{ id: 'reviewed-group', member_ids: ['text', 'context-used'], primary_id: 'context-used', link_visibility: true, shared_powerline: false }];
    const e = new Editor(description(), current);
    openGroups(e);
    const key = (key: string) => groupsKey(e, { key }, null, language, 32, 7);
    const screen = () => groupsView(e, language, 32, 7).map(row => row.text).join('\n');
    key('down'); key('enter'); key('v'); key('end');
    expect(screen()).toContain('DECOR');
    key('escape'); key('end'); key('enter');
    expect(e.groupManager!.page).toBe('confirm');
    expect(screen()).toContain('reviewed-group');
    expect(screen()).toContain(t('composition.structure.keep', language));
    expect(screen()).toContain(t('composition.groups.ungroup', language));
    key('enter');
    expect(e.history.undo.length).toBe(0);
    key('enter'); key('down'); key('enter');
    expect(e.draft.display.groups).toEqual([]);
    expect(e.draft.display.instances).toEqual(current.draft.display.instances);
    expect(e.baseline.draft.display.groups).toEqual(current.draft.display.groups);
    expect(e.history.undo.length).toBe(1);
  }
});
