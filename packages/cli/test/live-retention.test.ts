import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_SESSIONS } from '@fbincon/statusline-core/runtime/live/model';
import { empty } from '@fbincon/statusline-core/runtime/live/state';
import { lock, withLock } from '@fbincon/statusline-platform/files';
import { run } from '@fbincon/statusline-platform/launch';
import { setup, assert, fs, observation, pythonJson } from './runtime-support.js';

const oldestStamp = Date.UTC(2020, 0, 1) / 1_000;
const lockPath = (path: string) => path.slice(0, -5) + '.lock';

function seed(f: ReturnType<typeof setup>, count: number): string[] {
    fs.mkdirSync(f.store.directory(), { recursive: true });
    return Array.from({ length: count }, (_, index) => {
        const session = 'history-' + index, path = f.store.path(session);
        fs.writeFileSync(path, pythonJson(empty(session)) + '\n', { mode: 0o600 });
        fs.utimesSync(path, oldestStamp + index, oldestStamp + index);
        return path;
    });
}

const ledgerCount = (f: ReturnType<typeof setup>) => fs.readdirSync(f.store.directory()).filter(name => name.endsWith('.json')).length;

test('ordinary observations skip file metadata scans below and at the live ledger limit', t => {
    const f = setup(t);
    seed(f, MAX_SESSIONS - 1);
    const stat = f.store.io.stat, checked: string[] = [];
    f.store.io.stat = (path, follow) => {
        checked.push(path);
        return stat(path, follow);
    };
    assert.deepEqual(f.apply(observation('heartbeat', 0, 1000, { session: 'history-0' })), { accepted: 1, ignored: 0 });
    assert.equal(ledgerCount(f), MAX_SESSIONS - 1);
    assert.deepEqual(f.apply(observation('heartbeat', 0, 1000, { session: 'new' })), { accepted: 1, ignored: 0 });
    assert.equal(ledgerCount(f), MAX_SESSIONS);
    assert.deepEqual(f.apply(observation('heartbeat', 1, 1100, { session: 'new' })), { accepted: 1, ignored: 0 });
    assert.equal(Number(f.store.load('new')?.heartbeat_at_ms), 1100);
    assert.equal(ledgerCount(f), MAX_SESSIONS);
    assert.deepEqual(checked, []);
});

test('overflow cleanup skips a session locked by a separate process and can reclaim it later', async t => {
    const f = setup(t);
    const paths = seed(f, MAX_SESSIONS + 1), oldest = paths[0]!, secondOldest = paths[1]!;
    const original = fs.readFileSync(oldest), oldestLock = lockPath(oldest);
    f.preferences(true, false);
    const release = lock(oldestLock);
    let inode: bigint;
    try {
        inode = fs.statSync(oldestLock, { bigint: true }).ino;
        const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
        const input = pythonJson({ protocol_version: 3, operation: 'observe', payload: { observations: [observation()] } });
        const result = await run({ executable: process.execPath, args: [entry] }, ['runtime', '--config-dir', f.root], input, 15_000,
            { ...process.env, CLAUDE_STATUSLINE_RUNTIME_DIR: f.context.runtimeRoot });
        assert.equal(result.timedOut, false, result.stderr);
        assert.equal(result.code, 0, result.stdout + result.stderr);
        assert.equal(JSON.parse(result.stdout).result.accepted, 1);
        assert.deepEqual(fs.readFileSync(oldest), original);
        assert.equal(fs.existsSync(secondOldest), false);
        assert.equal(ledgerCount(f), MAX_SESSIONS + 1);
    } finally { release(); }
    f.store.prune();
    assert.equal(fs.existsSync(oldest), false);
    assert.equal(fs.statSync(oldestLock, { bigint: true }).ino, inode);
    assert.equal(f.store.load('s')?.session_id, 's');
    assert.equal(ledgerCount(f), MAX_SESSIONS);
});

test('overflow cleanup preserves a ledger replaced after the metadata scan', t => {
    const f = setup(t);
    const oldest = seed(f, MAX_SESSIONS + 1)[0]!;
    const raw = fs.readFileSync(oldest, 'utf8'), replacement = raw.slice(0, -1) + ' ';
    const stat = f.store.io.stat, original = stat(oldest, false);
    let replaced = false;
    f.store.io.stat = (path, follow) => {
        const sampled = stat(path, follow);
        if (path === oldest && !replaced) {
            withLock(lockPath(oldest), () => {
                f.store.io.write(oldest, Buffer.from(replacement));
                fs.utimesSync(oldest, oldestStamp, oldestStamp);
            });
            replaced = true;
        }
        return sampled;
    };
    f.store.prune();
    assert.equal(replaced, true);
    const current = stat(oldest, false);
    assert.equal(current.size, original.size);
    assert.equal(current.mtimeNs, original.mtimeNs);
    assert.notEqual(current.ino, original.ino);
    assert.equal(fs.readFileSync(oldest, 'utf8'), replacement);
    assert.equal(ledgerCount(f), MAX_SESSIONS + 1);
});
