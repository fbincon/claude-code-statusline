import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { Session, type Backend } from '@fbincon/statusline-tui/session';
import { frame } from '@fbincon/statusline-tui/drawing';
import { BackendError, parseResponse, requestText } from '@fbincon/statusline-core/editor/backend';
import { copyDraft } from '@fbincon/statusline-core/editor/draft';
import { packageManager, performPackage } from '@fbincon/statusline-core/editor/package-manager';
import { defaultDisplay } from '@fbincon/statusline-core/config/display';
import { performProfileAction, profilesKey, profilesView, saveProfileCopy } from '@fbincon/statusline-core/editor/profile-manager';
import { t as translate } from '@fbincon/statusline-core/i18n/messages';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import type { ConfigTarget, Operation } from '@fbincon/statusline-core/contracts/ui';
import { ProfileService } from '../src/config/profiles.js';
import { subprocess } from './final-cli-support.js';
import { setup } from './final-support.js';
import { allFiles } from './runtime-support.js';

async function fixture(t: TestContext, names: string[]) {
    const f = setup(t, true), profiles = new ProfileService(f.service);
    const requestedProject = join(f.root, 'Project 中文');
    mkdirSync(requestedProject);
    // The scheme stores the canonical root even when the input uses a temp path alias.
    const project = realpathSync.native(requestedProject);
    for (const name of names)
        profiles.mutate({ action: 'save', name, display: defaultDisplay(), expected_revision: profiles.read().revision });
    const calls: { operation: Operation; payload: unknown }[] = [];
    const control = { beforeRead: (_: ConfigTarget) => {}, afterProfileWrite: () => {} };
    const backend: Backend = { request(operation, payload = {}) {
        if (operation === 'read' && !Object.keys(payload as object).length) payload = { target: { kind: 'user' } };
        calls.push({ operation, payload });
        if (operation === 'read') control.beforeRead((payload as { target: ConfigTarget }).target);
        const result = f.protocol.handle(requestText(operation, payload));
        if (operation === 'profiles_apply' && result.status === 0) control.afterProfileWrite();
        return parseResponse(operation, { exitCode: result.status, stdout: JSON.stringify(result.response), stderr: '' });
    } };
    const session = await Session.open(backend, 'en'), e = session.state.editor;
    const key = (key: string, extra = {}) => session.key({ key, ...extra }, 64, 18);
    const keys = async (...list: string[]) => { for (const k of list) await key(k); };
    const open = () => key('o', { ctrl: true });
    const screen = () => frame(session.state, 64, 18).rows.map(row => row.map(span => span.text).join('')).join('\n');
    const profile = (name: string) => profiles.read().profiles.find(p => p.name === name)!;
    const rebind = (name: string) => profiles.mutate({ action: 'bind', id: profile(name).id, path: requestedProject, overwrite: true, expected_revision: profiles.read().revision });
    const saveBind = async () => {
        await open();
        await keys('end','up','up','up','enter');
        await key('Reviewed-A', { paste: true }); await key('enter');
        await key('u', { ctrl: true }); await key(requestedProject, { paste: true }); await key('enter');
        assert.equal(e.profiles?.action, 'save_bind');
        assert.equal(e.profiles?.cursor, 1);
        await keys('up','enter');
    };
    return { f, profiles, project, calls, control, session, e, key, keys, open, screen, profile, rebind, saveBind };
}

test('post-bind readback keeps the reviewed draft until an explicit scheme or project choice', async t => {
    for (const choice of ['scheme','project','changed-again']) {
        const a = await fixture(t, choice === 'project' ? ['Another-C'] : ['Concurrent-B', 'Another-C']);
        const candidate = copyDraft(a.e.draft);
        candidate.display.theme = 'light';
        candidate.host.hide_vim_mode_indicator = true;
        a.e.commitDraft(candidate);
        a.control.beforeRead = target => {
            if (target.kind !== 'project') return;
            a.control.beforeRead = () => {};
            assert.deepEqual(a.profiles.read().bindings, [{ root: a.project, profile_id: a.profile('Reviewed-A').id }]);
            if (choice === 'project') a.profiles.mutate({ action: 'save', name: 'Concurrent-B', display: defaultDisplay(), expected_revision: a.profiles.read().revision });
            a.rebind('Concurrent-B');
        };
        await a.saveBind();
        assert.equal(a.e.profiles?.page, 'target');
        assert.match(a.screen(), /Reviewed-A/u);
        assert.match(a.screen(), /Concurrent-B/u);
        assert.deepEqual(a.e.draft, candidate);
        assert.equal(a.e.profiles?.cursor, 0);
        const prior = allFiles(a.f.root);
        await a.key('enter');
        assert.equal(Boolean(a.e.profiles), false);
        const extra = copyDraft(a.e.draft);
        extra.display.use_colors = !extra.display.use_colors;
        a.e.commitDraft(extra);
        assert.equal(await a.key('s', { ctrl: true }), null);
        assert.equal(a.e.profiles?.page, 'target');
        assert.throws(() => a.e.beginSave(), error => error instanceof BackendError && error.code === 'profile_target_required');
        if (choice === 'scheme') await a.keys('down','enter');
        else {
            await a.keys('down','down','enter');
            assert.equal(a.e.profiles?.page, 'dirty');
            assert.equal(a.e.profiles?.cursor, 1);
            assert.match(a.screen(), /To \(1 projects\): Concurrent-B/u);
            await a.key('enter');
            assert.equal(a.e.profiles?.page, 'target');
            await a.keys('down','down','enter');
            if (choice === 'changed-again') a.rebind('Another-C');
            await a.keys('up','enter');
        }
        if (choice === 'changed-again') {
            assert.equal(a.e.profiles?.page, 'target');
            assert.match(a.screen(), /Another-C/u);
            assert.deepEqual(a.e.draft, extra);
            assert.equal(a.calls.filter(call => call.operation === 'apply').length, 0);
            continue;
        }
        assert.equal(a.e.profiles, null);
        assert.equal(a.e.profileDecision, null);
        assert.equal(a.e.baseline.configuration?.profile_id, a.profile(choice === 'scheme' ? 'Reviewed-A' : 'Concurrent-B').id);
        assert.deepEqual(allFiles(a.f.root), prior);
        assert.equal(a.e.draft.host.hide_vim_mode_indicator, true);
        assert.equal(a.e.draft.display.theme, choice === 'scheme' ? 'light' : defaultDisplay().theme);
        assert.equal(a.e.draft.display.use_colors, choice === 'scheme' ? extra.display.use_colors : defaultDisplay().use_colors);
        await a.key('d', { ctrl: true });
        await a.session.save();
        const count = defaultDisplay().instances.length;
        assert.equal(a.profile('Reviewed-A').display.instances.length, count + Number(choice === 'scheme'));
        assert.equal(a.profile('Concurrent-B').display.instances.length, count + Number(choice === 'project'));
        assert.equal(a.f.display().instances.length, count);
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 1);
    }
});

test('save and bind reviews an overlapping shared edit made by a second CLI after the display write', async t => {
    for (const choice of ['saved', 'project'] as const) {
        const a = await fixture(t, []);
        const project = { kind: 'project', path: a.project } as const;
        const cli = <O extends Operation>(operation: O, payload: unknown) => {
            const result = subprocess(a.f.root, ['ui', '--config-dir', a.f.root], requestText(operation, payload));
            assert(typeof result.status === 'number');
            return parseResponse(operation, { ...result, exitCode: result.status });
        };
        const modifyFromAnotherCli = (padding: number) => {
            const current = cli('read', { target: project });
            const draft = copyDraft(current.draft);
            draft.host.padding = padding;
            const result = cli('apply', { target: project, expected_revision: current.revision, draft });
            assert(result.changed);
            assert.equal(result.draft.host.padding, padding);
        };
        const prior = a.e.baseline;
        const original = copyDraft(a.e.draft);
        original.display.theme = 'light'; original.host.padding = 3;
        assert(a.e.replaceDraft(original));
        a.control.beforeRead = target => {
            if (target.kind !== 'project') return;
            a.control.beforeRead = () => {};
            assert.equal(a.e.draft.host.padding, 3);
            modifyFromAnotherCli(7);
        };
        await a.saveBind();
        const profile = a.profile('Reviewed-A');
        const target = choice === 'saved' ? { kind: 'profile', id: profile.id } as const : project;
        const manager = () => a.e.profiles;
        const applyCalls = () => a.calls.filter(call => call.operation === 'apply');
        const published = allFiles(a.f.root);
        const confirmedPadding = cli('read', { target: project });
        assert.deepEqual(confirmedPadding.draft, { display: original.display, host: { ...original.host, padding: 7 } });
        assert.equal(a.e.baseline, prior);
        assert.deepEqual(a.e.draft, original);
        assert.equal(a.e.profileDecision?.kind, 'saved');
        assert.equal(manager()?.page, 'target');
        assert.match(a.screen(), /Shared settings changed elsewhere/u);
        await a.key('enter');
        assert.equal(manager(), null);
        await a.key('s', { ctrl: true });
        assert.equal(manager()?.page, 'target');
        assert.match(a.screen(), /Shared settings changed elsewhere/u);
        const openComparison = async (before: number) => {
            await a.key('down');
            if (choice === 'project') await a.key('down');
            await a.key('enter');
            assert.equal(manager()?.page, 'dirty');
            assert.equal(manager()?.cursor, 1);
            const comparison = manager()?.next?.comparison;
            assert.deepEqual(comparison?.result.changes.map(change => [change.path, change.before, change.after]), [
                [['host', 'padding'], before, 3],
            ]);
            assert.deepEqual(manager()?.next?.target, target);
        };
        await openComparison(7);
        await a.key('enter'); // Default cancellation keeps the original draft and its decision.
        assert.equal(manager()?.page, 'target');
        assert.equal(a.e.baseline, prior);
        assert.deepEqual(a.e.draft, original);
        assert.deepEqual(allFiles(a.f.root), published);
        assert.equal(applyCalls().length, 0);

        await openComparison(7);
        modifyFromAnotherCli(8);
        const second = allFiles(a.f.root);
        await a.keys('up', 'enter');
        assert.equal(manager()?.page, 'target');
        assert.equal(a.e.baseline, prior);
        assert.deepEqual(allFiles(a.f.root), second);
        await openComparison(8);
        const revision = manager()!.next!.revision;
        await a.keys('up', 'enter');
        assert.equal(manager(), null);
        assert.equal(a.e.profileDecision, null);
        assert.equal(a.e.baseline.revision, revision);
        assert.equal(a.e.baseline.draft.host.padding, 8);
        assert.deepEqual(a.e.draft, original);
        assert.deepEqual(allFiles(a.f.root), second);
        assert.equal(applyCalls().length, 0);

        assert.equal(await a.key('s', { ctrl: true }), 'save');
        await a.session.save();
        assert.equal(applyCalls().length, 1);
        assert.deepEqual(applyCalls()[0]?.payload, { draft: original, expected_revision: revision, target });
        assert.deepEqual(cli('read', { target: project }).draft, original);
        assert.equal(a.profile('Reviewed-A').display.theme, 'light');
        assert.deepEqual(a.profiles.read().bindings, [{ root: a.project, profile_id: profile.id }]);
    }
});

test('read-only verification of a lost ordinary binding receipt resolves the current project without replaying the write', async t => {
    for (const action of ['bind', 'unbind'] as const) {
        const a = await fixture(t, ['A', 'B']);
        a.rebind('A');
        const target = { kind: 'project', path: a.project } as const;
        a.e.committed(await a.session.backend.request('read', { target }));
        const original = copyDraft(a.e.draft);
        original.display.theme = 'light';
        a.e.commitDraft(original);
        a.control.afterProfileWrite = () => {
            a.control.afterProfileWrite = () => {};
            throw new BackendError('backend_process', 'Lost successful profile receipt');
        };
        await a.open();
        if (action === 'bind')
            await a.keys('home', 'down', 'down', 'enter', 'end', 'up', 'enter', 'enter', 'up', 'enter', 'up', 'enter');
        else await a.keys('end', 'up', 'enter', 'enter', 'up', 'enter');
        const manager = () => a.e.profiles;
        const observed = () => a.e.profileDecision?.kind === 'project-changed' ? a.e.profileDecision.observed : undefined;
        assert.equal(manager()?.uncertain, true);
        assert.equal(a.profiles.readTarget(target).configuration.profile_id, action === 'bind' ? a.profile('B').id : null);
        const published = allFiles(a.f.root);
        a.control.beforeRead = () => { throw new BackendError('backend_process', 'Review readback failed'); };
        const beforeFailure = a.calls.length;
        await a.key('r');
        assert.deepEqual(a.calls.slice(beforeFailure).map(call => call.operation), ['profiles_read', 'read']);
        assert.equal(manager()?.uncertain, true);
        assert.deepEqual(allFiles(a.f.root), published);

        a.control.beforeRead = () => {};
        const beforeReview = a.calls.length;
        await a.key('r');
        assert.deepEqual(a.calls.slice(beforeReview), [{ operation: 'profiles_read', payload: {} }, { operation: 'read', payload: { target } }]);
        assert.equal(manager()?.uncertain, false);
        assert.equal(manager()?.page, 'target');
        assert.equal(manager()?.cursor, 0);
        assert.equal(observed()?.configuration.profile_id, action === 'bind' ? a.profile('B').id : null);
        assert.deepEqual(a.e.draft, original);
        assert.deepEqual(allFiles(a.f.root), published);
        await a.key('enter');
        await a.key('s', { ctrl: true });
        assert.equal(manager()?.page, 'target');
        assert.equal(a.calls.filter(call => call.operation === 'profiles_apply').length, action === 'bind' ? 2 : 1);
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 0);
        assert.deepEqual(allFiles(a.f.root), published);
    }
});

test('an ordinary binding transaction detaches the project draft even when the other scheme has identical values', async t => {
    for (const choice of ['original', 'original-changed', 'default', 'changed-again', 'read-failed'] as const) {
        const a = await fixture(t, ['A', 'B', 'C']);
        a.rebind('A');
        const target = { kind: 'project', path: a.project } as const;
        a.e.committed(await a.session.backend.request('read', { target }));
        const dirty = copyDraft(a.e.draft);
        dirty.display.theme = 'light'; dirty.host.padding = 4;
        a.e.replaceDraft(dirty);
        await a.open();
        assert.match(a.screen(), /› Current.*Project 中文 → A/u);
        if (choice === 'default') {
            await a.keys('end', 'up', 'enter', 'enter', 'up', 'enter');
        } else {
            await a.keys('home', 'down', 'down', 'enter', 'end', 'up', 'enter', 'enter');
            const beforeCancel = allFiles(a.f.root);
            await a.key('enter');
            assert.deepEqual(allFiles(a.f.root), beforeCancel);
            await a.keys('home', 'down', 'down', 'enter', 'end', 'up', 'enter', 'enter', 'up', 'enter');
            if (choice === 'read-failed') a.control.beforeRead = read => {
                if (read.kind === 'project') { a.control.beforeRead = () => {}; throw new BackendError('backend_process', 'Lost read result'); }
            };
            await a.keys('up', 'enter');
        }
        const binding = a.profiles.read().bindings.find(row => row.root === a.project);
        assert.equal(binding?.profile_id ?? null, choice === 'default' ? null : a.profile('B').id);
        assert.deepEqual(a.profile('A').display, a.profile('B').display);
        assert.equal(a.e.profileDecision?.kind, 'project-changed');
        assert.equal(a.e.profiles?.cursor, 0);
        assert.deepEqual(a.e.draft, dirty);
        if (choice === 'original-changed') a.profiles.mutate({ action: 'save', name: 'A', overwrite: true,
            display: { ...a.profile('A').display, theme: 'ember' }, expected_revision: a.profiles.read().revision });
        const persisted = allFiles(a.f.root);
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 0);
        if (choice === 'original' || choice === 'original-changed') {
            await a.key('enter');
            const manager = () => a.e.profiles;
            assert.equal(manager(), null);
            assert.equal(await a.key('s', { ctrl: true }), null);
            await a.keys('down', 'enter');
            if (choice === 'original-changed') {
                assert.equal(manager()?.page, 'dirty');
                assert(manager()?.next?.comparison?.result.changes.some(change => change.before === 'ember' && change.after === 'light'));
                await a.key('enter');
                assert.equal(manager()?.page, 'target');
                await a.keys('down', 'enter', 'up', 'enter');
            }
            assert.deepEqual(a.e.baseline.configuration?.target, { kind: 'profile', id: a.profile('A').id });
            assert.deepEqual(a.e.draft, dirty);
        } else if (choice === 'read-failed') {
            const observed = () => a.e.profileDecision?.kind === 'project-changed' ? a.e.profileDecision.observed : undefined;
            assert.equal(observed(), null);
            const start = a.calls.length;
            await a.keys('down', 'down', 'enter');
            assert.equal(observed()?.configuration.profile_id, a.profile('B').id);
            assert.deepEqual(a.calls.slice(start), [{ operation: 'read', payload: { target } }]);
        } else {
            await a.keys('down', 'down', 'enter');
            assert.equal(a.e.profiles?.page, 'dirty');
            assert.equal(a.e.profiles?.cursor, 1);
            await a.key('enter');
            assert.equal(a.e.profiles?.page, 'target');
            await a.keys('down', 'down', 'enter');
            if (choice === 'changed-again') a.rebind('C');
            await a.keys('up', 'enter');
            if (choice === 'default') {
                assert.equal(a.e.profileDecision, null);
                assert.equal(a.e.baseline.configuration?.reason, 'unbound');
                assert.deepEqual(a.e.draft, { ...dirty, display: a.e.baseline.draft.display });
            } else {
                assert.equal(a.e.profileDecision?.observed?.configuration.profile_id, a.profile('C').id);
                assert.deepEqual(a.e.draft, dirty);
            }
        }
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 0);
        if (choice !== 'changed-again') assert.deepEqual(allFiles(a.f.root), persisted);
        if (choice === 'original' || choice === 'original-changed') {
            await a.session.save();
            assert.equal(a.profile('A').display.theme, 'light');
            assert.notEqual(a.profile('B').display.theme, 'light');
            const writes = a.calls.filter(call => call.operation === 'apply');
            assert.equal(writes.length, 1);
            assert.deepEqual((writes[0]!.payload as { target: ConfigTarget }).target, { kind: 'profile', id: a.profile('A').id });
        }
    }
});

test('unlinking a child root detects an inherited target even when it still resolves to the same scheme ID', async t => {
    const a = await fixture(t, ['A']);
    a.rebind('A');
    const child = join(a.project, 'child'), folder = join(child, 'opened-folder');
    mkdirSync(folder, { recursive: true });
    a.profiles.mutate({ action: 'bind', id: a.profile('A').id, path: child, expected_revision: a.profiles.read().revision });
    a.e.committed(await a.session.backend.request('read', { target: { kind: 'project', path: folder } }));
    const dirty = copyDraft(a.e.draft);
    dirty.display.theme = 'light'; a.e.commitDraft(dirty);
    await a.open(); await a.keys('end', 'up', 'enter');
    await a.key('u', { ctrl: true }); await a.key(child, { paste: true });
    await a.keys('enter', 'up', 'enter');
    assert.equal(a.e.profileDecision?.kind, 'project-changed');
    assert.equal(a.e.profileDecision?.observed?.configuration.project_root, a.project);
    assert.equal(a.e.profileDecision?.observed?.configuration.profile_id, a.profile('A').id);
    assert.deepEqual(a.e.draft, dirty);
    assert.equal(a.calls.filter(call => call.operation === 'apply').length, 0);
});

test('same-name overwrite verifies the written display and preserves the independent pending draft', async t => {
    for (const usingCandidate of [false, true]) {
        const a = await fixture(t, ['A', 'B']);
        a.rebind('A');
        const target = { kind: 'profile', id: a.profile('A').id } as const;
        a.e.committed(await a.session.backend.request('read', { target }));
        const original = a.e.baseline;
        const draft = copyDraft(a.e.draft);
        draft.display.theme = 'light'; draft.host.padding = 5;
        a.e.replaceDraft(draft);
        if (usingCandidate) {
            saveProfileCopy(a.e, { ...draft.display, theme: 'ember' }, 'minimal');
            await performProfileAction(a.e, a.session.backend);
        } else {
            await a.open();
            await a.keys('end', 'up', 'up', 'up', 'up', 'enter');
        }
        assert.equal(a.e.profiles?.page, 'form');
        await a.key('A', { paste: true }); await a.keys('enter', 'up', 'enter');
        assert.equal(a.e.profiles?.message?.key, 'profiles.overwrite');
        await a.keys('up', 'enter');
        assert.equal(a.profile('A').display.theme, usingCandidate ? 'ember' : 'light');
        assert.equal(a.profile('B').display.theme, original.draft.display.theme);
        assert.deepEqual(a.e.baseline.configuration?.target, target);
        assert.notEqual(a.e.baseline.revision, original.revision);
        assert.equal(a.e.baseline.draft.host.padding, original.draft.host.padding);
        assert.equal(a.e.draft.host.padding, 5);
        assert.equal(a.e.profiles?.pendingSave, usingCandidate ? 'both' : 'host');
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 0);
        await a.key('escape');
        await a.session.save();
        assert.equal(a.profile('A').display.theme, 'light');
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 1);
    }
});

test('a named preset copy reports a missing draft target separately from remaining edits', async t => {
    for (const pending of [undefined, 'display', 'host', 'both'] as const) {
        const a = await fixture(t, ['Original']);
        const target = { kind: 'profile', id: a.profile('Original').id } as const;
        a.e.committed(await a.session.backend.request('read', { target }));
        const draft = copyDraft(a.e.draft);
        if (pending === 'display' || pending === 'both') draft.display.theme = 'light';
        if (pending === 'host' || pending === 'both') draft.host.padding = 5;
        a.e.commitDraft(draft);
        a.profiles.mutate({ action: 'delete', id: target.id, expected_revision: a.profiles.read().revision });
        a.e.retainProfileDraft({ kind: 'deleted', name: 'Original' });
        const history = structuredClone(a.e.history);
        const display = { ...draft.display, theme: 'ember' } as const;
        saveProfileCopy(a.e, display, 'minimal');
        await performProfileAction(a.e, a.session.backend);
        await a.key('Independent copy', { paste: true });
        await a.keys('enter', 'up', 'enter');
        assert.deepEqual(a.profile('Independent copy').display, display);
        assert.deepEqual(a.e.draft, draft);
        assert.deepEqual(a.e.history, history);
        assert.deepEqual(a.e.baseline.configuration?.target, target);
        assert.equal(a.e.profileDecision?.kind, 'deleted');
        assert.equal(a.e.profiles?.pendingSave, pending);
        assert.equal(a.e.profiles?.message?.key, 'quick.copy_saved');
        const lines = profilesView(a.e, 'en', 100, 12, 'Ctrl+S').map(row => row.text);
        assert(lines.includes(translate('profiles.detached_target', 'en', { name: 'Original' })));
        for (const kind of ['display', 'host', 'both']) {
            assert.equal(lines.includes(translate('profiles.display_saved_pending.' + kind, 'en')), pending === kind);
        }
        assert(!lines.includes(translate('profiles.return_to_save', 'en', { key: 'Ctrl+S' })));
        assert(!a.calls.some(call => call.operation === 'apply'));
    }
});

test('project list identifies the current binding, distinguishes long paths and opens a read-only full path', async t => {
    const a = await fixture(t, ['A', 'B']);
    const parent = join(a.f.root, 'same project prefix 中文'.repeat(4));
    const roots = ['team-甲', 'team-乙'].map(name => join(parent, name));
    for (const path of roots) {
        mkdirSync(path, { recursive: true });
        a.profiles.mutate({ action: 'bind', id: a.profile('A').id, path, overwrite: true, expected_revision: a.profiles.read().revision });
    }
    // Stored bindings resolve aliases such as macOS /var -> /private/var.
    const secondBinding = realpathSync.native(roots[1]!);
    a.e.committed(await a.session.backend.request('read', { target: { kind: 'project', path: roots[0]! } }));
    await a.open();
    const compact = () => profilesView(a.e, 'en', 32, 8);
    const manager = () => a.e.profiles;
    assert.match(compact().find(row => row.selected)!.text, /› Current.*team-甲/u);
    await a.keys('enter', 'enter');
    assert.equal(manager(), null);
    assert.deepEqual(a.e.baseline.configuration?.target, { kind: 'project', path: roots[0] });
    await a.open();
    await a.key('down');
    assert.match(compact().find(row => row.selected)!.text, /› #2 ….*team-乙/u);
    assert(compact().some(row => row.text.includes('Current') && row.text.includes('team-甲')));
    await a.keys('enter', 'end', 'enter');
    assert.equal(a.e.profiles?.page, 'path');
    const chunks = new Map<number, string>();
    for (let i = 0; i < 12; i++) {
        const offset = a.e.profiles!.detailScroll;
        profilesView(a.e, 'en', 32, 5).forEach((row, index) => {
            if (!/^\d+–\d+\/\d+$/u.test(row.text)) chunks.set(offset + index, row.text);
        });
        profilesKey(a.e, { key: 'pagedown' }, 'en', 32, 5);
    }
    assert([...chunks.values()].join('').includes(secondBinding));
    await a.key('g', { ctrl: true });
    assert.equal(a.e.profiles?.page, 'actions');
    assert.equal(a.e.profiles?.projectRoot, secondBinding);
    assert.equal(a.calls.filter(call => call.operation === 'apply' || call.operation === 'profiles_apply').length, 0);
    await a.keys('escape', 'escape');
    a.e.committed(await a.session.backend.request('read', { target: { kind: 'project', path: a.project } }));
    assert.match(a.screen().split('\n')[0]!, /Project · User default/u);
    await a.open();
    assert.match(compact().find(row => row.selected)!.text, /› Current.*User default/u);
    await a.key('tab');
    assert.equal(a.e.profiles?.page, 'path');
    assert.equal(a.e.profiles?.pathDetails?.root, a.project);
    await a.keys('escape', 'enter');
    assert.equal(a.e.profiles, null);
    assert.deepEqual(a.e.baseline.configuration?.target, { kind: 'project', path: a.project });
    a.e.committed(await a.session.backend.request('read', { target: { kind: 'user' } }));
    assert.match(a.screen().split('\n')[0]!, /Editing User default/u);
});

test('rename reports an occupied name on its editable field instead of offering overwrite', async t => {
    const a = await fixture(t, ['A', 'B']);
    await a.open();
    await a.keys('home', 'down', 'enter', 'down', 'down', 'enter');
    await a.key('u', { ctrl: true }); await a.key('B', { paste: true });
    await a.keys('enter', 'up', 'enter');
    assert.equal(a.e.profiles?.page, 'form');
    assert.equal(a.e.profiles?.fields[0]?.input.value, 'B');
    assert.equal(a.e.profiles?.message?.key, 'profiles.rename_duplicate');
    assert.equal(a.e.profiles?.confirmation, null);
    await a.key('u', { ctrl: true }); await a.key('C', { paste: true });
    await a.keys('enter', 'up', 'enter');
    assert(a.profile('C'));
    assert(a.profile('B'));
});

test('a missing directory only permits another project read or an explicitly chosen scheme', async t => {
    const a = await fixture(t, []);
    a.control.beforeRead = target => {
        if (target.kind !== 'project') return;
        a.control.beforeRead = () => {};
        removeTree(a.project);
        assert.equal(existsSync(a.project), false);
    };
    await a.saveBind();
    assert.equal(a.e.profiles?.page, 'target');
    assert.match(a.screen(), /Read the project binding again/u);
    assert.doesNotMatch(a.screen(), /Open project scheme/u);
    const start = a.calls.length;
    await a.keys('down','down','enter');
    assert.equal(a.e.profiles?.page, 'target');
    assert.equal(a.calls.slice(start).filter(call => call.operation === 'apply' || call.operation === 'profiles_apply').length, 0);
    mkdirSync(a.project);
    await a.keys('down','down','enter');
    assert.equal(a.e.baseline.configuration?.profile_name, 'Reviewed-A');
    assert.equal(a.e.profileDecision, null);
});

test('Save As from the rebind decision reviews the current registry and refuses further concurrent edits', async t => {
    const a = await fixture(t, ['B']);
    a.control.beforeRead = target => {
        if (target.kind !== 'project') return;
        a.control.beforeRead = () => {}; a.rebind('B');
    };
    await a.saveBind();
    const chooseCopy = () => a.keys('down','down','down','enter');
    await chooseCopy();
    assert.equal(a.e.profiles?.library?.revision, a.profiles.read().revision);
    await a.key('Copy-C', { paste: true }); await a.key('enter');
    a.profiles.mutate({ action: 'rename', id: a.profile('B').id, name: 'Renamed B', expected_revision: a.profiles.read().revision });
    await a.keys('up','enter');
    assert.equal(a.profile('Copy-C'), undefined);
    assert.equal(a.e.profiles?.message?.key, 'profiles.error.conflict');
    await a.key('enter');
    assert.equal(a.e.profiles?.page, 'target');
    await chooseCopy();
    await a.key('Copy-C', { paste: true }); await a.keys('enter','up','enter');
    assert.equal(a.e.baseline.configuration?.profile_id, a.profile('Copy-C').id);
    assert.deepEqual(a.profiles.read().bindings, [{ root: a.project, profile_id: a.profile('Renamed B').id }]);
});

test('a late post-bind answer does not detach a newer editing target', async t => {
    const a = await fixture(t, ['New target']), next = await a.session.backend.request('read', { target: { kind: 'profile', id: a.profile('New target').id } });
    a.control.beforeRead = target => {
        if (target.kind !== 'project') return;
        a.control.beforeRead = () => {};
        a.e.committed(next);
    };
    await a.saveBind();
    assert.equal(a.e.baseline.configuration?.profile_name, 'New target');
    assert.equal(a.e.profileDecision, null);
    assert.equal(a.e.profiles?.page, 'list');
    assert.equal(a.profile('Reviewed-A').display.instances.length, defaultDisplay().instances.length);
});

test('a disappeared scheme recovers both a definite refused save and an unverified earlier write', async t => {
    for (const lost of [false, true]) {
        const a = await fixture(t, ['Removed']);
        await a.open(); await a.keys('down','enter','enter');
        await a.key('d', { ctrl: true });
        const submittedDraft = copyDraft(a.e.draft);
        if (lost) {
            const submitted = a.e.beginSave();
            await a.session.backend.request('apply', { draft: submitted.draft, expected_revision: submitted.revision, target: submitted.target });
            a.e.saveFailed('backend_process');
        }
        a.profiles.mutate({ action: 'delete', id: a.profile('Removed').id, expected_revision: a.profiles.read().revision });
        const before = allFiles(a.f.root);
        if (lost) await a.session.reconcile();
        else await assert.rejects(a.session.save(), error => error instanceof BackendError && error.code === 'profile_missing');
        assert.equal(a.e.saveState, 'idle');
        assert.equal(a.e.pendingSave, null);
        assert.equal(a.e.profiles?.page, 'target');
        assert.deepEqual(a.e.profileDecision, { kind: 'deleted', name: 'Removed', ...(lost ? { unverifiedSave: true } : {}) });
        assert.deepEqual(a.e.draft, submittedDraft);
        assert.deepEqual(allFiles(a.f.root), before);
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 1);
    }
});

test('a saved scheme remains on disk when its post-bind read fails and retry only reads the reviewed root', async t => {
    const a = await fixture(t, []);
    a.control.beforeRead = target => {
        if (target.kind !== 'project') return;
        a.control.beforeRead = () => {};
        throw new BackendError('backend_process', 'Lost read result');
    };
    await a.saveBind();
    assert.equal(a.e.profiles?.page, 'target');
    assert.match(a.screen(), /Reviewed-A/u);
    const before = allFiles(a.f.root), start = a.calls.length;
    await a.keys('down','down','enter');
    assert.equal(a.e.profileDecision, null);
    assert.equal(a.e.baseline.configuration?.profile_name, 'Reviewed-A');
    assert.deepEqual(a.calls.slice(start).filter(call => ['read','apply','profiles_apply'].includes(call.operation)),
        [{ operation: 'read', payload: { target: { kind: 'project', path: a.project } } }]);
    assert.deepEqual(allFiles(a.f.root), before);
});

test('deleting the current scheme preserves clean and modified drafts for Save As or explicit discard', async t => {
    for (const modified of [false, true]) {
        const a = await fixture(t, ['Review-Me', 'Other']);
        await a.open(); await a.keys('down','enter','enter');
        assert.equal(a.e.baseline.configuration?.profile_name, 'Review-Me');
        if (modified) {
            const pending = copyDraft(a.e.draft);
            pending.display.theme = 'light';
            pending.host.hide_vim_mode_indicator = true;
            a.e.commitDraft(pending);
        }
        const pending = copyDraft(a.e.draft), history = structuredClone(a.e.history);
        const before = allFiles(a.f.root);
        const selectDelete = async () => { await a.keys('home','down','enter','down','down','down','enter'); };
        await a.open(); await selectDelete();
        assert.equal(a.e.profiles?.cursor, 1);
        await a.key('enter');
        assert.deepEqual(allFiles(a.f.root), before);
        assert.deepEqual(a.e.draft, pending);
        assert.deepEqual(a.e.history, history);
        assert.equal(a.e.profileDecision, null);
        await selectDelete(); await a.keys('up','enter');
        assert.equal(a.e.profiles?.page, 'target');
        assert.equal(a.profile('Review-Me'), undefined);
        assert.deepEqual(a.e.draft, pending);
        assert.equal(a.e.modified, true);
        await a.key('enter');
        const afterDelete = allFiles(a.f.root);
        await a.key('d', { ctrl: true });
        const count = a.e.draft.display.instances.length;
        assert.equal(await a.key('s', { ctrl: true }), null);
        assert.equal(a.e.profiles?.page, 'target');
        assert.deepEqual(allFiles(a.f.root), afterDelete);
        assert.equal(a.calls.filter(call => call.operation === 'apply').length, 0);
        if (!modified) {
            await a.key('enter');
            const pkg = packageManager(); pkg.effect = 'save-draft';
            await performPackage(pkg, a.session.backend, a.e);
            assert.equal(pkg.closed, true);
            assert.equal(a.e.profiles?.page, 'target');
            assert.deepEqual(allFiles(a.f.root), afterDelete);
            await a.keys('down','down','enter','home','down','enter','enter');
            assert.equal(a.e.profiles?.page, 'dirty');
            await a.keys('up','enter');
            assert.equal(a.e.baseline.configuration?.profile_name, 'Other');
            assert.equal(a.e.modified, false);
            assert.deepEqual(allFiles(a.f.root), afterDelete);
            continue;
        }
        await a.keys('down','enter');
        await a.key('Kept copy', { paste: true }); await a.keys('enter','up','enter');
        assert.equal(a.profile('Kept copy').display.instances.length, count);
        assert.equal(a.e.baseline.configuration?.profile_name, 'Kept copy');
        assert.equal(a.e.modified, true);
        assert.equal(a.e.draft.host.hide_vim_mode_indicator, true);
        await a.key('d', { ctrl: true }); await a.session.save();
        assert.equal(a.profile('Kept copy').display.instances.length, count + 1);
        assert.equal(a.profile('Other').display.instances.length, defaultDisplay().instances.length);
        assert.equal(a.f.display().instances.length, defaultDisplay().instances.length);
        assert.equal(a.profile('Review-Me'), undefined);
        assert.equal(a.e.modified, false);
    }
});
