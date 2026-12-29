import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join, dirname, delimiter, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { createSync as createTar, WriteEntry } from 'tar';
import { VERSION, PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { PACKAGE_COMPATIBILITY } from '@fbincon/statusline-core/management/compatibility';
import { Npm, globalPackageRoot, productIdentity, type NpmLayout } from '@fbincon/statusline-platform/npm';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { copyPackage } from '@fbincon/statusline-platform/package-copy';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { firstEntry, type FirstEntryOptions } from '../src/management/first-entry.js';
import { pendingPath, readInstallation, MANAGEMENT_ROOT } from '../src/management/store.js';
import { layoutPath } from '../src/config/layout.js';
import { manage } from '../src/management/service.js';
import { main } from '../src/main.js';
// A compressed archive larger than one parser chunk exercises the Windows
// cleanup failure seen with the version of tar bundled in npm 10.5.1.
const sample = randomBytes(96 * 1024);
function product(root: string, version = VERSION): void {
    fs.mkdirSync(root, { recursive: true });
    const manifest = JSON.stringify({ name: PACKAGE_NAME, version, type: 'module', bin: { 'claude-statusline': 'bin/claude-statusline.js' },
        engines: { node: '>=22' }, statuslineCompatibility: PACKAGE_COMPATIBILITY });
    fs.writeFileSync(join(root, 'package.json'), manifest);
    const files: Record<string, string> = { 'package.json': createHash('sha256').update(manifest).digest('hex') };
    for (const [path, content] of [['bin/claude-statusline.js', '#!/usr/bin/env node\nimport "../node_modules/@fbincon/statusline-cli/dist/src/entry.js";\n'], ['node_modules/@fbincon/statusline-cli/dist/src/entry.js', `process.stdout.write('claude-statusline ${version}\\n')`], ['node_modules/@fbincon/statusline-core/dist/src/release.js', `export const VERSION='${version}';`]]) {
        const absolute = join(root, path!);
        fs.mkdirSync(dirname(absolute), { recursive: true });
        fs.writeFileSync(absolute, content!, { mode: 0o755 });
        files[path!] = createHash('sha256').update(content!).digest('hex');
    }
    // Exercise a filename that uses a PAX extended path even on Windows.
    const longName = 'review-' + '路径'.repeat(18) + '.json', content = '{"fixture":true}\n';
    fs.writeFileSync(join(root, longName), content);
    files[longName] = createHash('sha256').update(content).digest('hex');
    fs.writeFileSync(join(root, 'sample.bin'), sample);
    files['sample.bin'] = createHash('sha256').update(sample).digest('hex');
    fs.writeFileSync(join(root, 'candidate.json'), JSON.stringify({ name: PACKAGE_NAME, version, application_version: version, files }));
}
function fixture(t: TestContext) {
    const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'first entry 中文 ')));
    t.after(() => removeTree(root));
    const prefix = join(root, 'persistent prefix'), origin = join(root, 'cache', '_npx', 'run', 'node_modules', PACKAGE_NAME), configDir = join(root, 'config');
    product(origin);
    const layout: NpmLayout = { prefix, root: join(prefix, process.platform === 'win32' ? 'node_modules' : 'lib/node_modules', PACKAGE_NAME), bin: join(prefix, 'bin/claude-statusline'), registry: 'https://registry.npmjs.org/', npmVersion: '11.19.0', cache: join(root, 'cache') };
    let calls = 0, staged = 0, handed = false, output = '';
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
        else staged++;
        product(globalPackageRoot(where));
    };
    npm.validateStaged = async (where, target) => ({ ...productIdentity(globalPackageRoot(where), where)!, registry: target.registry, integrity: target.integrity });
    const options: FirstEntryOptions = { configDir, language: 'en', stdout: s => output += s, stderr: s => output += s, tty: true, origin, npm, confirm: async () => true,
        handoff: async (identity) => { handed = true; assert.equal(identity.root, fs.realpathSync.native(layout.root)); assert(!identity.entry.includes('_npx')); return 0; } };
    return { root, prefix, origin, configDir, layout, npm, options, bytes, integrity, args: ['--prefix', prefix], state: () => ({ calls, staged, handed, output }) };
}
function registryArchive(f: ReturnType<typeof fixture>, source = f.origin, duplicate = false): void {
    const archive = join(f.root, 'registry.tgz');
    const { files } = JSON.parse(fs.readFileSync(join(source, 'candidate.json'), 'utf8'));
    // Use the same portable names as npm's registry archive, including PAX
    // names, independently of the test volume's file IDs and separators.
    const names = [...Object.keys(files), 'candidate.json', ...(duplicate ? ['candidate.json'] : [])];
    const entries = names.map(path => new WriteEntry({ path: 'package/' + path, mode: 0o644 },
        fs.readFileSync(join(source, path))));
    const written: string[] = [];
    createTar({ file: archive, portable: true, noMtime: true, gzip: true, strict: true,
        onWriteEntry: entry => written.push(entry.path) }, entries);
    assert.deepEqual(written, names.map(name => 'package/' + name));
    const expected = fs.readFileSync(archive);
    assert(expected.length > 64 * 1024);
    const integrity = 'sha512-' + createHash('sha512').update(expected).digest('base64');
    const metadata = f.npm.metadata;
    f.npm.metadata = async (...args) => ({ ...await metadata(...args), integrity });
    f.npm.download = async (_target, directory) => {
        fs.mkdirSync(directory, { recursive: true });
        const downloaded = join(directory, 'statusline-fixture.tgz');
        fs.copyFileSync(archive, downloaded);
        return downloaded;
    };
    const npm = new Npm();
    f.npm.reviewFirstEntryArchive = (tarball, target, running) => {
        assert.deepEqual(tarball, expected);
        assert.equal(npm.reviewFirstEntryArchive(tarball, target, running), true, 'The test toolchain must provide its bundled tar reader');
        return true;
    };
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
test('a verified registry archive can be declined without an npm install, then approved with ordinary staging', async t => {
    const f = fixture(t);
    registryArchive(f);
    const download = f.npm.download;
    let downloaded = '';
    f.npm.download = async (...args) => downloaded = await download(...args);
    assert.equal(await firstEntry(f.args, { ...f.options, confirm: async () => {
        assert.match(f.state().output, /Verified first-entry artifact/u);
        assert.equal(f.state().staged, 0);
        return false;
    } }), 0, f.state().output);
    assert.equal(f.state().calls, 0);
    assert.equal(f.state().staged, 0);
    assert(downloaded && !fs.existsSync(dirname(downloaded)), 'Cancelled download directory was not removed');
    assert(!fs.existsSync(f.prefix));
    assert(!fs.existsSync(f.configDir));
    assert.equal(await firstEntry(f.args, f.options), 0, f.state().output);
    assert.equal(f.state().staged, 1);
    assert.equal(f.state().calls, 1);
    assert.equal(f.state().handed, true);
});
test('the first-entry archive review refuses a different inventory or a duplicate before prompting', async t => {
    for (const duplicate of [false, true]) {
        const f = fixture(t), source = join(f.root, 'different-build');
        copyPackage(f.origin, source);
        if (!duplicate) fs.appendFileSync(join(source, 'candidate.json'), '\n');
        registryArchive(f, source, duplicate);
        const result = await firstEntry(f.args, { ...f.options, confirm: async () => assert.fail('Unexpected confirmation') });
        assert.equal(result, 2, f.state().output);
        assert.match(f.state().output, duplicate ? /integrity/iu : /different.+build/iu);
        assert.equal(f.state().staged, 0);
        assert.equal(f.state().calls, 0);
        assert(!fs.existsSync(f.prefix));
        assert(!fs.existsSync(f.configDir));
    }
});
test('approval cannot install archive bytes changed after the first-entry review', async t => {
    const f = fixture(t);
    registryArchive(f);
    const download = f.npm.download;
    let reviewed: string | null = null, confirmed = false;
    f.npm.download = async (...args) => reviewed = await download(...args);
    const result = await firstEntry(f.args, { ...f.options, confirm: async () => {
        assert(reviewed);
        fs.appendFileSync(reviewed, '\n');
        confirmed = true;
        return true;
    } });
    assert.equal(result, 2, f.state().output);
    assert(confirmed, f.state().output);
    assert.match(f.state().output, /integrity/iu);
    assert.equal(f.state().staged, 0);
    assert.equal(f.state().calls, 0);
    assert(!fs.existsSync(f.prefix));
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
