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
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import type { ConfigTarget, Operation } from '@fbincon/statusline-core/contracts/ui';
import { ProfileService } from '../src/config/profiles.js';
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
    const control = { beforeRead: (_: ConfigTarget) => {} };
    const backend: Backend = { request(operation, payload = {}) {
        if (operation === 'read' && !Object.keys(payload as object).length) payload = { target: { kind: 'user' } };
        calls.push({ operation, payload });
        if (operation === 'read') control.beforeRead((payload as { target: ConfigTarget }).target);
        const result = f.protocol.handle(requestText(operation, payload));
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
