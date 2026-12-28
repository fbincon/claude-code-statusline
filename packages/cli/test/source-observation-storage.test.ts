import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { SourceContext, SourceDefinition, SourceObservation } from '@fbincon/statusline-core/contracts/ui';
import { definition, emptyObservation, observationContext, parseObservation } from '@fbincon/statusline-core/extensions/model';
import { revision } from '@fbincon/statusline-platform/hash';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { ConfigurationService } from '../src/config/service.js';
import { SourceObservations } from '../src/sources/observations.js';
import { SourceService } from '../src/sources/service.js';

const scope = { project: null, session: null, agent: null };
const actual = { ...scope, session: 'session', branch: null, head: null };
const command = "const fs = require('node:fs'); const [input, trace, id] = process.argv.slice(1); " +
    "fs.appendFileSync(trace, id + '\\n'); process.stdout.write(fs.readFileSync(input));";

function fixture(t: TestContext) {
    const parent = realpathSync(process.env.STATUSLINE_TEST_STORAGE_ROOT ?? tmpdir());
    const root = mkdtempSync(join(parent, 'source observations 状态 $ '));
    t.after(() => { removeTree(root); assert.equal(existsSync(root), false); });
    const cache = new SourceObservations(root);
    const directory = join(cache.root, 'observations');
    const trace = join(root, 'provider-calls.txt');
    const input = (id: string) => join(root, id === 'Build' ? 'upper fixture.txt' : 'lower fixture.txt');
    const settings = (id: string) => ({
        executable: process.execPath, cwd: root, args: ['-e', command, input(id), trace, id],
        input: { session: 'session' }, output: 'text',
    });
    const source = (id: string) => definition({
        id, kind: 'command', name: id, scope, ttl_seconds: 600, enabled: true, revision: 'r1', settings: settings(id),
    });
    const service = () => new SourceService(new ConfigurationService({
        configDir: root, hostVersion: () => null, launch: { executable: process.execPath, args: [] },
    }), Date.now, () => {}, () => assert.fail('Unexpected GitHub provider request'));
    const legacy = (id: string, context: SourceContext) => join(directory, id + '-' + revision(context) + '.json');
    const currentName = (id: string, context: SourceContext) =>
        `observation-${revision(id)}-${revision(context)}-v2.json`;
    return { root, cache, directory, trace, input, settings, source, service, legacy, currentName };
}

function caseSensitivity(t: TestContext, directory: string) {
    const probe = join(directory, 'ObservationCaseProbe');
    writeFileSync(probe, '', { flag: 'wx' });
    const actual = existsSync(join(directory, 'observationcaseprobe')) ? 'insensitive' : 'sensitive';
    unlinkSync(probe);
    t.diagnostic(`Observation directory is case-${actual}`);
    const expected = process.env.STATUSLINE_TEST_STORAGE_CASE;
    if (expected !== undefined)
        assert.equal(actual, expected, 'The fixture must use a filesystem with the requested lookup behavior');
    return actual;
}

function observation(source: SourceDefinition, context: SourceContext, value: number): SourceObservation {
    return parseObservation({ value, observed_at: '2025-01-01T00:00:00Z' }, source, context);
}

test('[case-distinct-observations] authorized refreshes keep case-distinct source values through a reopen', async t => {
    const f = fixture(t), service = f.service();
    mkdirSync(f.directory, { recursive: true, mode: 0o700 });
    caseSensitivity(t, f.directory);
    const ids = ['Build', 'build'];
    for (const id of ids) {
        const mutate = (action: string, fields: Record<string, unknown>) =>
            service.mutate({ action, id, expected_revision: service.read().revision, ...fields });
        mutate('add', { source: { kind: 'command', name: id, scope, ttl_seconds: 600, settings: f.settings(id) } });
        mutate('enable', { review_revision: service.review(id).review_revision });
        assert.equal(service.diagnose(id, actual).view.reason, 'not_refreshed');
    }
    assert.equal(existsSync(f.trace), false);

    const expected = new Map<string, string>();
    for (const [id, value] of [['Build', '17'], ['build', '83'], ['Build', '19'], ['build', '89']] as const) {
        writeFileSync(f.input(id), value);
        const job = service.start(id, actual, 'reader');
        await service.work(job.id);
        assert.equal(service.job(job.id).state, 'completed');
        expected.set(id, value);
        const reopened = f.service();
        for (const [candidate, observed] of expected) {
            const view = reopened.diagnose(candidate, actual).view;
            assert.equal(view.value, observed, candidate);
            assert.equal(view.source_id, candidate);
            assert(view.state === 'valid');
            assert(new SourceObservations(f.root).mayHaveObservation(candidate));
        }
    }
    const context = observationContext(service.source('Build'), actual);
    assert.deepEqual(readdirSync(f.directory).sort(), ids.map(id => f.currentName(id, context)).sort());
    assert.equal(readFileSync(f.trace, 'utf8'), 'Build\nbuild\nBuild\nbuild\n');
});

test('[legacy-observation] legacy snapshots are read only when both observation identities match', t => {
    const f = fixture(t), source = f.source('Build'), context = observationContext(source, actual);
    mkdirSync(f.directory, { recursive: true, mode: 0o700 });
    const sensitivity = caseSensitivity(t, f.directory);
    const path = f.legacy(source.id, context), current = observation(source, context, 17);
    const save = (record = current, good = current) =>
        writeFileSync(path, JSON.stringify({ version: 1, current: record, good }) + '\n', { mode: 0o600 });
    save();
    const before = readFileSync(path), mode = statSync(path).mode;
    assert(f.cache.mayHaveObservation('Build'));
    assert(f.cache.mayHaveObservation('build'), 'Name scan allows a case-insensitive legacy alias');
    assert.equal(f.cache.mayHaveObservation('Buil'), false, 'Name scan checks the entire legacy ID');
    const view = (selected = source) => new SourceObservations(f.root).viewSource(selected, actual);
    assert.equal(view().value, 17);
    assert.equal(view(f.source('build')).reason, 'not_refreshed');
    assert.deepEqual(readFileSync(path), before);
    assert.equal(statSync(path).mode, mode);
    assert.equal(readdirSync(f.directory).length, 1);
    assert.equal(existsSync(join(f.cache.root, 'observations.lock')), false);

    // A native parser would keep the last ID and make this ambiguous record look valid.
    const ambiguous = before.toString().replace('"source_id":', '"source_id":"build","source_id":');
    assert.notEqual(ambiguous, before.toString());
    writeFileSync(path, ambiguous);
    assert.equal(view().reason, 'not_refreshed');
    assert.equal(readFileSync(path, 'utf8'), ambiguous);

    const mismatched = [
        { ...current, source_id: 'build' },
        { ...current, source_revision: 'r2' },
        { ...current, context: { ...context, session: 'another-session' } },
        { ...current, context: { ...context, head: [] } },
        { ...current, observed_at: 'invalid' },
        { ...current, value: { invalid: true } },
        { ...current, checks: 'invalid' },
        { ...current, identity: false },
    ] as const;
    for (const record of mismatched) {
        for (const field of ['current', 'good'] as const) {
            writeFileSync(path, JSON.stringify({ version: 1, current, good: current, [field]: record }));
            const original = readFileSync(path);
            assert.equal(f.cache.stored(source, actual), null, field);
            assert.equal(view().reason, 'not_refreshed', field);
            assert.equal(view().value, null, field);
            assert.deepEqual(readFileSync(path), original);
            assert.equal(statSync(path).mode, mode);
        }
    }
    const failed = emptyObservation(source, context, 'timeout');
    save(failed, failed);
    assert.equal(f.cache.stored(source, actual), null, 'A failed observation cannot be the last successful value');
    if (sensitivity === 'insensitive') {
        const lower = f.source('build'), validLower = observation(lower, context, 83);
        // The directory entry still spells Build even though an older writer
        // addressed the same file as build.
        save(validLower, validLower);
        assert.equal(view().value, null);
        assert.equal(view(lower).value, 83);
    }
    assert.equal(readdirSync(f.directory).length, 1);
    assert.equal(existsSync(f.trace), false);
});

test('a new snapshot takes precedence even when it cannot supply a value', t => {
    const f = fixture(t), source = f.source('Build'), context = observationContext(source, actual);
    mkdirSync(f.directory, { recursive: true, mode: 0o700 });
    const oldPath = f.legacy(source.id, context), newPath = join(f.directory, f.currentName(source.id, context));
    const good = observation(source, context, 17);
    writeFileSync(oldPath, JSON.stringify({ version: 1, current: good, good }), { mode: 0o600 });
    const bytes = readFileSync(oldPath), mode = statSync(oldPath).mode;
    assert.equal(f.cache.viewSource(source, actual).value, 17);
    // An explicit publication can persist the same value under the new name.
    f.cache.publish(source, context, good);
    assert.equal(existsSync(newPath), true);
    f.cache.publish(source, context, emptyObservation(source, context, 'unsupported', 'unsupported'));
    assert.equal(f.cache.viewSource(source, actual).state, 'unsupported');
    assert.equal(f.cache.viewSource(source, actual).value, null);
    for (const invalid of ['null', '{', JSON.stringify({ version: 2, current: good, good })]) {
        writeFileSync(newPath, invalid);
        assert.equal(f.cache.viewSource(source, actual).reason, 'not_refreshed');
        assert.equal(f.cache.viewSource(source, actual).value, null);
        assert.equal(readFileSync(newPath, 'utf8'), invalid);
    }
    assert.deepEqual(readFileSync(oldPath), bytes);
    assert.equal(statSync(oldPath).mode, mode);
    assert.equal(existsSync(f.trace), false);
});

test('observation pruning recognizes both filename formats and leaves unrelated files alone', t => {
    const f = fixture(t), source = f.source('Build'), context = observationContext(source, actual);
    mkdirSync(f.directory, { recursive: true, mode: 0o700 });
    const older = new Date(Date.now() - 120_000);
    for (let i = 0; i < 512; i++) {
        const id = 'recent-' + i;
        const path = i % 2 ? f.legacy(id, context) : join(f.directory, f.currentName(id, context));
        writeFileSync(path, '{}');
    }
    const oldLegacy = f.legacy('old-legacy', context);
    const oldCurrent = join(f.directory, f.currentName('old-current', context));
    const unrelated = join(f.directory, 'unrelated-note.json');
    for (const path of [oldLegacy, oldCurrent, unrelated]) {
        writeFileSync(path, '{}');
        utimesSync(path, older, older);
    }
    f.cache.publish(source, context, observation(source, context, 0));
    assert.equal(existsSync(oldLegacy), false);
    assert.equal(existsSync(oldCurrent), false);
    assert.equal(readFileSync(unrelated, 'utf8'), '{}');
    assert.equal(f.cache.viewSource(source, actual).value, 0);
});
