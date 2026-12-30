import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { verifyGitSource } from '../candidate.js';
import { buildInputs, npmEntry, npmEnvironment } from '../files.js';

test('independent candidate builds overlap and drain before removing their scratch directories', { timeout: 30_000 }, async t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'candidate-rounds-'));
    const source = join(root, 'source'), archive = join(root, 'source.tgz'), output = join(root, 'output');
    const firstReady = join(root, 'clean-1.json'), secondReady = join(root, 'clean-2.json');
    const release = join(root, 'finish-second');
    const commit = '0'.repeat(40);
    fs.mkdirSync(source);
    fs.writeFileSync(join(source, '.candidate-source.json'), JSON.stringify({ schema_version: 1, commit, files: {} }));
    tar.createSync({ cwd: source, file: archive, prefix: 'statusline-source' }, ['.candidate-source.json']);
    const fakeNpm = join(root, 'fixture-npm.mjs');
    fs.writeFileSync(fakeNpm, `
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
const root = process.env.STATUSLINE_CANDIDATE_TEST_DIRECTORY;
const path = process.cwd();
const first = basename(path) === 'clean-1';
const cache = process.env.npm_config_cache;
assert.deepEqual(process.argv.slice(2), ['ci', '--cache', cache, '--ignore-scripts', '--no-audit', '--no-fund']);
assert.equal(cache, join(dirname(path), first ? 'empty-npm-cache-1' : 'empty-npm-cache-2'));
assert(!fs.existsSync(cache));
fs.mkdirSync(cache);
const ready = join(root, basename(path) + '.json');
fs.writeFileSync(ready + '.tmp', JSON.stringify({ path, cache }));
fs.renameSync(ready + '.tmp', ready);
const gate = join(root, first ? 'clean-2.json' : 'finish-second');
const deadline = Date.now() + 20_000;
while (!fs.existsSync(gate) && Date.now() < deadline) await setTimeout(10);
assert(fs.existsSync(gate), 'Fixture timed out');
assert(fs.existsSync('.candidate-source.json') && fs.existsSync(cache), 'Build scratch was removed early');
console.error(first ? 'first fixture failure' : 'second fixture failure after draining');
process.exitCode = 1;
`);
    const entry = fileURLToPath(new URL('../candidate.js', import.meta.url));
    const inheritedNpm = join(root, 'inherited-npm.mjs');
    fs.writeFileSync(inheritedNpm, 'throw new Error("Candidate invoked the inherited npm entry");');
    const env = npmEnvironment({ npm_execpath: fakeNpm, STATUSLINE_CANDIDATE_TEST_DIRECTORY: root },
        { ...process.env, NPM_EXECPATH: inheritedNpm, Npm_ExecPath: inheritedNpm, npm_execpath: inheritedNpm });
    assert.deepEqual(Object.entries(env).filter(([name]) => /^npm_execpath$/iu.test(name)), [['npm_execpath', fakeNpm]]);
    const child = spawn(process.execPath, [entry, '--commit', commit, '--output', output, '--source', archive], {
        env,
        stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const completed = new Promise<number | null>((res, reject) => {
        child.once('error', reject);
        child.once('close', res);
    });
    t.after(async () => {
        fs.writeFileSync(release, '');
        try { await completed; }
        finally { removeTree(root); assert(!fs.existsSync(root)); }
    });
    const firstLog = join(output, 'build-1.log');
    const secondLog = join(output, 'build-2.log');
    const deadline = Date.now() + 15_000;
    // Opening an append-only build log makes the path visible before its first write.
    while (child.exitCode === null && Date.now() < deadline) {
        if (fs.existsSync(firstLog) && fs.readFileSync(firstLog, 'utf8').includes('first fixture failure')) break;
        await delay(10);
    }
    assert(fs.existsSync(firstReady) && fs.existsSync(secondReady), stderr);
    assert.match(fs.readFileSync(firstLog, 'utf8'), /first fixture failure/u);
    const first = JSON.parse(fs.readFileSync(firstReady, 'utf8'));
    const second = JSON.parse(fs.readFileSync(secondReady, 'utf8'));
    assert.notEqual(first.path, second.path);
    assert.notEqual(first.cache, second.cache);
    assert.equal(child.exitCode, null);
    assert(fs.existsSync(second.path) && fs.existsSync(second.cache));
    fs.writeFileSync(release, '');
    assert.equal(await completed, 1);
    assert.match(fs.readFileSync(secondLog, 'utf8'), /second fixture failure after draining/u);
    assert(!fs.existsSync(dirname(first.path)) && !fs.existsSync(dirname(second.path)));
    assert(!fs.existsSync(join(output, 'build-manifest.json')));
});

test('each exported build overrides every spelling of the inherited npm cache', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'build caches 中文 '));
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    const other = join(root, 'shared');
    const inherited = { ...process.env, NPM_CONFIG_CACHE: other, Npm_Config_Cache: other, npm_config_cache: other };
    for (const round of [1, 2]) {
        const cache = join(root, 'empty-' + round);
        const { env, install } = buildInputs(cache, inherited);
        assert.deepEqual(Object.keys(env).filter(name => /^npm_config_cache$/iu.test(name)), ['npm_config_cache']);
        assert.deepEqual(install, [npmEntry(), 'ci', '--cache', cache, '--ignore-scripts', '--no-audit', '--no-fund']);
        const actual = execFileSync(process.execPath, [npmEntry(), 'config', 'get', 'cache'],
            { env, cwd: root, windowsHide: true, encoding: 'utf8', timeout: 20_000 });
        assert.equal(actual.trim(), cache);
        assert(!fs.existsSync(other));
    }
    assert.equal(inherited.NPM_CONFIG_CACHE, other);
});

test('Git source verification uses actual independent blob IDs for binary and Unicode bytes', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'source-git-blobs-'));
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    git('init', '--object-format=sha1', '--initial-branch=main');
    const entries = new Map([
        ['binary.png', Buffer.from([0, 1, 255, 13, 10, 128, 0, 42])],
        ['résumé 中文.txt', Buffer.from('Français Русский e\u0301 👩🏽‍💻\r\n')],
        ['empty', Buffer.alloc(0)],
    ]);
    for (const [name, bytes] of entries) fs.writeFileSync(join(root, name), bytes);
    git('-c', 'core.autocrlf=false', 'add', '--', ...entries.keys());
    const object = git('write-tree').trim(), tree = git('ls-tree', '-rz', '--full-tree', object);
    verifyGitSource(entries, tree);

    // These are independently known Git objects, so rehashing a damaged export
    // into a self-consistent candidate manifest cannot authorize the damage.
    const corrupt = new Map(entries); corrupt.set('binary.png', Buffer.from([0, 1, 254, 13, 10, 128, 0, 42]));
    assert.throws(() => verifyGitSource(corrupt, tree), /Git source bytes differ: binary\.png/u);
    const normalized = new Map(entries); normalized.set('résumé 中文.txt', Buffer.from('Français Русский é 👩🏽‍💻\n'));
    assert.throws(() => verifyGitSource(normalized, tree), /Git source bytes differ/u);
    const missing = new Map(entries); missing.delete('empty');
    assert.throws(() => verifyGitSource(missing, tree), /Git source inventory differs/u);
    const extra = new Map(entries); extra.set('extra', Buffer.from('unexpected'));
    assert.throws(() => verifyGitSource(extra, tree), /Git source inventory differs/u);
    const reserved = new Map(entries); reserved.set('.candidate-source.json', Buffer.from('{}'));
    assert.throws(() => verifyGitSource(reserved, tree), /Reserved source manifest/u);
    assert.throws(() => verifyGitSource(entries, tree.slice(0, -1)), /Incomplete/u);
    assert.throws(() => verifyGitSource(entries, tree + tree.split('\0')[0] + '\0'), /duplicate/u);
    assert.throws(() => verifyGitSource(entries, tree.replace('100644 blob', '120000 blob')), /Unsupported/u);
    assert.throws(() => verifyGitSource(entries, tree.replace('100644 blob', '160000 commit')), /Unsupported/u);
});
