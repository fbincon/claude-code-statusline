import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { storageDisplay } from '@fbincon/statusline-core/config/display';
import { PROFILE_FORMAT, PROFILE_VERSION, validateProfiles } from '@fbincon/statusline-core/config/profiles';
import type { ConfigTarget, DisplayDraft, DisplayProfile, ProfileCollection, ReadResult } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { sha256 } from '../../build/files.js';
import { back, clear, enter, open, pageDown, snapshot, up, type EditorJourney } from './terminal.js';
import { beforeProjectReadFile } from './transport.js';

const concurrent = 'Concurrent-B', clean = 'Delete-Clean', dirty = 'Delete-Dirty', recovered = 'Recovered';

export function prepareProfileTargets(config: string, cli: (args: string[]) => string): void {
    const display = JSON.parse(readFileSync(rolePath(config, 'display'), 'utf8')) as DisplayDraft;
    // Giving B a distinct appearance detects adopting A's entire display onto B.
    display.use_colors = !display.use_colors;
    const portable = join(config, 'other-display.json');
    writeFileSync(portable, JSON.stringify({ format: PROFILE_FORMAT, version: PROFILE_VERSION, name: concurrent, display }), { mode: 0o600 });
    cli(['config', '--config-dir', config, 'profile', 'import', portable, '--json']);
    for (const name of [clean, dirty]) cli(['config', '--config-dir', config, 'profile', 'save', name, '--json']);
}

const tr = (j: EditorJourney, key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);
const profileFile = (j: EditorJourney) => rolePath(j.config, 'profiles');
function library(j: EditorJourney): ProfileCollection {
    return JSON.parse(readFileSync(profileFile(j), 'utf8')) as ProfileCollection;
}
function named(collection: ProfileCollection, name: string): DisplayProfile {
    const profile = collection.profiles.find(row => row.name === name);
    assert(profile, 'Missing scheme ' + name);
    return profile;
}
const writes = (j: EditorJourney) => ({ scheme: j.requestCount('profiles_apply'), display: j.requestCount('apply') });
const unrelated = (j: EditorJourney) => (['display', 'settings'] as const).map(role => snapshot(rolePath(j.config, role)));

function compact(text: string): string {
    return text.replace(/[\s│]+/gu, '');
}
function hasFact(j: EditorJourney, screen: string, fact: string): boolean {
    const pane = j.external ? screen : screen.split('\n').map(line => {
        const divider = line.indexOf('│');
        return divider < 0 ? '' : line.slice(divider + 1);
    }).join('\n');
    return compact(pane).includes(compact(fact));
}
async function readFacts(j: EditorJourney, name: string, facts: string[]): Promise<void> {
    const remaining = new Set(facts);
    for (let page = 0; page < 8; page++) {
        const screen = j.read();
        for (const fact of remaining) if (hasFact(j, screen, fact)) remaining.delete(fact);
        if (!remaining.size) { j.frame(name); return; }
        await j.key(pageDown, 'read the next page of ' + name);
    }
    assert.fail('Unreadable facts in ' + name + ': ' + [...remaining].join(' | ') + '\n' + j.read());
}
async function mainScreen(j: EditorJourney, name?: string): Promise<void> {
    await j.until(screen => screen.includes(tr(j, 'composition.configured_title')) && (!name || screen.includes(name)),
        'configured components' + (name ? ' for ' + name : ''));
}
async function manager(j: EditorJourney): Promise<void> {
    const requests = j.requests();
    const lastRead = requests.findLast(row => row.operation === 'read' && row.phase === 'complete' && row.status === 0 && row.result);
    const configuration = (lastRead?.result as ReadResult | undefined)?.configuration;
    assert(configuration, 'The edited display has a recorded target');
    const current = configuration.profile_name ?? tr(j, 'profiles.user');
    const currentRow = '› ' + tr(j, 'profiles.current_row') + ' · ';
    const action = 'Enter ' + tr(j, configuration.profile_id ? 'profiles.controls_actions' : 'profiles.controls_return');
    await j.key('\x0f', 'open configuration schemes');
    await j.until(screen => screen.includes(tr(j, 'profiles.title')) && screen.includes(action) &&
        screen.split('\n').some(line => line.includes(currentRow) && line.includes(current)) &&
        j.requests().slice(requests.length).some(row => row.operation === 'profiles_read' && row.phase === 'complete' && row.status === 0),
    'the loaded list selects the current scheme and shows its Enter action');
    if (configuration.profile_id) {
        const saved = library(j);
        assert(saved.profiles.some(row => row.id === configuration.profile_id && row.name === current));
        if (configuration.target.kind === 'project') assert(saved.bindings.some(row =>
            row.root === configuration.project_root && row.profile_id === configuration.profile_id));
    }
    j.frame('active-scheme-list-' + requests.length);
}
async function editFromList(j: EditorJourney, name: string): Promise<void> {
    await open(j, name);
    await j.until(screen => screen.includes(tr(j, 'profiles.action.edit')) && screen.includes(name), 'actions for ' + name);
    await open(j, tr(j, 'profiles.action.edit'));
}
async function edit(j: EditorJourney, name: string): Promise<void> {
    await manager(j);
    await editFromList(j, name);
    await mainScreen(j, name);
}
async function confirm(j: EditorJourney, action: 'delete' | 'save' | 'save_bind'): Promise<void> {
    assert(j.selected(tr(j, 'profiles.cancel')), 'Cancel must be selected before ' + action);
    await j.key(up, 'select the reviewed ' + action + ' action');
    assert(j.selected(tr(j, 'profiles.confirm_action.' + action)), 'The selected confirmation names ' + action);
    await j.key(enter, 'commit the reviewed ' + action);
}
async function resolve(j: EditorJourney): Promise<void> {
    await j.until(screen => screen.includes(tr(j, 'profiles.resolve_title')) && j.selected(tr(j, 'profiles.keep_draft')),
        'target decision opens with Keep draft selected');
}
async function chooseSaveTarget(j: EditorJourney): Promise<void> {
    const keyOnRow = j.external ? /Ctrl\+S/u : /(?:^|[\s·│])S(?:[\s/·]|$)/u;
    await j.until(screen => screen.split('\n').some(line => keyOnRow.test(line) && line.includes(tr(j, 'profiles.choose_save_target'))),
        'home explains what the active save key will do');
    await j.key(j.external ? '\x13' : 's', 'choose a save target using the advertised key');
    await resolve(j);
}
async function discardFor(j: EditorJourney, target: string): Promise<void> {
    await j.until(screen => screen.includes(tr(j, 'profiles.switch_title')) && j.selected(tr(j, 'profiles.cancel')),
        'switch to ' + target + ' requires a separate decision');
    await j.key(up, 'explicitly release this display draft');
    assert(j.selected(tr(j, 'profiles.discard_display')));
    await j.key(enter, 'use the display from ' + target);
    await mainScreen(j, target);
}
async function copy(j: EditorJourney, retainedFrom?: string): Promise<void> {
    await j.key(j.external ? '\x04' : 'd', 'duplicate the selected component into the draft');
    const mark = retainedFrom ? '* ' + tr(j, 'profiles.detached_target', { name: retainedFrom })
        : tr(j, 'native.ui.client.draw.configure_status_line') + ' *';
    await j.until(screen => screen.includes(mark), 'home shows a retained draft');
}
function assertCopies(before: DisplayDraft, after: DisplayDraft, count: number): void {
    const ids = new Set(before.instances.map(item => item.id));
    const additions = after.instances.filter(item => !ids.has(item.id));
    assert.equal(additions.length, count);
    assert.deepEqual(after.instances.filter(item => ids.has(item.id)), before.instances);
    for (const copy of additions) assert(before.instances.some(item =>
        isDeepStrictEqual({ ...copy, id: item.id }, item)), 'Only the identity of a duplicate may change');
    assert.deepEqual({ ...after, instances: before.instances }, before);
}
async function saveCopy(j: EditorJourney, name: string, expectedTarget: ConfigTarget): Promise<void> {
    const before = library(j), target = named(before, name), counter = writes(j), files = unrelated(j);
    await copy(j);
    await j.key(j.external ? '\x13' : 's', 'save the selected scheme once');
    await j.until(() => named(library(j), name).display.instances.length === target.display.instances.length + 1,
        'the component was written to ' + name);
    const after = library(j);
    const updated = named(after, name);
    assert.equal(updated.id, target.id);
    assertCopies(target.display, updated.display, 1);
    assert.deepEqual(after.profiles.filter(row => row.id !== target.id), before.profiles.filter(row => row.id !== target.id));
    assert.deepEqual(after.bindings, before.bindings);
    assert.deepEqual(unrelated(j), files);
    assert.deepEqual(writes(j), { ...counter, display: counter.display + 1 });
    const request = j.requests().filter(row => row.operation === 'apply' && row.phase === 'request').at(-1);
    assert.deepEqual(request?.payload?.target, expectedTarget, 'The save request addresses the reviewed target');
    if (!j.external) {
        const success = tr(j, 'native.save.display_saved_to', { name }).split(/[.。]/u)[0]!;
        await j.until(screen => screen.includes(success) && !screen.includes(tr(j, 'native.ui.client.draw.configure_status_line') + ' *'),
            'Native has received and displayed the successful save for ' + name);
    }
    await j.reopenSaved();
    await edit(j, name);
    assert.deepEqual(library(j), after);
    j.frame('reopened-' + name);
}

interface ControlledRead {
    root: string;
    before: { id: string; name: string };
    after: { id: string; name: string };
    beforeLibrary: ProfileCollection;
    afterLibrary: ProfileCollection;
    exitCode: number | null;
    argv: string[];
}
async function saveAndBind(j: EditorJourney, choice: 'saved' | 'project' | 'reread'): Promise<void> {
    const name = { saved: 'Reviewed-A', project: 'Second-A', reread: 'Readback-A' }[choice];
    const directory = join(j.project, 'bind-' + choice);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const root = realpathSync.native(directory), marker = join(j.config, beforeProjectReadFile);
    const before = library(j), counter = writes(j), files = unrelated(j);
    await manager(j);
    await open(j, tr(j, 'profiles.action.save_bind'));
    await j.until(screen => screen.includes(tr(j, 'profiles.field.name')), 'new scheme name field');
    await j.key(name, 'name the scheme ' + name);
    await j.key(enter, 'focus project path');
    await j.key(clear, 'replace suggested path');
    await j.key(root, 'enter the isolated project');
    await j.key(enter, 'review scheme and project');
    await j.until(screen => screen.includes(tr(j, 'profiles.confirm_title.save_bind')), 'binding confirmation opens');
    await readFacts(j, 'review-' + choice, [tr(j, 'profiles.confirm_scheme', { name }), root]);
    writeFileSync(marker, JSON.stringify({ root, expectedProfile: name,
        ...(choice === 'reread' ? { failRead: true } : { rebindTo: concurrent }) }), { mode: 0o600, flag: 'wx' });
    await confirm(j, 'save_bind');
    await resolve(j);
    const control = JSON.parse(readFileSync(marker + '.result.json', 'utf8')) as ControlledRead;
    const saved = named(control.beforeLibrary, name), other = named(before, concurrent);
    const actual = choice === 'reread' ? saved : other;
    const write = j.requests().filter(row => row.operation === 'profiles_apply' && row.phase === 'request').at(-1);
    assert.equal(write?.payload?.bind_path, root);
    assert(write?.payload?.display);
    assert.deepEqual(saved.display, storageDisplay(write.payload.display), 'A on disk contains the display reviewed by the user');
    assert.deepEqual(control.beforeLibrary.profiles.filter(profile => profile.id !== saved.id), before.profiles);
    assert.deepEqual(control.beforeLibrary.bindings.filter(binding => binding.root !== root), before.bindings);
    assert.equal(control.root, root);
    assert.deepEqual(control.before, { id: saved.id, name });
    assert.deepEqual(control.after, { id: actual.id, name: actual.name });
    assert.equal(control.exitCode, choice === 'reread' ? null : 0);
    assert.equal(control.beforeLibrary.bindings.find(row => row.root === root)?.profile_id, saved.id);
    assert.equal(control.afterLibrary.bindings.find(row => row.root === root)?.profile_id, actual.id);
    assert.deepEqual(control.beforeLibrary.profiles, control.afterLibrary.profiles);
    assert.deepEqual(library(j), control.afterLibrary);
    assert.deepEqual(unrelated(j), files);
    assert.deepEqual(writes(j), { ...counter, scheme: counter.scheme + 1 });
    await readFacts(j, 'decision-' + choice, [tr(j, 'profiles.saved_named', { name }),
        choice === 'reread' ? tr(j, 'profiles.project_unverified') : tr(j, 'profiles.project_uses', { name: concurrent })]);
    if (choice === 'saved') {
        await j.key(enter, 'keep the draft before choosing where to save');
        await mainScreen(j, name);
        await chooseSaveTarget(j);
        await open(j, tr(j, 'profiles.edit_saved', { name }));
        await mainScreen(j, name);
    } else if (choice === 'project') {
        await open(j, tr(j, 'profiles.open_project', { name: concurrent }));
        await discardFor(j, concurrent);
    } else {
        const reads = j.requestCount('read');
        await open(j, tr(j, 'profiles.recheck_project'));
        await mainScreen(j, name);
        assert.equal(j.requestCount('read'), reads + 1, 'Rechecking the project is one read');
    }
    assert.deepEqual(writes(j), { ...counter, scheme: counter.scheme + 1 });
    assert.deepEqual(library(j), control.afterLibrary);
    await saveCopy(j, choice === 'project' ? concurrent : name,
        choice === 'saved' ? { kind: 'profile', id: saved.id } : { kind: 'project', path: root });
    j.evidence('binding-' + choice, { control, before, after: library(j), beforeWrites: counter, afterWrites: writes(j) });
}

async function deletionReview(j: EditorJourney, name: string): Promise<void> {
    await manager(j);
    await open(j, name);
    await open(j, tr(j, 'profiles.action.delete'));
    await j.until(screen => screen.includes(tr(j, 'profiles.confirm_title.delete')) && j.selected(tr(j, 'profiles.cancel')),
        'the selected default cancels deleting ' + name);
    await readFacts(j, 'delete-review-' + name, [tr(j, 'profiles.confirm_scheme', { name }), tr(j, 'profiles.confirm_delete_current')]);
}
async function deleteTarget(j: EditorJourney, wasDirty: boolean): Promise<void> {
    const name = wasDirty ? dirty : clean;
    await edit(j, name);
    if (wasDirty) await copy(j);
    const before = library(j), old = named(before, name), raw = snapshot(profileFile(j)), counter = writes(j);
    await deletionReview(j, name);
    await j.key(enter, 'cancel deletion by accepting the default');
    await j.until(screen => screen.includes(tr(j, 'profiles.title')) && screen.includes(name), 'cancel returns to the scheme list');
    await j.key(back, 'return to the preserved editor');
    await mainScreen(j, name);
    assert.equal(j.read().includes(tr(j, 'native.ui.client.draw.configure_status_line') + ' *'), wasDirty);
    assert.deepEqual(snapshot(profileFile(j)), raw);
    assert.deepEqual(writes(j), counter);
    await deletionReview(j, name);
    await confirm(j, 'delete');
    await resolve(j);
    await readFacts(j, 'deleted-' + name, [tr(j, 'profiles.deleted_named', { name })]);
    const deleted = { ...before, profiles: before.profiles.filter(row => row.id !== old.id) };
    assert.deepEqual(library(j), deleted);
    await j.key(enter, 'retain the targetless draft on home');
    await mainScreen(j, name);
    if (wasDirty) await copy(j, name);
    await chooseSaveTarget(j);
    assert.deepEqual(writes(j), { ...counter, scheme: counter.scheme + 1 });
    assert.deepEqual(library(j), deleted);
    if (wasDirty) {
        await open(j, tr(j, 'profiles.action.save'));
        await j.until(screen => screen.includes(tr(j, 'profiles.field.name')), 'save the retained display to a named scheme');
        await j.key(recovered, 'name the recovered draft');
        await j.key(enter, 'review the new scheme');
        await j.until(screen => screen.includes(tr(j, 'profiles.confirm_title.save')) && screen.includes(recovered), 'recovery confirmation names the new scheme');
        await confirm(j, 'save');
        await mainScreen(j, recovered);
        const restored = library(j), replacement = named(restored, recovered);
        assert.notEqual(replacement.id, old.id);
        assertCopies(old.display, replacement.display, 2);
        assert.deepEqual(restored.profiles.filter(profile => profile.id !== replacement.id), deleted.profiles);
        assert.deepEqual(writes(j), { ...counter, scheme: counter.scheme + 2 });
        await saveCopy(j, recovered, { kind: 'profile', id: replacement.id });
    } else {
        await open(j, tr(j, 'profiles.choose_target'));
        await j.until(screen => screen.includes(tr(j, 'profiles.title')) && screen.includes(concurrent), 'select a replacement');
        await editFromList(j, concurrent);
        await discardFor(j, concurrent);
        assert.deepEqual(library(j), deleted);
        assert.deepEqual(writes(j), { ...counter, scheme: counter.scheme + 1 });
    }
    j.evidence('delete-' + name, { oldId: old.id, before, after: library(j), beforeWrites: counter, afterWrites: writes(j) });
}

export async function profileTargetsJourney(j: EditorJourney): Promise<void> {
    const files = unrelated(j), mode = statSync(profileFile(j)).mode;
    if (j.external) j.resize(64, 18);
    for (const choice of ['saved', 'project', 'reread'] as const) await saveAndBind(j, choice);
    await deleteTarget(j, false);
    await deleteTarget(j, true);
    assert.equal(statSync(profileFile(j)).mode, mode);
    assert.deepEqual(unrelated(j), files);
    const stored = library(j), beforeList = snapshot(profileFile(j));
    const final = JSON.parse(j.cli(['config', '--config-dir', j.config, 'profile', 'list', '--json'])) as ProfileCollection;
    // The CLI returns normalized drafts. Disk files retain the oldest
    // compatible display schema when a newer style is unused.
    assert.deepEqual(final.profiles, validateProfiles(stored).profiles);
    assert.deepEqual(final.profiles.map(profile => ({ ...profile, display: storageDisplay(profile.display) })), stored.profiles);
    assert.deepEqual(final.bindings, stored.bindings);
    assert.deepEqual(snapshot(profileFile(j)), beforeList);
    j.evidence('profile-files', { profileMode: mode, userFiles: files.map(file => file && { mode: file.mode, sha256: sha256(file.bytes) }), writes: writes(j) });
}
