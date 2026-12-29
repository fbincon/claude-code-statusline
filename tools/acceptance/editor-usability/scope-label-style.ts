import assert from 'node:assert/strict';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { SCOPE_LABEL_STYLE_SCHEMA, storageDisplay, validateDisplay } from '@fbincon/statusline-core/config/display';
import type { Draft, ScopeLabelStyle } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { selectSetting } from './navigation.js';
import { back, clear, enter, select, snapshot, type EditorJourney } from './terminal.js';

export function prepareScopeLabelStyle(draft: Draft, language: EditorJourney['language']): void {
    const display = draft.display;
    const model = display.instances.find(node => node.type_id === 'model-with-effort');
    assert(model?.enabled);
    display.instances = [model];
    display.groups = [];
    display.layout = { mode: 'auto', rows: [] };
    display.scope_labels = 'always';
    display.use_colors = true;
    display.statusline_language = language;
    display.separator_style = 'powerline';
}

export async function scopeLabelStyleJourney(j: EditorJourney): Promise<void> {
    const tr = (name: string) => t(name, j.language);
    const title = tr('native.ui.client.draw.configure_status_line');
    const label = 'Local session';
    const inherited: ScopeLabelStyle = { text: null, foreground: null, background: null };
    const custom: ScopeLabelStyle = { text: label, foreground: 'ansi:15', background: 'ansi:4' };
    const path = rolePath(j.config, 'display'), initial = snapshot(path);
    assert(initial);
    const baseline = validateDisplay(JSON.parse(initial.bytes.toString('utf8')));
    assert.equal(baseline.scope_labels, 'always');
    assert.deepEqual(baseline.scope_label_style, inherited);
    const sample = (style: ScopeLabelStyle, after: number) => j.until(screen =>
        j.requests().slice(after).some(row => row.operation === 'preview' && row.phase === 'complete' && row.status === 0 &&
            row.payload?.draft?.display.scope_label_style?.text === style.text &&
            row.payload?.draft?.display.scope_label_style?.foreground === style.foreground &&
            row.payload?.draft?.display.scope_label_style?.background === style.background &&
            row.sample?.main.some(line => line.includes(style.text ?? tr('statusline.scope.main')) && screen.includes(line.trim()))),
        'the main preview reflects the expected label style');
    const settings = () => j.key(j.external ? '\t\t\t' : '4', 'open Settings');
    const edit = async (field: keyof ScopeLabelStyle) => {
        const target = tr('fields.global.scope_label_style.' + field + '.label');
        await selectSetting(j, target, tr('settings.scope-label-' + field + '-short'));
        await j.key(enter, 'edit ' + target);
    };
    const setText = async (value: string) => {
        await edit('text');
        await j.key(clear, 'clear the text buffer');
        if (value) await j.key(value, 'enter customized label text');
        await j.key(enter, 'apply the text to the draft');
    };
    const chooseColor = async (field: 'foreground' | 'background', choice: string, apply = true) => {
        await edit(field);
        await j.until(screen => screen.includes(tr('colors.title')), 'the solid color selector is visible');
        await select(j, choice);
        await j.key(enter, 'preview ' + choice);
        if (apply) await j.key('\x13', 'apply the color candidate to the draft');
    };
    const save = async (style: ScopeLabelStyle, count: number) => {
        await j.key(j.external ? '\t' : '1', 'return to the configured components');
        await j.key(j.external ? '\x13' : 's', 'save display settings');
        await j.until(() => j.requests().filter(row => row.operation === 'apply' && row.phase === 'complete' &&
            row.status === 0 && row.result?.changed).length === count, 'the installed backend confirmed save ' + count);
        assert.equal(j.requestCount('apply'), count);
        const saved = snapshot(path);
        assert(saved);
        assert.equal(saved.mode, initial.mode);
        const config = JSON.parse(saved.bytes.toString('utf8'));
        assert.deepEqual(config, storageDisplay({ ...baseline, scope_label_style: style }));
        if (style.text !== null) assert.equal(config.schema_version, SCOPE_LABEL_STYLE_SCHEMA);
        else assert(!Object.hasOwn(config, 'scope_label_style'));
    };

    await sample(inherited, 0);
    await settings();
    await setText(label);
    await sample({ ...inherited, text: label }, 0);
    const afterText = j.requests().length;
    await chooseColor('foreground', 'ANSI 15', false);
    await sample({ ...custom, background: null }, afterText);
    j.frame('scope-label-color-candidate');
    assert.equal(j.requestCount('apply'), 0);
    assert.deepEqual(snapshot(path), initial);
    const afterCandidate = j.requests().length;
    await j.key(back, 'cancel the proposed foreground');
    await sample({ ...inherited, text: label }, afterCandidate);
    await chooseColor('foreground', 'ANSI 15');
    const afterForeground = j.requests().length;
    await chooseColor('background', 'ANSI 4');
    await sample(custom, afterForeground);
    j.frame('scope-label-custom-draft');
    assert.deepEqual(snapshot(path), initial);
    await save(custom, 1);
    let after = j.requests().length;
    await j.reopenSaved();
    await sample(custom, after);
    if (!j.external) await j.until(screen => !screen.includes(title + ' *'), 'the reopened draft matches the saved style');

    await settings();
    await setText('');
    await chooseColor('foreground', tr('colors.inherit'));
    await chooseColor('background', tr('colors.inherit'));
    await sample(inherited, after);
    await save(inherited, 2);
    after = j.requests().length;
    await j.reopenSaved();
    await sample(inherited, after);
    j.frame('scope-label-inherited-reopened');
    j.evidence('scope-label-style-roundtrip', { inherited, custom, saved: 2 });
}
