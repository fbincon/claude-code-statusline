import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { createStorage } from '@fbincon/statusline-cli/config/storage';
import { allowedArtifact } from '@fbincon/statusline-cli/recovery/journal';
import { commit } from '@fbincon/statusline-cli/recovery/files';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { sourceReader } from '../docs-source-facts.js';
import { checkInstallationCases, installationSources, installationWriterErrors } from '../installation-coverage.js';

const read = sourceReader(process.cwd());

test('installation writers and acceptance cases are classified in the current source', () => {
    const sources = installationSources(process.cwd());
    for (const path of ['sources/observations.ts', 'runtime/live/store.ts', 'management/store.ts'])
        assert(sources.includes('packages/cli/src/' + path), 'Missing writer audit input ' + path);
    assert.deepEqual(installationWriterErrors(sources, read), []);
    checkInstallationCases(read);
});

test('a new installation writer outside a registered boundary requires classification', () => {
    const path = 'packages/cli/src/integration/new-setting.ts';
    const source = `
        import { openSync as open, writeFileSync as publish } from 'node:fs';
        export function peek(path: string) { return open(path, 'r'); }
        export function save(path: string) { publish(path, '{}'); }
    `;
    assert.deepEqual(installationWriterErrors([path], () => source), [
        'Unclassified installation writer integration/new-setting.ts#save (writeFileSync)',
    ]);
    const retiredPath = 'packages/cli/src/config/backend-preferences.ts';
    const retiredWriter = "export function writeFeature(io: Storage, path: string) { io.write(path, '{}'); }";
    assert.deepEqual(installationWriterErrors([retiredPath], () => retiredWriter), [
        'Unclassified installation writer config/backend-preferences.ts#writeFeature (storage.write)',
    ]);
});

test('new source, runtime and package writers require classification at their call sites', () => {
    const fixtures = {
        'sources/unregistered.ts': {
            source: `import { writeSourceState as publish } from './storage.js';
                export function save(root: string, path: string) { publish(root, path, {}); }`,
            writer: 'save (writeSourceState)',
        },
        'runtime/unregistered.ts': {
            source: `export class Cache {
                constructor(private readonly io: RuntimeIO) {}
                save(path: string, bytes: Buffer) { this.io.write(path, bytes); }
            }`,
            writer: 'Cache.save (storage.write)',
        },
        'management/unregistered.ts': {
            source: `import * as files from '@fbincon/statusline-platform/files';
                export function save(path: string) { files.atomicWrite(path, '{}'); }`,
            writer: 'save (atomicWrite)',
        },
    };
    for (const [path, { source, writer }] of Object.entries(fixtures)) {
        assert.deepEqual(installationWriterErrors(['packages/cli/src/' + path], () => source), [
            'Unclassified installation writer ' + path + '#' + writer,
        ]);
    }
});

test('a missing or disabled refusal case fails even when the ID is present in the source', () => {
    const fixture = 'packages/cli/test/export-target.test.ts';
    const source = read(fixture);
    const title = /^test\((['"])\[protected-export\]/mu;
    assert.match(source, title);
    for (const replacement of ['test($1[unregistered-export]', 'test.skip($1[protected-export]']) {
        const changed = source.replace(title, replacement);
        assert.throws(() => checkInstallationCases(path => path === fixture ? changed : read(path)),
            /requires one active installation scenario \[protected-export\]/u);
    }
});

test('the review rejects a missing refusal or compatibility scenario in each persistence area', () => {
    for (const [file, id] of [
        ['source-job-directory.test.ts', 'source-history-refusal'],
        ['runtime-file-targets.test.ts', 'runtime-link-refusal'],
        ['runtime-file-targets.test.ts', 'runtime-size-and-legacy'],
        ['package-management.test.ts', 'package-runtime-refusal'],
        ['package-management.test.ts', 'package-probe-refusal'],
        ['preference-repair.test.ts', 'unpublished-repair'],
        ['export-target.test.ts', 'local-package-export'],
    ]) {
        const path = 'packages/cli/test/' + file, source = read(path);
        const title = new RegExp(`^test\\((['"])\\[${id}\\]`, 'mu');
        assert.match(source, title);
        const changed = source.replace(title, 'test($1[unregistered]');
        assert.throws(() => checkInstallationCases(input => input === path ? changed : read(input)),
            (error: unknown) => error instanceof Error && error.message.includes('requires one active installation scenario [' + id + ']'));
    }
});

test('the transaction boundary accepts registered configuration files and refuses unclassified files before writing', t => {
    for (const rule of Object.values(FILE_RULES)) {
        if (rule.root === 'config' && !rule.tree) assert.equal(allowedArtifact(rule.path), rule.write === 'transaction', rule.path);
    }
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'installation-coverage-'));
    t.after(() => { removeTree(root); assert.equal(existsSync(root), false); });
    for (const name of ['unclassified-preference.json', FILE_RULES['config-skill'].path + '/unclassified-preference.json']) {
        const path = join(root, name);
        assert.throws(() => commit(root, 'verify-file-rules', [{ name, path, raw: null, desired: Buffer.from('{}') }], createStorage()),
            /Unsupported transactional artifact/u);
    }
    assert.deepEqual(readdirSync(root), []);
});
