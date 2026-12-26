import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { sha256 } from '../../build/files.js';
import { WINDOWS_STABILITY_SELECTION } from '../../checks/ci-section-evidence.js';
import { repoRoot } from '../../migration/ts-03/common.js';
import { stabilitySource, STABILITY_SCENARIO } from '../native-stability/selection.js';

test('Windows stability repeats the current conflict test with the original assertions and deadline', () => {
    const original = readFileSync(join(repoRoot, 'mods/statusline-native/tests/integration/advanced.test.ts'), 'utf8');
    const source = stabilitySource(original);
    assert.equal(sha256(source), WINDOWS_STABILITY_SELECTION);
    assert.equal(source.match(/^test\(/gmu)?.length, 1);
    assert(source.includes("test('" + STABILITY_SCENARIO + "', {timeoutMs: 20000}"));
    assert.equal(source.match(/^  expect\(/gmu)?.length, 4);
    assert(source.includes("expect(fixture.configCalls).toEqual([{key:'verbose',value:true}])"));
    assert(source.includes("expect(fixture.configCalls.length).toBe(1)"));
    assert(source.includes('text:/Changed elsewhere/') && source.includes('text:/Value no longer fits/'));
    assert(!source.includes('Claude preference recovery only rereads'));
});

test('the stability selector excludes unrelated registrations and refuses missing or duplicate cases', () => {
    const selected = "test('" + STABILITY_SCENARIO + "', () => {});";
    const extras = "for (const n of [1, 2]) test('another ' + n, () => {});";
    assert.equal(stabilitySource(selected + '\n' + extras), selected);
    assert.throws(() => stabilitySource(extras), /exactly one/u);
    assert.throws(() => stabilitySource(selected + '\n' + selected), /exactly one/u);
});
