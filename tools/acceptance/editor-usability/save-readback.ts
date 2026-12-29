import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    PROTOCOL_VERSION, type ApplyResult, type Draft, type Operation, type ProfileCollection, type ReadResult, type ResultFor,
} from '@fbincon/statusline-core/contracts/ui';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { storageDisplay } from '@fbincon/statusline-core/config/display';
import { sha256 } from '../../build/files.js';
import { back, captureWhen, down, enter, pageDown, snapshot, type EditorJourney } from './terminal.js';
import { dropBeforeApplyFile, dropApplyReplyFile } from './transport.js';

export const saveReadbackScenarios = ['saved', 'not-committed', 'changed', 'reordered', 'rebound'] as const;
export type SaveReadbackScenario = (typeof saveReadbackScenarios)[number];
const costRate = 'session-cost-rate', originalProfile = 'Readback A', newProfile = 'Readback B';

export function prepareSaveReadback(config: string, project: string, scenario: SaveReadbackScenario, cli: (args: string[]) => string): void {
    if (scenario === 'rebound')
        cli(['config', '--config-dir', config, 'profile', 'save', originalProfile, '--bind', project, '--json']);
}

function files(config: string) {
    return { display: snapshot(rolePath(config, 'display')), profiles: snapshot(rolePath(config, 'profiles')),
        settings: snapshot(join(config, 'settings.json')) };
}

function fileEvidence(state: ReturnType<typeof files>) {
    return Object.fromEntries(Object.entries(state).map(([name, file]) =>
        [name, file && { sha256: sha256(file.bytes), mode: file.mode }]));
}

function persistedDisplay(state: ReturnType<typeof files>, profile: string | null): Draft['display'] {
    if (profile === null) {
        assert(state.display);
        return JSON.parse(state.display.bytes.toString('utf8'));
    }
    assert(state.profiles);
    const library: ProfileCollection = JSON.parse(state.profiles.bytes.toString('utf8'));
    const entry = library.profiles.find(item => item.name === profile);
    assert(entry, 'Missing persisted profile ' + profile);
    return entry.display;
}

function diskComponents(state: ReturnType<typeof files>, profile: string | null) {
    const display = persistedDisplay(state, profile);
    return { profile, total: display.instances.length, ids: display.instances.filter(item => item.type_id === costRate).map(item => item.id),
        displaySha256: sha256(Buffer.from(JSON.stringify(display))) };
}

// Each control call starts a second, uninstrumented process of the installed CLI.
function otherClient<O extends Operation>(j: EditorJourney, operation: O, payload: Record<string, unknown>): ResultFor<O> {
    const input = JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation, payload });
    const response = JSON.parse(j.cli(['ui', '--config-dir', j.config], input));
    assert.equal(response.protocol_version, PROTOCOL_VERSION);
    assert(response.result, operation + ' returned ' + JSON.stringify(response.error));
    return response.result;
}

function changeDisk(j: EditorJourney, scenario: SaveReadbackScenario, applied: ApplyResult): Draft {
    const target = { kind: 'project', path: j.project };
    const current = otherClient(j, 'read', { target });
    assert.equal(current.revision, applied.revision);
    assert.deepEqual(current.configuration, applied.configuration);
    assert.deepEqual(current.draft, applied.draft);
    if (scenario === 'rebound') {
        const library = otherClient(j, 'profiles_read', { project_path: j.project, project_action: 'bind' });
        assert.equal(library.project_review?.root, j.project);
        const changed = otherClient(j, 'profiles_apply', { action: 'save', expected_revision: library.revision,
            project_review_revision: library.project_review.revision, name: newProfile, display: current.draft.display,
            bind_path: j.project, overwrite: true });
        assert.equal(changed.changed, true);
        const a = changed.profiles.find(p => p.name === originalProfile), b = changed.profiles.find(p => p.name === newProfile);
        assert(a && b && a.id !== b.id);
        assert.deepEqual(a.display, b.display);
        assert.equal(changed.bindings.find(binding => binding.root === j.project)?.profile_id, b.id);
        return current.draft;
    }
    const changed = structuredClone(current.draft);
    if (scenario === 'reordered') changed.display.instances.reverse();
    else {
        const added = changed.display.instances.find(instance => instance.type_id === costRate);
        assert(added);
        added.options.label = 'Changed by the second client';
    }
    const result = otherClient(j, 'apply', { target, expected_revision: current.revision, draft: changed });
    assert.equal(result.changed, true);
    assert.deepEqual(result.draft, changed);
    return changed;
}

export async function saveReadbackJourney(j: EditorJourney, scenario: SaveReadbackScenario): Promise<void> {
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);
    const title = tr('native.ui.client.draw.configure_status_line');
    const detached = (screen: string) => ['detached_target', 'detached_compact']
        .some(key => screen.includes('* ' + tr('profiles.' + key, { name: originalProfile })));
    const label = tr('items.main.session-cost-rate.label');
    const profile = scenario === 'rebound' ? originalProfile : null;
    const initial = files(j.config);
    const backupRoot = rolePath(j.config, 'backups');
    const backups = () => existsSync(backupRoot) ? readdirSync(backupRoot).sort() : [];
    const initialBackups = backups();
    const opening = j.requests().find(row => row.operation === 'read' && row.phase === 'complete' && row.result)?.result as ReadResult;
    assert(opening?.configuration);
    assert.deepEqual(opening.configuration.target, { kind: 'project', path: j.project });
    assert.equal(opening.configuration.profile_name, profile);
    assert(opening.installed);
    assert.deepEqual(persistedDisplay(initial, profile), storageDisplay(opening.draft.display));
    assert(!opening.draft.display.instances.some(item => item.type_id === costRate), 'Start with an unconfigured type');
    if (j.external) j.resize(64, 18);
    await captureWhen(j, 'readback-initial-target', profile ?? tr('profiles.user'), tr('composition.configured_title'));

    await j.key('/', 'filter configured components');
    await j.key(costRate, 'look for the unconfigured session cost rate');
    await j.key(enter, 'finish the filter');
    await j.key(j.external ? '\x01' : 'a', 'open the catalog on the filtered type');
    await captureWhen(j, 'new-component', tr('composition.picker'), label);
    await j.key(enter, 'add the selected catalog type');
    await captureWhen(j, 'added-component', tr('composition.picker_added'), label);
    await j.key(back, 'return from the catalog');
    await j.key(back, 'clear the component filter');
    await captureWhen(j, 'before-write', title + ' *', label);
    assert.deepEqual(files(j.config), initial);

    const submittedAt = j.requests().length;
    const skipped = scenario === 'not-committed';
    writeFileSync(join(j.config, skipped ? dropBeforeApplyFile : dropApplyReplyFile), '', { flag: 'wx', mode: 0o600 });
    await j.key(j.external ? '\x13' : 's', skipped ? 'stop before the CLI applies the draft' : 'lose the response after the real CLI writes');
    const checkKey = j.external ? 'Ctrl+K' : 'K';
    const checkHint = tr(j.external ? 'editor.check_saved' : 'ui.hints.check_saved_state').toLowerCase();
    await j.until(screen => screen.includes(checkKey) && screen.toLowerCase().includes(checkHint), 'the active save-check key is visible');
    j.frame('receipt-unknown');
    const events = j.requests().slice(submittedAt);
    const attempts = events.filter(row => row.operation === 'apply' && row.phase === 'request');
    assert.equal(attempts.length, 1);
    const request = attempts[0]?.payload;
    assert(request);
    const submitted: Draft = request.draft;
    assert.equal(request.expected_revision, opening.revision);
    assert.deepEqual(request.target, opening.configuration.target);
    const added = submitted.display.instances.filter(instance => instance.type_id === costRate);
    assert.equal(added.length, 1);
    assert.equal(submitted.display.instances.length, opening.draft.display.instances.length + 1);
    assert.equal(events.filter(row => row.operation === 'apply' && row.phase === (skipped ? 'request-dropped' : 'reply-dropped')).length, 1);
    const writes = events.filter(row => row.operation === 'apply' && row.phase === 'complete' && row.result?.changed === true);
    assert.equal(writes.length, skipped ? 0 : 1);
    const afterApply = files(j.config);
    assert.equal(backups().length, initialBackups.length + writes.length);
    if (skipped) assert.deepEqual(afterApply, initial);
    else assert.deepEqual(persistedDisplay(afterApply, profile), storageDisplay(submitted.display));
    if (profile) assert.deepEqual(afterApply.display, initial.display);
    else assert.deepEqual(afterApply.profiles, initial.profiles);
    const concurrent = scenario === 'changed' || scenario === 'reordered' || scenario === 'rebound';
    const applied = writes[0]?.result as ApplyResult | undefined;
    if (applied) {
        assert.notEqual(applied.revision, opening.revision);
        assert.deepEqual(applied.draft, submitted);
        assert.deepEqual(applied.configuration, opening.configuration);
        assert.deepEqual(applied.installation, opening.installation);
    }
    const expected = concurrent ? changeDisk(j, scenario, applied!) : skipped ? opening.draft : submitted;
    const beforeCheck = files(j.config);
    const checkBackups = backups();
    assert.equal(checkBackups.length, initialBackups.length + writes.length + Number(concurrent));
    assert.deepEqual(persistedDisplay(beforeCheck, scenario === 'rebound' ? newProfile : profile), storageDisplay(expected.display));
    if (scenario === 'rebound') {
        assert.deepEqual(persistedDisplay(beforeCheck, originalProfile), storageDisplay(submitted.display));
        assert.deepEqual(beforeCheck.display, initial.display);
    }

    const checkAt = j.requests().length;
    await j.key(j.external ? '\x0b' : 'k', 'press the displayed verification key');
    const message = scenario === 'rebound' ? 'editor.readback_project_changed'
        : scenario === 'saved' ? j.external ? 'editor.saved' : 'native.hooks.register.the_submitted_tool_configuration_is_saved'
        : skipped ? j.external ? 'editor.not_committed' : 'native.hooks.register.no_tool_changes_were_committed_review_the_draft'
        : 'editor.readback_conflict';
    const conclusion = tr(message).split(/[.。；;]/u)[0]!;
    const keptConflict = scenario === 'changed' || scenario === 'reordered';
    await captureWhen(j, 'checked-result', conclusion, ...(keptConflict ? ['Ctrl+T'] : []));
    if (scenario === 'rebound') assert(detached(j.read()), 'Changed project retains the visibly identified draft without a save target');
    else assert.equal(j.read().includes(title + ' *'), scenario !== 'saved', 'Only an established save clears the draft');
    const checks = j.requests().slice(checkAt);
    const verification = checks.filter(row => row.operation === 'read' && row.phase === 'request');
    assert.equal(verification.length, 1);
    assert.deepEqual(verification[0]!.payload?.target, opening.configuration.target);
    assert.equal(checks.filter(row => row.operation === 'read' && row.phase === 'complete' && row.status === 0).length, 1);
    const current = checks.find(row => row.operation === 'read' && row.phase === 'complete')!.result as ReadResult;
    assert.deepEqual(current.draft, expected);
    assert.deepEqual(current.installation, opening.installation);
    assert(current.installed);
    if (scenario === 'saved') assert.equal(current.revision, applied!.revision);
    if (skipped) assert.equal(current.revision, opening.revision);
    if (concurrent) assert.notEqual(current.revision, applied!.revision);
    if (scenario === 'rebound') {
        assert(current.configuration);
        assert.equal(current.configuration.profile_name, newProfile);
        assert.equal(current.configuration.project_root, j.project);
        assert.notEqual(current.configuration.profile_id, opening.configuration.profile_id);
    } else assert.deepEqual(current.configuration, opening.configuration);
    assert.equal(j.requestCount('apply'), 1);
    assert.deepEqual(files(j.config), beforeCheck, 'Checking must preserve configuration bytes and modes');
    assert.deepEqual(backups(), checkBackups, 'A readback must not create another backup');
    const currentNode = current.draft.display.instances.find(instance => instance.id === added[0]!.id);
    j.evidence('readback-persistence', { scenario, componentId: added[0]!.id, submittedKeys: Object.keys(added[0]!),
        readbackKeys: currentNode ? Object.keys(currentNode) : null, submittedTarget: opening.configuration,
        currentTarget: current.configuration, initialRevision: opening.revision, appliedRevision: applied?.revision ?? null,
        readRevision: current.revision, editorAttempts: attempts.length, editorCommits: writes.length, verificationReads: verification.length,
        otherClientCommits: Number(concurrent), newBackups: checkBackups.filter(name => !initialBackups.includes(name)),
        componentsBefore: diskComponents(initial, profile), componentsAfterApply: diskComponents(afterApply, profile),
        componentsAfterCheck: [diskComponents(beforeCheck, profile), ...(scenario === 'rebound' ? [diskComponents(beforeCheck, newProfile)] : [])],
        prior: fileEvidence(initial), afterApply: fileEvidence(afterApply), afterCheck: fileEvidence(beforeCheck) });

    if (scenario === 'rebound') {
        assert(opening.configuration.profile_id && current.configuration?.profile_id);
        const profileIds = [opening.configuration.profile_id, current.configuration.profile_id];
        const saveKey = j.external ? /Ctrl\+S/u : /(?:^|[\s·│])S(?:[\s/·]|$)/u;
        await j.until(screen => screen.split('\n').some(line => saveKey.test(line) && line.includes(tr('profiles.choose_save_target'))),
            'the actual save key now opens a target choice');
        j.frame('readback-choose-target-key');
        const decisionAt = j.requests().length;
        await j.key(j.external ? '\x13' : 's', 'use the displayed save key to open the target decision');
        const keep = tr('profiles.keep_draft');
        await j.until(screen => screen.includes(tr('profiles.resolve_title')) && j.selected(keep), 'keeping this draft is the default target action');
        const facts = [
            tr('profiles.project_uses', { name: newProfile }), tr('profiles.project_draft_origin', { name: originalProfile }),
            tr('profiles.original_save_unverified', { name: originalProfile }), tr('profiles.continue_original', { name: originalProfile }),
            tr('profiles.open_project', { name: newProfile }),
        ];
        const compact = (value: string) => value.replace(/[│\s]/gu, '');
        const unread = new Set(facts);
        for (let page = 0; page < 8; page++) {
            const frame = j.read(), panel = j.external ? frame : frame.split('\n').map(line => {
                const edge = line.indexOf('│');
                return edge < 0 ? '' : line.slice(edge + 1);
            }).join('');
            const visible = compact(panel);
            for (const fact of unread) if (visible.includes(compact(fact))) unread.delete(fact);
            j.frame('readback-target-review-' + page);
            if (!unread.size) break;
            await j.key(pageDown, 'read the original draft and current project targets');
        }
        assert.deepEqual([...unread], [], 'The choice identifies both targets and the outstanding save question');
        assert(j.selected(keep), 'Reading the target facts keeps the safe default selected');
        await j.key(enter, 'leave the target decision with the original draft retained');
        await j.until(screen => detached(screen) && screen.includes(tr('profiles.choose_save_target')), 'the original draft is still waiting for a target');
        j.frame('readback-target-retained');
        await j.key('/', 'find the enabled component in the retained draft');
        await j.key(costRate, 'filter the draft by the submitted component type');
        await j.key('\t', 'return the filter to the configured component list');
        await j.until(screen => screen.split('\n').some(line => line.includes('[x]') && line.includes(label)),
            'the retained component is visibly enabled');
        j.frame('readback-target-retained-component');
        await j.key(back, 'clear the filter while keeping the draft');
        const decisions = j.requests().slice(decisionAt).filter(row => row.phase === 'request');
        assert(decisions.some(row => row.operation === 'profiles_read'), 'The target choice reads the actual scheme library');
        assert(decisions.every(row => row.operation !== 'apply' && row.operation !== 'profiles_apply'), 'Choosing or keeping the target must not write');

        const independentlyRead = profileIds.map(id => otherClient(j, 'read', { target: { kind: 'profile', id } }));
        for (const [index, result] of independentlyRead.entries()) {
            assert.equal(result.configuration?.profile_id, profileIds[index]);
            assert.deepEqual(result.draft, submitted, 'Both separately addressed profiles contain the same display and host fields');
        }
        const project = otherClient(j, 'read', { target: opening.configuration.target });
        assert.deepEqual(project.configuration, current.configuration);
        assert.equal(project.revision, current.revision);
        assert.deepEqual(project.draft, submitted);
        assert.deepEqual(files(j.config), beforeCheck);
        assert.deepEqual(backups(), checkBackups);
        j.evidence('readback-target-decision', { openingTarget: opening.configuration, currentTarget: project.configuration,
            explicitTargetReads: independentlyRead.map(row => ({ target: row.configuration, revision: row.revision })),
            projectRevision: project.revision, originalFiles: fileEvidence(beforeCheck), retainedFiles: fileEvidence(files(j.config)),
            choiceRequests: decisions.map(row => row.operation), backupCount: checkBackups.length });
    }

    if (keptConflict) {
        await j.key('\x14', 'open history for the retained draft using the displayed key');
        await captureWhen(j, 'retained-draft-history', tr('history.title'));
        await j.key(back, 'return to the retained draft');
    }
    if (scenario === 'saved') {
        if (j.external) await j.key('\x1b', 'close the verified clean editor');
        await j.reopenSaved();
        await j.key('/', 'filter the reopened configured list');
        await j.key(costRate, 'locate the saved component by type');
        await j.key(enter, 'accept the filter');
        await captureWhen(j, 'reopened-component', label, '[x]');
        assert.deepEqual(files(j.config), beforeCheck);
        await j.key(back, 'clear the filter');
    } else if (j.external) {
        await j.key('\x1b', 'review closing the retained draft');
        await j.until(screen => screen.includes(tr('ui.exit.unsaved')) && j.selected(tr('ui.exit.keep')), 'continue editing is the default');
        await j.key(down, 'select explicit discard');
        await j.key(enter, 'close without writing the retained draft');
    } else {
        await j.key('q', 'review closing the retained draft');
        await captureWhen(j, 'retained-draft-close-review', tr('native.close.title'), tr('native.close.loss.display'), 'd: ' + tr('native.close.discard'));
        await j.key('d', 'discard the retained draft and close');
        await j.until(screen => !screen.includes(tr('native.close.title')) && !screen.includes(title) && !detached(screen) && screen.includes('❯'),
            'the editor closed to the host prompt');
    }
    if (scenario === 'rebound') {
        const reopenAt = j.requests().length;
        await j.reopenSaved();
        const reopened = j.requests().slice(reopenAt).find(row => row.operation === 'read' && row.phase === 'complete' && row.status === 0)?.result as ReadResult;
        assert(reopened, 'Normal entry records the actual persisted display read');
        assert.deepEqual(reopened.configuration, current.configuration);
        assert.equal(reopened.revision, current.revision);
        assert.deepEqual(reopened.draft, current.draft);
        await j.until(screen => screen.includes(newProfile) && !screen.includes(title + ' *') && !detached(screen),
            'normal entry opens the current project scheme as clean');
        await j.key('/', 'find the component on the reopened project scheme');
        await j.key(costRate, 'filter the reopened configured list');
        await j.key('\t', 'return to the reopened results');
        await j.until(screen => screen.split('\n').some(line => line.includes('[x]') && line.includes(label)),
            'the reopened current scheme visibly contains the enabled component');
        j.frame('readback-rebound-reopened');
        await j.key(back, 'clear the reopened filter');
        if (j.external) await j.key('\x1b', 'close the clean reopened editor');
        j.evidence('readback-rebound-reopened', { target: reopened.configuration, revision: reopened.revision, files: fileEvidence(files(j.config)) });
    }
    assert.equal(j.requestCount('apply'), 1);
    assert.deepEqual(files(j.config), beforeCheck);
}
