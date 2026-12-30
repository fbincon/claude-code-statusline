import * as fs from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import * as tar from 'tar';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { repoRoot } from '../migration/ts-03/common.js';
import { buildInputs, files, sha256, npmEntry, readTar, extractFiles } from './files.js';
import { identity, sourceFilename, channel, type Channel } from './model.js';
import { verifyCandidate } from './verify.js';

/** Check exported bytes against Git's independent blob identities before making a manifest. */
export function verifyGitSource(entries: ReadonlyMap<string, Buffer>, tree: string): void {
    assert(tree.endsWith('\0'), 'Incomplete Git source inventory');
    assert(!entries.has('.candidate-source.json'), 'Reserved source manifest is tracked');
    const expected = new Map<string, string>();
    for (const row of tree.slice(0, -1).split('\0')) {
        const separator = row.indexOf('\t'), header = row.slice(0, separator), name = row.slice(separator + 1);
        const match = /^(100644|100755) blob ([a-f0-9]{40})$/u.exec(header);
        assert(separator > 0 && match && name && !expected.has(name), 'Unsupported or duplicate Git source entry');
        expected.set(name, match[2]!);
    }
    assert.deepEqual([...entries.keys()].sort(), [...expected.keys()].sort(), 'Git source inventory differs');
    for (const [name, object] of expected) {
        const bytes = entries.get(name)!;
        const actual = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
        assert.equal(actual, object, 'Git source bytes differ: ' + name);
    }
}

export async function buildCandidate(commit: string, output: string, sourceArchive?: string, kind: Channel = 'candidate') {
    const product = identity(commit, kind);
    if (!/^[a-f0-9]{40}$/u.test(commit)) throw new Error('Use an immutable full 40-character commit SHA');
    fs.mkdirSync(dirname(output), { recursive: true });
    try { fs.mkdirSync(output); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
            throw new Error('Candidate output directory must be new', { cause: error });
        throw error;
    }
    const temporary = fs.mkdtempSync(join(tmpdir(), 'ts05 independent builds '));
    const started = new Date().toISOString();
    try {
        let original: Map<string, Buffer>;
        if (sourceArchive) original = readTar(sourceArchive, 'statusline-source/');
        else {
            const archive = join(temporary, 'source.tar');
            execFileSync('git', ['archive', '--format=tar', '--prefix=statusline-source/', '--output=' + archive, commit], { cwd: repoRoot, timeout: 60000 });
            original = readTar(archive, 'statusline-source/');
            const tree = execFileSync('git', ['ls-tree', '-rz', '--full-tree', commit], { cwd: repoRoot, encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
            verifyGitSource(original, tree);
            original.set('.candidate-source.json', Buffer.from(JSON.stringify({ schema_version: 1, commit, files: Object.fromEntries([...original].map(([name, bytes]) => [name, sha256(bytes)]).sort(([a], [b]) => a! < b! ? -1 : 1)) }, null, 2) + '\n'));
        }
        const source = JSON.parse(original.get('.candidate-source.json')?.toString() ?? '{}');
        if (source.commit !== commit || source.schema_version !== 1) throw new Error('Source archive identity differs');
        if (JSON.stringify(Object.keys(source.files).sort()) !== JSON.stringify([...original.keys()].filter(name => name !== '.candidate-source.json').sort())) throw new Error('Source archive inventory differs');
        for (const [name, hash] of Object.entries(source.files)) if (sha256(original.get(name)!) !== hash) throw new Error('Source archive hash mismatch');
        const sourceName = sourceFilename(commit, kind), sourceRoot = join(temporary, 'source');
        fs.mkdirSync(sourceRoot); extractFiles(original, sourceRoot);
        tar.createSync({ cwd: sourceRoot, file: join(output, sourceName), gzip: true, portable: true, noMtime: true, prefix: 'statusline-source', noDirRecurse: true }, files(sourceRoot));
        const artifact = product.name.replace('@', '').replace('/', '-') + '-' + product.version + '.tgz';
        const buildRound = async (round: number) => {
            const root = join(temporary, 'clean-' + round);
            const artifacts = join(temporary, 'artifacts-' + round);
            const cache = join(temporary, 'empty-npm-cache-' + round);
            const log = join(output, `build-${round}.log`);
            fs.mkdirSync(root);
            fs.mkdirSync(artifacts);
            extractFiles(original, root);
            const { env, install } = buildInputs(cache);
            const run = async (args: string[]) => {
                const { error, stdout, stderr } = await new Promise<{
                    error: Error | null; stdout: string; stderr: string;
                }>(resolve => {
                    execFile(process.execPath, args, {
                        cwd: root, env, encoding: 'utf8', timeout: 600000, maxBuffer: 16 * 1024 * 1024,
                    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
                });
                fs.appendFileSync(log, stdout + stderr);
                if (error) throw error;
                return stdout;
            };
            const started = new Date().toISOString();
            await run(install);
            await run([npmEntry(), 'run', 'build']);
            await run(['dist/typescript/tools/generation/resources.js', '--check']);
            const { tarball } = JSON.parse(await run([
                'dist/typescript/tools/build/pack.js', '--output', artifacts, '--commit', commit, '--channel', kind,
            ]));
            assert.equal(tarball, join(artifacts, artifact), 'Unexpected build artifact path');
            return { tarball, timing: { round, started, finished: new Date().toISOString() } };
        };
        // Keep both build directories until all child processes have exited.
        const [first, second] = await Promise.allSettled([buildRound(1), buildRound(2)]);
        if (first.status === 'rejected' && second.status === 'rejected')
            throw new AggregateError([first.reason, second.reason], 'Both independent builds failed');
        if (first.status === 'rejected') throw first.reason;
        if (second.status === 'rejected') throw second.reason;

        const bytes = fs.readFileSync(first.value.tarball);
        if (!bytes.equals(fs.readFileSync(second.value.tarball))) throw new Error('Independent builds differ byte for byte');
        fs.writeFileSync(join(output, artifact), bytes, { flag: 'wx' });
        const hash = sha256(bytes), nodeSha256 = sha256(fs.readFileSync(process.execPath));
        const buildRounds = [first.value.timing, second.value.timing];
        const builds = buildRounds.map(({ round }) => ({ round, sha256: hash, bytes: bytes.length, node_sha256: nodeSha256 }));
        const manifest = { schema_version: 1, commit, channel: kind, candidate_version: product.version, candidate: { file: artifact, sha256: hash }, source: { file: sourceName, sha256: sha256(fs.readFileSync(join(output, sourceName))) }, byte_identical: true, builds };
        fs.writeFileSync(join(output, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
        const named = [artifact, sourceName, 'build-manifest.json'];
        fs.writeFileSync(join(output, 'SHA256SUMS'), named.map(name => sha256(fs.readFileSync(join(output, name))) + '  ' + name).join('\n') + '\n');
        verifyCandidate(join(output, artifact), commit);
        fs.writeFileSync(join(output, 'build-report.json'), JSON.stringify({ status: 'pass', started, finished: new Date().toISOString(), source_directory: repoRoot, temporary_directory: temporary, node_path: process.execPath, build_rounds: buildRounds, ...manifest }, null, 2) + '\n');
        return manifest;
    } finally {
        removeTree(temporary);
        assert(!fs.existsSync(temporary), 'Candidate build scratch directory remained');
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: { commit: { type: 'string' }, output: { type: 'string' }, source: { type: 'string' }, channel: { type: 'string', default: 'candidate' } } });
    if (!values.commit || !values.output) throw new Error('Usage: candidate:build -- --commit FULL_SHA --output NEW_DIRECTORY [--source SOURCE_TGZ]');
    console.log(JSON.stringify(await buildCandidate(values.commit, resolve(values.output), values.source && resolve(values.source), channel(values.channel))));
}
