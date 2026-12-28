import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join, dirname, delimiter, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { VERSION, PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { PACKAGE_COMPATIBILITY } from '@fbincon/statusline-core/management/compatibility';
import { Npm, globalPackageRoot, productIdentity, type NpmLayout } from '@fbincon/statusline-platform/npm';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { firstEntry, type FirstEntryOptions } from '../src/management/first-entry.js';
import { pendingPath, readInstallation, MANAGEMENT_ROOT } from '../src/management/store.js';
import { layoutPath } from '../src/config/layout.js';
import { manage } from '../src/management/service.js';
import { main } from '../src/main.js';
function product(root: string, version = VERSION): void {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(join(root, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version, type: 'module', bin: { 'claude-statusline': 'bin/claude-statusline.js' } }));
    const files: Record<string, string> = {};
    for (const [path, content] of [['bin/claude-statusline.js', '#!/usr/bin/env node\nimport "../node_modules/@fbincon/statusline-cli/dist/src/entry.js";\n'], ['node_modules/@fbincon/statusline-cli/dist/src/entry.js', `process.stdout.write('claude-statusline ${version}\\n')`], ['node_modules/@fbincon/statusline-core/dist/src/release.js', `export const VERSION='${version}';`]]) {
        const absolute = join(root, path!);
        fs.mkdirSync(dirname(absolute), { recursive: true });
        fs.writeFileSync(absolute, content!, { mode: 0o755 });
        files[path!] = createHash('sha256').update(content!).digest('hex');
    }
    fs.writeFileSync(join(root, 'candidate.json'), JSON.stringify({ name: PACKAGE_NAME, version, application_version: version, files }));
}
function fixture(t: TestContext) {
    const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'first entry 中文 ')));
    t.after(() => removeTree(root));
    const prefix = join(root, 'persistent prefix'), origin = join(root, 'cache', '_npx', 'run', 'node_modules', PACKAGE_NAME), configDir = join(root, 'config');
    product(origin);
    const layout: NpmLayout = { prefix, root: join(prefix, process.platform === 'win32' ? 'node_modules' : 'lib/node_modules', PACKAGE_NAME), bin: join(prefix, 'bin/claude-statusline'), registry: 'https://registry.npmjs.org/', npmVersion: '11.19.0', cache: join(root, 'cache') };
    let calls = 0, handed = false, output = '';
    const npm = new Npm({}, undefined, 'test-npm');
    const bytes = Buffer.from('first-entry reviewed archive');
    const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    npm.layout = async () => layout;
    npm.verify = async (identity) => { assert(productIdentity(identity.root)); };
    npm.metadata = async () => ({ version: VERSION, registry: layout.registry, integrity, nodeEngine: '>=22', compatibility: PACKAGE_COMPATIBILITY, legacy: false });
    npm.nodeCompatible = async () => true;
    npm.download = async (_target, directory) => {
        fs.mkdirSync(directory, { recursive: true });
        const path = join(directory, 'statusline-fixture.tgz');
        fs.writeFileSync(path, bytes, { mode: 0o600 });
        return path;
    };
    npm.installArchive = async (_archive, where) => {
        if (where === prefix) calls++;
        product(globalPackageRoot(where));
    };
    npm.validateStaged = async (where) => ({ ...productIdentity(globalPackageRoot(where), where)!, registry: layout.registry, integrity });
    const options: FirstEntryOptions = { configDir, language: 'en', stdout: s => output += s, stderr: s => output += s, tty: true, origin, npm, confirm: async () => true,
        handoff: async (identity) => { handed = true; assert.equal(identity.root, fs.realpathSync.native(layout.root)); assert(!identity.entry.includes('_npx')); return 0; } };
    return { root, prefix, origin, configDir, layout, npm, options, bytes, integrity, args: ['--prefix', prefix], state: () => ({ calls, handed, output }) };
}
test('first entry reviews exact installation, verifies a durable entry and survives npx cache removal', async (t) => {
    const f = fixture(t);
    assert.equal(await firstEntry(f.args, f.options), 0);
    assert.deepEqual({ calls: f.state().calls, handed: f.state().handed }, { calls: 1, handed: true });
    assert(f.state().output.includes(PACKAGE_NAME + '@' + VERSION));
    assert(f.state().output.includes(f.npm.entry));
    assert(f.state().output.includes(join(f.layout.root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js')));
    assert(f.state().output.includes(f.configDir));
    assert(!fs.existsSync(pendingPath(f.prefix)));
    removeTree(join(f.root, 'cache'));
    assert(!fs.existsSync(join(f.root, 'cache')));
    assert.equal(productIdentity(f.layout.root)?.version, VERSION);
    assert(fs.existsSync(layoutPath(f.configDir, MANAGEMENT_ROOT, 'installations')));
    assert(!fs.existsSync(join(f.configDir, 'settings.json')));
    assert(!fs.existsSync(join(f.configDir, 'claude-statusline.json')));
});
test('automatic first entry skips only the current npm-exec shim and still checks later entries', async t => {
    const f = fixture(t), bin = join(dirname(dirname(f.origin)), '.bin');
    const shim = join(bin, 'claude-statusline' + (process.platform === 'win32' ? '.cmd' : ''));
    const another = join(f.root, 'other-bin');
    fs.mkdirSync(bin);
    fs.mkdirSync(another);
    const bootstrap = join(f.origin, 'bin/claude-statusline.js');
    if (process.platform === 'win32') {
        fs.writeFileSync(shim, `"%dp0%\\${relative(bin, bootstrap)}" %*\r\n`);
    } else {
        fs.symlinkSync(bootstrap, shim);
    }
    f.npm.environment.PATH = [bin, another].join(delimiter);
    assert.equal(await firstEntry(['--dry-run'], f.options), 0);
    const otherShim = join(another, process.platform === 'win32' ? 'claude-statusline.exe' : 'claude-statusline');
    fs.writeFileSync(otherShim, 'different entry', { mode: 0o755 });
    assert.equal(await firstEntry(['--dry-run'], f.options), 2);
    assert.match(f.state().output, /different prefix/);
    assert.equal(await firstEntry([...f.args, '--dry-run'], f.options), 0);
    fs.unlinkSync(shim);
    f.npm.environment.PATH = bin;
    fs.writeFileSync(shim, 'different entry', { mode: 0o755 });
    assert.equal(await firstEntry(['--dry-run'], f.options), 2);
    assert.equal(f.state().calls, 0);
    assert(!fs.existsSync(f.configDir));
});
test('cancellation, non-TTY and dry-run never create installation or configuration', async (t) => {
    const f = fixture(t);
    assert.equal(await firstEntry(f.args, { ...f.options, confirm: async () => false }), 0);
    assert.equal(await firstEntry(f.args, { ...f.options, tty: false }), 2);
    assert.equal(await firstEntry([...f.args, '--dry-run'], { ...f.options, tty: false }), 0);
    assert(!fs.existsSync(f.prefix));
    assert(!fs.existsSync(f.configDir));
    assert.equal(f.state().calls, 0);
    let output = '';
    assert.equal(await main([], { configDir: f.configDir, stdout: s => output += s, stderr: s => output += s }), 2);
    assert.match(output, /interactive/);
    assert(!fs.existsSync(f.configDir));
});
test('matching persistent installs are reused without writing a prefix lock or reinstalling', async (t) => {
    const f = fixture(t);
    product(f.layout.root);
    assert.equal(await firstEntry(f.args, f.options), 0);
    assert.equal(f.state().calls, 0);
    assert(f.state().handed);
    assert(!fs.existsSync(join(f.prefix, '.claude-statusline-install.lock')));
    assert(!fs.existsSync(f.configDir));
});
test('different installed versions and changed package bytes fail before any package mutation', async (t) => {
    const f = fixture(t);
    product(f.layout.root, '3.6.0');
    assert.equal(await firstEntry(f.args, f.options), 2);
    assert.match(f.state().output, /different version/);
    assert.equal(f.state().calls, 0);
    fs.writeFileSync(join(f.layout.root, 'bin/claude-statusline.js'), 'changed');
    assert.equal(await firstEntry(f.args, f.options), 2);
    assert.equal(f.state().calls, 0);
    assert(!fs.existsSync(f.configDir));
});
test('review-to-install conflicts and development entry points cannot mutate the selected prefix', async (t) => {
    const f = fixture(t);
    assert.equal(await firstEntry(f.args, { ...f.options, origin: null }), 2);
    assert.equal(await firstEntry(f.args, { ...f.options, confirm: async () => { product(f.layout.root, '3.6.0'); return true; } }), 2);
    assert.equal(f.state().calls, 0);
    assert.equal(productIdentity(f.layout.root)?.version, '3.6.0');
    assert(!fs.existsSync(f.configDir));
});
test('uncertain npm outcomes are journaled and cannot be retried blindly', async (t) => {
    const f = fixture(t);
    let attempts = 0;
    const install = f.npm.installArchive;
    f.npm.installArchive = async (archive, where) => {
        await install(archive, where);
        if (where === f.prefix) { attempts++; throw new PackageError('timeout'); }
    };
    assert.equal(await firstEntry(f.args, f.options), 2);
    assert(fs.existsSync(pendingPath(f.prefix)));
    assert.match(f.state().output, /Last stage: installing/);
    assert(!f.state().handed);
    assert.equal(await firstEntry(f.args, f.options), 2);
    assert.equal(attempts, 1);
    const pending = JSON.parse(fs.readFileSync(pendingPath(f.prefix), 'utf8'));
    const folder = layoutPath(f.configDir, MANAGEMENT_ROOT, 'transactions', pending.id);
    const record = JSON.parse(fs.readFileSync(join(folder, 'operation.json'), 'utf8'));
    assert.equal(record.stage, 'uncertain');
    assert.equal(record.version, VERSION);
    assert.equal(record.target.integrity, f.integrity);
    assert.equal(record.archive, 'target.tgz');
    assert.deepEqual(fs.readFileSync(join(folder, 'target.tgz')), f.bytes);
    f.npm.metadata = async () => assert.fail('Recovery must use the reviewed registry target');
    const code = await manage(['recover', '--package', '--prefix', f.prefix, '--config-dir', f.configDir, '--version', VERSION, '--yes'], {
        npm: f.npm, environment: {}, origin: f.origin, tty: false, stdout: f.options.stdout, stderr: f.options.stderr,
    });
    assert.equal(code, 0, f.state().output);
    assert.equal(attempts, 1);
    assert.equal(fs.existsSync(pendingPath(f.prefix)), false);
    assert.equal(readInstallation(f.configDir, f.prefix)?.current.integrity, f.integrity);
});

test('a different registry build at the same version stops first entry before installing or claiming configuration', async t => {
    const f = fixture(t), install = f.npm.installArchive;
    f.npm.installArchive = async (archive, where) => {
        await install(archive, where);
        assert.notEqual(where, f.prefix);
        const path = join(globalPackageRoot(where), 'candidate.json');
        fs.appendFileSync(path, '\n');
    };
    let confirmed = false;
    const code = await firstEntry(f.args, { ...f.options, confirm: async () => { confirmed = true; return true; } });
    assert.equal(code, 2);
    assert.equal(confirmed, false);
    assert.equal(f.state().calls, 0);
    assert.equal(f.state().handed, false);
    assert.equal(fs.existsSync(f.prefix), false);
    assert.equal(fs.existsSync(f.configDir), false);
});
