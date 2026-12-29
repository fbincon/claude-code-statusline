import assert from 'node:assert/strict';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { ICON_DISPLAY_SCHEMA, validateDisplay, type storageDisplay } from '@fbincon/statusline-core/config/display';
import type { ApplyResult, Draft } from '@fbincon/statusline-core/contracts/ui';
import { iconNameKey } from '@fbincon/statusline-core/icons';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { back, enter, home, open, select, snapshot, type EditorJourney } from './terminal.js';

const model = 'model-with-effort';
const personal = '🧠', inherited = '🤖';

export async function iconPresetsJourney(j: EditorJourney): Promise<void> {
    const translate = (key: string) => t(key, j.language);
    const name = translate('items.main.model-with-effort.label');
    const choose = translate('icons.choose'), follow = translate('icons.inherit');
    const candidate = personal + ' ' + translate(iconNameKey(personal));
    const title = translate('native.ui.client.draw.configure_status_line');
    const path = rolePath(j.config, 'display'), initial = snapshot(path);
    assert(initial);
    const display = JSON.parse(initial.bytes.toString('utf8')) as ReturnType<typeof storageDisplay>;
    assert.equal(display.schema_version, ICON_DISPLAY_SCHEMA);
    assert.equal(display.formatting.icons, 'featured');
    const selectedIcon = (draft: Draft | undefined) => draft?.display.instances.find(row => row.id === model)?.options.icon;
    const effort = translate('statusline.values.effort.high');
    const sample = (glyph: string, icon: string | null, after: number) => j.until(screen => j.requests().slice(after).some(row =>
        row.operation === 'preview' && row.phase === 'complete' && row.status === 0 && selectedIcon(row.payload?.draft) === icon &&
        row.sample?.main.some(text => text.includes(glyph + ' claude-opus ' + effort) && screen.includes(text.trim()))),
        'installed sample is visible with ' + glyph);
    const edit = async () => {
        await select(j, name);
        await j.key('\x05', 'open the model component details');
        await j.until(screen => screen.includes(choose), 'component details expose icon selection');
        await open(j, choose);
    };
    const save = async (icon: string | null, count: number) => {
        await j.key(back, 'return to the configured list');
        await j.key(j.external ? '\x13' : 's', 'save the icon selection');
        await j.until(() => j.requests().some(row => row.operation === 'apply' && row.phase === 'complete' && row.result?.changed &&
            selectedIcon(row.result.draft) === icon), 'observed an installed save for the selected icon');
        assert.equal(j.requestCount('apply'), count);
        const apply = j.requests().filter(row => row.operation === 'apply' && row.phase === 'complete' && row.result?.changed).at(-1)?.result as ApplyResult;
        const expected = structuredClone(display);
        expected.instances.find(row => row.id === model)!.options.icon = icon;
        const current = snapshot(path);
        assert(current);
        assert.equal(current.mode, initial.mode);
        assert.deepEqual(JSON.parse(current.bytes.toString('utf8')), expected);
        assert.deepEqual(apply.draft.display, validateDisplay(expected));
    };

    await sample(inherited, null, 0);
    await edit();
    await j.until(() => j.selected(follow), 'the inherited icon is the active choice');
    let after = j.requests().length;
    await select(j, candidate);
    await sample(personal, personal, after);
    j.frame('icon-choice-preview');
    assert.deepEqual(snapshot(path), initial);
    after = j.requests().length;
    await j.key(back, 'cancel the provisional icon');
    await j.until(() => j.selected(choose), 'cancelling restores the original detail selection');
    await sample(inherited, null, after);
    assert(!j.read().includes(title + ' *'));
    assert.equal(j.requestCount('apply'), 0);
    assert.deepEqual(snapshot(path), initial);

    await open(j, choose);
    await select(j, candidate);
    await j.key(enter, 'fix the selected graphic for this component');
    await j.until(screen => screen.includes(title + ' *'), 'the explicit icon is staged in the draft');
    assert.deepEqual(snapshot(path), initial);
    await save(personal, 1);

    after = j.requests().length;
    await j.reopenSaved();
    await sample(personal, personal, after);
    await edit();
    await j.until(() => j.selected(candidate), 'the saved icon is selected on reopening');
    j.frame('fixed-icon-reopened');
    after = j.requests().length;
    await j.key(home, 'preview following the global icon style again');
    await sample(inherited, null, after);
    await j.key(enter, 'restore inheritance for the component');
    await save(null, 2);
    after = j.requests().length;
    await j.reopenSaved();
    await sample(inherited, null, after);
    j.evidence('icon-preset-roundtrip', { component: model, inherited, personal, restored: true, saves: 2 });
}
