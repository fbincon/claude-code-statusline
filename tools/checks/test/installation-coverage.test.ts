import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FILE_ROLES, FILE_RULES, fileRule, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { createStorage } from '@fbincon/statusline-cli/config/storage';
import { allowedArtifact } from '@fbincon/statusline-cli/recovery/journal';
import { commit } from '@fbincon/statusline-cli/recovery/files';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { sourceReader } from '../docs-source-facts.js';
import { checkInstallationCases, installationCaseSources, installationSources, installationWriterErrors } from '../installation-coverage.js';

const read = sourceReader(process.cwd());
const cases = installationCaseSources(process.cwd());

test('installation writers and acceptance cases are classified in the current source', () => {
    const sources = installationSources(process.cwd());
    for (const path of ['sources/observations.ts', 'runtime/live/store.ts', 'management/store.ts', 'migration/service.ts',
        'recovery/cache.ts', 'recovery/inventory.ts', 'recovery/restore.ts'])
        assert(sources.includes('packages/cli/src/' + path), 'Missing writer audit input ' + path);
    for (const path of ['layout.ts', 'migration.ts', 'remove-tree.ts', 'storage-footprint.ts', 'terminal/bridge.ts'])
        assert(sources.includes('packages/platform/src/' + path), 'Missing writer audit input ' + path);
    assert.deepEqual(installationWriterErrors(sources, read), []);
    checkInstallationCases(read, cases);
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
    const platform = 'packages/platform/src/layout.ts';
    assert.deepEqual(installationWriterErrors([platform], () =>
        "import { atomicWrite } from './files.js'; export function extra(path: string) { atomicWrite(path, '{}'); }"), [
        'Unclassified installation writer platform/layout.ts#extra (atomicWrite)',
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

test('direct migration writes and owned tree removal require classification', () => {
    const path = 'packages/cli/src/migration/unregistered.ts';
    const source = `
        import { atomicWrite as stage } from '@fbincon/statusline-platform/files';
        import { removeTree as remove } from '@fbincon/statusline-platform/remove-tree';
        export function publish(journal: string, former: string) {
            stage(journal, '{}');
            remove(former);
        }
    `;
    assert.deepEqual(installationWriterErrors([path], () => source), [
        'Unclassified installation writer migration/unregistered.ts#publish (atomicWrite)',
        'Unclassified installation writer migration/unregistered.ts#publish (removeTree)',
    ]);
});

test('new recovery writes need classification even if they delegate to the shared transaction or deletion adapters', () => {
    for (const [module, name, effect] of [
        ['restore', 'restoreBackup', 'commit'],
        ['inventory', 'cleanupStorage', 'removeTree'],
    ]) {
        const path = `packages/cli/src/recovery/${module}.ts`;
        const original = read(path);
        const declaration = 'export function ' + name + '(';
        assert(original.includes(declaration));
        const changed = original.replace(declaration, 'export function unregistered(');
        assert.deepEqual(installationWriterErrors([path], input => input === path ? changed : read(input)), [
            `Unclassified installation writer recovery/${module}.ts#unregistered (${effect})`,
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
        assert.throws(() => checkInstallationCases(path => path === fixture ? changed : read(path), cases),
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
        ['migration-layout.test.ts', 'migration-refusal'],
        ['migration-layout.test.ts', 'migration-recovery'],
        ['migration-layout.test.ts', 'migration-directory-recovery'],
        ['migration-layout.test.ts', 'migration-external-recovery'],
        ['migration-layout.test.ts', 'migration-legacy-compatibility'],
        ['migration-integration-paths.test.ts', 'migration-source-claim'],
        ['layout-recovery.test.ts', 'layout-recovery-target'],
        ['package-identity.test.ts', 'install-identity-conflict'],
        ['package-layout.test.ts', 'package-layout-downgrade'],
        ['backup-restore.test.ts', 'storage-restore-refusal'],
        ['backup-restore.test.ts', 'storage-restore-legacy'],
        ['ordinary-backups.test.ts', 'storage-backup-integrity'],
        ['ordinary-backups.test.ts', 'storage-backup-delete-guard'],
        ['ordinary-backups.test.ts', 'storage-backup-restore-outcome'],
        ['package-storage.test.ts', 'storage-package-protection'],
        ['package-storage.test.ts', 'storage-package-partial'],
        ['package-storage.test.ts', 'storage-package-batch'],
        ['package-storage.test.ts', 'storage-package-identity'],
        ['storage-cache.test.ts', 'storage-cache-refusal'],
        ['storage-cache.test.ts', 'storage-cache-case-identity'],
        ['storage-inventory.test.ts', 'storage-cleanup-refusal'],
        ['storage-inventory.test.ts', 'storage-cleanup-legacy'],
        ['statusline-takeover.test.ts', 'takeover-conflict'],
        ['statusline-takeover.test.ts', 'takeover-migration'],
    ]) {
        const path = 'packages/cli/test/' + file, source = read(path);
        const title = new RegExp(`^test\\((['"])\\[${id}\\]`, 'mu');
        assert.match(source, title);
        const changed = source.replace(title, 'test($1[unregistered]');
        assert.throws(() => checkInstallationCases(input => input === path ? changed : read(input), cases),
            (error: unknown) => error instanceof Error && error.message.includes('requires one active installation scenario [' + id + ']'));
    }
});

test('installation cases require registration even in a new test module', () => {
    const path = 'packages/cli/test/unregistered-migration.test.ts';
    const source = `
        import test from 'node:test';
        test('[migration-new-case] covers migration', () => { throw new Error('example'); });
    `;
    assert.throws(() => checkInstallationCases(input => input === path ? source : read(input), [path]),
        /Unregistered installation scenario \[migration-new-case\]/u);
});

test('the transaction boundary accepts registered paths in both layouts and refuses unclassified files', t => {
    for (const role of FILE_ROLES) {
        const rule = fileRule(role);
        if (rule.root !== 'config' || rule.tree) continue;
        for (const layout of ['legacy', 'current'] as const) {
            const path = roleRelative(role, layout);
            assert.equal(allowedArtifact(path), rule.write === 'transaction', path);
        }
    }
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'installation-coverage-'));
    t.after(() => { removeTree(root); assert.equal(existsSync(root), false); });
    for (const name of ['unclassified-preference.json', 'claude-statusline/config/unclassified-preference.json',
        FILE_RULES['config-skill'].path + '/unclassified-preference.json']) {
        const path = join(root, name);
        assert.throws(() => commit(root, 'verify-file-rules', [{ name, path, raw: null, desired: Buffer.from('{}') }], createStorage()),
            /Unsupported transactional artifact/u);
    }
    assert.deepEqual(readdirSync(root), []);
});
