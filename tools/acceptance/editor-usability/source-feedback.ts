import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EDITOR_SHORTCUTS_FILENAME, EDITOR_SHORTCUTS_SCHEMA_VERSION, type Draft, type SourceJob, type SourceRegistry, type SourcesResult } from '@fbincon/statusline-core/contracts/ui';
import { SOURCE_FILENAME } from '@fbincon/statusline-core/extensions/model';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { prepareSourceJourney } from './sources.js';
import { back, captureWhen, down, enter, home, open, snapshot, type EditorJourney } from './terminal.js';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';

const source = 'audit-json', instance = 'audit-value', label = 'Audit value';
const feedbackCommand = 'review-command', sameTitle = 'Shared title', sameIds = ['meter-a', 'meter-b'];

export function prepareSourceFeedback(draft: Draft, project: string, existing: boolean, cli: (args: string[]) => string, config: string): void {
    prepareSourceJourney(draft, project, existing, cli);
    if (!existing) return;
    const main = draft.display.instances.find(row => row.id === instance)!;
    const standby = structuredClone(main);
    standby.id = 'audit-value-standby';
    standby.enabled = false;
    standby.options.label = 'Audit standby';
    draft.display.instances.push(standby);
    writeFileSync(join(config, EDITOR_SHORTCUTS_FILENAME), JSON.stringify({
        schema_version: EDITOR_SHORTCUTS_SCHEMA_VERSION, bindings: { save: 'Z' },
    }), { mode: 0o600 });
    const otherProject = join(project, 'other-project');
    mkdirSync(otherProject, { recursive: true });
    const scope = { project: null, session: null, agent: null };
    const definitions = [
        ...sameIds.map(id => ({ id, name: sameTitle, scope })),
        { id: 'other-session', name: 'Session meter', scope: { ...scope, session: 'another-session' } },
        { id: 'other-project', name: 'Project meter', scope: { ...scope, project: otherProject } },
    ];
    for (const definition of definitions) {
        const { id, ...fields } = definition, path = join(project, id + '.json');
        writeFileSync(path, JSON.stringify({ ...fields, kind: 'json', ttl_seconds: 300,
            settings: { path: join(project, 'audit-value.json'), pointer: '/value', observed_at_pointer: '/observed_at', unit: '' } }), { mode: 0o600 });
        cli(['source', 'add', id, '--file', path]);
    }
    assert(![...draft.display.instances, ...draft.display.subagents.instances].some(item => ['github-pr', 'github-ci'].includes(item.type_id)));
    const forgeFile = join(project, 'forge-only.json');
    writeFileSync(forgeFile, JSON.stringify({ name: 'Forge only', kind: 'github', scope: { ...scope, project }, ttl_seconds: 300,
        settings: { host: 'github.com', branch: 'main', repository: 'example/meter', account: 'fixture' } }), { mode: 0o600 });
    cli(['source', 'add', 'forge-only', '--file', forgeFile]);
    const commandFile = join(project, 'review-command.json');
    writeFileSync(commandFile, JSON.stringify({ name: 'Policy meter', kind: 'command', scope, ttl_seconds: 300, settings: {
        executable: process.execPath, args: ['-e', 'process.stdout.write("42")', 'argument-'.repeat(32) + 'ARG-END'],
        cwd: project, input: { projectRoot: 'project' }, output: 'text', timeout_ms: 5000,
    } }), { mode: 0o600 });
    cli(['source', 'add', feedbackCommand, '--file', commandFile]);
    const review = JSON.parse(cli(['source', 'review', feedbackCommand, '--json']));
    cli(['source', 'enable', feedbackCommand, '--review', review.review_revision]);
}

function sourceRegistry(j: EditorJourney): SourceRegistry {
    return JSON.parse(readFileSync(join(j.config, SOURCE_FILENAME), 'utf8')) as SourceRegistry;
}

function panelContains(j: EditorJourney, screen: string, value: string): boolean {
    const compact = (line: string) => line.replace(/[│\s]/gu, '');
    const lines = screen.split('\n').map(line => {
        if (j.external) return line;
        const edge = line.indexOf('│');
        return edge >= 0 ? line.slice(edge + 1) : '';
    });
    return compact(lines.join('')).includes(compact(value));
}

async function expectText(j: EditorJourney, frame: string, ...labels: string[]): Promise<void> {
    await j.until(screen => labels.every(value => panelContains(j, screen, value)), frame + ' shows ' + labels.join(' · '));
    j.frame(frame);
}

function completedReads(j: EditorJourney, operation: 'source_inspect' | 'sources_read'): number {
    return j.requests().filter(event => event.operation === operation && event.phase === 'complete' && event.status === 0).length;
}

async function openSourceActions(j: EditorJourney, name: string, enabled: boolean): Promise<void> {
    const entries = sourceRegistry(j).sources;
    const target = entries.findIndex(row => row.name === name);
    assert(target >= 0, 'The requested source is absent: ' + name);
    await j.key(home, 'start at the first source in the registry');
    for (let index = 0; index <= target; index++) {
        const entry = entries[index]!;
        const duplicate = entries.some(other => other.id !== entry.id && other.name === entry.name);
        const identity = duplicate ? t('sources.field.id', j.language) + ': ' + entry.id : entry.name;
        await j.until(() => j.selected(identity), 'the registry selection is ' + entry.id);
        if (index < target) await j.key(down, 'move to the next source');
    }
    const before = completedReads(j, 'source_inspect');
    await j.key(enter, 'open the confirmed source ' + entries[target]!.id);
    const action = t(enabled ? 'sources.refresh' : 'sources.review', j.language);
    await j.until(screen => completedReads(j, 'source_inspect') > before && panelContains(j, screen, name) && j.selected(action),
        'source inspection and default action are ready for ' + name);
}

async function returnToSourceList(j: EditorJourney, label: string): Promise<void> {
    const reads = completedReads(j, 'sources_read');
    await j.key(back, 'return from actions to the original source in the registry');
    await j.until(screen => completedReads(j, 'sources_read') > reads && panelContains(j, screen, label) && j.selected(label),
        'the selected source is still ' + label + ' after the registry reread');
}

function draftPins(j: EditorJourney): { owners: Record<string, string[]>; closed?: string[] } {
    return JSON.parse(readFileSync(join(j.config, 'statusline_runtime', 'sources', 'drafts.json'), 'utf8'));
}

function activeOwner(j: EditorJourney, binding: string): string {
    const owner = j.requests().findLast(event => event.operation === 'source_draft' && event.phase === 'request' &&
        event.payload?.close === false)?.payload?.owner;
    assert.equal(typeof owner, 'string', 'missing active owner on the actual source_draft request');
    assert(draftPins(j).owners[owner]?.includes(binding), 'the open editor must protect its source binding');
    return owner;
}

async function verifyClosedOwner(j: EditorJourney, owner: string): Promise<void> {
    const closes = () => j.requests().filter(event => event.operation === 'source_draft' && event.phase === 'request' &&
        event.payload?.close === true && event.payload.owner === owner);
    await j.until(() => {
        const pins = draftPins(j);
        return closes().length === 1 && !Object.hasOwn(pins.owners, owner) && pins.closed?.includes(owner) === true;
    }, 'closing released the previous source draft owner exactly once');
}

function fileReceipt(path: string) {
    const file = snapshot(path);
    return file && { sha256: createHash('sha256').update(file.bytes).digest('hex'), mode: file.mode & 0o777, bytes: file.bytes.length };
}

async function leaveSaveShortcutUnpublished(j: EditorJourney): Promise<void> {
    const tr = (key: string) => t('shortcuts.' + key, j.language);
    const file = join(j.config, EDITOR_SHORTCUTS_FILENAME), before = snapshot(file);
    const writes = j.requestCount('set_editor_shortcuts');
    await j.key(j.external ? '\t\t\t' : '4', 'open settings to stage an alternate save shortcut');
    await j.key('\x1b[F', 'move to the bottom of settings');
    for (let i = 0; i < 20 && !j.selected(tr('title')); i++) await j.key('\x1b[A', 'find keyboard shortcuts');
    assert(j.selected(tr('title')), 'keyboard shortcuts item was not selected');
    await j.key(enter, 'open shortcut preferences');
    await j.until(() => j.selected(tr('action.save')), 'Save display is the selected shortcut');
    await j.key(enter, 'capture a pending shortcut');
    await j.key('b', 'stage B without saving the shortcut preferences');
    await expectText(j, 'shortcut-staged', t('shortcuts.active-binding', j.language, { keys: 'Z' }),
        t('shortcuts.pending-binding', j.language, { keys: 'B' }));
    await j.key(back, 'leave shortcut preferences without saving');
    await expectText(j, 'discard-staged-shortcut', tr('confirm-close'), tr('discard'));
    await j.key(down, 'select discard shortcut changes');
    await j.key(enter, 'keep the persisted Z shortcut');
    await j.key(j.external ? '\t' : '1', 'return to the main editor');
    await j.until(screen => screen.includes(t('composition.configured_title', j.language)), 'main editor restored after shortcut review');
    assert.deepEqual(snapshot(file), before);
    assert.equal(j.requestCount('set_editor_shortcuts'), writes);
}

export async function sourceFeedbackJourney(j: EditorJourney, existing: boolean): Promise<void> {
    const tr = (id: string, params: Record<string, unknown> = {}) => t('sources.' + id, j.language, params);
    const displayFile = join(j.config, 'claude-statusline.json'), sourcesFile = join(j.config, SOURCE_FILENAME);
    const settingsFile = join(j.config, 'settings.json'), shortcutFile = join(j.config, EDITOR_SHORTCUTS_FILENAME);
    const displayBefore = snapshot(displayFile)!, settingsBefore = snapshot(settingsFile), shortcutsBefore = snapshot(shortcutFile);
    const profilesFile = join(j.config, 'claude-statusline-profiles.json'), profilesBefore = snapshot(profilesFile);
    const display = () => JSON.parse(readFileSync(displayFile, 'utf8')) as Draft['display'];
    const reference = () => display().instances.find(item => item.id === instance)!.source!;
    const save = existing ? { key: 'z', hint: 'Z' } : j.external ? { key: '\x13', hint: 'Ctrl+S' } : { key: 's', hint: 'S' };
    const component = tr('component', { scope: tr('scope_main'), name: existing ? label + ' (1)' : label });
    const stages: Record<string, unknown>[] = [];
    const record = (stage: string) => {
        stages.push({ stage, display_requests: j.requestCount('apply'), registry_requests: j.requestCount('sources_apply'),
            display: fileReceipt(displayFile), registry: fileReceipt(sourcesFile), settings: fileReceipt(settingsFile),
            shortcuts: fileReceipt(shortcutFile), component_id: instance, reference: reference(),
            mappings: existsSync(sourcesFile) ? sourceRegistry(j).bindings : [] });
        j.evidence('source-feedback', { source_id: source, instance_id: instance, save_key: save.hint, existing, stages });
    };
    const openRegistry = async () => {
        await j.key('\x19', 'Ctrl+Y opens the source registry');
        await j.until(screen => panelContains(j, screen, tr('title')) && (panelContains(j, screen, source) || panelContains(j, screen, tr('empty'))), 'source registry opened');
    };

    if (j.external) j.resize(64, 18);
    if (existing && j.language === 'zh-CN') await leaveSaveShortcutUnpublished(j);
    assert.equal(reference().binding, null);
    record('opened');
    await openRegistry();
    if (!existing) {
        assert(!existsSync(sourcesFile), 'new journey requires an empty source registry');
        await captureWhen(j, 'empty-registry', tr('empty'));
        await open(j, tr('add'));
        await open(j, tr('json'));
        await j.key(source, 'name the new JSON source');
        await j.key('\t', 'move to the JSON path');
        await j.key(join(j.project, 'audit-value.json'), 'enter the real JSON input');
        await j.key('\x13', 'save the source definition');
        await j.until(() => existsSync(sourcesFile) && sourceRegistry(j).sources.some(row => row.id === source), 'JSON definition persisted');
    } else {
        assert.equal(sourceRegistry(j).sources.find(row => row.id === source)?.enabled, false);
        await openSourceActions(j, source, false);
    }
    await expectText(j, 'disabled-review-action', source, tr('review'));
    await open(j, tr('review'));
    await expectText(j, 'definition-before-enable', 'audit-value.json', '/value');
    await j.key(enter, 'enable the reviewed JSON definition');
    await expectText(j, 'registry-enabled', tr('enabled_saved'));
    assert.equal(sourceRegistry(j).sources.find(row => row.id === source)?.enabled, true);
    assert.deepEqual(snapshot(displayFile), displayBefore);
    if (existing) await checkRetainedObservation(j);
    const beforeBind = j.requestCount('sources_apply'), beforeDisplay = j.requestCount('apply');
    const beforeSource = tr('binding_from', { source: tr('binding_none') });
    const afterSource = tr('binding_to', { source });
    await open(j, tr('bind'));
    await expectText(j, 'binding-candidate', label, beforeSource, afterSource, t('values.on', j.language));
    if (existing) {
        await j.key(down, 'select the disabled compatible instance');
        await expectText(j, 'binding-disabled-candidate', 'Audit standby', beforeSource, afterSource, t('values.off', j.language));
        await j.key(home, 'return to the enabled instance');
    }
    await j.key('\t', 'open full details for the selected component');
    await expectText(j, 'binding-details', tr('binding_details'), label, beforeSource, afterSource);
    await j.key(back, 'return to the same selection without accepting a binding');
    assert.equal(j.requestCount('sources_apply'), beforeBind);
    assert.equal(j.requestCount('apply'), beforeDisplay);
    await open(j, label);
    await expectText(j, 'bind-local-save-key', source, tr('bound', { component, save: save.hint }));
    assert.equal(j.requestCount('sources_apply'), beforeBind + 1);
    const mappings = sourceRegistry(j).bindings.filter(row => row.source_id === source);
    assert.equal(mappings.length, 1);
    const binding = mappings[0]!.id, registryWithBinding = snapshot(sourcesFile);
    assert.deepEqual(snapshot(displayFile), displayBefore);
    assert.equal(j.requestCount('apply'), beforeDisplay);
    const bindOwner = activeOwner(j, binding);
    record('bind-staged');
    if (existing && j.language === 'zh-CN') {
        await j.key('b', 'try the unpublished B shortcut on the binding result');
        await j.key(j.external ? '\x13' : 's', 'try the former default after saving a custom shortcut');
        assert.equal(j.requestCount('apply'), beforeDisplay);
        assert.deepEqual(snapshot(displayFile), displayBefore);
        await expectText(j, 'binding-keeps-persisted-shortcut', tr('bound', { component, save: save.hint }));
    }
    await j.key(save.key, 'save directly on the binding result using its displayed shortcut ' + save.hint);
    await j.until(() => j.requestCount('apply') === beforeDisplay + 1 && reference().binding === binding,
        'one display request persisted the reviewed binding on the named component');
    assert.deepEqual(snapshot(sourcesFile), registryWithBinding);
    if (!j.external) await expectText(j, 'bound-save-confirmed', tr('bound_saved', { component }));
    assert.equal(snapshot(displayFile)?.mode, displayBefore.mode);
    const boundDisplay = display(), boundFile = snapshot(displayFile);
    const expectedDisplay = JSON.parse(displayBefore.bytes.toString('utf8')) as Draft['display'];
    expectedDisplay.instances.find(row => row.id === instance)!.source = { binding, hint: source };
    assert.deepEqual(boundDisplay, expectedDisplay, 'binding saved a different display change');
    record('bind-saved');
    await j.reopenSaved();
    await verifyClosedOwner(j, bindOwner);
    await openRegistry(); await openSourceActions(j, source, true);
    await open(j, tr('unbind'));
    await expectText(j, 'reopened-bound-instance', label, tr('binding_from', { source }), tr('binding_to', { source: tr('binding_none') }));
    await open(j, label);
    await expectText(j, 'unbind-local-save-key', source, tr('unbound', { component, save: save.hint }));
    assert.equal(j.requestCount('apply'), beforeDisplay + 1);
    assert.equal(j.requestCount('sources_apply'), beforeBind + 1);
    assert.deepEqual(snapshot(displayFile), boundFile);
    assert.deepEqual(snapshot(sourcesFile), registryWithBinding);
    const unbindOwner = activeOwner(j, binding);
    assert.notEqual(unbindOwner, bindOwner, 'the reopened editor has a distinct live owner');
    record('unbind-staged');
    await j.key(save.key, 'save directly on the unbinding result using its displayed shortcut ' + save.hint);
    await j.until(() => j.requestCount('apply') === beforeDisplay + 2 && reference().binding === null,
        'a second explicit display save removed the named component binding');
    expectedDisplay.instances.find(row => row.id === instance)!.source!.binding = null;
    assert.deepEqual(display(), expectedDisplay, 'unbinding saved a different display change');
    assert.equal(snapshot(displayFile)?.mode, displayBefore.mode);
    assert.deepEqual(snapshot(sourcesFile), registryWithBinding);
    if (!j.external) await expectText(j, 'unbound-save-confirmed', tr('unbound_saved', { component }));
    record('unbind-saved');
    await j.reopenSaved();
    await verifyClosedOwner(j, unbindOwner);
    j.evidence('draft-owners', { bind_owner: bindOwner, unbind_owner: unbindOwner, binding,
        after_second_close: draftPins(j) });
    await openRegistry(); await openSourceActions(j, source, true); await open(j, tr('unbind'));
    await expectText(j, 'reopened-no-binding', tr('no_unbind'));
    await j.key(back, 'return from empty unbind to the source actions');
    await returnToSourceList(j, source);
    if (existing) {
        await checkAutomaticAndScope(j);
        await checkSourceFormConflict(j);
    }
    await j.key(back, 'return to the main editor');
    await j.until(screen => screen.includes(t('composition.configured_title', j.language)), 'source work closed at the main editor');
    assert.equal(j.requestCount('apply'), beforeDisplay + 2);
    assert.deepEqual(snapshot(settingsFile), settingsBefore);
    assert.deepEqual(snapshot(shortcutFile), shortcutsBefore);
    assert.deepEqual(snapshot(profilesFile), profilesBefore);
    record('reopened');
    if (j.external) await j.key('\x1b', 'close the confirmed clean editor');
}

function sourceJobs(j: EditorJourney, id: string): SourceJob[] {
    const dir = join(j.config, 'statusline_runtime', 'sources', 'jobs');
    return existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith('.json'))
        .map(name => JSON.parse(readFileSync(join(dir, name), 'utf8')) as SourceJob).filter(job => job.source_id === id) : [];
}

async function checkSourceFormConflict(j: EditorJourney): Promise<void> {
    const tr = (key: string) => t('sources.' + key, j.language);
    const id = 'conflict-meter', name = 'Concurrent meter';
    const path = (name: string) => join(j.project, name);
    const original = path('audit-value.json'), entered = path('entered-source-value.json'), concurrent = path('second-cli-source-value.json');
    for (const file of [entered, concurrent]) writeFileSync(file, '{"value":7}', { mode: 0o600 });
    const definition = path('concurrent-source.json');
    const spec = (file: string, unit: string) => writeFileSync(definition, JSON.stringify({ kind: 'json', name,
        scope: { project: null, session: null, agent: null }, ttl_seconds: 300,
        settings: { path: file, pointer: '/value', observed_at_pointer: '/observed_at', unit } }), { mode: 0o600 });
    const registryFile = join(j.config, SOURCE_FILENAME), displayFile = join(j.config, 'claude-statusline.json');
    const settingsFile = join(j.config, 'settings.json');
    const receipts = () => ({ registry: fileReceipt(registryFile), display: fileReceipt(displayFile), settings: fileReceipt(settingsFile) });
    const operations = (operation: string) => j.requestCount(operation);
    const savedSource = () => JSON.parse(j.cli(['source', 'list', '--json'])) as SourcesResult;
    spec(original, '');
    j.cli(['source', 'add', id, '--file', definition]);
    await j.key('r', 'read the registry after the second CLI adds the source');
    await expectText(j, 'conflict-source-added', name);
    await openSourceActions(j, name, false);
    await open(j, tr('edit_disabled'));
    await j.key('\x15', 'clear the existing JSON path');
    await j.key(entered, 'type a different source path into the current form');
    await expectText(j, 'conflict-source-typed', 'entered-source-value.json');

    const before = receipts(), old = savedSource(), beforeEdits = operations('sources_apply'), beforeDisplay = operations('apply');
    spec(concurrent, 'ms');
    j.cli(['source', 'edit', id, '--file', definition]);
    const afterSecond = receipts(), latest = savedSource();
    assert.notEqual(latest.revision, old.revision);
    await j.key('\x13', 'submit against the older registry revision');
    await expectText(j, 'conflict-refused', tr('form_conflict_title'), tr('form_read'), name, id);
    const first = j.requests().filter(row => row.operation === 'sources_apply' && row.phase === 'request').at(-1);
    const refused = j.requests().filter(row => row.operation === 'sources_apply' && row.phase === 'complete').at(-1);
    assert.equal(first?.payload?.expected_revision, old.revision);
    assert.equal(first?.payload?.id, id);
    assert.equal(refused?.status, 2);
    await j.key('\x13', 'the conflict view prevents another stale submit');
    assert.equal(operations('sources_apply'), beforeEdits + 1);
    assert.deepEqual(receipts(), afterSecond);
    const beforeRead = completedReads(j, 'sources_read');
    await j.key('r', 'read the new revision without dropping the entered path');
    const continueLabels = ['Enter ' + tr('form_continue')];
    if (j.external) continueLabels.push('Enter ' + t('ui.hints.edit', j.language));
    await j.until(screen => panelContains(j, screen, tr('form_conflict_changed')) &&
        continueLabels.some(label => panelContains(j, screen, label)), 'the updated source and Enter action are visible');
    j.frame('conflict-reread');
    assert.equal(completedReads(j, 'sources_read'), beforeRead + 1);
    await j.key('\x1b[F', 'read both path values in the conflict comparison');
    await expectText(j, 'conflict-typed-and-saved', 'entered-source-value.json', 'second-cli-source-value.json');
    await j.key(back, 'ask to leave the source form without saving');
    await expectText(j, 'conflict-discard-confirmation', tr('form_discard'), tr('form_keep'));
    assert(j.selected(tr('form_keep')), 'Re-entering the review is the default confirmation');
    await j.key(enter, 'keep the form and return to the review');
    assert.deepEqual(receipts(), afterSecond);
    await j.key(enter, 'continue editing at the latest revision');
    await expectText(j, 'conflict-form-retained', 'entered-source-value.json');
    assert.equal(operations('sources_apply'), beforeEdits + 1);
    assert.deepEqual(receipts(), afterSecond);
    await j.key('\x13', 'explicitly save the reviewed fields');
    await expectText(j, 'conflict-source-saved', tr('saved'), name);
    assert.equal(operations('sources_apply'), beforeEdits + 2);
    assert.equal(operations('apply'), beforeDisplay);
    const last = j.requests().filter(row => row.operation === 'sources_apply' && row.phase === 'request').at(-1);
    assert.equal(last?.payload?.expected_revision, latest.revision);
    const saved = savedSource().sources.find(source => source.id === id);
    assert(saved);
    assert.equal(saved.settings.path, entered);
    assert.equal(saved.settings.unit, 'ms');
    const after = receipts();
    assert.deepEqual(after.display, before.display);
    assert.deepEqual(after.settings, before.settings);
    assert.equal(after.registry?.mode, before.registry?.mode);
    j.evidence('source-conflict', { id, original_revision: old.revision, latest_revision: latest.revision,
        save_requests: [first?.payload, last?.payload], before, after_second_cli: afterSecond, after, saved });
    await returnToSourceList(j, name);
}

async function checkRetainedObservation(j: EditorJourney): Promise<void> {
    const tr = (key: string, params: Record<string, unknown> = {}) => t('sources.' + key, j.language, params);
    const path = join(j.project, 'audit-value.json'), original = snapshot(path)!;
    const observation = JSON.parse(original.bytes.toString('utf8')) as { observed_at: string };
    const refresh = async () => open(j, tr('refresh'));
    const current = tr('reason.current');
    // Start without an observation so the first failure cannot borrow the later successful value.
    removeTree(path);
    assert(!existsSync(path));
    try {
        await refresh();
        await j.until(() => sourceJobs(j, source).some(job => job.reason === 'missing_file'), 'first refresh received the real missing-file error');
        await expectText(j, 'failed-before-first-value', tr('error.missing_file'));
        assert(!panelContains(j, j.read(), tr('retained_value', { value: 42, freshness: current })));
        await j.key(back, 'return to the source after the failed first read');
        writeFileSync(path, original.bytes, { mode: original.mode & 0o777 });
        await refresh();
        await expectText(j, 'latest-success-42', tr('observed_value', { value: 42, freshness: current }), observation.observed_at);
        const successful = sourceJobs(j, source).find(job => job.result?.summary === '42');
        assert(successful?.result, 'the value was not published by a real refresh job');
        await j.key(back, 'return from successful observation to its source');
        removeTree(path);
        assert(!existsSync(path));
        await refresh();
        await j.until(() => sourceJobs(j, source).filter(job => job.reason === 'missing_file').length === 2, 'second local file failure recorded');
        const failures = sourceJobs(j, source).filter(job => job.reason === 'missing_file').sort((a, b) => a.started_at.localeCompare(b.started_at));
        const failed = failures[1]!;
        await expectText(j, 'failed-refresh-retains-prior-value', tr('no_new_value', { reason: tr('error.missing_file') }),
            tr('retained_value', { value: 42, freshness: current }));
        const timeLabel = tr('observed_at', { value: observation.observed_at });
        const inspect = async (name: string, value: string) => {
            for (let i = 0; !panelContains(j, j.read(), value) && i < 8; i++) await j.key(down, 'read further observation details');
            await expectText(j, name, value);
        };
        await inspect('retained-observation-time', timeLabel);
        assert(failed.result?.finished_at);
        await inspect('failed-attempt-time', failed.result.finished_at);
        assert.deepEqual(snapshot(path), null);
        j.evidence('retained-observation', { source, value: 42, observed_at: observation.observed_at,
            successful_job: successful.id, failed_job: failed.id, failed_reason: failed.reason, failed_at: failed.result.finished_at });
        await j.key(back, 'return to source after verifying the retained observation');
        writeFileSync(path, original.bytes, { mode: original.mode & 0o777 });
        await refresh();
        await j.until(() => sourceJobs(j, source).filter(job => job.result?.summary === '42').length === 2, 'real JSON refresh recovered');
        await expectText(j, 'recovered-refresh', tr('observed_value', { value: 42, freshness: current }));
        await j.key(back, 'return to the original source actions');
    } finally {
        if (!existsSync(path)) writeFileSync(path, original.bytes, { mode: original.mode & 0o777 });
    }
}

async function checkAutomaticAndScope(j: EditorJourney): Promise<void> {
    const tr = (key: string, params: Record<string, unknown> = {}) => t('sources.' + key, j.language, params);
    const registryFile = join(j.config, SOURCE_FILENAME);
    const displayFile = join(j.config, 'claude-statusline.json'), savedDisplay = snapshot(displayFile);
    const beforeScope = snapshot(registryFile), initialWrites = j.requestCount('sources_apply');
    const contextRead = () => j.requests().findLast(event => event.operation === 'source_context' && event.phase === 'complete' && event.status === 0)?.result;
    await j.until(() => typeof contextRead()?.project === 'string', 'the backend provided the active project and session context');
    const context = contextRead();
    if (!j.external) assert.equal(typeof context.session, 'string', 'Native must use the real Claude session');
    j.evidence('source-context', { project: context.project, session: context.session, agent: context.agent });
    await expectText(j, 'same-name-list-ids', ...sameIds, sameTitle);
    for (const id of sameIds) {
        const index = sourceRegistry(j).sources.findIndex(row => row.id === id);
        assert(index >= 0);
        await j.key(home, 'start the list before choosing a same-name source');
        for (let i = 0; i < index; i++) await j.key(down, 'select the visible registry row for ' + id);
        assert(j.selected(sameTitle) && j.selected(tr('field.id') + ': ' + id),
            'Both the duplicate name and its distinct ID should identify the selected source');
        const before = completedReads(j, 'source_inspect');
        await j.key(enter, 'open the source with the inspected ID ' + id);
        await j.until(() => completedReads(j, 'source_inspect') > before && j.selected(tr('review')), 'the ID-specific source actions finished loading');
        await expectText(j, id + '-actions', sameTitle, id, tr('disabled'), tr('review'));
        await open(j, tr('diagnose'));
        await expectText(j, id + '-observe', sameTitle, id, tr('diagnose'));
        await j.key(back, 'return from the read-only observation');
        await open(j, tr('bind'));
        await expectText(j, id + '-binding-identity', sameTitle, id, label);
        await j.key(back, 'return from binding choices without a write');
        await open(j, tr('review'));
        await j.until(screen => j.requests().some(event => event.operation === 'source_review' && event.phase === 'complete' &&
            event.status === 0 && event.result?.source?.id === id) && panelContains(j, screen, tr('review_title')) &&
            panelContains(j, screen, 'audit-value.json'), 'the actual review for ' + id + ' has opened');
        await j.key('\x1b[F', 'read the identity at the end of the definition');
        await expectText(j, id + '-review', tr('review_title'), tr('field.id') + ': ' + id);
        assert.equal(j.requests().filter(entry => entry.operation === 'source_review' && entry.phase === 'request').at(-1)?.payload?.id, id);
        await j.key(back, 'cancel the review of ' + id);
        await returnToSourceList(j, sameTitle);
    }
    await openSourceActions(j, 'Forge only', false);
    await open(j, tr('bind'));
    await expectText(j, 'no-compatible-component-type', tr('no_components'));
    await j.key(back, 'leave the missing-component explanation');
    await returnToSourceList(j, 'Forge only');
    for (const [name, required] of [['Session meter', 'another-session'], ['Project meter', 'other-project']] as const) {
        await openSourceActions(j, name, false);
        await open(j, tr('bind'));
        const requirement = name === 'Session meter'
            ? tr('requires_session', { required, current: context.session ?? t('review.value.unset', j.language) })
            : tr('requires_project', { required: join(j.project, required), current: context.project });
        await expectText(j, 'ineligible-' + required, tr('binding_scope'), requirement);
        assert(!panelContains(j, j.read(), tr('no_components')), 'a scoped source incorrectly recommends adding a component');
        await j.key(back, 'leave the scope explanation');
        await returnToSourceList(j, name);
    }
    assert.deepEqual(snapshot(registryFile), beforeScope);
    assert.equal(j.requestCount('sources_apply'), initialWrites);

    await openSourceActions(j, 'Policy meter', true);
    const on = t('values.on', j.language);
    const pending = (interval: number) => tr('policy_pending', { state: on, interval });
    const saved = (interval: number) => tr('policy_saved', { state: on, interval });
    const review = async () => open(j, tr('auto-review'));
    const policy = () => sourceRegistry(j).automatic.find(row => row.source_id === feedbackCommand);
    assert.equal(policy(), undefined);
    await review();
    await expectText(j, 'policy-first-review', tr('policy_unsaved'), pending(300));
    await j.key('\x1b[F', 'go to the last page of the long command review');
    await expectText(j, 'policy-last-page', tr('policy_unsaved'), pending(300), tr('field.ttl_seconds'));
    await j.key('\x1b[C', 'increase the pending interval at the bottom');
    await expectText(j, 'policy-last-page-adjusted', tr('policy_unsaved'), pending(360), tr('field.ttl_seconds'));
    assert.deepEqual(snapshot(registryFile), beforeScope);
    await j.key(enter, 'approve the displayed 360-second policy');
    await expectText(j, 'policy-saved', tr('automatic_saved'));
    assert.equal(j.requestCount('sources_apply'), initialWrites + 1);
    assert.equal(policy()?.enabled, true);
    assert.equal(policy()?.interval_seconds, 360);
    const approved = j.requests().filter(entry => entry.operation === 'sources_apply' && entry.phase === 'request').at(-1)?.payload;
    assert.equal(approved?.action, 'auto-on');
    assert.equal(approved?.id, feedbackCommand);
    assert.equal(approved?.interval_seconds, 360);
    const savedPolicy = snapshot(registryFile);
    await review();
    await expectText(j, 'policy-reopened', saved(360), pending(360));
    await j.key('\x1b[F', 'review the last page again');
    await j.key('\x1b[D', 'stage a 300-second interval');
    await expectText(j, 'policy-pending-cancellation', saved(360), pending(300));
    await j.key(back, 'cancel the interval change');
    await review();
    await expectText(j, 'policy-cancelled-reopened', saved(360), pending(360));
    assert.deepEqual(snapshot(registryFile), savedPolicy, 'cancelling the review rewrote the registry');
    assert.equal(j.requestCount('sources_apply'), initialWrites + 1);
    assert.deepEqual(snapshot(displayFile), savedDisplay);
    assert.deepEqual(sourceJobs(j, feedbackCommand), []);
    j.evidence('automatic-policy', { source_id: feedbackCommand, policy: policy(), registry_writes: 1, jobs: [],
        display_unchanged: true, cancel_preserved_registry: true });
    await j.key(back, 'leave the unchanged policy review');
    await returnToSourceList(j, 'Policy meter');
}
