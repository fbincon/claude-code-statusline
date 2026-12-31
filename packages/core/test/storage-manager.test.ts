import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultDisplay } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import type {
    BackupRestoreReview, DescribeResult, ReadResult, StorageActionResult, StorageEntry, StorageInventory,
} from '../src/contracts/ui.js';
import { BackendError } from '../src/editor/backend.js';
import { copyDraft, Editor } from '../src/editor/draft.js';
import { packageKey, packageManager, performPackage, type PackageBackend, type PackageManager } from '../src/editor/package-manager.js';
import { packageView } from '../src/editor/package-view.js';
import { verifyStorage } from '../src/editor/storage-manager.js';
import { t } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';

const directory = '/fixture/Claude 配置';
const revision = (character: string) => character.repeat(64);
const entry = (id: string, input: Partial<StorageEntry> = {}): StorageEntry => ({
    id, revision: revision('a'), kind: 'backup', name: '备份-' + id, path: directory + '/' + id, owner: directory,
    bytes: 1024, created_at: '2026-11-28T00:00:00Z', references: [], reasons: [], removable: true, restorable: true, ...input,
});
const backup = entry('backup-reviewed', { removable: false, references: ['recovery-reference'], reasons: ['referenced'] });
const cache = entry('cache-reviewed', { kind: 'cache', restorable: false });
const backupReview: BackupRestoreReview = {
    version: 1, id: backup.id, revision: revision('b'), config_dir: directory, legacy: true, preserved_count: 20,
    files: [{ role: 'display', path: directory + '/display.json', state: 'before', action: 'replace',
        current: revision('c'), proposed: revision('d'), fields: [] }],
    warnings: ['legacy_backup'],
};

function inventory(rows: StorageEntry[], offset = 0, id?: string): StorageInventory {
    const selected = id ? rows.filter(row => row.id === id) : rows;
    return {
        version: 1, revision: revision('f'), config_dir: directory, prefix: null, offset, total: selected.length,
        total_bytes: 4096, reclaimable_bytes: 1024, incomplete: false, recovery: [], rows: selected.slice(offset, offset + 16),
    };
}

function result(action: StorageActionResult['action'], id: string): StorageActionResult {
    return { version: 1, action, id, changed: true, backup_dir: action === 'restore' ? directory + '/new-backup' : null };
}

function makeEditor(surface: 'native' | 'terminal' = 'native') {
    const read: ReadResult = {
        draft: { display: defaultDisplay(), host: { ...DEFAULT_HOST } },
        revision: revision('0'), installed: true, installation: {}, backend_version: 'test',
        capabilities: { host_version: null, subagent_rows: 'unknown', native_mod: 'unknown',
            native_mod_loaded: null, data_observation: 'not_observed' },
    };
    const description = { catalog: [], options: {
        padding: { minimum: 0, maximum: 32 }, 'refresh-interval': { minimum: 1, maximum: 3600 },
    } } as unknown as DescribeResult;
    return new Editor(description, read, surface);
}

function driver(request: (operation: string, payload: unknown) => unknown) {
    const calls: { operation: string; payload: unknown }[] = [];
    const backend = { request(operation: string, payload: unknown) {
        calls.push({ operation, payload });
        return request(operation, payload);
    } } as PackageBackend;
    return { calls, backend };
}

function layout(view: PackageManager, width = 64, height = 10) {
    return packageView(view, 'en', width, height);
}

function press(view: PackageManager, key: string, selected?: string) {
    if (selected) { view.selected = selected; view.part = 0; }
    layout(view);
    if (selected) assert.equal(view.selected, selected);
    return packageKey(view, { key });
}

async function openStorage(backend: PackageBackend, editor?: Editor, view = packageManager()) {
    view.effect = null;
    assert.equal(press(view, 'enter', 'storage'), 'packages');
    await performPackage(view, backend, editor);
    assert.equal(view.mode, 'storage');
    return view;
}

function openItem(view: PackageManager, item: StorageEntry, action: 'restore' | 'cleanup') {
    assert.equal(press(view, 'enter', 'storage-item:' + item.id), null);
    assert.equal(view.mode, 'storage-item');
    return press(view, 'enter', 'storage-review-' + action);
}

test('storage pages work without a package prefix and review and cancellation make no writes', async () => {
    const rows = [...Array.from({ length: 16 }, (_, index) => entry('other-' + index)), backup, cache];
    const { backend, calls } = driver((operation, payload) => {
        if (operation === 'backup_review') return backupReview;
        assert.equal(operation, 'storage_inventory');
        const { prefix, offset } = payload as { prefix: null; offset: number };
        assert.equal(prefix, null);
        return inventory(rows, offset);
    });
    const view = await openStorage(backend);
    assert.equal(view.storage.inventory?.reclaimable_bytes, 1024);
    assert.equal(press(view, 'enter', 'next-page'), 'packages');
    await performPackage(view, backend);
    assert.equal(view.storage.inventory?.offset, 16);
    assert.equal(openItem(view, backup, 'restore'), 'packages');
    await performPackage(view, backend);
    const items = layout(view, 32, 5);
    assert(items.every(row => displayWidth(row.text) <= 32));
    assert.equal(items.find(row => row.selected)?.key, 'confirm-cancel');
    assert.equal(press(view, 'enter'), null);
    assert.equal(view.mode, 'storage-item');
    assert.equal(view.selected, 'storage-review-restore');
    assert(!layout(view).some(row => row.key === 'storage-review-cleanup'));
    press(view, 'escape');
    assert.equal(view.mode, 'storage');
    assert.equal(view.selected, 'storage-item:' + backup.id);
    assert.deepEqual(calls, [
        { operation: 'storage_inventory', payload: { prefix: null, offset: 0 } },
        { operation: 'storage_inventory', payload: { prefix: null, offset: 16 } },
        { operation: 'backup_review', payload: { id: backup.id } },
    ]);
});

const deferred = (item: StorageEntry): StorageEntry =>
    ({ ...item, revision: revision('6'), removable: false, restorable: false, reasons: ['review_required'] });

test('opening deferred storage reviews one item and uses its verified revision even when the overview is incomplete', async () => {
    const listed = deferred(backup);
    const current = { ...backup, revision: revision('7'), removable: true, reasons: [], references: [] };
    const rows = [...Array.from({ length: 16 }, (_, index) => entry('earlier-' + index)), listed, cache];
    const prefix = '/fixture/prefix';
    let removed = false;
    const { backend, calls } = driver((operation, payload) => {
        if (operation === 'storage_inventory') {
            const { offset, id } = payload as { offset: number; id?: string };
            return { ...inventory(id ? [current] : removed ? rows.filter(row => row.id !== backup.id) : rows, offset, id),
                prefix, incomplete: true };
        }
        assert.equal(operation, 'storage_cleanup');
        assert.deepEqual(payload, { id: current.id, prefix, revision: current.revision });
        removed = true;
        return result('cleanup', current.id);
    });
    const view = packageManager();
    view.prefix = prefix;
    await openStorage(backend, undefined, view);
    assert.equal(press(view, 'enter', 'next-page'), 'packages');
    await performPackage(view, backend);
    const page = view.storage.inventory;
    assert.equal(press(view, 'enter', 'storage-item:' + listed.id), 'packages');
    assert(!layout(view).some(row => row.key === 'storage-review-restore' || row.key === 'storage-review-cleanup'));
    await performPackage(view, backend);
    assert.deepEqual(calls[2], { operation: 'storage_inventory', payload: { prefix, offset: 0, id: listed.id } });
    assert.equal(view.storage.inventory, page);
    assert.equal(view.storage.offset, 16);
    assert.equal(view.storage.inventory?.total, 18);
    const verified = layout(view);
    assert(verified.some(row => row.key === 'storage-review-restore'));
    assert(verified.some(row => row.key === 'storage-review-cleanup'));
    press(view, 'enter', 'storage-review-cleanup');
    assert.equal(layout(view).find(row => row.selected)?.key, 'confirm-cancel');
    assert.equal(press(view, 'enter'), null);
    assert.equal(calls.length, 3);
    assert.equal(press(view, 'escape'), null);
    assert.equal(view.mode, 'storage');
    assert.equal(press(view, 'enter', 'storage-item:' + listed.id), 'packages');
    assert(!layout(view).some(row => row.key === 'storage-review-cleanup'));
    await performPackage(view, backend);
    assert.deepEqual(calls[3], calls[2]);
    press(view, 'enter', 'storage-review-cleanup');
    assert.equal(press(view, 'enter', 'storage-confirm-cleanup'), 'packages');
    await performPackage(view, backend);
    assert.equal(removed, true);
    assert.equal(view.storage.inventory?.offset, 16);
    assert.equal(view.storage.inventory?.total, 17);
});

test('a deferred storage lookup rejects a different directory, prefix, item or path and accepts a protected exact row', async () => {
    const listed = deferred(backup), exact = inventory([backup], 0);
    const lookups: StorageInventory[] = [
        { ...exact, config_dir: directory + '/different' },
        { ...exact, prefix: '/different-prefix' },
        inventory([entry('different-item')]),
        inventory([{ ...backup, path: backup.path + '/different' }]),
        inventory([]),
        inventory([{ ...backup, restorable: false, reasons: ['unreadable'] }]),
    ];
    const { backend, calls } = driver((operation, payload) => {
        assert.equal(operation, 'storage_inventory');
        return (payload as { id?: string }).id ? lookups.shift() : inventory([listed]);
    });
    const view = await openStorage(backend);
    for (let index = 0; index < 6; index++) {
        assert.equal(press(view, 'enter', 'storage-item:' + listed.id), 'packages');
        await performPackage(view, backend);
        assert.equal(view.mode, 'storage-item');
        assert(!layout(view).some(row => row.key === 'storage-review-restore' || row.key === 'storage-review-cleanup'));
        if (index < 5) assert.equal(typeof view.message === 'object' && view.message?.key, 'storage.ui.changed');
        press(view, 'escape');
    }
    assert.equal(calls.length, 7);
    assert.equal(lookups.length, 0);
});

test('a late read for an abandoned storage selection never opens an action on the next item', async () => {
    const first = deferred(backup), other = entry('backup-other'), second = deferred(other);
    const callbacks: ((result: StorageInventory) => void)[] = [];
    const { backend, calls } = driver((operation, payload) => {
        assert.equal(operation, 'storage_inventory');
        return (payload as { id?: string }).id
            ? new Promise<StorageInventory>(resolve => callbacks.push(resolve)) : inventory([first, second]);
    });
    const view = await openStorage(backend);
    press(view, 'enter', 'storage-item:' + first.id);
    const former = performPackage(view, backend);
    assert.equal(view.busy, true);
    press(view, 'escape');
    assert.equal(view.mode, 'storage');
    assert.equal(view.busy, false);
    press(view, 'enter', 'storage-item:' + second.id);
    const active = performPackage(view, backend);
    callbacks[0]!(inventory([backup]));
    await former;
    assert.equal(view.busy, true);
    assert.equal(view.mode, 'storage-item');
    assert(!layout(view).some(row => row.key === 'storage-review-restore' || row.key === 'storage-review-cleanup'));
    callbacks[1]!(inventory([other]));
    await active;
    assert.equal(view.busy, false);
    assert(layout(view).some(row => row.key === 'storage-review-restore'));
    assert.deepEqual(calls.slice(1), [first, second].map(row =>
        ({ operation: 'storage_inventory', payload: { prefix: null, offset: 0, id: row.id } })));
});

test('storage cleanup rejects stale evidence, uses the selected item revision, and reports a known deletion despite a read failure', async () => {
    let selected = cache, applied = false, first = true;
    const { backend, calls } = driver((operation, payload) => {
        if (operation === 'storage_inventory') {
            if (applied) throw new Error('Inventory is unavailable after deletion');
            return inventory([selected]);
        }
        assert.equal(operation, 'storage_cleanup');
        assert.deepEqual(payload, { prefix: null, id: cache.id, revision: first ? cache.revision : selected.revision });
        if (first) {
            first = false;
            selected = { ...cache, revision: revision('e') };
            throw new BackendError('configuration_conflict', 'Unrelated process changed the cache');
        }
        applied = true;
        return result('cleanup', cache.id);
    });
    const view = await openStorage(backend);
    assert.equal(openItem(view, cache, 'cleanup'), null);
    assert.equal(layout(view).find(row => row.selected)?.key, 'confirm-cancel');
    press(view, 'enter');
    assert.equal(view.selected, 'storage-review-cleanup');
    assert.equal(calls.length, 1);
    press(view, 'enter');
    assert.equal(press(view, 'enter', 'storage-confirm-cleanup'), 'packages');
    await performPackage(view, backend);
    assert.equal(view.mode, 'storage');
    assert.equal(typeof view.message === 'object' && view.message?.key, 'storage.ui.changed');
    assert.equal(view.storage.pending, null);
    assert.equal(openItem(view, selected, 'cleanup'), null);
    assert.equal(press(view, 'enter', 'storage-confirm-cleanup'), 'packages');
    await performPackage(view, backend);
    assert.deepEqual(view.storage.receipt, result('cleanup', cache.id));
    assert.equal(typeof view.message === 'object' && view.message?.key, 'storage.ui.removed');
});

test('a partial overview needs positive evidence of absence for the same selection', async () => {
    const review = { action: 'cleanup' as const, id: backup.id, prefix: null, configDir: directory, revision: backup.revision };
    for (const absent_id of [undefined, 'unrelated', backup.id]) {
        const { backend, calls } = driver(() => ({ ...inventory([]), incomplete: true, absent_id }));
        assert.equal(await verifyStorage(backend, review), absent_id === backup.id ? 'matches' : 'unknown');
        assert.deepEqual(calls, [{ operation: 'storage_inventory', payload: { prefix: null, id: backup.id, offset: 0 } }]);
    }
});

for (const action of ['restore', 'cleanup'] as const) {
    test('a partial ' + action + ' keeps the reviewed action until readback can establish the result', async () => {
        const editor = makeEditor();
        const item = action === 'restore' ? backup : entry('backup-partially-removed', { restorable: false });
        const mutation = action === 'restore' ? 'backup_restore' : 'storage_cleanup';
        let interrupted = false;
        const { backend, calls } = driver((operation, payload) => {
            if (operation === 'storage_inventory') {
                if (interrupted && (payload as { id?: string }).id) return { ...inventory([]), incomplete: true };
                return inventory([item]);
            }
            if (operation === 'backup_review') {
                if (interrupted) throw new BackendError('configuration_conflict', 'Recovery required');
                return backupReview;
            }
            assert.equal(operation, mutation);
            interrupted = true;
            throw new BackendError('io_error', 'Publication could not be verified');
        });
        const view = await openStorage(backend, editor);
        openItem(view, item, action);
        if (action === 'restore') await performPackage(view, backend, editor);
        assert.equal(press(view, 'enter', 'storage-confirm-' + action), 'packages');
        await performPackage(view, backend, editor);
        assert.equal(view.storage.pending?.action, action);
        assert.equal(typeof view.message === 'object' && view.message?.key, 'storage.ui.unknown');
        const pending = view.storage.pending;
        assert.equal(press(view, 'enter', 'storage-verify'), 'packages');
        await performPackage(view, backend, editor);
        assert.equal(view.storage.pending, pending);
        assert.equal(view.storage.receipt, null);
        assert.equal(calls.filter(call => call.operation === mutation).length, 1);
        assert.equal(calls.at(-1)?.operation, action === 'restore' ? 'backup_review' : 'storage_inventory');
    });
}

test('a lost cleanup response remains visible across manager visits and is resolved with a read of the exact item', async () => {
    const editor = makeEditor();
    let removed = false, wrongRoot = true;
    const { backend, calls } = driver((operation, payload) => {
        if (operation === 'storage_cleanup') {
            removed = true;
            throw new BackendError('backend_timeout', 'Response lost');
        }
        assert.equal(operation, 'storage_inventory');
        const { offset, id } = payload as { offset: number; id?: string };
        const page = inventory(removed ? [] : [cache], offset, id);
        return id && wrongRoot ? { ...page, config_dir: '/another-root' } : page;
    });
    const view = await openStorage(backend, editor);
    openItem(view, cache, 'cleanup');
    press(view, 'enter', 'storage-confirm-cleanup');
    await performPackage(view, backend, editor);
    assert.equal(typeof view.message === 'object' && view.message?.key, 'storage.ui.unknown');
    assert.equal(view.storage.pending?.action, 'cleanup');
    assert.equal(view.storage.receipt, null);
    press(view, 'escape');
    assert.equal(press(view, 'escape'), 'packages');
    await performPackage(view, backend, editor);
    const reopened = await openStorage(backend, editor);
    assert.equal(reopened.storage.pending?.action, 'cleanup');
    assert.equal(press(reopened, 'enter', 'storage-verify'), 'packages');
    await performPackage(reopened, backend, editor);
    assert.equal(reopened.storage.pending?.action, 'cleanup');
    assert.equal(typeof reopened.message === 'object' && reopened.message?.key, 'storage.ui.unknown');
    wrongRoot = false;
    assert.equal(press(reopened, 'enter', 'storage-verify'), 'packages');
    await performPackage(reopened, backend, editor);
    assert.equal(typeof reopened.message === 'object' && reopened.message?.key, 'storage.ui.verified_cleanup');
    assert.equal(reopened.storage.pending, null);
    assert.equal(calls.filter(call => call.operation === 'storage_cleanup').length, 1);
    assert(calls.some(call => call.operation === 'storage_inventory' &&
        (call.payload as { id?: string }).id === cache.id));
});

for (const surface of ['native', 'terminal'] as const) test(`ordinary restoration retains the ${surface} draft and opens a fresh comparison`, async () => {
    const editor = makeEditor(surface), original = editor.baseline;
    const edited = copyDraft(editor.draft);
    edited.display.statusline_language = 'ko';
    editor.commitDraft(edited);
    const history = editor.history, draft = copyDraft(editor.draft);
    const stored = copyDraft(original.draft);
    stored.display.use_colors = !stored.display.use_colors;
    const read: ReadResult = { ...original, revision: revision('d'), draft: stored };
    const { backend, calls } = driver((operation, payload) => {
        if (operation === 'storage_inventory') return inventory([backup, cache]);
        if (operation === 'backup_review') return backupReview;
        if (operation === 'read') return read;
        if (operation === 'export') {
            assert.deepEqual(payload, { draft, overwrite: false, path: 'statusline-before-restore.json' });
            return { path: 'statusline-before-restore.json' };
        }
        assert.equal(operation, 'backup_restore');
        assert.deepEqual(payload, { id: backup.id, revision: backupReview.revision });
        return result('restore', backup.id);
    });
    const view = await openStorage(backend, editor);
    openItem(view, backup, 'restore');
    await performPackage(view, backend, editor);
    assert.equal(view.storage.dirtyDraft, true);
    assert(layout(view, 32, 6).some(row => row.text.includes(t('storage.ui.confirm_keep_draft', 'en'))));
    assert.equal(layout(view).find(row => row.selected)?.key, 'confirm-cancel');
    assert.equal(press(view, 'enter', 'storage-export-draft'), null);
    assert.equal(press(view, 'enter'), 'packages');
    await performPackage(view, backend, editor);
    assert.equal(view.mode, 'storage-restore');
    assert.equal(editor.modified, true);
    assert.equal(calls.some(call => call.operation === 'backup_restore'), false);
    assert.equal(press(view, 'enter', 'storage-confirm-restore'), 'packages');
    await performPackage(view, backend, editor);
    assert.equal(view.mode, 'storage');
    assert.equal(view.storage.reviewDraft, true);
    assert.equal(editor.baseline, original);
    assert.equal(editor.history, history);
    assert.deepEqual(editor.draft, draft);
    press(view, 'escape');
    assert.equal(press(view, 'escape'), 'packages');
    await performPackage(view, backend, editor);
    assert.equal(editor.changeReview?.comparison, 1);
    assert.deepEqual(editor.changeReview?.current, read);
    assert.equal(editor.baseline, original);
    assert.equal(calls.some(call => call.operation === 'apply'), false);
});

test('saving the dirty draft during restore preparation consumes the review without restoring', async () => {
    const editor = makeEditor();
    const draft = copyDraft(editor.draft);
    draft.display.statusline_language = 'ko';
    editor.commitDraft(draft);
    const { backend, calls } = driver((operation, payload) => {
        if (operation === 'backup_review') return backupReview;
        if (operation === 'storage_inventory') return inventory([backup]);
        assert.equal(operation, 'apply');
        assert.deepEqual(payload, { draft, expected_revision: revision('0') });
        return { ...editor.baseline, draft, revision: revision('1'), changed: true, backup_dir: directory + '/new-backup' };
    });
    const view = await openStorage(backend, editor);
    openItem(view, backup, 'restore');
    await performPackage(view, backend, editor);
    assert.equal(press(view, 'enter', 'storage-save-draft'), 'packages');
    await performPackage(view, backend, editor);
    assert.equal(view.mode, 'storage');
    assert.equal(view.storage.restore, null);
    assert.equal(editor.baseline.revision, revision('1'));
    assert.equal(editor.modified, false);
    assert.equal(calls.some(call => call.operation === 'backup_restore'), false);
});

test('restore readback can verify a reviewed absent file without repeating the write', async () => {
    const file = { ...backupReview.files[0]!, state: 'absent', action: 'remove', proposed: null } as const;
    const { backend, calls } = driver(operation => {
        assert.equal(operation, 'backup_review');
        return { ...backupReview, files: [{ ...file, action: 'unchanged', current: null }] };
    });
    assert.equal(await verifyStorage(backend, { action: 'restore', review: { ...backupReview, files: [file] } }), 'matches');
    assert.deepEqual(calls, [{ operation: 'backup_review', payload: { id: backup.id } }]);
});

for (const reply of ['received', 'lost']) {
    test('restored editor preferences keep the reopen guidance after confirmation, response ' + reply, async () => {
        const editor = makeEditor(), warning = t('storage.reason.editor_reopen', 'en');
        const file = { ...backupReview.files[0]!, role: 'ui-language', path: directory + '/statusline-ui.json' };
        let restored = false;
        const { backend } = driver(operation => {
            if (operation === 'storage_inventory') return inventory([backup]);
            if (operation === 'backup_review') return { ...backupReview, warnings: restored ? [] : ['editor_reopen'],
                files: [restored ? { ...file, action: 'unchanged', current: file.proposed } : file] };
            if (operation === 'read') return editor.baseline;
            assert.equal(operation, 'backup_restore');
            restored = true;
            if (reply === 'lost') throw new BackendError('backend_timeout', 'Timeout');
            return result('restore', backup.id);
        });
        const view = await openStorage(backend, editor);
        openItem(view, backup, 'restore');
        await performPackage(view, backend, editor);
        assert(layout(view, 150, 40).some(row => row.text.includes(warning)));
        press(view, 'enter', 'storage-confirm-restore');
        await performPackage(view, backend, editor);
        if (reply === 'lost') {
            assert(!view.storage.reopenEditor);
            press(view, 'enter', 'storage-verify');
            await performPackage(view, backend, editor);
        }
        assert(layout(view, 150, 40).some(row => row.text.includes(warning)));
    });
}

test('an unconfirmed source restore checks refreshed semantic revisions and issues only one mutation', async () => {
    const editor = makeEditor(), sourceRevision = revision('e');
    const review: BackupRestoreReview = {
        ...backupReview,
        files: [{ role: 'sources', path: directory + '/sources.json', state: 'before', action: 'replace',
            current: revision('c'), proposed: sourceRevision, fields: [] }],
        warnings: ['source_permissions_review'],
    };
    let restored = false;
    const { backend, calls } = driver(operation => {
        if (operation === 'storage_inventory') return inventory([backup]);
        if (operation === 'backup_review') return restored ? {
            ...review, revision: revision('4'),
            files: [{ ...review.files[0]!, action: 'unchanged', current: sourceRevision }],
        } : review;
        if (operation === 'read') return editor.baseline;
        assert.equal(operation, 'backup_restore');
        restored = true;
        throw new BackendError('backend_timeout', 'Lost the response after publishing the source registry');
    });
    const view = await openStorage(backend, editor);
    openItem(view, backup, 'restore');
    await performPackage(view, backend, editor);
    assert.equal(press(view, 'enter', 'storage-confirm-restore'), 'packages');
    await performPackage(view, backend, editor);
    assert.equal(view.storage.pending?.action, 'restore');
    assert.equal(press(view, 'enter', 'storage-verify'), 'packages');
    await performPackage(view, backend, editor);
    assert.equal(typeof view.message === 'object' && view.message?.key, 'storage.ui.verified_restore');
    assert.equal(view.storage.pending, null);
    assert.equal(calls.filter(call => call.operation === 'backup_restore').length, 1);
});

test('Native backup review pages dense Unicode while the confirmation remains reachable', async () => {
    const long = '目录👩‍🔬é'.repeat(350);
    const review = { ...backupReview, files: [backupReview.files[0]!, {
        ...backupReview.files[0]!, role: 'profiles', path: directory + '/' + long + '/last-file.json',
    }] };
    const { backend } = driver(operation => operation === 'storage_inventory' ? inventory([backup]) : review);
    const view = await openStorage(backend);
    openItem(view, backup, 'restore');
    await performPackage(view, backend);
    const upper = layout(view, 220, 213), before = view.detailScroll;
    assert(upper.length <= 24);
    assert(upper.every(row => row.text.length <= 194));
    assert.equal(upper.find(row => row.selected)?.key, 'confirm-cancel');
    packageKey(view, { key: 'end' });
    const lower = layout(view, 220, 213);
    assert(view.detailScroll > before);
    assert(lower.some(row => row.text.includes('last-file.json')));
    assert(lower.some(row => row.key === 'storage-confirm-restore'));
});


test('Native backup detail layout is reused across redraws and refreshed for changed content', async () => {
    const dense = '/目录👩‍🔬é'.repeat(160);
    const item = { ...backup };
    const file = { ...backupReview.files[0]!, path: directory + dense + '/original-file.json' };
    const review = { ...backupReview, files: [file] };
    const { backend, calls } = driver(operation => operation === 'storage_inventory' ? inventory([item]) : review);
    const view = await openStorage(backend);
    assert.equal(openItem(view, item, 'restore'), 'packages');
    await performPackage(view, backend);

    const iterate = String.prototype[Symbol.iterator];
    function render(target: PackageManager, language: 'en' | 'zh-CN' = 'en', width = 220, height = 213) {
        // Count scans of the long fixture text during this synchronous render.
        // Always restore the original iterator before making an assertion.
        let scans = 0;
        String.prototype[Symbol.iterator] = function (this: string) {
            if (this.length > 192 && this.includes('目录')) scans++;
            return iterate.call(this);
        };
        try {
            const rows = packageView(target, language, width, height);
            return { rows, scans };
        } finally {
            String.prototype[Symbol.iterator] = iterate;
        }
    }

    const initial = render(view);
    assert(initial.scans > 0);
    const redraw = render({ ...view });
    assert.deepEqual(redraw.rows, initial.rows);
    assert.equal(redraw.scans, 0);

    const shorter = render({ ...view }, 'en', 220, 12);
    assert(shorter.rows.length < redraw.rows.length);
    assert.equal(shorter.scans, 0);
    assert.equal(shorter.rows.find(row => row.selected)?.key, 'confirm-cancel');
    assert.equal(packageKey(view, { key: 'end' }), null);
    const bottom = render(view);
    assert.equal(bottom.scans, 0);
    assert(bottom.rows.some(row => row.text.includes('original-file.json')));
    assert(bottom.rows.some(row => row.key === 'storage-confirm-restore'));

    // Changing only the action state must keep using the same detail text.
    item.restorable = false;
    const protectedView = render(view);
    assert.equal(protectedView.scans, 0);
    assert(!protectedView.rows.some(row => row.key === 'storage-confirm-restore'));
    assert.equal(protectedView.rows.find(row => row.selected)?.key, 'confirm-cancel');

    // The review object keeps its identity while its path and revision change.
    const proposed = revision('9');
    file.path = directory + dense + '/updated-file.json';
    file.proposed = proposed;
    const updated = render(view);
    assert(updated.scans > 0);
    assert(!updated.rows.some(row => row.text.includes('original-file.json')));
    assert(updated.rows.some(row => row.text.includes('updated-file.json')));
    assert(updated.rows.some(row => row.text.includes(proposed)));

    review.files.push({ ...file, role: 'settings', path: directory + '/added-file.json' });
    assert(render(view).scans > 0);
    assert.equal(packageKey(view, { key: 'end' }), null);
    const extended = render(view);
    assert.equal(extended.scans, 0);
    assert(extended.rows.some(row => row.text.includes('added-file.json')));

    const narrower = render({ ...view, detailScroll: 0 }, 'en', 52, 12);
    assert(narrower.scans > 0);
    assert(narrower.rows.every(row => displayWidth(row.text) <= 52));
    const localized = render({ ...view, detailScroll: 0 }, 'zh-CN', 52, 12);
    assert(localized.scans > 0);
    assert(localized.rows.some(row => row.selected && row.text.includes(t('ui.hints.cancel', 'zh-CN'))));

    view.storage.dirtyDraft = true;
    item.restorable = true;
    const draft = render(view, 'zh-CN', 52);
    assert(draft.rows.some(row => row.text.includes(t('storage.ui.confirm_keep_draft', 'zh-CN'))));
    assert.equal(draft.rows.find(row => row.selected)?.key, 'confirm-cancel');
    assert.equal(packageKey(view, { key: 'enter' }), null);
    assert.equal(view.mode, 'storage-item');
    const returned = render(view);
    assert(returned.rows.some(row => row.text.includes(item.path)));
    assert(!returned.rows.some(row => row.text.includes('updated-file.json')));
    assert.deepEqual(calls.map(call => call.operation), ['storage_inventory', 'backup_review']);
});
