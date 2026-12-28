import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { PROFILE_FORMAT, PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { FORMAT } from '@fbincon/statusline-core/config/transfer';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { EDITOR_SHORTCUTS_FILENAME } from '@fbincon/statusline-core/contracts/ui';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { globalPackageBin, globalPackageRoot } from '@fbincon/statusline-platform/npm';
import { MANAGED_MODS, OWNER } from '../src/integration/model.js';
import { BINDING_FILE } from '../src/integration/ownership.js';
import { exportBytes } from '../src/config/transfer.js';
import { main } from '../src/main.js';

const commands = [
    { name: 'display', args: ['export'], format: FORMAT },
    { name: 'profile', args: ['profile', 'export', 'Work'], format: PROFILE_FORMAT },
    { name: 'shortcuts', args: ['shortcuts', 'export', '--json'] },
];

function fixture(t: TestContext) {
    const parent = process.env.STATUSLINE_TEST_STORAGE_ROOT ?? tmpdir();
    const root = fs.realpathSync.native(fs.mkdtempSync(join(parent, 'statusline-export-')));
    const config = join(root, '配置 & settings'), runtime = join(root, 'external runtime');
    fs.mkdirSync(config, { mode: 0o700 });
    fs.mkdirSync(runtime, { mode: 0o700 });
    fs.writeFileSync(join(config, PROFILES_FILENAME), JSON.stringify({
        version: 1, profiles: [{ id: 'work', name: 'Work', display: storageDisplay(defaultDisplay()) }], bindings: [],
    }), { mode: 0o600 });
    const previous = process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
    process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = runtime;
    t.after(() => {
        if (previous === undefined) delete process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
        else process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = previous;
        removeTree(root);
        assert.equal(fs.existsSync(root), false);
    });
    async function run(command: typeof commands[number], path: string, overwrite: boolean) {
        let stdout = '', stderr = '';
        const status = await main([
            '--language=en', 'config', '--config-dir', config, ...command.args, path, ...(overwrite ? ['--overwrite'] : []),
        ], {
            hostVersion: () => [2, 1, 358], stdout: value => { stdout += value; }, stderr: value => { stderr += value; },
        });
        return { status, stdout, stderr };
    }
    return { root, config, runtime, run };
}

function snapshot(path: string): unknown {
    const entry = fs.lstatSync(path, { bigint: true });
    const { mode, mtimeNs, nlink } = entry;
    return {
        mode, mtimeNs, nlink,
        content: entry.isDirectory()
            ? fs.readdirSync(path).sort().map(name => [name, snapshot(join(path, name))])
            : entry.isSymbolicLink() ? fs.readlinkSync(path) : fs.readFileSync(path),
    };
}

test('[protected-export] display, profile and shortcut exports preserve protected destinations and aliases', async t => {
    const { root, config, runtime, run } = fixture(t);
    const backup = join(config, 'backups', 'statusline', 'reviewed');
    const saved = join(backup, 'settings.json.before');
    const externalCache = join(runtime, 'git_cache');
    fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
    fs.mkdirSync(externalCache, { mode: 0o700 });
    fs.writeFileSync(saved, 'original snapshot\n', { mode: 0o640 });
    fs.writeFileSync(join(externalCache, 'existing.json'), 'original cache\n', { mode: 0o640 });
    const shortcut = join(config, EDITOR_SHORTCUTS_FILENAME);
    fs.writeFileSync(shortcut, '{"schema_version":1,"bindings":{}}\n', { mode: 0o600 });

    const directoryAlias = join(root, 'linked to backup');
    fs.symlinkSync(backup, directoryAlias, 'junction');
    const hardAlias = join(root, 'snapshot hard link.json');
    fs.linkSync(saved, hardAlias);
    const cases = [
        { path: shortcut, shortcutReason: true },
        { path: join(config, 'settings.json') },
        { path: join(config, 'skills', 'statusline-config', 'extra.json') },
        { path: join(config, 'statusline_runtime', 'install.lock') },
        { path: join(config, 'statusline-native', 'hook.ts') },
        { path: saved, shortcutReason: true },
        { path: join(backup, 'new.json'), shortcutReason: true },
        { path: join(directoryAlias, 'settings.json.before'), shortcutReason: true },
        { path: join(directoryAlias, 'new.json'), shortcutReason: true },
        { path: join(runtime, 'external-state.json') },
        { path: join(externalCache, 'existing.json') },
        { path: join(externalCache, 'new.json') },
        { path: hardAlias, hardLink: true },
    ];
    if (process.platform !== 'win32') {
        const fileAlias = join(root, 'linked snapshot.json');
        const missingAlias = join(root, 'linked new snapshot.json');
        fs.symlinkSync(saved, fileAlias);
        fs.symlinkSync(join(backup, 'missing.json'), missingAlias);
        cases.push({ path: fileAlias, shortcutReason: true }, { path: missingAlias, shortcutReason: true });
    }
    const folded = fs.existsSync(join(config, 'BACKUPS', 'STATUSLINE', 'REVIEWED'));
    const expected = process.env.STATUSLINE_TEST_STORAGE_CASE;
    if (expected !== undefined) assert.equal(folded ? 'insensitive' : 'sensitive', expected);
    t.diagnostic(folded ? 'Backup directory lookup ignores case.' : 'Backup directory lookup distinguishes case.');
    if (folded) {
        cases.push(
            { path: join(config, 'BACKUPS', 'STATUSLINE', 'REVIEWED', 'SETTINGS.JSON.BEFORE'), shortcutReason: true },
            { path: join(config, 'BACKUPS', 'STATUSLINE', 'REVIEWED', 'NEW.JSON'), shortcutReason: true },
        );
    }
    const before = snapshot(root);
    for (const command of commands) for (const target of cases) {
        const result = await run(command, target.path, true);
        const context = command.name + ' export to ' + target.path;
        assert.equal(result.status, 2, context);
        if (command.name === 'shortcuts') {
            assert.equal(result.stderr, '', context);
            assert.equal(JSON.parse(result.stdout).error.localization.key, target.hardLink ? 'errors.transfer.export_io' :
                target.shortcutReason ? 'shortcuts.cli-protected-path' : 'errors.transfer.export_protected_target', context);
        } else {
            assert.equal(result.stdout, '', context);
            assert.match(result.stderr, target.hardLink ? /\(EMLINK\)/u : /live configuration or an owned resource/u, context);
        }
        assert.deepEqual(snapshot(root), before, context);
    }
});

test('exports protect installed Mod caches, Claude registries and a separately bound global package', async t => {
    const { root, config, run } = fixture(t);
    const prefix = join(root, 'global prefix'), installed = globalPackageRoot(prefix);
    const entry = join(installed, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    const binding = join(config, BINDING_FILE);
    fs.mkdirSync(dirname(binding), { recursive: true, mode: 0o700 });
    fs.writeFileSync(binding, JSON.stringify({ owner: OWNER, schema_version: 1, backend_version: '3.18.0',
        launch: { executable: process.execPath, args: [entry] } }), { mode: 0o600 });
    const paths = [
        ...MANAGED_MODS.map(spec => join(config, 'plugins/cache', spec.marketplace, spec.name, '1.0.0', 'resource-manifest.json')),
        join(config, 'plugins/installed_plugins.json'), join(config, 'plugins/known_marketplaces.json'),
        join(prefix, '.claude-statusline-operation.json'), join(prefix, '.claude-statusline-editor-operation.json'),
        join(prefix, '.claude-statusline-install.lock'), join(installed, 'package.json'), entry, globalPackageBin(prefix),
    ];
    for (const path of paths) {
        fs.mkdirSync(dirname(path), { recursive: true });
        fs.writeFileSync(path, 'keep installed bytes', { mode: 0o644 });
    }
    const alias = join(root, 'registered cache');
    fs.symlinkSync(dirname(paths[0]!), alias, 'junction');
    const before = snapshot(root);
    for (const action of commands) {
        for (const path of [...paths, join(alias, 'new.json')]) {
            const result = await run(action, path, true);
            assert.equal(result.status, 2, action.name + ' ' + path);
            if (action.name === 'shortcuts') assert.equal(JSON.parse(result.stdout).error.localization.key, 'errors.transfer.export_protected_target');
            else assert.match(result.stderr, /live configuration or an owned resource/u);
            assert.deepEqual(snapshot(root), before);
        }
    }
    const other = join(config, 'plugins/cache', 'other-market', 'other-plugin');
    fs.mkdirSync(other, { recursive: true });
    for (const path of [join(other, 'independent.json'), join(prefix, 'independent.json')])
        assert.equal((await run(commands[0]!, path, false)).status, 0);
});

test('[local-package-export] a separate exporter protects the bound offline installation and its npm launchers', async t => {
    const { root, config, run } = fixture(t);
    const modules = join(root, 'offline install', 'node_modules'), installed = join(modules, PACKAGE_NAME);
    const entry = join(installed, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    const binding = join(config, BINDING_FILE);
    fs.mkdirSync(dirname(binding), { recursive: true, mode: 0o700 });
    fs.writeFileSync(binding, JSON.stringify({ owner: OWNER, schema_version: 1, backend_version: '3.18.0',
        launch: { executable: process.execPath, args: [entry] } }), { mode: 0o600 });
    const launcher = join(modules, '.bin', 'claude-statusline');
    const paths = [entry, join(installed, 'package.json'), launcher];
    if (process.platform === 'win32') paths.push(launcher + '.cmd', launcher + '.ps1');
    for (const path of paths) {
        fs.mkdirSync(dirname(path), { recursive: true });
        fs.writeFileSync(path, 'retain offline install', { mode: 0o644 });
    }
    const before = snapshot(root);
    for (const command of commands) {
        for (const path of [...paths, join(installed, 'new.json')]) {
            const result = await run(command, path, true);
            assert.equal(result.status, 2, command.name + ' ' + path);
            if (command.name === 'shortcuts') assert.equal(JSON.parse(result.stdout).error.localization.key, 'errors.transfer.export_protected_target');
            else assert.match(result.stderr, /live configuration or an owned resource/u);
            assert.deepEqual(snapshot(root), before);
        }
    }
    assert.equal((await run(commands[0]!, join(modules, '.bin', 'other.json'), false)).status, 0);
});

test('all three exports create and overwrite independent portable files', async t => {
    const { root, config, run } = fixture(t);
    const separate = join(config, 'backups-personal');
    fs.mkdirSync(separate);
    const alias = join(root, 'chosen output');
    fs.symlinkSync(separate, alias, 'junction');
    const before = fs.readFileSync(join(config, PROFILES_FILENAME));
    for (const command of commands) {
        const path = join(alias, command.name + ' 分享 & result.json');
        const created = await run(command, path, false);
        assert.equal(created.status, 0, created.stderr || created.stdout);
        assert.equal(created.stderr, '');
        const raw = fs.readFileSync(path);
        if (command.format) assert.equal(JSON.parse(raw.toString('utf8')).format, command.format);
        else assert.deepEqual(JSON.parse(raw.toString('utf8')), { schema_version: 1, bindings: {} });
        if (process.platform !== 'win32') assert.equal(fs.statSync(path).mode & 0o777, 0o600);

        fs.writeFileSync(path, 'keep until explicit overwrite\n');
        const unchanged = snapshot(root), refused = await run(command, path, false);
        assert.equal(refused.status, 2, refused.stdout || refused.stderr);
        assert.match(refused.stdout || refused.stderr, /Export target already exists/u);
        assert.deepEqual(snapshot(root), unchanged);
        const replaced = await run(command, path, true);
        assert.equal(replaced.status, 0, replaced.stderr || replaced.stdout);
        assert.deepEqual(fs.readFileSync(path), raw);
    }
    assert.deepEqual(fs.readFileSync(join(config, PROFILES_FILENAME)), before);
    assert.deepEqual(fs.readdirSync(separate).sort(), commands.map(command => command.name + ' 分享 & result.json').sort());
});

test('an unavailable protected root reserves its known destination and allows an independent export', async t => {
    const { root, config, run } = fixture(t);
    const missing = join(root, 'state on absent volume'), link = join(config, 'linked state');
    fs.symlinkSync(missing, link, 'junction');
    process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = link;
    const command = commands[0]!;
    const before = snapshot(root);
    const refused = await run(command, missing, true);
    assert.equal(refused.status, 2, refused.stdout);
    assert.match(refused.stderr, /live configuration or an owned resource/u);
    assert.deepEqual(snapshot(root), before);

    const outside = join(root, 'portable.json');
    const exported = await run(command, outside, true);
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(JSON.parse(fs.readFileSync(outside, 'utf8')).format, FORMAT);
    assert.equal(fs.existsSync(missing), false);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
});

test('a runtime override that aliases the configuration directory still allows separate exports', async t => {
    const { root, config, run } = fixture(t);
    const siblingAlias = join(root, 'same config directory');
    fs.symlinkSync(config, siblingAlias, 'junction');
    process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = siblingAlias;
    const command = commands[0]!;
    const path = join(config, 'independent export.json');
    const exported = await run(command, path, false);
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path, 'utf8')).format, FORMAT);
    const refused = await run(command, join(config, 'turns', 'owned.json'), true);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /live configuration or an owned resource/u);
    assert.equal(fs.existsSync(join(config, 'turns')), false);
});

function whileStaging(t: TestContext, change: () => void, attempt: () => void): void {
    const originalSync = fs.fsyncSync;
    const sync = t.mock.method(fs, 'fsyncSync', (fd: number) => {
        originalSync(fd);
        change();
    });
    syncBuiltinESMExports();
    try {
        attempt();
        assert.equal(sync.mock.callCount(), 1);
    } finally {
        sync.mock.restore();
        syncBuiltinESMExports();
    }
}

test('export preserves a destination that changes while its replacement is staged', t => {
    const { root, config } = fixture(t);
    const path = join(root, 'separate.json');
    fs.writeFileSync(path, 'initial');
    whileStaging(t, () => fs.writeFileSync(path, 'another writer saved this'), () => {
        assert.throws(() => exportBytes(path, Buffer.from('export'), config, true), error =>
            error instanceof ConfigError && error.key === 'errors.transfer.export_io' && error.params.code === 'EAGAIN');
    });
    assert.equal(fs.readFileSync(path, 'utf8'), 'another writer saved this');
    assert.equal(fs.readdirSync(root).some(name => name.startsWith('.statusline-export-')), false);
});

test('export rechecks a directory alias that changes while the copy is staged', t => {
    const { root, config } = fixture(t);
    const outside = join(root, 'chosen output'), alias = join(root, 'linked output');
    const backup = join(config, 'backups'), saved = join(backup, 'snapshot.json');
    fs.mkdirSync(outside);
    fs.mkdirSync(backup);
    fs.writeFileSync(saved, 'keep snapshot', { mode: 0o640 });
    fs.symlinkSync(outside, alias, 'junction');
    const before = snapshot(backup);
    whileStaging(t, () => {
        fs.unlinkSync(alias);
        fs.symlinkSync(backup, alias, 'junction');
    }, () => {
        assert.throws(() => exportBytes(join(alias, 'snapshot.json'), Buffer.from('export'), config, true),
            error => error instanceof ConfigError && error.key === 'errors.transfer.export_protected_target');
    });
    assert.deepEqual(snapshot(backup), before);
    assert.deepEqual(fs.readdirSync(outside), []);
});
