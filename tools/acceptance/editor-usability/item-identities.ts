import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultDisplay, defaultItem } from '@fbincon/statusline-core/config/display';
import type { DisplayDraft, Draft, InstanceDraft } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { back, captureWhen, clear, down, end, enter, home, open, snapshot, up, type EditorJourney } from './terminal.js';

const labels = ['Shelf A', 'Shelf B'] as const;
const ids = ['shelf-a', 'shelf-b'] as const;
const mainMarker = 'MAIN-SAMPLE', agentMarker = 'AGENT-SAMPLE';
const filename = (id: string) => 'disable-' + id + '.json';

export function prepareItemIdentities(draft: Draft, project: string): void {
    const display = defaultDisplay();
    display.instances = ids.map((id, index) => ({
        id, type_id: 'text', enabled: true, text: index === 0 ? mainMarker : 'SECOND',
        options: { ...defaultItem(), label: labels[index]! },
    }));
    const agentName: InstanceDraft = { id: 'agent-name', type_id: 'name', enabled: true, text: null, options: defaultItem() };
    display.subagents.instances = [agentName, {
        id: 'agent-caption', type_id: 'text', enabled: true, text: agentMarker, options: defaultItem(),
    }];
    draft.display = display;
    for (const [index, id] of ids.entries()) {
        const incoming = structuredClone(display);
        incoming.instances[index]!.enabled = false;
        writeFileSync(join(project, filename(id)), JSON.stringify(incoming) + '\n', { mode: 0o600 });
    }
}

export async function itemIdentitiesJourney(j: EditorJourney): Promise<void> {
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);
    const displayPath = join(j.config, 'claude-statusline.json');
    const settingsPath = join(j.config, 'settings.json');
    const initial = snapshot(displayPath)!, settings = snapshot(settingsPath);
    const originals = ids.map(id => snapshot(join(j.project, filename(id))));
    const expected = JSON.parse(initial.bytes.toString('utf8')) as DisplayDraft;
    const applies = j.requestCount('apply');
    const keepFiles = () => {
        assert.deepEqual(snapshot(displayPath), initial);
        assert.deepEqual(snapshot(settingsPath), settings);
        assert.equal(j.requestCount('apply'), applies);
    };
    if (j.external) {
        j.resize(64, 18);
        for (let i = 0; i < 3; i++) await j.key('\t', 'advance to Settings');
    } else await j.key('4', 'open Settings');
    const importLabel = tr('settings.import-file');
    await j.key(end, 'last Settings entry');
    for (let i = 0; i < 20 && !j.selected(importLabel); i++) await j.key(up, 'find Import file');
    assert(j.selected(importLabel), 'Import file must be selected\n' + j.read());
    for (const [index, id] of ids.entries()) {
        await j.key(enter, 'edit the import path');
        await j.key(clear, 'clear the previous path');
        await j.key(filename(id), 'enter the fixture for ' + labels[index]);
        await j.key(enter, 'read the proposed change');
        await j.until(screen => screen.includes(tr('review.sections.main')) && screen.includes('[+]'), 'main change loaded');
        await j.key(enter, 'expand the main changes');
        await captureWhen(j, 'import-' + id, labels[index]!, id, tr('review.sections.main'));
        keepFiles();
        await j.key(index === 0 ? back : 'a', index === 0 ? 'cancel the Shelf A change' : 'stage the Shelf B change');
        await j.until(screen => !screen.includes('[-] ' + tr('review.sections.main')), 'return from the import review');
        keepFiles();
    }
    await j.key(j.external ? '\t' : '1', 'return to Main');
    await captureWhen(j, 'main-before-group', tr('composition.configured_title'), mainMarker);

    await j.key('\x02', 'open component groups on Main');
    const scopeTitle = (scope: string) => tr('preview.group_scope', { scope: tr('composition.groups.' + scope) });
    await captureWhen(j, 'main-group-preview', scopeTitle('main'), mainMarker);
    await j.key(enter, 'switch the group to Subagents');
    await captureWhen(j, 'agent-group-preview', scopeTitle('subagent'), agentMarker);
    assert(!j.read().includes(mainMarker), 'Subagent preview still paints the main row');
    await open(j, tr('composition.groups.create'));
    await j.key(end, 'go to the group draft action');
    assert(j.selected(tr('composition.groups.apply')), 'The group action must apply to the draft');
    await j.key(enter, 'stage a group for the two subagent components');
    await captureWhen(j, 'group-staged', tr('composition.groups.title'), agentMarker);
    keepFiles();
    await j.key(back, 'return to Main with the staged agent group');
    await j.until(screen => screen.includes(tr('composition.configured_title')), 'main component list');
    await j.key(home, 'select Shelf A');
    await j.key('\x05', 'open Item format for Shelf A');
    for (const field of ['foreground', 'background'] as const) {
        const prefix = tr('fields.item.' + field + '.label').split('inherit')[0]!;
        await open(j, prefix);
        await captureWhen(j, 'color-' + field, tr('colors.' + field), labels[0], tr('colors.inherit'));
        await j.key(down, 'focus the terminal default color');
        await j.key(enter, 'choose the terminal default candidate');
        await j.key(field === 'foreground' ? back : '\x13', field === 'foreground' ? 'cancel the foreground candidate' : 'apply the background candidate to the draft');
        keepFiles();
    }
    await j.key(back, 'return to the main editor before explicit save');
    await j.until(screen => screen.includes(tr('composition.configured_title')), 'main page ready to save');
    await j.key(j.external ? '\x13' : 's', 'save the reviewed import, subagent group and background');
    await j.until(() => j.requestCount('apply') === applies + 1 && !initial.bytes.equals(snapshot(displayPath)!.bytes), 'one real display save completed');
    await j.reopenSaved();
    const stored = snapshot(displayPath)!;
    const display = JSON.parse(stored.bytes.toString('utf8')) as DisplayDraft;
    assert.equal(display.subagents.groups.length, 1);
    const group = display.subagents.groups[0]!;
    assert.deepEqual(group.member_ids, ['agent-name', 'agent-caption']);
    assert.equal(group.primary_id, 'agent-name');
    expected.subagents.groups = [group];
    expected.instances[0]!.options.background = 'default';
    expected.instances[1]!.enabled = false;
    assert.deepEqual(display, expected);
    assert.equal(stored.mode, initial.mode);
    assert.equal(j.requestCount('apply'), applies + 1);
    assert.deepEqual(snapshot(settingsPath), settings);
    assert.deepEqual(ids.map(id => snapshot(join(j.project, filename(id)))), originals);
    j.evidence('persisted-items', { group, items: display.instances, writes: 1, displayMode: stored.mode });
}
