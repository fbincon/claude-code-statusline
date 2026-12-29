import { VERSION } from '@fbincon/statusline-core/release';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as tar from 'tar';
import { readTar, sha256, sums, verifyChecksums } from '../files.js';
import { verifyCandidate, verifyContents } from '../verify.js';
import { PACKAGE, version, identity, publicChannel, channel } from '../model.js';
import { candidateEntries as fixture } from './fixtures/delivery.js';
import { agentRowsResourceRoot } from '../agent-row-resources.js';
const commit = 'a'.repeat(40);
function replaceDependencyManifest(entries: Map<string, Buffer>, name: string, manifest: unknown) {
    const raw = Buffer.from(JSON.stringify(manifest));
    entries.set('node_modules/' + name + '/package.json', raw);
    const candidate = JSON.parse(entries.get('candidate.json')!.toString());
    if (candidate.dependencies[name]) candidate.dependencies[name].files['package.json'] = sha256(raw);
    candidate.files['node_modules/' + name + '/package.json'] = sha256(raw);
    entries.set('candidate.json', Buffer.from(JSON.stringify(candidate)));
    return entries;
}
test('tests.integration.test_publish_package.DistributionTests.test_accepts_only_the_expected_packages_and_entry_point', () => { assert.equal(verifyContents(fixture(), commit).source.commit, commit); });
test('archived packages retain their own installation capabilities and current packages require the protected callbacks', () => {
    const inputs = new Map<string, Buffer>();
    const archive = () => fixture('candidate', commit, undefined, inputs);
    for (const next of ['migration/plan', 'config/plugin-callbacks', 'management/plugin-command']) {
        const previous = archive();
        assert.doesNotThrow(() => verifyContents(previous, commit));
        assert.throws(() => verifyContents(previous, commit, true), /Missing current installation source/);
        inputs.set('packages/cli/src/' + next + '.ts', Buffer.from('export {};'));
        const current = archive();
        assert.doesNotThrow(() => verifyContents(current, commit));
        current.delete('node_modules/@fbincon/statusline-cli/dist/src/' + next + '.js');
        assert.throws(() => verifyContents(current, commit), /Installation module differs from source/);
    }
    for (const capability of ['installation_layout', 'runtime_disabled_refresh']) {
        const entries = archive(), manifest = JSON.parse(entries.get('package.json')!.toString());
        delete manifest.statuslineCompatibility[capability];
        const raw = Buffer.from(JSON.stringify(manifest));
        const candidate = JSON.parse(entries.get('candidate.json')!.toString());
        candidate.files['package.json'] = sha256(raw);
        entries.set('package.json', raw);
        entries.set('candidate.json', Buffer.from(JSON.stringify(candidate)));
        assert.throws(() => verifyContents(entries, commit), { code: 'ERR_ASSERTION' });
    }
    inputs.delete('packages/cli/src/config/plugin-callbacks.ts');
    assert.throws(() => verifyContents(archive(), commit), /Missing Runtime callback protection/);
});
test('only packages built with the command bundle require the new renderer and background worker', () => {
    const entries = fixture(), source = JSON.parse(entries.get('candidate.json')!.toString());
    assert.doesNotThrow(() => verifyContents(entries, commit));
    assert.throws(() => verifyContents(entries, commit, true), /Missing render dependency/u);
    source.source_hashes['packages/cli/src/rendering/command.ts'] = 'a'.repeat(64);
    for (const path of ['rendering/command.js', 'runtime/git-display-worker.js', 'runtime/usage-replay-worker.js']) {
        entries.set('candidate.json', Buffer.from(JSON.stringify(source)));
        assert.throws(() => verifyContents(entries, commit), /Missing render dependency/u);
        const target = 'node_modules/@fbincon/statusline-cli/dist/src/' + path;
        entries.set(target, Buffer.from('export {};'));
        source.files[target] = sha256(entries.get(target)!);
    }
    entries.set('candidate.json', Buffer.from(JSON.stringify(source)));
    assert.doesNotThrow(() => verifyContents(entries, commit));
    source.source_hashes['packages/cli/src/rendering/windows-main.ts'] = 'a'.repeat(64);
    for (const path of ['cli/dist/src/runtime/command.js', 'cli/dist/src/rendering/windows-main.js',
        'cli/dist/src/rendering/render-worker.js', 'platform/dist/src/windows-pipe-identity.js',
        'platform/dist/src/windows-render-pipe.js', 'platform/dist/src/windows-render-slot.js',
        'platform/dist/src/windows-render-thread.js', 'core/dist/src/rendering/timer-cadence.js']) {
        entries.set('candidate.json', Buffer.from(JSON.stringify(source)));
        assert.throws(() => verifyContents(entries, commit), /Missing Windows render dependency/u);
        const target = 'node_modules/@fbincon/statusline-' + path;
        entries.set(target, Buffer.from('export {};'));
        source.files[target] = sha256(entries.get(target)!);
    }
    entries.set('candidate.json', Buffer.from(JSON.stringify(source)));
    assert.doesNotThrow(() => verifyContents(entries, commit, true));
});
test('two-Mod packages remain readable while AgentRow packages bind every runtime resource to the original source', () => {
    const historical = fixture('candidate', commit, {});
    assert.doesNotThrow(() => verifyContents(historical, commit));
    assert.throws(() => verifyContents(historical, commit, true), /must include the AgentRow source/);
    for (const removed of ['hooks/register.ts', 'resource-manifest.json']) {
        const entries = fixture(), source = JSON.parse(entries.get('candidate.json')!.toString());
        entries.delete(agentRowsResourceRoot + removed);
        delete source.files[agentRowsResourceRoot + removed];
        entries.set('candidate.json', Buffer.from(JSON.stringify(source)));
        assert.throws(() => verifyContents(entries, commit), /AgentRow package contents differ/);
    }
    const entries = fixture(), source = JSON.parse(entries.get('candidate.json')!.toString());
    const manifestPath = agentRowsResourceRoot + 'resource-manifest.json';
    const descriptor = JSON.parse(entries.get(manifestPath)!.toString());
    const path = agentRowsResourceRoot + 'hooks/register.ts';
    entries.set(path, Buffer.from('export function register() { return 42; }'));
    descriptor.files['hooks/register.ts'] = source.files[path] = sha256(entries.get(path)!);
    entries.set(manifestPath, Buffer.from(JSON.stringify(descriptor)));
    source.files[manifestPath] = sha256(entries.get(manifestPath)!);
    entries.set('candidate.json', Buffer.from(JSON.stringify(source)));
    assert.throws(() => verifyContents(entries, commit), /AgentRow inventory differs from source/);
});
test('tests.integration.test_publish_package.DistributionTests.test_sanitized_candidates_reject_dependency_lifecycle_scripts', () => {
    const sanitized = fixture();
    assert.equal(JSON.parse(sanitized.get('node_modules/koffi/package.json')!.toString()).scripts, undefined);
    assert.doesNotThrow(() => verifyContents(sanitized, commit));
    for (const name of ['koffi', '@fbincon/statusline-cli']) {
        const entries = fixture();
        const manifest = JSON.parse(entries.get('node_modules/' + name + '/package.json')!.toString());
        replaceDependencyManifest(entries, name, { ...manifest, scripts: { install: 'node ./missing.cjs' } });
        assert.throws(() => verifyContents(entries, commit), /Bundled dependency scripts/);
    }
});
test('tests.integration.test_publish_package.DistributionTests.test_historical_candidates_remain_verifiable_without_the_marker', () => {
    const entries = replaceDependencyManifest(fixture(), 'koffi', { name: 'koffi', version: '3.3.3', scripts: { install: 'node ./cnoke.cjs' } });
    const candidate = JSON.parse(entries.get('candidate.json')!.toString()); delete candidate.dependency_manifests;
    entries.set('candidate.json', Buffer.from(JSON.stringify(candidate)));
    assert.doesNotThrow(() => verifyContents(entries, commit));
    assert.throws(() => verifyContents(entries, commit, true), /manifest policy/);
});
test('tests.integration.test_publish_package.DistributionTests.test_wrong_distribution_names_versions_and_entry_points_fail', () => {
    for (const mutate of [(p: any) => p.name = 'other', (p: any) => p.version = '1.0.0', (p: any) => p.bin.other = 'a.js', (p: any) => p.dependencies.koffi = '3.3.2']) {
        const entries = fixture(), manifest = JSON.parse(entries.get('package.json')!.toString()); mutate(manifest); entries.set('package.json', Buffer.from(JSON.stringify(manifest))); assert.throws(() => verifyContents(entries, commit));
    }
});
test('tests.integration.test_publish_package.DistributionTests.test_checksum_manifest_rejects_paths_duplicates_and_missing_entries', () => {
    for (const raw of ['abc  file.tgz', 'a'.repeat(64) + '  ../file.tgz', 'a'.repeat(64) + '  file.tgz\n' + 'a'.repeat(64) + '  file.tgz']) assert.throws(() => sums(raw));
    assert.deepEqual(sums('a'.repeat(64) + '  file.tgz\n'), { 'file.tgz': 'a'.repeat(64) });
});
test('tests.integration.test_publish_package.DistributionTests.test_missing_extra_and_corrupt_assets_fail', t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'candidate-corruption-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const artifact = join(directory, 'candidate.tgz'); fs.writeFileSync(artifact, 'damaged tgz'); fs.writeFileSync(join(directory, 'SHA256SUMS'), '0'.repeat(64) + '  candidate.tgz\n');
    assert.throws(() => verifyCandidate(artifact, commit), /checksum/);
    for (const name of ['node_modules/@koromix/koffi-win32-x64/koffi.node', 'node_modules/@fbincon/statusline-cli/resources/statusline-config/SKILL.md', 'node_modules/@fbincon/statusline-core/resources/i18n/locales/ja.json']) {
        const entries = fixture(); entries.delete(name); assert.throws(() => verifyContents(entries, commit));
    }
    const extra = fixture(); extra.set('private-validation.json', Buffer.from('secret fixture')); assert.throws(() => verifyContents(extra, commit));
});
test('tests.integration.test_publish_package.AcceptanceTests.test_read_only_preparation_rejects_a_receipt_from_another_commit', () => { assert.throws(() => verifyContents(fixture(), 'b'.repeat(40)), /source commit/); });
test('tests.integration.test_native_resources.NativeResourceTests.test_linked_runtime_directory_is_not_packaged', { skip: process.platform === 'win32' }, t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'candidate-link-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    fs.mkdirSync(join(directory, 'package')); fs.writeFileSync(join(directory, 'outside'), 'private'); fs.symlinkSync('../outside', join(directory, 'package/link'));
    const artifact = join(directory, 'link.tgz'); tar.createSync({ cwd: directory, file: artifact, gzip: true }, ['package']);
    assert.throws(() => readTar(artifact), /Unsafe/);
});
test('delivery preparation rejects missing, extra and corrupt source/checksum assets', t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'candidate-delivery-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    fs.writeFileSync(join(directory, 'source.tgz'), 'source'); fs.writeFileSync(join(directory, 'SHA256SUMS'), sha256('source') + '  source.tgz\n');
    assert.equal(verifyChecksums(directory, ['source.tgz'])['source.tgz'], sha256('source'));
    assert.throws(() => verifyChecksums(directory, ['source.tgz', 'candidate.tgz']), /Incomplete/);
    assert.throws(() => verifyChecksums(directory, []), /unexpected/);
    fs.writeFileSync(join(directory, 'source.tgz'), 'corrupt'); assert.throws(() => verifyChecksums(directory, ['source.tgz']), /mismatch/);
});

test('public release package identity, publishing metadata and Mod versions are enforced', () => {
    assert.equal(verifyContents(fixture(publicChannel()), commit).source.version, VERSION);
    for (const [path, mutate] of [
        ['package.json', (p: any) => p.publishConfig.tag = publicChannel() === 'stable' ? 'beta' : 'latest'],
        ['package.json', (p: any) => p.private = true],
        ['candidate.json', (p: any) => p.application_version = '2.0.0'],
        ['node_modules/@fbincon/statusline-cli/resources/statusline-native/resource-manifest.json', (p: any) => p.backend_version = '2.0.0'],
    ] as const) {
        const entries = fixture(publicChannel()), value = JSON.parse(entries.get(path)!.toString()); mutate(value);
        entries.set(path, Buffer.from(JSON.stringify(value))); assert.throws(() => verifyContents(entries, commit));
    }
    assert.throws(() => identity(commit, publicChannel() === 'stable' ? 'preview' : 'stable'));
    assert.equal(channel('public'), publicChannel());
    assert.equal(publicChannel('3.1.0-beta.1'), 'preview');
    assert.equal(publicChannel('3.1.0'), 'stable');
    assert.throws(() => publicChannel('bad'));
    assert.throws(() => channel('invalid'));
});
