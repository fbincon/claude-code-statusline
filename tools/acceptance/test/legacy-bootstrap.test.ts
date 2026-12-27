import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { requiresLegacyRecovery, verifyLegacyCalls } from '../version-management/legacy-bootstrap.js';

test('the compatibility journey applies only to the two reviewed historical host versions', () => {
    assert.equal(requiresLegacyRecovery(undefined), false);
    for (const version of ['2.1.287', '2.1.289', '2.1.310', '2.1.326', '2.1.330', '2.1.332', '2.1.358']) {
        assert.equal(requiresLegacyRecovery({ version, executable: 'claude', args: [] }),
            version === '2.1.326' || version === '2.1.332');
    }
});

test('historical integration recovery requires both original refusals and both successful marketplace checks', () => {
    const root = resolve('isolated 中文 &');
    const calls = ['statusline-native', 'statusline-runtime'].flatMap(name => [
        { args: ['plugin', 'validate', '--strict', join(root, name)], code: 0 },
        { args: ['plugin', 'validate', '--strict', join(root, name, 'plugins', name)], code: 1 },
    ]);
    verifyLegacyCalls(root, calls);
    for (const change of [
        calls.slice(1), calls.toReversed(), [...calls, { args: ['plugin', 'list'], code: 1 }],
        calls.map(row => ({ ...row, code: 0 })), calls.map(row => ({ ...row, code: 1 })),
        calls.map(row => ({ ...row, args: row.args.filter(arg => arg !== '--strict') })),
        calls.map(row => ({ ...row, args: [...row.args.slice(0, -1), join(root, 'other')] })),
    ]) assert.throws(() => verifyLegacyCalls(root, change));
});
