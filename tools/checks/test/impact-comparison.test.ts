import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import type { PackageComparison } from '../../build/impact-package.js';
import { stageComparedPackage } from '../impact-comparison.js';
import { hash } from '../impact-content.js';

function comparisonFixture(t: TestContext) {
    const root = fs.mkdtempSync(join(tmpdir(), 'impact-comparison '));
    t.after(() => {
        removeTree(root);
        assert(!fs.existsSync(root));
    });
    const directory = join(root, 'plan.json.package');
    const output = join(root, 'check');
    const candidate = join(directory, 'head.tgz');
    const report = join(directory, 'comparison.json');
    const bytes = Buffer.from('original candidate bytes');
    const base = 'a'.repeat(40);
    const head = 'b'.repeat(40);
    fs.mkdirSync(directory);
    fs.mkdirSync(output);
    fs.writeFileSync(candidate, bytes);

    function writeReport(fields: Partial<PackageComparison> = {}) {
        const comparison: PackageComparison = {
            schema_version: 1,
            kind: 'package-comparison',
            base,
            head,
            base_sha256: hash('base candidate bytes'),
            head_sha256: hash(bytes),
            equivalent: true,
            changed_members: [],
            ...fields,
        };
        const evidence = JSON.stringify(comparison, null, 2) + '\n';
        fs.writeFileSync(report, evidence);
        return { base, head, route: 'maintenance' as const, comparison_sha256: hash(evidence) };
    }

    return { root, directory, output, candidate, report, bytes, writeReport };
}

test('scoped installation stages the exact compared candidate bytes and checksum', async t => {
    const f = comparisonFixture(t);
    const plan = f.writeReport();
    const staged = await stageComparedPackage(plan, f.output, f.directory);
    assert.deepEqual(staged, { file: join(f.output, 'head.tgz'), sha256: hash(f.bytes) });
    assert.deepEqual(fs.readFileSync(staged.file), f.bytes);
    assert.equal(fs.readFileSync(join(f.output, 'SHA256SUMS'), 'utf8'), `${staged.sha256}  head.tgz\n`);

    fs.writeFileSync(f.candidate, 'replacement');
    assert.deepEqual(fs.readFileSync(staged.file), f.bytes);
});

test('explicit candidate copies must match the plan proof and original digest', async t => {
    const f = comparisonFixture(t);
    const plan = f.writeReport();
    const downloads = join(f.root, 'downloaded artifact');
    fs.mkdirSync(downloads);
    const copy = join(downloads, 'candidate-from-comparison.tgz');
    fs.writeFileSync(copy, 'different candidate bytes');
    await assert.rejects(stageComparedPackage(plan, f.output, f.directory, copy), /Candidate digest differs/u);
    assert.deepEqual(fs.readdirSync(f.output), []);

    fs.writeFileSync(copy, f.bytes);
    await assert.rejects(stageComparedPackage(plan, f.output, undefined, copy), /Missing comparison.json/u);
    fs.copyFileSync(f.report, join(downloads, 'comparison.json'));
    const staged = await stageComparedPackage(plan, f.output, join(f.root, 'missing.package'), copy);
    assert.deepEqual(fs.readFileSync(staged.file), f.bytes);
});

test('scoped installation rejects changed report bytes, revisions and route', async t => {
    const f = comparisonFixture(t);
    const plan = f.writeReport();
    fs.appendFileSync(f.report, '\n');
    await assert.rejects(stageComparedPackage(plan, f.output, f.directory), /Package comparison digest differs/u);

    const cases: [Partial<PackageComparison>, RegExp][] = [
        [{ base: 'c'.repeat(40) }, /comparison base differs/u],
        [{ head: 'c'.repeat(40) }, /comparison head differs/u],
        [{ equivalent: false }, /Invalid package comparison result/u],
        [{ equivalent: false, changed_members: ['package.json'] }, /comparison route differs/u],
    ];
    for (const [fields, message] of cases) {
        const changedPlan = f.writeReport(fields);
        await assert.rejects(stageComparedPackage(changedPlan, f.output, f.directory), message);
    }
    assert.deepEqual(fs.readdirSync(f.output), []);
});
