import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { EDITOR_SHORTCUTS_FILENAME, type ShortcutDocument } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { back, clear, end, enter, snapshot, type EditorJourney } from './terminal.js';

export type ShortcutEditor = Pick<EditorJourney, 'external' | 'language' | 'key' | 'until' | 'read' | 'selected'>;
type TerminalPeer = (label: string, scenario: (peer: ShortcutEditor) => Promise<void>) => Promise<void>;
const tab = '\t', reverseTab = '\x1b[Z', left = '\x1b[D', right = '\x1b[C', remove = '\x1b[3~', f5 = '\x1b[15~';
const shiftSave = '\x1b[115;6u', controlSave = '\x13';
const tr = (j: ShortcutEditor, key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);
const action = (j: ShortcutEditor, id: string) => tr(j, 'shortcuts.action.' + id);
const file = (j: EditorJourney) => join(j.config, EDITOR_SHORTCUTS_FILENAME);
const expectFile = (j: EditorJourney, value: ShortcutDocument) =>
    assert.deepEqual(JSON.parse(readFileSync(file(j), 'utf8')), value);

function flattened(j: ShortcutEditor, screen: string) {
    // The native host adds a chat column and pane borders to the editor cells.
    return (j.external ? screen : screen.split('\n').map(row => row.split('│').filter(part => part.trim()).at(-1) ?? row).join('\n'))
        .replace(/[\s│]/gu, '');
}

async function openShortcuts(j: ShortcutEditor) {
    const label = tr(j, 'settings.keyboard-shortcuts');
    await j.key(j.external ? tab.repeat(3) : '4', 'open editor settings');
    // In basic Settings the shortcuts row is last. Wait for the redraw after
    // End before sending further input, including to the concurrent peer.
    await j.key(end, 'go to the last editor setting');
    await j.until(() => j.selected(label), 'shortcut setting selected');
    await j.key(enter, 'open keyboard shortcuts');
    await j.until(() => j.selected(action(j, 'save')), 'save shortcut selected');
}

async function leaveShortcuts(j: ShortcutEditor) {
    await j.key(back, 'leave shortcuts');
    await j.key(j.external ? tab : '1', 'return to Main');
    await j.until(screen => screen.includes(tr(j, 'composition.configured_title')), 'configured components visible');
}

async function filter(j: ShortcutEditor, query: string) {
    await j.key('/', 'open the shortcut filter');
    const help = tr(j, 'shortcuts.filter-help', { enter: 'Enter', back: 'Ctrl+G', clear: 'Ctrl+U' });
    await j.until(screen => flattened(j, screen).includes(flattened(j, help)), 'the shortcut filter is accepting input');
    await j.key(clear + query + enter, 'filter keyboard shortcuts by ' + query);
    await j.until(screen => screen.includes(tr(j, 'shortcuts.filter') + ' ' + query), 'shortcut filter is active');
}

async function recordKey(j: ShortcutEditor, id: string, bytes: string, name: string) {
    const label = action(j, id);
    await j.until(() => j.selected(label), label + ' selected');
    await j.key(enter, 'record ' + label);
    await j.until(screen => screen.includes(tr(j, 'shortcuts.capture-action', { action: label })), 'waiting for ' + label + ' key');
    await j.key(bytes, 'record ' + name + ' for ' + label);
}

async function saveShortcuts(j: ShortcutEditor) {
    await j.key(tab + enter, 'save staged keyboard shortcuts');
    await j.until(screen => screen.includes(tr(j, 'shortcuts.saved')), 'shortcut save confirmed');
}

function isActiveRow(screen: string, label: string, key?: string): boolean {
    return screen.split('\n').some(row => row.split('│').some(part => part.trimStart().startsWith('› ' + label) &&
        (key === undefined || part.includes(key))));
}

export async function shortcutModifierJourney(j: EditorJourney): Promise<void> {
    assert(!j.external);
    const title = tr(j, 'native.ui.client.draw.configure_status_line');
    const display = join(j.config, CONFIG_FILENAME), before = snapshot(display)!;
    const original = JSON.parse(before.bytes.toString('utf8'));
    assert.equal(original.instances[0].enabled, true);
    const writes = j.requestCount('set_editor_shortcuts');
    await openShortcuts(j);
    await recordKey(j, 'save', shiftSave, 'Ctrl+Shift+S (CSI u)');
    await j.until(screen => flattened(j, screen).includes(flattened(j, tr(j, 'shortcuts.unsupported-modifiers'))),
        'the Client identifies the unsupported modifier during capture');
    assert.equal(j.requestCount('set_editor_shortcuts'), writes);
    assert.equal(snapshot(file(j)), null);
    j.frame('modified-key-refused');
    await j.key(controlSave, 'record ordinary Ctrl+S');
    await saveShortcuts(j);
    expectFile(j, { schema_version: 1, bindings: { save: 'Ctrl+S' } });
    await leaveShortcuts(j);

    await j.key(' ', 'disable the selected component in the draft');
    await j.until(screen => screen.includes(title + ' *'), 'the draft is dirty');
    const applies = j.requestCount('apply');
    await j.key(shiftSave + '\x14', 'try modified save, then open changes and history');
    await j.until(screen => screen.includes(tr(j, 'history.title')) && screen.includes(title + ' *'),
        'history shows the retained draft after the modified key');
    assert.equal(j.requestCount('apply'), applies);
    assert.deepEqual(snapshot(display), before);
    await j.key(back, 'return to the draft');
    await j.key(controlSave, 'ordinary Ctrl+S saves the draft');
    await j.until(screen => j.requestCount('apply') === applies + 1 && !screen.includes(title + ' *') &&
        JSON.parse(readFileSync(display, 'utf8')).instances[0].enabled === false, 'ordinary Ctrl+S published the edited component');
    assert.equal(snapshot(display)?.mode, before.mode);

    await openShortcuts(j);
    await filter(j, 'close-picker');
    await recordKey(j, 'close-picker', '\x12', 'Ctrl+R');
    await saveShortcuts(j);
    expectFile(j, { schema_version: 1, bindings: { save: 'Ctrl+S', 'close-picker': 'Ctrl+R' } });
    await j.key(tab, 'return focus to the shortcut list');
    await filter(j, 'Ctrl+T');
    await j.until(screen => screen.split('\n').some(row => /(?:^|[│ ])(?:› )?Redo\s+.*Ctrl\+T/u.test(row)),
        'search by Ctrl+T shows the active catalog Redo key');
    j.frame('fallback-search');
    await leaveShortcuts(j);

    await j.key(' ', 'enable the component again in the draft');
    await j.until(screen => screen.includes(title + ' *'), 'a change is available to undo');
    await j.key('\x1f', 'undo the enable');
    await j.until(screen => screen.includes(title) && !screen.includes(title + ' *'), 'the edit is available to redo');
    await j.key('a', 'open the component catalog');
    await j.until(screen => screen.includes(tr(j, 'composition.picker')) && screen.includes('Ctrl+T ' + tr(j, 'ui.hints.redo')),
        'the catalog shows the alternate Redo key');
    await j.key('\x14', 'Ctrl+T redoes the edit in the catalog');
    await j.until(screen => screen.includes(title + ' *') && screen.includes(tr(j, 'composition.picker')), 'the redo remains in the catalog');
    j.frame('catalog-redo');
    await j.key('\x12', 'Ctrl+R closes the catalog');
    await j.until(screen => screen.includes(tr(j, 'composition.configured_title')) && !screen.includes(tr(j, 'composition.picker')),
        'the remapped key returned to configured components');
    assert.equal(j.requestCount('apply'), applies + 1);
    await j.key(controlSave, 'save the restored display');
    await j.until(screen => j.requestCount('apply') === applies + 2 && !screen.includes(title + ' *') &&
        JSON.parse(readFileSync(display, 'utf8')).instances[0].enabled === true, 'the original component is saved again');
    assert.deepEqual(JSON.parse(readFileSync(display, 'utf8')), original);
    assert.equal(snapshot(display)?.mode, before.mode);
}

export async function scopedShortcutJourney(j: EditorJourney, terminal: TerminalPeer): Promise<void> {
    assert(!j.external);
    const before = snapshot(join(j.config, CONFIG_FILENAME));
    const shared = { schema_version: 1, bindings: { save: 'Z' } } as const;
    const scoped = { schema_version: 2, bindings: { save: 'Z', terminal: { save: 'F5', 'preview-scenario': 'Delete' } } } as const;
    const applies = j.requestCount('apply');
    await openShortcuts(j);
    await j.key(right, 'select the terminal scope in Client');
    await j.until(screen => isActiveRow(screen, action(j, 'save'), 'Z'), 'Client initially sees the inherited terminal key');
    await terminal('terminal-sets-scopes', async peer => {
        await peer.until(screen => screen.includes('Z ' + tr(peer, 'ui.hints.save_and_exit')), 'the external editor initially inherits Z');
        await openShortcuts(peer);
        await peer.key(right, 'choose the terminal-only scope');
        const scope = tr(peer, 'shortcuts.terminal-short');
        const binding = (value: string) => tr(peer, 'shortcuts.scope-binding', { binding: value });
        await peer.until(screen => screen.includes('[› ' + scope + ']') && screen.includes(binding(tr(peer, 'colors.inherit'))),
            'the terminal scope inherits the shared key');
        await recordKey(peer, 'save', f5, 'F5');
        await peer.until(screen => screen.includes('[› ' + scope + ']') && screen.includes(binding('F5')),
            'F5 is staged for the terminal only');
        await peer.key('?', 'view effective keys before and after saving');
        await peer.until(screen => screen.includes(tr(peer, 'shortcuts.review-page-bindings')) &&
            screen.includes('Z → F5') && screen.includes(tr(peer, 'shortcuts.review-binding-sources')),
        'the shortcut review distinguishes effective keys and where the binding comes from');
        expectFile(j, shared);
        await peer.key(back, 'return to the same scope and selection');
        await peer.until(screen => screen.includes('[› ' + scope + ']') && isActiveRow(screen, action(peer, 'save'), 'Z'),
            'the terminal scope and saved key survive the read-only review');
        await filter(peer, 'preview-scenario');
        await recordKey(peer, 'preview-scenario', remove, 'Delete');
        expectFile(j, shared);
        await saveShortcuts(peer);
        expectFile(j, scoped);
        await leaveShortcuts(peer);
        await peer.until(screen => screen.includes('F5 ' + tr(peer, 'ui.hints.save_and_exit')), 'F5 is active in the terminal');
        await peer.key('\x1b[15;2~' + remove, 'try Shift+F5, then use the Delete preview shortcut');
        await peer.until(screen => screen.split('\n').some(row => row.includes(tr(peer, 'preview.subject.draft')) &&
            row.includes(tr(peer, 'preview.scenario.warning'))), 'Delete reached the preview action after Shift+F5');
        assert.equal(j.requestCount('apply'), applies);
        assert.deepEqual(snapshot(join(j.config, CONFIG_FILENAME)), before);
        await peer.key(f5, 'save and exit using the remapped F5');
    });
    assert.equal(j.requestCount('apply'), applies + 1);
    assert.deepEqual(snapshot(join(j.config, CONFIG_FILENAME)), before);
    assert(isActiveRow(j.read(), action(j, 'save'), 'Z'), 'Client changed before reloading');

    const reads = j.requestCount('read_editor_shortcuts');
    await j.key(reverseTab + enter, 'read the saved external changes in Client');
    await j.until(screen => screen.includes(tr(j, 'shortcuts.reloaded')) && j.requestCount('read_editor_shortcuts') === reads + 1,
        'the open Client reloads the shortcut map');
    await j.key(tab, 'return to the terminal scope list');
    await j.until(screen => isActiveRow(screen, action(j, 'save'), 'F5'), 'Client shows the terminal-only F5 override after reading');
    j.frame('scopes-after-read');
    await j.key(right + '\x7f', 'restore only the Client preset with Backspace');
    await saveShortcuts(j);
    expectFile(j, { ...scoped, bindings: { ...scoped.bindings, native: { save: null } } });
    await leaveShortcuts(j);
    await j.until(screen => /\bS +save\b/u.test(screen) && !/\bZ +save\b/u.test(screen), 'the native preset is active');

    await openShortcuts(j);
    await j.key(left + remove, 'return the Client override to inheritance with Delete');
    await saveShortcuts(j);
    expectFile(j, scoped);
    await leaveShortcuts(j);
    await j.until(screen => /\bZ +save\b/u.test(screen), 'the Client inherits the shared key again');

    await openShortcuts(j);
    await j.key(right + remove, 'remove the terminal F5 override');
    await filter(j, 'preview-scenario');
    await j.until(() => j.selected(action(j, 'preview-scenario')), 'terminal preview action selected');
    await j.key(remove, 'remove the terminal Delete override');
    await saveShortcuts(j);
    expectFile(j, shared);
    await leaveShortcuts(j);
    await terminal('terminal-inherits-again', async peer => {
        await peer.until(screen => screen.includes('Z ' + tr(peer, 'ui.hints.save_and_exit')), 'terminal inherits Z after reopening');
        await peer.key('\x1b', 'close the clean external editor');
    });
    assert.equal(j.requestCount('apply'), applies + 1);
    assert.deepEqual(snapshot(join(j.config, CONFIG_FILENAME)), before);
}

export async function narrowShortcutConflictJourney(j: EditorJourney): Promise<void> {
    assert(j.external);
    const before = snapshot(file(j)), display = snapshot(join(j.config, CONFIG_FILENAME));
    const writes = j.requestCount('set_editor_shortcuts'), applies = j.requestCount('apply');
    await openShortcuts(j);
    await filter(j, 'save');
    await recordKey(j, 'save', '\x01', 'Ctrl+A');
    j.resize(32, 12);
    await j.until(screen => screen.includes(tr(j, 'shortcuts.filter') + ' save') && screen.includes('Ctrl+A'),
        'the staged conflict is visible with the filter at 32×12');
    await j.key(tab + enter, 'try saving the conflicting bindings');
    const conflict = tr(j, 'shortcuts.conflicts'), save = action(j, 'save'), other = action(j, 'add-item');
    const fullConflict = (screen: string) => {
        const text = flattened(j, screen);
        return [conflict, 'Ctrl+A', save, other, tr(j, 'composition.configured_title')]
            .every(part => text.includes(flattened(j, part)));
    };
    await j.until(fullConflict, 'save opens readable conflict details for both actions and the affected page');
    j.frame('compact-conflict');
    assert.equal(j.requestCount('set_editor_shortcuts'), writes);
    assert.equal(j.requestCount('apply'), applies);
    assert.deepEqual(snapshot(file(j)), before);

    await j.key(back, 'return to the staged conflict');
    await j.until(screen => screen.includes(tr(j, 'shortcuts.filter') + ' save'), 'the conflict review preserves the filter');
    await j.key('?', 'open conflict details directly');
    await j.until(fullConflict, 'the details shortcut shows the same conflict at 32×12');
    await j.key(enter, 'jump to the other action from the conflict');
    j.resize(120, 32);
    await j.until(() => j.selected(other), 'the other action is selected after the jump');
    await j.key(back, 'return to the original filtered action');
    await j.until(screen => screen.includes(tr(j, 'shortcuts.filter') + ' save') && j.selected(save), 'jump preserves filter and selection');
    await j.key(remove, 'clear the conflicting staged save key');
    await leaveShortcuts(j);
    assert.equal(j.requestCount('set_editor_shortcuts'), writes);
    assert.equal(j.requestCount('apply'), applies);
    assert.deepEqual(snapshot(file(j)), before);
    assert.deepEqual(snapshot(join(j.config, CONFIG_FILENAME)), display);
}
