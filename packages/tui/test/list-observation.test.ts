import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import type { PackageControl, ProfilesResult, ResultFor, SourcesResult } from '@fbincon/statusline-core/contracts/ui';
import { openProfiles } from '@fbincon/statusline-core/editor/profile-manager';
import { openSources } from '@fbincon/statusline-core/editor/source-manager';
import { t, text } from '@fbincon/statusline-core/i18n/messages';
import { ForegroundRefresh, IDLE_REFRESH_MS } from '../src/foreground-refresh.js';
import { listObservationNotice, listObservationTarget } from '../src/list-observation.js';
import { managerRefresh, manualManagerRefresh } from '../src/manager-refresh.js';
import type { Backend, ObserveOperation, ObserveOptions } from '../src/session.js';
import { fixture, plain } from './fixtures.js';

type Snapshot = ProfilesResult | SourcesResult;
type Kind = 'sources' | 'profiles';

function browser(kind: Kind) {
    const state = fixture('zh-CN'), { editor } = state;
    assert(editor.commitDraft({ ...editor.draft, host: { ...editor.draft.host, padding: 1 } }));
    const read = kind === 'sources' ? 'sources_read' : 'profiles_read';
    const libraries = () => {
        if (kind === 'sources') {
            openSources(editor);
            const view = editor.sources!;
            view.library = {
                version: 4, revision: 'initial', bindings: [], automatic: [], sources: ['Alpha', 'Beta'].map(name => ({
                    id: name.toLowerCase(), name, kind: 'json', revision: 'definition', enabled: true,
                    scope: { project: null, agent: null, session: null }, ttl_seconds: 300,
                    settings: { path: '/example.json', pointer: '', observed_at_pointer: '', unit: '' },
                })),
            };
            view.cursor = 1;
            const sources = [{ ...view.library.sources[1]!, name: 'Updated' }, view.library.sources[0]!];
            return { view, replacement: { ...view.library, revision: 'updated', sources } };
        }
        openProfiles(editor);
        const view = editor.profiles!;
        const display = editor.baseline.draft.display;
        const profile = (id: string, name: string) => ({ id, name, display });
        view.library = { version: 1, revision: 'initial', profiles: [profile('alpha', 'Alpha'), profile('beta', 'Beta')], bindings: [] };
        view.cursor = 2;
        return { view, replacement: { ...view.library, revision: 'updated', profiles: [profile('beta', 'Updated'), profile('alpha', 'Alpha')] } };
    };
    const { view, replacement } = libraries(), initial = view.library!;
    editor.shortcuts.snapshot.bindings = { 'reload-profiles': 'X', 'reload-sources': 'X' };
    view.effect = null;
    const reads: { signal: AbortSignal; options?: ObserveOptions; resolve(snapshot: Snapshot): void; reject(error: Error): void }[] = [];
    const backend: Backend = {
        request(operation) { return assert.fail('Unexpected foreground request: ' + operation); },
        async observe<O extends ObserveOperation>(operation: O, payload: unknown, signal: AbortSignal, control?: PackageControl,
            options?: ObserveOptions): Promise<ResultFor<O>> {
            assert.equal(operation, read);
            assert.deepEqual(payload, {});
            assert.equal(control, undefined);
            return await new Promise<Snapshot>((resolve, reject) => reads.push({ signal, options, resolve, reject })) as ResultFor<O>;
        },
    };
    const queued: (() => boolean)[] = [];
    let now = 0, visible = true;
    const refresh = new ForegroundRefresh(() => visible ? managerRefresh(editor, backend) ?? listObservationTarget(editor, backend) : null, () => now);
    refresh.bind(apply => queued.push(apply));
    const tick = (ms = 0) => { now += ms; refresh.tick(); };
    const notice = () => listObservationNotice(editor);
    const apply = async () => {
        await setImmediate();
        assert.equal(queued.length, 1);
        return queued.shift()!();
    };
    const setVisible = (value: boolean) => { visible = value; tick(); };
    return { state, editor, view, initial, replacement, reads, backend, tick, apply, notice, refresh, setVisible };
}

function watchLists(backend: Backend) {
    const watches: { kind: Kind; hint: () => void; closed: boolean }[] = [];
    backend.watchList = (kind, hint) => {
        const watch = { kind, hint, closed: false };
        watches.push(watch);
        return () => {
            assert.equal(watch.closed, false);
            watch.closed = true;
        };
    };
    return watches;
}

for (const kind of ['sources', 'profiles'] as const) {
    test(`${kind} detect a different revision without replacing the displayed list`, async context => {
        const f = browser(kind);
        context.after(() => f.refresh.close());
        let watchAttempts = 0;
        f.backend.watchList = () => { watchAttempts++; throw new Error('watch unavailable'); };
        const draftSnapshot = () => JSON.stringify([f.editor.baseline, f.editor.draft, f.editor.history]);
        const draft = draftSnapshot();
        const cursor = f.view.cursor;
        const originalMessage = f.view.message = text('input.overflow');
        const hint = t('ui.refresh.changed', 'zh-CN', { key: 'X' });
        f.tick();
        assert.equal(await f.apply(), false);
        f.tick(IDLE_REFRESH_MS - 1);
        assert.equal(f.reads.length, 0, 'opening the list already loaded its contents');
        f.tick(1);
        f.reads[0]!.resolve(f.initial);
        assert.equal(await f.apply(), false);
        assert.equal(f.notice(), null);

        f.tick(IDLE_REFRESH_MS);
        f.reads[1]!.resolve(f.replacement);
        assert.equal(await f.apply(), true);
        assert.deepEqual(f.notice()?.params, { key: 'X' });
        const screen = plain(f.state, 64, 18).join('\n');
        assert(screen.includes(hint));
        assert(screen.includes(t('input.overflow', 'zh-CN')));
        assert(screen.includes('Beta'));
        assert(!screen.includes('Updated'));
        assert.equal(f.view.cursor, cursor);
        assert.equal(f.view.library, f.initial);
        assert.equal(f.view.message, originalMessage);
        assert.equal(draftSnapshot(), draft);

        f.tick(IDLE_REFRESH_MS);
        f.reads[2]!.resolve({ ...f.replacement, revision: 'updated-again' });
        assert.equal(await f.apply(), false, 'another difference uses the same visible notice');
        f.tick(IDLE_REFRESH_MS);
        f.reads[3]!.reject(new Error('temporary read failure'));
        assert.equal(await f.apply(), false);
        assert.equal(f.notice()?.key, 'ui.refresh.changed');
        f.tick(2 * IDLE_REFRESH_MS - 1);
        assert.equal(f.reads.length, 4);
        f.tick(1);
        f.reads[4]!.resolve(f.initial);
        assert.equal(await f.apply(), true, 'the authoritative revision can change back');
        assert.equal(f.notice(), null);
        assert.equal(watchAttempts, 1, 'the low-frequency probe does not keep trying to subscribe');
    });

    test(`${kind} give an explicit reread priority over a pending change check`, async context => {
        const f = browser(kind);
        context.after(() => f.refresh.close());
        const watches = watchLists(f.backend);
        f.tick();
        await f.apply();
        assert.equal(watches[0]?.kind, kind);
        f.tick(IDLE_REFRESH_MS);
        f.reads[0]!.resolve(f.replacement);
        assert.equal(await f.apply(), true);
        f.tick(IDLE_REFRESH_MS);
        const pending = f.reads[1]!;
        assert.equal(pending.options?.automatic, true);

        const key = { key: 'x' };
        assert.equal(f.state.key(key), kind);
        assert(manualManagerRefresh(f.editor, key));
        f.refresh.immediate();
        f.refresh.immediate();
        assert(pending.signal.aborted);
        assert(watches[0]!.closed);
        watches[0]!.hint();
        assert.equal(f.reads.length, 2, 'only one observation is in flight');
        pending.resolve({ ...f.replacement, revision: 'discarded' });
        await setImmediate();
        assert.equal(f.reads.length, 3, 'one manual reread starts after cancellation');
        assert.equal(f.view.library, f.initial);
        assert.equal(f.reads[2]!.options?.automatic, undefined, 'manual rereads require the current host facts');
        f.reads[2]!.resolve(f.replacement);
        assert.equal(await f.apply(), true);
        assert.equal(f.view.library, f.replacement);
        assert.equal(f.view.cursor, kind === 'sources' ? 0 : 1, 'the original selection follows its ID');
        assert.equal(f.notice(), null);
        assert.equal(await f.apply(), false, 'observing the refreshed list does not immediately reread it');
        assert.equal(f.reads.length, 3);
        assert.deepEqual(watches.map(watch => watch.closed), [true, false]);
    });
}

test('watch hints coalesce, including during a pending read, and respect failure backoff', async context => {
    const f = browser('sources');
    context.after(() => f.refresh.close());
    const watches = watchLists(f.backend);
    f.tick();
    await f.apply();
    const { hint } = watches[0]!;

    hint();
    f.tick(150);
    hint();
    f.tick(99);
    assert.equal(f.reads.length, 0);
    f.tick(1);
    assert.equal(f.reads.length, 1);
    assert.equal(f.notice(), null, 'a filesystem event alone does not establish a change');

    hint();
    hint();
    f.tick(250);
    assert.equal(f.reads.length, 1, 'verification remains single-flight');
    f.reads[0]!.resolve(f.replacement);
    assert.equal(await f.apply(), true);
    assert.equal(f.reads.length, 2, 'events during the first check request one follow-up');
    f.reads[1]!.reject(new Error('read failed after change event'));
    assert.equal(await f.apply(), false);

    hint();
    f.tick(2 * IDLE_REFRESH_MS - 1);
    assert.equal(f.reads.length, 2, 'a new hint does not bypass failure backoff');
    f.tick(1);
    f.reads[2]!.resolve(f.initial);
    assert.equal(await f.apply(), true);
    assert.equal(f.notice(), null);
    f.tick();
    assert.equal(f.reads.length, 3);
    assert.equal(watches.length, 1);
});

test('list change checks discard replies after a list is hidden, replaced or closed', async context => {
    const f = browser('profiles');
    context.after(() => f.refresh.close());
    const watches = watchLists(f.backend);
    f.tick();
    await f.apply();
    f.tick(IDLE_REFRESH_MS);
    const hidden = f.reads[0]!;
    f.setVisible(false);
    assert(hidden.signal.aborted);
    assert(watches[0]!.closed);
    watches[0]!.hint();
    hidden.resolve(f.replacement);
    await setImmediate();
    assert.equal(f.notice(), null);
    f.tick(5 * IDLE_REFRESH_MS);
    assert.equal(f.reads.length, 1);

    f.setVisible(true);
    assert.deepEqual(watches.map(watch => watch.closed), [true, false]);
    const old = f.reads[1]!;
    assert(old, 'resume checks the current revision');
    const next = { ...f.editor.profiles!, fields: [], page: 'form' as const };
    f.editor.profiles = next;
    assert.equal(listObservationTarget(f.editor, f.backend), null);
    old.resolve(f.replacement);
    assert.equal(await f.apply(), false);
    assert.equal(next.library, f.initial);
    assert(watches[1]!.closed, 'entering a form ends its list subscription');

    f.editor.profiles = null;
    f.tick(5 * IDLE_REFRESH_MS);
    assert.equal(f.reads.length, 2);
    assert.equal(f.notice(), null);
});
