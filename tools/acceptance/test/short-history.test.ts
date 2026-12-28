import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createSync } from 'tar';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { sha256 } from '../../build/files.js';
import { historyProfileBudget, officialHistoryProfilePhases, officialTransitionPhases, OFFICIAL_VERSION_SEQUENCE_MS,
    supervisionBudget, versionChildBudget, versionManagementBudget, VERSION_SEQUENCE_MS } from '../budgets.js';
import { shortHistoryObserver, verifyShortInstalledArchive } from '../short-history.js';
import { settlePackageHistories } from '../version-management.js';

test('local one-worker histories keep both archives in order without changing hosted scheduling', async () => {
    const versions = ['3.7.0', '3.8.0'] as const;
    for (const [platform, env, expected] of [
        ['linux', { STATUSLINE_TEST_WORKERS: '1' }, 1],
        ['darwin', { STATUSLINE_TEST_WORKERS: '1' }, 1],
        ['linux', { STATUSLINE_TEST_WORKERS: '2' }, 2],
        ['linux', { GITHUB_ACTIONS: 'true', STATUSLINE_TEST_WORKERS: '1' }, 2],
        ['win32', { GITHUB_ACTIONS: 'true' }, 1],
    ] as const) {
        let active = 0, peak = 0;
        const results = await settlePackageHistories(versions, async version => {
            peak = Math.max(peak, ++active);
            await Promise.resolve();
            active--;
            return version;
        }, platform, env);
        assert.equal(peak, expected);
        assert.deepEqual(results, versions.map(value => ({ status: 'fulfilled', value })));
    }
    const failure = new Error('history interrupted');
    const attempted: string[] = [];
    const failed = await settlePackageHistories(versions, async version => {
        attempted.push(version);
        throw failure;
    }, 'linux', { STATUSLINE_TEST_WORKERS: '1' });
    assert.deepEqual(attempted, ['3.7.0']);
    assert.deepEqual(failed, [{ status: 'rejected', reason: failure }]);
});

test('the short profile admits the original baseline without either the other archive or the separate editor allowance', () => {
    for (const official of [true, false]) {
        assert.equal(versionChildBudget('3.8.0', official, 'short'), supervisionBudget([{ name: 'baseline', budgetMs: official ? OFFICIAL_VERSION_SEQUENCE_MS : VERSION_SEQUENCE_MS }]));
        for (const windows of [true, false]) {
            assert.equal(historyProfileBudget(windows, 'full', official), versionManagementBudget(windows, official));
            assert(historyProfileBudget(windows, 'short', official) < historyProfileBudget(windows, 'full', official));
            assert.deepEqual(officialHistoryProfilePhases(windows, 'full'), officialTransitionPhases(windows));
        }
    }
});

test('short history checks actual installed files, including a non-entry file, against the archive at each transition', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'short-history-')), source = join(root, 'package'), installed = join(root, 'installed'), archive = join(root, 'test.tgz');
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    const missingNative = '@koromix/koffi-' + (process.platform === 'win32' ? 'linux' : 'win32') + '-x64';
    for (const [file, bytes] of Object.entries({ 'package.json': JSON.stringify({ optionalDependencies: { [missingNative]: '3.3.3' } }),
        'entry.js': 'entry', 'config.js': 'original', ['node_modules/' + missingNative + '/native.node']: 'foreign' })) {
        fs.mkdirSync(dirname(join(source, file)), { recursive: true }); fs.writeFileSync(join(source, file), bytes);
    }
    createSync({ cwd: root, file: archive, gzip: true, noDirRecurse: true }, [
        'package/package.json','package/entry.js','package/config.js','package/node_modules/' + missingNative + '/native.node',
    ]);
    fs.cpSync(source, installed, { recursive: true }); removeTree(join(installed, 'node_modules')); assert(!fs.existsSync(join(installed, 'node_modules')));
    assert.equal(verifyShortInstalledArchive(installed, archive), sha256(fs.readFileSync(archive)));
    fs.writeFileSync(join(installed, 'config.js'), 'altered');
    assert.throws(() => verifyShortInstalledArchive(installed, archive), /Installed file differs/u);
});

test('the explicit disable and reinstall probe rejects a historical package in place of the upgraded candidate', async t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'short-candidate-'));
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    fs.writeFileSync(join(root, 'package.json'), '{"version":"3.8.0"}');
    const observer = shortHistoryObserver({ root, entry: '', node: '', npm: '', config: root, shim: '', archive: '', legacy: '', audit: '', registry: '',
        invoke: async () => { throw new Error('Must not invoke another package'); } });
    await assert.rejects(observer.disableAndReinstall('3.16.1'), /must exercise the upgraded candidate/u);
});
