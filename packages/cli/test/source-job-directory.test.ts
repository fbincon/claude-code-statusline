import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { SourceJob } from '@fbincon/statusline-core/contracts/ui';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { sourceFileStamp } from '@fbincon/statusline-platform/source-files';
import { SourceJobDirectory } from '../src/sources/job-directory.js';
import { sourceRoot } from '../src/sources/storage.js';
import { ConfigurationService } from '../src/config/service.js';
import { SourceService } from '../src/sources/service.js';
import { createStorage } from '../src/config/storage.js';

const first = 'a'.repeat(64), second = 'b'.repeat(64), epoch = Date.UTC(2026, 1, 1);
function entry(index: number, identity = first, state: SourceJob['state'] = 'completed'): SourceJob {
    return {
        version: 4, id: 'history-' + index, source_id: 'source', source_revision: 'source-revision', owner: 'owner',
        trigger: 'automatic', identity, state, reason: state === 'completed' ? 'valid' : state, consumers: [],
        context: { session: 'session-private', project: null, agent: null, head: null, branch: null },
        started_at: new Date(epoch + index * 1000).toISOString(), deadline_at: new Date(epoch + index * 1000 + 5000).toISOString(),
    };
}

function fixture(t: TestContext, count: number) {
    const directory = mkdtempSync(join(tmpdir(), 'job index & 历史 '));
    t.after(() => { removeTree(directory); assert(!existsSync(directory)); });
    const root = sourceRoot(directory), folder = join(root, 'jobs'), file = (id: string) => join(folder, id + '.json');
    const path = join(root, 'terminal-jobs.json');
    const write = (job: SourceJob) => writeFileSync(file(job.id), JSON.stringify(job), { mode: 0o600 });
    mkdirSync(folder, { recursive: true });
    for (let i = 0; i < count; i++) write(entry(i));
    let now = epoch + count * 1000;
    const opens: string[] = [];
    const read = (id: string): SourceJob => {
        opens.push(id);
        return JSON.parse(readFileSync(file(id), 'utf8'));
    };
    const scan = () => {
        opens.length = 0;
        return new SourceJobDirectory(directory, read, () => now);
    };
    const indexed = sourceFileStamp(file(entry(0).id)) !== null;
    return { directory, path, folder, file, opens, indexed, write, scan, advance: (ms: number) => now += ms };
}

test('a full source history reopens the selected terminal result and every mutable job across heartbeats', t => {
    const f = fixture(t, 512);
    const newest = entry(511), incoming = entry(512, second, 'running');
    assert.deepEqual(f.scan().latest(first, null), newest);
    assert.equal(f.opens.length, 512);
    if (f.indexed) assert(!readFileSync(f.path, 'utf8').includes('session-private'));
    f.write(incoming);
    const next = f.scan();
    assert.deepEqual(next.running, [incoming]);
    assert.deepEqual(next.active, [incoming]);
    assert.deepEqual(next.latest(first, entry(3).id), newest);
    assert.equal(next.superseded(entry(510)), true);
    assert.equal(next.superseded(newest), false);
    assert.equal(next.superseded(incoming), false);
    if (f.indexed) assert.deepEqual(f.opens.sort(), [newest.id, incoming.id]);
    f.advance(7001);
    const expired = f.scan();
    assert.deepEqual(expired.active, []);
    assert.deepEqual(expired.running, [incoming]);
    assert.equal(expired.latest(second, null)?.reason, 'timeout');
    // A late durable settlement must override a provisional timeout even if
    // it has the exact same job ID and no new directory entry.
    const late = entry(512, second);
    f.write(late);
    assert.deepEqual(f.scan().latest(second, incoming.id), late);
    assert.deepEqual(f.scan().running, []);
    const replacement = entry(513, second, 'running');
    f.write(replacement);
    const changed = f.scan();
    assert(changed.superseded(late));
    assert.deepEqual(changed.latest(second, late.id), replacement);
    unlinkSync(f.file(replacement.id));
    assert.deepEqual(f.scan().latest(second, null), late);
});

test('background continuation can finish a short history even with no foreground read budget', t => {
    const f = fixture(t, 8);
    const read = (id: string): SourceJob => JSON.parse(readFileSync(f.file(id), 'utf8'));
    assert(f.scan().complete);
    assert(!existsSync(f.path), 'a small warm history does not need a new index');
    assert(new SourceJobDirectory(f.directory, read, () => epoch, 0).sliced);
    assert(new SourceJobDirectory(f.directory, read, () => epoch, undefined, write => write()).complete);
    const next = new SourceJobDirectory(f.directory, read, () => epoch, 0);
    if (f.indexed) {
        assert(next.complete);
        assert.deepEqual(next.latest(first, null), entry(7));
    } else assert(!next.complete, 'unknown identities still require a real read');
    f.write(entry(8, first, 'running'));
    assert(!new SourceJobDirectory(f.directory, read, () => epoch, 0).complete);
    assert.deepEqual(f.scan().active, [entry(8, first, 'running')]);
});

test('a partial cold scan checkpoints only validated terminal rows and later reads every remaining name', t => {
    const f = fixture(t, 40);
    const visited = new Set<string>();
    const prior = Object.getOwnPropertyDescriptor(performance, 'now');
    let clock = 0;
    const read = (id: string): SourceJob => {
        visited.add(id);
        clock += 100;
        return JSON.parse(readFileSync(f.file(id), 'utf8'));
    };
    try {
        Object.defineProperty(performance, 'now', { configurable: true, value: () => clock });
        const part = new SourceJobDirectory(f.directory, read, () => epoch, 1000);
        assert(!part.complete);
        assert.throws(() => part.latest(first, null), /Incomplete job history/u);
        assert.throws(() => part.superseded(entry(11)), /Incomplete job history/u);
        assert.equal(visited.size, 10);
    } finally {
        if (prior) Object.defineProperty(performance, 'now', prior);
        else Reflect.deleteProperty(performance, 'now');
    }
    const next = f.scan();
    assert(next.complete);
    if (f.indexed) assert.equal(f.opens.length, 30);
    assert.equal(new Set([...visited, ...f.opens]).size, 40);
    assert.deepEqual(next.latest(first, null), entry(39));
});

test('history hints recover after corruption, atomic file replacement and replacement of the job directory', t => {
    const f = fixture(t, 40), last = entry(39);
    f.scan();
    if (f.indexed) {
        const index = JSON.parse(readFileSync(f.path, 'utf8'));
        index.rows[0].identity = second;
        writeFileSync(f.path, JSON.stringify(index));
        assert.equal(f.scan().latest(second, null), undefined);
        assert.equal(f.opens.length, 40);
    }
    const changed = { ...last, state: 'running' as const, reason: 'running' };
    const staged = join(f.folder, '.replacement');
    writeFileSync(staged, JSON.stringify(changed), { mode: 0o600 });
    renameSync(staged, f.file(last.id));
    assert.deepEqual(f.scan().active, [changed]);
    renameSync(f.folder, f.folder + '-old');
    mkdirSync(f.folder);
    for (let i = 0; i < 40; ++i) f.write(entry(i, second));
    const restored = f.scan();
    assert.equal(restored.latest(first, null), undefined);
    assert.deepEqual(restored.latest(second, null), entry(39, second));
    assert.equal(f.opens.length, 40);
});

test('an expired budget cannot turn an oversized directory into a partial launch decision', t => {
    const f = fixture(t, 1025);
    const extra = entry(1025, second, 'running');
    f.write(extra);
    const early = new SourceJobDirectory(f.directory, () => assert.fail('Read after deadline'), () => epoch, 0);
    assert(!early.complete && early.sliced);
    assert.throws(() => early.latest(first, null), /Incomplete/u);
    const complete = f.scan();
    assert(complete.complete);
    assert.deepEqual(complete.active, [extra]);
    assert.deepEqual(complete.latest(first, null), entry(1024));
    assert.deepEqual(f.scan().active, [extra]);
});

test('a legacy writer can retire a hinted terminal file before the new scheduler confirms its result', t => {
    const f = fixture(t, 40);
    f.scan();
    const next = f.scan();
    if (f.indexed) {
        unlinkSync(f.file(entry(39).id));
        assert.deepEqual(next.latest(first, null), entry(38));
        assert(!next.superseded(entry(38)));
    }
});

test('a background reader can only publish terminal hints with an active lease', async t => {
    const f = fixture(t, 40);
    const { prepareSourceHistory } = await import('../src/sources/lifecycle.js');
    const { SOURCE_FILENAME } = await import('@fbincon/statusline-core/extensions/model');
    const { writeAutomatic } = await import('../src/sources/automatic-state.js');
    const source = { id: 'source', revision: 'source-revision', name: 'Fixture', kind: 'command', enabled: true,
        scope: { project: null, session: null, agent: null }, ttl_seconds: 300,
        settings: { executable: process.execPath, cwd: f.directory, args: [], input: {}, output: 'text', timeout_ms: 5000 } };
    const auto = { source_id: source.id, enabled: true, review_revision: source.revision, auth_revision: first, interval_seconds: 60 };
    writeFileSync(join(f.directory, SOURCE_FILENAME), JSON.stringify({ version: 3, sources: [source], bindings: [], automatic: [auto] }));
    const lease = { id: first, session: 'test', epoch: 'test', seq: 10, expires: Date.now() + 30000, closed: true, keys: [second] };
    const state = { version: 1 as const, leases: [lease], schedules: [] };
    writeAutomatic(f.directory, state);
    prepareSourceHistory(f.directory);
    assert(!existsSync(f.path));
    lease.closed = false;
    writeAutomatic(f.directory, state);
    const snapshot = () => [join(sourceRoot(f.directory), 'automatic.json'), join(f.directory, SOURCE_FILENAME),
        ...Array.from({ length: 40 }, (_, index) => f.file(entry(index).id))].map(file => readFileSync(file));
    const before = snapshot();
    prepareSourceHistory(f.directory);
    assert.deepEqual(snapshot(), before);
    if (f.indexed) assert.equal(JSON.parse(readFileSync(f.path, 'utf8')).rows.length, 40);
});

test('[source-history-refusal] read-only source history neither creates nor trusts an index or a mismatched job identifier', t => {
    const f = fixture(t, 40);
    const service = new SourceService(new ConfigurationService({ configDir: f.directory, hostVersion: () => null,
        launch: { executable: process.execPath, args: [] } }, createStorage()));
    writeFileSync(f.file('unrelated'), JSON.stringify(entry(42)));
    assert.throws(() => service.job('unrelated'));
    assert.equal(service.jobs().length, 40);
    assert(!existsSync(f.path));
    writeFileSync(f.path, 'not an index');
    assert.equal(service.jobs().length, 40);
    assert.equal(readFileSync(f.path, 'utf8'), 'not an index');
});
