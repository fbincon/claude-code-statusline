import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { modCachePath } from '@fbincon/statusline-core/config/file-rules';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { UnconfirmedOperation } from '@fbincon/statusline-platform/plugin-host';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { duringMigration, layoutPath, withLayout, type Layout } from '../src/config/layout.js';
import { createStorage, jsonBytes } from '../src/config/storage.js';
import { OWNER, OWNER_FILE, MANAGED_MODS, NATIVE, RUNTIME, AGENT_ROWS, VERSION, type Host, type InstallContext } from '../src/integration/model.js';
import { modSourceRoot } from '../src/integration/mod-ownership.js';
import { BINDING_FILE } from '../src/integration/ownership.js';
import { EVIDENCE_OPTION } from '../src/integration/plugin-evidence.js';
import { planPluginMigration, pluginMigrationSteps, rebindMigratedPlugins, reviewPluginRecovery } from '../src/migration/plugins.js';
import { pending, readJournal } from '../src/recovery/journal.js';
import { reconcile } from '../src/recovery/official.js';

const EXISTING_EVIDENCE = '181e2a28-1fb5-4d52-9fcf-b078ec970fcb';

function fixture(t: TestContext, newerEvidence = false) {
    const temporary = fs.mkdtempSync(join(fs.realpathSync.native(tmpdir()), 'statusline-plugin-migration-'));
    t.after(() => removeTree(temporary));
    const configDir = join(temporary, 'config 配置 $ &');
    const launch = { executable: process.execPath, args: [join(temporary, 'statusline 入口 $ &.js')] };
    const io = createStorage(), reads: string[] = [], moves: string[] = [];
    let interrupt: 'before' | 'after' | 'unexpected' | null = null;
    const paths = { known: join(configDir, 'plugins/known_marketplaces.json'), installed: join(configDir, 'plugins/installed_plugins.json'), settings: join(configDir, 'settings.json') };
    function put(path: string, value: unknown): void {
        fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        fs.writeFileSync(path, Buffer.isBuffer(value) ? value : jsonBytes(value), { mode: 0o600 });
    }
    const read = (path: string) => JSON.parse(fs.readFileSync(path, 'utf8'));
    const settings = () => read(paths.settings);
    const manifest = '.claude-plugin/plugin.json';
    const initial = {
        env: { KEEP: '$ & 中文' }, enabledPlugins: {}, extraKnownMarketplaces: {}, pluginConfigs: {},
        statusLine: { type: 'command', command: commandFor(launch, 'render') },
        hooks: { SessionStart: [{ hooks: [{ type: 'command', command: commandFor(launch, 'hook'), timeout: 5 }] }] },
    } as Record<string, any>;
    const known: Record<string, any> = {}, installed: Record<string, any> = {};
    const from = (spec: typeof NATIVE, layout: Layout) => withLayout(configDir, layout, () => modSourceRoot(configDir, spec));
    for (const spec of MANAGED_MODS) {
        const root = from(spec, 'legacy'), cache = join(configDir, modCachePath(spec), VERSION);
        const evidence = newerEvidence && spec !== AGENT_ROWS;
        const plugin = jsonBytes({ name: spec.name, version: VERSION, ...(evidence ? { userConfig: { [EVIDENCE_OPTION]: { type: 'string' } } } : {}) });
        const pluginRelative = 'plugins/' + spec.name + '/' + manifest;
        const market = jsonBytes({ name: spec.marketplace, plugins: [{ name: spec.name, source: './plugins/' + spec.name, version: VERSION }] });
        const marker = { schema_version: 1, owner: OWNER, suspended: spec === RUNTIME, backend_version: VERSION, mod_version: VERSION,
            protocol_version: spec.protocol, files: { [pluginRelative]: sha256(plugin), '.claude-plugin/marketplace.json': sha256(market) }, cache_inventories: [] };
        put(join(root, OWNER_FILE), marker);
        put(join(root, pluginRelative), plugin);
        put(join(root, '.claude-plugin/marketplace.json'), market);
        put(join(cache, manifest), plugin);
        installed[spec.plugin] = [{ scope: 'user', version: VERSION, installPath: cache }];
        known[spec.marketplace] = { source: { source: 'directory', path: root }, installLocation: root };
        initial.enabledPlugins[spec.plugin] = spec === AGENT_ROWS;
        initial.pluginConfigs[spec.plugin] = {
            options: {
                backendExecutable: launch.executable,
                backendArgs: JSON.stringify(launch.args),
                backendVersion: VERSION,
                configDir,
                ...(spec === RUNTIME ? { nativeTiming: false, liveMetrics: true, sourceRefresh: false } : {}),
                ...(spec === AGENT_ROWS ? { installationId: 'fixture-owned' } : {}),
                ...(evidence ? { [EVIDENCE_OPTION]: EXISTING_EVIDENCE } : {}),
            },
        };
        initial.extraKnownMarketplaces[spec.marketplace] = { source: known[spec.marketplace].source };
    }
    put(paths.known, known);
    put(paths.installed, { version: 2, plugins: installed });
    put(paths.settings, initial);
    put(join(configDir, BINDING_FILE), { owner: OWNER, schema_version: 1, launch, backend_version: VERSION });
    const host: Host = {
        listing() {
            reads.push('listing');
            return [
                Object.entries(read(paths.known) as Record<string, any>).map(([name, value]) => ({ name, ...value.source })),
                Object.entries(read(paths.installed).plugins as Record<string, Record<string, unknown>[]>).flatMap(([id, rows]) =>
                    rows.map(row => ({ id, ...row, enabled: settings().enabledPlugins[id] === true }))),
            ];
        },
        run(args) {
            if (args[0] === 'validate') {
                assert(fs.existsSync(args[1]!));
                return undefined;
            }
            if (args[0] === 'configure') {
                reads.push('configure');
                assert.deepEqual(args.slice(2), ['--json']);
                return { inputs: Object.fromEntries(Object.entries(settings().pluginConfigs[args[1]!].options)
                    .map(([key, value]) => [key, String(value)])) };
            }
            assert.deepEqual(args.slice(0, 2), ['marketplace', 'add']);
            const path = args[2]!, name = read(join(path, '.claude-plugin/marketplace.json')).name;
            const all = read(paths.known), config = settings(), signal = interrupt;
            interrupt = null;
            assert(Object.hasOwn(all, name));
            moves.push(name);
            if (signal === 'before')
                throw new UnconfirmedOperation('Injected interruption before the host write');
            all[name] = { source: { source: 'directory', path }, installLocation: path };
            config.extraKnownMarketplaces[name] = { source: all[name].source };
            if (signal === 'unexpected')
                config.enabledPlugins[NATIVE.plugin] = true;
            put(paths.settings, config);
            put(paths.known, all);
            if (signal === 'after')
                throw new UnconfirmedOperation('Injected interruption after the host write');
            return undefined;
        },
    };
    const context: InstallContext = { configDir, launch, version: [2, 1, 332], io, host: () => host };
    return { context, configDir, paths, from, put, read, settings, moves, reads, host,
        interrupt(value: typeof interrupt) { interrupt = value; },
        stage() {
            if (!fs.existsSync(join(configDir, 'claude-statusline')))
                claimLayoutRoot(configDir, 'legacy');
            // Complete even a partially staged fixture, one owned file at
            // a time. Recursive fs.cpSync can abort Node 22 under Windows ARM.
            for (const spec of MANAGED_MODS) {
                const source = from(spec, 'legacy'), target = from(spec, 'current');
                for (const name of [OWNER_FILE, '.claude-plugin/marketplace.json', join('plugins', spec.name, manifest)])
                    put(join(target, name), fs.readFileSync(join(source, name)));
            }
            const binding = withLayout(configDir, 'current', () => layoutPath(configDir, BINDING_FILE));
            put(binding, fs.readFileSync(join(configDir, BINDING_FILE)));
        },
        plan() { return planPluginMigration(context, 'legacy', 'current'); },
        rebind(plan: ReturnType<typeof planPluginMigration>, direction: 'forward' | 'rollback' = 'forward') {
            duringMigration(configDir, () => rebindMigratedPlugins(context, plan, direction));
        },
    };
}

test('[plugin-layout-relocation] switching all three markets preserves installed state and reverses without reinstalling', t => {
    const f = fixture(t), original = fs.readFileSync(f.paths.settings), registry = fs.readFileSync(f.paths.known);
    const plan = f.plan();
    assert.deepEqual(f.reads, []);
    assert.deepEqual(f.moves, []);
    assert.equal(fs.existsSync(join(f.configDir, 'claude-statusline')), false);
    assert.deepEqual(fs.readFileSync(f.paths.settings), original);
    assert.deepEqual(pluginMigrationSteps(plan).map(step => [step.enabled, step.suspended]), [[false, false], [false, true], [true, false]]);
    f.stage();
    f.rebind(plan);
    for (const spec of MANAGED_MODS)
        assert.equal(f.read(f.paths.known)[spec.marketplace].source.path, f.from(spec, 'current'));
    const { extraKnownMarketplaces: _beforeMarkets, ...before } = JSON.parse(original.toString('utf8'));
    const { extraKnownMarketplaces: _afterMarkets, ...after } = f.settings();
    assert.deepEqual(after, before);
    f.rebind(plan);
    assert.equal(f.moves.length, 3);
    f.rebind(plan, 'rollback');
    assert.equal(f.moves.length, 6);
    assert.deepEqual(fs.readFileSync(f.paths.settings), original);
    assert.deepEqual(fs.readFileSync(f.paths.known), registry);
    assert.deepEqual(pending(f.configDir), []);
});

test('[plugin-relocation-recovery] reconcile reads an uncertain marketplace result without replaying it', t => {
    for (const when of ['after', 'before'] as const) {
        const f = fixture(t), plan = f.plan();
        f.stage();
        f.interrupt(when);
        assert.throws(() => f.rebind(plan), /reconcile the official operation/u);
        assert.deepEqual(f.moves, [NATIVE.marketplace]);
        const paths = pending(f.configDir);
        assert.equal(paths.length, 1);
        const journal = readJournal(f.configDir, paths[0]!);
        assert.equal(journal.kind, 'official');
        if (journal.kind !== 'official')
            throw new Error('Expected official relocation checkpoint');
        const result = when === 'after' ? 'confirmed' : 'not-applied';
        assert.equal(reconcile(f.context, NATIVE, f.host, journal, true), result);
        assert.deepEqual(pending(f.configDir), paths);
        assert.equal(reconcile(f.context, NATIVE, f.host, journal), result);
        assert.deepEqual(pending(f.configDir), []);
        assert.deepEqual(f.moves, [NATIVE.marketplace]);
        f.rebind(plan);
        assert.equal(f.moves.filter(name => name === NATIVE.marketplace).length, when === 'after' ? 1 : 2);
        assert.equal(f.read(f.paths.known)[NATIVE.marketplace].source.path, f.from(NATIVE, 'current'));
        assert.equal(f.settings().enabledPlugins[NATIVE.plugin], false);
    }
});

test('[plugin-relocation-installation-evidence] newer evidence stays bound and older plugin manifests can omit it', t => {
    const f = fixture(t, true), before = f.settings(), normal = f.plan();
    f.stage();
    f.rebind(normal);
    assert.deepEqual(f.settings().pluginConfigs, before.pluginConfigs);
    f.rebind(normal, 'rollback');
    for (const wrong of [undefined, EXISTING_EVIDENCE.toUpperCase(), 'not-an-identity']) {
        const settings = structuredClone(before);
        const options = settings.pluginConfigs[NATIVE.plugin].options;
        if (wrong === undefined) delete options[EVIDENCE_OPTION];
        else options[EVIDENCE_OPTION] = wrong;
        f.put(f.paths.settings, settings);
        const raw = fs.readFileSync(f.paths.settings);
        assert.throws(() => f.plan(), /Claude plugin installation identity/u);
        assert.deepEqual(fs.readFileSync(f.paths.settings), raw);
    }
    const older = fixture(t);
    assert.equal(older.plan().plugins.filter(plugin => plugin.installed).length, 3);
});

test('[plugin-relocation-recovery-review] recovery re-reviews unrelated edits and checks only actual registered sources', t => {
    const f = fixture(t), original = f.plan(), sealed = JSON.stringify(original);
    claimLayoutRoot(f.configDir, 'legacy');
    f.put(join(f.from(NATIVE, 'current'), 'plugins', NATIVE.name, '.claude-plugin/plugin.json'),
        fs.readFileSync(join(f.from(NATIVE, 'legacy'), 'plugins', NATIVE.name, '.claude-plugin/plugin.json')));
    const incomplete = reviewPluginRecovery(f.context, original);
    assert.deepEqual(incomplete.plugins.map(row => row.registeredLayout), ['legacy', 'legacy', 'legacy']);
    assert.deepEqual(f.reads, []);
    assert.deepEqual(f.moves, []);

    f.stage();
    f.host.run(['marketplace', 'add', f.from(NATIVE, 'current')]);
    const changed = f.settings();
    changed.permissions = { allow: ['Read(/fixture/keep)'], deny: ['Write(/fixture/keep)'] };
    changed.env.KEEP = 'user updated unrelated environment';
    changed.hooks.SessionStart.push({ matcher: 'fixture', hooks: [{ type: 'command', command: 'fixture-helper' }] });
    f.put(f.paths.settings, changed);
    const originalMode = fs.statSync(f.paths.settings).mode, originalRaw = fs.readFileSync(f.paths.settings);
    const resumed = reviewPluginRecovery(f.context, original);
    assert.notEqual(resumed.settingsRevision, original.settingsRevision);
    assert.equal(resumed.protectedSettingsRevision, original.protectedSettingsRevision);
    assert.deepEqual(resumed.plugins.map(row => row.registeredLayout), ['current', 'legacy', 'legacy']);
    assert.deepEqual(pluginMigrationSteps(resumed).map(row => row.completed), [true, false, false]);
    assert.equal(JSON.stringify(original), sealed);
    assert.deepEqual(fs.readFileSync(f.paths.settings), originalRaw);
    assert.equal(fs.statSync(f.paths.settings).mode, originalMode);
    assert.deepEqual(f.reads, []);
    assert.throws(() => f.rebind(original), /settings changed/u);
    assert.deepEqual(f.moves, [NATIVE.marketplace]);
    f.rebind(resumed);
    assert.deepEqual(f.moves, MANAGED_MODS.map(spec => spec.marketplace));
    assert.deepEqual(f.settings().permissions, changed.permissions);
    assert.deepEqual(f.settings().hooks, changed.hooks);
    assert.deepEqual(f.settings().env, changed.env);
});

test('[plugin-relocation-recovery-conflict] a recovery review cannot adopt changed product or security settings', t => {
    const f = fixture(t, true), original = f.plan(), before = f.settings();
    const cases = [
        (settings: typeof before) => { settings.enabledPlugins[NATIVE.plugin] = true; },
        (settings: typeof before) => { settings.pluginConfigs[RUNTIME.plugin].options.sourceRefresh = true; },
        (settings: typeof before) => { settings.pluginConfigs[NATIVE.plugin].options[EVIDENCE_OPTION] = 'e27cdc05-58b8-4c5c-b06f-b2fe81cbde7d'; },
        (settings: typeof before) => { settings.hooks.SessionStart[0].hooks[0].timeout = 20; },
        (settings: typeof before) => { settings.disableAllHooks = true; },
        (settings: typeof before) => { settings.strictKnownMarketplaces = []; },
        (settings: typeof before) => {
            const key = process.platform === 'win32' ? 'claude_statusline_native_executable' : 'CLAUDE_STATUSLINE_NATIVE_EXECUTABLE';
            settings.env[key] = 'unreviewed backend';
        },
    ];
    for (const edit of cases) {
        const changed = structuredClone(before);
        edit(changed);
        f.put(f.paths.settings, changed);
        const raw = fs.readFileSync(f.paths.settings), mode = fs.statSync(f.paths.settings).mode;
        assert.throws(() => reviewPluginRecovery(f.context, original), /Managed or security-sensitive Claude settings changed/u);
        assert.deepEqual(fs.readFileSync(f.paths.settings), raw);
        assert.equal(fs.statSync(f.paths.settings).mode, mode);
    }
    assert.deepEqual(f.reads, []);
    assert.deepEqual(f.moves, []);
});

test('[plugin-relocation-preserves-cache] a verified older build stays installed while its marketplace moves', t => {
    const f = fixture(t), root = f.from(NATIVE, 'legacy');
    const relative = 'plugins/' + NATIVE.name + '/.claude-plugin/plugin.json';
    const markerPath = join(root, OWNER_FILE), marker = f.read(markerPath);
    marker.cache_inventories.push({ mod_version: marker.mod_version, files: { ...marker.files } });
    const updated = jsonBytes({ name: NATIVE.name, version: VERSION, description: 'An owned source build staged before refresh' });
    marker.files[relative] = sha256(updated);
    f.put(join(root, relative), updated);
    f.put(markerPath, marker);
    const cache = f.read(f.paths.installed).plugins[NATIVE.plugin][0].installPath;
    const installed = join(cache, '.claude-plugin/plugin.json'), before = fs.readFileSync(installed), mode = fs.statSync(installed).mode;
    const plan = f.plan();
    f.stage();
    f.rebind(plan);
    assert.deepEqual(fs.readFileSync(installed), before);
    assert.equal(fs.statSync(installed).mode, mode);
    assert.deepEqual(fs.readFileSync(join(f.from(NATIVE, 'current'), relative)), updated);
    assert.equal(f.settings().enabledPlugins[NATIVE.plugin], false);
});

test('[plugin-relocation-refusal] foreign scopes, cache contents and changed settings preserve reviewed state', t => {
    const f = fixture(t);
    const original = f.read(f.paths.installed), modified = structuredClone(original);
    modified.plugins[AGENT_ROWS.plugin][0].scope = 'project';
    f.put(f.paths.installed, modified);
    assert.throws(() => f.plan(), /Foreign or ambiguous plugin/u);
    assert.deepEqual(f.read(f.paths.installed), modified);
    f.put(f.paths.installed, original);
    const cache = original.plugins[RUNTIME.plugin][0].installPath;
    const unrelated = join(cache, 'keep-private.txt');
    f.put(unrelated, Buffer.from('kept'));
    const priorMode = fs.statSync(unrelated).mode;
    assert.throws(() => f.plan(), /Unmanaged Mod file/u);
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'kept');
    assert.equal(fs.statSync(unrelated).mode, priorMode);
    removeTree(unrelated);
    assert(!fs.existsSync(unrelated));
    const plan = f.plan();
    f.stage();
    const changed = f.settings();
    changed.enabledPlugins[NATIVE.plugin] = true;
    f.put(f.paths.settings, changed);
    assert.throws(() => f.rebind(plan), /Claude settings changed/u);
    assert.deepEqual(f.moves, []);
    assert.deepEqual(f.settings(), changed);
});

test('[plugin-relocation-ambiguous] a host that changes disablement leaves an unresolved official checkpoint', t => {
    const f = fixture(t), plan = f.plan();
    f.stage();
    f.interrupt('unexpected');
    assert.throws(() => f.rebind(plan), /reconcile the official operation/u);
    assert.deepEqual(f.moves, [NATIVE.marketplace]);
    const journal = readJournal(f.configDir, pending(f.configDir)[0]!);
    assert.equal(journal.kind, 'official');
    if (journal.kind !== 'official')
        throw new Error('Expected official relocation checkpoint');
    assert.throws(() => reconcile(f.context, NATIVE, f.host, journal), /still ambiguous/u);
    assert.equal(pending(f.configDir).length, 1);
    assert.deepEqual(f.moves, [NATIVE.marketplace]);
});
